import {
  asBranchState,
  asElementId,
  canonicalJson,
  draftElements,
  landMergePart,
  branchAcceptsEdits,
  branchClosedMessage,
  elementsOfKind,
  ForkHistoryError,
  KernelError,
  MODEL_SETTINGS_MERGE_ID,
  planCommit,
  orphanedMarkups,
  markupOwnerWarning,
  resolveThreeWayMerge,
  settingsAt,
  stateAt,
  threeWayMerge,
  threeWayMergeSettings,
  withUpgradePolicy,
  type Actor,
  type BimElement,
  type BranchRef,
  type Changeset,
  type ElementId,
  type MergeConflict,
  type MergeResolution,
  type MergeWrite,
  type ModelSettings,
  type ModelState,
  type UpgradePolicy,
} from "@permitzip/bim-kernel";
import { netConnectionChanges } from "@permitzip/bim-kernel/lineages";
import { peerHas, serverProtocol } from "../protocol-version";
import { targetSinceFork, type HistoryReader, type MergeFork } from "./history";
import { BranchRefusal } from "./registry";

const defaultServerUpgradePolicy: UpgradePolicy = (feature) => peerHas(serverProtocol(), feature);

/**
 * Host-independent branch rebase engine: pulls the parent's (Main's) latest
 * revision into an open branch using the kernel's field-level three-way merge.
 *
 * - If Main has not advanced past `branch.baseRevision`, returns `up_to_date`.
 * - If Main and the branch modified conflicting fields (or deleted/edited the
 *   same element or connected the same port differently), returns `conflict`
 *   with structured `MergeConflict[]` and mutates nothing.
 * - If disjoint or cleanly auto-merged, returns the rebased `ModelState` and
 *   optional single rebased `Changeset` (null for fast-forward) ready for the
 *   backing store (`InMemoryBranchHost` or `PostgresCommitStore`) to persist
 *   atomically while advancing `baseRevision` to `mainHead`.
 */

export interface ComputeBranchRebaseInput {
  readonly branch: BranchRef;
  /** Consistent head state of the parent (Main) to rebase onto. */
  readonly mainHeadModel: ModelState;
  /** Optional consistent head state of the branch itself (avoids an extra store round-trip). */
  readonly branchHeadModel?: ModelState;
  readonly mainHistory: HistoryReader;
  readonly branchHistory: HistoryReader;
  readonly actor: Actor;
  /** Optional explicit per-element or per-field conflict resolutions (`ours` = Main, `theirs` = branch). */
  readonly resolutions?: readonly MergeResolution[];
  /** Peer-read policy for gated schema features (defaults to this server's advertised protocol). */
  readonly upgradePolicy?: UpgradePolicy;
  readonly now?: () => string;
  /** #1339: what the line rebased onto is called in messages ("Main", or a parent branch's name in quotes). Default "Main". */
  readonly ontoName?: string;
  /**
   * The branch's parent already merged into the line rebased onto (`mainHistory`
   * and `mainHeadModel` are that line's): the base is the branch's own line at
   * its base revision, read across the merged parent. The result re-parents the
   * branch onto that line at its head, so it is never `up_to_date`.
   */
  readonly fork?: MergeFork;
}

/**
 * A record the rebase carried exactly as the branch stores it (Main never changed it) whose
 * stored value already broke a rule the branch would refuse today, such as a part type whose
 * body names a material by a display name. The rebase keeps it as stored instead of refusing
 * over it; `words` is the refusal it would have given.
 */
export interface BranchRebaseWarning {
  readonly elementIds: readonly ElementId[];
  readonly words: string;
}

/** At most this many stored records are kept with a warning; one more refuses the rebase as before. */
export const MAX_REBASE_STALE_RECORDS = 20;

/** Refusals about the edit itself (a lock, a race, a forbidden write) are never about a stored record's value. */
const NOT_STORED_VALUE_CODES: ReadonlySet<string> = new Set(["locked", "conflict", "stale_base", "forbidden"]);

export type ComputedBranchRebase =
  | {
      readonly status: "up_to_date";
      readonly previousBaseRevision: number;
      readonly baseRevision: number;
      readonly branchHead: number;
      readonly mainHead: number;
      readonly autoMergedIds: readonly ElementId[];
      readonly conflicts: readonly MergeConflict[];
      readonly message: string;
    }
  | {
      readonly status: "conflict";
      readonly previousBaseRevision: number;
      readonly baseRevision: number;
      readonly branchHead: number;
      readonly mainHead: number;
      readonly autoMergedIds: readonly ElementId[];
      readonly conflicts: readonly MergeConflict[];
      readonly message: string;
    }
  | {
      readonly status: "rebased";
      readonly previousBaseRevision: number;
      readonly baseRevision: number;
      readonly branchHead: number;
      readonly mainHead: number;
      readonly model: ModelState;
      readonly ownChangeset: Changeset | null;
      readonly autoMergedIds: readonly ElementId[];
      readonly conflicts: readonly MergeConflict[];
      /** Stored records kept as the branch had them, each with the problem it already had. */
      readonly warnings?: readonly BranchRebaseWarning[];
      readonly message: string;
    };

