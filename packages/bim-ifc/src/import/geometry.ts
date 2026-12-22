import { MESH_FILE_LIMITS, OUTLINE_WITH_HOLES, faceTriangles, polygonAreaAndCentroid, symmetricISectionOutline, type ImportExtrusion, type ImportMesh, type ImportPoint } from "@permitzip/bim-kernel";
import type { ReadEntity, StepFile, StepToken } from "../read";
import { closedMesh, mergeCoplanar, overLimit, type MeshFace } from "./mesh-faces";
import { ROOM_SEPARATE_SOLIDS, closedRoomFaces, roomFacesWhy, roomPrismProblem } from "./room-faces";
import { notchedPrismFromFaces, type NotchedPrismFace } from "./notched-prism";
import { trimmedBox } from "./box-trims";
import { cappedPrism, clipFootCut, clipTopCut, withFootCut, withTopCut } from "./top-cuts";

/**
 * Placements and the solids the importer reads exactly (round 9 I9): local
 * placements, extruded area solids of rectangle, circle and polyline
 * profiles (and the bounding rectangle of a standard steel section), mapped
 * items, bounding boxes, the bounds of meshes, a wall's or a slab's brep
 * that is an upright prism (holes and all) and a beam's brep that is a prism
 * along its length (as that extrusion), the same read from a closed surface
 * model or triangulated or polygonal face set (`mesh-faces.ts` puts their
 * triangles back into faces), and a space's footprint inside its
 * bounding box (as that outline pushed up the box). Everything else is
 * reported in words and kept on the linked model.
 */

/** What to read beyond the bounds of a mesh. */
export interface ReadShapeOptions {
  /** Product axes for bounding circular extrusions in placement coordinates as well as world coordinates. */
  readonly boundsFrame?: Frame;
  /**
   * Read a faceted brep, or a closed surface model or triangulated or polygonal face set (`fitFaces`), that is one
   * footprint pushed straight up as that extrusion (see `meshPrism`). For walls and
   * slabs only: a brep beam or a lying member is upright too, and reading it as a vertical prism would turn it on its end.
   */
  readonly meshPrisms?: boolean;
  /**
   * Read a faceted brep, or a closed surface model or face set, that is one section pushed straight along its longest
   * edge as that extrusion (see `meshPrismAlong`). For beams: a beam's length is its longest edge, whichever way it lies.
   */
  readonly meshPrismsAlong?: boolean;
  /**
   * When the shape is only a bounding box, read its FootPrint (one closed polyline inside that box) as the outline
   * pushed up the box's height (see `footprintPrism`). For spaces: ArchiCAD writes zones as a box and a footprint.
   */
  readonly footprints?: boolean;
  /**
   * With `meshPrisms`: take faces as a prism only when they also close round a solid, and when they aren't one, say
   * why in a room's words (`facesWhy`, see `room-faces.ts`). For spaces: a room is its floor outline, so faces that
   * don't prove one upright prism mustn't make one up.
   */
  readonly explainFaces?: boolean;
  /**
   * With `meshPrisms`: a brep that isn't such a prism only because thin horizontal slots are cut into it reads as the
   * prism without them (see `slottedPrism`). For walls: ArchiCAD writes some with 3 mm slots cut into them.
   */
  readonly slottedPrisms?: boolean;
  /**
   * With `meshPrisms`: a brep that isn't such a prism only because shallow notches, slots or rebates are cut into it
   * (each within `MESH_NOTCH_DEPTH_MM` and 20% of slab thickness, together at most `MESH_NOTCH_VOLUME` of it) reads as its
   * outline pushed up (see `notchedPrism`). For slabs: ArchiCAD cuts insulated flat roofs and floor fields so.
   */
  readonly notchedPrisms?: boolean;
  /**
   * Read planes cutting an upright solid's top (a half-space clipping it, or a brep's top faces) as its top cuts
   * (`ImportTopCut`, see `top-cuts.ts`), and planes cutting its foot as its foot cuts; and a half-space that takes a
   * slab right across a box off it as the smaller box left (see `box-trims.ts`). For walls: a wall's body profile
   * keeps a top and a foot that aren't level.
   */
  readonly topCuts?: boolean;
  /**
   * Read an outline with arcs in it (an IfcCompositeCurve of polylines and arcs of circles) as straight segments within
   * `ARC_OUTLINE_MM` of each arc, and a circle profile the same way. A rule that needs straight edges still sees the
   * outline isn't a rectangle (a curved wall stays linked as not one straight piece).
   */
  readonly arcOutlines?: boolean;
  /** Recognise circular sections and fit tessellated member prisms within 1 mm. Keep the actual outline for other sections. */
  readonly memberSections?: boolean;
}

/** A footprint corner may stand this far outside its bounding box, mm. */
const FOOTPRINT_IN_BOX_MM = 1;

/** An arc read with `arcOutlines` is drawn as straight segments that stray from it by no more than this, mm. */
export const ARC_OUTLINE_MM = 1;
/** Segment ends in a composite curve meet to this, mm. */
const CURVE_JOIN_MM = 1;

/** Corners at the same height, or on the same upright face, to this, mm. */
const MESH_PRISM_MM = 0.5;
/** Breps with more faces than this aren't searched for a prism (the outline search is quadratic). */
const MESH_PRISM_MAX_FACES = 256;
/** Meshes with more faces than this (before coplanar ones are put together) aren't read as faces at all. */
const MESH_MAX_PIECES = 20000;
/**
 * Triangles of free-form meshes one import reads in all (`readMesh`), each distinct mesh counted once however many
 * products place it: about 110 MB of corners. Past it, a mesh-shaped product stays linked and says so.
 */
export const MESH_IMPORT_TRIANGLES = 1_500_000;

/**
 * Corners one face of a mesh may have (its outer loop and holes together). Splitting a face into triangles costs about
 * the square of its corners, and meshes from modelling tools give triangles or small polygons, so a face past this
 * keeps the product linked, quickly, rather than slowing the whole import.
 */
export const MESH_FACE_CORNERS = 1_000;
/** `ShapeReading.unread` for a mesh written as several solids (face sets), none of them the whole product. */
export const SEPARATE_SOLIDS = "a mesh of several separate solids";
/** Why a product stays linked when reading one of its items threw. */
export const UNREADABLE_ITEM = "a shape that couldn't be read";
/** A face set or shell read as one prism has at most this many corners, counted face by face. */
const MESH_MAX_CORNERS = 100_000;
/** A slot `slottedPrism` leaves out is no higher than this, mm, from its floor to its ceiling. */
const MESH_SLOT_MM = 20;

export interface Frame {
  readonly o: ImportPoint;
  readonly x: ImportPoint;
  readonly y: ImportPoint;
  readonly z: ImportPoint;
}

export const IDENTITY: Frame = { o: { x: 0, y: 0, z: 0 }, x: { x: 1, y: 0, z: 0 }, y: { x: 0, y: 1, z: 0 }, z: { x: 0, y: 0, z: 1 } };

const add = (a: ImportPoint, b: ImportPoint): ImportPoint => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const mul = (a: ImportPoint, k: number): ImportPoint => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const dot = (a: ImportPoint, b: ImportPoint): number => a.x * b.x + a.y * b.y + a.z * b.z;
/** The smallest and largest of `values`, by a loop: spreading a long list into `Math.min` overflows the stack. */
function range(values: readonly number[]): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return [lo, hi];
}
const cross = (a: ImportPoint, b: ImportPoint): ImportPoint => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const norm = (a: ImportPoint): ImportPoint => {
  const l = Math.hypot(a.x, a.y, a.z);
  return l > 0 ? mul(a, 1 / l) : a;
};

/** A vector through a frame's axes (no translation). */
export function rotate(f: Frame, v: ImportPoint): ImportPoint {
  return add(add(mul(f.x, v.x), mul(f.y, v.y)), mul(f.z, v.z));
}

export function apply(f: Frame, p: ImportPoint): ImportPoint {
  return add(f.o, rotate(f, p));
}

/** `outer` then `inner`: a point in `inner`'s frame, placed by `outer`. */
export function compose(outer: Frame, inner: Frame): Frame {
  return { o: apply(outer, inner.o), x: rotate(outer, inner.x), y: rotate(outer, inner.y), z: rotate(outer, inner.z) };
}

/** The host's turn about z and offset, applied after units. */
export function hostFrame(placement: { readonly dx: number; readonly dy: number; readonly dz: number; readonly rotationDeg: number } | undefined): Frame {
  if (!placement) return IDENTITY;
  const a = (placement.rotationDeg * Math.PI) / 180;
  return { o: { x: placement.dx, y: placement.dy, z: placement.dz }, x: { x: Math.cos(a), y: Math.sin(a), z: 0 }, y: { x: -Math.sin(a), y: Math.cos(a), z: 0 }, z: { x: 0, y: 0, z: 1 } };
}

export interface ShapeReading {
  readonly extrusions: ImportExtrusion[];
  readonly points: ImportPoint[];
  unread: string | null;
  /** An outline with holes was read, holes and all. Only that: `unread` says anything else that wasn't read. */
  holed?: boolean;
  /** Planes cutting a solid's top were read as its top cuts. Only that: `unread` says anything else that wasn't read. */
  topCut?: boolean;
  /** Planes cutting a solid's foot were read as its foot cuts. Only that: `unread` says anything else that wasn't read. */
  footCut?: boolean;
  /** With `explainFaces`: why the faces read aren't one upright prism, in a room's words. */
  facesWhy?: string;
}

export function numberList(token: StepToken | undefined, dimensions: 2 | 3): token is { readonly kind: "list"; readonly items: readonly Extract<StepToken, { kind: "number" }>[] } {
  return token?.kind === "list" && token.items.length === dimensions && token.items.every((v) => v.kind === "number" && Number.isFinite(v.value));
}

/** A planar loop's area as a vector: its normal times its area (right hand round the loop). */
function areaVector(loop: readonly ImportPoint[]): ImportPoint {
  let v = { x: 0, y: 0, z: 0 };
  for (let i = 0; i < loop.length; i++) v = add(v, cross(loop[i] as ImportPoint, loop[(i + 1) % loop.length] as ImportPoint));
  return mul(v, 0.5);
}

/**
 * The volume a closed mesh holds, mm³, from its faces (each a loop, all wound the same way round): the sum of the
 * cones from one corner to each face. Null when it has fewer than four faces or holds nothing.
 */
function closedVolume(faces: readonly (readonly ImportPoint[])[]): number | null {
  const o = faces[0]?.[0];
  if (faces.length < 4 || !o) return null;
  // Cones from one of its own corners, not the file's origin, so far-off coordinates don't drown the sum.
  const at = (p: ImportPoint) => add(p, mul(o, -1));
  let six = 0;
  for (const face of faces) {
    const a = face[0];
    if (!a || face.length < 3) return null;
    for (let i = 1; i + 1 < face.length; i++) six += dot(at(a), cross(at(face[i] as ImportPoint), at(face[i + 1] as ImportPoint)));
  }
  const v = Math.abs(six) / 6;
  return v > 0 && Number.isFinite(v) ? v : null;
}

/** Reads entity graph geometry in file units times `scale` (mm per file unit). */
export class GeometryReader {
  private readonly placements = new Map<number, { frame: Frame; depth: number }>();
  private readonly measuredPlacements = new Map<number, boolean>();

  constructor(
    private readonly file: StepFile,
    private readonly scale: number,
    private readonly angleScale: () => number | null = () => 1,
  ) {}

  entity(t: StepToken | undefined): ReadEntity | null {
    return t?.kind === "ref" ? (this.file.entities.get(t.id) ?? null) : null;
  }

  num(t: StepToken | undefined): number | null {
    if (!t) return null;
    if (t.kind === "number") return t.value;
    if (t.kind === "typed") return this.num(t.value);
    return null;
  }

  point(t: StepToken | undefined): ImportPoint | null {
    const e = this.entity(t);
    if (!e || e.type !== "IFCCARTESIANPOINT") return null;
    const c = e.args[0];
    if (c?.kind !== "list") return null;
    const [x, y, z] = c.items.map((i) => this.num(i) ?? 0);
    return { x: (x ?? 0) * this.scale, y: (y ?? 0) * this.scale, z: (z ?? 0) * this.scale };
  }

  direction(t: StepToken | undefined, fallback: ImportPoint): ImportPoint {
    const e = this.entity(t);
    if (!e || e.type !== "IFCDIRECTION") return fallback;
    const c = e.args[0];
    if (c?.kind !== "list") return fallback;
    const [x, y, z] = c.items.map((i) => this.num(i) ?? 0);
    return norm({ x: x ?? 0, y: y ?? 0, z: z ?? 0 });
  }

