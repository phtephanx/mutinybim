import { partLabelOf, routingIssues, runLabel, type ModelState, type RunIssue } from "@permitzip/bim-kernel";
import { withDefaultModelStatePacks } from "@permitzip/bim-kernel/packs";
import type { Aabb } from "./geometry/convex";
import { isNotChecked, notCheckedWords } from "./rules/not-checked";
import { INCOMPLETE_TRAVEL_COVERAGE } from "./rules/packs/spatial";
import { partBodyRole } from "./shapes";
import { LintDeadline, type LintEngine, type LintRunOptions } from "./engine";
import type { Finding, LintConfig } from "./types";

/**
 * The `lint` block every saved modeling, drafting, view and sheet edit
 * returns: what the edit newly clashes with or broke, what it fixed, and
 * what is around it. Capped (8 findings, 6 nearby things, 160-character
 * messages, 2 KB serialized) so a big model's old findings never flood a
 * tool result; `bim_lint_check` is the full read.
 */

const MM_PER_FT = 304.8;
export const LINT_BLOCK_MAX_BYTES = 2048;
const MAX_NEAR = 6;
/** Past this the block is skipped, never the save: the next call or bim_lint_check picks it up. */
export const LINT_BUDGET_MS = 50;

export interface LintBlockFinding {
  readonly rule: string;
  readonly sev: Finding["severity"];
  readonly ids: readonly string[];
  readonly msg: string;
  readonly fix?: string;
  /** The rule's own severity, when a setting changed it. */
  readonly sev_from?: Finding["severity"];
  /** Who changed it ("firm", "project", "session"). */
  readonly set_by?: readonly ("firm" | "project" | "session")[];
}

export interface LintBlock {
  readonly status: "ok" | "deferred";
  readonly ruleset: LintConfig["ruleset"];
  readonly rev: number;
  readonly ms: number;
  readonly new: readonly LintBlockFinding[];
  readonly resolved: readonly string[];
  readonly near: { readonly level: string | null; readonly room: string | null; readonly host: string | null; readonly radius_ft: number; readonly within: readonly string[] };
  /** Errors open around the edit now: clashes involving what it changed, and other findings in its scope (new and old). */
  readonly open_errors: number;
  readonly truncated: boolean;
  /** Why the run deferred, or what it could not check after this edit: a travel's coverage, a sheet whose check crashed. */
  readonly reason?: string;
}

/** A placed part the coordination rules read as structure (`partBodyRole`): an obstacle that starts no clash pair. */
function isStructuralPart(model: ModelState, id: string): boolean {
  const el = model.elements[id];
  if (el?.kind !== "part") return false;
  const type = model.elements[el.typeId];
  return type?.kind === "part_type" && partBodyRole(model.elements, el, type) === "structure";
}

export function blockFinding(f: Finding): LintBlockFinding {
  return {
    rule: f.rule,
    sev: f.severity,
    ids: [...f.elementIds, ...(f.linked ?? []).map((l) => `linked:${l.globalId}`)],
    msg: f.message.length > 160 ? `${f.message.slice(0, 159)}…` : f.message,
    ...(f.fix ? { fix: `${f.fix.tool}: ${f.fix.hint}` } : {}),
    ...(f.severityFrom ? { sev_from: f.severityFrom, set_by: f.setBy ?? [] } : {}),
  };
}

function byNearness(findings: readonly Finding[], cx: number, cy: number): Finding[] {
  const rank = { error: 0, warning: 1, info: 2 } as const;
  const dist = (f: Finding) => Math.hypot(f.at.x_ft * MM_PER_FT - cx, f.at.y_ft * MM_PER_FT - cy);
  return [...findings].sort((a, b) => rank[a.severity] - rank[b.severity] || dist(a) - dist(b) || (a.id < b.id ? -1 : 1));
}

/** Fits the block into the byte cap by dropping the farthest findings, then nearby things. */
export function capBlock(block: LintBlock): LintBlock {
  let out = block;
  const size = (b: LintBlock) => new TextEncoder().encode(JSON.stringify(b)).length;
  while (size(out) > LINT_BLOCK_MAX_BYTES && (out.new.length > 0 || out.resolved.length > 0 || out.near.within.length > 0)) {
    if (out.resolved.length > 4) out = { ...out, resolved: out.resolved.slice(0, -1), truncated: true };
    else if (out.new.length > 1) out = { ...out, new: out.new.slice(0, -1), truncated: true };
    else if (out.near.within.length > 0) out = { ...out, near: { ...out.near, within: out.near.within.slice(0, -1) }, truncated: true };
    else if (out.resolved.length > 0) out = { ...out, resolved: out.resolved.slice(0, -1), truncated: true };
    else out = { ...out, new: [], truncated: true };
  }
  return out;
}

