import {
  ForkHistoryError,
  MODEL_SETTINGS_DISCIPLINE,
  MODEL_SETTINGS_MERGE_ID,
  approvalEvaluator,
  coveringResponsibilities,
  disciplineLabel,
  elementsOfKind,
  isLiveElement,
  mergeDependencies,
  mergeElementName,
  mergeParts,
  partDeltaDigest,
  modelCoverageContext,
  settingsDeltaDigest,
  sheetMembership,
  suggestedScopeFor,
  planLanding,
  threeWayMerge,
  threeWayMergeSettings,
  topologyConnections,
  type ApprovalRule,
  type BimElement,
  type BranchRef,
  type Changeset,
  type Connection,
  type ElementId,
  type MergeApprovalRecord,
  type MergePart,
  type MergeWrite,
  type ModelSettings,
  type ModelState,
  type ProjectLead,
  type Responsibility,
} from "@permitzip/bim-kernel";
import {
  netConnectionChanges,
} from "@permitzip/bim-kernel/lineages";
import { targetSinceFork, type HistoryReader, type MergeFork } from "../branches/history";
import { MERGE_WORDS, type LandedPart, type MergePreview, type PreviewPart, type WaitingPart } from "./messages";

/**
 * The merge engine (round 8 step 8b, lane M), host-neutral: it reads both
 * histories, runs the kernel's three-way merge over the changed sets only,
 * groups the branch's changes into parts by who must approve them, and at
 * apply time lands only the approved parts that hang on no waiting part.
 *
 * The host supplies who is responsible and who approved, read as the person
 * (`MergeApprovalSource`); the engine recomputes coverage from the model it
 * holds, so a forged or stale proposal row can't widen what lands.
 */

export interface MergeSides {
  readonly branch: Pick<BranchRef, "branchId" | "name" | "baseRevision" | "baseModelId" | "state">;
  readonly mainHistory: HistoryReader;
  readonly branchHistory: HistoryReader;
  /** The branch head, for coverage (classes, systems) and its topology. */
  readonly branchHead: ModelState;
  /**
   * Set when the branch's parent already merged into the target (`mainHistory`
   * is then the target's line, not the parent's): the base is the branch's own
   * line at its base revision, and the target's changes are read since `targetPin`.
   */
  readonly fork?: MergeFork;
}

export interface ApprovalSnapshot {
  readonly responsibilities: readonly Responsibility[];
  readonly approvals: readonly MergeApprovalRecord[];
  readonly leads: readonly ProjectLead[];
  readonly rules: Readonly<Record<string, ApprovalRule>>;
}

/** What the host knows about one proposal, read as the person. */
export interface ProposalSnapshot extends ApprovalSnapshot {
  /** Bound by the host to this reviewed proposal and authenticated person.
   * Never a merge message field. Absent for proposer-only hosts. */
  readonly authorizedMergerId?: string;
  readonly proposal: { readonly id: string; readonly baseModelId: string; readonly branchId: string; readonly status: string; readonly proposedBy: string };
}

/** The host side, read as the person (their own token), never with a service key. */
export interface MergeApprovalSource {
  responsibilitiesFor(input: { readonly userId: string; readonly token: string; readonly baseModelId: string }): Promise<ApprovalSnapshot | { readonly error: string }>;
  proposalFor(input: { readonly userId: string; readonly token: string; readonly proposalId: string }): Promise<ProposalSnapshot | { readonly error: string } | null>;
}

/** Lands one part (or an atomic landing group) on Main as one ordinary revision attributed to the person (the store's commit path). */
export interface MainLander {
  land(input: {
    /** Exact reviewed parts in this group, for a host saving the receipt with the revision. */
    readonly parts?: readonly Omit<LandedPart, "revision">[];
    readonly writes: readonly MergeWrite[];
    readonly add: readonly Connection[];
    readonly remove: readonly Connection[];
    readonly label: string;
    readonly discipline?: string;
    /** All disciplines participating when an atomic landing group merges multiple parts in one revision. */
    readonly disciplines?: readonly string[];
    /** Merged `ModelSettings` to apply on Main with this landing (when landing `model_settings`). */
    readonly settings?: ModelSettings;
    /** Main's head the merge was computed on: a later change on Main to what this part writes refuses it. */
    readonly mainHead?: number;
    /** Source head used to compute this landing, including partial merges. */
    readonly sourceRevision?: number;
  }): Promise<{ readonly ok: true; readonly revision: number } | { readonly ok: false; readonly message: string }>;
}

