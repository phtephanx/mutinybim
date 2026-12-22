import { loftConvex, p3, penetration, type Convex, type P3 } from "./convex";

/**
 * A member's oriented box and how far along it another solid engages it.
 *
 * Trade-neutral geometry for joints between linear members (a beam on a
 * column, a lintel on a wall, a culvert in a headwall): the rule that reads
 * it decides which engagements are joints and how long a seat must be.
 *
 * - `memberFrame` fits an oriented box to a body's convex pieces: axis 0
 *   along the member, axis 1 across it, axis 2 up
 *   (vertical with plumb ends, along the section for rolled end rings).
 * - `frameBox` is the box over part of those ranges (one end, a thin probe
 *   under the bottom face), as a convex piece the separating-axis test reads.
 * - `engagedInterval` is the range of stations along one axis where that box
 *   overlaps another body by more than a depth, found by bisection on the
 *   separating-axis test: a box that grows never overlaps less, so the first
 *   and last engaged stations are monotone to search.
 *
 * Millimetres, world frame (plan x/y, z above project zero).
 */

export type Axis = 0 | 1 | 2;
export type Ranges = readonly [readonly [number, number], readonly [number, number], readonly [number, number]];

export interface MemberFrame {
  readonly origin: P3;
  /** Unit axes: along, across, and up. */
  readonly axes: readonly [P3, P3, P3];
  /** Dual basis for reading stations when the axes are oblique. */
  readonly stationAxes?: readonly [P3, P3, P3];
  /** The body's extent on each axis, mm from the origin. */
  readonly ranges: Ranges;
}

const dot = (a: P3, b: P3): number => a.x * b.x + a.y * b.y + a.z * b.z;

const FRAME_AXES = [0, 1, 2] as const;
const cross = (a: P3, b: P3): P3 => p3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const scale = (a: P3, s: number): P3 => p3(a.x * s, a.y * s, a.z * s);
const difference = (a: P3, b: P3): P3 => p3(a.x - b.x, a.y - b.y, a.z - b.z);

/** A rectangular loft swept along the member has its real end cuts in the
 * rings. Use the most upward-facing side for the top, including quarter turns.
 * Ignore lofts made the other way (plan rings lifted vertically). */
function sectionAxes(pieces: readonly Convex[], along: P3, axis: P3): readonly [P3, P3] | null {
  const piece = pieces[0];
  if (pieces.length !== 1 || piece?.topology !== "loft" || piece.points.length !== 8) return null;
  const q = piece.points;
  for (let i = 0; i < 4; i++) {
    const start = q[i], end = q[i + 4];
    if (!start || !end) return null;
    const error = difference(difference(end, start), along);
    if (dot(error, error) > 1e-8) return null;
  }
  const [q0, q1, q2, q3] = q;
  if (!q0 || !q1 || !q2 || !q3) return null;
  const a = difference(q1, q0);
  const b = difference(q3, q0);
  const corner = difference(difference(q2, q1), b);
  const la = Math.sqrt(dot(a, a)), lb = Math.sqrt(dot(b, b));
  if (la < 1e-6 || lb < 1e-6 || Math.abs(dot(a, b)) > 1e-6 * la * lb || dot(corner, corner) > 1e-8) return null;
  let across = scale(a, 1 / la), up = scale(b, 1 / lb);
  if (dot(cross(across, up), axis) < 0) across = scale(across, -1);
  const face = (v: P3) => Math.abs(v.z) / Math.sqrt(dot(v, v));
  if (face(cross(up, axis)) > face(cross(axis, across))) [across, up] = [scale(up, -1), across];
  return cross(axis, across).z < 0 ? [scale(across, -1), scale(up, -1)] : [across, up];
}

/**
 * The oriented box round `pieces` with axis 0 along `along`. For a member that
 * runs (nearly) plumb, `across` gives axis 1 (a column's rotation); else axis 1
 * is the horizontal perpendicular. Sloped members with plumb end cuts have
 * vertical depth and length measured on the slope. For a rolled rectangular
 * member, use its loft rings when available, otherwise keep its plumb ends.
 * Null for an empty body or a degenerate frame.
 */
export function memberFrame(pieces: readonly Convex[], along: P3, across?: P3, ends: "square" | "plumb" | "rolled" = "square"): MemberFrame | null {
  const l = Math.hypot(along.x, along.y, along.z);
  if (!(l > 1e-9) || pieces.length === 0) return null;
  const a0 = p3(along.x / l, along.y / l, along.z / l);
  const h = Math.hypot(a0.x, a0.y);
  let a1: P3;
  if (h > 1e-6) a1 = p3(-a0.y / h, a0.x / h, 0);
  else {
    const c = across ?? p3(1, 0, 0);
    const cl = Math.hypot(c.x, c.y);
    a1 = cl > 1e-9 ? p3(c.x / cl, c.y / cl, 0) : p3(1, 0, 0);
  }
  const rolled = ends === "rolled" ? sectionAxes(pieces, along, a0) : null;
  const plumb = ends !== "square" && h > 1e-6 && a0.z !== 0;
  const axes = [a0, rolled?.[0] ?? a1, rolled?.[1] ?? (plumb ? p3(0, 0, 1) : cross(a0, a1))] as const;
  let stationAxes: MemberFrame["axes"] = axes;
  if (plumb || rolled) {
    // Each reciprocal vector measures distance along its axis and vanishes
    // on the opposite face. This keeps stations constant over the whole cut.
    const normal = cross(axes[1], axes[2]);
    const det = dot(a0, normal);
    if (Math.abs(det) < 1e-9) return null;
    stationAxes = [scale(normal, 1 / det), scale(cross(axes[2], a0), 1 / det), scale(cross(a0, axes[1]), 1 / det)];
  }
  const origin = pieces[0]?.points[0];
  if (!origin) return null;
  const lo: [number, number, number] = [Infinity, Infinity, Infinity];
  const hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const piece of pieces) {
    for (const q of piece.points) {
      const d = difference(q, origin);
      for (const k of FRAME_AXES) {
        const s = dot(d, stationAxes[k]);
        if (s < lo[k]) lo[k] = s;
        if (s > hi[k]) hi[k] = s;
      }
    }
  }
  if (!Number.isFinite(lo[0])) return null;
  return { origin, axes, ...(stationAxes === axes ? {} : { stationAxes }), ranges: [[lo[0], hi[0]], [lo[1], hi[1]], [lo[2], hi[2]]] };
}

