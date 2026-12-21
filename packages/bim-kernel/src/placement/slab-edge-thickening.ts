import { DEFAULT_UNIT_SYSTEM, fineLengthText, lengthText, type UnitSystem } from "../display-units";
import { distanceToOutline } from "../geometry";
import { pointInPolygon } from "../drawing/polygon-clip";
import type { Slab, SlabEdgeRun, SlabEdgeThickening, Vec2 } from "../types";

/**
 * Turned-down and thickened slab edges: the one place that says which stretch
 * of a slab's outline a thickening follows, what its body is, and whether it
 * is valid. Plans, sections, 3D views, the mesh export and the takeoff all read
 * `readSlabEdgeThickenings`, so they cannot disagree.
 *
 * A thickening hangs below the slab's underside, so its volume never overlaps
 * the slab's own (`thickness` plan area): the two add. Its outer face is the
 * slab's edge; it extends `widthMm` inward (mitred at every corner of the run,
 * convex or reflex), and a tapered one narrows to `bottomWidthMm` at its bottom.
 *
 * Edge reference. A slab's outline has no vertex ids, so a run is bound by its
 * two end points (walking the outline counter-clockwise, whatever its stored
 * winding), its first edge's place and the outline's vertex count. A reader
 * resolves it against the slab's current outline:
 *  1. Both end points are still vertices: the run is the edges between them, so
 *     a vertex added along it (a split edge) is taken in and one removed from
 *     inside it is dropped from it.
 *  2. Otherwise, when the outline has as many vertices as when it was bound (a
 *     vertex dragged, the slab moved or turned), the run is the same edges by
 *     place: `rebound: "ordinal"`.
 *  3. Otherwise the edge is gone: the thickening stays on the slab, dormant
 *     (`state: "unresolved"`), with no body and no quantity, so undo, or an edit
 *     that brings the edge back, restores it, and `set_slab_edge_thickening`
 *     with `null` removes it.
 * `set_element_placement` refreshes the end points of every run that still
 * resolves (`rebindEdgeThickenings`), so rule 2 is only a fallback for an outline
 * a peer wrote without it.
 */

/** Widest or deepest a thickening is drawn or measured, mm. */
export const EDGE_THICKENING_MAX_MM = 5000;
/** Most thickenings one slab keeps. */
export const EDGE_THICKENINGS_MAX = 64;
/** How near a stored end point must be to an outline vertex to be that vertex, mm. */
const VERTEX_TOL_MM = 0.5;
/** The shortest a band's inner edge may get, mm: below it the offset has closed up. */
const MIN_INNER_MM = 1;
/** Smallest `1 + cos` between two edge normals at a mitre: past it the corner is too sharp to mitre. */
const MIN_MITRE_FACTOR = 1e-3;
const MM3_PER_M3 = 1e9;

/** One piece of a thickening's body: the band along one edge, in plan, at the underside and at its bottom. */
export interface EdgeThickeningSegment {
  /** The slab's edge: from the outline vertex to the next, counter-clockwise. */
  readonly outerA: Vec2;
  readonly outerB: Vec2;
  /** The inner edge at the slab's underside, `widthMm` in. */
  readonly innerTopA: Vec2;
  readonly innerTopB: Vec2;
  /** The inner edge at the bottom, `bottomWidthMm` in. */
  readonly innerBotA: Vec2;
  readonly innerBotB: Vec2;
}

export interface ResolvedEdgeThickening {
  readonly thickening: SlabEdgeThickening;
  /** Outline edges, counter-clockwise outline, in the order along the run. */
  readonly edges: readonly number[];
  /** Set when the run was found by its place rather than its end points. */
  readonly rebound?: "ordinal";
  readonly segments: readonly EdgeThickeningSegment[];
  /** The band's plan at the slab's underside: the run, then its inner edge back. Simple, counter-clockwise. */
  readonly topPlan: readonly Vec2[];
  /** The band's plan at its bottom. */
  readonly bottomPlan: readonly Vec2[];
  /** Length of the run along the slab's edge, mm. */
  readonly lengthMm: number;
  /** Concrete below the slab's underside, m³ (exact for both profiles). */
  readonly volumeM3: number;
}

