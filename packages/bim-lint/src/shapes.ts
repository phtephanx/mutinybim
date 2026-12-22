import {
  activeClassRegistry,
  beamDimensions,
  beamSectionPieces,
  rolledBeamLoft,
  columnSectionPieces,
  classSolidsOf,
  clipPolygonToConvex,
  columnVerticalSpan,
  elementViewCategory,
  fittingBody,
  insulationEnvelope,
  kindRowOf,
  slabTop,
  surfaceFaceRow,
  wallBaseAtMm,
  flexPoints,
  flexRings,
  hostVoidsOf,
  planHostHoles,
  ringPoint,
  ringBoxRadius,
  runOuterSize,
  segmentWidthAxis,
  tradeSizeEnvelope,
  mountedGeometry,
  mountedPositions,
  mountPoint,
  lyingConvexPieces,
  partConvexPieces,
  partGeometryReady,
  partClashPrisms,
  partThroughRings,
  partLabelOf,
  partToWorld,
  placedIntakePrimitives,
  resolveGeometry,
  runLabel,
  sizeHeight,
  sizeWidth,
  sweepWitnessPrisms,
  widthAxisFor,
  type BimElement,
  type Vec2,
  type ClassSolidPart,
  type ConvexLoft,
  type ModelState,
  type PartInstance,
  type PartTypeElement,
  type ResolvedPrimitive,
  type Ring,
  type RunFitting,
  type RunPoint,
  type RunSize,
  type SweepState,
  type Vec3,
} from "@permitzip/bim-kernel";
import { areaConvexPieces, isConvexRing } from "./geometry/area-pieces";
import { aabbOfPoints, boxConvex, growAabb, hullConvex, loftConvex, p3, prismConvex, type Aabb, type Convex, type P3 } from "./geometry/convex";

type Elements = ModelState["elements"];

/**
 * Our elements as bodies for the clash rules: an axis-aligned box for the
 * broad phase (cheap, built for every element) and convex pieces for the
 * narrow phase (built only for candidate pairs).
 *
 * Runs use their outside envelope: the sheet-metal size plus an external
 * wrap (`runOuterSize`), the face other work has to clear. A modeled part is
 * tested by its individual extrusions when possible. Other solids use
 * the convex pieces of the same mesh the screen and
 * sheets draw (`partConvexPieces`), so a pipe through an air handler's hollow
 * is clear. Its feature boxes are only the broad-phase box. Simple parts, and
 * modeled ones before the geometry engine has loaded, use their primitives.
 */

const ROUND_SIDES = 12;
/** Legacy duct and equipment with no elevation of their own sit this far above their level (as `drawing/solids.ts` draws them). */
const LEGACY_ELEVATION_MM = 9 * 304.8;
const DEFAULT_WALL_HEIGHT_MM = 10 * 304.8;
/** A run or part whose level is missing is read at project zero (validation reports the missing level). */
const ASSUMED_FLOOR_FALLBACK = 0;

export type BodyRole = "mep" | "equipment" | "architecture" | "structure" | "roof";

export interface ElementShape {
  readonly role: BodyRole;
  /** Set when the element's height is assumed (a level name with no level element): it is only compared with others on that level name. */
  readonly layer?: string;
  readonly box: Aabb;
  /** Built lazily; may throw for a part whose geometry doesn't resolve (callers report it). */
  readonly pieces: () => readonly Convex[];
}

const sub3 = (a: RunPoint, b: RunPoint): RunPoint => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const add3 = (a: RunPoint, b: RunPoint): RunPoint => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const scale3 = (a: RunPoint, k: number): RunPoint => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const len3 = (a: RunPoint): number => Math.hypot(a.x, a.y, a.z);
const cross3 = (a: RunPoint, b: RunPoint): RunPoint => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });

export function levelElevation(elements: Elements, levelId: string): number {
  const level = elements[levelId];
  return level?.kind === "level" ? level.elevationMm : ASSUMED_FLOOR_FALLBACK;
}

/**
 * The floor an element drawn on a level stands on, mm above project zero:
 * the level its placement is on (by id), as the kernel reads it (`levelOf`).
 * A record with no level of its own (an older one, a traced one) is on the
 * level its partition names. When neither is a level of the model the floor
 * is assumed at project zero and `layer` is that name, so the body is only
 * compared with others that assume the same.
 */
export function placedFloor(elements: Elements, el: { readonly placement?: { readonly levelId?: string }; readonly partition?: { readonly level: string } }, levelElevationByName: (name: string) => number | null): { readonly floorMm: number; readonly layer: string | null } {
  const placed = el.placement?.levelId ? elements[el.placement.levelId] : undefined;
  if (placed?.kind === "level") return { floorMm: placed.elevationMm, layer: null };
  const name = el.partition?.level ?? "";
  const named = levelElevationByName(name);
  return named === null ? { floorMm: ASSUMED_FLOOR_FALLBACK, layer: name } : { floorMm: named, layer: null };
}

/** A ring of a run's cross-section at `center`, facing along `along`; `across` is the width axis of one that stands plumb. */
function ring(center: RunPoint, along: RunPoint, size: RunSize, across: RunPoint = { x: 1, y: 0, z: 0 }): P3[] {
  const t = scale3(along, 1 / Math.max(len3(along), 1e-9));
  const w = widthAxisFor(t, across);
  let h = cross3(t, w);
  const hl = len3(h);
  h = scale3(h, 1 / Math.max(hl, 1e-9));
  if (h.z < 0 || (Math.abs(h.z) < 1e-9 && h.y < 0)) h = scale3(h, -1);
  const hw = sizeWidth(size) / 2;
  const hh = sizeHeight(size) / 2;
  if (size.shape === "rect") {
    return [
      add3(center, add3(scale3(w, -hw), scale3(h, -hh))),
      add3(center, add3(scale3(w, hw), scale3(h, -hh))),
      add3(center, add3(scale3(w, hw), scale3(h, hh))),
      add3(center, add3(scale3(w, -hw), scale3(h, hh))),
    ];
  }
  const out: P3[] = [];
  for (let i = 0; i < ROUND_SIDES; i++) {
    const a = (2 * Math.PI * i) / ROUND_SIDES;
    out.push(add3(center, add3(scale3(w, Math.cos(a) * hw), scale3(h, Math.sin(a) * hh))));
  }
  return out;
}

/** Loft the same consecutive sections used in the kernel's flex and fitting
 * surfaces. Four corners represent a rectangle exactly. Curves use the
 * clash engine's usual sampling count. */