function lastTouched(changesets: readonly Changeset[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const cs of changesets) {
    for (const el of cs.elements) out.set(el.id, Math.max(out.get(el.id) ?? 0, cs.revision));
    for (const id of cs.removedIds ?? []) out.set(id, Math.max(out.get(id) ?? 0, cs.revision));
  }
  return out;
}

function touchedIds(changesets: readonly Changeset[]): ElementId[] {
  const ids = new Set<ElementId>();
  for (const cs of changesets) {
    for (const el of cs.elements) ids.add(el.id);
    for (const id of cs.removedIds ?? []) ids.add(id);
  }
  return [...ids];
}

function ruleReader(rules: Readonly<Record<string, ApprovalRule>>): (discipline: string) => ApprovalRule {
  return (d) => (rules[d] === "any_one" ? "any_one" : "each");
}

function fallbackSettings(
  mainChanges: readonly Changeset[],
  branchChanges: readonly Changeset[],
  branchHeadSettings: ModelSettings,
): { readonly baseSettings: ModelSettings; readonly mainSettings: ModelSettings } {
  const baseFromMain = mainChanges.find((cs) => cs.beforeSettings !== undefined)?.beforeSettings;
  const mainFromMain = [...mainChanges].reverse().find((cs) => cs.settings !== undefined)?.settings;
  const baseFromBranch = branchChanges.find((cs) => cs.beforeSettings !== undefined)?.beforeSettings;
  const baseSettings = baseFromMain ?? baseFromBranch ?? branchHeadSettings;
  const mainSettings = mainFromMain ?? baseSettings;
  return { baseSettings, mainSettings };
}

async function resolveSettings(
  sides: MergeSides,
  base: number,
  mainHead: number,
  mainChanges: readonly Changeset[],
  branchChanges: readonly Changeset[],
): Promise<{ readonly baseSettings: ModelSettings; readonly mainSettings: ModelSettings }> {
  if (sides.mainHistory.settingsAt) {
    try {
      const [baseSettings, mainSettings] = await Promise.all([
        sides.mainHistory.settingsAt(base),
        sides.mainHistory.settingsAt(mainHead),
      ]);
      return { baseSettings, mainSettings };
    } catch {
      return fallbackSettings(mainChanges, branchChanges, sides.branchHead.settings);
    }
  }
  return fallbackSettings(mainChanges, branchChanges, sides.branchHead.settings);
}

/** Settings at a fork across a merged parent: the branch line's at its base, the target's at its head. */
async function forkSettings(sides: MergeSides, base: number, mainHead: number): Promise<{ readonly baseSettings: ModelSettings; readonly mainSettings: ModelSettings }> {
  const baseAt = sides.branchHistory.settingsAt;
  const mainAt = sides.mainHistory.settingsAt;
  if (!baseAt || !mainAt) throw new ForkHistoryError("This model server can't read model settings at a past revision yet.");
  const [baseSettings, mainSettings] = await Promise.all([baseAt(base), mainAt(mainHead)]);
  return { baseSettings, mainSettings };
}

export interface ComputedMerge {
  readonly preview: MergePreview;
  /** Each part's digest now, from the held model. */
  readonly digestOf: (part: MergePart) => string;
  readonly parts: readonly MergePart[];
  readonly writes: ReadonlyMap<ElementId, MergeWrite>;
  /** Merged `ModelSettings` to write onto Main when the `model_settings` part lands, or null. */
  readonly settingsWrite: ModelSettings | null;
  readonly connections: { readonly add: readonly Connection[]; readonly remove: readonly Connection[] };
  readonly branchChanges: readonly Changeset[];
  readonly deps: ReadonlyMap<ElementId, readonly ElementId[]>;
  /** Main's record of a changed element, for naming one the branch removed. */
  readonly onMain: (id: ElementId) => BimElement | null;
  readonly conflicts: MergePreview["conflicts"];
}

