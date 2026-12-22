import { pointInPolygon, triangulateSimplePolygon } from "../drawing/polygon-clip";
import { areaConvexPieces, signedPolygonArea } from "../placement/area-pieces";
import type { ConvexLoft } from "../registry/kind-row-faces";
import { selfIntersects } from "../spaces/space-geometry";
import type { Beam, BimElement, Column, SectionPoint, Vec2 } from "../types";

/**
 * A beam's or column's own cross-section outline (`sectionOutline`): one closed
 * outer ring in millimetres, in the convention the precast catalogue
 * already draws its sections with. An optional inner ring uses the same frame
 * for geometry, clash checks, quantities, drawings and export.
 *
 * - A beam's outline is across its line: `x` to the left of the line, looking
 *   from its start to its end, and `y` up. The top of the section is the
 *   beam's line, wherever the outline was drawn in `y` (`beamSectionFromTop`,
 *   the same for the drawn body and the IFC file). A section drawn off its line
 *   keeps that offset in `x`.
 * - A column's outline is its plan, in its own turned axes (`placement.rotationDeg`),
 *   around its `position`. A section drawn off its point keeps that offset.
 *
 * The member's box (a beam's `widthMm` / `depthMm`, a column's `size`) stays the
 * outline's outer box, so anything that reads only the box (an older release, a
 * reader that can't use an outline yet) draws and measures that box. The outline
 * counts only while that box still matches it: a member resized since gets a
 * rectangle of its new size, and undo brings the outline back.
 */

/** Twelve corners of a symmetric, sharp-edged I profile, centred on x, with the centre or top at y = 0.
 * No catalogue or material is assumed. Rounded or sloping faces need their own outline. */
export function symmetricISectionOutline(dimensions: {
  readonly widthMm: number;
  readonly depthMm: number;
  readonly webMm: number;
  readonly flangeMm: number;
  readonly verticalDatum?: "center" | "top";
}): SectionPoint[] | null {
  const { widthMm, depthMm, webMm, flangeMm } = dimensions;
  if (![widthMm, depthMm, webMm, flangeMm].every((v) => Number.isFinite(v) && v > 0)
    || webMm >= widthMm || 2 * flangeMm >= depthMm) return null;
  const b = widthMm / 2;
  const w = webMm / 2;
  // Build from the requested datum directly. Translating a centred outline
  // afterwards can lose precision in the thickness at the top face.
  const top = dimensions.verticalDatum === "top" ? 0 : depthMm / 2;
  const bottom = top - depthMm;
  const upper = top - flangeMm;
  const lower = bottom + flangeMm;
  return [
    { x: -b, y: top }, { x: -b, y: upper }, { x: -w, y: upper }, { x: -w, y: lower },
    { x: -b, y: lower }, { x: -b, y: bottom }, { x: b, y: bottom }, { x: b, y: lower },
    { x: w, y: lower }, { x: w, y: upper }, { x: b, y: upper }, { x: b, y: top },
  ];
}

/** Sharp-corner rectangular section with a constant wall. The outer ring
 * runs counterclockwise and the inner one clockwise. No material or design
 * thickness is inferred. Like the I profile, the datum is the centre or top. */
export function hollowRectangleSection(dimensions: {
  readonly widthMm: number;
  readonly depthMm: number;
  readonly wallMm: number;
  readonly verticalDatum?: "center" | "top";
}): { outline: SectionPoint[]; sectionHole: SectionPoint[]; areaMm2: number } | null {
  const { widthMm, depthMm, wallMm } = dimensions;
  if (![widthMm, depthMm, wallMm].every(v => Number.isFinite(v) && v > 0)
    || 2 * wallMm >= Math.min(widthMm, depthMm)) return null;
  const top = dimensions.verticalDatum === "top" ? 0 : depthMm / 2;
  const ring = (inset: number) => {
    const x = widthMm / 2 - inset;
    const y0 = top - depthMm + inset;
    const y1 = top - inset;
    return [{ x: -x, y: y0 }, { x, y: y0 }, { x, y: y1 }, { x: -x, y: y1 }];
  };
  return {
    outline: ring(0),
    sectionHole: ring(wallMm).reverse(),
    areaMm2: 2 * wallMm * (widthMm + depthMm - 2 * wallMm),
  };
}

