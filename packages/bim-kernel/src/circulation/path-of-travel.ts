// SPDX-License-Identifier: Apache-2.0
/**
 * Paths of travel across a plan: from each origin to the nearest target, for a body
 * of a given width, past convex outlines (`planObstaclesInBand`, plus any zones a
 * caller declares).
 *
 * Search and check are kept apart. The search is a grid search: one shortest-path
 * flood from every target at once over the cells where a disc of half the width
 * fits, then string-pulling to straight pieces. The check is exact: each straight
 * piece of a reported route is measured against every outline near it (closed-form
 * segment-to-convex-polygon distance), and the route is "reached" only when every
 * piece keeps half the width clear. The search only steps between cells where the
 * step itself keeps the clearance (a Lipschitz bound on the cell clearances, else the
 * exact check), so what it finds passes the check; were a piece ever refused, that
 * route would come back "not_checked" with where it failed, never hidden.
 *
 * A search that finds nothing proves nothing: it is reported "not_found", with its
 * grid step. Only an origin inside an outline is "no_route": that is exact.
 *
 * What comes back is a route that provably fits, and its length. The length is the
 * length of that route: the shortest one that fits is never longer, so a route under
 * a limit proves the limit is met; one over it does not prove the limit is missed.
 * The narrowest width is a reading, not a proof: the clear width across the route,
 * measured square to it every `sampleMm` outside throats (a doorway's own width
 * governs there), with the two outlines that bound it.
 */
import { fineLengthText, lengthText, type UnitSystem } from "../display-units";
import type { Vec2 } from "../types";
import { cross as crs, dot, pointInOutline, sub } from "../geometry";
import { openingOutline, type PlanObstacle, type PlanOpening } from "./plan-obstacles";

export interface PathOfTravelPoint {
  readonly id: string;
  readonly at: Vec2;
  /** How far this point may move to the nearest place the body fits, mm, in place of `snapMm`. A door's own point takes 0: reached at the door, or not at all. */
  readonly snapMm?: number;
}

/** Where a body may narrow: inside the convex outline it needs only `widthMm` (a doorway, a gate). */
export interface PathOfTravelThroat {
  readonly id: string;
  readonly outline: readonly Vec2[];
  readonly widthMm: number;
}

/**
 * A door's throat: along the wall, the door's width; across it, the wall's thickness
 * plus `reachMm` each side (a body is in the doorway while its middle is that close).
 * Inside, the body needs only `clearWidthMm`: the clear width asked of a door, which
 * is commonly less than the width asked of the route that leads to it.
 */
export function openingThroat(o: PlanOpening, reachMm: number, clearWidthMm: number): PathOfTravelThroat {
  return { id: o.id, outline: openingOutline(o, reachMm), widthMm: clearWidthMm };
}

export interface PathOfTravelInput {
  readonly obstacles: readonly PlanObstacle[];
  readonly origins: readonly PathOfTravelPoint[];
  readonly targets: readonly PathOfTravelPoint[];
  /** The body's width, mm: every point of a route keeps half of it from every outline, except inside a throat. */
  readonly widthMm: number;
  /** Places the body may pass narrower than `widthMm`: inside each, half the throat's width is enough. */
  readonly throats?: readonly PathOfTravelThroat[];
  /** Grid step, mm. Default 50, coarsened so the search area holds at most `maxCells`. */
  readonly cellMm?: number;
  /** How far the search may reach past the box around the origins and targets, mm. Default 10 000. Ignored with `area`. */
  readonly marginMm?: number;
  /** The rectangle to search, in place of the box around the origins and targets. Keeps the grid fine on a large site. */
  readonly area?: { readonly min: Vec2; readonly max: Vec2 };
  /** How far a start or target may move to the nearest place the body fits, mm. Default 600. */
  readonly snapMm?: number;
  /** Spacing of the width readings along a route, mm. Default 100. */
  readonly sampleMm?: number;
  /** Most grid cells the search may use. Default 3 000 000. */
  readonly maxCells?: number;
  /** Units for human-readable explanations only. Geometry remains in model millimetres. */
  readonly unitSystem?: UnitSystem;
}

export interface PathOfTravelNarrowest {
  readonly widthMm: number;
  readonly at: Vec2;
  /** The outlines either side, left then right of the direction of travel. A reading with nothing within 20 m on a side is skipped. */
  readonly between: readonly [string | null, string | null];
}