  /** IfcAxis2Placement3D / 2D as a frame (absent: identity). */
  axis2(t: StepToken | undefined): Frame {
    const e = this.entity(t);
    if (!e) return IDENTITY;
    const o = this.point(e.args[0]) ?? { x: 0, y: 0, z: 0 };
    if (e.type === "IFCAXIS2PLACEMENT2D") {
      const x = this.direction(e.args[1], { x: 1, y: 0, z: 0 });
      return { o, x, y: { x: -x.y, y: x.x, z: 0 }, z: { x: 0, y: 0, z: 1 } };
    }
    const z = this.direction(e.args[1], { x: 0, y: 0, z: 1 });
    const ref = this.direction(e.args[2], Math.abs(z.x) > 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 });
    const x = norm(add(ref, mul(z, -dot(ref, z))));
    return { o, x, y: cross(z, x), z };
  }

  /** Transform a plane by its tangent axes. Reflections reverse the cross product. */
  planeNormal(local: Frame): ImportPoint | null {
    const n = cross(local.x, local.y);
    const side = dot(n, local.z);
    return Number.isFinite(side) && side !== 0 ? norm(side < 0 ? mul(n, -1) : n) : null;
  }

  /** Resolve the complete chain before composing any frame. The bound also stops cycles.
   * Cache successful depths so a shared parent cannot bypass the limit by being read first. */
  private resolvePlacement(t: StepToken | undefined): Frame | string {
    const chain: ReadEntity[] = [];
    let frame = IDENTITY;
    let depth = 0;
    for (let at = t; ; ) {
      const e = this.entity(at);
      if (!e) return at?.kind === "ref" ? "placed relative to a placement that is missing from the file" : "unresolved object placement or parent frame";
      if (e.type !== "IFCLOCALPLACEMENT") return chain.length ? "placed relative to a grid or alignment" : "placed on a grid or alignment";
      const cached = this.placements.get(e.id);
      if (chain.length + (cached?.depth ?? 1) > 64) return "placed in a chain of placements too deep to read";
      if (cached) {
        frame = cached.frame;
        depth = cached.depth;
        break;
      }
      const dimensions = this.entity(e.args[1])?.type === "IFCAXIS2PLACEMENT2D" ? 2 : 3;
      if (!this.readsAxisPlacement(e.args[1], dimensions)) return "unresolved object placement or parent frame";
      chain.push(e);
      at = e.args[0];
      if (at?.kind === "null") break;
    }
    for (let i = chain.length - 1; i >= 0; i--) {
      const placement = chain[i]!;
      frame = compose(frame, this.axis2(placement.args[1]));
      this.placements.set(placement.id, { frame, depth: ++depth });
    }
    return frame;
  }

  /** Storeys may omit a placement. Products and features must check placementUnread first. */
  placement(t: StepToken | undefined): Frame {
    const result = this.resolvePlacement(t);
    return typeof result === "string" ? IDENTITY : result;
  }

  placementUnread(t: StepToken | undefined): string | null {
    const result = this.resolvePlacement(t);
    return typeof result === "string" ? result : null;
  }

  /**
   * The volume of a shape that is one closed solid, mm³, in `frame`: one extrusion of a section with no holes, or one
   * closed mesh (a faceted brep, or a triangulated or polygonal face set the file says is closed), alone or as the one
   * item of a map. Null for anything else: several items (they may overlap), a cut, an open or holed surface.
   */
  solidVolume(representation: StepToken | undefined, frame: Frame): number | null {
    const shape = this.entity(representation);
    const reps = shape?.args[2]?.kind === "list" ? this.bodyFirst(shape.args[2].items) : [];
    const items = reps.flatMap((rep) => {
      const r = this.entity(rep);
      return r?.args[3]?.kind === "list" ? r.args[3].items : [];
    });
    return items.length === 1 ? this.itemVolume(items[0], frame, 0) : null;
  }

  /**
   * A body that is one free-form mesh as triangles in `frame` (`ImportGeometry.mesh`): one item, or one item mapped
   * once, that is a triangulated or polygonal face set, a faceted brep or a surface model of one set of faces. Null
   * when the body isn't one such item (several solids, a sweep, a cut). Faces are split into triangles exactly
   * (`faceTriangles`); no corner is moved. Whether they close round one solid is the kernel's to check.
   */
  readMesh(representation: StepToken | undefined, frame: Frame): ImportMesh | null {
    const shape = this.entity(representation);
    const reps = shape?.args[2]?.kind === "list" ? this.bodyFirst(shape.args[2].items) : [];
    const items = reps.flatMap((rep) => {
      const r = this.entity(rep);
      return r?.args[3]?.kind === "list" ? r.args[3].items : [];
    });
    return items.length === 1 ? this.meshItem(items[0], frame, 0) : null;
  }

  /** `readMesh` of a type's representation map placed at `frame` (a product with no body of its own). */
  readMappedMesh(rep: StepToken | undefined, frame: Frame): ImportMesh | null {
    const r = this.entity(rep);
    const items = r?.args[3]?.kind === "list" ? r.args[3].items : [];
    return items.length === 1 ? this.meshItem(items[0], frame, 0) : null;
  }

  private meshItem(t: StepToken | undefined, frame: Frame, depth: number): ImportMesh | null {
    const e = this.entity(t);
    if (!e || depth > 8) return null;
    let faces: MeshFace[] | string;
    switch (e.type) {
      case "IFCMAPPEDITEM": {
        const map = this.entity(e.args[0]);
        const rep = this.entity(map?.args[1]);
        const items = rep?.args[3]?.kind === "list" ? rep.args[3].items : [];
        if (!map || items.length !== 1) return null;
        return this.meshItem(items[0], compose(compose(frame, this.operator(e.args[1])), this.axis2(map.args[0])), depth + 1);
      }
      case "IFCTRIANGULATEDFACESET":
      case "IFCPOLYGONALFACESET":
        faces = this.faceSetFaces(e, frame, MESH_FILE_LIMITS.triangles, MESH_FILE_LIMITS.triangles * 3);
        break;
      case "IFCFACETEDBREP":
        faces = this.shellFaces(e.args[0], frame, true, MESH_FILE_LIMITS.triangles);
        break;
      case "IFCFACEBASEDSURFACEMODEL":
      case "IFCSHELLBASEDSURFACEMODEL": {
        const sets = e.args[0]?.kind === "list" ? e.args[0].items : [];
        if (sets.length !== 1) return null;
        faces = this.shellFaces(sets[0], frame, true, MESH_FILE_LIMITS.triangles);
        break;
      }
      default:
        return null;
    }
    // The same faces placed the same way (a type's map, placed by many products) are read once and shared.
    const key = `${e.id}|${[frame.o, frame.x, frame.y, frame.z].map((v) => `${v.x},${v.y},${v.z}`).join(";")}`;
    const had = this.meshes.get(key);
    if (had) return had;
    const read = this.facesToMesh(faces);
    this.meshes.set(key, read);
    return read;
  }

  /** Meshes read, by item and frame (`meshItem`), and the triangles read so far in this file. */
  private readonly meshes = new Map<string, ImportMesh>();
  private meshTriangles = 0;

  private facesToMesh(faces: MeshFace[] | string): ImportMesh {
    if (typeof faces === "string") return { unread: `its faces couldn't be read (${faces})` };
    if (this.meshTriangles > MESH_IMPORT_TRIANGLES) return { unread: `the file has more mesh than one import reads (${MESH_IMPORT_TRIANGLES.toLocaleString("en-US")} triangles)` };
    for (const face of faces) {
      let corners = 0;
      for (const loop of face.loops) corners += loop.length;
      if (corners > MESH_FACE_CORNERS) return { unread: `a face of it has more than ${MESH_FACE_CORNERS.toLocaleString("en-US")} corners` };
    }
    const triangles: number[] = [];
    for (const face of faces) {
      const tris = faceTriangles(face.loops);
      if (!tris) return { unread: "a face of it couldn't be split into triangles exactly (a crossed or folded face)" };
      for (const n of tris) triangles.push(n);
      if (triangles.length > MESH_FILE_LIMITS.triangles * 9) return { unread: `it has more than ${MESH_FILE_LIMITS.triangles.toLocaleString("en-US")} triangles, more than a mesh file holds` };
    }
    this.meshTriangles += triangles.length / 9;
    return { triangles };
  }

  private itemVolume(t: StepToken | undefined, frame: Frame, depth: number): number | null {
    const e = this.entity(t);
    if (!e || depth > 8) return null;
    switch (e.type) {
      case "IFCMAPPEDITEM": {
        const mapped = this.mappedBody(e, frame);
        return mapped?.items.length === 1 ? this.itemVolume(mapped.items[0], mapped.frame, depth + 1) : null;
      }
      case "IFCEXTRUDEDAREASOLID": {
        const profile = this.profile(e.args[0]);
        if (!profile || profile.unread || profile.holes || profile.outerBound) return null;
        const local = compose(frame, this.axis2(e.args[1]));
        const along = rotate(local, mul(this.direction(e.args[2], { x: 0, y: 0, z: 1 }), (this.num(e.args[3]) ?? 0) * this.scale));
        // A circle exactly; any other section by its outline. Through the frame, so a scaled map scales it.
        const loop = profile.circle
          ? Array.from({ length: 64 }, (_, i) => ({ x: profile.circle!.cx + profile.circle!.r * Math.cos((i * Math.PI) / 32), y: profile.circle!.cy + profile.circle!.r * Math.sin((i * Math.PI) / 32) }))
          : profile.points;
        const area = areaVector(loop.map((p) => apply(local, { x: p.x, y: p.y, z: 0 })));
        // A 64-gon has 1 - sin(2π/64)·32/π of the circle's area less: put it back.
        const exact = profile.circle ? Math.PI / (32 * Math.sin(Math.PI / 32)) : 1;
        return Math.abs(dot(area, along)) * exact;
      }
      case "IFCFACETEDBREP": {
        const shell = this.entity(e.args[0]);
        if (shell?.type !== "IFCCLOSEDSHELL") return null;
        const faces: ImportPoint[][] = [];
        for (const ref of shell.args[0]?.kind === "list" ? shell.args[0].items : []) {
          const face = this.entity(ref);
          const bounds = face?.args[0]?.kind === "list" ? face.args[0].items : [];
          if (face?.type !== "IFCFACE" || bounds.length === 0) return null;
          const loops: ImportPoint[][] = [];
          for (const b of bounds) {
            const bound = this.entity(b);
            const loop = this.entity(bound?.args[0]);
            if (loop?.type !== "IFCPOLYLOOP" || loop.args[0]?.kind !== "list") return null;
            const pts: ImportPoint[] = [];
            for (const p of loop.args[0].items) {
              const q = this.point(p);
              if (!q) return null;
              pts.push(apply(frame, q));
            }
            const flip = bound?.args[1]?.kind === "enum" && bound.args[1].value === "F";
            // The outer bound first; every other is a hole, so it is wound against the outer whatever its flag says.
            if (bound?.type === "IFCFACEOUTERBOUND") loops.unshift(flip ? pts.reverse() : pts);
            else loops.push(flip ? pts.reverse() : pts);
          }
          const [outer, ...holes] = loops as [ImportPoint[], ...ImportPoint[][]];
          const facing = areaVector(outer);
          faces.push(outer, ...holes.map((h) => (dot(areaVector(h), facing) > 0 ? [...h].reverse() : h)));
        }
        return closedVolume(faces);
      }
      case "IFCTRIANGULATEDFACESET":
      case "IFCPOLYGONALFACESET": {
        const triangles = e.type === "IFCTRIANGULATEDFACESET";
        const closed = e.args[triangles ? 2 : 1];
        if (closed?.kind !== "enum" || closed.value !== "T") return null;
        const coords = this.entity(e.args[0])?.args[0];
        const list = coords?.kind === "list" ? coords.items : [];
        const through = e.args[triangles ? 4 : 3];
        const at = (index: StepToken): ImportPoint | null => {
          if (index.kind !== "number") return null;
          const n = through?.kind === "list" ? this.num(through.items[index.value - 1]) : index.value;
          const c = n === null ? undefined : list[n - 1];
          if (!numberList(c, 3)) return null;
          const [x, y, z] = c.items.map((v) => v.value * this.scale);
          return apply(frame, { x: x ?? 0, y: y ?? 0, z: z ?? 0 });
        };
        const faces: ImportPoint[][] = [];
        for (const f of e.args[triangles ? 3 : 2]?.kind === "list" ? (e.args[triangles ? 3 : 2] as { items: readonly StepToken[] }).items : []) {
          const face = triangles ? null : this.entity(f);
          if (!triangles && face?.type !== "IFCINDEXEDPOLYGONALFACE") return null;
          const indices = triangles ? f : face?.args[0];
          if (indices?.kind !== "list") return null;
          const pts: ImportPoint[] = [];
          for (const i of indices.items) {
            const q = at(i);
            if (!q) return null;
            pts.push(q);
          }
          faces.push(pts);
        }
        return closedVolume(faces);
      }
      default:
        return null;
    }
  }

  /** Evidence only: do not attest a centre if reading the placement could have substituted an identity or default frame. */
  readsLocalPlacement(t: StepToken | undefined): boolean {
    const local = this.entity(t);
    if (local?.type !== "IFCLOCALPLACEMENT") return false;
    const measured = this.measuredPlacements.get(local.id);
    if (measured !== undefined) return measured;
    this.measuredPlacements.set(local.id, false);
    if (!this.readsAxisPlacement(local.args[1], 3)) return false;
    const placed = local.args[0]?.kind === "null" || this.readsLocalPlacement(local.args[0]);
    this.measuredPlacements.set(local.id, placed);
    return placed;
  }

  /** A single straight 3D axis, verified from the representation. Do not take an axis alongside a body. */
  singleAxis(t: StepToken | undefined, frame: Frame): readonly [ImportPoint, ImportPoint] | null {
    const reps = this.entity(t)?.args[2];
    if (reps?.kind !== "list" || reps.items.length !== 1) return null;
    const rep = this.entity(reps.items[0]);
    const name = rep?.args[1], type = rep?.args[2], items = rep?.args[3];
    if (rep?.type !== "IFCSHAPEREPRESENTATION" || name?.kind !== "string" || name.value !== "Axis" ||
        type?.kind !== "string" || type.value !== "Curve3D" || items?.kind !== "list" || items.items.length !== 1) return null;
    const line = this.entity(items.items[0]);
    const ends = line?.args[0];
    if (line?.type !== "IFCPOLYLINE" || ends?.kind !== "list" || ends.items.length !== 2) return null;
    const [a, b] = ends.items.map((item) => {
      const xyz = this.entity(item)?.args[0];
      if (xyz?.kind !== "list" || xyz.items.length !== 3 || !xyz.items.every((v) => v.kind === "number" && Number.isFinite(v.value))) return null;
      const point = this.point(item);
      return point ? apply(frame, point) : null;
    });
    return a && b ? [a, b] : null;
  }

  /** Whether a product's shape has a Body with something in it (not only an axis, a footprint or a box). */
  hasBody(t: StepToken | undefined): boolean {
    const reps = this.entity(t)?.args[2];
    return reps?.kind === "list" && reps.items.some((ref) => this.isBody(ref));
  }

  isBody(ref: StepToken | undefined): boolean {
    const rep = this.entity(ref);
    const [label, items] = [rep?.args[1], rep?.args[3]];
    return label?.kind === "string" && label.value.toLowerCase() === "body" && items?.kind === "list" && items.items.length > 0;
  }

  /** The single Body representation owns both its geometry and its coordinate context. */
  bodyRepresentation(t: StepToken | undefined): ReadEntity | null {
    const shape = this.entity(t);
    if (shape?.type !== "IFCPRODUCTDEFINITIONSHAPE" || shape.args[2]?.kind !== "list") return null;
    const bodies = shape.args[2].items.map((rep) => this.entity(rep)).filter((rep) => {
      const label = rep?.args[1];
      return label?.kind === "string" && label.value.toLowerCase() === "body";
    });
    const [rep] = bodies;
    return bodies.length === 1 && rep?.type === "IFCSHAPEREPRESENTATION" ? rep : null;
  }

  /** Direct items of a single Body representation, in the order readShape visits them. */
  bodyItems(t: StepToken | undefined): readonly StepToken[] {
    const items = this.bodyRepresentation(t)?.args[3];
    return items?.kind === "list" ? items.items : [];
  }

  /** Evidence only: check that neither body frame nor profile frame needed a reading fallback. */
  readsRectangularBody(t: StepToken | undefined): boolean {
    const items = this.bodyItems(t);
    return items.length === 1 && this.readsRectangularSolid(items[0]);
  }

  private extrusionProfile(t: StepToken | undefined): ReadEntity | null {
    const solid = this.entity(t);
    if (solid?.type !== "IFCEXTRUDEDAREASOLID" || solid.args.length !== 4) return null;
    if (solid.args[1]?.kind !== "null" && !this.readsAxisPlacement(solid.args[1], 3)) return null;
    if (!this.readsDirection(solid.args[2], 3) || !this.positive(solid.args[3])) return null;
    return this.entity(solid.args[0]);
  }

  /** An IfcIShapeProfileDef is centred on its own 2D placement. A fillet, flange
   * edge radius or slope changes the area. Keep those as bounds only. */
  private iSection(solid: StepToken): ReturnType<GeometryReader["profile"]> {
    const profile = this.extrusionProfile(solid);
    if (!profile) return null;
    const args = profile.args;
    const schema = this.file.schemas.length === 1 ? this.file.schemas[0]?.toUpperCase() : undefined;
    const legacy = schema?.startsWith("IFC2X3");
    if ((!legacy && !schema?.startsWith("IFC4")) || args.length !== (legacy ? 8 : 10)) return null;
    if (args[0]?.kind !== "enum" || args[0].value !== "AREA") return null;
    if ((legacy || args[2]?.kind !== "null") && !this.readsAxisPlacement(args[2], 2)) return null;
    if (args.slice(7).some((v) => v.kind !== "null" && (v.kind !== "number" || v.value !== 0))) return null;
    const mm = (i: number) => args[i]?.kind === "number" ? args[i].value * this.scale : 0;
    const outline = symmetricISectionOutline({ widthMm: mm(3), depthMm: mm(4), webMm: mm(5), flangeMm: mm(6) });
    if (!outline) return null;
    const frame = this.axis2(args[2]);
    return { points: outline.map(({ x, y }) => apply(frame, { x, y, z: 0 })) };
  }

  /** Validate the straight-edged extrusions the writer emits, including triangular facets. */
  readsPolygonalExtrusion(t: StepToken | undefined): boolean {
    return this.readsStraightProfile(t, "polygon");
  }

  /** A plain rectangle or a complete straight loop. Never a profile represented only by its envelope. */
  readsBoxProfile(t: StepToken | undefined): boolean {
    return this.readsStraightProfile(t, "box");
  }

  private readsStraightProfile(t: StepToken | undefined, shape: "polygon" | "box"): boolean {
    const profile = this.extrusionProfile(t);
    if (profile?.args[0]?.kind !== "enum" || profile.args[0].value !== "AREA") return false;
    if (profile.type === "IFCRECTANGLEPROFILEDEF") return this.rectangularProfile(profile);
    if (profile.type !== "IFCARBITRARYCLOSEDPROFILEDEF" || profile.args.length !== 3) return false;
    const curve = this.entity(profile.args[2]);
    if (curve?.type === "IFCPOLYLINE") {
      const refs = curve.args[0];
      if (refs?.kind !== "list" || refs.items.length < 4 || (shape === "box" && refs.items.length !== 5)) return false;
      for (const ref of refs.items) {
        const point = this.entity(ref);
        if (point?.type !== "IFCCARTESIANPOINT" || !numberList(point.args[0], 2)) return false;
      }
      // Box evidence checks corners in the kernel. A direct export needs its own closed, non-empty outline.
      if (shape === "box") return true;
      const points = this.curvePoints(curve);
      if (!points) return false;
      const first = points[0]!;
      const last = points[points.length - 1]!;
      if (first.x !== last.x || first.y !== last.y) return false;
      const { areaMm2 } = polygonAreaAndCentroid(points);
      return Number.isFinite(areaMm2) && areaMm2 > 0;
    }
    if (shape !== "box" || curve?.type !== "IFCINDEXEDPOLYCURVE") return false;
    const points = this.entity(curve.args[0]);
    const coords = points?.args[0];
    if (points?.type !== "IFCCARTESIANPOINTLIST2D" || coords?.kind !== "list" || !coords.items.every((c) => numberList(c, 2))) return false;
    // curvePoints validates every segment and drops only a closing index. Without segments
    // the kernel must also see the repeated closing point to distinguish an open outline.
    return curve.args[1]?.kind === "null" ? coords.items.length === 5 : segmentsClose(curve);
  }

  /**
   * What an extruded solid's profile proves exactly, for a generic part: "extrusion" when its outline is all straight
   * edges (a rectangle, or a closed polyline or indexed curve with no arc), "circle" for a solid circle. Null for arcs,
   * holes, hollow or rolled sections, and anything else not read exactly.
   */
  exactProfile(t: StepToken | undefined): "extrusion" | "circle" | null {
    const profile = this.extrusionProfile(t);
    if (profile?.args[0]?.kind !== "enum" || profile.args[0].value !== "AREA") return null;
    if (profile.type === "IFCCIRCLEPROFILEDEF") {
      return profile.args.length === 4 && (profile.args[2]?.kind === "null" || this.readsAxisPlacement(profile.args[2], 2)) && this.positive(profile.args[3]) ? "circle" : null;
    }
    if (this.readsStraightProfile(t, "polygon")) return "extrusion";
    if (profile.type !== "IFCARBITRARYCLOSEDPROFILEDEF" || profile.args.length !== 3) return null;
    const curve = this.entity(profile.args[2]);
    if (curve?.type !== "IFCINDEXEDPOLYCURVE") return null;
    // The display reader can project a 3D list and fill in missing numbers.
    // Exact imports require every coordinate, including intermediate points.
    const points = this.entity(curve.args[0]);
    const coords = points?.args[0];
    if (points?.type !== "IFCCARTESIANPOINTLIST2D" || coords?.kind !== "list" || !coords.items.every((c) => numberList(c, 2))) return null;
    const segments = curve.args[1];
    if (segments?.kind === "list") return segments.items.every((s) => s.kind === "typed" && s.type === "IFCLINEINDEX") && segmentsClose(curve) && this.curvePoints(curve) ? "extrusion" : null;
    // No segments: the points in order, the last the first again.
    const [first, last] = [coords.items[0], coords.items.at(-1)];
    return segments?.kind === "null" && coords.items.length >= 4 && numberList(first, 2) && numberList(last, 2)
      && first.items.every((v, i) => v.value === last.items[i]?.value) && this.curvePoints(curve) ? "extrusion" : null;
  }

  readsRectangularSolid(t: StepToken | undefined): boolean {
    return this.rectangularProfile(this.extrusionProfile(t));
  }

  private rectangularProfile(profile: ReadEntity | null): boolean {
    return profile?.type === "IFCRECTANGLEPROFILEDEF" && profile.args.length === 5
      && (profile.args[2]?.kind === "null" || this.readsAxisPlacement(profile.args[2], 2))
      && this.positive(profile.args[3]) && this.positive(profile.args[4]);
  }

  private positive(t: StepToken | undefined): boolean {
    const value = this.num(t);
    return value !== null && Number.isFinite(value) && value > 0;
  }

  private readsDirection(t: StepToken | undefined, dimensions: 2 | 3): boolean {
    const direction = this.entity(t);
    const ratios = direction?.args[0];
    return direction?.type === "IFCDIRECTION" && numberList(ratios, dimensions)
      && Number.isFinite(Math.hypot(...ratios.items.map((v) => v.value))) && ratios.items.some((v) => v.value !== 0);
  }

  readsAxisPlacement(t: StepToken | undefined, dimensions: 2 | 3): boolean {
    const axis = this.entity(t);
    if (axis?.type !== (dimensions === 3 ? "IFCAXIS2PLACEMENT3D" : "IFCAXIS2PLACEMENT2D") || axis.args.length !== dimensions) return false;
    const point = this.entity(axis.args[0]);
    if (point?.type !== "IFCCARTESIANPOINT" || !numberList(point.args[0], dimensions)) return false;
    if (axis.args.slice(1).some((dir) => dir.kind !== "null" && !this.readsDirection(dir, dimensions))) return false;
    if (dimensions === 2) return true;
    const z = this.direction(axis.args[1], { x: 0, y: 0, z: 1 });
    const x = this.direction(axis.args[2], Math.abs(z.x) > 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 });
    return Math.abs(dot(x, z)) <= 1 - 1e-12;
  }

  /** Read a product's (or a type's) representation items under `frame`. */
  readShape(representation: StepToken | undefined, frame: Frame, opts: ReadShapeOptions = {}): ShapeReading {
    const out: ShapeReading = { extrusions: [], points: [], unread: null };
    // An absent body can inherit its type. A failed read must leave evidence so it cannot.
    if (!representation || representation.kind === "null") return out;
    const shape = this.entity(representation);
    const reps = shape?.args[2]?.kind === "list" ? shape.args[2].items : [];
    if (reps.length === 0) out.unread = UNREADABLE_ITEM;
    for (const rep of this.bodyFirst(reps)) this.readRepresentation(rep, frame, out, opts);
    if (opts.footprints && out.extrusions.length === 0 && out.unread === "a box only") {
      const prism = this.footprintPrism(reps, frame);
      if (prism) {
        out.extrusions.push(prism);
        out.unread = null;
      }
    }
    return out;
  }

  /**
   * A shape written as one bounding box and a FootPrint of one closed straight-edged outline that lies inside that box
   * (within 1 mm): the outline pushed up from the box's bottom to its top. Null for anything else, so nothing is made up.
   */
  footprintPrism(reps: readonly StepToken[], frame: Frame): ImportExtrusion | null {
    const ident = (rep: StepToken) => {
      const v = this.entity(rep)?.args[1];
      return v?.kind === "string" ? v.value.toLowerCase() : "";
    };
    const itemsOf = (rep: StepToken | undefined) => {
      const r = this.entity(rep);
      return r?.args[3]?.kind === "list" ? r.args[3].items : [];
    };
    const boxes = reps.filter((r) => ident(r) === "box");
    const footprints = reps.filter((r) => ident(r) === "footprint");
    if (boxes.length !== 1 || footprints.length !== 1) return null;
    const boxItems = itemsOf(boxes[0]);
    const box = boxItems.length === 1 ? this.entity(boxItems[0]) : null;
    if (box?.type !== "IFCBOUNDINGBOX") return null;
    const corner = this.point(box.args[0]);
    const [dx = 0, dy = 0, dz = 0] = [1, 2, 3].map((i) => (this.num(box.args[i]) ?? 0) * this.scale);
    if (!corner || !(dx > 0 && dy > 0 && dz > 0)) return null;
    // One curve, alone or as the only member of a curve set.
    const footItems = itemsOf(footprints[0]);
    let curve = footItems.length === 1 ? this.entity(footItems[0]) : null;
    if (curve?.type === "IFCGEOMETRICCURVESET" || curve?.type === "IFCGEOMETRICSET") {
      const members = curve.args[0]?.kind === "list" ? curve.args[0].items : [];
      curve = members.length === 1 ? this.entity(members[0]) : null;
    }
    const pts = this.closedCurvePoints(curve);
    if (!pts) return null;
    const inside = (v: number, lo: number, size: number) => v >= lo - FOOTPRINT_IN_BOX_MM && v <= lo + size + FOOTPRINT_IN_BOX_MM;
    if (!pts.every((p) => inside(p.x, corner.x, dx) && inside(p.y, corner.y, dy))) return null;
    return { base: pts.map((p) => apply(frame, { x: p.x, y: p.y, z: corner.z })), along: rotate(frame, { x: 0, y: 0, z: dz }) };
  }

  /** A measurable boundary must actually close, including an indexed curve's last segment. */
  closedCurvePoints(curve: ReadEntity | null): { x: number; y: number }[] | null {
    const read = this.curvePoints(curve);
    // An indexed curve's explicit segments that end where they start close it; `curvePoints` leaves that last point off.
    const pts = read && read.length > 0 && segmentsClose(curve) ? [...read, read[0] as { x: number; y: number }] : read;
    const first = pts?.[0];
    const last = pts?.[pts.length - 1];
    if (!pts || !first || !last || Math.hypot(first.x - last.x, first.y - last.y) > MESH_PRISM_MM || pts.length < 4) return null;
    return pts;
  }

  /** One IfcShapeRepresentation's items under `frame`, into `out`. */
  readRepresentation(rep: StepToken | undefined, frame: Frame, out: ShapeReading, opts: ReadShapeOptions = {}): void {
    const r = this.entity(rep);
    const items = r?.args[3]?.kind === "list" ? r.args[3].items : [];
    // A missing auxiliary Reference item does not invalidate a Body supplied by the type.
    const label = r?.args[1];
    const auxiliary = label?.kind === "string" && label.value.toLowerCase() === "reference";
    if (!auxiliary && items.length === 0) out.unread ??= UNREADABLE_ITEM;
    for (const item of items) {
      if (auxiliary && !this.entity(item)) continue;
      // One item that can't be read (one too big to walk, say) leaves its product linked; it never stops the import.
      try {
        this.item(item, frame, out, 0, opts);
      } catch {
        out.unread ??= UNREADABLE_ITEM;
      }
    }
  }

  /** One item of a body read on its own, as `readRepresentation` reads each (a piece of several, `pieceEvidence`). */
  readItem(item: StepToken, frame: Frame): ShapeReading {
    const out: ShapeReading = { extrusions: [], points: [], unread: null };
    try {
      this.item(item, frame, out, 0, {});
    } catch {
      out.unread ??= UNREADABLE_ITEM;
    }
    return out;
  }

  /** Representations to read: the Body ones (else Box, else every one). */
  bodyFirst(reps: readonly StepToken[]): readonly StepToken[] {
    const id = (rep: StepToken) => {
      const r = this.entity(rep);
      const v = r?.args[1];
      return v?.kind === "string" ? v.value.toLowerCase() : "";
    };
    const body = reps.filter((r) => id(r) === "body");
    if (body.length > 0) return body;
    const box = reps.filter((r) => id(r) === "box");
    return box.length > 0 ? box : reps.filter((r) => !["axis", "footprint", "annotation", "plan"].includes(id(r)));
  }

  /** Both mapped items and type bodies need a measured source frame. axis2 alone can supply a default. */
  private mapDimensions(map: ReadEntity): 2 | 3 | null {
    if (map.type !== "IFCREPRESENTATIONMAP") return null;
    const dimensions = this.entity(map.args[0])?.type === "IFCAXIS2PLACEMENT2D" ? 2 : 3;
    return this.readsAxisPlacement(map.args[0], dimensions) ? dimensions : null;
  }

  readTypeMap(map: ReadEntity | undefined, frame: Frame, out: ShapeReading, opts: ReadShapeOptions): void {
    if (!map || !this.mapDimensions(map)) {
      out.unread ??= "an unresolved representation map origin";
      return;
    }
    this.readRepresentation(map.args[1], compose(frame, this.axis2(map.args[0])), out, opts);
  }

  /** Omitted optional directions and scales have defaults. Unreadable explicit values do not. */
  private readsMapTarget(op: ReadEntity, dimensions: 2 | 3): boolean {
    const type = `IFCCARTESIANTRANSFORMATIONOPERATOR${dimensions}D`;
    const extraScales = op.type === type + "NONUNIFORM" ? dimensions - 1 : 0;
    if ((!extraScales && op.type !== type) || op.args.length !== dimensions + 2 + extraScales) return false;
    const point = this.entity(op.args[2]);
    if (point?.type !== "IFCCARTESIANPOINT" || !numberList(point.args[0], dimensions)) return false;
    return op.args.every((arg, i) => {
      if (i === 2 || arg.kind === "null") return true;
      return i < 2 || (dimensions === 3 && i === 4) ? this.readsDirection(arg, dimensions) : this.positive(arg);
    });
  }

  /** Use the same validated transform for solid geometry and opening volume. */
  private mappedBody(item: ReadEntity, frame: Frame) {
    const map = this.entity(item.args[0]);
    const dimensions = map && this.mapDimensions(map);
    const op = this.entity(item.args[1]);
    if (!map || !dimensions || !op || !this.readsMapTarget(op, dimensions)) return null;
    const rep = this.entity(map.args[1]);
    const items = rep?.args[3];
    if (items?.kind !== "list" || !items.items.length || items.items.some(ref => !this.entity(ref))) return null;
    const target = this.operator(item.args[1]);
    const determinant = dot(cross(target.x, target.y), target.z);
    if (!Number.isFinite(determinant) || determinant === 0) return null;
    return { items: items.items, frame: compose(compose(frame, target), this.axis2(map.args[0])) };
  }

  private item(t: StepToken, frame: Frame, out: ShapeReading, depth: number, opts: ReadShapeOptions): void {
    const e = this.entity(t);
    if (!e || depth > 8) {
      out.unread ??= UNREADABLE_ITEM;
      return;
    }
    switch (e.type) {
      case "IFCEXTRUDEDAREASOLID": {
        const local = compose(frame, this.axis2(e.args[1]));
        const dir = this.direction(e.args[2], { x: 0, y: 0, z: 1 });
        const length = (this.num(e.args[3]) ?? 0) * this.scale;
        const member = opts.memberSections === true;
        const exact = member && this.entity(e.args[0])?.type === "IFCISHAPEPROFILEDEF" ? this.iSection(t) : null;
        const profile = exact ?? this.profile(e.args[0], opts.arcOutlines === true, member);
        if (!profile) {
          out.unread ??= "a section that couldn't be read";
          return;
        }
        if (profile.unread) out.unread ??= profile.unread;
        if (profile.holes) out.holed = true;
        const base = profile.points.map((p) => apply(local, { x: p.x, y: p.y, z: 0 }));
        const along = rotate(local, mul(dir, length));
        // A mapped item can scale the section: by one factor (a circle stays a circle, a rectangle a rectangle), or
        // by different ones (a circle becomes an ellipse; a rectangle turned in its own plane becomes a rhombus, so its
        // corners, not the flag, say whether it is still a rectangle).
        const sx = Math.hypot(local.x.x, local.x.y, local.x.z), sy = Math.hypot(local.y.x, local.y.y, local.y.z);
        const square = Math.abs(dot(local.x, local.y)) <= 1e-9 * sx * sy;
        const even = square && Math.abs(sx - sy) <= 1e-9 * Math.max(sx, sy);
        if (profile.circle && !even) out.unread ??= "a circle scaled unevenly (an ellipse)";
        const circle = profile.circle && even ? { centre: apply(local, { x: profile.circle.cx, y: profile.circle.cy, z: 0 }), radius: profile.circle.r * sx } : null;
        const rectangle = profile.rectangle && even ? { x: profile.rectangle.x * sx, y: profile.rectangle.y * sx } : null;
        const extrusion: ImportExtrusion = {
          base,
          along,
          ...(circle ? { circle } : {}),
          ...(rectangle ? { rectangle } : {}),
          // Re-read only hollow members without curve sampling. A chorded
          // representation of an arc cannot prove the wall thickness.
          ...(member && profile.holes?.length === 1 && this.profile(e.args[0])?.holes?.length === 1 ? { polygonalVoid: true as const } : {}),
          ...(profile.holes ? { holes: profile.holes.map((hole) => hole.map((p) => apply(local, { x: p.x, y: p.y, z: 0 }))) } : {}),
          ...(profile.outerBound ? { outerBound: true as const } : {}),
          // A beam's or column's line: where its solid is placed, which its section is drawn around (maybe off-centre).
          ...(opts.memberSections === true ? { origin: apply(local, { x: 0, y: 0, z: 0 }) } : {}),
          ...(length < 0 ? { negativeDepth: true as const } : {}),
        };
        out.extrusions.push(extrusion);
        for (const p of base) out.points.push(p, add(p, along));
        // A sampled circle can miss its extrema. Project each bounds axis onto the two
        // transformed section axes to find the actual support points, including for mapped items.
        if (extrusion.circle && opts.boundsFrame) {
          const { centre, radius } = extrusion.circle;
          const f = opts.boundsFrame;
          // The section's own unit axes: the radius is already scaled.
          const ux = norm(local.x), uy = norm(local.y);
          for (const axis of [IDENTITY.x, IDENTITY.y, IDENTITY.z, norm(f.x), norm(f.y), norm(f.z)]) {
            const x = dot(axis, ux), y = dot(axis, uy);
            const projection = Math.hypot(x, y);
            if (!projection) continue;
            const offset = mul(add(mul(ux, x), mul(uy, y)), radius / projection);
            const high = add(centre, offset), low = add(centre, mul(offset, -1));
            out.points.push(high, low, add(high, along), add(low, along));
          }
        }
        return;
      }
      case "IFCBOOLEANCLIPPINGRESULT":
      case "IFCBOOLEANRESULT": {
        const first: ShapeReading = { extrusions: [], points: [], unread: null };
        this.item(e.args[1] ?? { kind: "null" }, frame, first, depth + 1, opts);
        // Revit often writes a cut whose plane lies on the wall's face: it removes nothing, so the wall reads as uncut.
        const cuts = !this.removesNothing(e, frame, first);
        const one = cuts && opts.topCuts && !first.unread && !first.holed && first.extrusions.length === 1 && !first.extrusions[0]?.circle ? (first.extrusions[0] as ImportExtrusion) : null;
        // A plane cutting the top off one upright extrusion: kept on it, for a wall to take as its top.
        const top = one ? clipTopCut(this, e, frame) : null;
        // A plane cutting the foot off (level or not): kept on it, for a wall to take as its foot, so the rule knows the
        // foot was cut wherever it now starts.
        const foot = one && !top ? clipFootCut(this, e, frame) : null;
        // A plane square to a box that takes a slab off it right across (an end, one face): the box left.
        const trimmed = one && !top && !foot ? trimmedBox(this, e, frame, one) : null;
        if (trimmed) {
          out.extrusions.push(trimmed);
          for (const p of trimmed.base) out.points.push(p, add(p, trimmed.along));
        } else {
          out.extrusions.push(...(top ? [withTopCut(one as ImportExtrusion, top)] : foot ? [withFootCut(one as ImportExtrusion, foot)] : first.extrusions));
          out.points.push(...first.points);
        }
        if (first.holed) out.holed = true;
        if (first.topCut || top) out.topCut = true;
        if (first.footCut || foot || trimmed?.footCuts) out.footCut = true;
        if (first.unread) out.unread ??= first.unread;
        if (cuts && !top && !trimmed && !foot) out.unread ??= "cut by another shape";
        return;
      }
      case "IFCMAPPEDITEM": {
        const mapped = this.mappedBody(e, frame);
        if (!mapped) {
          out.unread ??= "an unresolved representation map or transformation";
          return;
        }
        for (const item of mapped.items) this.item(item, mapped.frame, out, depth + 1, opts);
        return;
      }
      case "IFCBOUNDINGBOX": {
        const c = this.point(e.args[0]) ?? { x: 0, y: 0, z: 0 };
        const [dx, dy, dz] = [1, 2, 3].map((i) => (this.num(e.args[i]) ?? 0) * this.scale);
        for (const sx of [0, 1]) for (const sy of [0, 1]) for (const sz of [0, 1]) out.points.push(apply(frame, { x: c.x + sx * (dx ?? 0), y: c.y + sy * (dy ?? 0), z: c.z + sz * (dz ?? 0) }));
        out.unread ??= "a box only";
        return;
      }
      case "IFCTRIANGULATEDFACESET":
      case "IFCPOLYGONALFACESET": {
        // Revit's IFC4 Reference View writes every body so: a closed set that is one prism reads as one, as a brep does.
        const prism = opts.meshPrisms || opts.meshPrismsAlong ? this.fitFaces(this.faceSetFaces(e, frame), opts) : null;
        if (prism && typeof prism !== "string") {
          this.pushPrism(prism, out);
          return;
        }
        if (opts.explainFaces) out.facesWhy ??= roomFacesWhy(this.faceSetFaces(e, frame), prism ?? "");
        const list = this.entity(e.args[0]);
        const coords = list?.args[0]?.kind === "list" ? list.args[0].items : [];
        for (const c of coords) {
          if (c.kind !== "list") continue;
          const [x, y, z] = c.items.map((i) => (this.num(i) ?? 0) * this.scale);
          out.points.push(apply(frame, { x: x ?? 0, y: y ?? 0, z: z ?? 0 }));
        }
        out.unread ??= "a mesh";
        return;
      }
      case "IFCFACETEDBREP": {
        // ArchiCAD writes many walls as a brep (its "elements with junctions" export): one that is a straight upright prism reads as one.
        let prism = opts.meshPrisms ? this.meshPrism(e.args[0], frame) : opts.meshPrismsAlong ? this.meshPrismAlong(e.args[0], frame) : null;
        if (typeof prism === "string" && opts.meshPrisms) prism = this.shellCuts(e.args[0], frame, opts) ?? prism;
        // Failing those, the shared path: its faces, triangles put back together (`fitFaces`).
        if (typeof prism === "string") {
          const again = this.fitFaces(this.shellFaces(e.args[0], frame, opts.explainFaces), opts);
          if (again && typeof again !== "string") prism = again;
        } else if (prism && opts.memberSections) prism = roundMemberPrism(prism);
        // A brep says its shell is closed; a room's faces must show it, and enclose the prism's volume (`roomPrismProblem`).
        if (prism && typeof prism !== "string" && opts.explainFaces) prism = roomPrismProblem(this.shellFaces(e.args[0], frame, true), prism) ?? prism;
        if (prism && typeof prism !== "string") {
          this.pushPrism(prism, out);
          return;
        }
        if (opts.explainFaces) out.facesWhy ??= roomFacesWhy(this.shellFaces(e.args[0], frame, true), prism ?? "");
        this.brepPoints(e.args[0], frame, out);
        out.unread ??= "a mesh";
        return;
      }
      // Sets of faces, open or closed (Revit writes many door and window families this way): their corners, like a brep's.
      case "IFCFACEBASEDSURFACEMODEL":
      case "IFCSHELLBASEDSURFACEMODEL": {
        const sets = e.args[0]?.kind === "list" ? e.args[0].items : [];
        // One closed set of faces is a solid like a brep's shell (Revit writes "Compound Ceiling" coverings so): a prism reads as one.
        const prism = sets.length === 1 && (opts.meshPrisms || opts.meshPrismsAlong)
          ? this.fitFaces(this.shellFaces(sets[0], frame, opts.explainFaces), opts, () => this.shellCuts(sets[0], frame, opts))
          : null;
        if (prism && typeof prism !== "string") {
          this.pushPrism(prism, out);
          return;
        }
        if (opts.explainFaces) out.facesWhy ??= sets.length === 1 ? roomFacesWhy(this.shellFaces(sets[0], frame, true), prism ?? "") : ROOM_SEPARATE_SOLIDS;
        for (const set of sets) this.brepPoints(set, frame, out);
        // Several sets: several solids (a joist's chords and webs), none of them the whole member.
        out.unread ??= sets.length > 1 ? SEPARATE_SOLIDS : "a mesh";
        return;
      }
      default:
        out.unread ??= `a ${e.type.replace(/^IFC/, "").toLowerCase()} shape`;
    }
  }

  /** Extra cuts on an upright prism. Both breps and closed surface sets use the same readers. */
  private shellCuts(shellRef: StepToken | undefined, frame: Frame, opts: ReadShapeOptions): ImportExtrusion | null {
    if (opts.slottedPrisms) {
      const slotted = this.slottedPrism(shellRef, frame);
      if (slotted) return slotted;
    }
    if (opts.notchedPrisms) {
      const notched = this.notchedPrism(shellRef, frame);
      if (typeof notched !== "string") return notched;
    }
    return opts.topCuts ? cappedPrism(this, shellRef, frame, MESH_PRISM_MAX_FACES) : null;
  }

  /**
   * A DIFFERENCE with a half-space that leaves every corner of the first solid on the kept side (within 1 mm).
   * Bounded half-spaces are tested as their whole plane: if the plane misses the solid, the bounded part does too.
   * Only exact corners count: extrusions of a polyline or rectangle, nothing curved or approximated.
   */
  private removesNothing(e: ReadEntity, frame: Frame, first: ShapeReading): boolean {
    if (e.args[0]?.kind !== "enum" || e.args[0].value !== "DIFFERENCE") return false;
    if (first.unread || first.extrusions.length === 0 || first.extrusions.some((x) => x.circle)) return false;
    const cut = this.entity(e.args[2]);
    if (!cut || !["IFCHALFSPACESOLID", "IFCPOLYGONALBOUNDEDHALFSPACE", "IFCBOXEDHALFSPACE"].includes(cut.type)) return false;
    const plane = this.entity(cut.args[0]);
    if (plane?.type !== "IFCPLANE") return false;
    const local = compose(frame, this.axis2(plane.args[0]));
    const flag = cut.args[1];
    if (flag?.kind !== "enum" || (flag.value !== "T" && flag.value !== "F")) return false;
    // AgreementFlag TRUE: the plane's normal points away from the half-space's material, the part that is removed.
    const removedSide = flag.value === "T" ? -1 : 1;
    const normal = this.planeNormal(local);
    if (!normal) return false;
    return first.points.every((p) => removedSide * dot(normal, add(p, mul(local.o, -1))) <= 1);
  }

  /** A prism read from a mesh, as the shape: its corners its points. */
  private pushPrism(prism: ImportExtrusion, out: ShapeReading): void {
    out.extrusions.push(prism);
    if (prism.holes) out.holed = true;
    if (prism.topCuts) out.topCut = true;
    if (prism.footCuts) out.footCut = true;
    for (const p of prism.base) out.points.push(p, add(p, prism.along));
  }

  /**
   * A closed shell that is one footprint pushed straight up, as that extrusion: every face either flat at its bottom
   * or its top (within 0.5 mm) or an upright rectangle, the upright faces on one side reaching from its bottom to its
   * top between them (ArchiCAD splits a face where a door's floor meets it), and the upright faces' feet closing round
   * one outline and any holes inside it (a hole is a loop the bottom and top have cut out of them, its sides running
   * the whole height), with every corner of the flat faces on one of those loops. Else, in words, why not (for reports
   * and research only: the shape stays "a mesh").
   */
  meshPrism(shellRef: StepToken | undefined, frame: Frame): ImportExtrusion | string {
    const faces = this.shellFaces(shellRef, frame);
    return typeof faces === "string" ? faces : GeometryReader.meshPrismOf(faces);
  }

  /**
   * Faces (world space) that are one footprint pushed straight up, as that extrusion: see `meshPrism`.
   * Else, in words, why not.
   */
  static meshPrismOf(input: readonly MeshFace[]): ImportExtrusion | string {
    if (input.length < 5) return "fewer than five faces";
    if (input.length > MESH_PRISM_MAX_FACES) return overLimit(input.length, "faces", MESH_PRISM_MAX_FACES, "searched for a prism");
    // Each face's corners, its outer loop's and its holes' together.
    const faces = input.map((f) => ({ pts: f.loops.flat(), holed: f.loops.length > 1 }));
    let zMin = Infinity;
    let zMax = -Infinity;
    for (const { pts } of faces) {
      for (const p of pts) {
        zMin = Math.min(zMin, p.z);
        zMax = Math.max(zMax, p.z);
      }
    }
    if (!(zMax - zMin > 1)) return "flat";
    const atTop = (z: number): boolean | null => (Math.abs(z - zMin) <= MESH_PRISM_MM ? false : Math.abs(z - zMax) <= MESH_PRISM_MM ? true : null);
    const parts: { a: ImportPoint; b: ImportPoint; lo: number; hi: number }[] = [];
    const capPoints: ImportPoint[] = [];
    let bottoms = 0;
    let tops = 0;
    for (const { pts, holed } of faces) {
      const up = pts.map((p) => atTop(p.z));
      if (!up.includes(null) && up.every((t) => t === up[0])) {
        if (up[0]) tops += 1;
        else bottoms += 1;
        capPoints.push(...pts);
        continue;
      }
      // Only a flat face may have holes in it: they are where holes run through the solid.
      if (holed) return "a face with a hole in it";
      // An upright face: an upright rectangle, its corners on one line in plan. ArchiCAD splits an end face where a
      // door's floor meets it, so a face may cover only part of the height; the parts must add up to the whole.
      const far = (from: ImportPoint): ImportPoint => pts.reduce((best, p) => (Math.hypot(p.x - from.x, p.y - from.y) > Math.hypot(best.x - from.x, best.y - from.y) ? p : best), from);
      const b = far(pts[0] as ImportPoint);
      const a = far(b);
      const l = Math.hypot(b.x - a.x, b.y - a.y);
      if (l < MESH_PRISM_MM) return "a side face that isn't upright";
      const ux = (b.x - a.x) / l;
      const uy = (b.y - a.y) / l;
      const [lo, hi] = range(pts.map((p) => p.z));
      if (!(hi - lo > MESH_PRISM_MM)) return "a flat face between its bottom and its top";
      const span = [[Infinity, -Infinity], [Infinity, -Infinity]] as [number, number][];
      for (const p of pts) {
        if (Math.abs((p.x - a.x) * uy - (p.y - a.y) * ux) > MESH_PRISM_MM) return "a side face that isn't upright";
        const t = (p.x - a.x) * ux + (p.y - a.y) * uy;
        const atLo = Math.abs(p.z - lo) <= MESH_PRISM_MM;
        const atHi = Math.abs(p.z - hi) <= MESH_PRISM_MM;
        if (!atLo && !atHi && Math.abs(t) > MESH_PRISM_MM && Math.abs(t - l) > MESH_PRISM_MM) return "corners between its bottom and its top";
        if (atLo || atHi) {
          const s = span[atHi ? 1 : 0] as [number, number];
          s[0] = Math.min(s[0], t);
          s[1] = Math.max(s[1], t);
        }
      }
      const [foot, head] = span as [[number, number], [number, number]];
      if (Math.abs(foot[0] - head[0]) > MESH_PRISM_MM || Math.abs(foot[1] - head[1]) > MESH_PRISM_MM) return "a side face wider at its head than at its foot, or narrower";
      if (foot[1] - foot[0] < MESH_PRISM_MM) continue;
      const at = (t: number): ImportPoint => ({ x: a.x + ux * t, y: a.y + uy * t, z: zMin });
      parts.push({ a: at(foot[0]), b: at(foot[1]), lo, hi });
    }
    const same = (p: ImportPoint, q: ImportPoint): boolean => Math.hypot(p.x - q.x, p.y - q.y) <= MESH_PRISM_MM;
    // Parts of one upright side, put together: they must reach from the bottom to the top with no gap.
    const sides: [ImportPoint, ImportPoint][] = [];
    while (parts.length > 0) {
      const one = parts.pop() as (typeof parts)[number];
      const group = [one];
      for (let i = parts.length - 1; i >= 0; i--) {
        const q = parts[i] as (typeof parts)[number];
        if ((same(q.a, one.a) && same(q.b, one.b)) || (same(q.a, one.b) && same(q.b, one.a))) group.push(...parts.splice(i, 1));
      }
      group.sort((x, y) => x.lo - y.lo);
      let reach = zMin;
      for (const g of group) {
        if (g.lo > reach + MESH_PRISM_MM) return "corners between its bottom and its top";
        reach = Math.max(reach, g.hi);
      }
      if (reach < zMax - MESH_PRISM_MM) return "corners between its bottom and its top";
      sides.push([one.a, one.b]);
    }
    if (bottoms === 0 || tops === 0) return "no flat bottom or top";
    // The feet of the upright faces, end to end round closed loops.
    const loops: ImportPoint[][] = [];
    for (let first = sides.pop(); first; first = sides.pop()) {
      const loop: ImportPoint[] = [first[0]];
      let cur = first[1];
      while (!same(cur, first[0])) {
        const i = sides.findIndex(([p, q]) => same(p, cur) || same(q, cur));
        const next = sides[i];
        if (!next) return "upright sides that don't close round one outline";
        sides.splice(i, 1);
        loop.push(cur);
        cur = same(next[0], cur) ? next[1] : next[0];
      }
      if (loop.length < 3) return "upright sides that don't close round one outline";
      loops.push(loop);
    }
    if (loops.length === 0) return "no upright sides";
    // The widest loop is the outline; every other one a hole inside it.
    const area = (loop: readonly ImportPoint[]): number => Math.abs(loop.reduce((sum, p, i) => {
      const q = loop[(i + 1) % loop.length] as ImportPoint;
      return sum + p.x * q.y - q.x * p.y;
    }, 0)) / 2;
    loops.sort((p, q) => area(q) - area(p));
    const [outline, ...holes] = loops as [ImportPoint[], ...ImportPoint[][]];
    const inside = (p: ImportPoint): boolean => outline.reduce((odd, s, i) => {
      const e = outline[(i + 1) % outline.length] as ImportPoint;
      return (s.y > p.y) !== (e.y > p.y) && p.x < s.x + ((p.y - s.y) * (e.x - s.x)) / (e.y - s.y) ? !odd : odd;
    }, false);
    if (!holes.every((hole) => hole.every(inside))) return "more than one outline (pieces side by side)";
    // Every corner of the bottom and top on one of those loops: nothing else inside the outline, so it is the whole footprint.
    const onLoop = (p: ImportPoint, loop: readonly ImportPoint[]): boolean => loop.some((s, i) => {
      const e = loop[(i + 1) % loop.length] as ImportPoint;
      const l = Math.hypot(e.x - s.x, e.y - s.y);
      if (l < 1e-9) return same(p, s);
      const t = Math.max(0, Math.min(l, ((p.x - s.x) * (e.x - s.x) + (p.y - s.y) * (e.y - s.y)) / l));
      return Math.hypot(s.x + ((e.x - s.x) * t) / l - p.x, s.y + ((e.y - s.y) * t) / l - p.y) <= MESH_PRISM_MM;
    });
    if (!capPoints.every((p) => loops.some((loop) => onLoop(p, loop)))) return "a bottom or top with a corner inside its outline";
    return { base: outline, along: { x: 0, y: 0, z: zMax - zMin }, ...(holes.length > 0 ? { holes } : {}) };
  }

  /**
   * A shell's faces (an IfcClosedShell, IfcOpenShell or IfcConnectedFaceSet of IfcPolyLoop bounds) in world space,
   * each its loops with the outer bound first. Else, in words, why not. For a room (`room`), each bound's Orientation
   * flag is honoured (.F. runs its points the other way), and a face with no IfcFaceOuterBound takes its largest loop
   * as its outline, as IFC allows a face whose bounds are all IfcFaceBound, listed in any order.
   */
  shellFaces(shellRef: StepToken | undefined, frame: Frame, room = false, maxFaces = MESH_MAX_PIECES): MeshFace[] | string {
    const shell = this.entity(shellRef);
    const faceRefs = shell?.args[0]?.kind === "list" ? shell.args[0].items : [];
    if (faceRefs.length > maxFaces) return overLimit(faceRefs.length, "faces", maxFaces, "read as faces");
    const faces: MeshFace[] = [];
    for (const f of faceRefs) {
      const bounds = this.entity(f)?.args[0];
      if (bounds?.kind !== "list" || bounds.items.length === 0) return "a face that couldn't be read";
      // The outer bound first (IfcFaceOuterBound), then the holes, each in the order the file lists them.
      const sorted = [...bounds.items].sort((a, b) => Number(this.entity(b)?.type === "IFCFACEOUTERBOUND") - Number(this.entity(a)?.type === "IFCFACEOUTERBOUND"));
      const loops: ImportPoint[][] = [];
      for (const bound of sorted) {
        const loop = this.entity(this.entity(bound)?.args[0]);
        const refs = loop?.type === "IFCPOLYLOOP" && loop.args[0]?.kind === "list" ? loop.args[0].items : [];
        if (refs.length < 3) return "a face that couldn't be read";
        const pts: ImportPoint[] = [];
        for (const r of refs) {
          const q = this.point(r);
          if (!q) return "a face that couldn't be read";
          pts.push(apply(frame, q));
        }
        const flag = this.entity(bound)?.args[1];
        loops.push(room && flag?.kind === "enum" && flag.value === "F" ? pts.reverse() : pts);
      }
      if (room && loops.length > 1 && !sorted.some((b) => this.entity(b)?.type === "IFCFACEOUTERBOUND")) {
        const size = (loop: readonly ImportPoint[]): number => Math.hypot(...Object.values(areaVector(loop)));
        const largest = loops.reduce((best, loop) => (size(loop) > size(best) ? loop : best));
        loops.splice(loops.indexOf(largest), 1);
        loops.unshift(largest);
      }
      faces.push({ loops });
    }
    return faces;
  }

  /**
   * An IfcTriangulatedFaceSet's or IfcPolygonalFaceSet's faces in world space (through its PnIndex when it has one),
   * each its loops with the outer bound first. Else, in words, why not.
   */
  faceSetFaces(e: ReadEntity, frame: Frame, maxFaces = MESH_MAX_PIECES, maxCorners = MESH_MAX_CORNERS): MeshFace[] | string {
    const triangles = e.type === "IFCTRIANGULATEDFACESET";
    // Closed is optional. A missing flag still needs the topology check in fitFaces.
    // An explicitly open surface cannot become a solid just because its edges coincide.
    const closed = e.args[triangles ? 2 : 1];
    if (closed?.kind !== "null" && !(closed?.kind === "enum" && closed.value.toUpperCase() === "T")) return "an open or invalid face set";
    const faceRefs = triangles ? (e.args[3]?.kind === "list" ? e.args[3].items : []) : e.args[2]?.kind === "list" ? e.args[2].items : [];
    if (faceRefs.length === 0) return "no faces";
    if (faceRefs.length > maxFaces) return overLimit(faceRefs.length, "faces", maxFaces, "read as faces");
    const list = this.entity(e.args[0]);
    const coords = list?.args[0]?.kind === "list" ? list.args[0].items : [];
    const points = coords.map((c) => {
      if (c.kind !== "list" || c.items.length < 3) return null;
      const [x, y, z] = c.items.map((i) => this.num(i));
      return x === null || y === null || z === null || x === undefined || y === undefined || z === undefined ? null : apply(frame, { x: x * this.scale, y: y * this.scale, z: z * this.scale });
    });
    const pnRef = triangles ? e.args[4] : e.args[3];
    const pn = pnRef?.kind === "list" ? pnRef.items.map((i) => this.num(i)) : null;
    const corner = (t: StepToken): ImportPoint | null => {
      const k = this.num(t);
      if (k === null || !Number.isInteger(k)) return null;
      const at = pn ? pn[k - 1] : k;
      return typeof at === "number" && Number.isInteger(at) ? (points[at - 1] ?? null) : null;
    };
    let corners = 0;
    // Stop reading at the configured budget. We only know a lower bound
    // because later faces and holes have not been visited.
    const loopProblem = () => corners > maxCorners
      ? overLimit(corners, "face corners", maxCorners, "read as faces", "minimum")
      : "a face that couldn't be read";
    const loopOf = (t: StepToken | undefined): ImportPoint[] | null => {
      const items = t?.kind === "list" ? t.items : [];
      corners += items.length;
      if (corners > maxCorners) return null;
      const pts = items.map(corner);
      return pts.length >= 3 && pts.every((p): p is ImportPoint => p !== null) ? pts : null;
    };
    const faces: MeshFace[] = [];
    for (const f of faceRefs) {
      if (triangles) {
        const loop = loopOf(f);
        if (!loop || loop.length !== 3) return loopProblem();
        faces.push({ loops: [loop] });
        continue;
      }
      const face = this.entity(f);
      if (face?.type !== "IFCINDEXEDPOLYGONALFACE" && face?.type !== "IFCINDEXEDPOLYGONALFACEWITHVOIDS") return "a face that couldn't be read";
      const outer = loopOf(face.args[0]);
      if (!outer) return loopProblem();
      const loops = [outer];
      if (face.type === "IFCINDEXEDPOLYGONALFACEWITHVOIDS") {
        const inner = face.args[1];
        if (inner?.kind !== "list" || inner.items.length === 0) return "a face that couldn't be read";
        for (const hole of inner.items) {
          const loop = loopOf(hole);
          if (!loop) return loopProblem();
          loops.push(loop);
        }
      }
      faces.push({ loops });
    }
    return faces;
  }

  /**
   * Closed faces read as one prism, as `meshPrisms` or `meshPrismsAlong` ask: as they are, and failing that with
   * neighbouring faces in one plane put together (`mergeCoplanar`: a triangulated solid's triangles back into its
   * faces). A member may also be a faceted round bar.
   * Null when neither is asked for; else, in words, why not.
   */
  private fitFaces(faces: readonly MeshFace[] | string, opts: ReadShapeOptions, shellCuts?: () => ImportExtrusion | null): ImportExtrusion | string | null {
    if (!opts.meshPrisms && !opts.meshPrismsAlong) return null;
    if (typeof faces === "string") return faces;
    const corners = faces.reduce((n, f) => n + f.loops.reduce((m, loop) => m + loop.length, 0), 0);
    if (corners > MESH_MAX_CORNERS) return overLimit(corners, "face corners", MESH_MAX_CORNERS, "read as one prism");
    // A room's side may be split across or along, its edges meeting in a T: it still closes (`closedRoomFaces`).
    if (!(opts.explainFaces ? closedRoomFaces(faces) : closedMesh(faces))) return "faces that don't close round a solid";
    const fit = (set: readonly MeshFace[]) => (opts.meshPrisms ? GeometryReader.meshPrismOf(set) : meshPrismAlongOf(set));
    let prism = fit(faces);
    // Surface models do not promise closure. Only try the extra cuts once every edge has a mate.
    if (typeof prism === "string" && opts.meshPrisms && shellCuts) prism = shellCuts() ?? prism;
    if (typeof prism === "string") {
      const merged = mergeCoplanar(faces);
      if (merged.length < faces.length) prism = fit(merged);
      // A member, read by its size: within the tessellation's tolerance (`capPrismOf`).
      if (typeof prism === "string" && opts.memberSections) {
        if (opts.meshPrisms) prism = capPrismOf(merged, faces);
        else {
          const t = upAlongEnds(merged);
          const tolerant = typeof t === "string" ? t : capPrismOf(t.into(merged), t.into(faces));
          prism = typeof tolerant === "string" || typeof t === "string" ? tolerant : t.out(tolerant);
        }
      }
    }
    // A room's faces must also enclose the prism's volume: two solids in one shell read as a room with a hole otherwise.
    if (typeof prism !== "string" && opts.explainFaces) return roomPrismProblem(faces, prism) ?? prism;
    return typeof prism !== "string" && opts.memberSections ? roundMemberPrism(prism) : prism;
  }

  /**
   * A closed shell that is one footprint pushed straight up but for thin slots cut into it, as the prism without them:
   * one flat bottom and one flat top, each the same outline with no holes in it, every corner over that outline (on it
   * or inside it), and every corner between the bottom and the top in a band no higher than `MESH_SLOT_MM`. Every edge
   * is then on the outline at the bottom or the top, upright on the outline from the bottom or to the top, or inside
   * one band, so all the shell leaves out of the prism lies in those bands. A slot reaching the bottom or top, a hole or a step taller than a
   * band, or a shaft (a hole in the bottom and top) isn't read: null.
   */
  slottedPrism(shellRef: StepToken | undefined, frame: Frame): ImportExtrusion | null {
    const shell = this.entity(shellRef);
    const faceRefs = shell?.args[0]?.kind === "list" ? shell.args[0].items : [];
    if (faceRefs.length < 6 || faceRefs.length > MESH_PRISM_MAX_FACES) return null;
    // Each face's loops, its outer bound first.
    const faces: ImportPoint[][][] = [];
    for (const f of faceRefs) {
      const bounds = this.entity(f)?.args[0];
      if (bounds?.kind !== "list" || bounds.items.length === 0) return null;
      const loops: ImportPoint[][] = [];
      for (const bound of bounds.items) {
        const loop = this.entity(this.entity(bound)?.args[0]);
        const refs = loop?.type === "IFCPOLYLOOP" && loop.args[0]?.kind === "list" ? loop.args[0].items : [];
        const pts = refs.map((r) => this.point(r));
        if (pts.length < 3 || pts.some((p) => !p)) return null;
        loops.push(pts.map((p) => apply(frame, p as ImportPoint)));
      }
      faces.push(loops);
    }
    const all = faces.flat(2);
    const [zMin, zMax] = range(all.map((p) => p.z));
    if (!(zMax - zMin > MESH_SLOT_MM)) return null;
    const at = (z: number, level: number): boolean => Math.abs(z - level) <= MESH_PRISM_MM;
    const caps = (level: number) => faces.filter((loops) => loops.every((loop) => loop.every((p) => at(p.z, level))));
    const bottom = caps(zMin);
    const top = caps(zMax);
    if (bottom.length !== 1 || top.length !== 1 || bottom[0]?.length !== 1 || top[0]?.length !== 1) return null;
    const outline = bottom[0][0] as ImportPoint[];
    const roof = top[0][0] as ImportPoint[];
    const same = (p: ImportPoint, q: ImportPoint): boolean => Math.hypot(p.x - q.x, p.y - q.y) <= MESH_PRISM_MM;
    const onOutline = (p: ImportPoint): boolean => outline.some((s, i) => {
      const e = outline[(i + 1) % outline.length] as ImportPoint;
      const l = Math.hypot(e.x - s.x, e.y - s.y);
      if (l < 1e-9) return same(p, s);
      const t = Math.max(0, Math.min(l, ((p.x - s.x) * (e.x - s.x) + (p.y - s.y) * (e.y - s.y)) / l));
      return Math.hypot(s.x + ((e.x - s.x) * t) / l - p.x, s.y + ((e.y - s.y) * t) / l - p.y) <= MESH_PRISM_MM;
    });
    const inside = (p: ImportPoint): boolean => onOutline(p) || outline.reduce((odd, s, i) => {
      const e = outline[(i + 1) % outline.length] as ImportPoint;
      return (s.y > p.y) !== (e.y > p.y) && p.x < s.x + ((p.y - s.y) * (e.x - s.x)) / (e.y - s.y) ? !odd : odd;
    }, false);
    // The top is the bottom's outline: each one's corners on the other's edges, and its corners at the same places.
    const onRoof = (p: ImportPoint): boolean => roof.some((s, i) => {
      const e = roof[(i + 1) % roof.length] as ImportPoint;
      const l = Math.hypot(e.x - s.x, e.y - s.y);
      if (l < 1e-9) return same(p, s);
      const t = Math.max(0, Math.min(l, ((p.x - s.x) * (e.x - s.x) + (p.y - s.y) * (e.y - s.y)) / l));
      return Math.hypot(s.x + ((e.x - s.x) * t) / l - p.x, s.y + ((e.y - s.y) * t) / l - p.y) <= MESH_PRISM_MM;
    });
    if (!roof.every(onOutline) || !outline.every(onRoof)) return null;
    if (!all.every(inside)) return null;
    // The heights between the bottom and the top, in bands no higher than a slot.
    const mids = [...new Set(all.filter((p) => p.z > zMin + MESH_PRISM_MM && p.z < zMax - MESH_PRISM_MM).map((p) => p.z))].sort((a, b) => a - b);
    if (mids.length === 0) return null;
    const bands: [number, number][] = [];
    for (const z of mids) {
      const band = bands[bands.length - 1];
      if (band && z - band[0] <= MESH_SLOT_MM) band[1] = z;
      else bands.push([z, z]);
    }
    if (bands.some(([lo, hi]) => lo - zMin <= MESH_PRISM_MM || zMax - hi <= MESH_PRISM_MM)) return null;
    const band = (z: number): number => bands.findIndex(([lo, hi]) => z >= lo - MESH_PRISM_MM && z <= hi + MESH_PRISM_MM);
    const mid = (p: ImportPoint, q: ImportPoint): ImportPoint => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, z: (p.z + q.z) / 2 });
    for (const loop of faces.flat()) {
      for (let i = 0; i < loop.length; i++) {
        const p = loop[i] as ImportPoint;
        const q = loop[(i + 1) % loop.length] as ImportPoint;
        const level = (at(p.z, zMin) && at(q.z, zMin)) || (at(p.z, zMax) && at(q.z, zMax));
        if (level && onOutline(p) && onOutline(q) && onOutline(mid(p, q))) continue;
        // Upright on the outline from the bottom or to the top: a side's edge, or where a slot splits a side.
        if (same(p, q) && onOutline(p) && [p.z, q.z].some((z) => at(z, zMin) || at(z, zMax))) continue;
        const b = band(p.z);
        if (b >= 0 && b === band(q.z)) continue;
        return null;
      }
    }
    return { base: outline.map((p) => ({ x: p.x, y: p.y, z: zMin })), along: { x: 0, y: 0, z: zMax - zMin } };
  }

  /**
   * A closed shell that is one flat footprint pushed straight up but for shallow notches, slots and rebates cut into
   * it, as the prism without them (see `notchedPrismFromFaces`). Else, in words, why not (for reports and research only).
   */
  notchedPrism(shellRef: StepToken | undefined, frame: Frame): ImportExtrusion | string {
    const shell = this.entity(shellRef);
    const faceRefs = shell?.args[0]?.kind === "list" ? shell.args[0].items : [];
    if (faceRefs.length < 6) return "fewer than six faces";
    if (faceRefs.length > MESH_PRISM_MAX_FACES) return "too many faces";
    // Each face's loops, its outer bound first, and the face's area vector (Newell's, the bounds' orientation applied).
    const faces: NotchedPrismFace[] = [];
    for (const f of faceRefs) {
      const bounds = this.entity(f)?.args[0];
      if (bounds?.kind !== "list" || bounds.items.length === 0) return "a face that couldn't be read";
      const loops: ImportPoint[][] = [];
      const normal = { x: 0, y: 0, z: 0 };
      for (const bound of bounds.items) {
        const b = this.entity(bound);
        const loop = this.entity(b?.args[0]);
        const refs = loop?.type === "IFCPOLYLOOP" && loop.args[0]?.kind === "list" ? loop.args[0].items : [];
        const pts = refs.map((r) => this.point(r));
        if (pts.length < 3 || pts.some((p) => !p)) return "a face that couldn't be read";
        const placed = pts.map((p) => apply(frame, p as ImportPoint));
        const sense = b?.args[1]?.kind === "enum" && b.args[1].value === "F" ? -1 : 1;
        placed.forEach((p, i) => {
          const q = placed[(i + 1) % placed.length] as ImportPoint;
          normal.x += (sense * (p.y - q.y) * (p.z + q.z)) / 2;
          normal.y += (sense * (p.z - q.z) * (p.x + q.x)) / 2;
          normal.z += (sense * (p.x - q.x) * (p.y + q.y)) / 2;
        });
        loops.push(placed);
      }
      faces.push({ loops, normal });
    }
    return notchedPrismFromFaces(faces);
  }

  /**
   * A closed shell that is one section pushed straight along its longest edge, as that extrusion: `meshPrism` read
   * with that edge as up, and the answer turned back. Else, in words, why not.
   */
  meshPrismAlong(shellRef: StepToken | undefined, frame: Frame): ImportExtrusion | string {
    const faces = this.shellFaces(shellRef, frame);
    return typeof faces === "string" ? faces : meshPrismAlongOf(faces);
  }

  private brepPoints(shellRef: StepToken | undefined, frame: Frame, out: ShapeReading): void {
    const shell = this.entity(shellRef);
    const faces = shell?.args[0]?.kind === "list" ? shell.args[0].items : [];
    for (const f of faces) {
      const face = this.entity(f);
      const bounds = face?.args[0]?.kind === "list" ? face.args[0].items : [];
      for (const b of bounds) {
        const loop = this.entity(this.entity(b)?.args[0]);
        const pts = loop?.args[0]?.kind === "list" ? loop.args[0].items : [];
        for (const p of pts) {
          const q = this.point(p);
          if (q) out.points.push(apply(frame, q));
        }
      }
    }
  }

  /**
   * IfcCartesianTransformationOperator3D as a frame: its axes times its scale. The NONUNIFORM kind scales its y and z
   * axes by Scale2 and Scale3 (each the common Scale when unset).
   */
  operator(t: StepToken | undefined): Frame {
    const e = this.entity(t);
    if (!e) return IDENTITY;
    const o = this.point(e.args[2]) ?? { x: 0, y: 0, z: 0 };
    const k = this.num(e.args[3]) ?? 1;
    const planar = e.type.startsWith("IFCCARTESIANTRANSFORMATIONOPERATOR2D");
    const uneven = e.type.endsWith("NONUNIFORM");
    const k2 = uneven ? (this.num(e.args[planar ? 4 : 5]) ?? k) : k;
    const k3 = planar ? 1 : uneven ? (this.num(e.args[6]) ?? k) : k;
    const x = this.direction(e.args[0], { x: 1, y: 0, z: 0 });
    const zGiven = this.direction(e.args[4], { x: 0, y: 0, z: 1 });
    const y = this.direction(e.args[1], cross(zGiven, x));
    const z = planar || (e.args[4] && e.args[4].kind !== "null") ? zGiven : cross(x, y);
    return { o, x: mul(x, k), y: mul(y, k2), z: mul(z, k3) };
  }

  /**
   * A profile in its own plane: points (closed, in order), and whether it is a rectangle or a circle. `holes`: the
   * outlines cut through it, when every one was read. `outerBound`: the points are only the profile's outer bound (a
   * hollow section, a rounded rectangle, a rolled shape as its box).
   */
  profile(t: StepToken | undefined, arcs = false, memberSection = false): { points: { x: number; y: number }[]; rectangle?: { x: number; y: number }; circle?: { cx: number; cy: number; r: number }; holes?: { x: number; y: number }[][]; outerBound?: true; unread?: string } | null {
    const e = this.entity(t);
    if (!e) return null;
    const pos = this.axis2(e.args[2]);
    const at = (x: number, y: number) => {
      const p = apply(pos, { x, y, z: 0 });
      return { x: p.x, y: p.y };
    };
    const rect = (xd: number, yd: number) => ({ points: [at(-xd / 2, -yd / 2), at(xd / 2, -yd / 2), at(xd / 2, yd / 2), at(-xd / 2, yd / 2)], rectangle: { x: xd, y: yd } });
    switch (e.type) {
      case "IFCRECTANGLEPROFILEDEF": {
        const a = (this.num(e.args[3]) ?? 0) * this.scale;
        const b = (this.num(e.args[4]) ?? 0) * this.scale;
        return a > 0 && b > 0 ? rect(a, b) : null;
      }
      // The box around the section: its size, not its outline.
      case "IFCRECTANGLEHOLLOWPROFILEDEF":
      case "IFCROUNDEDRECTANGLEPROFILEDEF":
      case "IFCISHAPEPROFILEDEF":
      case "IFCLSHAPEPROFILEDEF":
      case "IFCTSHAPEPROFILEDEF":
      case "IFCUSHAPEPROFILEDEF":
      case "IFCCSHAPEPROFILEDEF":
      case "IFCZSHAPEPROFILEDEF": {
        const a = (this.num(e.args[3]) ?? 0) * this.scale;
        const b = (this.num(e.args[4]) ?? 0) * this.scale;
        return a > 0 && b > 0 ? { ...rect(a, b), outerBound: true } : null;
      }
      case "IFCCIRCLEPROFILEDEF":
      case "IFCCIRCLEHOLLOWPROFILEDEF": {
        const r = (this.num(e.args[3]) ?? 0) * this.scale;
        if (!(r > 0)) return null;
        const n = arcs ? arcSteps(r, 2 * Math.PI) : 16;
        const points = Array.from({ length: n }, (_, i) => at(r * Math.cos((i * 2 * Math.PI) / n), r * Math.sin((i * 2 * Math.PI) / n)));
        const c = at(0, 0);
        return { points, circle: { cx: c.x, cy: c.y, r }, ...(e.type === "IFCCIRCLEHOLLOWPROFILEDEF" ? { outerBound: true as const } : {}) };
      }
      case "IFCARBITRARYCLOSEDPROFILEDEF":
      case "IFCARBITRARYPROFILEDEFWITHVOIDS": {
        const curve = this.entity(e.args[2]);
        const points = this.curvePoints(curve, arcs);
        if (!points) return { points: [], unread: this.curveProblem(curve) };
        // A circle described by arcs keeps its radius. Fillets on a rolled section belong to its outline.
        if (memberSection && e.type === "IFCARBITRARYCLOSEDPROFILEDEF" && !this.curvePoints(curve)) {
          const circle = facetedCircle(points);
          if (circle) return { points, circle };
        }
        if (e.type !== "IFCARBITRARYPROFILEDEFWITHVOIDS") return { points };
        // Every hole read: they go with the outline. One that has arcs or isn't a closed line: the outline alone, and the reason.
        const inner = e.args[3]?.kind === "list" ? e.args[3].items.map((item) => this.curvePoints(this.entity(item), arcs)) : [];
        const holes = inner.filter((hole): hole is { x: number; y: number }[] => hole !== null);
        return holes.length === inner.length ? { points, holes } : { points, unread: OUTLINE_WITH_HOLES };
      }
      default:
        return null;
    }
  }

  /**
   * A straight-edged closed curve's points (2D), in the order the curve runs through them, or null when it has arcs
   * or isn't one this reads. With `arcs`: an IfcCompositeCurve of polylines and arcs of circles too, each arc as
   * straight segments within `ARC_OUTLINE_MM` of it.
   */
  curvePoints(curve: ReadEntity | null, arcs = false): { x: number; y: number }[] | null {
    if (!curve) return null;
    if (curve.type === "IFCCOMPOSITECURVE") return arcs ? this.compositePoints(curve) : null;
    if (curve.type === "IFCPOLYLINE") {
      const pts = curve.args[0]?.kind === "list" ? curve.args[0].items : [];
      const out = pts.map((p) => this.point(p)).filter((p): p is ImportPoint => p !== null).map((p) => ({ x: p.x, y: p.y }));
      return out.length >= 3 ? out : null;
    }
    if (curve.type === "IFCINDEXEDPOLYCURVE") {
      const segments = curve.args[1]?.kind === "list" ? curve.args[1].items : null;
      if (hasArcs(segments)) return null;
      const list = this.entity(curve.args[0]);
      const coords = list?.args[0]?.kind === "list" ? list.args[0].items : [];
      const stored = coords.flatMap((c) => {
        if (c.kind !== "list") return [];
        const [x, y] = c.items.map((i) => (this.num(i) ?? 0) * this.scale);
        return [{ x: x ?? 0, y: y ?? 0 }];
      });
      // No segments: a line through the points as stored. With segments: through them in the order the segments say.
      if (!segments) return stored.length >= 3 ? stored : null;
      const path = stored.length === coords.length ? indexedPath(segments, stored.length) : null;
      const out = path?.flatMap((i) => stored[i - 1] ?? []) ?? [];
      return path && out.length === path.length && out.length >= 3 ? out : null;
    }
    return null;
  }

  /**
   * A closed IfcCompositeCurve of polylines and trimmed circles, as one loop of points (the closing point left off).
   * Each segment runs as its SameSense says; each must start where the one before it ends. Null for anything else.
   */
  private compositePoints(curve: ReadEntity): { x: number; y: number }[] | null {
    const segments = curve.args[0]?.kind === "list" ? curve.args[0].items : [];
    const out: { x: number; y: number }[] = [];
    for (const ref of segments) {
      const segment = this.entity(ref);
      if (segment?.type !== "IFCCOMPOSITECURVESEGMENT") return null;
      const run = this.segmentPoints(this.entity(segment.args[2]));
      if (!run || run.length < 2) return null;
      if (segment.args[1]?.kind === "enum" && segment.args[1].value === "F") run.reverse();
      const last = out[out.length - 1];
      const first = run[0] as { x: number; y: number };
      if (last && Math.hypot(first.x - last.x, first.y - last.y) > CURVE_JOIN_MM) return null;
      out.push(...(last ? run.slice(1) : run));
    }
    const start = out[0];
    const end = out[out.length - 1];
    if (!start || !end || out.length < 4 || Math.hypot(start.x - end.x, start.y - end.y) > CURVE_JOIN_MM) return null;
    out.pop();
    return out;
  }

  /** One composite-curve segment's points in its own direction: a polyline's, or a trimmed circle's as straight segments. */
  private segmentPoints(e: ReadEntity | null): { x: number; y: number }[] | null {
    if (e?.type === "IFCPOLYLINE") {
      const pts = e.args[0]?.kind === "list" ? e.args[0].items : [];
      const out = pts.map((p) => this.point(p));
      return out.every((p): p is ImportPoint => p !== null) ? out.map((p) => ({ x: p.x, y: p.y })) : null;
    }
    if (e?.type !== "IFCTRIMMEDCURVE") return null;
    const circle = this.entity(e.args[0]);
    if (circle?.type !== "IFCCIRCLE") return null;
    const frame = this.axis2(circle.args[0]);
    // A circle in a plane turned over (its axis pointing down) runs the other way round in plan.
    if (Math.abs(frame.z.z) < 1 - 1e-9) return null;
    const turn = frame.z.z > 0 ? 1 : -1;
    const r = (this.num(circle.args[1]) ?? 0) * this.scale;
    if (!(r > 0)) return null;
    const base = Math.atan2(frame.x.y, frame.x.x);
    const master = e.args[4]?.kind === "enum" ? e.args[4].value : null;
    const angle = (trim: StepToken | undefined): number | null => {
      const items = trim?.kind === "list" ? trim.items : [];
      const param = items.find((i) => i.kind === "typed" && i.type === "IFCPARAMETERVALUE");
      const point = items.map((i) => this.point(i)).find((p): p is ImportPoint => p !== null);
      const byPoint = point ? Math.atan2(point.y - frame.o.y, point.x - frame.o.x) : null;
      const raw = this.num(param);
      const scale = raw === null ? null : this.angleScale();
      const byParam = raw !== null && scale !== null ? base + turn * raw * scale : null;
      return master === "CARTESIAN" ? (byPoint ?? byParam) : (byParam ?? byPoint);
    };
    const a1 = angle(e.args[1]);
    const a2 = angle(e.args[2]);
    if (a1 === null || a2 === null) return null;
    // SenseAgreement: from the first trim to the second the way the circle runs (anticlockwise in its own plane), or back.
    const ccw = (e.args[3]?.kind === "enum" && e.args[3].value === "F" ? -1 : 1) * turn > 0;
    const twoPi = 2 * Math.PI;
    let sweep = ccw ? (((a2 - a1) % twoPi) + twoPi) % twoPi : -((((a1 - a2) % twoPi) + twoPi) % twoPi);
    if (Math.abs(sweep) < 1e-9) sweep = ccw ? twoPi : -twoPi;
    const n = arcSteps(r, Math.abs(sweep));
    return Array.from({ length: n + 1 }, (_, i) => {
      const a = a1 + (sweep * i) / n;
      return { x: frame.o.x + r * Math.cos(a), y: frame.o.y + r * Math.sin(a) };
    });
  }

  /** Why `curvePoints` read nothing of an outline, in a report's words. */
  private curveProblem(curve: ReadEntity | null): string {
    const segments = curve?.type === "IFCINDEXEDPOLYCURVE" && curve.args[1]?.kind === "list" ? curve.args[1].items : null;
    return segments && !hasArcs(segments) ? "an outline whose segments don't join up" : "a curved outline";
  }
}