/** Corners one outline may have. A rolled section with its fillets drawn as short lines has about 24. */
export const SECTION_OUTLINE_MAX_POINTS = 256;
/** The furthest any corner may be from the member's line or point, mm (a member's largest stated width or depth). */
export const SECTION_OUTLINE_MAX_MM = 20_000;
/** How far the outline's box may be from the member's stated box and still be its section, mm. */
export const SECTION_BOX_MATCH_MM = 1;
/** The smallest section area kept, mm² (a 1 mm × 1 mm square). */
const MIN_AREA_MM2 = 1;
/** Corners or edges closer than this touch, mm (outlines are kept to 0.01 mm). */
const TOUCH_MM = 0.005;

function cross(o: SectionPoint, a: SectionPoint, b: SectionPoint): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/** Whether `p` lies on the closed segment `a`–`b`, within `TOUCH_MM`. */
function onSegment(p: SectionPoint, a: SectionPoint, b: SectionPoint): boolean {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < TOUCH_MM) return Math.hypot(p.x - a.x, p.y - a.y) <= TOUCH_MM;
  if (Math.abs(cross(a, b, p)) / len > TOUCH_MM) return false;
  const along = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / len;
  return along >= -TOUCH_MM && along <= len + TOUCH_MM;
}

/** Whether the closed segments `a`–`b` and `c`–`d` share any point. */
function segmentsMeet(a: SectionPoint, b: SectionPoint, c: SectionPoint, d: SectionPoint): boolean {
  if (onSegment(a, c, d) || onSegment(b, c, d) || onSegment(c, a, b) || onSegment(d, a, b)) return true;
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/**
 * Whether the outline touches itself anywhere but where each edge meets the next: a corner on another edge (two
 * parts joined at a point, a figure 8), two edges lying along each other (a hole cut in through a slit), or an
 * edge folding straight back along the one before it.
 */
function touchesItself(points: readonly SectionPoint[]): boolean {
  const n = points.length;
  const far = (p: SectionPoint, q: SectionPoint) => Math.hypot(p.x - q.x, p.y - q.y) > TOUCH_MM;
  for (let i = 0; i < n; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % n]!;
    for (let j = i + 1; j < n; j++) {
      const c = points[j]!;
      const d = points[(j + 1) % n]!;
      if (j === i + 1) {
        // Edges a–b and b–d: they may share b only. d back on a–b, or a on b–d, folds back.
        if ((far(d, b) && onSegment(d, a, b)) || (far(a, b) && onSegment(a, b, d))) return true;
      } else if (i === 0 && j === n - 1) {
        // Edges c–a and a–b: they may share a only.
        if ((far(c, a) && onSegment(c, a, b)) || (far(b, a) && onSegment(b, c, a))) return true;
      } else if (segmentsMeet(a, b, c, d)) return true;
    }
  }
  return false;
}

/** Twice the signed area: positive when counterclockwise. */
function area2(points: readonly SectionPoint[]): number {
  let a2 = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    a2 += p.x * q.y - q.x * p.y;
  }
  return a2;
}

/** Why `points` can't be a section outline, or null when it can. */
export function sectionOutlineProblem(points: readonly SectionPoint[]): string | null {
  if (points.length < 3) return "a section outline needs at least 3 corners";
  if (points.length > SECTION_OUTLINE_MAX_POINTS) return `a section outline can have at most ${SECTION_OUTLINE_MAX_POINTS} corners`;
  if (points.some((p) => typeof p !== "object" || p === null || !Number.isFinite(p.x) || !Number.isFinite(p.y))) return "a section outline's corners must be finite numbers";
  if (points.some((p) => Math.abs(p.x) > SECTION_OUTLINE_MAX_MM || Math.abs(p.y) > SECTION_OUTLINE_MAX_MM)) return `a section outline must stay within ${SECTION_OUTLINE_MAX_MM / 1000} m of its member`;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    if (Math.hypot(q.x - p.x, q.y - p.y) < 1e-6) return "a section outline repeats a corner";
  }
  if (selfIntersects(points)) return "a section outline crosses itself";
  if (Math.abs(area2(points)) / 2 < MIN_AREA_MM2) return "a section outline has no area";
  if (touchesItself(points)) return "a section outline touches itself (one with a hole, or two parts meeting at a point, isn't kept yet)";
  return null;
}