/** A world point from stations on the frame's three axes. */
export function framePoint(f: MemberFrame, s0: number, s1: number, s2: number): P3 {
  const [a0, a1, a2] = f.axes;
  return p3(
    f.origin.x + a0.x * s0 + a1.x * s1 + a2.x * s2,
    f.origin.y + a0.y * s0 + a1.y * s1 + a2.y * s2,
    f.origin.z + a0.z * s0 + a1.z * s1 + a2.z * s2,
  );
}

/** Stations of a world point on the frame's three axes. */
export function frameStations(f: MemberFrame, q: P3): readonly [number, number, number] {
  const d = difference(q, f.origin);
  const axes = f.stationAxes ?? f.axes;
  return [dot(d, axes[0]), dot(d, axes[1]), dot(d, axes[2])];
}

/** The frame's box over `ranges`, a convex piece. An oblique frame has distinct edge directions and face normals. */
export function frameBox(f: MemberFrame, ranges: Ranges): Convex {
  const [[a, b], [c, d], [e, g]] = ranges;
  const ring = (s: number) => [framePoint(f, s, c, e), framePoint(f, s, d, e), framePoint(f, s, d, g), framePoint(f, s, c, g)];
  if (f.stationAxes || !(b - a > 1e-9) || !(d - c > 1e-9) || !(g - e > 1e-9)) return loftConvex(ring(a), ring(b));
  return { points: [...ring(a), ...ring(b)], normals: f.axes, edges: f.axes };
}

/** The range of stations `pieces` cover on one axis of the frame. */
export function stationRange(f: MemberFrame, axis: Axis, pieces: readonly Convex[]): readonly [number, number] {
  const a = (f.stationAxes ?? f.axes)[axis];
  let lo = Infinity, hi = -Infinity;
  for (const piece of pieces) {
    for (const q of piece.points) {
      const s = dot(difference(q, f.origin), a);
      if (s < lo) lo = s;
      if (s > hi) hi = s;
    }
  }
  return [lo, hi];
}

/** The deepest overlap of one piece with any of `others` (positive: overlapping). */
export function deepestOverlap(piece: Convex, others: readonly Convex[]): number {
  let best = -Infinity;
  for (const o of others) {
    const s = penetration(piece, o);
    if (s > best) best = s;
  }
  return best;
}

/** How finely the engaged stations are found, mm. */
const RESOLUTION_MM = 0.1;

/**
 * The stations along `axis` (within `ranges[axis]`) where the box over
 * `ranges` overlaps `others` by more than `depthMm`, or null where it never
 * does. Found to a tenth of a millimetre. The box over `ranges` is the region
 * tested: pass the frame's own ranges for the whole member, or narrow one
 * (a thin probe under the bottom face) to test only that part.
 */
export function engagedInterval(f: MemberFrame, axis: Axis, others: readonly Convex[], ranges: Ranges = f.ranges, depthMm = 0): readonly [number, number] | null {
  const first = engagedEdge(f, axis, others, "first", ranges, depthMm);
  if (first === null) return null;
  const last = engagedEdge(f, axis, others, "last", ranges, depthMm, first);
  return [first, Math.max(first, last ?? first)];
}

/**
 * One edge of the engaged stations: the first (lowest) or the last. A seat
 * at a member's start needs only how far it reaches (`last`), so it costs one
 * bisection, not two. `from` narrows the search (a known first station).
 */
export function engagedEdge(f: MemberFrame, axis: Axis, others: readonly Convex[], edge: "first" | "last", ranges: Ranges = f.ranges, depthMm = 0, from?: number): number | null {
  const [lo, hi] = ranges[axis];
  if (!(hi - lo > RESOLUTION_MM)) return null;
  const sub = (a: number, b: number): Ranges => ranges.map((r, k) => (k === axis ? [a, b] : r)) as unknown as Ranges;
  const engaged = (a: number, b: number) => deepestOverlap(frameBox(f, sub(a, b)), others) > depthMm;
  if (from === undefined && !engaged(lo, hi)) return null;
  // The engagement lies within the stations the other solid covers: search only there.
  const [olo, ohi] = stationRange(f, axis, others);
  let x0 = Math.max(lo, from ?? olo - RESOLUTION_MM), x1 = Math.min(hi, ohi + RESOLUTION_MM);
  if (!(x1 > x0)) return null;
  while (x1 - x0 > RESOLUTION_MM) {
    const m = (x0 + x1) / 2;
    // First: the shortest box from `lo` that already overlaps. Last: the shortest box ending at `hi` that does.
    if (edge === "first" ? engaged(lo, m) : !engaged(m, hi)) x1 = m;
    else x0 = m;
  }
  return edge === "first" ? x0 : x1;
}
