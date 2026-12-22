// SPDX-License-Identifier: Apache-2.0
import type { LinkedPointSample } from "@permitzip/bim-script";

export type Probe = Pick<LinkedPointSample, "xMm" | "yMm">;
export type Column = { hits: Pick<LinkedPointSample["hits"][number], "globalId" | "ifcClass" | "zMm">[]; partial: boolean };

/** Vertical lines against indexed, world-mm fragment triangles. Keep each
 * occurrence separate, including coincident faces from different elements. */
export class Elevations {
  readonly columns: Column[];
  // Fragment ids distinguish separate occurrences even in a file that repeats a GlobalId.
  // Index only accepted hits, and keep the worker-local ids out of the public readback.
  private readonly byOccurrence: Map<number, Column["hits"][number]>[];
  private remaining = 1_000_000;

  constructor(private readonly points: readonly Probe[]) {
    this.byOccurrence = points.map(() => new Map<number, Column["hits"][number]>());
    this.columns = points.map(() => ({ hits: [], partial: false }));
  }

  incomplete() {
    for (const column of this.columns) column.partial = true;
  }

  add(localId: number, globalId: string, ifcClass: string, xyz: Float64Array, indices?: ArrayLike<number>) {
    const n = indices?.length ?? xyz.length / 3;
    if (!n || xyz.length % 3 || n % 3 || (this.remaining -= n / 3) < 0) return this.incomplete();
    for (let i = 0; i < n; i += 3) {
      const a = (indices?.[i] ?? i) * 3, b = (indices?.[i + 1] ?? i + 1) * 3, c = (indices?.[i + 2] ?? i + 2) * 3;
      const x = xyz[a]!, y = xyz[a + 1]!, z = xyz[a + 2]!;
      const bx = xyz[b]! - x, by = xyz[b + 1]! - y, cx = xyz[c]! - x, cy = xyz[c + 1]! - y;
      const det = bx * cy - cx * by;
      if (!Number.isFinite(det) || !Number.isFinite(z + xyz[b + 2]! + xyz[c + 2]!)) return this.incomplete();
      if (Math.abs(det) < 1e-9) continue; // Vertical faces have no elevation over a plan area.
      for (let j = 0; j < this.points.length; j++) {
        const { xMm, yMm } = this.points[j]!;
        const u = ((xMm - x) * cy - (yMm - y) * cx) / det;
        const v = (bx * (yMm - y) - by * (xMm - x)) / det;
        if (!(u >= -1e-9 && v >= -1e-9 && u + v <= 1 + 1e-9)) continue;
        const elevation = z + u * (xyz[b + 2]! - z) + v * (xyz[c + 2]! - z);
        const column = this.columns[j]!;
        let hit = this.byOccurrence[j]!.get(localId);
        if (!hit) {
          if (column.hits.length >= 16) { column.partial = true; continue; }
          hit = { globalId, ifcClass, zMm: [] };
          this.byOccurrence[j]!.set(localId, hit);
          column.hits.push(hit);
        }
        // Both triangles sharing an edge can return the same intersection.
        if (hit.zMm.some(existing => Math.abs(existing - elevation) < 0.01)) continue;
        if (hit.zMm.length >= 8) { column.partial = true; continue; }
        hit.zMm.push(elevation);
        hit.zMm.sort((l, r) => l - r);
      }
    }
  }
}
