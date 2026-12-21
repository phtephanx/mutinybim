/**
 * A drawn plan area as convex pieces, for clash tests and mesh caps.
 *
 * The separating-axis and distance tests (`convex.ts`) read convex pieces
 * only, so an area with a cut-out corner or an opening is split rather than
 * hulled: a hull fills the cut-out and the opening with material that is not
 * there. The area is what is inside the outline and inside no hole.
 *
 * The split is the trapezoid map of the rings: a level cut line through each
 * corner, kept only between the two edges that corner can see. A piece is
 * the stretch between the same two edges from one cut line to the next one
 * that touches it, so it is a trapezoid with two level sides (convex), and
 * there are at most a few pieces per corner: an L is two, a rectangle with a
 * rectangular opening is four.
 *
 * Cost: sorting the corners, then one pass per cut line over the edges that
 * cross it. An edge is looked at once per cut line it spans, so a footprint
 * whose long edges pass many corners costs corners times those edges to
 * build; the piece count, which is what every clash test pays, stays linear.
 * The clash index builds pieces only for candidates and caches them (`IndexState`).
 */

export interface PlanPoint {
  readonly x: number;
  readonly y: number;
}

/** Signed area, positive counter-clockwise. Work from one corner so survey
 * coordinates never bury a small profile in the differences of large products. */
export function signedPolygonArea(points: readonly PlanPoint[]): number {
  const origin = points[0];
  if (!origin) return 0;
  let twice = 0;
  for (let i = 2; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    twice += (a.x - origin.x) * (b.y - origin.y) - (a.y - origin.y) * (b.x - origin.x);
  }
  return twice / 2;
}

/** Area shared by two convex polygons (Sutherland-Hodgman clip of one by the other). */
export function convexIntersectionArea(subject: readonly PlanPoint[], clip: readonly PlanPoint[]): number {
  if (subject.length < 3 || clip.length < 3) return 0;
  const sign = Math.sign(signedPolygonArea(clip));
  if (!sign) return 0;
  let out: PlanPoint[] = [...subject];
  for (let i = 0; i < clip.length && out.length > 0; i++) {
    const a = clip[i];
    const b = clip[(i + 1) % clip.length];
    if (!a || !b) throw new RangeError("Missing vertex in clipping polygon.");
    const side = (p: PlanPoint) => sign * ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
    const input = out;
    out = [];
    for (let j = 0; j < input.length; j++) {
      const p = input[j];
      const q = input[(j + 1) % input.length];
      if (!p || !q) throw new RangeError("Missing vertex in subject polygon.");
      const sp = side(p);
      const sq = side(q);
      if (sp >= 0) out.push(p);
      if ((sp >= 0) !== (sq >= 0)) {
        const t = sp / (sp - sq);
        out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
      }
    }
  }
  return Math.abs(signedPolygonArea(out));
}

/** Cut lines closer than this are one line (mm): no sliver pieces from corners that differ by rounding. */
const SAME_LINE_MM = 1e-6;

export interface Edge {
  /** Lower end. */
  readonly x0: number;
  readonly y0: number;
  /** Upper end. */
  readonly x1: number;
  readonly y1: number;
  /** Index of the ring, or of the footprint when sweeping several areas. */
  readonly ring: number;
  /** Its x where the current band's middle line crosses it. */
  mid: number;
}

/** A piece still growing upward: the two edges it lies between and where it started. */
interface Open {
  readonly left: Edge;
  readonly right: Edge;
  readonly from: number;
}

export const xAt = (e: Edge, y: number): number => (y <= e.y0 ? e.x0 : y >= e.y1 ? e.x1 : e.x0 + ((e.x1 - e.x0) * (y - e.y0)) / (e.y1 - e.y0));

export function ringEdges(ring: readonly PlanPoint[], index: number, out: Edge[], minHeight = SAME_LINE_MM): void {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i] as PlanPoint;
    const b = ring[(i + 1) % ring.length] as PlanPoint;
    // A level edge bounds no band from the side; the edges that meet it do.
    if (Math.abs(a.y - b.y) <= minHeight) continue;
    out.push(a.y < b.y ? { x0: a.x, y0: a.y, x1: b.x, y1: b.y, ring: index, mid: 0 } : { x0: b.x, y0: b.y, x1: a.x, y1: a.y, ring: index, mid: 0 });
  }
}

/** True when the ring turns one way only (a rectangle, a regular polygon): it is its own hull. */
export function isConvexRing(ring: readonly PlanPoint[]): boolean {
  let sign = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i] as PlanPoint;
    const b = ring[(i + 1) % ring.length] as PlanPoint;
    const c = ring[(i + 2) % ring.length] as PlanPoint;
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) <= 1e-9) continue;
    if (sign === 0) sign = Math.sign(cross);
    else if (Math.sign(cross) !== sign) return false;
  }
  return true;
}

/**
 * The area inside `outline` and outside every hole, as convex plan pieces
 * (counter-clockwise trapezoids) that cover it once. Either winding works.
 * Rings must be simple. A hosted void may cross the outline or another
 * void. Split at those intersections so edge order stays fixed in each band.
 */