export type PathOfTravel =
  | {
    readonly origin: string;
    readonly status: "reached";
    readonly target: string;
    /** From the origin (or the nearest place the body fits) to the target, straight pieces. */
    readonly route: readonly Vec2[];
    /** How far the route's start is from the origin: above 0 when the body did not fit at the origin itself. */
    readonly startMovedMm: number;
    readonly lengthMm: number;
    /** Least distance to an outline, measured out to half the route width plus 300 mm. */
    readonly minClearanceMm: number;
    /** True when the nearest outline is beyond that range or there are no outlines. */
    readonly minClearanceIsLowerBound: boolean;
    /** The throats the route passes through, in order. */
    readonly through: readonly string[];
    readonly narrowest: PathOfTravelNarrowest | null;
  }
  | {
    readonly origin: string;
    /** Exact: the origin is inside an outline, so no route can start there. */
    readonly status: "no_route";
    readonly reason: "origin_inside";
    readonly message: string;
    readonly inside: string;
  }
  | {
    readonly origin: string;
    /** The search found none at its grid step. Not a proof that none exists: a finer step, or a smaller area, may find one. */
    readonly status: "not_found";
    /** no_room_at_origin: no cell within `snapMm` of the origin, in sight of it, fits the body. search_exhausted: no target was reached. */
    readonly reason: "no_room_at_origin" | "search_exhausted";
    readonly message: string;
  }
  | {
    readonly origin: string;
    readonly status: "not_checked";
    readonly reason: "exact_check_refused" | "outside_search_area";
    readonly message: string;
    readonly at?: Vec2;
  };

export interface PathsOfTravel {
  readonly cellMm: number;
  readonly cells: number;
  readonly routes: readonly PathOfTravel[];
  /** Targets the body cannot get to within `snapMm`: no route can end there. */
  readonly targetsBlocked: readonly string[];
}

// ---- exact plan geometry ----
function pointSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const ab = sub(b, a), len2 = dot(ab, ab);
  const t = len2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / len2)) : 0;
  return Math.hypot(p.x - a.x - ab.x * t, p.y - a.y - ab.y * t);
}
function segmentsCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const d1 = crs(sub(b, a), sub(c, a)), d2 = crs(sub(b, a), sub(d, a));
  const d3 = crs(sub(d, c), sub(a, c)), d4 = crs(sub(d, c), sub(b, c));
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}
/** Inside or on a convex counter-clockwise outline. */
function inside(p: Vec2, poly: readonly Vec2[]): boolean {
  for (let i = 0; i < poly.length; i++) if (crs(sub(poly[(i + 1) % poly.length]!, poly[i]!), sub(p, poly[i]!)) < 0) return false;
  return true;
}
/** Distance from a point to a convex outline; 0 inside. */
export function pointOutlineDistance(p: Vec2, poly: readonly Vec2[]): number {
  if (inside(p, poly)) return 0;
  let m = Infinity;
  for (let i = 0; i < poly.length; i++) m = Math.min(m, pointSegment(p, poly[i]!, poly[(i + 1) % poly.length]!));
  return m;
}
/** Distance from a segment to a convex outline; 0 when they meet. */
export function segmentOutlineDistance(a: Vec2, b: Vec2, poly: readonly Vec2[]): number {
  if (inside(a, poly) || inside(b, poly)) return 0;
  let m = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const c = poly[i]!, d = poly[(i + 1) % poly.length]!;
    if (segmentsCross(a, b, c, d)) return 0;
    m = Math.min(m, pointSegment(a, c, d), pointSegment(b, c, d), pointSegment(c, a, b), pointSegment(d, a, b));
  }
  return m;
}
function rayOutline(o: Vec2, dir: Vec2, poly: readonly Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!, e = sub(poly[(i + 1) % poly.length]!, a);
    const den = crs(dir, e);
    if (Math.abs(den) < 1e-12) continue;
    const ao = sub(a, o), t = crs(ao, e) / den, u = crs(ao, dir) / den;
    if (t >= 0 && u >= 0 && u <= 1) best = Math.min(best, t);
  }
  return best;
}

