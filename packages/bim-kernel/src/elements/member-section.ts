import { triangulateSimplePolygon } from "../drawing/polygon-clip";
import { areaConvexPieces } from "../placement/area-pieces";
import type { ConvexLoft } from "../registry/kind-row-faces";
import { selfIntersects } from "../spaces/space-geometry";
import type { Beam, BimElement, Column, SectionPoint, Vec2 } from "../types";

/**
 * A beam's or column's own cross-section outline (`sectionOutline`): one closed
 * outline with no holes, in millimetres, in the convention the precast catalogue
 * already draws its sections with.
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

/** Area, centroid height and centroidal second moment about a horizontal axis of a simple outline (shoelace sums). */
export function sectionProperties(points: readonly SectionPoint[]): { readonly areaMm2: number; readonly cyMm: number; readonly ixMm4: number } {
  let a2 = 0;
  let cy6 = 0;
  let ix12 = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    const c = p.x * q.y - q.x * p.y;
    a2 += c;
    cy6 += (p.y + q.y) * c;
    ix12 += (p.y * p.y + p.y * q.y + q.y * q.y) * c;
  }
  const area = a2 / 2;
  const cy = cy6 / (3 * a2);
  const ixOrigin = ix12 / 12;
  return { areaMm2: Math.abs(area), cyMm: cy, ixMm4: Math.abs(ixOrigin - area * cy * cy) };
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
  if (!memberSectionOutline(el)) return null;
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
export function extrudeSection(profile: readonly SectionPoint[], start: Vec2, end: Vec2, zStart: number, zEnd: number): SectionMesh | null {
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
export function beamSectionFromTop(outline: readonly SectionPoint[]): readonly SectionPoint[] {
  const top = sectionOutlineBox(outline).maxY;
  return top === 0 ? outline : outline.map((q) => ({ x: q.x, y: q.y - top }));
}

/** A beam with its own outline as a closed mesh along its line, world mm, or null when it has none. */
export function beamSectionMesh(el: Beam, floorMm: number): SectionMesh | null {
  const outline = memberSectionOutline(el);
  if (!outline) return null;
  const z = beamTopZ(el, floorMm, sectionOutlineBox(outline).depth);
  return extrudeSection(beamSectionFromTop(outline), el.start, el.end, z.start, z.end);
}

/** A column's plan outline in world mm, turned and placed, counterclockwise, or null when it has no outline of its own. */
export function columnSectionPlan(el: Column): readonly Vec2[] | null {
  const outline = memberSectionOutline(el);
  if (!outline) return null;
  const rad = el.placement?.kind === "point" && el.placement.rotationDeg ? (el.placement.rotationDeg * Math.PI) / 180 : 0;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return outline.map((q) => ({ x: el.position.x + q.x * cos - q.y * sin, y: el.position.y + q.x * sin + q.y * cos }));
}

/** An upright prism over a plan outline (counterclockwise, convex or not) from `z0` to `z1`, as a closed mesh. */
export function uprightSectionMesh(plan: readonly Vec2[], z0: number, z1: number): SectionMesh | null {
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
export function convexSections(profile: readonly SectionPoint[]): readonly (readonly SectionPoint[])[] | null {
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
export function sweptSectionPieces(profile: readonly SectionPoint[], start: Vec2, end: Vec2, zStart: number, zEnd: number): readonly SectionPiece[] {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  const sections = len < 1e-3 ? null : convexSections(profile);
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
  const pieces = sweptSectionPieces(outline, el.start, el.end, z.start - box.maxY, z.end - box.maxY);
  return pieces.length > 0 ? pieces : null;
}

/** A column with its own outline as convex pieces (its plan's, turned and placed) from `z0` to `z1`, world mm. Null when it has none. */
export function columnSectionPieces(el: Column, z0: number, z1: number): readonly SectionPiece[] | null {
  const outline = memberSectionOutline(el);
  const sections = outline && z1 > z0 ? convexSections(outline) : null;
  if (!sections) return null;
  const rad = el.placement?.kind === "point" && el.placement.rotationDeg ? (el.placement.rotationDeg * Math.PI) / 180 : 0;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const at = (q: SectionPoint, z: number) => ({ x: el.position.x + q.x * cos - q.y * sin, y: el.position.y + q.x * sin + q.y * cos, z });
  return sections.map((section) => ({ r0: section.map((q) => at(q, z0)), r1: section.map((q) => at(q, z1)) }));
}