/** The merge as it stands now: both histories read, merged, split into parts. */
export async function computeMerge(sides: MergeSides, snapshot: ApprovalSnapshot): Promise<ComputedMerge> {
  const base = sides.branch.baseRevision;
  const [mainHead, branchHead] = await Promise.all([sides.mainHistory.headRevision(), sides.branchHistory.headRevision()]);
  const fork = sides.fork ? await targetSinceFork({ fork: sides.fork, base, line: sides.branchHistory, target: sides.mainHistory, targetHead: mainHead }) : null;
  const [mainChanges, branchChanges] = await Promise.all([fork ? fork.targetChanges : sides.mainHistory.changesBetween(base, mainHead), sides.branchHistory.changesBetween(base, branchHead)]);
  const onBranch = touchedIds(branchChanges);
  const onMain = fork ? fork.touched : new Set(touchedIds(mainChanges));
  const both = [...new Set<ElementId>([...onBranch, ...onMain])];
  // Across a merged parent the base is the branch's own line at its base revision, not the target's.
  const baseLine = fork ? sides.branchHistory : sides.mainHistory;
  const [atBase, atMain, atBranch, { baseSettings, mainSettings }] = await Promise.all([
    baseLine.elementsAt(base, both),
    sides.mainHistory.elementsAt(mainHead, both),
    sides.branchHistory.elementsAt(branchHead, onBranch),
    fork ? forkSettings(sides, base, mainHead) : resolveSettings(sides, base, mainHead, mainChanges, branchChanges),
  ]);
  const read = (rec: Record<string, BimElement | null>) => (id: ElementId) => rec[id] ?? null;
  // Unchanged ids have the same value in both heads. Use the held branch
  // kind index for those only, and Main's exact history for every touched id.
  const docs: BimElement[] = [];
  if (onBranch.some((id) => {
    const el = atBranch[id];
    return el?.kind === "view" || el?.kind === "viewport" || el?.kind === "drawing_item";
  })) {
    const changed = new Set(both);
    for (const el of elementsOfKind(sides.branchHead.elements, "view", "viewport", "drawing_item")) {
      if (!changed.has(el.id)) docs.push(el);
    }
    for (const id of both) {
      const el = atMain[id];
      if (el && (el.kind === "view" || el.kind === "viewport" || el.kind === "drawing_item")) docs.push(el);
    }
  }
  const merged = threeWayMerge(read(atBase), read(atMain), read(atBranch), onBranch, onMain, {
    branch: netConnectionChanges(branchChanges, base, branchHead), main: fork ? fork.connections : netConnectionChanges(mainChanges, base, mainHead),
  }, docs);
  const branchSettings = sides.branchHead.settings;
  const settingsMerged = threeWayMergeSettings(baseSettings, mainSettings, branchSettings);
  const allConflicts = settingsMerged.conflict ? [...merged.conflicts, settingsMerged.conflict] : merged.conflicts;

  // Parts over what the branch brings (writes) and what it can't yet (conflicts): the branch's record, or the base's when it removed it.
  const conflictIds = merged.conflicts.map((c) => c.elementId);
  const recordOf = (id: ElementId) => atBranch[id] ?? atBase[id] ?? atMain[id] ?? null;
  const subjects = [...merged.writes.map((w) => w.elementId), ...conflictIds].flatMap((id) => {
    const r = recordOf(id);
    return r ? [r] : [];
  });
  // A responsibility scoped to sheets covers what the branch's sheets show (built once from the sheets' view lists).
  const ctx = modelCoverageContext(sides.branchHead, { sheetsOf: sheetMembership(sides.branchHead) });
  const coverage = coveringResponsibilities(subjects, snapshot.responsibilities, ctx);
  const elementParts = mergeParts(coverage);
  const settingsPart: MergePart | null =
    settingsMerged.nextSettings !== null || settingsMerged.conflict !== null
      ? { discipline: MODEL_SETTINGS_DISCIPLINE, responsibilityIds: [], elementIds: [MODEL_SETTINGS_MERGE_ID] }
      : null;
  const parts: readonly MergePart[] = settingsPart ? [...elementParts, settingsPart] : elementParts;
  const subjectById = new Map(subjects.map((el) => [el.id, el]));
  const settingsDigest = settingsPart ? settingsDeltaDigest(base, branchSettings) : null;
  const digests = new Map<MergePart, string>(
    parts.map((p) => [
      p,
      p === settingsPart && settingsDigest !== null ? settingsDigest : partDeltaDigest(p, base, (id) => atBranch[id] ?? null),
    ]),
  );
  const digestOf = (p: MergePart) =>
    digests.get(p) ??
    (p.discipline === MODEL_SETTINGS_DISCIPLINE ? settingsDeltaDigest(base, branchSettings) : partDeltaDigest(p, base, (id) => atBranch[id] ?? null));
  const evaluator = approvalEvaluator(parts, { ...snapshot, ruleFor: ruleReader(snapshot.rules), changedSince: () => new Set(), digestOf });
  const touched = lastTouched(branchChanges);
  const settingsLastChanged = branchChanges.reduce(
    (max, cs) => (cs.settings !== undefined ? Math.max(max, cs.revision) : max),
    base,
  );
  const previewParts: PreviewPart[] = parts.map((p) => {
    const approvers = evaluator.approversOf(p).map((a) => a.label);
    const isSettings = p.discipline === MODEL_SETTINGS_DISCIPLINE;
    // No one covers it: "Take responsibility for this" starts from the part's own levels and systems (not applicable to model settings).
    const suggested =
      !isSettings && p.responsibilityIds.length === 0
        ? suggestedScopeFor(p.elementIds.flatMap((id) => subjectById.get(id) ?? []), ctx, sides.branchHead)
        : null;
    return {
      ...p,
      lastChangedRevision: isSettings ? settingsLastChanged : Math.max(base, ...p.elementIds.map((id) => touched.get(id) ?? base)),
      deltaDigest: digestOf(p),
      approvers,
      ...(suggested ? { suggestedScope: suggested.scope, suggestedScopeWords: suggested.words } : {}),
    };
  });
  // Deleted openings have no record at the branch head. Only the comparison
  // knows the old host. Reuse its pinned base, including across a merged parent.
  const removedOpeningHosts = new Set<string>();
  for (const part of elementParts) {
    for (const id of part.elementIds) {
      const before = atBase[id];
      if (before?.kind !== "opening" || isLiveElement(atBranch[id] ?? undefined)) continue;
      const host = sides.branchHead.elements[before.hostId];
      if (isLiveElement(host)) removedOpeningHosts.add(before.hostId);
    }
  }
  const records = new Map<ElementId, BimElement | null>(merged.writes.map((w) => [w.elementId, w.record]));
  const deps = mergeDependencies(records, { connectionsOf: topologyConnections(sides.branchHead), targetOf: read(atMain) });
  return {
    preview: {
      branchId: sides.branch.branchId,
      branchName: sides.branch.name,
      baseRevision: base,
      branchHead,
      mainHead,
      parts: previewParts,
      ...(removedOpeningHosts.size ? { removedOpeningHostIds: [...removedOpeningHosts].sort() } : {}),
      conflicts: allConflicts,
      alreadyOnMain: merged.alreadyOnMain.length + settingsMerged.alreadyOnMainKeys.length,
      ...(settingsMerged.changedKeys.length > 0
        ? {
            settingsChange: {
              changedKeys: settingsMerged.changedKeys,
              ...(settingsMerged.autoMergedKeys.length > 0 ? { autoMergedKeys: settingsMerged.autoMergedKeys } : {}),
            },
          }
        : {}),
    },
    digestOf,
    parts,
    writes: new Map(merged.writes.map((w) => [w.elementId, w])),
    settingsWrite: settingsMerged.nextSettings,
    connections: { add: merged.addConnections, remove: merged.removeConnections },
    branchChanges,
    deps,
    onMain: read(atMain),
    conflicts: allConflicts,
  };
}

