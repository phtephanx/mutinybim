import type { Changeset } from "../changeset";
import type { BimElement, ElementId, ModelSettings, ModelState } from "../types";
import { resolveMergeConflicts, sameMergeContent, threeWayMerge, threeWayMergeSettings } from "./merge";
import { mergeTargetLocks } from "./merge-locks";
import { mergeElementName, requiredMergeIds, resolvedJointConflicts } from "./merge-refs";
import { identifyMergeConflicts } from "./merge-conflict-summary";
import { boundedConflict, hasMergeResolutionValue, MODEL_SETTINGS_MERGE_ID, type ConnectionChanges, type ElementAt, type MergeConflict, type MergeResolution, type MergeResolutionOutcome, type MergeSideNames, type MergeWrite } from "./merge-types";
import type { Connection } from "../types";

/**
 * Branch-to-branch merges (#1339): one hosted branch's changes land on
 * another branch as one revision, with the same field-level three-way merge
 * a merge into Main uses. Main is never a target here: Main only changes
 * through the reviewed merge (`proposeMerge`, #850; ground rules in #787).
 *
 * The merge base is where the two branches last agreed:
 * - the source's head at the last merge from source into target, when the
 *   target's history since their common ancestor records one; else
 * - their common ancestor (the fork point), from the copies' parent pins.
 *
 * The merge record is the landing changeset itself (`merge_branch_part`
 * with `sourceRevision`), so the next merge between the two reads it from
 * the target's own history and only carries the source's newer changes.
 */

/** Said when a branch-to-branch merge names Main as its target. */
export const MERGE_INTO_MAIN_REFUSED =
  "Main only changes through a reviewed merge. Use branches.proposeMerge(ctx) from the branch to send its work to Main for review.";

/** A recorded branch-to-branch merge: the source's head it carried and the target revision it landed as. */
export interface MergeIntoRecord {
  readonly sourceModelId: string;
  readonly sourceRevision: number;
  readonly targetRevision: number;
}

/** The merge record a landing changeset carries, or null when it isn't a branch-to-branch landing. */
export function mergeIntoRecordOf(cs: Changeset): MergeIntoRecord | null {
  const cmd = cs.command as { readonly type?: unknown; readonly branchModelId?: unknown; readonly sourceRevision?: unknown };
  if (cmd.type !== "merge_branch_part" || typeof cmd.branchModelId !== "string") return null;
  if (typeof cmd.sourceRevision !== "number" || !Number.isInteger(cmd.sourceRevision) || cmd.sourceRevision < 0) return null;
  return { sourceModelId: cmd.branchModelId, sourceRevision: cmd.sourceRevision, targetRevision: Number(cs.revision) };
}

/** The newest merge from `sourceModelId` recorded in `targetChanges` (any order), or null. */
export function lastMergeInto(targetChanges: readonly Changeset[], sourceModelId: string): MergeIntoRecord | null {
  let last: MergeIntoRecord | null = null;
  for (const cs of targetChanges) {
    const rec = mergeIntoRecordOf(cs);
    if (rec && rec.sourceModelId === sourceModelId && (!last || rec.targetRevision > last.targetRevision)) last = rec;
  }
  return last;
}

/** Where a branch-to-branch merge starts from. */
export interface MergeIntoBase {
  /** `fork`: the two branches' common ancestor; `last_merge`: the source's head at the last merge into this target. */
  readonly kind: "fork" | "last_merge";
  /** The revision on the source's line the base is read at. */
  readonly sourceRevision: number;
  /** Target changes after this revision count as the target's side. */
  readonly targetFrom: number;
}

/**
 * The base of a merge from source into target. `ancestorRevision` is their
 * common ancestor's revision (the same revision names the same state on both
 * lines). A recorded merge older than that ancestor (the source was rebased
 * since) no longer names a state on the source's line, so the fork is used.
 */
export function mergeIntoBase(ancestorRevision: number, last: MergeIntoRecord | null): MergeIntoBase {
  if (last && last.targetRevision > ancestorRevision && last.sourceRevision >= ancestorRevision) {
    return { kind: "last_merge", sourceRevision: last.sourceRevision, targetFrom: last.targetRevision };
  }
  return { kind: "fork", sourceRevision: ancestorRevision, targetFrom: ancestorRevision };
}