function tubePieces(rings: readonly Ring[], z: number): Convex[] {
  const pieces: Convex[] = [];
  let previous: P3[] | undefined;
  for (const section of rings) {
    const corners = section.shape === "rect";
    const current = Array.from({ length: corners ? 4 : ROUND_SIDES }, (_, i) => {
      const p = ringPoint(section, corners ? (2 * i + 1) * Math.PI / 4 : 2 * Math.PI * i / ROUND_SIDES);
      return p3(p.x, p.y, p.z + z);
    });
    if (previous) pieces.push(loftConvex(previous, current));
    previous = current;
  }
  return pieces;
}

/** A section with flat sides: turning it about its travel changes what it hits. A round one reads the same either way. */
export function hasFlatSides(size: RunSize): boolean {
  return size.shape === "rect" || size.shape === "oval";
}

/**
 * The width axis a fitting's library body has at a port, from the body itself (`fittingBody`, what 3D and the sheets
 * draw): the level direction of its section nearest that port. Undefined for a fitting drawn without a library body,
 * which every view draws port to centre with its width along X.
 */
function fittingBodyWidthAt(elements: Elements, f: RunFitting, port: RunPoint): RunPoint | undefined {
  if (f.family === undefined) return undefined;
  let width: RunPoint | undefined;
  let nearest = Infinity;
  for (const tube of fittingBody(elements, f).tubes) {
    for (const section of tube.rings) {
      const away = len3(sub3(section.center, port));
      if (away >= nearest) continue;
      nearest = away;
      width = section.a;
    }
  }
  if (!width) return undefined;
  const level = { x: width.x, y: width.y, z: 0 };
  return len3(level) > 1e-6 ? level : undefined;
}

/** Same threshold as widthAxisFor: only these legs read the fallback axis. */
function plumbSection(delta: RunPoint): boolean {
  return Math.abs(delta.z) >= 0.999 * len3(delta);
}

/** A plumb rectangular section may turn about its axis. Enclose even its furthest corner at every turn. */
function halfExtent(size: RunSize, plumb = false): number {
  if (plumb && size.shape === "rect") return Math.hypot(size.width, size.height) / 2;
  return Math.max(sizeWidth(size), sizeHeight(size)) / 2;
}

function lineBox(a: RunPoint, b: RunPoint, half: number): Aabb {
  return {
    min: p3(Math.min(a.x, b.x) - half, Math.min(a.y, b.y) - half, Math.min(a.z, b.z) - half),
    max: p3(Math.max(a.x, b.x) + half, Math.max(a.y, b.y) + half, Math.max(a.z, b.z) + half),
  };
}

/** A placed part's primitives, already mounted in its local frame, as world convex pieces. */
export function partPieces(el: PartInstance, prims: readonly ResolvedPrimitive[], z: number): Convex[] {
  const world = (x: number, y: number) => partToWorld(el, { x, y });
  const pieces: Convex[] = [];
  for (const prim of prims) {
    if (prim.kind === "box") {
      const [cx, cy, cz] = prim.center;
      const [sx, sy, sz] = prim.size;
      if (!(sx > 0 && sy > 0 && sz > 0)) continue;
      const outline = [world(cx - sx / 2, cy - sy / 2), world(cx + sx / 2, cy - sy / 2), world(cx + sx / 2, cy + sy / 2), world(cx - sx / 2, cy + sy / 2)];
      pieces.push(prismConvex(outline, z + cz - sz / 2, z + cz + sz / 2));
    } else if (prim.kind === "cylinder") {
      const [cx, cy, cz] = prim.center;
      const h = prim.height / 2;
      if (!(prim.radius > 0 && h > 0)) continue;
      const axis = prim.axis === "z" ? { x: 0, y: 0, z: 1 } : prim.axis === "x" ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
      const at = (lx: number, ly: number, lz: number): RunPoint => {
        const q = world(lx, ly);
        return { x: q.x, y: q.y, z: z + lz };
      };
      const c0 = at(cx - axis.x * h, cy - axis.y * h, cz - axis.z * h);
      const c1 = at(cx + axis.x * h, cy + axis.y * h, cz + axis.z * h);
      const along = sub3(c1, c0);
      const round: RunSize = { shape: "round", diameter: prim.radius * 2 };
      pieces.push(loftConvex(ring(c0, along, round), ring(c1, along, round)));
    } else if (prim.kind === "lying_extrusion") {
      // Stood on its side: a notched cross-section (an L, a Z) is split into convex pieces too, never more than its box.
      const at = (q: readonly [number, number, number]): P3 => {
        const w = world(q[0], q[1]);
        return p3(w.x, w.y, z + q[2]);
      };
      for (const [r0, r1] of lyingConvexPieces(prim)) pieces.push(loftConvex(r0.map(at), r1.map(at)));
    } else {
      if (prim.profile.length < 3 || !(prim.height > 0)) continue;
      const outline = prim.profile.map((q) => world(q.x, q.y));
      // A notched outline (an L) is split into convex pieces, as a slab's is: its hull would fill the notch.
      const plan = isConvexRing(outline) ? [convexHull2(outline)] : areaConvexPieces(outline);
      for (const ring of plan) pieces.push(prismConvex(ring, z + prim.z, z + prim.z + prim.height));
    }
  }
  return pieces;
}

/** A modeled part's solid as placed convex pieces, before connector accessories. Throws when the part doesn't resolve (callers report it). */
function modeledPartPieces(type: PartTypeElement, el: PartInstance, z: number): Convex[] {
  const out: Convex[] = [];
  // Medium detail: the body sheets draw, without fine-only grooves and louvres (which only take material away).
  for (const piece of partConvexPieces(type.definition, el.values, "medium").pieces) {
    const mounted = mountedPositions(piece.positions, el.mount);
    const pts: P3[] = [];
    for (let i = 0; i + 2 < mounted.length; i += 3) {
      const w = partToWorld(el, { x: mounted[i] ?? 0, y: mounted[i + 1] ?? 0 });
      pts.push(p3(w.x, w.y, z + (mounted[i + 2] ?? 0)));
    }
    out.push(hullConvex(pts, piece.indices));
  }
  return out;
}

/** Mark only a fallback actually used by the narrow phase, for reporting. */
const approximations = new WeakMap<readonly Convex[], "mesh" | "features">();
export function usesMeshHulls(pieces: readonly Convex[]): boolean {
  return approximations.get(pieces) === "mesh";
}
export function partApproximation(pieces: readonly Convex[]): string | undefined {
  const source = approximations.get(pieces);
  return source === "mesh" ? "mesh hulls" : source === "features" ? "feature boxes" : undefined;
}

