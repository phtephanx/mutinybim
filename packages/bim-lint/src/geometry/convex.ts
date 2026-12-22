/**
 * Convex solids and the two exact tests the clash rules need.
 *
 * Every body the lint reads is a union of convex pieces: a straight run is
 * one oriented box (or a sampled round), a fitting is one piece per port, a
 * part is one piece per feature box, and a linked element is an upright
 * prism over its plan hull. A piece keeps its points, its face normals and
 * its edge directions, which is everything both tests use:
 *
 * - `penetration` is the separating-axis test. For two convex polyhedra the
 *   face normals of both and the cross products of their edge directions
 *   give the axes to test. A positive gap on any axis means they don't touch.
 * - `distance` is GJK on the same points, the exact gap between two
 *   separated pieces (the separating-axis gap is only a lower bound at
 *   corners).
 *
 * Millimetres, world frame (plan x/y, z above project zero).
 */

export interface P3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface Convex {
  readonly points: readonly P3[];
  /** Unit face normals (one per distinct face direction is enough). */
  readonly normals: readonly P3[];
  /** Unit edge directions. */
  readonly edges: readonly P3[];
  /** For sectioning: two matching rings, or the original triangle indices. */
  readonly topology?: "loft" | ArrayLike<number>;
}

export interface Aabb {
  readonly min: P3;
  readonly max: P3;
}

export const p3 = (x: number, y: number, z: number): P3 => ({ x, y, z });
const sub = (a: P3, b: P3): P3 => p3(a.x - b.x, a.y - b.y, a.z - b.z);
const add = (a: P3, b: P3): P3 => p3(a.x + b.x, a.y + b.y, a.z + b.z);
const scale = (a: P3, k: number): P3 => p3(a.x * k, a.y * k, a.z * k);
const dot = (a: P3, b: P3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: P3, b: P3): P3 => p3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const len = (a: P3): number => Math.hypot(a.x, a.y, a.z);

function unit(a: P3): P3 | null {
  const l = len(a);
  return l > 1e-9 ? scale(a, 1 / l) : null;
}

/** Oriented unit normal, or null for a numerically degenerate triangle. */
export function triangleNormal(a: P3, b: P3, c: P3): P3 | null {
  return unit(cross(sub(b, a), sub(c, a)));
}

/** Adds a direction unless it (or its opposite) is already there. */
function addDirection(list: P3[], d: P3 | null): void {
  if (!d) return;
  for (const e of list) if (Math.abs(Math.abs(dot(e, d)) - 1) < 1e-9) return;
  list.push(d);
}

/**
 * A loft between two rings with the same number of points (a box is two
 * four-point rings, a round sixteen): the caps, the side quads, the ring
 * edges and the lengthwise edges. For long, slightly tapered plates even
 * nearly parallel sides may separate the solids. Keep all their directions
 * when requested, without changing the clash engine's usual deduplication.
 */
export function loftConvex(r0: readonly P3[], r1: readonly P3[], options?: { preserveDirections: boolean }): Convex {
  const include = options?.preserveDirections ? (list: P3[], d: P3 | null) => { if (d) list.push(d); } : addDirection;
  const n = r0.length;
  const normals: P3[] = [];
  const edges: P3[] = [];
  if (n >= 3) {
    include(normals, unit(cross(sub(r0[1] as P3, r0[0] as P3), sub(r0[2] as P3, r0[0] as P3))));
    include(normals, unit(cross(sub(r1[1] as P3, r1[0] as P3), sub(r1[2] as P3, r1[0] as P3))));
  }
  for (let i = 0; i < n; i++) {
    const a0 = r0[i] as P3;
    const b0 = r0[(i + 1) % n] as P3;
    const a1 = r1[i] as P3;
    const b1 = r1[(i + 1) % n] as P3;
    const e0 = sub(b0, a0);
    const along = sub(a1, a0);
    include(normals, unit(cross(e0, along)) ?? unit(cross(sub(b1, a1), sub(b1, b0))));
    include(edges, unit(e0));
    include(edges, unit(sub(b1, a1)));
    include(edges, unit(along));
  }
  return { points: [...r0, ...r1], normals, edges, topology: "loft" };
}

/**
 * A convex hull given as triangles (a modeled part's convex piece, already
 * placed): its corners, its face directions, and the directions of its real
 * edges (an edge between two triangles of one flat face is not an edge).
 */