export interface BranchMergeIntoInput {
  /** Records at the merge base. */
  readonly base: ElementAt;
  /** Records on the target now ("ours"). */
  readonly target: ElementAt;
  /** Records on the source now ("theirs"). */
  readonly source: ElementAt;
  /** Ids the source changed since the base. */
  readonly changedOnSource: readonly ElementId[];
  /** Ids the target changed since the base (or since the last merge). */
  readonly changedOnTarget: readonly ElementId[];
  readonly connections?: { readonly source: ConnectionChanges; readonly target: ConnectionChanges };
  /** The target's schedules, viewports and tables, so a new source document can't duplicate one. */
  readonly targetDocuments?: Iterable<BimElement>;
  /**
   * `ours` = target, `theirs` = source, `custom` = `value`. Each settles a conflict on its element (or field). `ours` on
   * the whole element also applies to an element without a conflict (created, changed, auto-merged or removed by the
   * source): it keeps the target's copy and leaves that element's incoming change, and its connections, out.
   */
  readonly resolutions?: readonly MergeResolution[];
  readonly settings?: { readonly base: ModelSettings; readonly target: ModelSettings; readonly source: ModelSettings };
  /**
   * The target's model now. The landing is refused when it changes an element a lock there holds (pinned or locked
   * element, locked group or category), so each such element comes back as a `locked_on_target` conflict and an
   * unresolved conflict on a locked element carries its `lock`. Absent: locks aren't read.
   */
  readonly targetModel?: ModelState;
  /**
   * How conflict words name the two branches (`receiving` = target, `incoming` = source), e.g. `"Unified set"`.
   * Absent: `"the target branch"` and `"the source branch"`. Never "Main": Main is never a target here.
   */
  readonly sides?: MergeSideNames;
}

/** Conflict words' names when a caller gives none. */
const UNNAMED_SIDES: MergeSideNames = { receiving: "the target branch", incoming: "the source branch" };

/** What a merge from source into target would land, and what stops it. */
export interface BranchMergeIntoPlan {
  readonly writes: readonly MergeWrite[];
  readonly addConnections: readonly Connection[];
  readonly removeConnections: readonly Connection[];
  /** Merged model settings to write, or null when they don't change. */
  readonly settings: ModelSettings | null;
  /** Ids new on the target. */
  readonly creates: readonly ElementId[];
  /** Ids the target has that change. */
  readonly edits: readonly ElementId[];
  /** Ids removed from the target. */
  readonly deletes: readonly ElementId[];
  readonly autoMergedIds: readonly ElementId[];
  readonly conflicts: readonly MergeConflict[];
  /** What became of each supplied resolution, in the order given (empty when none were supplied). */
  readonly resolutions: readonly MergeResolutionOutcome[];
}

function isLive(el: BimElement | null): el is BimElement {
  return el !== null && !("deleted" in el && el.deleted === true);
}

/** Whether `c` connects to any of `ids`. */
function touches(c: Connection, ids: ReadonlySet<ElementId>): boolean {
  return ids.has(c.a.elementId) || ids.has(c.b.elementId);
}

/**
 * Plans a merge from source into target. The target's side is what it
 * changed since the base, plus any record the source changed that the target
 * holds differently from the base (a target edit from before the last merge
 * the source never had): that is a real overlap, never a silent overwrite.
 *
 * Then, in order: resolutions settle conflicts; `ours` on the whole element
 * keeps the target's copy of an element without a conflict (a record that
 * uses one it keeps out conflicts, never dangles); and with `targetModel`,
 * every element the landing would change that a lock on the target holds
 * becomes a `locked_on_target` conflict, so the preview refuses exactly what
 * the apply would. Every resolution is reported: applied, not applied (and
 * why) or unmatched.
 */
