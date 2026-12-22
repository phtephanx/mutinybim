import { canonicalJson, readAuthorRef, validateModel, withTypeInstances, writeAuthorRef, type LinkedSurfaceSource, type ModelState } from "@permitzip/bim-kernel";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import type { Finding, Severity } from "@permitzip/bim-lint";
import { clashChecksRead, evaluateClashes, type RawClashReportOptions } from "./kit-checks";
import { touchedScopeWarning } from "./touched-scope";

/**
 * What an applied script result actually changed, checked against what its
 * preview said it would change. A host calls `verifyLanded` with the model
 * just before the save and the model the save produced, so the answer is
 * measured, never the script's own word:
 *
 * - landed against previewed: created, changed and deleted counts on both
 *   sides, and the ids on one side only;
 * - findings: model checks and touched-scope clash findings on the landed
 *   records (and the placed parts of a landed part type), before and after;
 *   only the ones this change introduced (by
 *   stable finding id) are listed, the ones already there are only counted;
 * - preservation: records outside the previewed set that changed (should be
 *   none);
 * - one verdict: "verified", "verified with new findings" or "mismatch".
 *
 * Deterministic (ids and findings sorted) and bounded: at most
 * `LANDED_MAX_IDS` ids and `LANDED_MAX_FINDINGS` findings are listed, the rest
 * are counted. The findings part reads the whole model, so past
 * `LANDED_FINDINGS_MAX_RECORDS` records it is skipped with a note. The clash
 * part also counts the linked elements it would index, and does not run for
 * an edit no clash rule reads (a sheet title, a text note).
 *
 * A server that answers other people uses `verifyLandedInTurns`: the same
 * check in steps, with a pause after each and a time limit. A step that is
 * left out always says so in `findings.note`.
 */

export const LANDED_MAX_IDS = 10;
export const LANDED_MAX_FINDINGS = 8;
/** Past this many records the findings part is skipped (it reads the whole model twice, about 25 ms per 1,000 records); the landed-against-preview part always runs. Linked elements count toward it for the clash part. */
export const LANDED_FINDINGS_MAX_RECORDS = 25_000;
/** `verifyLandedInTurns`: how long the findings part may take in all, and how long the clash rules may run in one step (indexing the model comes on top). */
export const LANDED_FINDINGS_MS = 10_000;
export const LANDED_CLASH_STEP_MS = 2_000;

export type LandedVerdict = "verified" | "verified with new findings" | "mismatch";

export interface LandedCounts {
  readonly created: number;
  readonly changed: number;
  readonly deleted: number;
}

/** Records two models differ by. A record counts as changed when anything in it differs, its version included: a save writes the version of every record it writes. */
export interface LandedDiff {
  readonly created: readonly string[];
  readonly changed: readonly string[];
  readonly deleted: readonly string[];
}

export interface LandedIdList {
  readonly count: number;
  /** Sorted; at most LANDED_MAX_IDS. */
  readonly ids: readonly string[];
}

export interface LandedFinding {
  /** Stable: the same problem on the same records has the same id before and after. */
  readonly id: string;
  readonly rule: string;
  readonly severity: Severity;
  readonly element_ids: readonly string[];
  readonly message: string;
}

export interface LandedFindings {
  /** Findings on the landed records that were not there before the save, worst first. */
  readonly introduced: readonly LandedFinding[];
  /** Introduced findings past LANDED_MAX_FINDINGS. */
  readonly more_introduced?: number;
  /** Findings on the landed records that were there before the save too (not caused by it). */
  readonly already_present: number;
  /** Findings on the landed records the save removed. */
  readonly resolved: number;
  /** Set when a check could not run; the other numbers then cover the checks that did. */
  readonly note?: string;
}

