// SPDX-License-Identifier: Apache-2.0
import { MODEL_SETTINGS_MERGE_ID, elementsOfKind, evaluateRoutingZones, isLiveElement, kindRowOf, sheetProof, validateModel, type BimElement, type ModelState, type SheetProofKind } from "@permitzip/bim-kernel";
import { LintEngine } from "./engine";
import { activeLintRules } from "./rules";
import { rulesFor } from "./rules/registry";
import { effectiveLintConfig } from "./settings";
import { readLintConfig, type Finding, type Severity } from "./types";

/**
 * Automated checks on a merge proposal: the cheap checks a reviewer wants
 * before reading a branch, like CI on a pull request. They run over what
 * the branch changed, on the branch head:
 *
 * - **clash**: the coordination lint (the engine `checks.clashes` and the
 *   Coordination panel run), around changed elements and instances of changed types, keeping the
 *   findings that name one of them or depend on one;
 * - **validation**: the model invariants and routing-zone rules
 *   (`bim_validation_issues`) that name a changed element;
 * - **sheet**: Print Proof (`documents.proofSheet`, which includes the
 *   layout checks of `documents.inspectSheetLayout`) on every sheet the
 *   branch changed: the sheet itself, a view placed on it, or a note or
 *   drawing item it or one of its views owns.
 *
 * This read never edits the model or prevents recording a proposal. Each
 * skipped check explains why in its summary. The target's branch rules
 * determine whether the results allow a merge.
 */

export const MERGE_CHECKS_VERSION = 1;

export type MergeCheckKind = "clash" | "validation" | "sheet";
export const MERGE_CHECK_KINDS: readonly MergeCheckKind[] = ["clash", "validation", "sheet"];

/** One finding as a proposal carries it. */
export interface MergeCheckFinding {
  readonly check: MergeCheckKind;
  /** The lint rule id, validation code or Print Proof kind. */
  readonly rule: string;
  readonly severity: Severity;
  readonly message: string;
  readonly elementIds: readonly string[];
  /** Sheet findings: the sheet's number. */
  readonly sheet?: string;
  /** Clash findings: the level the finding sits on. */
  readonly level?: string;
}

export interface MergeCheckCounts {
  readonly error: number;
  readonly warning: number;
  readonly info: number;
}

export interface MergeCheckSummary extends MergeCheckCounts {
  /** False: this check could not run (`note` says why). */
  readonly ran: boolean;
  readonly note?: string;
}

/** The proposal compares two revisions, but checks see only the source model.
 * A reparented branch can have a base on a different revision line. Never
 * infer that the target is included from an ordering of revision numbers. */
export interface MergeCheckScope {
  readonly model: "source";
  readonly baseRevision: number;
  readonly targetRevision: number;
}

export function mergeCheckScopeWords(revision: number, scope?: MergeCheckScope): string {
  const source = `Source branch r${revision} only.`;
  if (!scope) return `${source} Rebase and refresh to include target changes.`;
  const comparison = `Base r${scope.baseRevision}, target r${scope.targetRevision}.`;
  return `${source} ${comparison}` + (scope.baseRevision === scope.targetRevision ? "" : " Rebase and refresh to include target changes.");
}

export function mergeCheckRemovalWords(removed: number): string {
  return `${plural(removed, "removed element")} ${removed === 1 ? "was" : "were"} not checked. Inspect the comparison before approving.`;
}

/** There are no surviving changes to report per-check results for. Older
 * hosts may omit the counts, so require an explicit zero. */
export function onlyMergeRemovals(checks: { readonly removed?: number; readonly checked?: number; readonly complete: boolean; readonly total: number }): boolean {
  return !!checks.removed && checks.checked === 0 && checks.complete && checks.total === 0;
}

export interface MergeProposalChecks {
  /** Absent on older proposals or when no comparison was available. */
  readonly scope?: MergeCheckScope;
  readonly version: typeof MERGE_CHECKS_VERSION;
  /** The branch revision checked. */
  readonly revision: number;
  /** Live changes submitted to the checks. See complete and each check's note for limits. */
  readonly checked: number;
  /** Changed elements the branch removed (nothing left to check). */
  readonly removed: number;
  /** Numbers of the sheets Print Proof read. */
  readonly sheets: readonly string[];
  readonly counts: MergeCheckCounts;
  readonly total: number;
  /** False if a check failed or covered only part of its scope. */
  readonly complete: boolean;
  readonly checks: Readonly<Record<MergeCheckKind, MergeCheckSummary>>;
  /** The most severe findings first, at most `top` of them. */
  readonly top: readonly MergeCheckFinding[];
  /** Findings do not block recording a proposal. The target may require passing checks to merge. */
  readonly blocking: false;
  /** Review summary, including any removals the checks could not inspect. */
  readonly words: string;
}

