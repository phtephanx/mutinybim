// SPDX-License-Identifier: Apache-2.0
import { floorFinishEntry, evaluateFloorFinishCoverage, type FloorFinishConfirmation, type FloorFinishCoverage, type FloorFinishCoverageSpec } from "@permitzip/bim-pack-architecture";
import type { ScriptContext } from "./context";
import { sliceHoldsAll } from "./slice";
import { onCompleteWorking, onUneditedInput } from "./working";

export type { FloorFinishCoverage, FloorFinishCoverageSpec };

export function floorFinishCoverage(ctx: ScriptContext, spec: FloorFinishCoverageSpec): FloorFinishCoverage {
  return onUneditedInput<FloorFinishCoverage>(ctx, "checks.floorFinishCoverage", (model, slice) => {
    if (!model || !slice) return { status: "not_verified", reason: "Run this check on the saved input before staging any edits." };
    if (!sliceHoldsAll(slice, "level")) return { status: "not_verified", reason: "Set reads.levels to true to compare the saved levels." };
    return evaluateFloorFinishCoverage(model, spec, kind => sliceHoldsAll(slice, kind));
  });
}

/** A manager's proposal. Only the reviewed, saved record activates the guard. */
export function confirmFloorFinishCoverage(ctx: ScriptContext, spec: FloorFinishConfirmation): void {
  const entry = onCompleteWorking(ctx, "checks.confirmFloorFinishCoverage", model => floorFinishEntry(model, spec));
  ctx.edit({ type: "save_catalog_entry", entry });
}
