// SPDX-License-Identifier: Apache-2.0

import type { Vec3 } from "@permitzip/bim-kernel";

/** A side of a sub-surface moved by more than this (mm) counts as cut to fit. */
const FIT_TOL_MM = 1;
/** A sub-surface farther than this (mm) from its base surface's plane is left as it is. */
const PLANE_TOL_MM = 5;

/** The part of a door or window that EnergyPlus can take on its base surface. */
export type SubSurfaceFit =
  | { readonly kind: "inside"; readonly verticesMm: readonly Vec3[] }
  | { readonly kind: "clipped"; readonly verticesMm: readonly Vec3[]; readonly areaM2: number }
  | { readonly kind: "outside" };

interface UZ {
  readonly u: number;
  readonly z: number;
}

/** Lowest top and highest bottom of a wall face over [lo, hi]: where a vertical line meets its outline. */
function verticalBand(base: readonly UZ[], lo: number, hi: number): { readonly bottom: number; readonly top: number } | null {
  const stations = [lo, hi, ...base.map((p) => p.u).filter((u) => u > lo && u < hi)];
  let bottom = -Infinity;
  let top = Infinity;
  for (const u of stations) {
    let zMin = Infinity;
    let zMax = -Infinity;
    for (let i = 0; i < base.length; i++) {
      const p = base[i]!;
      const q = base[(i + 1) % base.length]!;
      const uLo = Math.min(p.u, q.u);
      const uHi = Math.max(p.u, q.u);
      if (u < uLo - FIT_TOL_MM / 10 || u > uHi + FIT_TOL_MM / 10) continue;
      if (uHi - uLo < 1e-6) {
        zMin = Math.min(zMin, p.z, q.z);
        zMax = Math.max(zMax, p.z, q.z);
        continue;
      }
      const t = Math.max(0, Math.min(1, (u - p.u) / (q.u - p.u)));
      const z = p.z + (q.z - p.z) * t;
      zMin = Math.min(zMin, z);
      zMax = Math.max(zMax, z);
    }
    if (zMin > zMax) return null;
    bottom = Math.max(bottom, zMin);
    top = Math.min(top, zMax);
  }
  return { bottom, top };
}

/**
 * Fit a rectangular door or window to its vertical base wall surface, which
 * EnergyPlus requires to contain it. The rectangle (sill along the wall, then
 * head) is cut to the widest band of the wall it can fill: its ends to the
 * wall's ends, its head to the lowest point of the wall's top over its width
 * (a room's ceiling, a sloped roof), its sill to the highest point of the
 * bottom. Vertex order, and so the outward winding, is kept.
 *
 * Returns `inside` when it already fits (within 1 mm), `clipped` with the new
 * vertices and area, or `outside` when no part of it is on the surface. A
 * sub-surface that is not a vertical rectangle in the base's plane, or a base
 * that is not a vertical wall, is returned `inside` as it is.
 */
export function fitSubSurfaceToBase(baseMm: readonly Vec3[], subMm: readonly Vec3[]): SubSurfaceFit {
  const asIs: SubSurfaceFit = { kind: "inside", verticesMm: subMm };
  if (subMm.length !== 4 || baseMm.length < 3) return asIs;
  const [s0, s1, s2, s3] = subMm as readonly [Vec3, Vec3, Vec3, Vec3];
  const dx = s1[0] - s0[0];
  const dy = s1[1] - s0[1];
  const width = Math.hypot(dx, dy);
  if (width < FIT_TOL_MM) return asIs;
  const ax = dx / width;
  const ay = dy / width;
  // A vertical rectangle: sill s0 -> s1 level, head s2 / s3 straight above them.
  const isRect =
    Math.abs(s1[2] - s0[2]) < FIT_TOL_MM &&
    Math.abs(s2[2] - s3[2]) < FIT_TOL_MM &&
    Math.hypot(s2[0] - s1[0], s2[1] - s1[1]) < FIT_TOL_MM &&
    Math.hypot(s3[0] - s0[0], s3[1] - s0[1]) < FIT_TOL_MM;
  if (!isRect) return asIs;
  // The base must be a vertical face in the same plane: every vertex on the sill's line in plan.
  for (const p of baseMm) {
    if (Math.abs(-(p[0] - s0[0]) * ay + (p[1] - s0[1]) * ax) > PLANE_TOL_MM) return asIs;
  }
  const base: UZ[] = baseMm.map((p) => ({ u: (p[0] - s0[0]) * ax + (p[1] - s0[1]) * ay, z: p[2] }));
  const bMin = Math.min(...base.map((p) => p.u));
  const bMax = Math.max(...base.map((p) => p.u));
  if (bMax - bMin < FIT_TOL_MM) return asIs;

  const zSill = Math.min(s0[2], s2[2]);
  const zHead = Math.max(s0[2], s2[2]);
  const lo = Math.max(0, bMin);
  const hi = Math.min(width, bMax);
  if (hi - lo < FIT_TOL_MM) return { kind: "outside" };
  const band = verticalBand(base, lo, hi);
  if (!band) return { kind: "outside" };
  const sill = Math.max(zSill, band.bottom);
  const head = Math.min(zHead, band.top);
  if (head - sill < FIT_TOL_MM) return { kind: "outside" };
  if (lo < FIT_TOL_MM && hi > width - FIT_TOL_MM && sill - zSill < FIT_TOL_MM && zHead - head < FIT_TOL_MM) return asIs;

  const at = (u: number, z: number): Vec3 => [s0[0] + ax * u, s0[1] + ay * u, z];
  return {
    kind: "clipped",
    verticesMm: [at(lo, sill), at(hi, sill), at(hi, head), at(lo, head)],
    areaM2: ((hi - lo) * (head - sill)) / 1e6,
  };
}