/**
 * An outline (in its own plane, in order round) that is a circle drawn in straight pieces: eight corners or more,
 * every one as far from the middle of its box as the others (within `ARC_OUTLINE_MM` either way), and no piece
 * straying more than `ARC_OUTLINE_MM` from the circle (r - sqrt(r^2 - (c/2)^2) for a piece c long), so an
 * octagonal column is an octagon, not a circle. Else null.
 */
function facetedCircle(points: readonly { x: number; y: number }[]): { cx: number; cy: number; r: number } | null {
  if (points.length < 8) return null;
  const [x0, x1] = range(points.map((p) => p.x));
  const [y0, y1] = range(points.map((p) => p.y));
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const [rMin, rMax] = range(points.map((p) => Math.hypot(p.x - cx, p.y - cy)));
  const r = (rMin + rMax) / 2;
  if (!(r > 0) || rMax - rMin > 2 * ARC_OUTLINE_MM) return null;
  const [, chord] = range(points.map((p, i) => {
    const q = points[(i + 1) % points.length] as { x: number; y: number };
    return Math.hypot(q.x - p.x, q.y - p.y);
  }));
  const sag = r - Math.sqrt(Math.max(0, r * r - (chord / 2) ** 2));
  return sag <= ARC_OUTLINE_MM ? { cx, cy, r } : null;
}

