import {
  activeClassRegistry, classSolidsOf, elementTypeValue, hostSolidBlocks, kindRowOf, levelElevationIn, levelOf, nextStoryLevel, resolveBoundBody, surfaceBoundPlacement, tiedHeightMm, topTieOf, withBoundBody,
  wallBaseAtMm, wallBodyProfile, type BimElement, type KindSolidShape, type ModelState, type Tilt, type Vec2,
} from "@permitzip/bim-kernel";
import { moveEnvelopePad, movePrismCorners, moveTiltedPrism, type MovePrism } from "./move-oriented-envelope";
import { boxConvex, type Aabb, type Convex } from "@permitzip/bim-lint";
import { MoveEnvelope } from "./move-run-envelope";

function coverPrism(out: MoveEnvelope, outline: readonly Vec2[], z0: number, z1: number, tilt0?: Tilt, tilt1?: Tilt): boolean {
  if (outline.length < 3 || !Number.isFinite(z0) || !Number.isFinite(z1)) return false;
  const h = (q: Vec2, z: number, t: Tilt | undefined) => t ? z + (q.x - t.at.x) * t.rise.x + (q.y - t.at.y) * t.rise.y : z;
  // The extrema of either affine end plane are at the extrusion's outline vertices.
  for (const q of outline) {
    out.cover({ ...q, z: h(q, z0, tilt0) });
    out.cover({ ...q, z: h(q, z1, tilt1) });
  }
  return true;
}

function coverShape(out: MoveEnvelope, shape: KindSolidShape): boolean {
  if (shape.form === "prism") return coverPrism(out, shape.outline, shape.z0, shape.z1);
  if (shape.form === "prisms") return shape.blocks.length > 0 &&
    shape.blocks.every(b => coverPrism(out, b.outline, b.z0, b.z1, b.tilt0, b.tilt1));
  if (shape.form === "mesh" && shape.positionsMm.length % 3 === 0 && shape.indices.length >= 3) {
    // Only used for known triangulated native surfaces, not arbitrary CAD meshes
    // or a decimated provider. Each facet is contained by the hull of its vertices.
    for (let i = 0; i + 2 < shape.positionsMm.length; i += 3) {
      const x = shape.positionsMm[i], y = shape.positionsMm[i + 1], z = shape.positionsMm[i + 2];
      if (x === undefined || y === undefined || z === undefined) return false;
      out.cover({ x, y, z });
    }
    return true;
  }
  return false;
}

/** The viewer and interchange body use materialized placement data, while
 * an old or incomplete read may carry a stale failed binding. Verify the
 * cached geometry from the same snapshot, without editing or renormalizing it.
 * If they disagree, neither sole representation can certify clearance. */
export function moveWallBinding(m: ModelState, e: Extract<BimElement, {kind:"wall"}>): "unbound" | "resolved" | "unresolved" {
  const surface = surfaceBoundPlacement(e);
  const tie = topTieOf(e);
  if (surface) {
    if (surface.topSurface && tie || m.elements[surface.levelId]?.kind !== "level") return "unresolved";
    const body = resolveBoundBody(m,e);
    return body?.ok && Number.isFinite(body.heightMm) && !withBoundBody(e,body) ? "resolved" : "unresolved";
  }
  if (tie) {
    const height = tiedHeightMm(tie,levelElevationIn(m.elements));
    return height !== null && Number.isFinite(height) && height === e.height ? "resolved" : "unresolved";
  }
  return "unbound";
}

export function moveWallEnvelope(m: ModelState, e: Extract<BimElement, {kind:"wall"}>): Aabb | null {
  const floor = levelOf(m.elements, e)?.elevationMm;
  const len = Math.hypot(e.end.x - e.start.x, e.end.y - e.start.y);
  if (floor === undefined || !(len > 0 && e.thickness > 0 && e.height > 0)) return null;
  // Imported wall geometry from an unrelated class/provider is not a kernel wall.
  if (e.classId && e.classId !== "arch.wall") return null;
  if (e.placement && (e.placement.kind !== "line" || e.placement.lateral !== "center")) return null;
  const out = new MoveEnvelope(floor);
  const profile = wallBodyProfile(e);
  const blocks = hostSolidBlocks(m.elements, e, e.height, profile);
  if (profile && (!blocks || blocks.length === 0)) return null;
  const h = Math.max(300, e.height);
  // A low flat wall can be drawn taller by the viewer's minimum-height
  // slab trim. Bound the possible shared block outlines at that height
  // too: joined corners can extend beyond the nominal straight endpoints.
  const tallerBlocks = e.height < 300 && !profile ? hostSolidBlocks(m.elements, e, h, null) : null;
  // Union with the uncut reader's body; any joined or profiled geometry, with its
  // extrapolated end profiles and tilted roof, is added from the shared kernel blocks.
  // Include the viewer's 300 mm trim floor in the span. Curtain bars
  // use a 55 mm minimum half-width and
  // the top/bottom 70 mm track from the authored box (native-geometry curtain branch).
  const curtain = elementTypeValue(m.elements, e, "architecture.wall_function") === "CURTAIN";
  const width = Math.max(e.thickness / 2, curtain ? 55 : 0);
  for (const q of [e.start, e.end]) {
    for (const z of [0,h]) out.cover({ ...q,z }, { x:width,y:width,z:0 });
    if (curtain) {
      const bottom = wallBaseAtMm(e, len / 2);
      for (const z of [bottom + Math.min(0, e.height - 70), bottom + Math.max(e.height, 70)])
        out.cover({ ...q,z }, { x:width,y:width,z:0 });
    }
  }
  for (const b of [...blocks ?? [],...tallerBlocks ?? []])
    if (!coverPrism(out, b.outline, b.z0, b.z1, b.tilt0, b.tilt1)) return null;
  return out.result();
}