export interface MergeProposalCheckOptions {
  /** Revision pins from the preview. The check input remains the source model. */
  readonly comparison?: { readonly baseRevision: number; readonly mainHead: number };
  /** How many findings `top` lists (default 10, at most 50). */
  readonly top?: number;
  /** Optional total limit on sheets read. Skipped sheets keep the check incomplete. */
  readonly maxSheets?: number;
  /** Most affected elements in the clash check (default 5000). Paper-only changes do not use this budget. */
  readonly maxClashIds?: number;
  /** Printed on the title block for Print Proof. */
  readonly projectName?: string;
}

const RANK: Readonly<Record<Severity, number>> = { error: 0, warning: 1, info: 2 };
const CHECK_ORDER: Readonly<Record<MergeCheckKind, number>> = { clash: 0, validation: 1, sheet: 2 };

/** How serious a Print Proof finding is for a reviewer: an unreadable or wrong sheet is an error. */
export const SHEET_PROOF_SEVERITY: Readonly<Record<SheetProofKind, Severity>> = {
  title_block_overflow: "error",
  value_mismatch: "error",
  collision: "warning",
  label_off_host: "warning",
  unit_leak: "warning",
  viewport_overhang: "warning",
  viewport_overlap: "warning",
  note_overhang: "warning",
  tight: "info",
};