/** How many straight segments draw an arc of radius `r` (mm) through `sweep` radians within `ARC_OUTLINE_MM` of it. */
function arcSteps(r: number, sweep: number): number {
  const half = r > ARC_OUTLINE_MM ? Math.acos(1 - ARC_OUTLINE_MM / r) : Math.PI / 2;
  return Math.max(Math.ceil(sweep / (2 * half)), Math.ceil(sweep / (Math.PI / 2)), 1);
}

function hasArcs(segments: readonly StepToken[] | null): boolean {
  return segments?.some((s) => s.kind === "typed" && s.type === "IFCARCINDEX") ?? false;
}

/**
 * The turn that takes the faces' longest edge to up (x level where it can be, y to make the set right-handed): `into`
 * turns faces so, `out` turns an extrusion read from them back. Else, in words, why not.
 */
function upAlongLongestEdge(faces: readonly MeshFace[]): { into: (set: readonly MeshFace[]) => MeshFace[]; out: (e: ImportExtrusion) => ImportExtrusion } | string {
  let d: ImportPoint | null = null;
  let longest = 0;
  for (const face of faces) {
    const pts = face.loops[0] ?? [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i] as ImportPoint;
      const b = pts[(i + 1) % pts.length] as ImportPoint;
      const v = add(b, mul(a, -1));
      const l = Math.hypot(v.x, v.y, v.z);
      if (l > longest) [longest, d] = [l, mul(v, 1 / l)];
    }
  }
  return d ? upAlong(d) : "a face that couldn't be read";
}