// ---- a bucket index over outline boxes ----
interface Indexed { readonly o: PlanObstacle; readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }
class Buckets {
  private readonly cells = new Map<number, Indexed[]>();
  constructor(items: readonly Indexed[], private readonly size: number) {
    for (const it of items) for (const k of this.keys(it.x0, it.y0, it.x1, it.y1)) {
      const list = this.cells.get(k);
      if (list) list.push(it); else this.cells.set(k, [it]);
    }
  }
  private *keys(x0: number, y0: number, x1: number, y1: number): Iterable<number> {
    const i0 = Math.floor(x0 / this.size), i1 = Math.floor(x1 / this.size), j0 = Math.floor(y0 / this.size), j1 = Math.floor(y1 / this.size);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) yield (j + 1_000_000) * 2_000_003 + (i + 1_000_000);
  }
  /** Outlines whose box comes within `pad` of the box (x0, y0)-(x1, y1); each once. */
  near(x0: number, y0: number, x1: number, y1: number, pad: number): Indexed[] {
    const seen = new Set<Indexed>(), out: Indexed[] = [];
    for (const k of this.keys(x0 - pad, y0 - pad, x1 + pad, y1 + pad)) for (const it of this.cells.get(k) ?? []) {
      if (seen.has(it)) continue;
      seen.add(it);
      if (it.x1 < x0 - pad || it.x0 > x1 + pad || it.y1 < y0 - pad || it.y0 > y1 + pad) continue;
      out.push(it);
    }
    return out;
  }
}

class Heap {
  private readonly k: number[] = [];
  private readonly v: number[] = [];
  get size() { return this.k.length; }
  push(key: number, value: number) {
    const k = this.k, v = this.v;
    let i = k.length;
    k.push(key); v.push(value);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p]! <= key) break;
      k[i] = k[p]!; v[i] = v[p]!; i = p;
    }
    k[i] = key; v[i] = value;
  }
  pop(): [number, number] {
    const k = this.k, v = this.v, topK = k[0]!, topV = v[0]!;
    const lastK = k.pop()!, lastV = v.pop()!;
    if (k.length) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = -1, mk = lastK;
        if (l < k.length && k[l]! < mk) { m = l; mk = k[l]!; }
        if (r < k.length && k[r]! < mk) { m = r; mk = k[r]!; }
        if (m < 0) break;
        k[i] = k[m]!; v[i] = v[m]!; i = m;
      }
      k[i] = lastK; v[i] = lastV;
    }
    return [topK, topV];
  }
}

