import type { Convex, P3 } from "@permitzip/bim-lint";

const { min, max, hypot } = Math;
const INF = Number.POSITIVE_INFINITY;

/** Closed distance interval (mm from the start) in which translating a solid touches
 * another convex solid. Fixed orientation only: the projection on each separating
 * axis moves linearly. Intersect those intervals, including contact at either end.
 * The caller supplies valid convex solids and a unit translation direction. */
export function slideContactInterval(a: Convex, b: Convex, d: P3, stroke: number): [number, number] | null {
  let lo = 0, hi = stroke;
  const ap = a.points, bp = b.points;
  // Shift the common origin before projection (models can have large site coordinates).
  const origin = ap[0]!;
  const ox = origin.x, oy = origin.y, oz = origin.z;
  const dx = d.x, dy = d.y, dz = d.z;
  const on = (nx: number, ny: number, nz: number): boolean => {
    const l = hypot(nx, ny, nz);
    if (l === 0) return true;
    const ax = nx / l, ay = ny / l, az = nz / l;
    // min and max as before (not <): NaN and −0 fold exactly as they always have.
    let amin = INF, amax = -INF;
    for (let i = 0; i < ap.length; i++) {
      const p = ap[i]!;
      const val = (p.x - ox) * ax + (p.y - oy) * ay + (p.z - oz) * az;
      amin = min(amin, val); amax = max(amax, val);
    }
    let bmin = INF, bmax = -INF;
    for (let i = 0; i < bp.length; i++) {
      const p = bp[i]!;
      const val = (p.x - ox) * ax + (p.y - oy) * ay + (p.z - oz) * az;
      bmin = min(bmin, val); bmax = max(bmax, val);
    }
    const v = dx * ax + dy * ay + dz * az;
    if (v === 0) return amax >= bmin && bmax >= amin;
    const u = (bmin - amax) / v, w = (bmax - amin) / v;
    lo = max(lo, min(u, w));
    hi = min(hi, max(u, w));
    return lo <= hi;
  };
  const an = a.normals, bn = b.normals, ae = a.edges, be = b.edges;
  for (let i = 0; i < an.length; i++) { const n = an[i]!; if (!on(n.x, n.y, n.z)) return null; }
  for (let i = 0; i < bn.length; i++) { const n = bn[i]!; if (!on(n.x, n.y, n.z)) return null; }
  for (let i = 0; i < ae.length; i++) {
    const u = ae[i]!;
    for (let j = 0; j < be.length; j++) {
      const v = be[j]!;
      if (!on(u.y * v.z - u.z * v.y, u.z * v.x - u.x * v.z, u.x * v.y - u.y * v.x)) return null;
    }
  }
  return [lo, hi];
}