/**
 * The same turn, up along the line between the solid's two ends: the pair of parallel flat faces with the same area
 * (to 2%) furthest apart, and at least half its longest edge apart (a tapered beam's two sides are no ends). A tessellated member's longest edge can be a triangle's diagonal
 * rather than its length. Else, in words, why not.
 */
function upAlongEnds(faces: readonly MeshFace[]): ReturnType<typeof upAlongLongestEdge> {
  // Bound the end search before enumerating all pairs, even when no two planes match.
  if ((faces.length * (faces.length - 1)) / 2 > TESSELLATED_PRISM_MAX_CHECKS) return "too many faces";
  const planes = faces.map((f) => {
    const loop = f.loops[0] ?? [];
    const v = loop.reduce((n, p, i) => {
      const q = loop[(i + 1) % loop.length] as ImportPoint;
      return { x: n.x + (p.y - q.y) * (p.z + q.z), y: n.y + (p.z - q.z) * (p.x + q.x), z: n.z + (p.x - q.x) * (p.y + q.y) };
    }, { x: 0, y: 0, z: 0 });
    const l = Math.hypot(v.x, v.y, v.z);
    const n = l > 0 ? mul(v, 1 / l) : v;
    return { n, area: l / 2, offset: loop.length > 0 ? dot(n, loop[0] as ImportPoint) : 0 };
  });
  // The ends are at its length apart: as far as its longest edge, or near it (that edge may run across a side).
  let longest = 0;
  for (const face of faces) {
    const loop = face.loops[0] ?? [];
    loop.forEach((p, i) => {
      const q = loop[(i + 1) % loop.length] as ImportPoint;
      longest = Math.max(longest, Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z));
    });
  }
  let best: { d: ImportPoint; gap: number } | null = null;
  for (let i = 0; i < planes.length; i++) {
    const a = planes[i] as (typeof planes)[number];
    if (!(a.area > 0)) continue;
    for (let j = i + 1; j < planes.length; j++) {
      const b = planes[j] as (typeof planes)[number];
      // A merged face's loop may run either way round, so its normal may point either way.
      const sense = dot(a.n, b.n);
      if (Math.abs(sense) < 0.99999 || Math.abs(a.area - b.area) > 0.02 * Math.max(a.area, b.area)) continue;
      const gap = Math.abs(a.offset - Math.sign(sense) * b.offset);
      if (gap >= longest / 2 && (!best || gap > best.gap)) best = { d: a.n, gap };
    }
  }
  return best ? upAlong(best.d) : "no two ends alike";
}