/** Routes from every origin to its nearest target for a body `widthMm` wide. */
export function findPathsOfTravel(input: PathOfTravelInput): PathsOfTravel {
  const r = input.widthMm / 2;
  if (!(Number.isFinite(r) && r > 0)) throw new Error("A path of travel needs a width above zero.");
  const snap = input.snapMm ?? 600, sample = input.sampleMm ?? 100, maxCells = input.maxCells ?? 3_000_000;
  const margin = input.marginMm ?? 10_000;
  if (!Number.isSafeInteger(maxCells) || maxCells < 1) throw new Error("The grid needs a positive whole number of cells.");
  if (!Number.isFinite(sample) || sample <= 0) throw new Error("Width readings need a positive spacing.");
  if (input.cellMm !== undefined && (!Number.isFinite(input.cellMm) || input.cellMm <= 0)) throw new Error("The grid step must be above zero.");
  const pts = [...input.origins, ...input.targets].map((p) => p.at);
  if (!pts.length) return { cellMm: input.cellMm ?? 50, cells: 0, routes: [], targetsBlocked: [] };
  const area0 = input.area;
  if (area0 && !(area0.max.x > area0.min.x && area0.max.y > area0.min.y)) throw new Error("A search area needs its max above its min.");
  let x0 = area0 ? area0.min.x : Math.min(...pts.map((p) => p.x)) - margin, y0 = area0 ? area0.min.y : Math.min(...pts.map((p) => p.y)) - margin;
  let x1 = area0 ? area0.max.x : Math.max(...pts.map((p) => p.x)) + margin, y1 = area0 ? area0.max.y : Math.max(...pts.map((p) => p.y)) + margin;
  // The search never reaches past the outlines' own box: past them is open ground nobody drew.
  const items: Indexed[] = input.obstacles.filter((o) => o.outline.length >= 3).map((o) => {
    const xs = o.outline.map((p) => p.x), ys = o.outline.map((p) => p.y);
    return { o, x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  });
  if (items.length && !area0) {
    x0 = Math.max(x0, Math.min(...items.map((i) => i.x0), ...pts.map((p) => p.x)));
    y0 = Math.max(y0, Math.min(...items.map((i) => i.y0), ...pts.map((p) => p.y)));
    x1 = Math.min(x1, Math.max(...items.map((i) => i.x1), ...pts.map((p) => p.x)));
    y1 = Math.min(y1, Math.max(...items.map((i) => i.y1), ...pts.map((p) => p.y)));
  }
  const dx = x1 - x0, dy = y1 - y0;
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || dx < 0 || dy < 0) throw new Error("The search needs a finite rectangle.");
  // Round each axis separately. Area alone underestimates the cost of a long, thin corridor.
  let cell = Math.max(1, input.cellMm ?? 50);
  let nx = Math.max(1, Math.ceil(dx / cell)), ny = Math.max(1, Math.ceil(dy / cell));
  while (nx * ny > maxCells) {
    cell = Math.ceil(Math.max(cell * Math.sqrt(nx * ny / maxCells), dx / maxCells, dy / maxCells));
    nx = Math.max(1, Math.ceil(dx / cell));
    ny = Math.max(1, Math.ceil(dy / cell));
  }
  const N = nx * ny;
  const index = new Buckets(items, Math.max(1000, 20 * cell));

  // Clearance per cell, exact to the outline, read only out to `far`: beyond it a cell is roomy.
  const far = r + 300;
  const clear = new Float32Array(N);
  // The final row and column may be partial. Never sample or route past the search box.
  const point = (i: number, j: number): Vec2 => ({
    x: Math.min(x1, x0 + (i + 0.5) * cell), y: Math.min(y1, y0 + (j + 0.5) * cell),
  });
  const center = (c: number): Vec2 => point(c % nx, Math.floor(c / nx));
  const bx = Math.max(1, Math.round(1000 / cell));
  for (let bj = 0; bj < ny; bj += bx) for (let bi = 0; bi < nx; bi += bx) {
    const ci1 = Math.min(nx, bi + bx), cj1 = Math.min(ny, bj + bx);
    const near = index.near(x0 + bi * cell, y0 + bj * cell, x0 + ci1 * cell, y0 + cj1 * cell, far);
    for (let j = bj; j < cj1; j++) for (let i = bi; i < ci1; i++) {
      const p = point(i, j);
      let m = far;
      for (const it of near) {
        if (p.x < it.x0 - m || p.x > it.x1 + m || p.y < it.y0 - m || p.y > it.y1 + m) continue;
        m = Math.min(m, pointOutlineDistance(p, it.o.outline));
        if (m === 0) break;
      }
      clear[j * nx + i] = m;
    }
  }
  // What a body at a point needs: half its width, or half a throat's width inside a throat.
  const throats = (input.throats ?? []).filter((t) => t.outline.length >= 3 && t.widthMm > 0);
  const need = new Float32Array(N).fill(r);
  for (const t of throats) {
    const xs = t.outline.map((q) => q.x), ys = t.outline.map((q) => q.y);
    const i0 = Math.max(0, Math.floor((Math.min(...xs) - x0) / cell)), i1 = Math.min(nx - 1, Math.floor((Math.max(...xs) - x0) / cell));
    const j0 = Math.max(0, Math.floor((Math.min(...ys) - y0) / cell)), j1 = Math.min(ny - 1, Math.floor((Math.max(...ys) - y0) / cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const c = j * nx + i;
      if (inside(center(c), t.outline)) need[c] = Math.min(need[c]!, t.widthMm / 2);
    }
  }
  const needAt = (p: Vec2) => throats.reduce((m, t) => (inside(p, t.outline) ? Math.min(m, t.widthMm / 2) : m), r);
  const fits = (c: number) => clear[c]! >= need[c]!;
  const cellAt = (p: Vec2) => {
    if (!(p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1)) return -1;
    const i = Math.min(nx - 1, Math.floor((p.x - x0) / cell));
    const j = Math.min(ny - 1, Math.floor((p.y - y0) / cell));
    return j * nx + i;
  };
  // A straight line that meets no outline: a start or target only moves to a spot it can see.
  const sees = (a: Vec2, b: Vec2) => index.near(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y), 0)
    .every((it) => segmentOutlineDistance(a, b, it.o.outline) > 0);
  const snapTo = (p: Vec2, snap: number): number => {
    const c0 = cellAt(p);
    if (c0 < 0) return -1;
    // The containing cell can be farther away than the permitted snap. In that
    // case the route must include the exact point, including a door with snap 0.
    if (fits(c0)) {
      const q = center(c0);
      if (Math.hypot(q.x - p.x, q.y - p.y) <= snap ? sees(p, q) : passes(p, q)) return c0;
    }
    const k = Math.ceil(snap / cell), i0 = c0 % nx, j0 = Math.floor(c0 / nx);
    const near: { c: number; d: number }[] = [];
    for (let dj = -k; dj <= k; dj++) for (let di = -k; di <= k; di++) {
      const i = i0 + di, j = j0 + dj;
      if (i < 0 || j < 0 || i >= nx || j >= ny) continue;
      const c = j * nx + i;
      if (!fits(c)) continue;
      const q = center(c), d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d <= snap) near.push({ c, d });
    }
    near.sort((a, b) => a.d - b.d || a.c - b.c);
    return near.find((n) => sees(p, center(n.c)))?.c ?? -1;
  };

  const clearanceOf = (a: Vec2, b: Vec2): { d: number; id: string | null } => {
    let d = Infinity, id: string | null = null;
    for (const it of index.near(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y), far)) {
      const e = segmentOutlineDistance(a, b, it.o.outline);
      if (e < d) { d = e; id = it.o.id; }
    }
    return { d, id };
  };
  // A straight piece split where it enters or leaves a throat; each part is held to what is needed there.
  const parts = (a: Vec2, b: Vec2): { a: Vec2; b: Vec2; need: number; throat: string | null }[] => {
    const ts = [0, 1];
    const ab = sub(b, a);
    for (const t of throats) for (let k = 0; k < t.outline.length; k++) {
      const c = t.outline[k]!, e = sub(t.outline[(k + 1) % t.outline.length]!, c), den = crs(ab, e);
      if (Math.abs(den) < 1e-12) continue;
      const ca = sub(c, a), u = crs(ca, e) / den, v = crs(ca, ab) / den;
      if (u > 0 && u < 1 && v >= 0 && v <= 1) ts.push(u);
    }
    ts.sort((p, q) => p - q);
    const out: { a: Vec2; b: Vec2; need: number; throat: string | null }[] = [];
    for (let k = 0; k + 1 < ts.length; k++) {
      if (ts[k + 1]! - ts[k]! < 1e-12) continue;
      const pa = { x: a.x + ab.x * ts[k]!, y: a.y + ab.y * ts[k]! }, pb = { x: a.x + ab.x * ts[k + 1]!, y: a.y + ab.y * ts[k + 1]! };
      const mid = { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 };
      const t = throats.filter((th) => inside(mid, th.outline)).sort((p, q) => p.widthMm - q.widthMm)[0];
      out.push({ a: pa, b: pb, need: needAt(mid), throat: t?.id ?? null });
    }
    return out;
  };
  /** The exact check of one straight piece: the least margin over what each part needs, and where it is least. */
  const check = (a: Vec2, b: Vec2) => {
    let margin = Infinity, d = Infinity, id: string | null = null;
    let nearest = Infinity;
    const through: string[] = [];
    for (const part of parts(a, b)) {
      const c = clearanceOf(part.a, part.b);
      // The least distance and the least margin can occur on different sides of a throat.
      nearest = Math.min(nearest, c.d);
      if (c.d - part.need < margin) { margin = c.d - part.need; d = c.d; id = c.id; }
      if (part.throat && through[through.length - 1] !== part.throat) through.push(part.throat);
    }
    return { margin, d, id, through, nearest };
  };
  const passes = (a: Vec2, b: Vec2) => check(a, b).margin >= -1e-9;
  // A step keeps the clearance when the cell clearances say so (along a step of length L
  // the clearance is at least (clear[c] + clear[n] - L) / 2, since distance is 1-Lipschitz),
  // and otherwise when the exact check of the step says so. Inside a throat the bound is
  // held to the full half width, so steps there go to the exact check.
  const stepFits = (c: number, n: number, L: number) =>
    (clear[c]! + clear[n]! - L) / 2 >= r + 1e-3 || passes(center(c), center(n));
  // One flood from every target. A little extra cost near the limit keeps routes off the edges, as people walk.
  const dist = new Float64Array(N).fill(Infinity), next = new Int32Array(N).fill(-1), owner = new Int32Array(N).fill(-1);
  const heap = new Heap();
  const targetsBlocked: string[] = [];
  input.targets.forEach((t, k) => {
    const c = snapTo(t.at, t.snapMm ?? snap);
    if (c < 0) { targetsBlocked.push(t.id); return; }
    if (dist[c] === 0) return;
    dist[c] = 0; owner[c] = k; heap.push(0, c);
  });
  const STEP = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
  while (heap.size) {
    const [d, c] = heap.pop();
    if (d > dist[c]!) continue;
    const i = c % nx, j = Math.floor(c / nx);
    for (const [di, dj] of STEP) {
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
      const n = jj * nx + ii;
      const step = di && dj ? Math.SQRT2 * cell : cell;
      // Edge costs are at least one grid step. Avoid exact geometry reads for settled neighbours.
      if (d + step >= dist[n]! || !fits(n) || !stepFits(c, n, step)) continue;
      const slack = clear[n]! - r, w = 1 + 0.25 * Math.max(0, (300 - slack) / 300);
      const nd = d + step * w;
      if (nd < dist[n]!) { dist[n] = nd; next[n] = c; owner[n] = owner[c]!; heap.push(nd, n); }
    }
  }

  const readWidths = (route: readonly Vec2[]): PathOfTravelNarrowest | null => {
    let best: PathOfTravelNarrowest | null = null;
    const reach = 20_000;
    for (let k = 0; k + 1 < route.length; k++) {
      const a = route[k]!, b = route[k + 1]!, L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < 1e-6) continue;
      const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L }, left = { x: -u.y, y: u.x }, right = { x: u.y, y: -u.x };
      // Nearest outline boxes first, by distance from the piece's middle. A sample p is at
      // most |p - mid| closer to any box than the middle is, and a ray cannot hit an outline
      // nearer than its box. Once the next box is beyond both rays' hits by that margin, no
      // later outline can be hit first, so the reading is the same as testing every outline.
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const near = index.near(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y), reach)
        .map((it, order) => ({ it, order, gap: Math.hypot(Math.max(it.x0 - mid.x, 0, mid.x - it.x1), Math.max(it.y0 - mid.y, 0, mid.y - it.y1)) }))
        .sort((p, q) => p.gap - q.gap);
      for (let s = Math.min(sample / 2, L / 2); s < L; s += sample) {
        const p = { x: a.x + u.x * s, y: a.y + u.y * s };
        // In a doorway the door's own width governs, and the route was held to its throat's width there.
        if (throats.some((t) => inside(p, t.outline))) continue;
        let l = reach, rr = reach, lid: string | null = null, rid: string | null = null, lo = Infinity, ro = Infinity;
        const off = Math.abs(s - L / 2);
        for (const { it, order, gap } of near) {
          if (gap - off > Math.max(l, rr)) break;
          const dl = rayOutline(p, left, it.o.outline), dr = rayOutline(p, right, it.o.outline);
          // An exact tie goes to the outline the index lists first, whatever order they were tried in.
          if (dl < l || (dl === l && lid !== null && order < lo)) { l = dl; lid = it.o.id; lo = order; }
          if (dr < rr || (dr === rr && rid !== null && order < ro)) { rr = dr; rid = it.o.id; ro = order; }
        }
        if (lid === null || rid === null) continue;
        const w = l + rr;
        if (!best || w < best.widthMm) best = { widthMm: w, at: p, between: [lid, rid] };
      }
    }
    return best;
  };

  const routes: PathOfTravel[] = input.origins.map((o): PathOfTravel => {
    if (cellAt(o.at) < 0) return { origin: o.id, status: "not_checked", reason: "outside_search_area", message: "The origin is outside the area searched.", at: o.at };
    // An origin inside a body is a wrong origin: moving it would carry it through the body.
    const within = index.near(o.at.x, o.at.y, o.at.x, o.at.y, 0).find((it) => pointOutlineDistance(o.at, it.o.outline) === 0);
    if (within) return { origin: o.id, status: "no_route", reason: "origin_inside", message: `The origin is inside ${within.o.id}.`, inside: within.o.id };
    const s = snapTo(o.at, o.snapMm ?? snap);
    if (s < 0) return { origin: o.id, status: "not_found", reason: "no_room_at_origin", message: `At a ${lengthText(cell, input.unitSystem)} grid step, no place within ${lengthText(o.snapMm ?? snap, input.unitSystem)} of the origin, in sight of it, fits the body.` };
    if (dist[s] === Infinity) return { origin: o.id, status: "not_found", reason: "search_exhausted", message: `At a ${lengthText(cell, input.unitSystem)} grid step, no route to a target was found for this width.` };
    const cells: number[] = [];
    for (let c = s; c !== -1; c = next[c]!) cells.push(c);
    const target = input.targets[owner[s]!]!;
    const raw = cells.map(center);
    // Start at the origin and end at the target themselves when the body fits there.
    if (passes(o.at, raw[0]!)) raw.unshift(o.at);
    if (passes(raw[raw.length - 1]!, target.at)) raw.push(target.at);
    // String-pull: from each kept point, the farthest later point the exact check lets through.
    const route: Vec2[] = [raw[0]!];
    let i = 0;
    while (i < raw.length - 1) {
      let j = i + 1;
      while (j + 1 < raw.length && passes(raw[i]!, raw[j + 1]!)) j++;
      route.push(raw[j]!);
      i = j;
    }
    let length = 0, minClear = Infinity;
    const through: string[] = [];
    // Two relocated endpoints can share a single cell. Check that point too.
    for (let k = 0; k < Math.max(1, route.length - 1); k++) {
      const a = route[k]!, b = route[k + 1] ?? a;
      const c = check(a, b);
      if (c.margin < -1e-9) {
        return { origin: o.id, status: "not_checked", reason: "exact_check_refused",
          message: `A grid step passes ${fineLengthText(c.d, input.unitSystem)} from ${c.id ?? "an outline"}, closer than the body allows there.`, at: a };
      }
      for (const t of c.through) if (through[through.length - 1] !== t) through.push(t);
      minClear = Math.min(minClear, c.nearest);
      length += Math.hypot(b.x - a.x, b.y - a.y);
    }
    const startMovedMm = Math.hypot(route[0]!.x - o.at.x, route[0]!.y - o.at.y);
    return { origin: o.id, status: "reached", target: target.id, route, startMovedMm, lengthMm: length,
      minClearanceMm: Math.min(minClear, far), minClearanceIsLowerBound: minClear > far, through, narrowest: readWidths(route) };
  });
  return { cellMm: cell, cells: N, routes, targetsBlocked };
}