/** The outline's outer box, mm. `width` across `x`, `depth` across `y`. */
export function sectionOutlineBox(points: readonly SectionPoint[]): { readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number; readonly width: number; readonly depth: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  return { minX, maxX, minY, maxY, width: maxX - minX, depth: maxY - minY };
}

/** The same outline, counterclockwise. */
export function counterClockwise(points: readonly SectionPoint[]): readonly SectionPoint[] {
  return Object.freeze((area2(points) < 0 ? [...points].reverse() : [...points]).map((p) => Object.freeze({ x: p.x, y: p.y })));
}

/** Polygon moments about a nearby common origin. Normalizing the sign keeps
 * both windings equivalent without copying the ring or reversing its edges. */
function ringMoments(points: readonly SectionPoint[], origin: SectionPoint) {
  let a2 = 0, sx6 = 0, sy6 = 0, ix12 = 0, iy12 = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    const x = p.x - origin.x, y = p.y - origin.y;
    const u = q.x - origin.x, v = q.y - origin.y;
    const c = x * v - u * y;
    a2 += c;
    sx6 += (x + u) * c;
    sy6 += (y + v) * c;
    ix12 += (y * y + y * v + v * v) * c;
    iy12 += (x * x + x * u + u * u) * c;
  }
  const sign = a2 < 0 ? -1 : 1;
  return { a: Math.abs(a2) / 2, sx: sign * sx6 / 6, sy: sign * sy6 / 6, ix: sign * ix12 / 12, iy: sign * iy12 / 12 };
}

/** Area, centroid height and centroidal second moment about a horizontal axis of a simple outline (shoelace sums). */
export function sectionProperties(points: readonly SectionPoint[]): { readonly areaMm2: number; readonly cyMm: number; readonly ixMm4: number } {
  const origin = points[0] ?? { x: 0, y: 0 };
  const m = ringMoments(points, origin);
  const cy = m.sy / m.a;
  return { areaMm2: m.a, cyMm: cy + origin.y, ixMm4: Math.abs(m.ix - m.a * cy * cy) };
}

/**
 * The outline a beam or column is drawn with, counterclockwise, or null when it
 * has none: none stored, one that isn't a valid outline, or one whose box no
 * longer matches the member's stated box (it was resized since).
 */
export function memberSectionOutline(el: BimElement): readonly SectionPoint[] | null {
  if (el.kind !== "beam" && el.kind !== "column") return null;
  const raw: unknown = (el as Beam | Column).sectionOutline;
  if (!Array.isArray(raw)) return null;
  const checked = checkedOutline(raw as readonly SectionPoint[]);
  if (!checked) return null;
  const near = (a: number, b: number | undefined) => typeof b === "number" && Math.abs(a - b) <= SECTION_BOX_MATCH_MM;
  const { box } = checked;
  const fits = el.kind === "beam" ? near(box.width, el.widthMm) && near(box.depth, el.depthMm) : near(box.width, el.size?.x) && near(box.depth, el.size?.y);
  return fits ? checked.outline : null;
}

/** A stored outline, checked once: counterclockwise with its box, or null when it isn't one. */
interface CheckedOutline {
  readonly outline: readonly SectionPoint[];
  readonly box: ReturnType<typeof sectionOutlineBox>;
  readonly areaMm2: number;
}