function upAlong(d: ImportPoint): { into: (set: readonly MeshFace[]) => MeshFace[]; out: (e: ImportExtrusion) => ImportExtrusion } {
  const x = norm(Math.hypot(d.x, d.y) > 1e-6 ? cross({ x: 0, y: 0, z: 1 }, d) : { x: 1, y: 0, z: 0 });
  const turn: Frame = { o: { x: 0, y: 0, z: 0 }, x, y: cross(d, x), z: d };
  const back: Frame = { o: turn.o, x: { x: x.x, y: turn.y.x, z: d.x }, y: { x: x.y, y: turn.y.y, z: d.y }, z: { x: x.z, y: turn.y.z, z: d.z } };
  return {
    into: (set) => set.map((f) => ({ loops: f.loops.map((loop) => loop.map((p) => apply(back, p))) })),
    out: (e) => ({
      ...e,
      base: e.base.map((p) => apply(turn, p)),
      along: rotate(turn, e.along),
      ...(e.holes ? { holes: e.holes.map((hole) => hole.map((p) => apply(turn, p))) } : {}),
    }),
  };
}

/**
 * Faces (world space) that are one section pushed straight along their longest edge, as that extrusion: `meshPrismOf`
 * read with that edge as up, and the answer turned back. Else, in words, why not.
 */