export interface LintEditInput {
  readonly before: ModelState;
  readonly after: ModelState;
  readonly changedIds: readonly string[];
  readonly options: Omit<LintRunOptions, "deadline" | "previous" | "editedByAgent"> & { readonly editedByAgent?: boolean };
  /** Default LINT_BUDGET_MS. */
  readonly budgetMs?: number;
}

/**
 * Lints one saved edit: the engine must hold `before` (callers build it
 * cold when it doesn't); it ends holding `after` either way.
 */
export function lintEdit(engine: LintEngine, input: LintEditInput): LintBlock {
  const t0 = performance.now();
  // Scope edit planning and pair-rule discovery together. The engine resolves
  // each model snapshot when it crosses from before to after.
  return withDefaultModelStatePacks(input.before, () => lintModelEdit(engine, input, t0));
}

function lintModelEdit(engine: LintEngine, input: LintEditInput, t0: number): LintBlock {
  const { before, after, changedIds, options } = input;
  const config = options.config;
  const budget = input.budgetMs ?? LINT_BUDGET_MS;
  const deadline = t0 + budget;
  const radius = config.scope_radius_ft * MM_PER_FT;
  if (engine.revision !== before.revision) engine.build(before);
  // A changed part_type or element_type moves/resizes its indexed instances as both clearance owners and obstacles.
  const moved = engine.withTypedInstances(changedIds, before, after);
  const obstacleEditBoxes: Aabb[] = [];
  const beforeBoxes = engine.boxesIn(before, moved, obstacleEditBoxes);
  const afterBoxes = engine.boxesIn(after, moved, obstacleEditBoxes);
  // A changed subject can also be an obstacle for a different pair rule.
  // Cover both sides of a kind replacement, including deleted obstacles.
  const obstacles = engine.pairObstacleScope();
  const wakesNeighbors = (kind: string | undefined) => kind !== undefined && (obstacles.kinds.has(kind) || !engine.isPairSpeakerKind(kind));
  const obstacleIds = moved.filter((id) => {
    const was = before.elements[id]?.kind;
    const now = after.elements[id]?.kind;
    // A part in the structure role starts no pair of its own, as a column or beam: the services near it speak, on either side of the edit.
    return wakesNeighbors(was) || (was !== now && wakesNeighbors(now)) || isStructuralPart(before, id) || isStructuralPart(after, id);
  });
  const pairPadMm = Math.max(Math.max(config.soft_clearance_in, config.structure_clearance_in, 1) * 25.4, config.tolerance_in * 25.4 + obstacles.paddingMm);
  const pairObstacleBoxes = obstacleIds.length === moved.length
    ? [...beforeBoxes, ...afterBoxes]
    : obstacleIds.length > 0
      ? [...engine.boxesIn(before, obstacleIds), ...engine.boxesIn(after, obstacleIds)]
      : [];
  const pairsFrom = pairObstacleBoxes.length > 0
    ? [...new Set([...moved, ...engine.nearbyPairSpeakers(pairObstacleBoxes, pairPadMm)])]
    : moved;
  const docKinds = new Set(["view", "sheet", "viewport", "drawing_item"]);
  const base = engine.scopeFor(moved, beforeBoxes, afterBoxes, radius);
  const documents: string[] = [];
  const changedKinds = new Set<string>();
  for (const id of moved) {
    const was = before.elements[id]?.kind;
    const now = after.elements[id]?.kind;
    if (was !== undefined) changedKinds.add(was);
    if (now !== undefined) changedKinds.add(now);
    if ((was !== undefined && docKinds.has(was)) || (now !== undefined && docKinds.has(now))) documents.push(id);
  }
  // Both comparisons must schedule the same readers, even if a changed record exists on only one side.
  const scope = { ...base, documents, pairsFrom, changedKinds, obstacleEditBoxes };
  const deferred = (reason: string): LintBlock => ({
    status: "deferred",
    ruleset: config.ruleset,
    rev: after.revision,
    ms: Math.round(performance.now() - t0),
    new: [],
    resolved: [],
    near: { level: null, room: null, host: null, radius_ft: config.scope_radius_ft, within: [] },
    open_errors: 0,
    truncated: false,
    reason,
  });
  let beforeFindings: Finding[];
  try {
    beforeFindings = engine.run(scope, { ...options, deadline, previous: null, editedByAgent: false });
  } catch (err) {
    engine.advance(after, changedIds);
    // not skipped: the block says the check was deferred and why
    if (err instanceof LintDeadline) return deferred(`Over the ${budget} ms lint budget; call bim_lint_check for this area`);
    throw err;
  }
  engine.advance(after, changedIds);
  let allAfter: Finding[];
  try {
    allAfter = engine.run(scope, { ...options, includeAccepted: true, deadline, previous: before, editedByAgent: options.editedByAgent ?? true });
  } catch (err) {
    // not skipped: the block says the check was deferred and why
    if (err instanceof LintDeadline) return deferred(`Over the ${budget} ms lint budget; call bim_lint_check for this area`);
    throw err;
  }
  const afterFindings = options.includeAccepted ? allAfter : allAfter.filter((f) => !options.accepted?.has(f.id));
  const had = new Set(beforeFindings.map((f) => f.id));
  const has = new Set(afterFindings.map((f) => f.id));
  const box = scope.box;
  const cx = box ? (box.min.x + box.max.x) / 2 : 0;
  const cy = box ? (box.min.y + box.max.y) / 2 : 0;
  const fresh = byNearness(afterFindings.filter((f) => !had.has(f.id)), cx, cy);
  const near = engine.near(changedIds, radius, MAX_NEAR, config.include_linked);
  // A standing coverage warning is still material to this obstacle edit,
  // even though its finding id is present on both sides of the delta.
  const coverage = obstacleEditBoxes.length ? afterFindings.find((f) =>
    f.rule === "clearance-intrusion" && f.message.startsWith(INCOMPLETE_TRAVEL_COVERAGE)) : undefined;
  // A check that crashed after the edit proves nothing, accepted or not: what it found before is unknown now, not resolved.
  const crashed = allAfter.filter(isNotChecked);
  const unknown = (f: Finding) => crashed.some((c) => c.rule === f.rule && c.elementIds.every((id) => f.elementIds.includes(id)));
  const reason = [coverage?.message, notCheckedWords(afterFindings)].filter(Boolean).join(" ");
  const block: LintBlock = {
    status: "ok",
    ruleset: config.ruleset,
    rev: after.revision,
    ms: 0,
    new: fresh.slice(0, config.max_findings).map(blockFinding),
    resolved: beforeFindings.filter((f) => !has.has(f.id) && !unknown(f)).map((f) => f.id).sort(),
    near: { level: near.level, room: near.room, host: near.host, radius_ft: config.scope_radius_ft, within: near.within.map((w) => `${w.name} (${w.distanceFt} ft ${w.direction})`) },
    open_errors: afterFindings.filter((f) => f.severity === "error").length,
    truncated: fresh.length > config.max_findings,
    ...(reason ? { reason } : {}),
  };
  const capped = capBlock(block);
  return { ...capped, ms: Math.round((performance.now() - t0) * 10) / 10 };
}

/** For a refused or conflicting edit: the open issues on the elements the refusal names (what blocks it). */
export function refusalContext(model: ModelState, elementIds: readonly string[]): { readonly blocking: readonly string[] } {
  const issues: RunIssue[] = [];
  for (const id of elementIds.slice(0, 20)) {
    const el = model.elements[id];
    if (el) routingIssues(model.elements, el, model.settings, issues);
  }
  const name = (id: string) => {
    const el = model.elements[id];
    if (el?.kind === "part") return partLabelOf(model.elements, el);
    if (el?.kind === "run_segment" || el?.kind === "run_fitting") return runLabel(model.elements, el);
    return id;
  };
  const seen = new Set<string>();
  const blocking: string[] = [];
  for (const i of issues) {
    if (seen.has(i.message)) continue;
    seen.add(i.message);
    blocking.push(`${i.elementIds.map(name).slice(0, 2).join(", ")}: ${i.message}`.slice(0, 200));
    if (blocking.length >= 4) break;
  }
  return { blocking };
}