export function hullConvex(points: readonly P3[], indices: ArrayLike<number>): Convex {
  const normals: P3[] = [];
  const edges: P3[] = [];
  const near = (list: P3[], d: P3 | null) => {
    if (!d) return;
    for (const e of list) if (Math.abs(Math.abs(dot(e, d)) - 1) < 1e-6) return;
    list.push(d);
  };
  const triNormal: Array<P3 | null> = [];
  const byEdge = new Map<string, number[]>();
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const ia = indices[t] ?? 0;
    const ib = indices[t + 1] ?? 0;
    const ic = indices[t + 2] ?? 0;
    const a = points[ia];
    const b = points[ib];
    const c = points[ic];
    if (!a || !b || !c) continue;
    const n = triangleNormal(a, b, c);
    const ti = triNormal.length;
    triNormal.push(n);
    near(normals, n);
    for (const [p, q] of [[ia, ib], [ib, ic], [ic, ia]] as const) {
      const key = p < q ? `${p},${q}` : `${q},${p}`;
      const list = byEdge.get(key) ?? [];
      list.push(ti);
      byEdge.set(key, list);
    }
  }
  for (const [key, tris] of byEdge) {
    const [na, nb] = [triNormal[tris[0] ?? -1], triNormal[tris[1] ?? -1]];
    if (na && nb && dot(na, nb) > 1 - 1e-6) continue;
    const [p, q] = key.split(",").map(Number) as [number, number];
    const a = points[p];
    const b = points[q];
    if (a && b) near(edges, unit(sub(b, a)));
  }
  return { points, normals, edges, topology: indices };
}

/**
 * Support points of a convex solid between two parallel planes. The clipped
 * hull consists of original vertices inside the band and intersections of
 * its edges with each plane. Walk the topology once, including triangle
 * diagonals (their cuts are redundant but harmless). Without topology keep
 * the full piece so a containment test errs on the side of reporting it.
 * Contact tolerance ignores a flush piece but never shrinks a crossing.
 */
export function pointsInBand(piece: Convex, depth: (p: P3) => number, half: number, contactMm: number): readonly P3[] {
  const { points, topology } = piece;
  let lo = Infinity, hi = -Infinity;
  const depths = points.map((p) => {
    const d = depth(p);
    lo = Math.min(lo, d);
    hi = Math.max(hi, d);
    return d;
  });
  if (hi <= -half + contactMm || lo >= half - contactMm) return [];
  if (!topology || (lo >= -half && hi <= half)) return points;
  const out = points.filter((_, i) => Math.abs(depths[i]!) <= half);
  const cut = (i: number, j: number) => {
    const a = depths[i]!, b = depths[j]!;
    const at = (d: number) => add(points[i]!, scale(sub(points[j]!, points[i]!), (d - a) / (b - a)));
    if (Math.min(a, b) < -half && Math.max(a, b) > -half) out.push(at(-half));
    if (Math.min(a, b) < half && Math.max(a, b) > half) out.push(at(half));
  };
  if (topology === "loft") {
    const n = points.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      cut(i, j);
      cut(i + n, j + n);
      cut(i, i + n);
    }
  } else {
    for (let i = 0; i + 2 < topology.length; i += 3) {
      const a = topology[i]!, b = topology[i + 1]!, c = topology[i + 2]!;
      if (!points[a] || !points[b] || !points[c]) return points;
      cut(a, b);
      cut(b, c);
      cut(c, a);
    }
  }
  return out;
}

/** Support points above a floor and up to and including the clear height.
 * The floor itself is support. A horizontal face touching the upper plane
 * still occupies that height, unlike the open bands used for penetration. */
export function pointsInHeightBand(piece: Convex, floorMm: number, heightMm: number): readonly P3[] {
  const top = floorMm + heightMm;
  if (!(heightMm > 0) || !Number.isFinite(top)) return [];
  if (piece.points.every(p => p.z >= top)) return piece.points.filter(p => p.z === top);
  const half = heightMm / 2;
  return pointsInBand(piece, p => p.z - floorMm - half, half, 0);
}

/** An upright prism over a convex plan outline (counter-clockwise or not), from z0 to z1. */
export function prismConvex(outline: ReadonlyArray<{ readonly x: number; readonly y: number }>, z0: number, z1: number): Convex {
  return loftConvex(
    outline.map((q) => p3(q.x, q.y, z0)),
    outline.map((q) => p3(q.x, q.y, z1)),
  );
}