/**
 * Each stored outline array is checked once. Stored records are never changed in place (an edit writes a new
 * array), so the check of an array holds for as long as the array lives, and every reader of it shares it.
 */
const CHECKED = new WeakMap<object, CheckedOutline | null>();

function checkedOutline(raw: readonly SectionPoint[]): CheckedOutline | null {
  const hit = CHECKED.get(raw);
  if (hit !== undefined) return hit;
  let out: CheckedOutline | null = null;
  if (!sectionOutlineProblem(raw)) {
    const outline = counterClockwise(raw);
    out = { outline, box: sectionOutlineBox(outline), areaMm2: sectionProperties(outline).areaMm2 };
  }
  CHECKED.set(raw, out);
  return out;
}

/** Cross-section area of a beam or column with its own outline, mm², or null when it has none. */
export function memberSectionAreaMm2(el: BimElement): number | null {
  const outline = memberSectionOutline(el);
  if (!outline) return null;
  // A valid void is no material: the area is the outline's less the void's.
  const hole = checkedMemberHole(el, outline);
  if (hole) return hole.netAreaMm2;
  return checkedOutline((el as Beam | Column).sectionOutline!)?.areaMm2 ?? null;
}

/**
 * The triangles of an outline's cap as corner indices, or null when they don't cover it exactly (a corner the
 * triangulation can't place, or triangles short of the outline's area): a body is never drawn with a cap missing.
 */
function capTriangles(points: readonly Vec2[]): (readonly [number, number, number])[] | null {
  if (points.length < 3) return null;
  // Areas from the first corner, so a plan far from the origin keeps its precision.
  const o = points[0]!;
  const local = points.map((q) => ({ x: q.x - o.x, y: q.y - o.y }));
  const key = (q: { readonly x: number; readonly y: number }) => `${q.x},${q.y}`;
  const slot = new Map<string, number>();
  for (let i = 0; i < points.length; i++) {
    const k = key(points[i]!);
    if (slot.has(k)) return null;
    slot.set(k, i);
  }
  const out: (readonly [number, number, number])[] = [];
  let area = 0;
  for (const [a, b, c] of triangulateSimplePolygon(points.map((q) => ({ x: q.x, y: q.y })))) {
    const ia = slot.get(key(a));
    const ib = slot.get(key(b));
    const ic = slot.get(key(c));
    if (ia === undefined || ib === undefined || ic === undefined) return null;
    area += Math.abs(cross(local[ia]!, local[ib]!, local[ic]!)) / 2;
    out.push([ia, ib, ic]);
  }
  const want = Math.abs(area2(local)) / 2;
  return want > 0 && Math.abs(area - want) <= 1e-3 + want * 1e-7 ? out : null;
}

export interface SectionMesh {
  readonly positionsMm: number[];
  readonly indices: number[];
}

/**
 * A cross-section (`profile`, counterclockwise, x across to the left of the
 * member, y up from its top) swept straight from `start` (top at `zStart`) to
 * `end` (top at `zEnd`), as a closed mesh. Each face has its own corners, so
 * 3D shading stays flat; the two end caps are the profile triangulated.
 */
