import { pointInPolygon } from "../drawing/polygon-clip";
import { signedPolygonArea as signedArea, type PlanPoint as Pt } from "./area-pieces";

/** Simple, hole-free plan outlines in millimetres. */
export const OUTLINE_MIN_VERTICES = 3;
export const OUTLINE_MAX_VERTICES = 200;
/** Coordinates closer than this, mm, are the same point. */
export const SNAP_MM = 0.01;
/** Area under this, mm², is no area at all. */
export const MIN_AREA_MM2 = 1;

/** Indexed neighbors must exist in the validated ring. A sparse or
 * incomplete outline must never produce a partial union. */
function corner(points: readonly Pt[], index: number): Pt {
  const point = points[index];
  if (!point) throw new RangeError(`Missing outline corner ${index + 1}.`);
  return point;
}

const polygonArea = (p: readonly Pt[]): number => Math.abs(signedArea(p));

const same = (a: Pt, b: Pt) => Math.abs(a.x - b.x) <= SNAP_MM && Math.abs(a.y - b.y) <= SNAP_MM;
const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/** Distance-based tests need a scale: lengths in mm. */
function onSegment(p: Pt, a: Pt, b: Pt): boolean {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len === 0) return same(p, a);
  if (Math.abs(cross(a, b, p)) / len > SNAP_MM) return false;
  const t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (len * len);
  return t >= -SNAP_MM / len && t <= 1 + SNAP_MM / len;
}

/** Why this is not a simple polygon footprint, in words; null when it is one. */
export function outlineProblem(points: readonly Pt[]): string | null {
  if (points.length < OUTLINE_MIN_VERTICES) return `an outline needs at least ${OUTLINE_MIN_VERTICES} corners, and this has ${points.length}`;
  if (points.length > OUTLINE_MAX_VERTICES) return `an outline takes at most ${OUTLINE_MAX_VERTICES} corners, and this has ${points.length}`;
  if (points.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return "a corner has a coordinate that is not a number";
  const n = points.length;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (same(corner(points, i), corner(points, j))) return `corners ${i + 1} and ${j + 1} are the same point`;
  for (let i = 0; i < n; i++) {
    const a = corner(points, i);
    const b = corner(points, (i + 1) % n);
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) {
        // Neighbouring edges meet only at their shared corner: a fold back along the edge is a crossing.
        const shared = j === i + 1 ? corner(points, j) : a;
        const other = j === i + 1 ? corner(points, (j + 1) % n) : corner(points, j);
        const far = j === i + 1 ? a : b;
        if (Math.abs(cross(shared, far, other)) < SNAP_MM * Math.hypot(far.x - shared.x, far.y - shared.y) && (far.x - shared.x) * (other.x - shared.x) + (far.y - shared.y) * (other.y - shared.y) > 0) return `edges ${i + 1} and ${j + 1} fold back on each other`;
        continue;
      }
      const c = corner(points, j);
      const d = corner(points, (j + 1) % n);
      const d1 = cross(a, b, c);
      const d2 = cross(a, b, d);
      const d3 = cross(c, d, a);
      const d4 = cross(c, d, b);
      if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return `edges ${i + 1} and ${j + 1} cross each other`;
      if (onSegment(c, a, b) || onSegment(d, a, b) || onSegment(a, c, d) || onSegment(b, c, d)) return `edges ${i + 1} and ${j + 1} touch each other`;
    }
  }
  if (polygonArea(points) < MIN_AREA_MM2) return "the outline has no area (its corners are in a line)";
  return null;
}

/** Whether a point is inside or on a polygon (`slack` mm outside still counts). */
export function containsPoint(poly: readonly Pt[], p: Pt, slack = 0): boolean {
  return pointInPolygon(p, poly, Math.max(SNAP_MM, slack));
}

/** Compare ordered boundaries. A ring can start at any corner and run either way. */
export function samePlanBoundary(a: readonly Pt[], b: readonly Pt[], toleranceMm: number): boolean {
  const n = a.length;
  if (n < 3 || b.length !== n || !Number.isFinite(toleranceMm) || toleranceMm < 0) return false;
  const close = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y) <= toleranceMm;
  return b.some((first, start) =>
    close(corner(a, 0), first) && (a.every((p, i) => close(p, corner(b, (start + i) % n))) ||
      a.every((p, i) => close(p, corner(b, (start - i + n) % n)))));
}