function meshPrismAlongOf(faces: readonly MeshFace[]): ImportExtrusion | string {
  if (faces.length > MESH_PRISM_MAX_FACES) return "too many faces";
  const t = upAlongLongestEdge(faces);
  if (typeof t === "string") return t;
  const prism = GeometryReader.meshPrismOf(t.into(faces));
  return typeof prism === "string" ? prism : t.out(prism);
}

/** A tessellated member's corners lie on the sides its end cap's outline makes to this, mm (see `capPrismOf`). */
const TESSELLATED_PRISM_MM = 1;
/** ...and its volume is that outline's area times its length to this share. */
const TESSELLATED_VOLUME_SHARE = 0.05;
/** Work limit for each of the end-pair search and the cap boundary checks. */
const TESSELLATED_PRISM_MAX_CHECKS = 5_000_000;

/**
 * Faces (world space, coplanar ones put together, as `merged`; `raw` as read) that are, within a tolerance, one
 * outline pushed straight up: a flat bottom and a flat top, each one face, every corner of the solid within
 * `TESSELLATED_PRISM_MM` in plan of the bottom's outline (its sides, or a hole's), the top's outline as wide as the
 * bottom's, and the solid's volume within `TESSELLATED_VOLUME_SHARE` of the outline's area times its height. For a
 * tessellated member whose side triangles join corners of the section at different places along it (a rounded corner
 * sampled one way at one end and another at the next station): `meshPrismOf` reads its sides face by face, to 0.5 mm,
 * and refuses it. Else, in words, why not.
 */
