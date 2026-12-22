// Plan coordinates and length tolerances use the same units. Side tolerances use squared units.
export interface PlanPt {
  readonly x: number;
  readonly y: number;
}

export interface PlanTri {
  readonly a: PlanPt;
  readonly b: PlanPt;
  readonly c: PlanPt;
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export interface ValuedPt extends PlanPt {
  /** Scalar carried by linear interpolation through clipping. */
  readonly h: number;
}

export function vertex(poly: readonly ValuedPt[], index: number): ValuedPt {
  const point = poly[index];
  if (!point) throw new RangeError("Expected a vertex on the clipped polygon.");
  return point;
}

export function leftOf(p: PlanPt, a: PlanPt, b: PlanPt): number {
  return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
}

export function makePlanTri(a: PlanPt, b: PlanPt, c: PlanPt): PlanTri {
  const signed = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
  const p = signed < 0 ? c : b;
  const q = signed < 0 ? b : c;
  return {
    a,
    b: p,
    c: q,
    minX: Math.min(a.x, p.x, q.x),
    minY: Math.min(a.y, p.y, q.y),
    maxX: Math.max(a.x, p.x, q.x),
    maxY: Math.max(a.y, p.y, q.y),
  };
}

function intersectEdgeValued(s: ValuedPt, e: ValuedPt, a: PlanPt, b: PlanPt): ValuedPt {
  const dx1 = e.x - s.x;
  const dy1 = e.y - s.y;
  const dx2 = b.x - a.x;
  const dy2 = b.y - a.y;
  const den = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(den) < 1e-18) return e;
  const t = Math.min(1, Math.max(0, ((a.x - s.x) * dy2 - (a.y - s.y) * dx2) / den));
  return { x: s.x + t * dx1, y: s.y + t * dy1, h: s.h + t * (e.h - s.h) };
}

export function cleanValuedPoly(poly: readonly ValuedPt[], lenEps: number): ValuedPt[] {
  const cleaned: ValuedPt[] = [];
  for (const p of poly) {
    const prev = cleaned[cleaned.length - 1];
    if (prev && Math.hypot(prev.x - p.x, prev.y - p.y) <= lenEps) continue;
    cleaned.push(p);
  }
  if (cleaned.length > 1) {
    const first = vertex(cleaned, 0);
    const last = vertex(cleaned, cleaned.length - 1);
    if (Math.hypot(first.x - last.x, first.y - last.y) <= lenEps) cleaned.pop();
  }
  return cleaned.length >= 3 ? cleaned : [];
}

/** Clip convex polygon `poly` against the half-plane on the left (or right when `invert = true`) of directed edge `a -> b`. */
function clipValuedHalfPlane(
  poly: readonly ValuedPt[],
  a: PlanPt,
  b: PlanPt,
  invert: boolean,
  sideEps: number,
  lenEps: number,
): ValuedPt[] {
  if (poly.length < 3) return [];
  const next: ValuedPt[] = [];
  const inside = (p: PlanPt): boolean => (invert ? leftOf(p, a, b) <= sideEps : leftOf(p, a, b) >= -sideEps);
  for (let i = 0; i < poly.length; i++) {
    const s = vertex(poly, i);
    const e = vertex(poly, (i + 1) % poly.length);
    const sIn = inside(s);
    const eIn = inside(e);
    if (eIn) {
      if (!sIn) next.push(intersectEdgeValued(s, e, a, b));
      next.push(e);
    } else if (sIn) {
      next.push(intersectEdgeValued(s, e, a, b));
    }
  }
  return cleanValuedPoly(next, lenEps);
}

/** Clip convex polygon `poly` to CCW triangle `clip`, returning the intersection polygon. */
export function clipValuedToTri(poly: readonly ValuedPt[], clip: PlanTri, sideEps: number, lenEps: number): ValuedPt[] {
  let cur: ValuedPt[] = [...poly];
  const edges: readonly [PlanPt, PlanPt][] = [
    [clip.a, clip.b],
    [clip.b, clip.c],
    [clip.c, clip.a],
  ];
  for (const [a, b] of edges) {
    cur = clipValuedHalfPlane(cur, a, b, false, sideEps, lenEps);
    if (cur.length < 3) return [];
  }
  return cur;
}

/** Exact partition of convex polygon `poly` into `(inside, outside[])` relative to CCW triangle `clip`. */
export function splitValuedByTri(
  poly: readonly ValuedPt[],
  clip: PlanTri,
  sideEps: number,
  lenEps: number,
): { readonly inside: ValuedPt[]; readonly outside: ValuedPt[][] } {
  let rem: ValuedPt[] = [...poly];
  const outside: ValuedPt[][] = [];
  const edges: readonly [PlanPt, PlanPt][] = [
    [clip.a, clip.b],
    [clip.b, clip.c],
    [clip.c, clip.a],
  ];
  for (const [a, b] of edges) {
    const outPiece = clipValuedHalfPlane(rem, a, b, true, sideEps, lenEps);
    if (outPiece.length >= 3) outside.push(outPiece);
    rem = clipValuedHalfPlane(rem, a, b, false, sideEps, lenEps);
    if (rem.length < 3) return { inside: [], outside };
  }
  return { inside: rem, outside };
}
