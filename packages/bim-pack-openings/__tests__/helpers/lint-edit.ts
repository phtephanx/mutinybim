import { lintEdit, type LintBlock, type LintEditInput, type LintEngine } from "@permitzip/bim-lint";

/** A finding comparison needs a completed pass even if the runner pauses.
 * Deadline and performance tests call lintEdit directly with their own budgets. */
export function completeLintEdit(engine: LintEngine, input: Omit<LintEditInput, "budgetMs">): LintBlock {
  return lintEdit(engine, { ...input, budgetMs: Number.POSITIVE_INFINITY });
}
