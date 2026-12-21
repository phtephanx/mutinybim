import {
  ForkHistoryError,
  elementsOfKind,
  lastMergeInto,
  mergeIntoBase,
  planBranchMergeInto,
  settingsAt,
  stateAt,
  type Actor,
  type BimElement,
  type BranchMergeIntoPlan,
  type BranchRef,
  type Changeset,
  type ElementId,
  type MergeIntoBase,
  type MergeResolution,
  type ModelSettings,
  type ModelState,
} from "@permitzip/bim-kernel";
import { netConnectionChanges } from "@permitzip/bim-kernel/lineages";
import type { HistoryReader } from "./history";

/**
 * Host-independent branch-to-branch merge (#1339). Reads only the
 * changesets since the merge base on each line and only the records they
 * touched; never a whole-model diff. The host lands the plan on the target
 * (one revision carrying the source's head) after a person approved it.
 */

/** A copy's line: its head and its history over its whole chain (the same revision names the same state on every line through it). */
export interface BranchLine {
  readonly head: () => Promise<ModelState>;
  readonly history: HistoryReader;
}

/** What a host gives the branch service to serve `branch_merge_into` (#1339). */
export interface BranchMergeIntoHost {
  /** The line of a branch, by id. */
  line(branchId: string): Promise<BranchLine>;
  /** Land a plan on the target as one revision attributed to `actor`, recording the source and its head. */
  land(input: {
    readonly target: BranchRef;
    readonly source: BranchRef;
    readonly actor: Actor;
    readonly plan: BranchMergeIntoPlan;
    readonly sourceRevision: number;
    readonly targetHead: number;
    readonly label: string;
  }): Promise<{ readonly ok: true; readonly revision: number } | { readonly ok: false; readonly message: string }>;
}

export interface ComputeBranchMergeIntoInput {
  readonly source: BranchRef;
  readonly target: BranchRef;
  /** The two branches' common ancestor revision (from the copies' parent pins). */
  readonly ancestorRevision: number;
  readonly sourceLine: BranchLine;
  readonly targetLine: BranchLine;
  readonly resolutions?: readonly MergeResolution[];
}

export interface ComputedBranchMergeInto {
  readonly base: MergeIntoBase;
  readonly sourceHead: number;
  readonly targetHead: number;
  readonly plan: BranchMergeIntoPlan;
}

function touched(changes: readonly Changeset[]): ElementId[] {
  const ids = new Set<ElementId>();
  for (const cs of changes) {
    for (const el of cs.elements) ids.add(el.id);
    for (const id of cs.removedIds ?? []) ids.add(id);
  }
  return [...ids];
}

async function readAt(model: ModelState, history: HistoryReader, revision: number, after: readonly Changeset[], ids: readonly ElementId[]): Promise<Record<string, BimElement | null>> {
  if (ids.length === 0) return {};
  try {
    return stateAt(model, revision, after, ids);
  } catch (err) {
    if (!(err instanceof ForkHistoryError)) throw err;
    return history.elementsAt(revision, ids);
  }
}

async function settingsOn(model: ModelState, history: HistoryReader, revision: number, after: readonly Changeset[]): Promise<ModelSettings> {
  try {
    return settingsAt(model, revision, after);
  } catch (err) {
    if (!(err instanceof ForkHistoryError) || !history.settingsAt) throw err;
    return history.settingsAt(revision);
  }
}

/** Plans merging `source` into `target`: base, both sides' changes since it, and the field-level three-way merge. */
export async function computeBranchMergeInto(input: ComputeBranchMergeIntoInput): Promise<ComputedBranchMergeInto> {
  const [sourceModel, targetModel] = await Promise.all([input.sourceLine.head(), input.targetLine.head()]);
  const sourceHead = sourceModel.revision;
  const targetHead = targetModel.revision;
  const ancestor = Math.min(input.ancestorRevision, sourceHead, targetHead);
  const targetSince = await input.targetLine.history.changesBetween(ancestor, targetHead);
  const base = mergeIntoBase(ancestor, lastMergeInto(targetSince, input.source.modelId));
  const sourceChanges = await input.sourceLine.history.changesBetween(base.sourceRevision, sourceHead);
  const targetChanges = targetSince.filter((cs) => cs.revision > base.targetFrom);
  const onSource = touched(sourceChanges);
  const onTarget = touched(targetChanges);
  const all = [...new Set<ElementId>([...onSource, ...onTarget])];
  const atBase = await readAt(sourceModel, input.sourceLine.history, base.sourceRevision, sourceChanges, all);
  const baseSettings = await settingsOn(sourceModel, input.sourceLine.history, base.sourceRevision, sourceChanges);
  const plan = planBranchMergeInto({
    base: (id) => atBase[id] ?? null,
    target: (id) => targetModel.elements[id] ?? null,
    source: (id) => sourceModel.elements[id] ?? null,
    changedOnSource: onSource,
    changedOnTarget: onTarget,
    connections: {
      source: netConnectionChanges(sourceChanges, base.sourceRevision, sourceHead),
      target: netConnectionChanges(targetChanges, base.targetFrom, targetHead),
    },
    targetDocuments: elementsOfKind(targetModel.elements, "view", "viewport", "drawing_item"),
    ...(input.resolutions && input.resolutions.length > 0 ? { resolutions: input.resolutions } : {}),
    settings: { base: baseSettings, target: targetModel.settings, source: sourceModel.settings },
    // The landing runs on this head: its locks refuse what they hold, so the plan names them before anyone approves.
    targetModel,
    // Conflict words name both branches, never Main (a branch-to-branch merge never touches Main).
    sides: { receiving: `"${input.target.name}"`, incoming: `"${input.source.name}"` },
  });
  return { base, sourceHead, targetHead, plan };
}