export type EdgeThickeningState = "unresolved" | "invalid";

/** A thickening that is stored but draws and measures nothing, and why. */
export interface DormantEdgeThickening {
  readonly thickening: SlabEdgeThickening;
  /** `unresolved`: its edge is gone from the outline. `invalid`: it no longer fits the slab (too wide now, clashes with another). */
  readonly state: EdgeThickeningState;
  readonly reason: string;
}

export interface SlabEdgeThickeningRead {
  readonly resolved: readonly ResolvedEdgeThickening[];
  readonly dormant: readonly DormantEdgeThickening[];
  /** All resolved thickenings' concrete, m³. */
  readonly volumeM3: number;
}

const EMPTY: SlabEdgeThickeningRead = Object.freeze({ resolved: [], dormant: [], volumeM3: 0 });

const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;

function signedArea(ring: readonly Vec2[]): number {
  let twice = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    twice += a.x * b.y - b.x * a.y;
  }
  return twice / 2;
}

/** The outline walked counter-clockwise (interior on the left of every edge); the stored order when it already is. */
export function outlineCcw(outline: readonly Vec2[]): Vec2[] {
  return signedArea(outline) < 0 ? [...outline].reverse() : [...outline];
}

/** Which counter-clockwise edge a stored edge is (a clockwise outline is walked backwards), or the stored index itself. */
export function ccwEdgeOfStored(outline: readonly Vec2[], stored: number): number {
  const n = outline.length;
  return signedArea(outline) < 0 ? (((n - 2 - stored) % n) + n) % n : stored;
}

const near = (a: Vec2, b: Vec2): boolean => Math.hypot(a.x - b.x, a.y - b.y) <= VERTEX_TOL_MM;

function vertexAt(ring: readonly Vec2[], p: Vec2): number {
  for (let i = 0; i < ring.length; i++) if (near(ring[i]!, p)) return i;
  return -1;
}

/** The run of `count` edges starting at counter-clockwise edge `first`, as a binding. */
export function bindEdgeRun(ring: readonly Vec2[], first: number, count: number): SlabEdgeRun {
  const n = ring.length;
  return {
    from: { ...ring[first % n]! },
    to: { ...ring[(first + count) % n]! },
    ordinal: first % n,
    edgeCount: count,
    vertexCount: n,
  };
}

interface Resolution {
  readonly edges: readonly number[];
  readonly rebound?: "ordinal";
}

function resolveRun(ring: readonly Vec2[], run: SlabEdgeRun): Resolution | null {
  const n = ring.length;
  const i = vertexAt(ring, run.from);
  const j = vertexAt(ring, run.to);
  if (i >= 0 && j >= 0 && i !== j) {
    const count = (j - i + n) % n;
    return { edges: Array.from({ length: count }, (_, k) => (i + k) % n) };
  }
  if (n === run.vertexCount && run.edgeCount >= 1 && run.edgeCount < n && run.ordinal >= 0 && run.ordinal < n) {
    return { edges: Array.from({ length: run.edgeCount }, (_, k) => (run.ordinal + k) % n), rebound: "ordinal" };
  }
  return null;
}

/** A thickening's own dimension problem, in words, or null. Checked before any geometry. */
export function edgeThickeningDimensionProblem(t: Pick<SlabEdgeThickening, "widthMm" | "depthMm" | "profile" | "bottomWidthMm">, units: UnitSystem = DEFAULT_UNIT_SYSTEM): string | null {
  const dim = (v: unknown, name: string): string | null => {
    if (typeof v !== "number" || !Number.isFinite(v)) return `${name} must be a number`;
    if (v <= 0) return `${name} must be more than 0`;
    if (v > EDGE_THICKENING_MAX_MM) return `${name} can be at most ${lengthText(EDGE_THICKENING_MAX_MM, units, { round: "down" })}`;
    return null;
  };
  if (t.profile !== "rectangular" && t.profile !== "tapered") return `Its profile "${String(t.profile)}" isn't one this version draws (rectangular or tapered)`;
  const w = dim(t.widthMm, "The width");
  if (w) return w;
  const d = dim(t.depthMm, "The depth below the slab");
  if (d) return d;
  if (t.profile === "tapered") {
    if (t.bottomWidthMm === undefined) return "A tapered edge needs a bottom width";
    const b = dim(t.bottomWidthMm, "The bottom width");
    if (b) return b;
    if (t.bottomWidthMm >= t.widthMm) return "A tapered edge's bottom width must be less than its width";
  } else if (t.bottomWidthMm !== undefined) {
    return "Only a tapered edge has a bottom width";
  }
  return null;
}