export function boxConvex(b: Aabb): Convex {
  const { min, max } = b;
  // Opposite edges of an axis-aligned box repeat the same three directions.
  // Use the first occurrences in loft order, including its normalization.
  const x = max.x - min.x, y = max.y - min.y, z = max.z - min.z;
  // Leave degenerate dimensions and overflowing face products to the general loft.
  if (x > 0 && y > 0 && z > 0 && Number.isFinite(x * y + x * z + y * z)) {
    const ring = (h: number) => [
      p3(min.x, min.y, h), p3(max.x, min.y, h), p3(max.x, max.y, h), p3(min.x, max.y, h),
    ] as const;
    const points = [...ring(min.z), ...ring(max.z)] as const;
    const dx = sub(points[1], points[0]);
    const dy = sub(points[2], points[1]);
    const dz = sub(points[4], points[0]);
    const cap = unit(cross(dx, sub(points[2], points[0])));
    const front = unit(cross(dx, dz));
    const side = unit(cross(dy, dz));
    const ex = unit(dx), ez = unit(dz), ey = unit(dy);
    if (cap && front && side && ex && ez && ey) {
      return { points, topology: "loft", normals: [cap, front, side], edges: [ex, ez, ey] };
    }
  }
  return prismConvex(
    [
      { x: min.x, y: min.y },
      { x: max.x, y: min.y },
      { x: max.x, y: max.y },
      { x: min.x, y: max.y },
    ],
    min.z,
    max.z,
  );
}

export function aabbOfPoints(points: readonly P3[]): Aabb {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (const p of points) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.z < z0) z0 = p.z;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
    if (p.z > z1) z1 = p.z;
  }
  return { min: p3(x0, y0, z0), max: p3(x1, y1, z1) };
}

/**
 * Where the vertical line through plan point (x, y) passes through a convex
 * piece: the lowest and highest z inside it, or null when the line misses.
 * A convex piece is the intersection of the slabs between its two support
 * planes along each face direction, so its face normals are all it takes
 * (pieces built by `loftConvex`, `prismConvex`, `boxConvex` and `hullConvex`
 * keep every face direction). Used to read a deck's top, a beam's underside
 * or a guard's top at a point without building a mesh.
 */
export function verticalSpan(piece: Convex, x: number, y: number, eps = 1e-6): { readonly lo: number; readonly hi: number } | null {
  if (piece.points.length === 0) return null;
  let lo = -Infinity;
  let hi = Infinity;
  for (const n of piece.normals) {
    let min = Infinity;
    let max = -Infinity;
    for (const p of piece.points) {
      const d = n.x * p.x + n.y * p.y + n.z * p.z;
      if (d < min) min = d;
      if (d > max) max = d;
    }
    const c = n.x * x + n.y * y;
    if (Math.abs(n.z) < 1e-9) {
      if (c < min - eps || c > max + eps) return null;
      continue;
    }
    const a = (min - c) / n.z;
    const b = (max - c) / n.z;
    lo = Math.max(lo, Math.min(a, b));
    hi = Math.min(hi, Math.max(a, b));
    if (lo > hi + eps) return null;
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    // No face leans out of the vertical: the piece is flat in plan. Read its height from its points.
    lo = Infinity;
    hi = -Infinity;
    for (const p of piece.points) {
      if (p.z < lo) lo = p.z;
      if (p.z > hi) hi = p.z;
    }
  }
  return { lo, hi: Math.max(lo, hi) };
}

export function unionAabb(a: Aabb, b: Aabb): Aabb {
  return { min: p3(Math.min(a.min.x, b.min.x), Math.min(a.min.y, b.min.y), Math.min(a.min.z, b.min.z)), max: p3(Math.max(a.max.x, b.max.x), Math.max(a.max.y, b.max.y), Math.max(a.max.z, b.max.z)) };
}

export function growAabb(a: Aabb, by: number): Aabb {
  return { min: p3(a.min.x - by, a.min.y - by, a.min.z - by), max: p3(a.max.x + by, a.max.y + by, a.max.z + by) };
}

export function aabbOverlap(a: Aabb, b: Aabb): boolean {
  return a.min.x <= b.max.x && a.max.x >= b.min.x && a.min.y <= b.max.y && a.max.y >= b.min.y && a.min.z <= b.max.z && a.max.z >= b.min.z;
}

/** Centre of the box two boxes share (or the midpoint between them when they don't). */
export function sharedCentre(a: Aabb, b: Aabb): P3 {
  const mid = (lo0: number, hi0: number, lo1: number, hi1: number) => (Math.max(lo0, lo1) + Math.min(hi0, hi1)) / 2;
  return p3(mid(a.min.x, a.max.x, b.min.x, b.max.x), mid(a.min.y, a.max.y, b.min.y, b.max.y), mid(a.min.z, a.max.z, b.min.z, b.max.z));
}