function why(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function tally(findings: readonly MergeCheckFinding[]): MergeCheckCounts {
  const out = { error: 0, warning: 0, info: 0 };
  for (const f of findings) out[f.severity] += 1;
  return out;
}

function live(model: ModelState, id: string): BimElement | undefined {
  const el = Object.hasOwn(model.elements, id) ? model.elements[id] : undefined;
  return isLiveElement(el) ? el : undefined;
}

function clashFindings(model: ModelState, present: readonly string[], limit: number): { findings: MergeCheckFinding[]; note?: string } {
  if (present.length === 0) return { findings: [] };
  // Print Proof and validation still see every document. Conserve the coordination
  // budget for model changes, unless a configured rule also checks or reads documents.
  const config = readLintConfig({ ruleset: "coordination" });
  const rules = rulesFor(activeLintRules(), effectiveLintConfig(model, config));
  const usesDocuments = rules.some(rule => rule.scope === "document" || (rule.scope === "edit" && !rule.kinds));
  const inputs = new Set<string>(rules.flatMap(rule => [...(rule.kinds ?? []), ...(rule.reads ?? [])]));
  const candidates = usesDocuments ? present : present.filter(id => {
    const kind = model.elements[id]?.kind;
    return !kind || inputs.has(kind) || kindRowOf(kind)?.nature !== "document";
  });
  // An empty id list would ask the engine to check the whole model.
  if (!candidates.length) return { findings: [] };
  const engine = new LintEngine();
  engine.build(model);
  // A type-only edit can move a placed body or its clearance into another element.
  // Use the same indexed expansion as lintEdit, bounded by the proposal budget.
  const affected = engine.withTypedInstances(candidates.slice(0, limit), model, model);
  const ids = affected.slice(0, limit);
  const changed = new Set(ids);
  const raw: readonly Finding[] = engine.check({ config, ids });
  const findings: MergeCheckFinding[] = raw
    .filter((f) => f.elementIds.some((id) => changed.has(id)) || f.dependencyIds?.some((id) => changed.has(id)))
    .map((f) => ({ check: "clash", rule: f.rule, severity: f.severity, message: f.message, elementIds: f.elementIds, ...(f.at.level ? { level: f.at.level } : {}) }));
  if (candidates.length > limit) return { findings, note: `Clash checks covered the first ${limit} of ${candidates.length} eligible changes.` };
  if (affected.length > limit) return { findings, note: `Clash checks covered the first ${limit} of ${affected.length} affected elements, including instances of changed types.` };
  return { findings };
}

function validationFindings(model: ModelState, changed: ReadonlySet<string>): MergeCheckFinding[] {
  const out: MergeCheckFinding[] = [];
  for (const issue of validateModel(model)) {
    if (issue.elementIds.some((id) => changed.has(id))) {
      out.push({ check: "validation", rule: issue.code, severity: "error", message: issue.message, elementIds: [...issue.elementIds] });
    }
  }
  for (const v of evaluateRoutingZones(model).violations) {
    if (v.elementIds.some((id) => changed.has(id))) {
      out.push({ check: "validation", rule: v.code, severity: v.severity, message: v.message, elementIds: [...v.elementIds] });
    }
  }
  return out;
}

/** Sheets the branch changed: the sheet, a view on it, or something it or one of its views owns. */
export function changedSheets(model: ModelState, changedIds: readonly string[]): string[] {
  const changed = new Set(changedIds);
  const owners = new Set<string>();
  for (const id of changedIds) {
    const el = live(model, id);
    const owner = el && "ownerId" in el ? (el as { readonly ownerId?: unknown }).ownerId : undefined;
    if (typeof owner === "string") owners.add(owner);
  }
  const touches = (id: string) => changed.has(id) || owners.has(id);
  const out: string[] = [];
  for (const sheet of elementsOfKind(model.elements, "sheet")) {
    if (sheet.deleted) continue;
    if (touches(sheet.id) || sheet.viewIds.some(touches)) out.push(sheet.id);
  }
  return out.sort();
}

function sheetFindings(model: ModelState, sheetIds: readonly string[], projectName: string | undefined): { readonly findings: MergeCheckFinding[]; readonly numbers: string[] } {
  const findings: MergeCheckFinding[] = [];
  const numbers: string[] = [];
  for (const id of sheetIds) {
    const proof = sheetProof(model, id, projectName !== undefined ? { projectName } : {});
    numbers.push(proof.sheetNumber);
    for (const f of proof.findings) {
      findings.push({ check: "sheet", rule: f.kind, severity: SHEET_PROOF_SEVERITY[f.kind] ?? "warning", message: f.message, elementIds: [...f.ids], sheet: proof.sheetNumber });
    }
  }
  return { findings, numbers };
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function wordsFor(counts: MergeCheckCounts, by: Readonly<Record<MergeCheckKind, MergeCheckSummary>>, checked: number, sheets: number): string {
  const notRun = MERGE_CHECK_KINDS.filter((k) => !by[k].ran);
  const limited = MERGE_CHECK_KINDS.flatMap((k) => by[k].ran && by[k].note ? [by[k].note] : []);
  const tail = (notRun.length > 0 ? ` The ${notRun.join(" and ")} check${notRun.length === 1 ? "" : "s"} couldn't run.` : "") +
    (limited.length ? ` ${limited.join(" ")}` : "");
  const scope = `${tail ? "Checks incomplete for" : "Checked"} ${plural(checked, "changed element")}${sheets > 0 ? ` and ${plural(sheets, "sheet")}` : ""}`;
  const total = counts.error + counts.warning + counts.info;
  if (total === 0) return tail ? `${scope}.${tail}` : `${scope}: no findings.`;
  const sev = [counts.error ? plural(counts.error, "error") : "", counts.warning ? plural(counts.warning, "warning") : "", counts.info ? plural(counts.info, "note") : ""].filter(Boolean).join(", ");
  const n = (k: MergeCheckKind) => by[k].error + by[k].warning + by[k].info;
  const kinds = [n("clash") ? plural(n("clash"), "clash", "clashes") : "", n("validation") ? plural(n("validation"), "validation issue") : "", n("sheet") ? plural(n("sheet"), "sheet finding") : ""].filter(Boolean).join(", ");
  return `${scope}: ${sev} (${kinds}).${tail}`;
}

/**
 * Run the proposal checks on `model` (the branch head) over `changedIds`
 * (what the branch changed: the merge preview's parts, or the ids changed
 * since the branch base). Null means the server couldn't identify changes.
 */
export function mergeProposalChecks(model: ModelState, changedIds: readonly string[] | null, options: MergeProposalCheckOptions = {}): MergeProposalChecks {
  const batches = proposalBatches(model, changedIds, options);
  let step = batches.next();
  while (!step.done) step = batches.next();
  return step.value;
}

/** Hosts can yield between Print Proof batches without rebuilding validation and clash indexes. */
export async function mergeProposalChecksAsync(model: ModelState, changedIds: readonly string[] | null, options: MergeProposalCheckOptions = {}, signal?: AbortSignal): Promise<MergeProposalChecks> {
  const batches = proposalBatches(model, changedIds, options);
  for (;;) {
    signal?.throwIfAborted();
    const step = batches.next();
    if (step.done) return step.value;
    await new Promise<void>(resume => setTimeout(resume, 0));
  }
}

const PROOF_BATCH = 8;

function* proposalBatches(model: ModelState, changedIds: readonly string[] | null, options: MergeProposalCheckOptions): Generator<void, MergeProposalChecks> {
  const scope: MergeCheckScope | undefined = options.comparison && {
    model: "source", baseRevision: options.comparison.baseRevision, targetRevision: options.comparison.mainHead,
  };
  if (changedIds === null) {
    const note = "The server couldn't identify the branch changes.";
    const counts = { error: 0, warning: 0, info: 0 };
    const skipped = { ...counts, ran: false, note };
    return {
      version: MERGE_CHECKS_VERSION, revision: model.revision, checked: 0, removed: 0, sheets: [], counts, total: 0,
      complete: false, checks: { clash: skipped, validation: skipped, sheet: skipped }, top: [],
      ...(scope && { scope }), blocking: false, words: `Checks didn't run. ${note}`,
    };
  }
  const unique = [...new Set(changedIds)].filter(id => id !== MODEL_SETTINGS_MERGE_ID).sort();
  const present = unique.filter((id) => live(model, id) !== undefined);
  const changed = new Set(present);
  const maxClash = Math.max(1, Math.round(options.maxClashIds ?? 5000) || 1);
  const topN = Math.max(1, Math.min(50, Math.round(options.top ?? 10)));

  const top: MergeCheckFinding[] = [];
  const summary = {} as Record<MergeCheckKind, MergeCheckSummary>;
  // Keep only the highest ranked candidates between batches. Counts always
  // include every finding, including those outside the displayed top list.
  const collect = (kind: MergeCheckKind, findings: readonly MergeCheckFinding[], note?: string) => {
    const prev = summary[kind];
    const n = tally(findings);
    summary[kind] = {
      ran: true, error: (prev?.error ?? 0) + n.error, warning: (prev?.warning ?? 0) + n.warning,
      info: (prev?.info ?? 0) + n.info, ...(note ? { note } : {}),
    };
    for (const f of findings) top.push(f);
    top.sort((a, b) => RANK[a.severity] - RANK[b.severity] || CHECK_ORDER[a.check] - CHECK_ORDER[b.check] || a.rule.localeCompare(b.rule));
    if (top.length > topN) top.length = topN;
  };
  const failed = (kind: MergeCheckKind, err: unknown) => {
    const prior = summary[kind] ?? { error: 0, warning: 0, info: 0 };
    summary[kind] = { ...prior, ran: false, note: `Couldn't run: ${why(err)}` };
  };
  try {
    const { findings, note } = clashFindings(model, present, maxClash);
    collect("clash", findings, note);
  } catch (err) { failed("clash", err); }
  try {
    collect("validation", changed.size ? validationFindings(model, changed) : []);
  } catch (err) { failed("validation", err); }

  const numbers: string[] = [];
  try {
    const ids = present.length ? changedSheets(model, present) : [];
    const limit = options.maxSheets === undefined ? ids.length : Math.max(0, Math.round(options.maxSheets) || 0);
    const selected = ids.slice(0, limit);
    for (let start = 0; start < selected.length; start += PROOF_BATCH) {
      if (start) yield;
      const read = sheetFindings(model, selected.slice(start, start + PROOF_BATCH), options.projectName);
      numbers.push(...read.numbers);
      collect("sheet", read.findings);
    }
    collect("sheet", [], numbers.length < ids.length ? `Proofed ${numbers.length} of ${ids.length} changed sheets.` : undefined);
  } catch (err) { failed("sheet", err); }

  const counts = { error: 0, warning: 0, info: 0 };
  for (const kind of MERGE_CHECK_KINDS) {
    counts.error += summary[kind].error;
    counts.warning += summary[kind].warning;
    counts.info += summary[kind].info;
  }
  const removed = unique.length - present.length;
  let words = wordsFor(counts, summary, present.length, numbers.length);
  if (removed > 0) {
    const note = mergeCheckRemovalWords(removed);
    words = present.length ? `${words} ${note}` : note;
  }
  return {
    version: MERGE_CHECKS_VERSION,
    revision: model.revision,
    checked: present.length,
    removed,
    sheets: numbers,
    counts,
    total: counts.error + counts.warning + counts.info,
    complete: MERGE_CHECK_KINDS.every((kind) => summary[kind].ran && !summary[kind].note),
    checks: summary,
    top,
    blocking: false,
    ...(scope && { scope }),
    words: scope ? `${mergeCheckScopeWords(model.revision, scope)} ${words}` : words,
  };
}