export function extrudeSection(profile: readonly SectionPoint[], start: Vec2, end: Vec2, zStart: number, zEnd: number, hole?: readonly SectionPoint[]): SectionMesh | null {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-3 || profile.length < 3) return null;
  const nx = -dy / len;
  const ny = dx / len;
  const at = (q: SectionPoint, base: Vec2, z: number): readonly [number, number, number] => [base.x + nx * q.x, base.y + ny * q.x, z + q.y];
  const positionsMm: number[] = [];
  const indices: number[] = [];
  const vertex = (p: readonly [number, number, number]): number => {
    positionsMm.push(p[0], p[1], p[2]);
    return positionsMm.length / 3 - 1;
  };
  const n = profile.length;
  for (let i = 0; i < n; i++) {
    const a = profile[i]!;
    const b = profile[(i + 1) % n]!;
    const s0 = vertex(at(a, start, zStart));
    const s1 = vertex(at(b, start, zStart));
    const e1 = vertex(at(b, end, zEnd));
    const e0 = vertex(at(a, end, zEnd));
    indices.push(s0, s1, e1, s0, e1, e0);
  }
  if (hole) return closeHollowSection(profile, hole, positionsMm, indices,
    (q) => vertex(at(q, start, zStart)), (q) => vertex(at(q, end, zEnd)));
  // Triangulation returns original coordinates. Keep close profile corners
  // distinct even when a cut flange barely projects beyond its stem.
  const tris = capTriangles(profile);
  if (!tris) return null;
  const startCap = profile.map((q) => vertex(at(q, start, zStart)));
  const endCap = profile.map((q) => vertex(at(q, end, zEnd)));
  for (const [ia, ib, ic] of tris) {
    // Counterclockwise in (across, up) faces along the member: the end cap as is, the start cap reversed.
    indices.push(endCap[ia]!, endCap[ib]!, endCap[ic]!, startCap[ia]!, startCap[ic]!, startCap[ib]!);
  }
  return { positionsMm, indices };
}

/** World mm of a beam's top at each end: its level floor, its placement offsets and its vertical justification. */
export function beamTopZ(el: Beam, floorMm: number, depthMm: number): { readonly start: number; readonly end: number } {
  const p = el.placement?.kind === "line" ? el.placement : null;
  const vAlign = p?.vertical ?? "top";
  const zShift = vAlign === "bottom" ? depthMm : vAlign === "center" ? depthMm / 2 : 0;
  return { start: floorMm + (p?.startOffsetMm ?? 0) + zShift, end: floorMm + (p?.endOffsetMm ?? 0) + zShift };
}

/**
 * A beam's section moved so its top is at `y = 0`, the beam's line: the top of the section is the beam's top, whatever
 * height the outline was drawn at. Every path that places a beam's outline (its drawn body, its IFC sweep) goes
 * through this, so an outline drawn from −100 to +50 mm is placed the same way everywhere.
 */
export function beamSectionFromTop(outline: readonly SectionPoint[], top = sectionOutlineBox(outline).maxY): readonly SectionPoint[] {
  return top === 0 ? outline : outline.map((q) => ({ x: q.x, y: q.y - top }));
}

/** A beam with its own outline as a closed mesh along its line, world mm, or null when it has none. */
export function beamSectionMesh(el: Beam, floorMm: number): SectionMesh | null {
  const outline = memberSectionOutline(el);
  if (!outline) return null;
  const box = sectionOutlineBox(outline);
  const z = beamTopZ(el, floorMm, box.depth);
  // The void moves with the outline, so the top of the section stays the beam's line.
  const hole = memberSectionHoleOutline(el);
  return extrudeSection(beamSectionFromTop(outline, box.maxY), el.start, el.end, z.start, z.end, hole ? beamSectionFromTop(hole, box.maxY) : undefined);
}

/** A column's plan outline in world mm, turned and placed, counterclockwise, or null when it has no outline of its own. */
export function columnSectionPlan(el: Column): readonly Vec2[] | null {
  return columnRingPlan(el, memberSectionOutline(el));
}

/** The void follows the same rotation and translation as its outer ring. */
export function columnSectionHolePlan(el: Column): readonly Vec2[] | null {
  return columnRingPlan(el, memberSectionHoleOutline(el));
}

function columnRingPlan(el: Column, ring: readonly SectionPoint[] | null): readonly Vec2[] | null {
  if (!ring) return null;
  const rad = el.placement?.kind === "point" && el.placement.rotationDeg ? (el.placement.rotationDeg * Math.PI) / 180 : 0;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return ring.map((q) => ({ x: el.position.x + q.x * cos - q.y * sin, y: el.position.y + q.x * sin + q.y * cos }));
}