export function areaConvexPieces(outline: readonly PlanPoint[], holes: ReadonlyArray<readonly PlanPoint[]> = []): PlanPoint[][] {
  if (outline.length < 3) return [];
  const edges: Edge[] = [];
  ringEdges(outline, 0, edges);
  let ringCount = 1;
  for (const hole of holes) if (hole.length >= 3) ringEdges(hole, ringCount++, edges);
  if (edges.length < 2) return [];
  edges.sort((a, b) => a.y0 - b.y0);

  const lines: number[] = [];
  for (const e of edges) lines.push(e.y0, e.y1);
  lines.sort((a, b) => a - b);

  const pieces: PlanPoint[][] = [];
  const close = (o: Open, top: number): void => {
    // Clamped so the piece stays convex even where a broken ring's edges cross inside a band.
    const l0 = xAt(o.left, o.from);
    const r0 = Math.max(l0, xAt(o.right, o.from));
    const l1 = xAt(o.left, top);
    const r1 = Math.max(l1, xAt(o.right, top));
    const piece: PlanPoint[] = [{ x: l0, y: o.from }];
    if (r0 - l0 > SAME_LINE_MM) piece.push({ x: r0, y: o.from });
    piece.push({ x: r1, y: top });
    if (r1 - l1 > SAME_LINE_MM) piece.push({ x: l1, y: top });
    if (piece.length >= 3) pieces.push(piece);
  };

  const active: Edge[] = [];
  /** The pieces that reach the current cut line, by their left edge (an edge is the left side of one piece at most). */
  let open = new Map<Edge, Open>();
  let next = 0;
  const inHole = new Uint8Array(ringCount);
  let y = lines[0] as number;
  for (let li = 1; li < lines.length; li++) {
    let top = lines[li] as number;
    if (top - y <= SAME_LINE_MM) continue;
    // The edges that cross this band: drop those that ended at or below its floor, take those that start there.
    let kept = 0;
    for (const e of active) if (e.y1 > y + SAME_LINE_MM) active[kept++] = e;
    active.length = kept;
    while (next < edges.length && (edges[next] as Edge).y0 <= y + SAME_LINE_MM) {
      const e = edges[next++] as Edge;
      if (e.y1 > y + SAME_LINE_MM) active.push(e);
    }
    // Only neighbours in the order just above y can be the first pair to
    // cross. Revisit the original band end until no crossing remains.
    if (ringCount > 1 && active.length > 2) {
      active.sort((a, b) => {
        const dx = xAt(a, y) - xAt(b, y);
        return Math.abs(dx) <= SAME_LINE_MM ? xAt(a, top) - xAt(b, top) : dx;
      });
      let end = top;
      for (let i = 1; i < active.length; i++) {
        const a = active[i - 1]!;
        const b = active[i]!;
        if (a.ring === b.ring) continue;
        const gap = xAt(b, y) - xAt(a, y);
        const over = xAt(a, top) - xAt(b, top);
        if (gap <= SAME_LINE_MM || over <= SAME_LINE_MM) continue;
        const cross = y + (top - y) * (gap / (gap + over));
        if (cross - y > SAME_LINE_MM) end = Math.min(end, cross);
      }
      if (top - end > SAME_LINE_MM) {
        top = end;
        li--;
      }
    }
    const mid = (y + top) / 2;
    for (const e of active) e.mid = xAt(e, mid);
    active.sort((a, b) => a.mid - b.mid);

    // Left to right along the middle line: solid where inside the outline and inside no hole.
    // A closed ring crosses the line an even number of times, so `inHole` is all zero again at the end.
    const still = new Map<Edge, Open>();
    let inOutline = false;
    let holesOver = 0;
    let left: Edge | null = null;
    for (const e of active) {
      if (e.ring === 0) inOutline = !inOutline;
      else {
        inHole[e.ring] = inHole[e.ring] === 1 ? 0 : 1;
        holesOver += inHole[e.ring] === 1 ? 1 : -1;
      }
      const solid = inOutline && holesOver === 0;
      if (solid && !left) left = e;
      else if (!solid && left) {
        // The same two edges as the band below: the piece carries on. Otherwise a new one starts here.
        const below = open.get(left);
        still.set(left, below && below.right === e ? below : { left, right: e, from: y });
        left = null;
      }
    }
    for (const o of open.values()) if (still.get(o.left) !== o) close(o, y);
    open = still;
    y = top;
  }
  for (const o of open.values()) close(o, y);
  return pieces;
}

/** A simple outline extruded over an increasing interval along a common vertical axis. */
export interface PlanPrism {
  readonly outline: readonly PlanPoint[];
  readonly fromMm: number;
  readonly toMm: number;
}

/**
 * Keep the portions of a prism outside the union of all cutters. Split only at
 * actual changes of depth, then subtract all active outlines in the same pass
 * so an intersection is removed once, independent of cutter order.
 */
export function subtractPlanPrisms(host: PlanPrism, cutters: readonly PlanPrism[]): PlanPrism[] {
  const spans = cutters.filter((c) => c.fromMm < c.toMm && c.fromMm < host.toMm && c.toMm > host.fromMm);
  const breaks = new Set([host.fromMm, host.toMm]);
  for (const c of spans) {
    breaks.add(Math.max(host.fromMm, c.fromMm));
    breaks.add(Math.min(host.toMm, c.toMm));
  }
  const levels = [...breaks].sort((a, b) => a - b);
  const out: PlanPrism[] = [];
  for (const [i, toMm] of levels.entries()) {
    const fromMm = levels[i - 1];
    if (fromMm === undefined) continue;
    const holes = spans.filter((c) => c.fromMm < toMm && c.toMm > fromMm).map((c) => c.outline);
    for (const outline of areaConvexPieces(host.outline, holes)) out.push({ outline, fromMm, toMm });
  }
  return out;
}