export interface LandedVerification {
  readonly verdict: LandedVerdict;
  /** One line a person can read. */
  readonly summary: string;
  /** Why it is a mismatch. */
  readonly reasons?: readonly string[];
  readonly landed: LandedCounts;
  readonly previewed: LandedCounts;
  /** Records the preview said would change and did not. */
  readonly previewed_not_landed?: LandedIdList;
  /** Records that changed and the preview did not name. */
  readonly landed_not_previewed?: LandedIdList;
  /** Nothing outside the previewed records changed. */
  readonly preservation: { readonly ok: boolean; readonly changed_outside: number };
  /** Records that landed under the expected ID with a different value. */
  readonly different_values?: LandedIdList;
  readonly findings: LandedFindings;
}

export interface VerifyLandedInput {
  /** The model just before the save. */
  readonly before: ModelState;
  /** The model the save produced. */
  readonly after: ModelState;
  /** What the preview said: the records it changes, with the model it read (`base`) and the model it predicted (`after`). */
  readonly preview: {
    readonly base: ModelState;
    readonly after: ModelState;
    readonly changedIds: readonly string[];
    /**
     * The same preview decided as another actor at another time. Fields that
     * differ between the two (who locked, asked or answered, and when) are the
     * model server's to set, so they are left out of the value comparison.
     */
    readonly alternate?: () => ModelState | undefined;
  };
  /** The model server decided the save on a newer head than the one read (another change landed first). */
  readonly rebased?: boolean;
  /** The clash check run on the landed records; default: touched scope, coordination ruleset, hard, self, clearance, dedicated space and ceiling clashes. */
  readonly clashes?: RawClashReportOptions;
  /** The linked models the clash check reads, the same for before and after (the preview's linked clashes). */
  readonly linked?: readonly LinkedSurfaceSource[];
  /** Why the linked models could not be read; the findings then say they are incomplete, if the edit needed them. */
  readonly linkedNote?: string;
  /** `landedDiff(before, after)`, when the caller has it already. */
  readonly diff?: LandedDiff;
}

const DEFAULT_CLASHES: RawClashReportOptions = {
  scope: "touched",
  ruleset: "coordination",
  types: ["hard", "self", "clearance", "dedicated_space", "ceiling"],
};

const SEVERITY_RANK: Readonly<Record<Severity, number>> = { error: 0, warning: 1, info: 2 };

/** The records `after` creates, changes and deletes against `before`, each list sorted. */
export function landedDiff(before: ModelState, after: ModelState): LandedDiff {
  const created: string[] = [];
  const changed: string[] = [];
  const deleted: string[] = [];
  for (const [id, now] of Object.entries(after.elements)) {
    const was = before.elements[id];
    if (!was) created.push(id);
    else if (was !== now && canonicalJson(was) !== canonicalJson(now)) changed.push(id);
  }
  for (const id of Object.keys(before.elements)) if (!(id in after.elements)) deleted.push(id);
  return { created: created.sort(), changed: changed.sort(), deleted: deleted.sort() };
}

function previewCounts(base: ModelState, after: ModelState, ids: readonly string[]): LandedCounts {
  let created = 0;
  let changed = 0;
  let deleted = 0;
  for (const id of ids) {
    const was = base.elements[id];
    const now = after.elements[id];
    if (!was && now) created++;
    else if (was && !now) deleted++;
    else if (was && now) changed++;
  }
  return { created, changed, deleted };
}