/**
 * Writes the rebase carries exactly as the branch stores them: Main never touched the record
 * since the fork and the merged record is the branch's own. Auto-merged, resolved and removed
 * records are never carried.
 */
function carriedWrites(writes: readonly MergeWrite[], onMain: ReadonlySet<ElementId>, atBranch: Readonly<Record<string, BimElement | null>>): Map<ElementId, BimElement> {
  const out = new Map<ElementId, BimElement>();
  for (const w of writes) {
    if (w.record === null || onMain.has(w.elementId)) continue;
    const own = atBranch[w.elementId];
    if (own && (own === w.record || canonicalJson(own) === canonicalJson(w.record))) out.set(w.elementId, w.record);
  }
  return out;
}

/** Every peer reads every feature: a refusal under it is about the record's own value, never about who is connected. */
const EVERY_FEATURE: UpgradePolicy = () => true;

/** What the branch answers when `record` is saved there new (null: it is accepted). Anything unexpected answers "unexpected". */
function refusalOnBranch(branchHead: ModelState, id: ElementId, record: BimElement, policy: UpgradePolicy): string | null {
  try {
    const elements = draftElements(branchHead.elements);
    delete elements[id];
    const without: ModelState = { ...branchHead, elements };
    const again = withUpgradePolicy(policy, () => landMergePart(without, [{ elementId: id, record }]));
    if (again.ok) return null;
    return again.error.elementIds.includes(id) ? again.error.message : "unexpected";
  } catch (err) {
    return err instanceof KernelError && err.elementIds.includes(id) ? err.message : "unexpected";
  }
}

/**
 * Whether `words` (the refusal landing `record` on Main gave) is the record's own problem, stored on
 * the branch: the branch refuses the same record, saved there new, in the same words, whoever is
 * connected. A refusal Main's changes or an older peer bring answers no, so the rebase refuses as before.
 */
function storedProblem(branchHead: ModelState, id: ElementId, record: BimElement, policy: UpgradePolicy, words: string): boolean {
  return refusalOnBranch(branchHead, id, record, policy) === words && refusalOnBranch(branchHead, id, record, EVERY_FEATURE) === words;
}

function touchedIds(changesets: readonly Changeset[]): ElementId[] {
  const ids = new Set<ElementId>();
  for (const cs of changesets) {
    for (const el of cs.elements) ids.add(el.id);
    for (const id of cs.removedIds ?? []) ids.add(id);
  }
  return [...ids];
}