/** An upright prism over a plan outline (counterclockwise, convex or not) from `z0` to `z1`, as a closed mesh. With `hole` (its plan, inside the outline) the prism is hollow. */
export function uprightSectionMesh(plan: readonly Vec2[], z0: number, z1: number, hole?: readonly Vec2[] | null): SectionMesh | null {
  if (plan.length < 3 || !(z1 > z0)) return null;
  const positionsMm: number[] = [];
  const indices: number[] = [];
  const vertex = (q: Vec2, z: number): number => {
    positionsMm.push(q.x, q.y, z);
    return positionsMm.length / 3 - 1;
  };
  const n = plan.length;
  for (let i = 0; i < n; i++) {
    const a = plan[i]!;
    const b = plan[(i + 1) % n]!;
    const a0 = vertex(a, z0);
    const b0 = vertex(b, z0);
    const b1 = vertex(b, z1);
    const a1 = vertex(a, z1);
    indices.push(a0, b0, b1, a0, b1, a1);
  }
  if (hole) return closeHollowSection(plan, hole, positionsMm, indices, (q) => vertex(q, z0), (q) => vertex(q, z1));
  const tris = capTriangles(plan);
  if (!tris) return null;
  const bottom = plan.map((q) => vertex(q, z0));
  const top = plan.map((q) => vertex(q, z1));
  for (const [ia, ib, ic] of tris) indices.push(top[ia]!, top[ib]!, top[ic]!, bottom[ia]!, bottom[ic]!, bottom[ib]!);
  return { positionsMm, indices };
}

/** One convex piece of a member's section swept along it, world mm (a clash body's `ConvexLoft`). */
export type SectionPiece = ConvexLoft;

/** Each section's convex pieces, worked out once per outline array (a stored outline, a catalogue row). */
const CONVEX_SECTIONS = new WeakMap<readonly SectionPoint[], readonly (readonly SectionPoint[])[] | null>();

/**
 * A section split into convex pieces that fill it once, for clash and clearance checks: the bands between level cut
 * lines (`areaConvexPieces`: a double tee's flange and each stem, an I's flanges and web, an angle's two legs). When
 * those don't add up to the section's area, its cap triangles; null when neither does, so a body is never tested
 * with a piece missing. Worked out once per outline array.
 */
export function convexSections(profile: readonly SectionPoint[], hole?: readonly SectionPoint[] | null): readonly (readonly SectionPoint[])[] | null {
  if (hole) return holeConvexSections(profile, hole);
  const hit = CONVEX_SECTIONS.get(profile);
  if (hit !== undefined) return hit;
  let out: readonly (readonly SectionPoint[])[] | null = null;
  if (profile.length >= 3) {
    const o = profile[0]!;
    const areaOf = (ring: readonly SectionPoint[]) => Math.abs(area2(ring.map((q) => ({ x: q.x - o.x, y: q.y - o.y })))) / 2;
    const want = areaOf(profile);
    const bands = areaConvexPieces(profile)
      .map((piece) => piece.filter((q, i) => {
        const prev = piece[(i + piece.length - 1) % piece.length]!;
        return Math.hypot(q.x - prev.x, q.y - prev.y) > 1e-6;
      }))
      .filter((piece) => piece.length >= 3);
    const got = bands.reduce((sum, piece) => sum + areaOf(piece), 0);
    if (want > 0 && Math.abs(got - want) <= 1e-3 + want * 1e-7) out = bands;
    else {
      const tris = capTriangles(profile);
      out = tris ? tris.map((t) => t.map((i) => profile[i]!)) : null;
    }
  }
  CONVEX_SECTIONS.set(profile, out);
  return out;
}

/**
 * `extrudeSection`'s body as convex pieces: each of `convexSections(profile)` swept the same way, from `start` (top at
 * `zStart`) to `end` (top at `zEnd`). Together they are the member exactly. Empty when the section has none.
 */