interface Edge {
  readonly a: Vec2;
  readonly b: Vec2;
  readonly len: number;
  /** Unit normal into the slab (left of the counter-clockwise edge). */
  readonly n: Vec2;
}

function edgeOf(ring: readonly Vec2[], e: number): Edge | null {
  const a = ring[e % ring.length]!;
  const b = ring[(e + 1) % ring.length]!;
  const d = sub(b, a);
  const len = Math.hypot(d.x, d.y);
  if (len < 1e-6) return null;
  return { a, b, len, n: { x: -d.y / len, y: d.x / len } };
}

/** The point `dist` inside a corner of two edges whose inward normals are `n0` and `n1`: where their offset lines meet. Null when the corner is too sharp. */
function mitre(p: Vec2, n0: Vec2, n1: Vec2, dist: number): Vec2 | null {
  const k = 1 + dot(n0, n1);
  if (k < MIN_MITRE_FACTOR) return null;
  return { x: p.x + ((n0.x + n1.x) * dist) / k, y: p.y + ((n0.y + n1.y) * dist) / k };
}

/** The properly crossing test of two segments: they cross at a point inside both, not at an end or along each other. */
function crosses(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const eps = 1e-9;
  const d1 = cross(sub(b, a), sub(c, a));
  const d2 = cross(sub(b, a), sub(d, a));
  const d3 = cross(sub(d, c), sub(a, c));
  const d4 = cross(sub(d, c), sub(b, c));
  const s = (v: number, scale: number) => (Math.abs(v) <= eps * scale ? 0 : Math.sign(v));
  const la = Math.hypot(b.x - a.x, b.y - a.y);
  const lc = Math.hypot(d.x - c.x, d.y - c.y);
  const s1 = s(d1, la * (lc + 1));
  const s2 = s(d2, la * (lc + 1));
  const s3 = s(d3, lc * (la + 1));
  const s4 = s(d4, lc * (la + 1));
  return s1 * s2 < 0 && s3 * s4 < 0;
}

function selfIntersects(poly: readonly Vec2[]): boolean {
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      if (crosses(poly[i]!, poly[(i + 1) % n]!, poly[j]!, poly[(j + 1) % n]!)) return true;
    }
  }
  return false;
}

const strictlyInside = (p: Vec2, poly: readonly Vec2[]): boolean => pointInPolygon(p, poly, 0) && distanceToOutline(p, poly) > VERTEX_TOL_MM;

/** Two convex quads share area: no axis along one's sides separates them by more than the vertex tolerance (touching along an edge or at a point is not sharing). */
function quadsOverlap(a: readonly Vec2[], b: readonly Vec2[]): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!;
      const q = poly[(i + 1) % poly.length]!;
      const len = Math.hypot(q.x - p.x, q.y - p.y);
      if (len < 1e-9) continue;
      const axis = { x: -(q.y - p.y) / len, y: (q.x - p.x) / len };
      const range = (r: readonly Vec2[]): [number, number] => {
        const d = r.map((v) => dot(v, axis));
        return [Math.min(...d), Math.max(...d)];
      };
      const [a0, a1] = range(a);
      const [b0, b1] = range(b);
      if (Math.min(a1, b1) - Math.max(a0, b0) <= VERTEX_TOL_MM) return false;
    }
  }
  return true;
}

