import type { Vec2 } from "../types";

/**
 * Caps of upright prisms with openings: a floor slab with a stair hole, a
 * ceiling round an atrium. The holes are bridged into the outline, then the
 * one ring is ear-clipped, so every triangle corner is a corner of the
 * outline or of a hole. The mesh export and printed 3D views build their
 * floors and ceilings from these, so the two agree. Plan millimetres.
 */

/** Signed area, positive counter-clockwise. */
export function signedArea2(points: readonly Vec2[]): number {
  let s = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i] as Vec2;
    const b = points[(i + 1) % points.length] as Vec2;
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

const cross2 = (o: Vec2, a: Vec2, b: Vec2): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/** Drop repeated points and a closing point equal to the first. */
export function cleanRing2(points: readonly Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 1e-6) out.push(p);
  }
  const first = out[0];
  const last = out[out.length - 1];
  if (out.length > 1 && first && last && Math.hypot(first.x - last.x, first.y - last.y) <= 1e-6) out.pop();
  return out;
}

function inTriangle2(p: Vec2, a: Vec2, b: Vec2, c: Vec2): boolean {
  return cross2(a, b, p) >= -1e-9 && cross2(b, c, p) >= -1e-9 && cross2(c, a, p) >= -1e-9;
}

/** Merge interior holes into an outer CCW ring via visible bridge edges (Eberly method). */
export function mergeHolesIntoRing(outerRaw: readonly Vec2[], holesRaw: readonly (readonly Vec2[])[]): Vec2[] {
  let outer = cleanRing2(outerRaw);
  if (outer.length < 3) return [];
  if (signedArea2(outer) < 0) outer = [...outer].reverse();

  const holes: Vec2[][] = [];
  for (const raw of holesRaw) {
    let h = cleanRing2(raw);
    if (h.length < 3) continue;
    if (signedArea2(h) > 0) h = [...h].reverse(); // CW hole
    holes.push(h);
  }
  if (holes.length === 0) return outer;

  // Sort holes by rightmost X descending so each bridge only crosses previously unprocessed holes' exteriors.
  const ranked = holes
    .map((h) => {
      let maxIdx = 0;
      for (let i = 1; i < h.length; i++) {
        if ((h[i] as Vec2).x > (h[maxIdx] as Vec2).x) maxIdx = i;
      }
      return { h, maxIdx, maxX: (h[maxIdx] as Vec2).x };
    })
    .sort((a, b) => b.maxX - a.maxX);

  for (const { h, maxIdx } of ranked) {
    const m = h[maxIdx] as Vec2;
    // Shoot ray +X from m to find closest intersection with outer ring edges.
    let bestT = Infinity;
    let bestEdge = -1;
    let bestPt: Vec2 | null = null;
    for (let i = 0; i < outer.length; i++) {
      const a = outer[i] as Vec2;
      const b = outer[(i + 1) % outer.length] as Vec2;
      if ((a.y <= m.y && b.y > m.y) || (b.y <= m.y && a.y > m.y)) {
        const t = (m.y - a.y) / (b.y - a.y);
        const ix = a.x + t * (b.x - a.x);
        if (ix >= m.x - 1e-9 && ix - m.x < bestT) {
          bestT = ix - m.x;
          bestEdge = i;
          bestPt = { x: ix, y: m.y };
        }
      }
    }
    if (bestEdge < 0 || !bestPt) continue;
    const e0 = outer[bestEdge] as Vec2;
    const e1 = outer[(bestEdge + 1) % outer.length] as Vec2;
    let bridgeIdx = e0.x >= e1.x ? bestEdge : (bestEdge + 1) % outer.length;
    const p = outer[bridgeIdx] as Vec2;
    // Check if any reflex vertex lies inside triangle (m, bestPt, p); if so pick the one minimizing angle to +X.
    let bestAngle = Infinity;
    let bestDist = Infinity;
    for (let i = 0; i < outer.length; i++) {
      if (i === bridgeIdx) continue;
      const q = outer[i] as Vec2;
      if (q.x < m.x - 1e-9) continue;
      const inside = inTriangle2(q, m, bestPt, p) || inTriangle2(q, m, p, bestPt);
      if (!inside) continue;
      const dx = q.x - m.x;
      const dy = q.y - m.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 1e-9) continue;
      const ang = Math.abs(Math.atan2(dy, dx));
      if (ang < bestAngle - 1e-9 || (Math.abs(ang - bestAngle) <= 1e-9 && dist < bestDist)) {
        bestAngle = ang;
        bestDist = dist;
        bridgeIdx = i;
      }
    }
    // Splice hole loop at bridgeIdx: outer[0..bridgeIdx], h[maxIdx..], h[..maxIdx], outer[bridgeIdx..]
    const rotatedHole: Vec2[] = [];
    for (let k = 0; k < h.length; k++) rotatedHole.push(h[(maxIdx + k) % h.length] as Vec2);
    rotatedHole.push(h[maxIdx] as Vec2);
    outer = [
      ...outer.slice(0, bridgeIdx + 1),
      ...rotatedHole,
      outer[bridgeIdx] as Vec2,
      ...outer.slice(bridgeIdx + 1),
    ];
  }
  return outer;
}

/** Triangles of a ring (one from `mergeHolesIntoRing` included) as index triples into it, counter-clockwise; ear clipping, falling back to a fan. */
export function triangulatePolygon2(points: readonly Vec2[]): number[] {
  const n = points.length;
  if (n < 3) return [];
  const ccw = signedArea2(points) >= 0;
  const ring = Array.from({ length: n }, (_, i) => (ccw ? i : n - 1 - i));
  const at = (i: number) => points[ring[i] as number] as Vec2;
  const out: number[] = [];
  let guard = n * n;
  while (ring.length > 3 && guard-- > 0) {
    let clipped = false;
    for (let i = 0; i < ring.length; i++) {
      const ia = (i + ring.length - 1) % ring.length;
      const ic = (i + 1) % ring.length;
      const a = at(ia);
      const b = at(i);
      const c = at(ic);
      if (cross2(a, b, c) <= 1e-9) continue;
      let blocked = false;
      for (let j = 0; j < ring.length && !blocked; j++) {
        if (j === ia || j === i || j === ic) continue;
        const q = at(j);
        if ((Math.abs(q.x - a.x) < 1e-9 && Math.abs(q.y - a.y) < 1e-9) || (Math.abs(q.x - b.x) < 1e-9 && Math.abs(q.y - b.y) < 1e-9) || (Math.abs(q.x - c.x) < 1e-9 && Math.abs(q.y - c.y) < 1e-9)) continue;
        blocked = inTriangle2(q, a, b, c);
      }
      if (blocked) continue;
      out.push(ring[ia] as number, ring[i] as number, ring[ic] as number);
      ring.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (ring.length === 3) {
    out.push(ring[0] as number, ring[1] as number, ring[2] as number);
    return out;
  }
  for (let i = 1; i + 1 < ring.length; i++) out.push(ring[0] as number, ring[i] as number, ring[i + 1] as number);
  return out;
}