type DepthMode = "intersection" | "separation";

/**
 * Separating-axis test. Positive: the least projected intersection width,
 * or the shortest separating translation in separation mode. Zero or negative: they
 * don't overlap; the magnitude is a lower bound on the gap.
 */
export function penetration(a: Convex, b: Convex, mode: DepthMode = "intersection"): number {
  // Same arithmetic as projecting with `dot` and normalising with `unit(cross(…))`, without allocating per axis.
  const ap = a.points;
  const bp = b.points;
  let least = Infinity;
  for (let i = 0; i < a.normals.length; i++) {
    const n = a.normals[i]!;
    const overlap = axisOverlap(ap, bp, n.x, n.y, n.z, mode);
    if (overlap < least) least = overlap;
    if (!(overlap > 0)) return least;
  }
  for (let i = 0; i < b.normals.length; i++) {
    const n = b.normals[i]!;
    const overlap = axisOverlap(ap, bp, n.x, n.y, n.z, mode);
    if (overlap < least) least = overlap;
    if (!(overlap > 0)) return least;
  }
  for (let i = 0; i < a.edges.length; i++) {
    const ea = a.edges[i]!;
    for (let j = 0; j < b.edges.length; j++) {
      const eb = b.edges[j]!;
      let cx = ea.y * eb.z - ea.z * eb.y;
      let cy = ea.z * eb.x - ea.x * eb.z;
      let cz = ea.x * eb.y - ea.y * eb.x;
      if (cx === 0 && cy === 0 && cz === 0) continue;
      let l = Math.hypot(cx, cy, cz);
      // Near parallel or antiparallel, direct products nearly cancel.
      // (a + b) × (b - a) = 2(a × b) uses a small vector instead, so
      // normalizing keeps the axis perpendicular even along long edges.
      if (l > 0 && l < 1e-4) {
        const sx = ea.x + eb.x, sy = ea.y + eb.y, sz = ea.z + eb.z;
        const dx = eb.x - ea.x, dy = eb.y - ea.y, dz = eb.z - ea.z;
        cx = sy * dz - sz * dy;
        cy = sz * dx - sx * dz;
        cz = sx * dy - sy * dx;
        l = Math.hypot(cx, cy, cz);
      }
      if (!(l > 2 * Number.EPSILON)) continue;
      const k = 1 / l;
      const overlap = axisOverlap(ap, bp, cx * k, cy * k, cz * k, mode);
      if (overlap < least) least = overlap;
      if (!(overlap > 0)) return least;
    }
  }
  return least;
}

/** Projected overlap on this axis (negative for a gap). */
function axisOverlap(ap: readonly P3[], bp: readonly P3[], x: number, y: number, z: number, mode: DepthMode): number {
  let a0 = Infinity;
  let a1 = -Infinity;
  for (let i = 0; i < ap.length; i++) {
    const p = ap[i]!;
    const d = p.x * x + p.y * y + p.z * z;
    if (d < a0) a0 = d;
    if (d > a1) a1 = d;
  }
  let b0 = Infinity;
  let b1 = -Infinity;
  for (let i = 0; i < bp.length; i++) {
    const p = bp[i]!;
    const d = p.x * x + p.y * y + p.z * z;
    if (d < b0) b0 = d;
    if (d > b1) b1 = d;
  }
  // A projection wholly inside the other must travel to an outer face.
  // The length of the intersection alone would only measure its own width.
  return mode === "separation" ? Math.min(a1 - b0, b1 - a0) : Math.min(a1, b1) - Math.max(a0, b0);
}

// ---------------------------------------------------------------------------
// GJK distance (Ericson, Real-Time Collision Detection §9.5, closest point on
// the simplex by its Voronoi regions).

function missingVertex(): never {
  throw new Error("A convex piece has a missing vertex.");
}

function support(c: Convex, d: P3): P3 {
  let best = c.points[0] ?? missingVertex();
  let bestDot = dot(best, d);
  for (let i = 1; i < c.points.length; i++) {
    const p = c.points[i] ?? missingVertex();
    const v = dot(p, d);
    if (v > bestDot) {
      bestDot = v;
      best = p;
    }
  }
  return best;
}

interface Closest {
  readonly point: P3;
  readonly keep: readonly [P3] | readonly [P3, P3] | readonly [P3, P3, P3];
}