/** The band's convex pieces at the underside, one per slab edge it follows. */
const quadsOf = (segments: readonly EdgeThickeningSegment[]): Vec2[][] => segments.map((s) => [s.outerA, s.outerB, s.innerTopB, s.innerTopA]);

type Cap = "square" | "mitre";

interface Built {
  readonly segments: EdgeThickeningSegment[];
  readonly topPlan: Vec2[];
  readonly bottomPlan: Vec2[];
  readonly volumeM3: number;
  readonly lengthMm: number;
}

/** The inner points of a run `dist` in, one per run vertex, or why they can't be made. */
function innerPoints(ring: readonly Vec2[], edges: readonly number[], startCap: Cap, endCap: Cap, dist: number): readonly Vec2[] | string {
  const n = ring.length;
  const list: Edge[] = [];
  for (const e of edges) {
    const edge = edgeOf(ring, e);
    if (!edge) return `edge ${e + 1} has no length`;
    list.push(edge);
  }
  const before = startCap === "mitre" ? edgeOf(ring, (edges[0]! - 1 + n) % n) : null;
  const after = endCap === "mitre" ? edgeOf(ring, (edges[edges.length - 1]! + 1) % n) : null;
  const out: Vec2[] = [];
  for (let m = 0; m <= list.length; m++) {
    const prev = m === 0 ? before : list[m - 1]!;
    const next = m === list.length ? after : list[m]!;
    const at = m === 0 ? list[0]!.a : list[m - 1]!.b;
    let p: Vec2 | null;
    if (prev && next) p = mitre(at, prev.n, next.n, dist);
    else {
      const only = (next ?? prev)!;
      p = { x: at.x + only.n.x * dist, y: at.y + only.n.y * dist };
    }
    if (!p) return "a corner is too sharp to mitre";
    out.push(p);
  }
  return out;
}

function stripPlan(outer: readonly Vec2[], inner: readonly Vec2[]): Vec2[] {
  return [...outer, ...[...inner].reverse()];
}

