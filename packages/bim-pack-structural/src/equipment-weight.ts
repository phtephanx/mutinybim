// SPDX-License-Identifier: Apache-2.0
import { asQuantity, measure, STANDARD_GRAVITY, type Measure } from "@permitzip/bim-units";

export interface EquipmentWeightInput {
  /** Operating mass. Exclude items counted below. */
  readonly base: Measure | null;
  /** Additional masses. Supply explicit zero only for confirmed exclusions. */
  readonly curb: Measure | null;
  readonly accessories: Measure | null;
  /** Uniform depth over actual filled area after openings and voids. */
  readonly fill: "none" | {
    readonly netArea: Measure | null;
    readonly depth: Measure | null;
    readonly density: Measure | null;
  } | null;
}

export interface EquipmentWeightResult {
  readonly status: "hold" | "weight_only";
  readonly missing: readonly string[];
  readonly base: Measure | null;
  readonly curb: Measure | null;
  readonly accessories: Measure | null;
  readonly fillVolume: Measure | null;
  readonly fillMass: Measure | null;
  readonly totalMass: Measure | null;
  readonly gravityForce: Measure | null;
}

/**
 * Unfactored weight by mass balance. V = A_net h, m_fill = ρV and W = mg
 * using the same standard gravity as frameOf. No load assignment, reactions
 * or support check. A complete mass is only an input to those separate steps.
 */
export function equipmentWeight(input: EquipmentWeightInput): EquipmentWeightResult {
  const missing: string[] = [];
  function read(name: string, value: Measure | null, kind: "mass" | "area" | "length" | "density", allowZero = false) {
    if (value == null) {
      missing.push(name);
      return null;
    }
    const si = asQuantity(value, kind);
    if (!Number.isFinite(si) || si < 0 || (!allowZero && si === 0)) {
      throw new Error(`Supply a finite ${allowZero ? "nonnegative" : "positive"} ${name} or use null for unknown.`);
    }
    return value;
  }

  const base = read("base", input.base, "mass");
  const curb = read("curb", input.curb, "mass", true);
  const accessories = read("accessories", input.accessories, "mass", true);
  let fillVolume: Measure | null = null;
  let fillMass: Measure | null = null;
  if (input.fill === "none") {
    fillVolume = measure("volume", 0, "m3");
    fillMass = measure("mass", 0, "kg");
  } else if (input.fill == null) {
    missing.push("fill");
  } else {
    const area = read("fill.netArea", input.fill.netArea, "area");
    const depth = read("fill.depth", input.fill.depth, "length");
    const density = read("fill.density", input.fill.density, "density");
    if (area && depth) fillVolume = measure("volume", area.value * depth.value, "m3");
    if (fillVolume && density) fillMass = measure("mass", fillVolume.value * density.value, "kg");
  }
  const totalMass = base && curb && accessories && fillMass
    ? measure("mass", base.value + curb.value + accessories.value + fillMass.value, "kg")
    : null;
  const gravityForce = totalMass ? measure("force", totalMass.value * STANDARD_GRAVITY, "N") : null;
  return { status: totalMass ? "weight_only" : "hold", missing, base, curb, accessories, fillVolume, fillMass, totalMass, gravityForce };
}
