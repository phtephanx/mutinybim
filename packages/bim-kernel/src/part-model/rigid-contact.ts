import type { Vec3Tuple } from "@permitzip/bim-geometry";

export type RigidContactMotion =
  | { readonly kind: "slide"; readonly delta: Vec3Tuple }
  | { readonly kind: "hinge"; readonly origin: Vec3Tuple; readonly axis: Vec3Tuple; readonly angleDeg: number };
export interface RigidContactObstacle {
  readonly id: string;
  readonly vertices?: readonly Vec3Tuple[];
  /** Synchronized with the query's normalized driver, e.g. another moving copy. */
  readonly motion?: RigidContactMotion;
  readonly bounds?: { readonly min: Vec3Tuple; readonly max: Vec3Tuple };
}
export type RigidContactResult =
  | { readonly kind: "clear" }
  | { readonly kind: "contact-bracket"; readonly clearT: number; readonly contactT: number; readonly obstacleId: string }
  | { readonly kind: "not-checked"; readonly reason: string };

const dot = (a: Vec3Tuple, b: Vec3Tuple) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (v: Vec3Tuple) => Math.hypot(...v);
function unit(v: Vec3Tuple): Vec3Tuple | null {
  const n = norm(v);
  return n > 1e-100 && Number.isFinite(n) ? [v[0] / n, v[1] / n, v[2] / n] : null;
}
const finite = (v: Vec3Tuple) => v.length === 3 && v.every(Number.isFinite);

function pose(vertices: readonly Vec3Tuple[], motion: RigidContactMotion, t: number): Vec3Tuple[] {
  if (motion.kind === "slide") return vertices.map(p => [p[0] + t * motion.delta[0], p[1] + t * motion.delta[1], p[2] + t * motion.delta[2]]);
  const axis = unit(motion.axis)!;
  const angle = motion.angleDeg * Math.PI / 180 * t, c = Math.cos(angle), s = Math.sin(angle);
  return vertices.map(p => {
    const q = sub(p, motion.origin), x = cross(axis, q), d = dot(axis, q);
    return [motion.origin[0] + q[0] * c + x[0] * s + axis[0] * d * (1 - c), motion.origin[1] + q[1] * c + x[1] * s + axis[1] * d * (1 - c), motion.origin[2] + q[2] * c + x[2] * s + axis[2] * d * (1 - c)];
  });
}

function edgeAxes(v: readonly Vec3Tuple[]): Vec3Tuple[] {
  return [sub(v[1]!, v[0]!), sub(v[3]!, v[0]!), sub(v[4]!, v[0]!)];
}

function faceAxes(edges: Vec3Tuple[]): Vec3Tuple[] {
  return edges.map((_, i) => unit(cross(edges[(i + 1) % 3]!, edges[(i + 2) % 3]!))!);
}

// The two rings must describe the same full-dimensional rectangular prism.
// The guard on the SAT margins also covers this reconstruction tolerance.
function boxGeometry(v: readonly Vec3Tuple[], guard: number): boolean {
  if (v.length !== 8 || !v.every(finite)) return false;
  const edges = edgeAxes(v);
  const axes = edges.map(unit);
  if (axes.some(a => !a) || edges.some(e => norm(e) < 32 * guard)) return false;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(dot(axes[i]!, axes[(i + 1) % 3]!)) > 1e-8) return false;
  }
  return [0, 1, 3, 2, 4, 5, 7, 6].every((mask, i) => {
    const p: [number, number, number] = [...v[0]!];
    for (let e = 0; e < 3; e++) if (mask & (1 << e)) {
      for (const k of [0, 1, 2] as const) p[k] += edges[e]![k];
    }
    return norm(sub(p, v[i]!)) < guard / 8;
  });
}

// Face normals and the nine edge cross products are the complete SAT for
// parallelepipeds. A positive projected gap on ANY axis proves separation.
function separation(a: readonly Vec3Tuple[], b: readonly Vec3Tuple[]): number {
  const ea = edgeAxes(a), eb = edgeAxes(b);
  const axes = [...faceAxes(ea), ...faceAxes(eb)];
  for (const x of ea) for (const y of eb) {
    const n = unit(cross(x, y));
    if (n) axes.push(n);
  }
  let gap = -Infinity;
  for (const axis of axes) {
    const ap = a.map(p => dot(p, axis)), bp = b.map(p => dot(p, axis));
    gap = Math.max(gap, Math.min(...ap) - Math.max(...bp), Math.min(...bp) - Math.max(...ap));
  }
  return gap;
}

// A contact witness is a common interior point. Clip edges of a slightly
// inset box to the other's face slabs, then independently check the resulting
// point against all six faces of BOTH boxes. No near-parallel SAT decision
// or overlap of bounding boxes alone can witness a collision.
function interiorWitness(a: readonly Vec3Tuple[], b: readonly Vec3Tuple[], guard: number): boolean {
  const planes = (v: readonly Vec3Tuple[]) => faceAxes(edgeAxes(v)).map(n => {
    const values = v.map(p => dot(n, p));
    return { n, lo: Math.min(...values) + guard, hi: Math.max(...values) - guard };
  });
  const pa = planes(a), pb = planes(b);
  const common = (p: Vec3Tuple) => [...pa, ...pb].every(({ n, lo, hi }) => dot(n, p) > lo && dot(n, p) < hi);
  function clip(v: readonly Vec3Tuple[], other: typeof pa): boolean {
    const center = v[0]!.map((x, k) => (x + v[6]![k]!) / 2) as unknown as Vec3Tuple;
    if (common(center)) return true;
    const shrink = 4 * guard / Math.min(...edgeAxes(v).map(norm));
    const inside = v.map(q => q.map((x, k) => x + (center[k]! - x) * shrink) as unknown as Vec3Tuple);
    for (const p of inside) if (common(p)) return true;
    for (const [i, j] of [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]] as const) {
      const p = inside[i]!, d = sub(inside[j]!, p);
      let low = 0, high = 1;
      for (const { n, lo, hi } of other) {
        const dp = dot(d, n), start = dot(p, n);
        if (dp === 0) {
          if (start <= lo || start >= hi) high = -1;
        } else {
          const t0 = (lo - start) / dp, t1 = (hi - start) / dp;
          low = Math.max(low, Math.min(t0, t1));
          high = Math.min(high, Math.max(t0, t1));
        }
      }
      const t = (low + high) / 2;
      if (low < high && common([p[0] + t * d[0], p[1] + t * d[1], p[2] + t * d[2]])) return true;
    }
    return false;
  }
  return clip(a, pb) || clip(b, pa);
}

