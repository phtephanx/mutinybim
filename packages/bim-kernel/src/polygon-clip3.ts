// SPDX-License-Identifier: Apache-2.0
import type { RunPoint } from "./routing/types";
import type { KeepPlane } from "./view3d";

export const side = (pl: KeepPlane, q: RunPoint) => pl.normal.x * q.x + pl.normal.y * q.y + pl.normal.z * q.z + pl.constant;
export const mix = (a: RunPoint, b: RunPoint, t: number): RunPoint => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });

/** Opposite signed distances weight the endpoints symmetrically. Dividing
 * last keeps an exact corner touch from rounding outside the next plane. */
export function planeCrossing(a: RunPoint, b: RunPoint, da: number, db: number): RunPoint {
  const span = da - db;
  return {
    x: (da * b.x - db * a.x) / span,
    y: (da * b.y - db * a.y) / span,
    z: (da * b.z - db * a.z) / span,
  };
}

/** A planar polygon clipped to the kept side of every plane (Sutherland–Hodgman in 3D). */
export function clipPolygon3(poly: readonly RunPoint[], planes: readonly KeepPlane[], toleranceMm = 1e-6): RunPoint[] {
  let out = [...poly];
  for (const pl of planes) {
    if (out.length === 0) break;
    const next: RunPoint[] = [];
    for (let i = 0; i < out.length; i++) {
      const a = out[i] as RunPoint;
      const b = out[(i + 1) % out.length] as RunPoint;
      const da = side(pl, a);
      const db = side(pl, b);
      if (da >= -toleranceMm) next.push(a);
      // A vertex kept only by tolerance is already emitted. Extrapolating
      // from two points on the same side could extend well past the edge.
      if ((da > 0 && db < -toleranceMm) || (db > 0 && da < -toleranceMm)) {
        next.push(planeCrossing(a, b, da, db));
      }
    }
    out = next;
  }
  return out;
}
