// SPDX-License-Identifier: Apache-2.0
import { lengthText, measureFloorJunctionClearance, slabCutKinds, surfaceBoundPlacement, unitSystemOf, type UnitSystem } from "@permitzip/bim-kernel";
import { activePackSet } from "@permitzip/bim-kernel/packs";
import { clip, feet } from "../format";
import type { LintElementKind, RuleDef } from "../registry";
import { clearanceWitnesses, finePositiveLength, ROUND_OFF_MM } from "./junction-measurements";

const CLEARANCE = "wall-floor-junction-clearance";
type Witness = NonNullable<ReturnType<typeof measureFloorJunctionClearance>["low"]>;

function relativeHeight(mm: number, units: UnitSystem, fine: boolean): string {
  const zero = lengthText(0, units);
  if (Math.abs(mm) <= ROUND_OFF_MM) return zero;
  const rounded = lengthText(Math.abs(mm), units);
  const distance = fine || rounded === zero ? finePositiveLength(Math.abs(mm), units) : rounded;
  return `${distance} ${mm < 0 ? "below" : "above"}`;
}

function clearanceMessage(marker: Witness, other: Witness | null, offsetMm: number, face: string, units: UnitSystem): string {
  const intended = relativeHeight(offsetMm, units, false);
  const needsFine = (w: Witness) => relativeHeight(offsetMm - w.deltaMm, units, false) === intended;
  const fine = needsFine(marker) || (other !== null && needsFine(other));
  const planned = relativeHeight(offsetMm, units, fine);
  const observed = (w: Witness) => {
    // Delta compares the wall to the bound height. Subtract it from the saved offset to report physical clearance.
    const relative = relativeHeight(offsetMm - w.deltaMm, units, fine);
    const surface = Math.abs(offsetMm - w.deltaMm) <= ROUND_OFF_MM ? `from the slab ${face}` : `the slab ${face}`;
    const location = w.offAxis ? " at its edge," : " at";
    return `${relative} ${surface}${location} station ${lengthText(w.stationMm, units)}`;
  };
  const first = `Wall base is ${observed(marker)}`;
  const suffix = ` (planned ${planned}).`;
  if (!other) return first + suffix;
  const both = `${first} and ${observed(other)}${suffix}`;
  if (clip(both) === both) return both;
  return `${first}; also too ${other.deltaMm > 0 ? "low" : "high"} elsewhere${suffix}`;
}

export const wallFloorJunctionRules: readonly RuleDef[] = [{
  id: CLEARANCE, title: "A wall base differs from its intended slab height", version: 1,
  pack: "coordination", severity: "warning", scope: "element", kinds: ["wall"],
  get reads() {
    return activePackSet().memo("lint.wall-floor-junction.reads", () => ["slab", "level", ...slabCutKinds()] as LintElementKind[]);
  },
  run(ctx, wall) {
    if (wall.kind !== "wall") return;
    const binding = surfaceBoundPlacement(wall)?.baseSurface;
    if (binding?.to !== "floor" || !binding.elementId) return;
    const slab = ctx.model.elements[binding.elementId];
    if (slab?.kind !== "slab") return;

    const result = clearanceWitnesses(measureFloorJunctionClearance(ctx.model.elements, wall, slab), ctx.config.tolerance_in);
    if (!result) return;
    const { marker, witnesses } = result;
    const other = witnesses.find(w => w !== marker) ?? null;
    const message = clearanceMessage(marker, other, binding.offsetMm ?? 0, binding.face ?? "top", unitSystemOf(ctx.model));
    ctx.emit({
      rule: CLEARANCE, severity: "warning", elementIds: [wall.id, slab.id], message: clip(message),
      at: { level: ctx.levelNameOf(wall), x_ft: feet(marker.point.x, 5), y_ft: feet(marker.point.y, 5), z_ft: feet(marker.wallBaseMm, 5) },
    });
  },
}];