/** Narrow phase metadata shares the lifetime of the spatial index's cached pieces.
 * Only a proved through extrusion (no attached solids) can occupy a host opening. */
const hollowBodies = new WeakMap<readonly Convex[], readonly (readonly P3[])[]>();
export function boreEntries(pieces: readonly Convex[]): readonly (readonly P3[])[] {
  return hollowBodies.get(pieces) ?? [];
}
export function isHollowBody(pieces: readonly Convex[]): boolean {
  return hollowBodies.has(pieces);
}

function prismPlacement(part: PartInstance, baseMm: number) {
  const place = (point: Vec3) => {
    const [x, y, z] = mountPoint(part.mount, point);
    const world = partToWorld(part, { x, y });
    return p3(world.x, world.y, z + baseMm);
  };
  return place;
}

function placePrisms(prisms: readonly (readonly [readonly Vec3[], readonly Vec3[]])[], part: PartInstance, baseMm: number): Convex[] {
  const place = prismPlacement(part, baseMm);
  return prisms.map(([start, end]) => loftConvex(start.map(place), end.map(place)));
}

/** Place the exact witness prisms in the model's coordinate frame. */
export function sweepWitnessPieces(state: SweepState, part: PartInstance, baseMm: number): Convex[] {
  return placePrisms(sweepWitnessPrisms(state), part, baseMm);
}