export async function computeBranchRebase(input: ComputeBranchRebaseInput): Promise<ComputedBranchRebase> {
  const { branch, mainHeadModel, branchHeadModel, mainHistory, branchHistory, actor, now } = input;
  const onto = input.ontoName ?? "Main";
  if (!branchAcceptsEdits(branch.state)) {
    throw new BranchRefusal(branchClosedMessage(branch.state));
  }

  const oldBase = branch.baseRevision;
  const mainHead = mainHeadModel.revision;
  const branchHead = branchHeadModel ? branchHeadModel.revision : await branchHistory.headRevision();

  if (!input.fork && mainHead <= oldBase) {
    return {
      status: "up_to_date",
      previousBaseRevision: oldBase,
      baseRevision: oldBase,
      branchHead,
      mainHead,
      autoMergedIds: [],
      conflicts: [],
      message: `Branch "${branch.name}" is already up to date with ${onto} (Rev ${mainHead}).`,
    };
  }

  // Across a merged parent (input.fork) the target's changes run from where the merged copies forked from it.
  const fork = input.fork ? await targetSinceFork({ fork: input.fork, base: oldBase, line: branchHistory, target: mainHistory, targetHead: mainHead }) : null;
  const [mainChanges, branchChanges] = await Promise.all([
    fork ? fork.targetChanges : mainHistory.changesBetween(oldBase, mainHead),
    branchHistory.changesBetween(oldBase, branchHead),
  ]);

  const onBranch = touchedIds(branchChanges);
  const onMain = fork ? fork.touched : new Set(touchedIds(mainChanges));
  const both = [...new Set<ElementId>([...onBranch, ...onMain])];

  // Derive the fork-base snapshot directly from `mainHeadModel` + `mainChanges` when complete
  // so it stays 100% atomic with `mainHeadModel` and avoids reloading the whole Main model again.
  // Across a merged parent the base is the branch's own line at its base, not a revision of the target.
  let atBase: Record<string, BimElement | null>;
  if (both.length === 0) {
    atBase = {};
  } else if (fork) {
    atBase = await branchHistory.elementsAt(oldBase, both);
  } else {
    try {
      atBase = stateAt(mainHeadModel, oldBase, mainChanges, both);
    } catch (err) {
      if (!(err instanceof ForkHistoryError)) throw err;
      atBase = await mainHistory.elementsAt(oldBase, both);
    }
  }

  const atBranch: Record<string, BimElement | null> =
    onBranch.length === 0
      ? {}
      : branchHeadModel
        ? Object.fromEntries(onBranch.map((id) => [id, branchHeadModel.elements[id] ?? null]))
        : await branchHistory.elementsAt(branchHead, onBranch);

  const readBase = (id: ElementId): BimElement | null => atBase[id] ?? null;
  const readMain = (id: ElementId): BimElement | null => mainHeadModel.elements[id] ?? null;
  const readBranch = (id: ElementId): BimElement | null => atBranch[id] ?? null;

  const connChanges = {
    branch: netConnectionChanges(branchChanges, oldBase, branchHead),
    main: fork ? fork.connections : netConnectionChanges(mainChanges, oldBase, mainHead),
  };
  const mainDocElements = elementsOfKind(mainHeadModel.elements, "view", "viewport", "drawing_item");
  const merged =
    input.resolutions && input.resolutions.length > 0
      ? resolveThreeWayMerge(readBase, readMain, readBranch, onBranch, onMain, input.resolutions, connChanges, mainDocElements)
      : threeWayMerge(readBase, readMain, readBranch, onBranch, onMain, connChanges, mainDocElements);

  let baseSettings: ModelSettings;
  try {
    if (fork) {
      if (!branchHistory.settingsAt) throw new ForkHistoryError("This model server can't read model settings at a past revision yet.");
      baseSettings = await branchHistory.settingsAt(oldBase);
    } else baseSettings = settingsAt(mainHeadModel, oldBase, mainChanges);
  } catch (err) {
    if (fork) throw err;
    if (!(err instanceof ForkHistoryError)) throw err;
    if (mainHistory.settingsAt) {
      baseSettings = await mainHistory.settingsAt(oldBase);
    } else {
      const firstBranchSettings = branchChanges.find((cs) => cs.beforeSettings !== undefined)?.beforeSettings;
      baseSettings = firstBranchSettings ?? mainHeadModel.settings;
    }
  }
  const branchSettings: ModelSettings =
    branchHeadModel?.settings ??
    [...branchChanges].reverse().find((cs) => cs.settings !== undefined)?.settings ??
    baseSettings;
  const settingsMerged = threeWayMergeSettings(baseSettings, mainHeadModel.settings, branchSettings, input.resolutions);

  const autoMergedIds: ElementId[] = [
    ...(merged.autoMerged ?? []),
    ...(settingsMerged.autoMergedKeys.length > 0 ? [MODEL_SETTINGS_MERGE_ID] : []),
  ];
  const allConflicts: MergeConflict[] = [
    ...merged.conflicts,
    ...(settingsMerged.conflict ? [settingsMerged.conflict] : []),
  ];

  if (allConflicts.length > 0) {
    return {
      status: "conflict",
      previousBaseRevision: oldBase,
      baseRevision: oldBase,
      branchHead,
      mainHead,
      autoMergedIds,
      conflicts: allConflicts,
      message: `Cannot rebase "${branch.name}" onto ${onto} Rev ${mainHead}: ${allConflicts.length} conflict${allConflicts.length === 1 ? "" : "s"} found. Nothing was changed.`,
    };
  }

  const baseBranch = asBranchState(mainHeadModel, branch.modelId);
  const hasWrites =
    merged.writes.length > 0 ||
    merged.addConnections.length > 0 ||
    merged.removeConnections.length > 0 ||
    settingsMerged.nextSettings !== null;

  if (!hasWrites) {
    return {
      status: "rebased",
      previousBaseRevision: oldBase,
      baseRevision: mainHead,
      branchHead: mainHead,
      mainHead,
      model: baseBranch,
      ownChangeset: null,
      autoMergedIds,
      conflicts: [],
      message: `Rebased "${branch.name}" onto ${onto} Rev ${mainHead} (fast-forward from Rev ${oldBase}).${reparentedWords(input, onto)}`,
    };
  }

  const policy = input.upgradePolicy ?? defaultServerUpgradePolicy;
  const land = (asStored: readonly ElementId[]) => withUpgradePolicy(policy, () =>
    planCommit(
      baseBranch,
      [],
      {
        idempotencyKey: `rebase-${branch.branchId}-${oldBase}-to-${mainHead}-${globalThis.crypto.randomUUID()}`.slice(0, 128),
        baseRevision: mainHead,
        actor,
        command: {
          type: "merge_branch_part",
          branchModelId: branch.modelId,
          discipline: "rebase",
          label: `Rebase "${branch.name}" onto ${onto} Rev ${mainHead}`.slice(0, 160),
        },
      },
      now,
      [],
      {
        mergeLanding: {
          writes: merged.writes,
          add: merged.addConnections,
          remove: merged.removeConnections,
          ...(settingsMerged.nextSettings ? { settings: settingsMerged.nextSettings } : {}),
          ...(asStored.length > 0 ? { asStored } : {}),
        },
      },
    ),
  );

  // A record the branch already stores, untouched by Main and by this merge, is not this rebase's
  // edit: when only such records refuse, and the branch itself would refuse them too, keep them as
  // stored and report each. Every record the rebase changes is still checked and refused as before.
  let decision = land([]);
  const warnings: BranchRebaseWarning[] = [];
  const kept: ElementId[] = [];
  let carried: Map<ElementId, BimElement> | null = null;
  while (!decision.ok && branchHeadModel && warnings.length < MAX_REBASE_STALE_RECORDS && !NOT_STORED_VALUE_CODES.has(decision.error.code)) {
    const ids = decision.error.elementIds;
    carried ??= carriedWrites(merged.writes, onMain, atBranch);
    const own = carried;
    if (ids.length === 0 || ids.some((id) => !own.has(id) || kept.includes(id))) break;
    const words = decision.error.message;
    if (!ids.every((id) => storedProblem(branchHeadModel, id, own.get(id)!, policy, words))) break;
    warnings.push({ elementIds: ids, words });
    kept.push(...ids);
    decision = land(kept);
  }

  if (!decision.ok) {
    const conflictEl = decision.error.elementIds[0] ?? asElementId("model");
    return {
      status: "conflict",
      previousBaseRevision: oldBase,
      baseRevision: oldBase,
      branchHead,
      mainHead,
      autoMergedIds,
      conflicts: [{ elementId: conflictEl, words: decision.error.message }],
      message: `Cannot rebase "${branch.name}" onto ${onto} Rev ${mainHead}: ${decision.error.message}`,
    };
  }

  const ownChangeset: Changeset = {
    ...decision.changeset,
    rebased: true,
  };
  const warning = markupOwnerWarning(orphanedMarkups(decision.model, "whole-model"));
  const autoPart = autoMergedIds.length > 0 ? `, ${autoMergedIds.length} auto-merged` : "";
  const settingsPart =
    settingsMerged.nextSettings !== null
      ? merged.writes.length > 0
        ? " + model settings"
        : "model settings"
      : "";
  const replayDesc =
    merged.writes.length > 0
      ? `${merged.writes.length} record${merged.writes.length === 1 ? "" : "s"}${settingsPart} replayed`
      : settingsPart
        ? `${settingsPart} replayed`
        : "0 records replayed";
  return {
    status: "rebased",
    previousBaseRevision: oldBase,
    baseRevision: mainHead,
    branchHead: decision.model.revision,
    mainHead,
    model: decision.model,
    ownChangeset,
    autoMergedIds,
    conflicts: [],
    ...(warnings.length > 0 ? { warnings } : {}),
    message: `Rebased "${branch.name}" onto ${onto} Rev ${mainHead} (from Rev ${oldBase}; ${replayDesc}${autoPart}).${reparentedWords(input, onto)}${warning ? " " + warning : ""}${keptWords(warnings)}`,
  };
}

/** " Its parent already merged into Main, so it now starts from Main." (empty for an ordinary rebase). */
function reparentedWords(input: ComputeBranchRebaseInput, onto: string): string {
  return input.fork ? ` Its parent already merged into ${onto}, so it now starts from ${onto} and merges into it.` : "";
}

/** " Kept 1 record as this branch stores it, with a problem it already had: …" (empty when none). */
function keptWords(warnings: readonly BranchRebaseWarning[]): string {
  if (warnings.length === 0) return "";
  const n = warnings.reduce((sum, w) => sum + w.elementIds.length, 0);
  return ` Kept ${n} record${n === 1 ? "" : "s"} as this branch stores ${n === 1 ? "it" : "them"}, with ${warnings.length === 1 ? "a problem it" : "problems they"} already had: ${warnings.map((w) => w.words).join("; ")}. Fix ${n === 1 ? "it" : "them"} on the branch.`;
}