/**
 * The most open place to stand inside a room's outline (any simple polygon): the point
 * of a grid over it farthest from both the outline and every obstacle, with that
 * distance. A room's centre can fall in a column or under a table; this never does
 * unless nothing is open. Null when no grid point is inside the outline. The grid
 * step is `stepMm` (default 100), coarsened so a room holds at most about 4000 points.
 */
export function standingPoint(outline: readonly Vec2[], obstacles: readonly PlanObstacle[], stepMm = 100): { readonly at: Vec2; readonly clearanceMm: number } | null {
  if (outline.length < 3) return null;
  const xs = outline.map((p) => p.x), ys = outline.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const step = Math.max(stepMm, Math.sqrt(((x1 - x0) * (y1 - y0)) / 4000));
  const near = obstacles.flatMap((o) => {
    if (o.outline.length < 3) return [];
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const p of o.outline) { bx0 = Math.min(bx0, p.x); by0 = Math.min(by0, p.y); bx1 = Math.max(bx1, p.x); by1 = Math.max(by1, p.y); }
    return bx0 <= x1 && bx1 >= x0 && by0 <= y1 && by1 >= y0 ? [{ o, bx0, by0, bx1, by1 }] : [];
  });
  let best: { at: Vec2; clearanceMm: number } | null = null;
  for (let y = y0 + step / 2; y < y1; y += step) for (let x = x0 + step / 2; x < x1; x += step) {
    const p = { x, y };
    if (!pointInOutline(p, outline)) continue;
    let d = Infinity;
    for (let i = 0; i < outline.length; i++) d = Math.min(d, pointSegment(p, outline[i]!, outline[(i + 1) % outline.length]!));
    const floor = best?.clearanceMm ?? -1;
    for (const n of near) {
      if (d <= floor) break;
      // The box is never farther than the body: skip a body whose box is already as far as d.
      const bx = Math.max(n.bx0 - x, 0, x - n.bx1), by = Math.max(n.by0 - y, 0, y - n.by1);
      if (bx * bx + by * by >= d * d) continue;
      d = Math.min(d, pointOutlineDistance(p, n.o.outline));
    }
    if (!best || d > best.clearanceMm) best = { at: p, clearanceMm: d };
  }
  return best;
}