export function planBranchMergeInto(input: BranchMergeIntoInput): BranchMergeIntoPlan {
  const onTarget = new Set<ElementId>(input.changedOnTarget);
  for (const id of input.changedOnSource) {
    if (!onTarget.has(id) && !sameMergeContent(input.target(id), input.base(id))) onTarget.add(id);
  }
  const connections = input.connections ? { branch: input.connections.source, main: input.connections.target } : undefined;
  const resolutions = input.resolutions ?? [];
  // Read twice when resolutions settle duplicates: never a one-shot iterator.
  const documents = input.targetDocuments && resolutions.length > 0 && !Array.isArray(input.targetDocuments) ? [...input.targetDocuments] : input.targetDocuments;
  const sides = input.sides ?? UNNAMED_SIDES;
  const initial = threeWayMerge(input.base, input.target, input.source, input.changedOnSource, onTarget, connections, documents, sides);
  const resolved = resolutions.length > 0
    ? resolveMergeConflicts(initial, { base: input.base, main: input.target, branch: input.source, changedOnMain: onTarget, resolutions, sides, ...(documents ? { mainElements: documents } : {}) })
    : initial;

  // What the source changes without a conflict: written, auto-merged, or connected or disconnected.
  const conflicted = new Map(initial.conflicts.map((c) => [c.elementId, c] as const));
  const changed = new Set<ElementId>([...initial.writes.map((w) => w.elementId), ...(initial.autoMerged ?? [])]);
  for (const c of [...initial.addConnections, ...initial.removeConnections]) changed.add(c.a.elementId).add(c.b.elementId);
  // `ours` on the whole element keeps the target's copy of an element without a conflict.
  const kept = new Set<ElementId>();
  for (const r of resolutions) {
    if (r.choose === "ours" && r.field === undefined && !conflicted.has(r.elementId) && changed.has(r.elementId)) kept.add(r.elementId);
  }
  let writes: readonly MergeWrite[] = resolved.writes;
  let addConnections = resolved.addConnections;
  let removeConnections = resolved.removeConnections;
  let autoMerged: readonly ElementId[] = resolved.autoMerged ?? [];
  const conflicts: MergeConflict[] = [...resolved.conflicts];
  if (kept.size > 0) {
    writes = writes.filter((w) => !kept.has(w.elementId));
    autoMerged = autoMerged.filter((id) => !kept.has(id));
    addConnections = addConnections.filter((c) => !touches(c, kept));
    removeConnections = removeConnections.filter((c) => !touches(c, kept));
    // A new record kept out can't leave a carried record pointing at nothing, nor can a new record that waits on one.
    const missing = new Set([...kept].filter((id) => !isLive(input.target(id))));
    const stranded = new Set<ElementId>();
    for (let grew = missing.size > 0; grew; ) {
      grew = false;
      for (const w of writes) {
        if (stranded.has(w.elementId) || !isLive(w.record)) continue;
        const uses = requiredMergeIds(w.record).filter((ref) => missing.has(ref));
        if (uses.length === 0) continue;
        stranded.add(w.elementId);
        if (!isLive(input.target(w.elementId))) {
          missing.add(w.elementId);
          grew = true;
        }
        const name = mergeElementName(w.record, w.elementId);
        const gone = uses.map((ref) => mergeElementName(input.source(ref), ref)).join(", ");
        conflicts.push({
          elementId: w.elementId,
          kind: "deleted_on_main",
          words: `${name} uses ${gone}, which this merge now leaves out. Resolve ${w.elementId} with "ours" too, or bring ${gone} along (drop the "ours" that keeps it out), then merge again.`,
          dependentIds: uses,
        });
      }
    }
    if (stranded.size > 0) {
      writes = writes.filter((w) => !stranded.has(w.elementId));
      autoMerged = autoMerged.filter((id) => !stranded.has(id));
    }
  }

  if (resolutions.length && !conflicts.length) {
    const joints = resolvedJointConflicts(input.target, writes);
    if (joints.blocked.size) {
      conflicts.push(...joints.conflicts);
      writes = writes.filter(w => !joints.blocked.has(w.elementId));
      autoMerged = autoMerged.filter(id => !joints.blocked.has(id));
    }
  }

  // Settings: `ours` on the whole of them keeps the target's when they don't conflict.
  const settingsInitial = input.settings ? threeWayMergeSettings(input.settings.base, input.settings.target, input.settings.source, [], sides) : null;
  const keepSettings = settingsInitial !== null && settingsInitial.conflict === null && settingsInitial.nextSettings !== null &&
    resolutions.some((r) => r.elementId === MODEL_SETTINGS_MERGE_ID && r.choose === "ours" && r.field === undefined);
  const settings = input.settings && !keepSettings ? threeWayMergeSettings(input.settings.base, input.settings.target, input.settings.source, resolutions, sides) : null;

  // Locks on the target refuse the landing: say so now, never at apply.
  if (input.targetModel) {
    const target = input.targetModel;
    const hits = mergeTargetLocks(target, writes);
    if (hits.length > 0) {
      const locked = new Set(hits.map((h) => h.elementId));
      writes = writes.filter((w) => !locked.has(w.elementId));
      autoMerged = autoMerged.filter((id) => !locked.has(id));
    }
    // A conflict still open on a locked element: the source's record can't land there either.
    const open = conflicts.filter((c) => c.kind !== "connection" && c.elementId !== MODEL_SETTINGS_MERGE_ID);
    const onConflicts = new Map(mergeTargetLocks(target, open.map((c) => ({ elementId: c.elementId, record: input.source(c.elementId) }))).map((h) => [h.elementId, h] as const));
    for (let i = 0; i < conflicts.length; i++) {
      const c = conflicts[i]!;
      const hit = c.kind !== "connection" ? onConflicts.get(c.elementId) : undefined;
      if (hit) conflicts[i] = { ...c, words: `${c.words} ${hit.words}`, lock: hit.lock };
    }
    for (const h of hits) conflicts.push({ elementId: h.elementId, kind: "locked_on_target", words: h.words, lock: h.lock });
  }

  const creates: ElementId[] = [];
  const edits: ElementId[] = [];
  const deletes: ElementId[] = [];
  for (const w of writes) {
    const before = input.target(w.elementId);
    if (w.record === null || !isLive(w.record)) {
      if (isLive(before)) deletes.push(w.elementId);
    } else if (!isLive(before)) creates.push(w.elementId);
    else edits.push(w.elementId);
  }
  return {
    writes,
    addConnections,
    removeConnections,
    settings: settings?.nextSettings ?? null,
    creates,
    edits,
    deletes,
    autoMergedIds: [...autoMerged, ...(settings && settings.autoMergedKeys.length > 0 ? [MODEL_SETTINGS_MERGE_ID] : [])],
    conflicts: identifyMergeConflicts([...conflicts, ...(settings?.conflict ? [settings.conflict] : [])].map(boundedConflict), (id) => input.source(id) ?? input.target(id) ?? input.base(id)),
    resolutions: resolutionOutcomes(resolutions, { conflicted, open: new Map(resolved.conflicts.map((c) => [c.elementId, c] as const)), changed, kept, settingsInitial, keepSettings }),
  };
}