/* ---------- union ---------- */

export type UnionResult = { readonly ok: true; readonly points: readonly Pt[] } | { readonly ok: false; readonly reason: "disjoint" | "touch_at_point" | "hole" | "invalid"; readonly message: string };

interface Seg {
  readonly a: Pt;
  readonly b: Pt;
}

/** Cut every edge of `poly` at each point where an edge of `other` crosses it or has a corner on it. */
function split(poly: readonly Pt[], other: readonly Pt[]): Seg[] {
  const out: Seg[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = corner(poly, i);
    const b = corner(poly, (i + 1) % poly.length);
    const ts: number[] = [0, 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    for (let j = 0; j < other.length; j++) {
      const c = corner(other, j);
      const d = corner(other, (j + 1) % other.length);
      const ex = d.x - c.x;
      const ey = d.y - c.y;
      const den = dx * ey - dy * ex;
      if (Math.abs(den) > 1e-12 * Math.sqrt(len2) * Math.hypot(ex, ey)) {
        const t = ((c.x - a.x) * ey - (c.y - a.y) * ex) / den;
        const u = ((c.x - a.x) * dy - (c.y - a.y) * dx) / den;
        if (t > 0 && t < 1 && u >= 0 && u <= 1) ts.push(t);
      }
      for (const q of [c, d]) if (onSegment(q, a, b)) ts.push(((q.x - a.x) * dx + (q.y - a.y) * dy) / len2);
    }
    ts.sort((x, y) => x - y);
    let prev = a;
    for (const t of ts) {
      if (t <= 0 || t > 1) continue;
      const p = t >= 1 ? b : { x: a.x + dx * t, y: a.y + dy * t };
      if (!same(prev, p)) out.push({ a: prev, b: p });
      prev = same(prev, p) ? prev : p;
    }
  }
  return out;
}

type Where = "inside" | "outside" | "on";
function locate(poly: readonly Pt[], p: Pt): Where {
  for (let i = 0; i < poly.length; i++) if (onSegment(p, corner(poly, i), corner(poly, (i + 1) % poly.length))) return "on";
  return containsPoint(poly, p) ? "inside" : "outside";
}

/**
 * The exact union of two simple polygons as one simple polygon. Both are put counter-clockwise first. Edges are cut at every
 * crossing, each piece kept when it lies outside the other polygon (a piece along a shared edge is kept once when the two run
 * the same way, and dropped when they run opposite ways, which is two footprints that only share an edge), and the pieces
 * are chained into one loop. More than one loop is a hole or two separate pieces, and a corner where the chain has two ways
 * on is two pieces meeting at a point: each is refused in words rather than guessed at.
 */
export function unionPolygons(first: readonly Pt[], second: readonly Pt[]): UnionResult {
  for (const p of [first, second]) {
    const problem = outlineProblem(p);
    if (problem) return { ok: false, reason: "invalid", message: `A footprint can't be joined: ${problem}.` };
  }
  const A = signedArea(first) < 0 ? [...first].reverse() : [...first];
  const B = signedArea(second) < 0 ? [...second].reverse() : [...second];
  const kept: Seg[] = [];
  const consider = (segs: Seg[], other: readonly Pt[], isFirst: boolean) => {
    for (const s of segs) {
      const mid = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
      const w = locate(other, mid);
      if (w === "outside") kept.push(s);
      else if (w === "on") {
        // Same direction along the other's edge: shared boundary, keep the first polygon's copy only.
        const sameWay = other.some((c, i) => {
          const d = corner(other, (i + 1) % other.length);
          return onSegment(mid, c, d) && (d.x - c.x) * (s.b.x - s.a.x) + (d.y - c.y) * (s.b.y - s.a.y) > 0;
        });
        if (sameWay && isFirst) kept.push(s);
      }
    }
  };
  consider(split(A, B), B, true);
  consider(split(B, A), A, false);
  if (kept.length === 0) return { ok: false, reason: "invalid", message: "The two footprints cancel out, so there is nothing to join." };
  // Is there any contact at all? Either an edge piece was dropped as inside/shared, or the edges crossed.
  const total = split(A, B).length + split(B, A).length;
  const touched = kept.length < total || A.some((p) => locate(B, p) !== "outside") || B.some((p) => locate(A, p) !== "outside");
  // Points within SNAP_MM of each other are one corner; a rounded grid key would split a pair that straddles a cell edge.
  const reps: Pt[] = [];
  const key = (p: Pt) => {
    let i = reps.findIndex((r) => same(r, p));
    if (i < 0) i = reps.push(p) - 1;
    return String(i);
  };
  const starts = new Map<string, Seg[]>();
  for (const s of kept) {
    const k = key(s.a);
    starts.set(k, [...(starts.get(k) ?? []), s]);
  }
  if (!touched && !A.some((p) => containsPoint(B, p)) && !B.some((p) => containsPoint(A, p))) return { ok: false, reason: "disjoint", message: "The outlines don't touch or overlap, so they can't be joined into one footprint." };
  for (const list of starts.values()) {
    if (list.length > 1) return { ok: false, reason: "touch_at_point", message: "The outlines meet only at a corner, so their union would pinch to a point. Overlap them or share an edge before joining." };
  }
  const used = new Set<Seg>();
  const loops: Pt[][] = [];
  for (const s0 of kept) {
    if (used.has(s0)) continue;
    const loop: Pt[] = [];
    let s: Seg | undefined = s0;
    while (s && !used.has(s)) {
      used.add(s);
      loop.push(s.a);
      s = starts.get(key(s.b))?.[0];
    }
    loops.push(loop);
  }
  if (loops.length !== 1) {
    const areas = loops.map((l) => signedArea(l));
    const holes = areas.some((a) => a < 0);
    return holes
      ? { ok: false, reason: "hole", message: "Joining these outlines would leave a hole (an enclosed gap) inside the footprint. Each piece needs a single outer loop, so fill or move one of them first." }
      : { ok: false, reason: "disjoint", message: "The outlines don't join into a single piece, so they can't be joined into one footprint." };
  }
  // Drop corners that sit on a straight line between their neighbours.
  const raw = loops[0];
  if (!raw) throw new Error("Missing union boundary.");
  const points = raw.filter((p, i) => {
    const prev = corner(raw, (i + raw.length - 1) % raw.length);
    const next = corner(raw, (i + 1) % raw.length);
    return Math.abs(cross(prev, p, next)) > SNAP_MM * Math.hypot(next.x - prev.x, next.y - prev.y);
  });
  const problem = outlineProblem(points);
  if (problem) return { ok: false, reason: "invalid", message: `The joined outline isn't a simple polygon: ${problem}.` };
  return { ok: true, points };
}

export type RegionResult = { readonly ok: true; readonly pieces: readonly (readonly Pt[])[] } | { readonly ok: false; readonly message: string };

/**
 * The union of several simple polygons as separate simple polygons: overlapping or edge-sharing ones are merged,
 * ones apart or meeting only at a corner stay separate pieces. A union that would enclose a hole is refused in words,
 * because each piece here is one solid outline.
 */
export function unionRegion(polys: readonly (readonly Pt[])[]): RegionResult {
  let pieces: Pt[][] = polys.map((p) => (signedArea(p) < 0 ? [...p].reverse() : [...p]));
  for (const p of pieces) {
    const why = outlineProblem(p);
    if (why) return { ok: false, message: `A footprint can't be used: ${why}.` };
  }
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < pieces.length; i++) {
      for (let j = i + 1; j < pieces.length; j++) {
        const first = pieces[i], second = pieces[j];
        if (!first || !second) throw new Error("Missing region outline.");
        const r = unionPolygons(first, second);
        if (r.ok) {
          pieces = [...pieces.filter((_, k) => k !== i && k !== j), [...r.points]];
          merged = true;
          break outer;
        }
        if (r.reason === "hole" || r.reason === "invalid") return { ok: false, message: r.message };
      }
    }
  }
  return { ok: true, pieces };
}
