import { clip } from "./format";
import type { Finding } from "../types";
import type { RuleContext } from "./registry";

/** The `subject` of a finding that says its own check crashed, so nobody mistakes it for the problem the rule looks for. */
export const NOT_CHECKED = "not-checked";

/**
 * Report that a rule crashed on `elementId`, as a finding of that same rule:
 * returning without one reads as "nothing wrong here". It clears on the next
 * run that gets through. `what` finishes "… not checked" in plain words and
 * comes first, so a long error is what gets cut.
 */
export function emitNotChecked(ctx: RuleContext, rule: string, elementId: string, what: string, err: unknown): void {
  const message = err instanceof Error ? err.message : err;
  const why = typeof message === "string" ? message.replace(/\s+/g, " ").trim() : "";
  ctx.emit({
    rule,
    severity: "warning",
    elementIds: [elementId],
    subject: NOT_CHECKED,
    at: { level: "", x_ft: 0, y_ft: 0, z_ft: 0 },
    message: clip(`${what}. The check failed${why ? `: ${why}` : ""}`),
    fix: { tool: "bim_run_script", hint: "the check failed, not the drawing: run it again, and report it if it keeps failing" },
  });
}

export function isNotChecked(f: Pick<Finding, "subject">): boolean {
  return f.subject === NOT_CHECKED;
}

/** One sentence for a report that only counts findings: which check failed, and how many more did. Null when every check ran. */
export function notCheckedWords(findings: readonly Finding[]): string | null {
  const [first, ...more] = findings.filter(isNotChecked);
  if (!first) return null;
  return `${first.message}${/[.…]$/.test(first.message) ? "" : "."}${more.length > 0 ? ` ${more.length} more check${more.length === 1 ? "" : "s"} failed too.` : ""}`;
}