/** Plain words for a field or whole-element resolution: `"ours"` or `"ours" on values.serves`. */
function chosen(r: MergeResolution): string {
  return `"${r.choose}"${r.field !== undefined ? ` on ${r.field}` : ""}`;
}

/** What became of each resolution, from the merge before and after resolving. */
function resolutionOutcomes(
  resolutions: readonly MergeResolution[],
  seen: {
    readonly conflicted: ReadonlyMap<ElementId, MergeConflict>;
    /** Conflicts still open after resolving, by element. */
    readonly open: ReadonlyMap<ElementId, MergeConflict>;
    readonly changed: ReadonlySet<ElementId>;
    readonly kept: ReadonlySet<ElementId>;
    readonly settingsInitial: { readonly conflict: MergeConflict | null; readonly nextSettings: ModelSettings | null } | null;
    readonly keepSettings: boolean;
  },
): MergeResolutionOutcome[] {
  // resolveMergeConflicts and threeWayMergeSettings prefer a whole-record choice,
  // then the first match for each field. A superseded choice never settled a conflict.
  const whole = new Set(resolutions.filter((r) => !r.field && hasMergeResolutionValue(r)).map((r) => r.elementId));
  const used = new Map<ElementId, Set<string | undefined>>();
  return resolutions.map((r) => {
    const id = r.elementId;
    const out = (outcome: MergeResolutionOutcome["outcome"], words: string): MergeResolutionOutcome => ({
      elementId: id,
      ...(r.field !== undefined ? { field: r.field } : {}),
      choose: r.choose,
      outcome,
      words,
    });
    if (!hasMergeResolutionValue(r)) return out("not_applied", "A custom resolution requires an explicit value.");
    const applied = (words: string): MergeResolutionOutcome => {
      const field = id === MODEL_SETTINGS_MERGE_ID ? r.field?.replace(/^settings\./, "") : r.field;
      if (field && whole.has(id)) return out("not_applied", `The whole-record choice for ${id} takes precedence over ${field}.`);
      const fields = used.get(id) ?? new Set<string | undefined>();
      if (fields.has(field)) return out("not_applied", `An earlier choice already settled ${id}${field ? ` (${field})` : ""}.`);
      fields.add(field);
      used.set(id, fields);
      return out("applied", words);
    };
    if (id === MODEL_SETTINGS_MERGE_ID) {
      const s = seen.settingsInitial;
      if (s?.conflict) {
        const fields = s.conflict.fields ?? [];
        const named = r.field === undefined || fields.some((f) => f.path === r.field || `settings.${f.path}` === r.field);
        return named ? applied(`Settled the model settings conflict with ${chosen(r)}.`) : out("not_applied", `The model settings conflict is on ${fields.map((f) => f.path).join(", ")}, not ${r.field}.`);
      }
      if (seen.keepSettings && r.choose === "ours" && r.field === undefined) return applied("Kept the target's model settings: the source's settings changes are left out of this merge.");
      if (s?.nextSettings) return out("not_applied", `The model settings have no conflict, so ${chosen(r)} changes nothing; "ours" on the whole of them keeps the target's.`);
      return out("unmatched", "This merge doesn't change the model settings.");
    }
    const conflict = seen.conflicted.get(id);
    if (conflict) {
      if (r.field !== undefined && !(conflict.fields ?? []).some((f) => f.path === r.field)) {
        const paths = (conflict.fields ?? []).map((f) => f.path);
        return out("not_applied", `${id} conflicts${paths.length > 0 ? ` on ${paths.join(", ")}` : " as a whole record"}, not on ${r.field}: resolve ${paths.length > 0 ? "those fields or " : ""}the whole element.`);
      }
      const left = seen.open.get(id);
      const stillOpen = left !== undefined && (r.field === undefined || left.fields === undefined || left.fields.some((f) => f.path === r.field));
      return stillOpen ? out("not_applied", left.words) : applied(`Settled the conflict on ${id} with ${chosen(r)}.`);
    }
    if (seen.kept.has(id) && r.choose === "ours" && r.field === undefined) {
      return applied(`Kept the target's copy of ${id}: its incoming change is left out of this merge.`);
    }
    if (seen.changed.has(id)) {
      return out("not_applied", `${id} has no conflict, so ${chosen(r)} changes nothing and its change lands as merged. Resolve the whole element with "ours" to keep the target's copy.`);
    }
    return out("unmatched", `Nothing in this merge has id ${id}: the source didn't change it since the base, or both branches already agree on it.`);
  });
}