function capPrismOf(merged: readonly MeshFace[], raw: readonly MeshFace[]): ImportExtrusion | string {
  const all = raw.flatMap((f) => f.loops.flat());
  if (all.length === 0) return "no faces";
  const [zMin, zMax] = range(all.map((p) => p.z));
  if (!(zMax - zMin > 1)) return "flat";
  const at = (face: MeshFace, z: number) => face.loops.every((loop) => loop.every((p) => Math.abs(p.z - z) <= MESH_PRISM_MM));
  const bottoms = merged.filter((f) => at(f, zMin));
  const tops = merged.filter((f) => at(f, zMax));
  if (bottoms.length !== 1 || tops.length !== 1) return "its ends aren't each one flat face";
  const loops = (bottoms[0] as MeshFace).loops;
  const sides = loops.reduce((n, loop) => n + loop.length, 0);
  if (all.length * sides > TESSELLATED_PRISM_MAX_CHECKS) return "too many faces";
  let remaining = TESSELLATED_PRISM_MAX_CHECKS;
  const nearSide = (p: ImportPoint, s: ImportPoint, e: ImportPoint): boolean => {
    if (--remaining < 0) return false;
    const l2 = (e.x - s.x) ** 2 + (e.y - s.y) ** 2;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - s.x) * (e.x - s.x) + (p.y - s.y) * (e.y - s.y)) / l2)) : 0;
    return Math.hypot(s.x + t * (e.x - s.x) - p.x, s.y + t * (e.y - s.y) - p.y) <= TESSELLATED_PRISM_MM;
  };
  const near = (p: ImportPoint, set: readonly (readonly ImportPoint[])[], q?: ImportPoint): boolean => set.some((loop) => loop.some((s, i) => {
    const e = loop[(i + 1) % loop.length] as ImportPoint;
    return nearSide(p, s, e) && (!q || nearSide(q, s, e));
  }));
  if (!all.every((p) => near(p, loops))) return "corners off its section's outline (it bends, tapers or has something cut from it)";
  if (!loops.flat().every((p) => near(p, (tops[0] as MeshFace).loops))) return "a top narrower than its bottom";
  // A notch can have every vertex on the perimeter and still cut through the section.
  // If both endpoints are close to the same segment, the entire edge is close by convexity.
  // Split edges crossing several segments (e.g. a fillet sampled differently at each end).
  const follows = (p: ImportPoint, q: ImportPoint, depth: number): boolean => {
    if (near(p, loops, q)) return true;
    if (remaining <= 0 || depth === 0) return false;
    const mid = mul(add(p, q), 0.5);
    return near(mid, loops) && follows(p, mid, depth - 1) && follows(mid, q, depth - 1);
  };
  for (const face of raw) {
    if (at(face, zMin) || at(face, zMax)) continue;
    for (const loop of face.loops) {
      if (!loop.every((p, i) => follows(p, loop[(i + 1) % loop.length] as ImportPoint, 12))) return "a side edge cuts across its section";
    }
  }
  // Volume by the divergence theorem, each loop fanned from its first corner: the faces must turn one way round.
  let volume = 0;
  for (const face of raw) {
    for (const loop of face.loops) {
      const a = loop[0] as ImportPoint;
      for (let i = 1; i + 1 < loop.length; i++) {
        const b = loop[i] as ImportPoint;
        const c = loop[i + 1] as ImportPoint;
        volume += dot(a, cross(b, c)) / 6;
      }
    }
  }
  const area = (loop: readonly ImportPoint[]) => Math.abs(loop.reduce((sum, p, i) => {
    const q = loop[(i + 1) % loop.length] as ImportPoint;
    return sum + p.x * q.y - q.x * p.y;
  }, 0)) / 2;
  const [outline, ...holes] = loops as [readonly ImportPoint[], ...(readonly ImportPoint[])[]];
  const expected = (area(outline) - holes.reduce((sum, hole) => sum + area(hole), 0)) * (zMax - zMin);
  if (!(expected > 0) || Math.abs(Math.abs(volume) - expected) > TESSELLATED_VOLUME_SHARE * expected) return "a volume that isn't its section's area times its length";
  const flat = (loop: readonly ImportPoint[]) => loop.map((p) => ({ x: p.x, y: p.y, z: zMin }));
  return { base: flat(outline), along: { x: 0, y: 0, z: zMax - zMin }, ...(holes.length > 0 ? { holes: holes.map(flat) } : {}) };
}

/** Recognise a faceted round bar. Keep every other section's outline for the kernel member rules. */
function roundMemberPrism(prism: ImportExtrusion): ImportExtrusion {
  const base = prism.base;
  const l = Math.hypot(prism.along.x, prism.along.y, prism.along.z);
  // A hollow one keeps its holes and stays as it was: a native member is solid, so the hole would be lost.
  if (base.length <= 4 || prism.holes || !(l > 0)) return prism;
  // The section's plane: its normal the push, two axes in it.
  const n = mul(prism.along, 1 / l);
  const u0 = norm(Math.abs(n.z) < 0.9 ? cross({ x: 0, y: 0, z: 1 }, n) : cross(n, { x: 1, y: 0, z: 0 }));
  const v0 = cross(n, u0);
  const o = base[0] as ImportPoint;
  const flat = base.map((p) => {
    const q = add(p, mul(o, -1));
    return { x: dot(q, u0), y: dot(q, v0) };
  });
  // A faceted circle (a round bar): read as that circle.
  const circle = facetedCircle(flat);
  if (circle) return { base: prism.base, along: prism.along, circle: { centre: add(o, add(mul(u0, circle.cx), mul(v0, circle.cy))), radius: circle.r } };
  return prism;
}

/** An IfcIndexedPolyCurve whose explicit segments end at the point the first one starts from. */
function segmentsClose(curve: ReadEntity | null): boolean {
  if (curve?.type !== "IFCINDEXEDPOLYCURVE" || curve.args[1]?.kind !== "list") return false;
  const segments = curve.args[1].items;
  const indices = (t: StepToken | undefined) => (t?.kind === "typed" && t.value.kind === "list" ? t.value.items : []);
  const start = indices(segments[0])[0];
  const end = indices(segments[segments.length - 1]).at(-1);
  return start?.kind === "number" && end?.kind === "number" && start.value === end.value;
}

/**
 * The points (1-based) an IfcIndexedPolyCurve's straight segments run through, in order, the closing point left off.
 * Null when the segments don't run on from one another as one line through each point once, or name a point that
 * isn't there: the points as stored are then not the outline.
 */
function indexedPath(segments: readonly StepToken[], count: number): number[] | null {
  const path: number[] = [];
  for (const segment of segments) {
    if (segment.kind !== "typed" || segment.type !== "IFCLINEINDEX" || segment.value.kind !== "list") return null;
    const run: number[] = [];
    for (const item of segment.value.items) {
      if (item.kind !== "number" || !Number.isInteger(item.value) || item.value < 1 || item.value > count) return null;
      run.push(item.value);
    }
    if (run.length < 2) return null;
    if (path.length === 0) path.push(...run);
    else if (run[0] === path[path.length - 1]) path.push(...run.slice(1));
    else return null;
  }
  if (path.length > 1 && path[0] === path[path.length - 1]) path.pop();
  return new Set(path).size === path.length ? path : null;
}

export function boundsOf(points: readonly ImportPoint[]): { min: ImportPoint; max: ImportPoint } | null {
  if (points.length === 0) return null;
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const p of points) {
    min.x = Math.min(min.x, p.x);
    min.y = Math.min(min.y, p.y);
    min.z = Math.min(min.z, p.z);
    max.x = Math.max(max.x, p.x);
    max.y = Math.max(max.y, p.y);
    max.z = Math.max(max.z, p.z);
  }
  return { min, max };
}

/**
 * The box of host-frame points as `frame` sees them: from its origin, along
 * its own axes (`apply` undone; a frame's axes are unit vectors at right
 * angles). One pass and no second list of points, since a mesh has many.
 */
export function boundsIn(frame: Frame, points: readonly ImportPoint[]): { min: ImportPoint; max: ImportPoint } | null {
  if (points.length === 0) return null;
  const { o, x: ax, y: ay, z: az } = frame;
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const p of points) {
    const dx = p.x - o.x;
    const dy = p.y - o.y;
    const dz = p.z - o.z;
    const x = ax.x * dx + ax.y * dy + ax.z * dz;
    const y = ay.x * dx + ay.y * dy + ay.z * dz;
    const z = az.x * dx + az.y * dy + az.z * dz;
    min.x = Math.min(min.x, x);
    min.y = Math.min(min.y, y);
    min.z = Math.min(min.z, z);
    max.x = Math.max(max.x, x);
    max.y = Math.max(max.y, y);
    max.z = Math.max(max.z, z);
  }
  return { min, max };
}