function idList(ids: readonly string[]): LandedIdList {
  const sorted = [...ids].sort();
  return { count: sorted.length, ids: sorted.slice(0, LANDED_MAX_IDS) };
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function countsText(c: LandedCounts): string {
  return `${c.created} created, ${c.changed} changed, ${c.deleted} deleted`;
}

function idsText(list: LandedIdList): string {
  const more = list.count - list.ids.length;
  return `${list.ids.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

function clashFinding(f: Finding): LandedFinding {
  return { id: f.id, rule: f.rule, severity: f.severity, element_ids: f.elementIds, message: f.message };
}

/** Kernel model checks as findings, under the model's own add-ons: one id per check and set of records. */
function modelCheckFindings(model: ModelState): LandedFinding[] {
  return withModelStatePacks(model, () => validateModel(model)).map((issue) => {
    const ids = [...issue.elementIds].map(String).sort();
    return { id: `model-check:${issue.code}:${ids.join("|")}`, rule: issue.code, severity: "error" as const, element_ids: ids, message: issue.message };
  });
}

/** Findings that touch `touched`, under the model's own add-ons. */
function modelFindingsOn(model: ModelState, touched: ReadonlySet<string>): Map<string, LandedFinding> {
  return new Map(modelCheckFindings(model).filter((f) => f.element_ids.some((id) => touched.has(id))).map((f) => [f.id, f]));
}

/** What the touched-scope clash check reports for `ids`. */
function clashFindingsOn(model: ModelState, ids: readonly string[], clashes: RawClashReportOptions, linked: readonly LinkedSurfaceSource[] | undefined, deadline: number | undefined): Map<string, LandedFinding> {
  const present = ids.filter((id) => id in model.elements);
  if (present.length === 0) return new Map();
  return new Map(withModelStatePacks(model, () => evaluateClashes(model, clashes, present, undefined, linked, deadline)).map((f) => [f.id, clashFinding(f)]));
}

/** Whether the clash check could answer differently after this save. When not, a host need not read the linked models. */
export function landedNeedsClashCheck(before: ModelState, after: ModelState, diff: LandedDiff = landedDiff(before, after), clashes: RawClashReportOptions = DEFAULT_CLASHES): boolean {
  const kinds = new Set<string>();
  for (const id of [...diff.created, ...diff.changed, ...diff.deleted]) {
    for (const model of [before, after]) {
      const kind = model.elements[id]?.kind;
      if (kind !== undefined) kinds.add(kind);
    }
  }
  return withModelStatePacks(after, () => clashChecksRead(after, clashes, kinds));
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Only the author references and actor or clock strings may vary.
 * Never discard the enclosing lock, question or reply, even when a stamp
 * inside it is server-owned. Compare the structure in one walk.
 */
function matchesStampedValue(expected: unknown, alternate: unknown, saved: unknown): boolean {
  if (expected === saved) return true;
  if (typeof expected === "string" && typeof alternate === "string" && expected !== alternate) {
    return typeof saved === "string" && saved.trim().length > 0;
  }
  if (isRecord(expected) && isRecord(saved)) {
    const other = isRecord(alternate) ? alternate : undefined;
    // A human preview and the actual agent can have different author shapes.
    // Require a complete kernel-writable author, including whom the agent represents.
    if (other && expected.subject !== other.subject && readAuthorRef(expected).ok && readAuthorRef(other).ok) {
      const author = readAuthorRef(saved);
      if (!author.ok) return false;
      try {
        return canonicalJson(writeAuthorRef(author.value)) === canonicalJson(saved);
      } catch {
        return false;
      }
    }
    for (const key of new Set([...Object.keys(expected), ...Object.keys(saved)])) {
      if (!matchesStampedValue(expected[key], other?.[key], saved[key])) return false;
    }
    return true;
  }
  if (Array.isArray(expected) && Array.isArray(saved) && expected.length === saved.length) {
    const other = Array.isArray(alternate) && alternate.length === expected.length ? alternate : undefined;
    return expected.every((item, i) => matchesStampedValue(item, other?.[i], saved[i]));
  }
  return false;
}

function byWorst(a: LandedFinding, b: LandedFinding): number {
  return SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Compares what a save landed with what its preview said, and checks the landed records for findings the save introduced. */
export function verifyLanded(input: VerifyLandedInput): LandedVerification {
  const steps = landedSteps(input);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

export interface LandedTurnOptions {
  /** `performance.now()` past which no further findings step starts (default: LANDED_FINDINGS_MS from now). */
  readonly endsAt?: number;
  readonly clashStepMs?: number;
}

/**
 * `verifyLanded` for a server with other people to answer: it lets them in
 * between steps and stops looking for findings at a time limit. The
 * comparison with the preview always runs in full.
 */
export async function verifyLandedInTurns(input: VerifyLandedInput, options: LandedTurnOptions = {}): Promise<LandedVerification> {
  const steps = landedSteps(input, {
    endsAt: options.endsAt ?? performance.now() + LANDED_FINDINGS_MS,
    clashStepMs: options.clashStepMs ?? LANDED_CLASH_STEP_MS,
  });
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
    await new Promise<void>((resume) => setTimeout(resume, 0));
  }
}

function* landedSteps(input: VerifyLandedInput, limit?: Required<LandedTurnOptions>): Generator<void, LandedVerification> {
  const diff = input.diff ?? landedDiff(input.before, input.after);
  yield;
  const landedIds = [...diff.created, ...diff.changed, ...diff.deleted];
  const landedSet = new Set(landedIds);
  const previewSet = new Set(input.preview.changedIds);
  const landed: LandedCounts = { created: diff.created.length, changed: diff.changed.length, deleted: diff.deleted.length };
  const previewed = previewCounts(input.preview.base, input.preview.after, [...previewSet]);
  const notLanded = idList([...previewSet].filter((id) => !landedSet.has(id)));
  const notPreviewed = idList(landedIds.filter((id) => !previewSet.has(id)));

  // The sequencer stamps version and per-field authored revisions at commit.
  // Compare the actual record values independently of those two timestamps.
  const differs = (id: string, alternate?: ModelState): boolean => {
    if (!landedSet.has(id)) return false;
    const expected = input.preview.after.elements[id];
    const actual = input.after.elements[id];
    if (!expected || !actual) return expected !== actual;
    const { version: _pv, authoredRev: _pa, ...predicted } = expected;
    const { version: _sv, authoredRev: _sa, ...saved } = actual;
    const other = alternate?.elements[id];
    if (!other) return canonicalJson(predicted) !== canonicalJson(saved);
    const { version: _av, authoredRev: _aa, ...otherPredicted } = other;
    return !matchesStampedValue(predicted, otherPredicted, saved);
  };
  let differing = [...previewSet].filter((id) => differs(id));
  // Only when a value differs: decide the preview again as someone else, later, and leave out what that changes.
  const alternate = differing.length > 0 ? input.preview.alternate?.() : undefined;
  if (alternate) differing = differing.filter((id) => differs(id, alternate));
  const different = idList(differing);
  const reasons: string[] = [];
  if (input.before.modelId !== input.after.modelId || input.preview.base.modelId !== input.before.modelId ||
      input.preview.after.modelId !== input.before.modelId) reasons.push("The models or branches differ");
  if (different.count) reasons.push("Record values differ from preview on " + idsText(different));
  if (canonicalJson(input.after.settings) !== canonicalJson(input.preview.after.settings)) reasons.push("Model settings differ from preview");
  if (canonicalJson(input.after.connections) !== canonicalJson(input.preview.after.connections)) reasons.push("Connections differ from preview");
  if (notLanded.count > 0) reasons.push(`${plural(notLanded.count, "record")} the preview changes did not change: ${idsText(notLanded)}`);
  if (notPreviewed.count > 0) {
    reasons.push(`${plural(notPreviewed.count, "record")} outside the preview changed: ${idsText(notPreviewed)}${input.rebased ? " (another change landed first)" : ""}`);
  }
  if (reasons.length === 0 && (landed.created !== previewed.created || landed.changed !== previewed.changed || landed.deleted !== previewed.deleted)) {
    reasons.push(`landed ${countsText(landed)}; the preview said ${countsText(previewed)}`);
  }

  yield;

  const clashes = input.clashes ?? DEFAULT_CLASHES;
  const notes: string[] = [];
  const had = new Map<string, LandedFinding>();
  const has = new Map<string, LandedFinding>();
  // Both sides or neither: findings from one side alone would read as introduced, or as fixed.
  function* bothSides(what: string, find: (model: ModelState) => Map<string, LandedFinding>): Generator<void, void> {
    const found: Map<string, LandedFinding>[] = [];
    for (const model of [input.before, input.after]) {
      if (limit && performance.now() >= limit.endsAt) {
        notes.push(`${what} did not run or finish: the time for checking after a save ran out. Run checks.clashes in a read-only script, or bim_validation_issues.`);
        return;
      }
      try {
        found.push(find(model));
      } catch (err) {
        notes.push(`${what} did not finish: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
      yield;
    }
    const [was, now] = found;
    for (const [id, f] of was ?? []) had.set(id, f);
    for (const [id, f] of now ?? []) has.set(id, f);
  }
  // The model checks and the clash index read the whole model; past the cap the save's answer stays fast and says so.
  const records = Math.max(Object.keys(input.before.elements).length, Object.keys(input.after.elements).length);
  const checkFindings = records <= LANDED_FINDINGS_MAX_RECORDS;
  if (!checkFindings) {
    notes.push(`Findings were not checked: the model has ${records} records, over the ${LANDED_FINDINGS_MAX_RECORDS} this check reads after a save. Run checks.clashes in a read-only script, or bim_validation_issues.`);
  } else {
    // An edited part type touches its placed parts (they change shape with it), on both sides of the save.
    const cut = [input.before, input.after].map((model) => touchedScopeWarning(withTypeInstances(model.elements, landedIds))).find(Boolean);
    if (cut) notes.push(cut);
    yield* bothSides("The model checks", (model) => modelFindingsOn(model, new Set(withTypeInstances(model.elements, landedIds).ids)));
    if (landedNeedsClashCheck(input.before, input.after, diff, clashes)) {
      if (input.linkedNote) notes.push(input.linkedNote);
      const linkedCount = (input.linked ?? []).reduce((n, source) => n + source.elements.length, 0);
      if (records + linkedCount > LANDED_FINDINGS_MAX_RECORDS) {
        notes.push(`Clashes were not checked: the model has ${records} records and its linked models ${linkedCount} elements, together over the ${LANDED_FINDINGS_MAX_RECORDS} this check reads after a save. Run checks.clashes in a read-only script.`);
      } else {
        yield* bothSides("The clash check", (model) => clashFindingsOn(model, landedIds, clashes, input.linked, limit && Math.min(limit.endsAt, performance.now() + limit.clashStepMs)));
      }
    }
  }
  const introduced = [...has.values()].filter((f) => !had.has(f.id)).sort(byWorst);
  const alreadyPresent = [...has.keys()].filter((id) => had.has(id)).length;
  const resolved = [...had.keys()].filter((id) => !has.has(id)).length;
  const findings: LandedFindings = {
    introduced: introduced.slice(0, LANDED_MAX_FINDINGS),
    ...(introduced.length > LANDED_MAX_FINDINGS ? { more_introduced: introduced.length - LANDED_MAX_FINDINGS } : {}),
    already_present: alreadyPresent,
    resolved,
    ...(notes.length > 0 ? { note: [...new Set(notes)].join(" ") } : {}),
  };

  const verdict: LandedVerdict = reasons.length > 0 ? "mismatch" : introduced.length > 0 ? "verified with new findings" : "verified";
  const findingWords = notes.length && checkFindings
    ? "findings incomplete (see findings.note)"
    : !checkFindings
    ? "findings not checked (large model)"
    : introduced.length === 0
    ? "no new findings"
    : `${plural(introduced.length, "new finding")} (${[...new Set(introduced.map((f) => f.rule))].slice(0, 4).join(", ")})`;
  const summary = verdict === "mismatch"
    ? `Mismatch: ${reasons.join("; ")}. Read the model before saying what changed.`
    : `${verdict === "verified" ? "Verified" : "Verified with new findings"}: ${countsText(landed)}, as previewed; nothing else changed; ${findingWords}.`;
  return {
    verdict,
    summary,
    ...(reasons.length > 0 ? { reasons } : {}),
    landed,
    previewed,
    ...(notLanded.count > 0 ? { previewed_not_landed: notLanded } : {}),
    ...(notPreviewed.count > 0 ? { landed_not_previewed: notPreviewed } : {}),
    ...(different.count ? { different_values: different } : {}),
    preservation: { ok: notPreviewed.count === 0, changed_outside: notPreviewed.count },
    findings,
  };
}