function build(
  ring: readonly Vec2[],
  holes: readonly (readonly Vec2[])[],
  t: SlabEdgeThickening,
  edges: readonly number[],
  startCap: Cap,
  endCap: Cap,
  units: UnitSystem,
): Built | string {
  const n = ring.length;
  const outer: Vec2[] = [];
  for (let m = 0; m <= edges.length; m++) outer.push(ring[(edges[0]! + m) % n]!);
  const bottomWidth = t.profile === "tapered" ? t.bottomWidthMm! : t.widthMm;
  const top = innerPoints(ring, edges, startCap, endCap, t.widthMm);
  if (typeof top === "string") return top;
  const bottom = innerPoints(ring, edges, startCap, endCap, bottomWidth);
  if (typeof bottom === "string") return bottom;
  const mid = innerPoints(ring, edges, startCap, endCap, (t.widthMm + bottomWidth) / 2);
  if (typeof mid === "string") return mid;

  // The offset must keep running the way the edge does: a band wider than the edge allows turns back on itself.
  for (let i = 0; i < edges.length; i++) {
    const e = edgeOf(ring, edges[i]!)!;
    for (const [inner, w] of [[top, t.widthMm], [bottom, bottomWidth]] as const) {
      const along = dot(sub(inner[i + 1]!, inner[i]!), { x: (e.b.x - e.a.x) / e.len, y: (e.b.y - e.a.y) / e.len });
      if (along < MIN_INNER_MM) {
        const at1 = innerPoints(ring, edges, startCap, endCap, 1);
        const shrink = typeof at1 === "string" ? null : e.len - dot(sub(at1[i + 1]!, at1[i]!), { x: (e.b.x - e.a.x) / e.len, y: (e.b.y - e.a.y) / e.len });
        const most = shrink && shrink > 0 ? Math.floor(((e.len - MIN_INNER_MM) / shrink) * 10) / 10 : null;
        return `${fineLengthText(w, units)} is too wide for edge ${edges[i]! + 1}: its inner side closes up${most !== null && most > 0 ? ` (at most ${lengthText(most, units, { round: "down" })} there)` : ""}`;
      }
    }
  }

  const topPlan = stripPlan(outer, top);
  const bottomPlan = stripPlan(outer, bottom);
  if (selfIntersects(topPlan) || selfIntersects(bottomPlan)) return "its inner side crosses itself; make it narrower";

  // It stays inside the slab: no part of its inner side or ends may cross the outline or a hole.
  const innerSides: Array<readonly [Vec2, Vec2]> = [];
  for (let i = 0; i < edges.length; i++) innerSides.push([top[i]!, top[i + 1]!]);
  innerSides.push([outer[0]!, top[0]!], [outer[outer.length - 1]!, top[top.length - 1]!]);
  const boundaries: ReadonlyArray<readonly Vec2[]> = [ring, ...holes];
  for (const [a, b] of innerSides) {
    for (const edge of boundaries) {
      for (let k = 0; k < edge.length; k++) if (crosses(a, b, edge[k]!, edge[(k + 1) % edge.length]!)) return "it would reach past the slab's other edges or into a hole; make it narrower";
    }
  }
  for (const h of holes) {
    if (h.some((v) => strictlyInside(v, topPlan))) return "a hole in the slab lies under it; make it narrower";
  }
  for (const q of [...top, ...bottom]) {
    if (!pointInPolygon(q, ring, 0.01) || holes.some((h) => strictlyInside(q, h))) return "its inner side would fall outside the slab or inside a hole; make it narrower";
  }

  const segments: EdgeThickeningSegment[] = edges.map((_, i) => ({
    outerA: outer[i]!,
    outerB: outer[i + 1]!,
    innerTopA: top[i]!,
    innerTopB: top[i + 1]!,
    innerBotA: bottom[i]!,
    innerBotB: bottom[i + 1]!,
  }));
  // The band's plan changes by a square law between its underside and bottom: Simpson's rule on three plans is exact.
  const area = (poly: readonly Vec2[]) => Math.abs(signedArea(poly));
  const volumeMm3 = (t.depthMm / 6) * (area(topPlan) + 4 * area(stripPlan(outer, mid)) + area(bottomPlan));
  let lengthMm = 0;
  for (let i = 0; i < edges.length; i++) lengthMm += edgeOf(ring, edges[i]!)!.len;
  return { segments, topPlan, bottomPlan, volumeM3: volumeMm3 / MM3_PER_M3, lengthMm };
}

function slabHoles(slab: Slab): readonly (readonly Vec2[])[] {
  return slab.placement?.kind === "area" && slab.placement.holes ? slab.placement.holes : [];
}

// Refusal text depends on display units even when the slab itself is unchanged.
const cache = new WeakMap<Slab, Partial<Record<UnitSystem, SlabEdgeThickeningRead>>>();

/**
 * Every thickening a slab keeps, resolved against its current outline: the
 * ones with a body and a volume, and the dormant ones with why. A slab with
 * none (every slab drawn before this) answers an empty read.
 */
export function readSlabEdgeThickenings(slab: Slab, units: UnitSystem = DEFAULT_UNIT_SYSTEM): SlabEdgeThickeningRead {
  const list = slab.edgeThickenings;
  if (!list || list.length === 0) return EMPTY;
  const prior = cache.get(slab);
  const hit = prior?.[units];
  if (hit) return hit;
  const read = compute(slab, list, units);
  cache.set(slab, { ...prior, [units]: read });
  return read;
}