export function sweptSectionPieces(profile: readonly SectionPoint[], start: Vec2, end: Vec2, zStart: number, zEnd: number, hole?: readonly SectionPoint[] | null): readonly SectionPiece[] {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  const sections = len < 1e-3 ? null : convexSections(profile, hole);
  if (!sections) return [];
  const nx = -dy / len;
  const ny = dx / len;
  const ring = (section: readonly SectionPoint[], base: Vec2, z: number) => section.map((q) => ({ x: base.x + nx * q.x, y: base.y + ny * q.x, z: z + q.y }));
  return sections.map((section) => ({ r0: ring(section, start, zStart), r1: ring(section, end, zEnd) }));
}

/** A beam with its own outline as convex pieces swept along its line, world mm, for clash. Null when it has none. */
export function beamSectionPieces(el: Beam, floorMm: number): readonly SectionPiece[] | null {
  const outline = memberSectionOutline(el);
  if (!outline) return null;
  const box = sectionOutlineBox(outline);
  const z = beamTopZ(el, floorMm, box.depth);
  // The top of the section is the beam's top: the stored outline (split once) is lowered by its own top.
  const pieces = sweptSectionPieces(outline, el.start, el.end, z.start - box.maxY, z.end - box.maxY, memberSectionHoleOutline(el));
  return pieces.length > 0 ? pieces : null;
}

/** A column with its own outline as convex pieces (its plan's, turned and placed) from `z0` to `z1`, world mm. Null when it has none. */
export function columnSectionPieces(el: Column, z0: number, z1: number): readonly SectionPiece[] | null {
  const outline = memberSectionOutline(el);
  const sections = outline && z1 > z0 ? convexSections(outline, memberSectionHoleOutline(el)) : null;
  if (!sections) return null;
  const rad = el.placement?.kind === "point" && el.placement.rotationDeg ? (el.placement.rotationDeg * Math.PI) / 180 : 0;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const at = (q: SectionPoint, z: number) => ({ x: el.position.x + q.x * cos - q.y * sin, y: el.position.y + q.x * sin + q.y * cos, z });
  return sections.map((section) => ({ r0: section.map((q) => at(q, z0)), r1: section.map((q) => at(q, z1)) }));
}

/** Only two valid simple rings are eligible. A void starting inside stays
 * inside if none of its edges touch or cross the outer ring, even at a notch. */
export function sectionHoleProblem(outline: readonly SectionPoint[], hole: readonly SectionPoint[]): string | null {
  const outer = sectionOutlineProblem(outline);
  if (outer) return `the outline is invalid: ${outer}`;
  const problem = sectionOutlineProblem(hole);
  if (problem) return `the void is invalid: ${problem}`;
  let a = hole.at(-1);
  const last = outline.at(-1);
  if (!a || !last || !pointInPolygon(a, outline, TOUCH_MM)) return "the void must lie completely inside the section";
  for (const b of hole) {
    let c = last;
    for (const d of outline) {
      if (segmentsMeet(a, b, c, d)) return "the void must not touch or cross the section's outer boundary";
      c = d;
    }
    a = b;
  }
  return null;
}

/**
 * Net section properties of an outline less an optional void, mm: area, centroid, and second moments about the
 * centroidal axes. Each ring contributes its own origin moments (A, ∫x dA, ∫y dA, ∫x² dA, ∫y² dA), which subtract
 * on the common origin, then move to the net centroid (parallel axis). Rings may wind either way. Invalid input raises a RangeError.
 */
export function netSectionProperties(outline: readonly SectionPoint[], hole?: readonly SectionPoint[]): { readonly areaMm2: number; readonly cxMm: number; readonly cyMm: number; readonly ixMm4: number; readonly iyMm4: number } {
  const problem = hole === undefined ? sectionOutlineProblem(outline) : sectionHoleProblem(outline, hole);
  if (problem) throw new RangeError(problem);
  const origin = outline[0];
  if (!origin) throw new RangeError("A section outline needs a corner");
  const o = ringMoments(outline, origin);
  const h = hole ? ringMoments(hole, origin) : { a: 0, sx: 0, sy: 0, ix: 0, iy: 0 };
  const a = o.a - h.a;
  const cx = (o.sx - h.sx) / a;
  const cy = (o.sy - h.sy) / a;
  return {
    areaMm2: a,
    cxMm: cx + origin.x,
    cyMm: cy + origin.y,
    ixMm4: o.ix - h.ix - a * cy * cy,
    iyMm4: o.iy - h.iy - a * cx * cx,
  };
}