function validMotion(motion: RigidContactMotion): boolean {
  return motion.kind === "slide" ? finite(motion.delta) :
    finite(motion.axis) && !!unit(motion.axis) && finite(motion.origin) && Math.abs(motion.angleDeg) <= 3600;
}

function motionScale(motion: RigidContactMotion): number {
  return motion.kind === "slide" ? norm(motion.delta) : norm(motion.origin);
}

function maxSpeed(vertices: readonly Vec3Tuple[], motion: RigidContactMotion): number {
  return motion.kind === "slide" ? norm(motion.delta) :
    Math.max(...vertices.map(p => norm(cross(sub(p, motion.origin), unit(motion.axis)!)))) * Math.abs(motion.angleDeg) * Math.PI / 180;
}

/** Fixed-axis motion of an ordered rectangular prism. t runs from 0 to 1.
 * Walk disjoint intervals in time order. Discard one only if a midpoint
 * separating gap exceeds the maximum distance any point travels from there.
 * At a possible crossing, require a tested witness within a small bracket
 * and exclude every other obstacle across that entire bracket. */
export function firstRigidContact(vertices: readonly Vec3Tuple[], motion: RigidContactMotion, obstacles: readonly RigidContactObstacle[]): RigidContactResult {
  const unknown = (reason: string) => ({ kind: "not-checked", reason } as const);
  if (!validMotion(motion) || !vertices.every(finite)) return unknown("The motion is outside the proof range.");
  let scale = Math.max(1, ...vertices.map(norm), motionScale(motion));
  for (const o of obstacles) {
    if (o.vertices?.length !== 8 || !o.vertices.every(finite)) return unknown("Unresolved obstacle: " + o.id);
    if (o.motion && !validMotion(o.motion)) return unknown("Invalid obstacle motion: " + o.id);
    scale = Math.max(scale, ...o.vertices.map(norm), o.motion ? motionScale(o.motion) : 0);
  }
  if (!(scale <= 1e8)) return unknown("Coordinates exceed the proof range.");
  // Account for the input, pose, normalized directions and projections. Work
  // inside a bounded numerical range and refuse poorly conditioned boxes.
  const guard = 1e-9 * scale;
  // The live preview stores mesh vertices in Float32. Leave room for both
  // solids' rounding, in addition to the double-precision predicate guard.
  const clearanceGuard = guard + scale * 2 ** -22;
  if (!boxGeometry(vertices, guard) || obstacles.some(o => !boxGeometry(o.vertices!, guard))) return unknown("A solid is not a supported rectangular prism.");
  const speed = maxSpeed(vertices, motion);
  // Compare both poses at the same time. A fixed separating plane can lose
  // at most the sum of their point speeds over the interval.
  const solids = obstacles.map(o => {
    const v = o.vertices!;
    return {
      id: o.id, vertices: v,
      at: (t: number) => o.motion ? pose(v, o.motion, t) : v,
      speed: speed + (o.motion ? maxSpeed(v, o.motion) : 0),
    };
  });
  if (solids.some(o => !(separation(vertices, o.vertices) > clearanceGuard))) return unknown("The start pose has no verified clearance.");
  const stack: [number, number][] = [[0, 1]];
  let budget = 16384;
  while (stack.length && --budget > 0) {
    const [lo, hi] = stack.pop()!;
    const mid = (lo + hi) / 2;
    const points = pose(vertices, motion, mid);
    const possible = solids.filter(o => !(separation(points, o.at(mid)) > clearanceGuard + o.speed * (hi - lo) / 2));
    if (!possible.length) continue;
    // hi and mid are candidate witnesses, never evidence of interval clearance.
    if (hi - lo <= 1 / 16384 && possible.length === 1) {
      const hit = possible[0]!;
      for (const t of [mid, hi]) {
        if (interiorWitness(pose(vertices, motion, t), hit.at(t), guard)) {
          return { kind: "contact-bracket", clearT: lo, contactT: t, obstacleId: hit.id };
        }
      }
      // Near the boundary a loose speed bound can leave a clear but unprovable
      // sliver. Extend only inside the bracket tolerance, testing other solids
      // over that extension too. Previously cleared time ends exactly at lo.
      const end = Math.min(1, lo + 1 / 16384);
      if (end > hi && solids.every(o => o === hit || separation(points, o.at(mid)) > clearanceGuard + o.speed * (end - mid))) {
        if (interiorWitness(pose(vertices, motion, end), hit.at(end), guard)) {
          return { kind: "contact-bracket", clearT: lo, contactT: end, obstacleId: hit.id };
        }
      }
    }
    if (hi - lo < 2 ** -40) return unknown("A possible contact could not be isolated.");
    stack.push([mid, hi], [lo, mid]);
  }
  return stack.length ? unknown("The interval proof budget was exhausted.") : { kind: "clear" };
}
