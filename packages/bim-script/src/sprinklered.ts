// SPDX-License-Identifier: Apache-2.0
import { sprinkleredEvidence, type SprinkleredReport } from "@permitzip/bim-pack-architecture";
import type { ScriptContext } from "./context";
import { ScriptReadError, sliceHoldsAll } from "./slice";
import { onWorking, sliceOf } from "./working";

export function readSprinklered(ctx: ScriptContext, notes: readonly string[] = []): SprinkleredReport {
  const slice = sliceOf(ctx);
  if (!slice || !sliceHoldsAll(slice, "determination")) {
    throw new ScriptReadError('Include "determination" in reads.kinds to check the model sprinklered flag.');
  }
  return onWorking(ctx, "checks.sprinklered", (model) => sprinkleredEvidence(model, notes));
}