export async function previewMerge(sides: MergeSides, source: MergeApprovalSource, who: { readonly userId: string; readonly token: string }): Promise<{ readonly ok: true; readonly preview: MergePreview } | { readonly ok: false; readonly message: string }> {
  const snapshot = await source.responsibilitiesFor({ ...who, baseModelId: sides.branch.baseModelId });
  if ("error" in snapshot) return { ok: false, message: snapshot.error };
  const computed = await computeMerge(sides, snapshot);
  return { ok: true, preview: computed.preview };
}

export type ApplyOutcome =
  | { readonly ok: true; readonly landed: readonly LandedPart[]; readonly waiting: readonly WaitingPart[]; readonly allLanded: boolean }
  | { readonly ok: false; readonly message: string };

/**
 * Apply: recompute the merge and coverage from the model, read the
 * proposal's approvals as the person, land only what may land. Each atomic
 * landing group (a single part when acyclic, or a strongly-connected cycle of
 * mutually dependent parts) is one revision on Main; groups land in
 * dependency-first topological order. Never a change order, never a cost.
 */
export async function applyMerge(
  sides: MergeSides,
  source: MergeApprovalSource,
  lander: MainLander,
  who: { readonly userId: string; readonly token: string; readonly canEdit: boolean },
  proposalId: string,
): Promise<ApplyOutcome> {
  if (sides.branch.state === "merged" || sides.branch.state === "closed") return { ok: false, message: MERGE_WORDS.branchClosed };
  if (!who.canEdit) return { ok: false, message: MERGE_WORDS.noEdit };
  const snapshot = await source.proposalFor({ userId: who.userId, token: who.token, proposalId });
  if (snapshot === null) return { ok: false, message: MERGE_WORDS.wrongProposal };
  if ("error" in snapshot) return { ok: false, message: snapshot.error };
  if (snapshot.proposal.id !== proposalId || snapshot.proposal.branchId !== sides.branch.branchId ||
      snapshot.proposal.baseModelId !== sides.branch.baseModelId) return { ok: false, message: MERGE_WORDS.wrongProposal };
  if (snapshot.proposal.status !== "open" && snapshot.proposal.status !== "partly_merged") return { ok: false, message: MERGE_WORDS.proposalClosed };
  const delegated = snapshot.proposal.proposedBy !== who.userId;
  if (delegated && snapshot.authorizedMergerId !== who.userId) return { ok: false, message: MERGE_WORDS.notProposer };

  const computed = await computeMerge(sides, snapshot);
  // An approval counts only for the digest of the part as the model holds it now (product decision, answer 2).
  const evaluator = approvalEvaluator(computed.parts, { ...snapshot, ruleFor: ruleReader(snapshot.rules), changedSince: () => new Set(), digestOf: computed.digestOf });
  const labels = (d: string) => disciplineLabel(d);
  const name = (id: ElementId) => (id === MODEL_SETTINGS_MERGE_ID ? "Model settings" : mergeElementName(computed.writes.get(id)?.record ?? computed.onMain(id), id));
  const plan = planLanding(computed.parts, evaluator.gate, computed.deps, computed.conflicts, { label: labels, name });
  const waiting: WaitingPart[] = plan.verdicts.filter((v) => !v.lands).map((v) => ({ discipline: v.part.discipline, words: v.words ?? "Waiting" }));
  // Only the author can choose to land a subset of approved parts.
  if (delegated && waiting.length) return { ok: false, message: MERGE_WORDS.waitingForReview };
  if (plan.landingGroups.length === 0) return { ok: true, landed: [], waiting: waiting.length > 0 ? waiting : [{ discipline: "", words: MERGE_WORDS.nothingToLand }], allLanded: false };

  const landed: LandedPart[] = [];
  const failed = new Set<ElementId>();
  const landedAddedConnIds = new Set<string>();
  const landedRemovedConnIds = new Set<string>();
  const connectionEnds = (c: Connection) => [c.a.elementId, c.b.elementId];
  for (const group of plan.landingGroups) {
    const groupIds = new Set(group.elementIds);
    const hangsOnFailed = group.elementIds.find((id) => (computed.deps.get(id) ?? []).some((on) => !groupIds.has(on) && failed.has(on)));
    if (hangsOnFailed !== undefined) {
      group.elementIds.forEach((id) => failed.add(id));
      for (const part of group.parts) {
        waiting.push({ discipline: part.discipline, words: `${labels(part.discipline)} waits: what it depends on couldn't land just now. Try Merge approved parts again.` });
      }
      continue;
    }
    const writes = group.elementIds.flatMap((id) => {
      if (id === MODEL_SETTINGS_MERGE_ID) return [];
      const w = computed.writes.get(id);
      return w ? [w] : [];
    });
    const settingsToLand = groupIds.has(MODEL_SETTINGS_MERGE_ID) ? computed.settingsWrite : null;
    const add = computed.connections.add.filter((c) => !landedAddedConnIds.has(c.id) && connectionEnds(c).some((id) => groupIds.has(id)));
    const remove = computed.connections.remove.filter((c) => !landedRemovedConnIds.has(c.id) && connectionEnds(c).some((id) => groupIds.has(id)));
    const label = `Merge ${sides.branch.name}: ${group.disciplines.map(labels).join(" + ")}`;
    const groupParts = group.parts.map(part => ({
      discipline: part.discipline, elementIds: part.elementIds, deltaDigest: computed.digestOf(part),
    }));
    const result = await lander.land({
      parts: groupParts,
      writes,
      add,
      remove,
      label,
      discipline: group.disciplines[0],
      ...(group.disciplines.length > 1 ? { disciplines: group.disciplines } : {}),
      ...(settingsToLand ? { settings: settingsToLand } : {}),
      mainHead: computed.preview.mainHead,
      sourceRevision: computed.preview.branchHead,
    });
    if (!result.ok) {
      group.elementIds.forEach((id) => failed.add(id));
      for (const part of group.parts) {
        waiting.push({ discipline: part.discipline, words: result.message });
      }
      continue;
    }
    for (const c of add) landedAddedConnIds.add(c.id);
    for (const c of remove) landedRemovedConnIds.add(c.id);
    for (const part of groupParts) landed.push({ ...part, revision: result.revision });
  }
  return { ok: true, landed, waiting, allLanded: waiting.length === 0 && landed.length === computed.parts.length };
}
