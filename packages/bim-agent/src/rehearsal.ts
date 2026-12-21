// SPDX-License-Identifier: Apache-2.0
//
// A rehearsal for checks mode: the same script, on a throwaway in-memory copy of the model as it is now, through the
// same core tools (bim_check_output -> bim_run_script -> bim_apply_output). The copy is discarded; only its
// bim_apply_output answer, and so MutinyBIM's own verification of what landed there, comes back.

import { runScriptThroughCoreTools } from "@permitzip/bim-mcp/examples";
import type { ApplyRehearsal, ApplyReview } from "./approval";

/** A building model, as the core tools take one. */
export type BuildingModel = Parameters<typeof runScriptThroughCoreTools>[0];

export interface CopyRehearsalOptions {
  /** The checkout holding `packages/` (the local script runner bundles from it). */
  readonly repoRoot: string;
  /** The model the apply targets, as it is now; null when it can't be read. */
  readHead(review: ApplyReview): Promise<BuildingModel | null>;
}

export function rehearseOnCopy(options: CopyRehearsalOptions): ApplyRehearsal {
  return {
    async rehearse(review) {
      if (!review.script) return { failed: "the script is not known" };
      const head = await options.readHead(review);
      if (!head) return { failed: "the model could not be read" };
      const evidence = review.proposal.outputEvidence;
      if (!evidence?.outputHash || evidence.baseRevision !== head.revision || review.proposal.modelId !== head.modelId) {
        return { failed: "the proposal does not match the current model and revision" };
      }
      const run = await runScriptThroughCoreTools(head, review.script.source, {
        repoRoot: options.repoRoot, apply: true, rehearsalOutputHash: evidence.outputHash, ...(review.script.values ? { values: review.script.values } : {}),
      });
      if (run.stage !== "bim_apply_output" || !run.applied) {
        if (run.preview?.status === "previewed") return { failed: "the copy produced a different output or requested files or external analysis" };
        const said = run.stage === "bim_check_output" ? "the check found problems" : `the preview answered "${String(run.preview?.status ?? "nothing")}"`;
        return { failed: said };
      }
      return { applied: run.applied };
    },
  };
}
