// SPDX-License-Identifier: Apache-2.0
import type { Command } from "@permitzip/bim-kernel";
import { measureIn, type Measure } from "@permitzip/bim-units";

/** A drawing instruction only. The two bar sets are centered independently. */
export interface RebarMatSpec {
  readonly at: { readonly x: Measure; readonly y: Measure };
  readonly xLength: Measure;
  readonly yLength: Measure;
  readonly xCount: number;
  readonly yCount: number;
  readonly spacing: Measure;
  readonly diameter: Measure;
  readonly bottomCenter: Measure;
  readonly clearGap: Measure;
  readonly lower: "x" | "y";
  readonly mark: string;
}

function length(value: Measure, key: string): number {
  if (value?.kind !== "length") throw new Error(`rebarMat: use a length with units for ${key}.`);
  const mm = measureIn(value, "mm");
  if (!Number.isFinite(mm)) throw new Error(`rebarMat: ${key} must be finite.`);
  return mm;
}

/** Produce all commands after validating both sets. Each bar is an individual structural component. */
export function straightBarMat(levelId: string, spec: RebarMatSpec, id: (suffix: string) => string): Extract<Command, { type: "create_element" }>[] {
  const { xCount, yCount, lower, mark } = spec;
  if (typeof mark !== "string" || !mark.trim()) throw new Error("rebarMat: give a mark for this mat.");
  if (lower !== "x" && lower !== "y") throw new Error("rebarMat: identify the lower bar set as x or y.");
  if (![xCount, yCount].every(n => Number.isSafeInteger(n) && n > 0) || xCount + yCount > 500) {
    throw new Error("rebarMat: use positive whole counts with at most 500 bars per call.");
  }
  const x = length(spec.at?.x, "at.x"), y = length(spec.at?.y, "at.y");
  const xLength = length(spec.xLength, "xLength"), yLength = length(spec.yLength, "yLength");
  const diameter = length(spec.diameter, "diameter"), pitch = length(spec.spacing, "spacing");
  const z = length(spec.bottomCenter, "bottomCenter"), gap = length(spec.clearGap, "clearGap");
  if (diameter <= 0 || pitch < diameter || gap < 0) throw new Error("rebarMat: give a positive diameter, spacing at least the diameter and a nonnegative clearGap.");
  if (xLength < (yCount - 1) * pitch + diameter - 1e-6 || yLength < (xCount - 1) * pitch + diameter - 1e-6 || xLength <= 0 || yLength <= 0) {
    throw new Error("rebarMat: the outer bars extend beyond the specified cut lengths. Check the counts and spacing.");
  }
  const rows: Extract<Command, { type: "create_element" }>[] = [];
  for (const axis of ["x", "y"] as const) {
    const alongX = axis === "x", count = alongX ? xCount : yCount;
    for (let i = 0; i < count; i++) {
      const offset = (i - (count - 1) / 2) * pitch;
      const suffix = `${axis}-${i + 1}`;
      rows.push({
        type: "create_element", levelId, elementId: id(suffix), kind: "component", category: "rebar", classId: "struct.rebar",
        placement: { kind: "point", position: { x: alongX ? x : x + offset, y: alongX ? y + offset : y }, rotationDeg: alongX ? 0 : 90 },
        size: { widthMm: alongX ? xLength : yLength, depthMm: diameter },
        baseOffsetMm: lower === axis ? z : z + diameter + gap,
        values: { mark: `${mark}-${suffix}` },
      });
    }
  }
  return rows;
}