/** Whether a plan lands anything. */
export function mergeIntoPlanHasWrites(plan: BranchMergeIntoPlan): boolean {
  return plan.writes.length > 0 || plan.addConnections.length > 0 || plan.removeConnections.length > 0 || plan.settings !== null;
}

/** Ids a merge's words name before "and N more". */
const IDS_IN_WORDS = 5;

function namedIds(ids: readonly string[]): string {
  const shown = ids.slice(0, IDS_IN_WORDS).join(", ");
  return ids.length > IDS_IN_WORDS ? `${shown} and ${ids.length - IDS_IN_WORDS} more` : shown;
}

/** One sentence on what the supplied resolutions did ("" when none were supplied). */
export function mergeResolutionWords(outcomes: readonly MergeResolutionOutcome[]): string {
  if (outcomes.length === 0) return "";
  const by = (o: MergeResolutionOutcome["outcome"]) => outcomes.filter((x) => x.outcome === o).map((x) => (x.field !== undefined ? `${x.elementId} (${x.field})` : x.elementId));
  const applied = by("applied");
  const notApplied = by("not_applied");
  const unmatched = by("unmatched");
  const parts = [
    ...(applied.length > 0 ? [`${applied.length} applied`] : []),
    ...(notApplied.length > 0 ? [`${notApplied.length} not applied (${namedIds(notApplied)})`] : []),
    ...(unmatched.length > 0 ? [`${unmatched.length} matched nothing in this merge (${namedIds(unmatched)})`] : []),
  ];
  return `Resolutions: ${parts.join("; ")}.`;
}

/**
 * Plain words for a merge's conflicts: the elements locked on the target
 * first (unlock them there, or keep the target's copy with "ours"), then how
 * to settle the rest. `target` and `source` are the branches' names.
 */
export function mergeIntoConflictWords(conflicts: readonly MergeConflict[], target: string, source: string): string {
  const locks = conflicts.filter((c) => c.kind === "locked_on_target");
  const locked = locks.map((c) => c.elementId);
  const rest = conflicts.length - locked.length;
  const words: string[] = [];
  if (locked.length > 0) {
    const one = locked.length === 1;
    // A group, category or editor element lock is independent of a record's pin.
    const release = locks.some(({ lock }) => lock?.kind === "group" || lock?.kind === "category" || lock?.kind === "element")
      ? `Follow each conflict's instructions to release the corresponding lock on "${target}"`
      : `Unlock ${one ? "it" : "them"} on "${target}" first (building.unlock on that branch, or Unpin in the editor)`;
    words.push(
      `${locked.length} element${one ? "" : "s"} this merge would change ${one ? "is" : "are"} locked or pinned on "${target}" (${namedIds(locked)}), so landing ${one ? "it" : "them"} would be refused. ` +
        `${release}, or keep "${target}"'s copy with resolutions: [{ elementId, choose: "ours" }].`,
    );
  }
  if (rest > 0) words.push(`Resolve ${locked.length > 0 ? "the other conflicts" : "each conflict"} with resolutions (ours = "${target}", theirs = "${source}", or a custom value).`);
  words.push("Then preview again.");
  return words.join(" ");
}