function closestOnSegment(a: P3, b: P3): Closest {
  const ab = sub(b, a);
  const t = -dot(a, ab) / Math.max(dot(ab, ab), 1e-18);
  if (t <= 0) return { point: a, keep: [a] };
  if (t >= 1) return { point: b, keep: [b] };
  return { point: add(a, scale(ab, t)), keep: [a, b] };
}

function closestOnTriangle(a: P3, b: P3, c: P3): Closest {
  const ab = sub(b, a);
  const ac = sub(c, a);
  const ap = scale(a, -1);
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return { point: a, keep: [a] };
  const bp = scale(b, -1);
  const d3 = dot(ab, bp);
  const d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return { point: b, keep: [b] };
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return { point: add(a, scale(ab, v)), keep: [a, b] };
  }
  const cp = scale(c, -1);
  const d5 = dot(ab, cp);
  const d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return { point: c, keep: [c] };
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return { point: add(a, scale(ac, w)), keep: [a, c] };
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return { point: add(b, scale(sub(c, b), w)), keep: [b, c] };
  }
  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return { point: add(a, add(scale(ab, v), scale(ac, w))), keep: [a, b, c] };
}

function closestOnTetra(a: P3, b: P3, c: P3, d: P3): Closest | null {
  // Origin outside the face (opposite the fourth point)?
  const outside = (p: P3, q: P3, r: P3, s: P3): boolean => {
    const n = cross(sub(q, p), sub(r, p));
    const sp = dot(scale(p, -1), n);
    const ss = dot(sub(s, p), n);
    return sp * ss < 0;
  };
  let best: Closest | null = null;
  let bestD = Infinity;
  const check = (p: P3, q: P3, r: P3, s: P3): void => {
    if (!outside(p, q, r, s)) return;
    const cl = closestOnTriangle(p, q, r);
    const dd = dot(cl.point, cl.point);
    if (dd < bestD) {
      bestD = dd;
      best = cl;
    }
  };
  check(a, b, c, d);
  check(a, c, d, b);
  check(a, d, b, c);
  check(b, d, c, a);
  return best; // null: the origin is inside
}

/** Exact distance between two convex pieces; 0 when they touch or overlap. */
export function distance(a: Convex, b: Convex): number {
  const minkowski = (d: P3): P3 => sub(support(a, d), support(b, scale(d, -1)));
  let v = minkowski(p3(1, 0, 0));
  let simplex: Closest["keep"] = [v];
  for (let iter = 0; iter < 64; iter++) {
    const vv = dot(v, v);
    if (vv < 1e-12) return 0;
    const w = minkowski(scale(v, -1));
    if (vv - dot(v, w) <= 1e-9 * vv + 1e-9) return Math.sqrt(vv);
    // The retained vertices come first. Pass the new support point last
    // without copying the simplex to append it and again to reduce it.
    let cl: Closest | null;
    if (simplex.length === 1) cl = closestOnSegment(simplex[0], w);
    else if (simplex.length === 2) cl = closestOnTriangle(simplex[0], simplex[1], w);
    else cl = closestOnTetra(simplex[0], simplex[1], simplex[2], w);
    if (!cl) return 0;
    const next = cl.point;
    if (dot(next, next) >= vv - 1e-12) return Math.sqrt(Math.min(vv, dot(next, next)));
    v = next;
    simplex = cl.keep;
  }
  return Math.sqrt(dot(v, v));
}

export type PairMeasure = { readonly kind: "overlap"; readonly depthMm: number } | { readonly kind: "gap"; readonly gapMm: number };

/**
 * The closest two bodies (each a union of convex pieces) come: the deepest
 * overlap of any two pieces, else the smallest gap. Gaps wider than
 * `farMm` are not measured exactly (only "farther than that").
 */
export function measurePair(a: readonly Convex[], b: readonly Convex[], farMm: number, mode: DepthMode = "intersection"): PairMeasure {
  let deepest = 0;
  let nearest = Infinity;
  for (const pa of a) {
    for (const pb of b) {
      const s = penetration(pa, pb, mode);
      if (s > 0) {
        if (s > deepest) deepest = s;
        continue;
      }
      if (deepest > 0 || -s >= farMm || -s >= nearest) continue;
      const d = distance(pa, pb);
      if (d < nearest) nearest = d;
    }
  }
  if (deepest > 0) return { kind: "overlap", depthMm: deepest };
  return { kind: "gap", gapMm: nearest };
}