/**
 * A beam's or column's void as a counterclockwise ring, or null when it has none or the stored one isn't a valid void
 * of its own outline (`sectionHoleProblem`). A void without a valid outline of its own is never kept.
 */
export function memberSectionHoleOutline(el: BimElement): readonly SectionPoint[] | null {
  const outline = memberSectionOutline(el);
  return outline ? checkedMemberHole(el, outline)?.ring ?? null : null;
}

interface CheckedHole {
  readonly ring: readonly SectionPoint[];
  readonly netAreaMm2: number;
}

/** A hole is valid only against its own outline. Cache both immutable records,
 * just as for solid profiles, so reads do not repeat quadratic boundary checks. */
const CHECKED_HOLES = new WeakMap<object, { outline: readonly SectionPoint[]; hole: CheckedHole | null }>();
function checkedMemberHole(el: BimElement, outline: readonly SectionPoint[]): CheckedHole | null {
  const raw = el.kind === "beam" || el.kind === "column" ? el.sectionHole : undefined;
  if (!Array.isArray(raw)) return null;
  const hit = CHECKED_HOLES.get(raw);
  if (hit?.outline === outline) return hit.hole;
  const hole = sectionHoleProblem(outline, raw) ? null : {
    ring: counterClockwise(raw),
    netAreaMm2: signedPolygonArea(outline) - Math.abs(signedPolygonArea(raw)),
  };
  CHECKED_HOLES.set(raw, { outline, hole });
  return hole;
}

/** Use the same material bands for clash and both mesh caps. Inner walls face
 * the opening. The near cap faces outwards, opposite the direction of sweep. */
function closeHollowSection(outline: readonly SectionPoint[], hole: readonly SectionPoint[],
    positionsMm: number[], indices: number[], start: (q: SectionPoint) => number, end: (q: SectionPoint) => number): SectionMesh | null {
  const pieces = holeConvexSections(outline, hole);
  let a = hole.at(-1);
  if (!pieces || !a) return null;
  for (const b of hole) {
    const s0 = start(b), s1 = start(a), e1 = end(a), e0 = end(b);
    indices.push(s0, s1, e1, s0, e1, e0);
    a = b;
  }
  for (const [first, second, ...rest] of pieces) {
    if (!first || !second || !rest.length) return null;
    const far0 = end(first), near0 = start(first);
    let far1 = end(second), near1 = start(second);
    for (const point of rest) {
      const far2 = end(point), near2 = start(point);
      indices.push(far0, far1, far2, near0, near2, near1);
      far1 = far2;
      near1 = near2;
    }
  }
  return { positionsMm, indices };
}

const HOLE_CONVEX_SECTIONS = new WeakMap<readonly SectionPoint[], { readonly profile: readonly SectionPoint[]; readonly out: readonly (readonly SectionPoint[])[] | null }>();

/** Coordinates here may already be rotated and placed in the world. Apply the
 * local coordinate limit only at the member boundary, never to a survey point.
 * Locally anchored polygon areas also keep distant, thin sections precise. */
function holeConvexSections(profile: readonly SectionPoint[], hole: readonly SectionPoint[]): readonly (readonly SectionPoint[])[] | null {
  const hit = HOLE_CONVEX_SECTIONS.get(hole);
  if (hit && hit.profile === profile) return hit.out;
  const want = Math.abs(signedPolygonArea(profile)) - Math.abs(signedPolygonArea(hole));
  const bands = areaConvexPieces(profile, [hole]);
  const got = bands.reduce((sum, piece) => sum + signedPolygonArea(piece), 0);
  const out = want > 0 && bands.length && Math.abs(got - want) <= 1e-3 + want * 1e-6 ? bands : null;
  HOLE_CONVEX_SECTIONS.set(hole, { profile, out });
  return out;
}