/** Convex hull of plan points (counter-clockwise). */
export function convexHull2(points: ReadonlyArray<{ readonly x: number; readonly y: number }>): Array<{ x: number; y: number }> {
  const pts = [...points].map((q) => ({ x: q.x, y: q.y })).sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts;
  const cross = (o: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Array<{ x: number; y: number }> = [];
  for (const q of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: Array<{ x: number; y: number }> = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const q = pts[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, q) <= 0) upper.pop();
    upper.push(q);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** A part's mounted feature primitives, or the reason they don't resolve. */
export function partPrimitives(type: PartTypeElement, part: PartInstance): { prims: ResolvedPrimitive[]; extras: ResolvedPrimitive[] } | { error: string } {
  try {
    const prims = mountedGeometry(resolveGeometry(type.definition, part.values), part.mount);
    // Connector accessories follow their mounted connector. Resolve them once,
    // including instance overrides, for the spatial index and every narrow phase.
    const extras = part.intakes || type.definition.connectors.some(c => c.intake) ? placedIntakePrimitives(type, part) : [];
    return { prims, extras };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

function primsBox(el: PartInstance, prims: readonly ResolvedPrimitive[], z: number): Aabb | null {
  const pieces = partPieces(el, prims, z);
  if (pieces.length === 0) return null;
  return aabbOfPoints(pieces.flatMap((p) => p.points));
}

function tiltedZAt(z: number, tilt: { readonly at: { readonly x: number; readonly y: number }; readonly rise: { readonly x: number; readonly y: number } } | undefined, q: { readonly x: number; readonly y: number }): number {
  return tilt ? z + tilt.rise.x * (q.x - tilt.at.x) + tilt.rise.y * (q.y - tilt.at.y) : z;
}

/**
 * A member's section swept as convex pieces (the kernel's `sweptSectionPieces`: a precast tee's mesh carries them, a
 * member with its own outline gives them), each as its convex body. The one way a member is tested by its section.
 */
function sectionPieceConvexes(pieces: readonly ConvexLoft[]): Convex[] {
  return pieces.filter((piece) => piece.r0.length >= 3 && piece.r0.length === piece.r1.length).map((piece) => loftConvex(piece.r0.map((q) => p3(q.x, q.y, q.z)), piece.r1.map((q) => p3(q.x, q.y, q.z))));
}

export function classSolidConvexes(parts: readonly ClassSolidPart[]): Convex[] {
  const out: Convex[] = [];
  for (const part of parts) {
    const s = part.shape;
    if (s.form === "prism" && s.outline.length >= 3) {
      out.push(prismConvex(s.outline, s.z0, s.z1));
    } else if (s.form === "run") {
      // A straight run of one cross-section (a track, a shaft): its section swept from `a` to `b`, as a run segment is.
      const along = sub3(s.b, s.a);
      if (len3(along) >= 1e-6) out.push(loftConvex(ring(s.a, along, s.size), ring(s.b, along, s.size)));
    } else if (s.form === "prisms") {
      for (const b of s.blocks) {
        if (b.outline.length < 3) continue;
        if (b.tilt0 || b.tilt1) {
          const r0 = b.outline.map((q) => p3(q.x, q.y, tiltedZAt(b.z0, b.tilt0, q)));
          const r1 = b.outline.map((q) => p3(q.x, q.y, tiltedZAt(b.z1, b.tilt1, q)));
          out.push(loftConvex(r0, r1));
        } else {
          out.push(prismConvex(b.outline, b.z0, b.z1));
        }
      }
    } else if (s.form === "mesh" && s.convex) {
      // A mesh is tested by the convex pieces its add-on gives (a double tee's flange and each stem), never by its hull,
      // which would fill the troughs between the stems. A mesh with none gives no piece here: the record keeps its own box.
      out.push(...sectionPieceConvexes(s.convex));
    }
  }
  return out;
}

/** How far a door's or window's piece may stand proud of its wall and still be the wall's (a frame, trim, a sill), mm. */
const PROUD_OF_WALL_MM = 50;

/** A wall as the lint draws it: along `u` from `start`, `half` its thickness to each side, from `baseZ` to `topZ`. */
interface WallBody {
  readonly start: { readonly x: number; readonly y: number };
  readonly u: { readonly x: number; readonly y: number };
  readonly length: number;
  readonly half: number;
  /** The elevation of the level it stands on. */
  readonly floor: number;
  readonly baseZ: number;
  readonly topZ: number;
  /** The level name its height was assumed from, when no level gives it. */
  readonly layer: { readonly layer: string } | Record<string, never>;
}

function wallBody(elements: Elements, el: Extract<BimElement, { kind: "wall" }>, levelElevationByName: (name: string) => number | null): WallBody | null {
  const dx = el.end.x - el.start.x;
  const dy = el.end.y - el.start.y;
  const l = Math.hypot(dx, dy);
  if (l < 1e-6) return null;
  const named = levelElevationByName(el.partition?.level ?? "");
  const hasPlacementLevel = el.placement?.kind === "line" && Boolean(el.placement.levelId) && elements[el.placement.levelId]?.kind === "level";
  const floor = hasPlacementLevel && el.placement?.kind === "line" ? levelElevation(elements, el.placement.levelId) : (named ?? 0);
  const baseZ = floor + wallBaseAtMm(el, l / 2);
  const height = el.height > 0 ? el.height : DEFAULT_WALL_HEIGHT_MM;
  return { start: el.start, u: { x: dx / l, y: dy / l }, length: l, half: el.thickness / 2, floor, baseZ, topZ: baseZ + height, layer: !hasPlacementLevel && named === null ? { layer: el.partition?.level ?? "" } : {} };
}

/** True when the point is in the wall, give or take `PROUD_OF_WALL_MM`. */
function pointWithinWall(x: number, y: number, z: number, w: WallBody): boolean {
  const t = PROUD_OF_WALL_MM;
  const rx = x - w.start.x;
  const ry = y - w.start.y;
  const along = rx * w.u.x + ry * w.u.y;
  const across = ry * w.u.x - rx * w.u.y;
  return along >= -t && along <= w.length + t && Math.abs(across) <= w.half + t && z >= w.baseZ - t && z <= w.topZ + t;
}

/** True when a class body part stays in the wall: every corner of its outline, at its bottom and its top, or of a run's section at both its ends. Other forms are kept. */
function partWithinWall(part: ClassSolidPart, w: WallBody): boolean {
  const s = part.shape;
  if (s.form === "prism") return s.outline.every((q) => pointWithinWall(q.x, q.y, s.z0, w) && pointWithinWall(q.x, q.y, s.z1, w));
  if (s.form === "prisms") return s.blocks.every((b) => b.outline.every((q) => pointWithinWall(q.x, q.y, tiltedZAt(b.z0, b.tilt0, q), w) && pointWithinWall(q.x, q.y, tiltedZAt(b.z1, b.tilt1, q), w)));
  if (s.form === "run") {
    const along = sub3(s.b, s.a);
    if (len3(along) < 1e-6) return true;
    return [...ring(s.a, along, s.size), ...ring(s.b, along, s.size)].every((q) => pointWithinWall(q.x, q.y, q.z, w));
  }
  return false;
}

/**
 * A run's pieces outside the host wall box `[0, w.length] x [-w.half, w.half] x [w.baseZ, w.topZ]`: its
 * centreline is clipped to the box and its section swept along what is left on either side (none, one
 * or two pieces). A track that starts in the wall and runs into the room keeps only its length in the
 * room, so a duct in the wall is the wall's clash alone, as `prismOutsideWall` does for prisms.
 */
function runOutsideWall(a: RunPoint, b: RunPoint, size: RunSize, w: WallBody, out: Convex[]): void {
  const along = sub3(b, a);
  const length = len3(along);
  if (length < 1e-6) return;
  const toLocal = (q: RunPoint): [number, number, number] => {
    const rx = q.x - w.start.x;
    const ry = q.y - w.start.y;
    return [rx * w.u.x + ry * w.u.y, ry * w.u.x - rx * w.u.y, q.z];
  };
  const p = toLocal(a);
  const q = toLocal(b);
  const lo = [0, -w.half, w.baseZ];
  const hi = [w.length, w.half, w.topZ];
  // Liang-Barsky: the part of a..b inside the box is [t0, t1], empty when t0 >= t1.
  let t0 = 0;
  let t1 = 1;
  for (let i = 0; i < 3; i++) {
    const p0 = p[i]!;
    const d = q[i]! - p0;
    if (Math.abs(d) < 1e-12) {
      if (p0 < lo[i]! || p0 > hi[i]!) {
        t0 = 1;
        t1 = 0;
        break;
      }
      continue;
    }
    const ta = (lo[i]! - p0) / d;
    const tb = (hi[i]! - p0) / d;
    t0 = Math.max(t0, Math.min(ta, tb));
    t1 = Math.min(t1, Math.max(ta, tb));
  }
  const at = (t: number): RunPoint => ({ x: a.x + along.x * t, y: a.y + along.y * t, z: a.z + along.z * t });
  const piece = (from: number, to: number) => {
    if ((to - from) * length > 1e-3) out.push(loftConvex(ring(at(from), along, size), ring(at(to), along, size)));
  };
  if (t0 >= t1) {
    piece(0, 1);
    return;
  }
  piece(0, t0);
  piece(t1, 1);
}

interface WallLocalPoint {
  readonly u: number;
  readonly v: number;
}

/** Sutherland-Hodgman clip of a 2D polygon against the half-plane `signedDist(p) >= 0`. */
function clipHalfPlane(poly: readonly WallLocalPoint[], signedDist: (p: WallLocalPoint) => number): WallLocalPoint[] {
  if (poly.length < 3) return [];
  const out: WallLocalPoint[] = [];
  let prev = poly[poly.length - 1]!;
  let prevD = signedDist(prev);
  for (const cur of poly) {
    const curD = signedDist(cur);
    const prevIn = prevD >= -1e-6;
    const curIn = curD >= -1e-6;
    if (prevIn !== curIn) {
      const denom = prevD - curD;
      const t = Math.abs(denom) > 1e-12 ? prevD / denom : 0;
      out.push({ u: prev.u + (cur.u - prev.u) * t, v: prev.v + (cur.v - prev.v) * t });
    }
    if (curIn) out.push(cur);
    prev = cur;
    prevD = curD;
  }
  return out;
}

function localArea2(poly: readonly WallLocalPoint[]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    sum += a.u * b.v - b.u * a.v;
  }
  return Math.abs(sum) / 2;
}

function localToWorld(poly: readonly WallLocalPoint[], w: WallBody): Array<{ x: number; y: number }> {
  return poly.map((q) => ({
    x: w.start.x + q.u * w.u.x - q.v * w.u.y,
    y: w.start.y + q.u * w.u.y + q.v * w.u.x,
  }));
}

/**
 * Splits a prism against the host wall box `[0, w.length] x [-w.half, w.half] x [w.baseZ, w.topZ]`
 * so only the portion strictly outside the host wall becomes the opening's clash body.
 * Prevents double-reporting a duct inside the wall against both the wall and a protruding track.
 */
function prismOutsideWall(outline: readonly { readonly x: number; readonly y: number }[], z0: number, z1: number, w: WallBody, out: Convex[]): void {
  if (outline.length < 3 || z1 - z0 <= 1e-3) return;
  const local: WallLocalPoint[] = outline.map((q) => {
    const rx = q.x - w.start.x;
    const ry = q.y - w.start.y;
    return { u: rx * w.u.x + ry * w.u.y, v: ry * w.u.x - rx * w.u.y };
  });
  const push = (poly: readonly WallLocalPoint[], lo: number, hi: number) => {
    if (poly.length >= 3 && hi - lo > 1e-3 && localArea2(poly) > 1) {
      out.push(prismConvex(localToWorld(poly, w), lo, hi));
    }
  };
  push(clipHalfPlane(local, (q) => q.v - w.half), z0, z1);
  push(clipHalfPlane(local, (q) => -w.half - q.v), z0, z1);
  const mid = clipHalfPlane(
    clipHalfPlane(local, (q) => q.v + w.half),
    (q) => w.half - q.v,
  );
  if (mid.length >= 3 && localArea2(mid) > 1) {
    if (z1 > w.topZ + 1e-3) push(mid, Math.max(z0, w.topZ), z1);
    if (z0 < w.baseZ - 1e-3) push(mid, z0, Math.min(z1, w.baseZ));
    const za = Math.max(z0, w.baseZ);
    const zb = Math.min(z1, w.topZ);
    if (zb > za + 1e-3) {
      push(clipHalfPlane(mid, (q) => -q.u), za, zb);
      push(clipHalfPlane(mid, (q) => q.u - w.length), za, zb);
    }
  }
}

function classSolidConvexesOutsideWall(parts: readonly ClassSolidPart[], w: WallBody): Convex[] {
  const out: Convex[] = [];
  for (const part of parts) {
    if (partWithinWall(part, w)) continue;
    const s = part.shape;
    if (s.form === "prism" && s.outline.length >= 3) {
      prismOutsideWall(s.outline, s.z0, s.z1, w, out);
    } else if (s.form === "run") {
      runOutsideWall(s.a, s.b, s.size, w, out);
    } else if (s.form === "prisms") {
      for (const b of s.blocks) {
        if (b.outline.length < 3) continue;
        if (b.tilt0 || b.tilt1) {
          const r0 = b.outline.map((q) => p3(q.x, q.y, tiltedZAt(b.z0, b.tilt0, q)));
          const r1 = b.outline.map((q) => p3(q.x, q.y, tiltedZAt(b.z1, b.tilt1, q)));
          out.push(loftConvex(r0, r1));
        } else {
          prismOutsideWall(b.outline, b.z0, b.z1, w, out);
        }
      }
    }
  }
  return out;
}

/**
 * A placed part's role in coordination. A part that is building structure (a
 * frame column, a base or cap plate, a brace rod, a purlin drawn as part
 * types) is an obstacle, as a native column or beam is: services and equipment
 * are tested against it, and it starts no clash of its own, so standing in a
 * wall or bolting to the next frame piece is not a services clash.
 *
 * It is structure exactly when the kernel draws it under the structure
 * category (`elementViewCategory`: its own class, set with
 * `set_element_class`, or its type's stored category, is a class of the
 * structure discipline). One rule for the view category, the class a schedule
 * lists it under and this role; nothing here is a clash-only flag. Every
 * other part keeps the role of its type's category.
 */
export function partBodyRole(elements: Elements, part: PartInstance, type: PartTypeElement): BodyRole {
  if (elementViewCategory(elements, part) === "structure") return "structure";
  const category = type.definition.category;
  return category === "mechanical_equipment" || category === "electrical_equipment" || category === "plumbing_fixture" ? "equipment" : "mep";
}

/** Use the active pack's standard OD for a physical contact check. Neither
 * a nominal trade width nor an upper bound establishes a bearing surface. */
export function clashSize(size: RunSize, insulation: Parameters<typeof runOuterSize>[1]): RunSize {
  const envelope = tradeSizeEnvelope(size);
  if (envelope?.basis === "standard") return { shape: "round", diameter: envelope.diameterMm };
  return runOuterSize(size, insulation);
}

/**
 * The box an opening's void cuts through its host wall: the wall's thickness
 * over the opening's extent along it, from its sill to its head. A plain
 * opening (a sleeve, a beam pocket) has no solid of its own, yet cutting,
 * moving or filling it changes what passes the wall there, so an edit to it
 * must recheck what stands in this box. Null for a hosted void in no wall.
 */
export function openingVoidBox(elements: Elements, el: BimElement, levelElevationByName: (name: string) => number | null): Aabb | null {
  if (el.kind !== "opening") return null;
  const host = elements[el.hostId];
  if (!host || host.kind !== "wall") return null;
  const w = wallBody(elements, host, levelElevationByName);
  const v = w && hostVoidsOf(elements, host.id).find((h) => h.elementId === el.id);
  if (!w || !v || v.profile.length < 3) return null;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of v.profile) {
    x0 = Math.min(x0, p.x);
    x1 = Math.max(x1, p.x);
    y0 = Math.min(y0, p.y);
    y1 = Math.max(y1, p.y);
  }
  const n = { x: -w.u.y * w.half, y: w.u.x * w.half };
  const points: P3[] = [];
  for (const x of [x0, x1]) {
    const base = w.floor + wallBaseAtMm(host, x);
    const at = { x: w.start.x + w.u.x * x, y: w.start.y + w.u.y * x };
    for (const side of [-1, 1]) for (const z of [base + y0, base + y1]) points.push(p3(at.x + side * n.x, at.y + side * n.y, z));
  }
  return aabbOfPoints(points);
}

/** Build the material between the roof's underside and top at each planar facet. */
function roofShape(elements: Elements, el: BimElement): ElementShape | null {
  const row = surfaceFaceRow(el.kind);
  if (row?.role !== "roof") return null;
  const outer = row.footprint(el, elements);
  const facets = row.planarFacets?.(el, elements);
  if (!outer || !facets?.length) return null;
  const holes = planHostHoles(elements, el);
  const footprint = areaConvexPieces(outer, holes);
  // Split only at changes of roof plane. A gable ridge can be higher than
  // every perimeter corner. Clipping also preserves cutouts and concavities.
  const regions = facets.length === 1 && facets[0] === outer ? footprint :
    facets.flatMap(facet => areaConvexPieces(facet).flatMap(plane =>
      footprint.map(piece => convexHull2(clipPolygonToConvex(piece, plane)))));
  const pieces: Convex[] = [];
  for (const region of regions) {
    if (region.length < 3) continue;
    const lower: P3[] = [];
    const upper: P3[] = [];
    for (const q of region) {
      const face = row.faceAt(el, elements, q);
      if (!face) return null;
      lower.push(p3(q.x, q.y, face.underside));
      upper.push(p3(q.x, q.y, face.top));
    }
    pieces.push(loftConvex(lower, upper));
  }
  return pieces.length ? { role: "roof", box: aabbOfPoints(pieces.flatMap(p => p.points)), pieces: () => pieces } : null;
}

/** A modelled bend whose port legs have no length. Its body comes from the swept rings. */
export function isSweptElbow(el: RunFitting): boolean {
  return el.fittingType === "elbow" && !!el.family && el.ports.every(port => len3(sub3(el.position, port.position)) < 1);
}

/** The element as a body, or null when it has no body the lint tests (annotations, documents, systems). */
export function elementShape(elements: Elements, el: BimElement, levelElevationByName: (name: string) => number | null): ElementShape | null {
  switch (el.kind) {
    case "run_segment": {
      const z = levelElevation(elements, el.levelId);
      const outer = clashSize(el.size, el.insulation);
      if (el.flex) {
        // The bend may leave the end-to-end box. Only sample the swept faces
        // once the broad phase finds a candidate, using the same frames as 3D.
        const pathBox = aabbOfPoints(flexPoints(el).map(p => p3(p.x, p.y, p.z + z)));
        return {
          role: "mep",
          box: growAabb(pathBox, halfExtent(outer)),
          pieces: () => tubePieces(flexRings({ ...el, size: outer }), z),
        };
      }
      const a = { x: el.start.x, y: el.start.y, z: el.start.z + z };
      const b = { x: el.end.x, y: el.end.y, z: el.end.z + z };
      const along = sub3(b, a);
      if (len3(along) < 1e-6) return null;
      return {
        role: "mep",
        box: lineBox(a, b, halfExtent(outer, plumbSection(along))),
        pieces: () => {
          // A riser with flat sides is tested the way it is drawn (the kernel's width axis), not always square to plan.
          const across = outer.shape === "rect" || outer.shape === "oval" ? segmentWidthAxis(elements, el) : undefined;
          return [loftConvex(ring(a, along, outer, across), ring(b, along, outer, across))];
        },
      };
    }
    case "run_fitting": {
      const z = levelElevation(elements, el.levelId);
      const center = { x: el.position.x, y: el.position.y, z: el.position.z + z };
      const ports = el.ports.map((port) => ({ at: { x: port.position.x, y: port.position.y, z: port.position.z + z }, own: port.position, size: clashSize(port.size, el.insulation) }));
      if (ports.length === 0) return null;
      // A modelled bend often has both ports at the centreline intersection.
      // Its port legs have zero length. The actual fitting follows the kernel's
      // section rings, including the outer wrap but excluding internal lining.
      if (isSweptElbow(el)) {
        const tubes = el.insulation?.kind === "wrap" ? insulationEnvelope({ elements }, el) : fittingBody(elements, el).tubes;
        if (tubes.some(t => t.rings.length > 1)) {
          const bounds: P3[] = [];
          for (const tube of tubes) {
            for (const r of tube.rings) {
              const span = ringBoxRadius(r);
              const at = p3(r.center.x, r.center.y, r.center.z + z);
              bounds.push(sub3(at, span), add3(at, span));
            }
          }
          return {
            role: "mep",
            box: aabbOfPoints(bounds),
            pieces: () => tubes.flatMap(tube => tubePieces(tube.rings, z)),
          };
        }
      }
      let box: Aabb | null = null;
      for (const port of ports) {
        const leg = sub3(center, port.at);
        const pb = lineBox(port.at, center, halfExtent(port.size, plumbSection(leg)));
        box = box ? { min: p3(Math.min(box.min.x, pb.min.x), Math.min(box.min.y, pb.min.y), Math.min(box.min.z, pb.min.z)), max: p3(Math.max(box.max.x, pb.max.x), Math.max(box.max.y, pb.max.y), Math.max(box.max.z, pb.max.z)) } : pb;
      }
      return {
        role: "mep",
        box: box as Aabb,
        pieces: () =>
          ports.flatMap((port) => {
            const along = sub3(center, port.at);
            if (len3(along) < 1) return [];
            // A leg that stands plumb is turned as the fitting's own body is there, as a riser is.
            const across = hasFlatSides(port.size) && plumbSection(along) ? fittingBodyWidthAt(elements, el, port.own) : undefined;
            return [loftConvex(ring(port.at, along, port.size, across), ring(center, along, port.size, across))];
          }),
      };
    }
    case "part": {
      // Not placed yet: no body, so no clash, surface or clearance check (coordination's planned-not-checked says so).
      if (el.planned !== undefined) return null;
      const type = elements[el.typeId];
      if (type?.kind !== "part_type") return null;
      const z = levelElevation(elements, el.levelId) + el.offsetMm;
      const resolved = partPrimitives(type, el);
      if ("error" in resolved) return null;
      const { prims, extras } = resolved;
      prims.push(...extras);
      const box = primsBox(el, prims, z);
      if (!box) return null;
      const role = partBodyRole(elements, el, type);
      return { role, box, pieces: () => {
        if (type.definition.model) {
          const prisms = partClashPrisms(type.definition, el.values);
          if (prisms?.length) {
            const pieces = placePrisms(prisms, el, z);
            const bores = partThroughRings(prisms);
            if (bores.length && extras.length === 0) hollowBodies.set(pieces, bores.map(([entry]) => entry.map(prismPlacement(el, z))));
            else pieces.push(...partPieces(el, extras, z));
            return pieces;
          }
          const mesh = partGeometryReady();
          const approximate = mesh ? modeledPartPieces(type, el, z) : partPieces(el, prims, z);
          if (mesh && extras.length) approximate.push(...partPieces(el, extras, z));
          approximations.set(approximate, mesh ? "mesh" : "features");
          return approximate;
        }
        return partPieces(el, prims, z);
      } };
    }
    case "duct_segment": {
      const named = levelElevationByName(el.partition?.level ?? "");
      const layer = named === null ? { layer: el.partition?.level ?? "" } : {};
      const z = (named ?? 0) + LEGACY_ELEVATION_MM;
      const a = { x: el.start.x, y: el.start.y, z };
      const b = { x: el.end.x, y: el.end.y, z };
      const size: RunSize = el.profile.shape === "rect" ? { shape: "rect", width: el.profile.width, height: el.profile.height } : { shape: "round", diameter: el.profile.diameter };
      const along = sub3(b, a);
      if (len3(along) < 1e-6) return null;
      return { role: "mep", ...layer, box: lineBox(a, b, halfExtent(size)), pieces: () => [loftConvex(ring(a, along, size), ring(b, along, size))] };
    }
    case "equipment": {
      const named = levelElevationByName(el.partition?.level ?? "");
      const layer = named === null ? { layer: el.partition?.level ?? "" } : {};
      const floor = named ?? 0;
      const top = floor + LEGACY_ELEVATION_MM + 2 * 304.8;
      const box: Aabb = { min: p3(el.position.x - el.size.x / 2, el.position.y - el.size.y / 2, top - 3 * 304.8), max: p3(el.position.x + el.size.x / 2, el.position.y + el.size.y / 2, top) };
      return { role: "equipment", ...layer, box, pieces: () => [boxConvex(box)] };
    }
    case "wall": {
      const w = wallBody(elements, el, levelElevationByName);
      if (!w) return null;
      const nx = -w.u.y * w.half;
      const ny = w.u.x * w.half;
      const outline = [
        { x: el.start.x + nx, y: el.start.y + ny },
        { x: el.end.x + nx, y: el.end.y + ny },
        { x: el.end.x - nx, y: el.end.y - ny },
        { x: el.start.x - nx, y: el.start.y - ny },
      ];
      const piece = prismConvex(outline, w.baseZ, w.topZ);
      return { role: "architecture", ...w.layer, box: aabbOfPoints(piece.points), pieces: () => [piece] };
    }
    case "opening": {
      // The host wall is tested whole, door and window holes included. A door or window adds what its class body
      // puts out of the wall: an overhead door's tracks and counterbalance, a hood. Frames, leaves and sills that
      // stay in the wall are already the wall's clash, so they are left out and nothing is reported twice.
      const host = elements[el.hostId];
      if (!host || host.kind !== "wall") return null;
      const w = wallBody(elements, host, levelElevationByName);
      if (!w) return null;
      const classParts = classSolidsOf(el, { elements, floorMm: w.floor }, activeClassRegistry());
      if (!classParts || classParts.length === 0) return null;
      const pieces = classSolidConvexesOutsideWall(classParts, w);
      if (pieces.length === 0) return null;
      return { role: "architecture", ...w.layer, box: aabbOfPoints(pieces.flatMap((c) => c.points)), pieces: () => pieces };
    }
    case "component": {
      // A class may supply structural material below its datum. Never use the
      // generic display box when the class withholds a body from checks.
      const { floorMm, layer } = placedFloor(elements, el, levelElevationByName);
      const parts = classSolidsOf(el, { elements, floorMm }, activeClassRegistry(), "check");
      if (!parts?.length) return null;
      const pieces = classSolidConvexes(parts.filter(p => p.shape.category === "structure"));
      if (!pieces.length) return null;
      return { role: "structure", ...(layer === null ? {} : { layer }), box: aabbOfPoints(pieces.flatMap(p => p.points)), pieces: () => pieces };
    }
    case "column": {
      const named = levelElevationByName(el.partition?.level ?? "");
      const floor = named ?? 0;
      const span = columnVerticalSpan(elements, el, floor, DEFAULT_WALL_HEIGHT_MM);
      // A column with its own section (an imported I or H) clashes as that outline, not its box.
      const own = columnSectionPieces(el, span.baseZMm, span.topZMm);
      if (own && own.length > 0) {
        const pieces = sectionPieceConvexes(own);
        return { role: "structure", ...(named === null ? { layer: el.partition?.level ?? "" } : {}), box: aabbOfPoints(pieces.flatMap((c) => c.points)), pieces: () => pieces };
      }
      const rad = el.placement?.kind === "point" && el.placement.rotationDeg ? (el.placement.rotationDeg * Math.PI) / 180 : 0;
      if (Math.abs(rad) > 1e-6) {
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const hx = el.size.x / 2;
        const hy = el.size.y / 2;
        const rot = (dx: number, dy: number) => ({ x: el.position.x + dx * cos - dy * sin, y: el.position.y + dx * sin + dy * cos });
        const piece = prismConvex([rot(-hx, -hy), rot(hx, -hy), rot(hx, hy), rot(-hx, hy)], span.baseZMm, span.topZMm);
        return { role: "structure", ...(named === null ? { layer: el.partition?.level ?? "" } : {}), box: aabbOfPoints(piece.points), pieces: () => [piece] };
      }
      const box: Aabb = { min: p3(el.position.x - el.size.x / 2, el.position.y - el.size.y / 2, span.baseZMm), max: p3(el.position.x + el.size.x / 2, el.position.y + el.size.y / 2, span.topZMm) };
      return { role: "structure", ...(named === null ? { layer: el.partition?.level ?? "" } : {}), box, pieces: () => [boxConvex(box)] };
    }
    case "beam": {
      const dx = el.end.x - el.start.x;
      const dy = el.end.y - el.start.y;
      const l = Math.hypot(dx, dy);
      if (l < 1e-3) return null;
      const p = el.placement?.kind === "line" ? el.placement : null;
      const baseLvl = p ? elements[p.levelId] : undefined;
      const named = baseLvl?.kind === "level" ? baseLvl.elevationMm : levelElevationByName(el.partition?.level ?? "");
      const floor = named ?? 0;
      // A beam with its own section (an imported I, L or angle) clashes as that outline, whatever its class draws.
      const own = beamSectionPieces(el, floor);
      if (own && own.length > 0) {
        const pieces = sectionPieceConvexes(own);
        return { role: "structure", ...(named === null ? { layer: el.partition?.level ?? "" } : {}), box: aabbOfPoints(pieces.flatMap((c) => c.points)), pieces: () => pieces };
      }
      const classParts = classSolidsOf(el, { elements, floorMm: floor }, activeClassRegistry(), "check");
      // A class can explicitly withhold an unverified body from clash checks.
      // Missing providers and null still defer to the ordinary beam geometry.
      if (classParts?.length === 0) return null;
      if (classParts && classParts.length > 0) {
        const pieces = classSolidConvexes(classParts);
        if (pieces.length > 0) {
          return { role: "structure", ...(named === null ? { layer: el.partition?.level ?? "" } : {}), box: aabbOfPoints(pieces.flatMap((c) => c.points)), pieces: () => pieces };
        }
      }
      const rolled = rolledBeamLoft(el, { elements, floorMm: floor });
      if (rolled) {
        const piece = loftConvex(rolled.r0, rolled.r1);
        return { role: "structure", ...(named === null ? { layer: el.partition?.level ?? "" } : {}), box: aabbOfPoints(piece.points), pieces: () => [piece] };
      }
      const { widthMm, depthMm: depth } = beamDimensions(elements, el);
      const halfW = widthMm / 2;
      const vAlign = p?.vertical ?? "top";
      const zShift = vAlign === "bottom" ? depth : vAlign === "center" ? depth / 2 : 0;
      const zTopStart = floor + (p?.startOffsetMm ?? 0) + zShift;
      const zTopEnd = floor + (p?.endOffsetMm ?? 0) + zShift;
      const nx = (-dy / l) * halfW;
      const ny = (dx / l) * halfW;
      const outline = [
        { x: el.start.x + nx, y: el.start.y + ny },
        { x: el.end.x + nx, y: el.end.y + ny },
        { x: el.end.x - nx, y: el.end.y - ny },
        { x: el.start.x - nx, y: el.start.y - ny },
      ];
      const piece =
        Math.abs(zTopEnd - zTopStart) > 1e-6
          ? loftConvex(
              [
                p3(outline[0]!.x, outline[0]!.y, zTopStart - depth),
                p3(outline[1]!.x, outline[1]!.y, zTopEnd - depth),
                p3(outline[2]!.x, outline[2]!.y, zTopEnd - depth),
                p3(outline[3]!.x, outline[3]!.y, zTopStart - depth),
              ],
              [
                p3(outline[0]!.x, outline[0]!.y, zTopStart),
                p3(outline[1]!.x, outline[1]!.y, zTopEnd),
                p3(outline[2]!.x, outline[2]!.y, zTopEnd),
                p3(outline[3]!.x, outline[3]!.y, zTopStart),
              ],
            )
          : prismConvex(outline, zTopStart - depth, zTopStart);
      return { role: "structure", ...(named === null ? { layer: el.partition?.level ?? "" } : {}), box: aabbOfPoints(piece.points), pieces: () => [piece] };
    }
    case "slab": {
      const outline = el.outline;
      if (outline.length < 3) return null;
      const { floorMm, layer } = placedFloor(elements, el, levelElevationByName);
      // A sloped floor (a ramp) is the kernel's one plane, its thickness plumb: each piece lofts from its underside to its top.
      const plane = slabTop(el);
      const top = floorMm + plane.topMm;
      const tilt = plane.tilt;
      const topAt = (q: Vec2): number => (tilt ? top + tilt.rise.x * (q.x - tilt.at.x) + tilt.rise.y * (q.y - tilt.at.y) : top);
      const holes = el.placement?.kind === "area" ? (el.placement.holes ?? []).filter((h) => h.length >= 3) : [];
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, zLo = Infinity, zHi = -Infinity;
      for (const q of outline) {
        if (q.x < x0) x0 = q.x;
        if (q.y < y0) y0 = q.y;
        if (q.x > x1) x1 = q.x;
        if (q.y > y1) y1 = q.y;
        const z = topAt(q);
        if (z < zLo) zLo = z;
        if (z > zHi) zHi = z;
      }
      const piece = (ring: readonly Vec2[]): Convex =>
        tilt ? loftConvex(ring.map((q) => p3(q.x, q.y, topAt(q) - el.thickness)), ring.map((q) => p3(q.x, q.y, topAt(q)))) : prismConvex(ring, top - el.thickness, top);
      return {
        role: "structure",
        ...(layer === null ? {} : { layer }),
        box: { min: p3(x0, y0, zLo - el.thickness), max: p3(x1, y1, zHi) },
        // A footprint with no cut-out and no opening is its own hull: one piece. Any other is split, never hulled (a hull fills the cut-out and the opening).
        pieces: () => (holes.length === 0 && isConvexRing(outline) ? [piece(convexHull2(outline))] : areaConvexPieces(outline, holes).map(piece)),
      };
    }
    default:
      if (typeof el.kind !== "string" || !el.kind.includes(".")) return null;
      return roofShape(elements, el) ?? addOnKindShape(elements, el, levelElevationByName);
  }
}

/**
 * An add-on kind's body (`kind row solid`) when it is a mesh that carries its convex pieces (a swept cornice: each
 * convex part of its section along each leg). Those pieces are what the clash check tests, never the mesh's hull,
 * which would fill the ring a cornice runs round. A kind whose body gives no pieces stays out of the check, as before.
 */
function addOnKindShape(elements: Elements, el: BimElement, levelElevationByName: (name: string) => number | null): ElementShape | null {
  const face = kindRowOf(el.kind)?.solid;
  if (!face) return null;
  const at = placedFloor(elements, el as Parameters<typeof placedFloor>[1], levelElevationByName);
  let shape: ReturnType<typeof face>;
  try {
    shape = face(el, { elements, floorMm: at.floorMm, whole: true });
  } catch {
    return null;
  }
  if (shape?.form !== "mesh" || !shape.convex?.length) return null;
  const pieces: Convex[] = [];
  for (const piece of shape.convex) {
    if (piece.r0.length >= 3 && piece.r0.length === piece.r1.length) pieces.push(loftConvex(piece.r0.map((q) => p3(q.x, q.y, q.z)), piece.r1.map((q) => p3(q.x, q.y, q.z))));
  }
  if (pieces.length === 0) return null;
  return { role: shape.role, ...(at.layer !== null ? { layer: at.layer } : {}), box: aabbOfPoints(pieces.flatMap((c) => c.points)), pieces: () => pieces };
}

/** What people call an element, short. */
export function elementName(elements: Elements, el: BimElement): string {
  switch (el.kind) {
    case "part":
      return partLabelOf(elements, el);
    case "run_segment":
    case "run_fitting": {
      const system = elements[el.systemId];
      const sys = system?.kind === "mep_system" ? `${system.name} ` : "";
      return `${sys}${runLabel(elements, el)}`.trim();
    }
    case "equipment":
    case "terminal":
      return el.mark || el.typeName;
    case "wall":
      return `wall ${el.wallType}`.trim();
    case "opening":
      return `${el.openingType} ${el.mark}`.trim();
    case "slab":
      return "slab";
    case "column":
      return `${el.material} column`;
    case "view":
      return el.name;
    case "sheet":
      return `${el.number} ${el.title}`.trim();
    case "level":
      return el.name;
    case "mep_system":
      return el.name;
    default:
      return el.id;
  }
}

export function isPart(el: BimElement | undefined): el is PartInstance {
  return el?.kind === "part";
}
