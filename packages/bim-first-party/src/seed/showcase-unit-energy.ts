// SPDX-License-Identifier: Apache-2.0
import { asElementId, type Command, type ModelState } from "@permitzip/bim-kernel";
import { compileModelToEpJson, unitAirStatesCommands, type UnitAirStatesResult } from "@permitzip/bim-pack-thermal";
import { RECORDED_UNIT_ENERGY } from "./showcase-unit-energy.recorded";

/**
 * The air states of RTU-1 (BA-105) and RTU-81 (BA-205) from EnergyPlus, saved in the model the way
 * a run with its results saved leaves them. The Showcase is built without
 * EnergyPlus, so the numbers are from a recorded run of this same model. The
 * energyplus-smoke test runs the real program and fails when the recording no
 * longer matches; run it with RECORD_SHOWCASE_ENERGY=1 to record again.
 */
export const RECORDED_UNITS: readonly string[] = ["RTU-1", "RTU-81"];

/** Add at the end of the build: a change after it puts the results out of date. */
export function showcaseUnitEnergy(model: ModelState): readonly Command[] {
  const { engineVersion, ranAt, units } = RECORDED_UNIT_ENERGY;
  const { watchedElementIds } = compileModelToEpJson(model, { hvacMode: "auto" });
  const unitAirStates = units.map((u) => ({ ...u, equipmentId: asElementId(u.equipmentId) })) as readonly UnitAirStatesResult[];
  return unitAirStatesCommands(model, { status: "succeeded", engineVersion, watchedElementIds, unitAirStates }, { ranAt });
}