export function moveCeilingEnvelope(m: ModelState, e: Extract<BimElement,{kind:"ceiling"}>, levels: readonly Extract<BimElement, {kind:"level"}>[]): Aabb | null {
  const floor = m.elements[e.levelId];
  if (floor?.kind !== "level" || !e.outline || e.outline.length < 3 || e.slope ||
    (e.form !== "soffit" && e.form !== "flat" && e.form !== "cloud")) return null;
  const out = new MoveEnvelope(0);
  const z0 = floor.elevationMm + e.heightMm;
  let top = z0 + 20;
  let skirt = 0;
  if (e.form === "soffit") {
    const next = nextStoryLevel(levels, floor.elevationMm);
    // The skirt actually stops at an overhead slab's underside; the next
    // occupied story bounds it without trusting a ceiling datum or guessing.
    if (!next) return null;
    top = Math.max(top, next.elevationMm);
    skirt = 37.5;
  }
  for (const q of e.outline) {
    for (const z of [z0,top]) out.cover({ ...q,z }, { x:skirt,y:skirt,z:0 });
  }
  return out.result();
}

/** Narrow adapter: only well-understood providers, every returned part; never a
 * witness and never an exclusion from a missing provider. Stair coverage is
 * handled separately because its presentation body includes additional solids. */
export function moveClassEnvelope(m: ModelState, e: BimElement): Aabb | null {
  const floorMm = levelOf(m.elements, e)?.elevationMm;
  if (floorMm === undefined) return null;
  const k = String(e.kind);
  const classes = (e.kind === "column" && e.classId === "struct.column_steel") ||
    (e.kind === "component" && e.classId === "struct.footing_pad") ||
    (e.kind === "opening" && (e.classId === "arch.door" || e.classId === "arch.window")) ||
    k === "architecture.railing";
  const ctx={elements:m.elements,floorMm};
  const out = new MoveEnvelope(0);
  if (classes) {
    const parts = classSolidsOf(e,ctx,activeClassRegistry());
    if (!parts || e.kind === "column" && parts.some(p=>!p.resolvedSection)) return null;
    if (!parts.every(p => p.shape.form !== "mesh" && coverShape(out,p.shape))) return null;
  } else if (k === "architecture.roof" || k === "civil.grading_surface") {
    const solid=kindRowOf(e.kind)?.solid;
    const whole=solid?.(e,{...ctx,whole:true}), displayed=solid?.(e,ctx);
    // Existing TIN is deliberately hidden in the viewer when the proposed
    // TIN is loaded. Its authoritative whole body still exists and must count.
    if (!whole || !coverShape(out,whole) || displayed && !coverShape(out,displayed) ||
      !displayed && k!=="civil.grading_surface") return null;
  } else {
    return null;
  }
  return out.result();
}

function stairPrisms(m:ModelState,e:BimElement):readonly MovePrism[]|null {
  if (String(e.kind) !== "architecture.stair" || "classId" in e && e.classId && e.classId !== "arch.stair") return null;
  const floorMm = levelOf(m.elements, e)?.elevationMm;
  if (floorMm === undefined) return null;
  const row = kindRowOf(e.kind);
  const ctx = { elements: m.elements, floorMm };
  const supplement = row?.displaySupplement?.(e, { ...ctx, whole: true });
  if (supplement?.form !== "prisms" || supplement.blocks.length === 0) return null;
  // A custom provider with a distinct class body isn't certified by this adapter.
  if (classSolidsOf(e, ctx, activeClassRegistry())) return null;
  const shown = row?.solid?.(e, ctx);
  const whole = row?.solid?.(e, { ...ctx, whole: true });
  if (shown?.form !== "prisms" || shown.blocks.length === 0 ||
    whole?.form !== "prisms" || whole.blocks.length === 0) return null;
  const seen = new Set<string>();
  const prisms: MovePrism[]=[];
  for (const block of [...shown.blocks,...whole.blocks,...supplement.blocks]) {
    const key = JSON.stringify(block);
    if (seen.has(key)) continue;
    seen.add(key);
    prisms.push(block);
  }
  return prisms;
}

function stairWorldBox(block:MovePrism):Aabb|null {
  const out=new MoveEnvelope(0);
  return coverPrism(out,block.outline,block.z0,block.z1,block.tilt0,block.tilt1)?out.result():null;
}

/** The axis-aligned variant is still available for proof comparison/fallback. */
export function moveStairEnvelopes(m:ModelState,e:BimElement):readonly Aabb[]|null {
  const blocks=stairPrisms(m,e);
  if(!blocks) return null;
  const boxes=blocks.map(stairWorldBox);
  return boxes.every(b=>b!==null)?boxes:null;
}

/** Actual IFC/display step and landing prisms plus the viewer's guards/posts.
 * Preserve the sloping faces for low/high probes and local outlines for rotated
 * probes. A malformed/degenerate individual prism uses its existing world box
 * (or refuses if that box itself cannot be built). Never witnesses contact. */
export function moveStairOuter(m:ModelState,e:BimElement):readonly Convex[]|null {
  const blocks=stairPrisms(m,e);
  if(!blocks) return null;
  const pad=moveEnvelopePad(blocks.flatMap(movePrismCorners));
  const pieces:Convex[]=[];
  for(const b of blocks){
    const piece=moveStairPieceOuter(b,pad);
    if(!piece) return null;
    pieces.push(piece);
  }
  return pieces;
}

export function moveStairPieceOuter(b:MovePrism,pad:number):Convex|null {
  const narrow=moveTiltedPrism(b,pad);
  if(narrow) return narrow;
  const box=stairWorldBox(b);
  return box?boxConvex(box):null;
}
