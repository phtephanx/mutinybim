import { LintEngine, activeLintRules, effectiveLintConfig, inspectLintRules, isNotChecked, readLintConfig, type Finding, type RuleDef, type Ruleset, type Severity } from "@permitzip/bim-lint";
import type { ModelState } from "@permitzip/bim-kernel";
import { jsonBytes } from "./output";

export interface GroupedLintOptions {
  readonly ruleset?: Ruleset;
  readonly skipRules?: readonly string[];
}

export interface LintFindingSample {
  readonly id: string;
  readonly severity: Severity;
  readonly elements: readonly string[];
  readonly message: string;
}

export interface LintFindingGroup {
  readonly rule: string;
  readonly level: string;
  readonly count: number;
  readonly bySeverity: Readonly<Record<Severity, number>>;
  readonly sample?: LintFindingSample;
}

export type LintRuleCheck =
  | { readonly rule: string; readonly status: "checked"; readonly subjects: number }
  | { readonly rule: string; readonly status: "skipped"; readonly reason: "disabled" | "outside_ruleset" | "no_targets" }
  | { readonly rule: string; readonly status: "unsupported"; readonly reason: string };

export interface GroupedLintReport {
  readonly ruleset: Ruleset;
  readonly modelCoverage: "complete_native_model" | "script_slice_only";
  readonly linkedModels: "excluded";
  readonly total: number;
  readonly groups: readonly LintFindingGroup[];
  readonly omittedGroups: number;
  /** Findings in the omitted groups. Counts on shown groups include their entire group, not only the sample. */
  readonly omittedFindings: number;
  readonly coverage: {
    readonly checked: number;
    readonly skipped: number;
    readonly unsupported: number;
    readonly rules: readonly LintRuleCheck[];
    readonly omittedRules: number;
  };
}

/** Leave ample room below the script report's 16 KiB limit, including its wrapper and label. */
const GROUP_BYTES = 7_000;
const COVERAGE_BYTES = 4_000;
const SAMPLE_BYTES = 1_000;
const MAX_GROUPS = 16;
const MAX_RULE_DETAILS = 30;

/** Keep exact stable IDs, never truncated ones. Unusually large rows can be left out instead. */
function bounded<T>(items: Iterable<T>, limit: number, maxBytes: number): T[] {
  const out: T[] = [];
  let bytes = 2; // JSON array brackets.
  for (const item of items) {
    if (out.length >= limit) break;
    const rowBytes = jsonBytes(item) + (out.length ? 1 : 0);
    if (bytes + rowBytes > maxBytes) continue;
    out.push(item);
    bytes += rowBytes;
  }
  return out;
}

function groupFindings(findings: readonly Finding[]) {
  const groups = new Map<string, {
    rule: string; level: string; count: number; bySeverity: Record<Severity, number>; sample?: LintFindingSample;
  }>();
  for (const f of findings) {
    // A failed check gets its own group: its count is not a count of problems.
    const key = JSON.stringify([f.rule, f.at.level, isNotChecked(f)]);
    let group = groups.get(key);
    if (!group) {
      const sample = { id: f.id, severity: f.severity, elements: f.elementIds, message: f.message };
      group = {
        rule: f.rule, level: f.at.level, count: 0, bySeverity: { error: 0, warning: 0, info: 0 },
        ...(jsonBytes(sample) <= SAMPLE_BYTES ? { sample } : {}),
      };
      groups.set(key, group);
    }
    group.count++;
    group.bySeverity[f.severity]++;
  }
  // The engine orders findings worst first, then by stable ID. A group's first
  // instance determines both its rank and its representative sample.
  const visible = bounded(groups.values(), MAX_GROUPS, GROUP_BYTES);
  return {
    total: findings.length,
    groups: visible,
    omittedGroups: groups.size - visible.length,
    omittedFindings: findings.length - visible.reduce((n, group) => n + group.count, 0),
  };
}

/**
 * Same lint engine and rules as the existing report, with an instrumented
 * rule list in this opt-in read only. Availability and invocation counters
 * come from that very execution, not from assumptions about what a rule ran on.
 */
export function evaluateGroupedLint(model: ModelState, options: GroupedLintOptions, complete: boolean, sourceRules = activeLintRules()): GroupedLintReport {
  const config = readLintConfig({
    ruleset: options.ruleset ?? "coordination",
    include_linked: false,
    ...(options.skipRules ? { disabled_rules: [...options.skipRules] } : {}),
  });
  const ran = new Map<string, number>();
  const unavailable = new Map<string, string>();
  const tracked: RuleDef[] = sourceRules.map((rule) => ({
    ...rule,
    available(ctx) {
      const reason = rule.available?.(ctx) ?? null;
      if (reason !== null) unavailable.set(rule.id, reason);
      return reason;
    },
    run(ctx, el) {
      ran.set(rule.id, (ran.get(rule.id) ?? 0) + 1);
      rule.run(ctx, el);
    },
  }));
  const engine = new LintEngine(tracked);
  engine.build(model);
  const findings = engine.check({ config, partial: !complete });
  const summary = groupFindings(findings);
  const failed = new Map<string, number>();
  for (const f of findings) if (isNotChecked(f)) failed.set(f.rule, (failed.get(f.rule) ?? 0) + 1);

  const checked: LintRuleCheck[] = [], skipped: LintRuleCheck[] = [], disabledChecks: LintRuleCheck[] = [], unsupported: LintRuleCheck[] = [];
  const disabled = new Set(config.disabled_rules);
  // Inspect the same firm, project and session settings that the engine ran.
  for (const { id, inRuleset, enabled } of inspectLintRules(sourceRules, effectiveLintConfig(model, config))) {
    const reason = unavailable.get(id);
    const subjects = ran.get(id);
    const failures = failed.get(id) ?? 0;
    if (reason !== undefined) unsupported.push({ rule: id, status: "unsupported", reason });
    else if (subjects && subjects === failures) unsupported.push({ rule: id, status: "unsupported", reason: "The check failed on everything it read" });
    else if (subjects) checked.push({ rule: id, status: "checked", subjects: subjects - failures });
    else if (!enabled && (inRuleset || disabled.has(id))) disabledChecks.push({ rule: id, status: "skipped", reason: "disabled" });
    else skipped.push({ rule: id, status: "skipped", reason: enabled ? "no_targets" : "outside_ruleset" });
  }
  const rules = bounded([...unsupported, ...disabledChecks, ...checked, ...skipped], MAX_RULE_DETAILS, COVERAGE_BYTES);
  const skippedCount = skipped.length + disabledChecks.length;

  return {
    ruleset: config.ruleset, modelCoverage: complete ? "complete_native_model" : "script_slice_only", linkedModels: "excluded",
    ...summary,
    coverage: { checked: checked.length, skipped: skippedCount, unsupported: unsupported.length, rules, omittedRules: checked.length + skippedCount + unsupported.length - rules.length },
  };
}