function compute(slab: Slab, list: readonly SlabEdgeThickening[], units: UnitSystem): SlabEdgeThickeningRead {
  const dormant: DormantEdgeThickening[] = [];
  const ring = outlineCcw(slab.outline);
  const holes = slabHoles(slab);
  const gone = (t: SlabEdgeThickening, state: EdgeThickeningState, reason: string) => dormant.push({ thickening: t, state, reason });
  if (ring.length < 3) {
    for (const t of list) gone(t, "unresolved", "the slab has no outline");
    return { resolved: [], dormant, volumeM3: 0 };
  }
  // 1. Find each run's edges; an edge two thickenings claim belongs to the first.
  const claimed = new Map<number, string>();
  const found: Array<{ t: SlabEdgeThickening; res: Resolution }> = [];
  for (const t of list) {
    const problem = edgeThickeningDimensionProblem(t, units);
    if (problem) {
      gone(t, "invalid", problem);
      continue;
    }
    const res = resolveRun(ring, t.run);
    if (!res) {
      gone(t, "unresolved", "its edge is no longer in the slab's outline");
      continue;
    }
    const clash = res.edges.find((e) => claimed.has(e));
    if (clash !== undefined) {
      gone(t, "invalid", `its edge ${clash + 1} already has the thickening ${claimed.get(clash)}`);
      continue;
    }
    for (const e of res.edges) claimed.set(e, t.id);
    found.push({ t, res });
  }
  // 2. Build each body. Where a run meets another thickened run at a corner, both end on the corner's mitre; a free end is square.
  const n = ring.length;
  const resolved: ResolvedEdgeThickening[] = [];
  for (const { t, res } of found) {
    const first = res.edges[0]!;
    const last = res.edges[res.edges.length - 1]!;
    const startCap: Cap = claimed.has((first - 1 + n) % n) ? "mitre" : "square";
    const endCap: Cap = claimed.has((last + 1) % n) ? "mitre" : "square";
    const built = build(ring, holes, t, res.edges, startCap, endCap, units);
    if (typeof built === "string") {
      gone(t, "invalid", built);
      continue;
    }
    const mine = quadsOf(built.segments);
    const later = resolved.find((r) => quadsOf(r.segments).some((q) => mine.some((m) => quadsOverlap(q, m))));
    if (later) {
      gone(t, "invalid", `its band would overlap the thickening ${later.thickening.id}`);
      continue;
    }
    resolved.push({ thickening: t, edges: res.edges, ...(res.rebound ? { rebound: res.rebound } : {}), ...built });
  }
  return { resolved, dormant, volumeM3: resolved.reduce((s, r) => s + r.volumeM3, 0) };
}

/** The list with every run that still resolves rebound to the new outline; one that doesn't is kept as it was (dormant, restored if its edge returns). */
export function rebindEdgeThickenings(oldOutline: readonly Vec2[], newOutline: readonly Vec2[], list: readonly SlabEdgeThickening[]): readonly SlabEdgeThickening[] {
  const oldRing = outlineCcw(oldOutline);
  const ring = outlineCcw(newOutline);
  if (ring.length < 3) return list;
  return list.map((t) => {
    // Where it was drawn: by its end points on the old outline (a vertex dragged keeps its place), else on the new one.
    const before = resolveRun(oldRing, t.run);
    const same = before && oldRing.length === ring.length ? before.edges : null;
    const res = same ? { edges: same } : resolveRun(ring, t.run);
    if (!res || res.edges.length === 0) return t;
    return { ...t, run: bindEdgeRun(ring, res.edges[0]!, res.edges.length) };
  });
}

/** Stored-order edge indices (edge i runs from outline vertex i to the next) as a binding on the slab's counter-clockwise outline, or a problem. */
export function runFromStoredEdges(outline: readonly Vec2[], first: number, count: number): SlabEdgeRun | string {
  const n = outline.length;
  if (n < 3) return "the slab has no outline";
  if (!Number.isInteger(first) || first < 0 || first >= n) return `edge ${first} isn't in this slab: its outline has edges 0 to ${n - 1}`;
  if (!Number.isInteger(count) || count < 1) return "A run covers at least one edge";
  if (count >= n) return `A run covers at most ${n - 1} of the slab's ${n} edges; thicken the whole edge in two runs`;
  const ring = outlineCcw(outline);
  // The run's first counter-clockwise edge: a clockwise outline is walked backwards, so its last stored edge is the run's first.
  const ccwFirst = ccwEdgeOfStored(outline, signedArea(outline) < 0 ? (first + count - 1) % n : first);
  for (let k = 0; k < count; k++) if (!edgeOf(ring, (ccwFirst + k) % n)) return `edge ${(first + k) % n} has no length`;
  return bindEdgeRun(ring, ccwFirst, count);
}
