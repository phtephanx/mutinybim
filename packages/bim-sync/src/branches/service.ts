import {
  DISCARD_ON_MAIN,
  ForkHistoryError,
  HISTORY_MAIN_LINEAGE_ID,
  MERGE_INTO_MAIN_REFUSED,
  mergeIntoConflictWords,
  mergeResolutionWords,
  asElementId,
  branchAcceptsEdits,
  branchClosedMessage,
  branchModelId,
  forkSteps,
  mergeIntoPlanHasWrites,
  parseBranchModelId,
  summarizeChangeset,
  type BranchBase,
  type BranchRef,
  type HistoryCommitSummary,
  type MergeResolution,
  type ModelState,
} from "@permitzip/bim-kernel";
import { commonAncestor, LineageError, lineageChain, lineageLookup, lineageModelId, mergeTarget } from "@permitzip/bim-kernel/lineages";
import { answerCoverage, COVERAGE_WORDS, CoverageRefusal } from "./coverage";
import { BRANCH_EDIT_REQUIRED, type BranchClientMessage, type BranchServerMessage } from "./protocol";
import { answerUndoHistory } from "./undo-history";
import { idsChangedBetween, idsChangedMainVsBranch, type HistoryReader } from "./history";
import { BranchRefusal, type BranchRegistry } from "./registry";
import { computeBranchMergeInto, type BranchMergeIntoHost } from "./merge-into";
import { createChildLineage } from "../lineages/registry";
import type { PrincipalLineage } from "../authorization";
import { lineageAsBranchRef } from "../lineages/protocol";
import { LINEAGE_RIGHTS_WORDS, rightsOn, type LineageRow } from "../lineages/rights";
import type { LineageStore } from "../lineages/service";

/** Who is asking (the hub's principal for the connection). */
export interface BranchCaller {
  readonly actorId: string;
  readonly canWrite: boolean;
  /** Round 11 (W11): the caller's rights per copy; with it, lists show only copies they can read and closing a copy needs edit on it. */
  readonly lineage?: PrincipalLineage;
}

export interface BranchServiceOptions {
  /** The model this hub serves: Main's id, or a branch's `<base>~<branch>` id. */
  readonly modelId: string;
  readonly registry: BranchRegistry;
  /** This model's history (on a branch: `branchHistory`). */
  readonly history: HistoryReader;
  /** On a branch: Main's history, for "compare with Main". */
  readonly main?: HistoryReader;
  /** Optional sibling/child copy history lookup for visual branch-to-branch compare (Main vs branch or branch A vs branch B). */
  readonly historyOfBranch?: (branchId: string) => Promise<{ readonly history: HistoryReader; readonly branch: BranchRef } | null>;
  /** On a branch: its record as loaded. */
  readonly branch?: BranchRef | null;
  /** The model as it stands (round 9 `coverage_check` reads classes, systems and sheets from it). Absent: coverage isn't served. */
  readonly head?: () => Promise<ModelState>;
  /** On a branch: pull/rebase Main's latest changes into this open branch, optionally resolving conflicts. */
  readonly rebase?: (
    who: BranchCaller,
    resolutions?: readonly MergeResolution[],
  ) => Promise<Omit<Extract<BranchServerMessage, { type: "branch_rebase_result" }>, "type" | "requestId">>;
  /** #1339: branch-to-branch merges (`branch_merge_into`) and forks from a named branch. Absent: not served (an older host). */
  readonly mergeInto?: BranchMergeIntoHost;
  /**
   * `rebase` moves a branch whose parent already merged onto the line the parent merged into
   * (re-parent on merge), so `onto: "main"` is served for a branch whose parent line merged into Main.
   * Absent: a branch started from another branch rebases onto that branch only.
   */
  readonly rebaseReparents?: boolean;
}

/** Round 8b words, no longer said by this service (a branch session makes a copy of itself, round 11); kept for callers that still read it. */
export const START_BRANCH_FROM_MAIN = "Branches start from Main. Switch back to Main, then start a new branch.";
export const NOT_ON_A_BRANCH = "This session is on Main, so there is no Main to compare with. Open a branch first.";
export const HISTORY_EDIT_PENDING = "This revision includes an edit of yours that is still being saved. Try again when it is saved.";
const REQUEST_FAILED = "The model server couldn't do that just now; see its log. Try again.";
const NO_SUCH_COPY = "That copy no longer exists. Pick another from the list.";
/** #1339 words. */
export const MERGE_INTO_UNAVAILABLE = "Merging one branch into another isn't available on this model server yet. Ask your administrator to update the server.";
export const MERGE_INTO_STALE = "A branch changed after this merge was previewed. Preview the merge again, then approve what it shows.";
export const MERGE_INTO_SAME = "A branch can't be merged into itself. Pick a different target branch.";
export const MERGE_FROM_MAIN = "Main isn't merged into a branch. Pull Main's changes with branches.rebase(ctx) on the branch instead.";
export const REBASE_ONTO_MAIN_NESTED = "This branch was started from another branch, so it rebases onto that branch. Merge it into its parent (branches.mergeInto), or start a branch from Main for work that goes straight to Main.";
export const FORK_MAIN_FROM_BRANCH = "Open Main to start a branch from Main; this session is on a branch started from another branch.";

/**
 * Whether a `state_at` read names the copy this service serves (no model; "main" while on Main; this copy's own id). Only
 * that history holds the caller's edits still being saved, so only that read is held back until they are.
 */
export function stateAtReadsThisCopy(model: "main" | { readonly branchId: string } | undefined, current: BranchRef | null): boolean {
  if (model === undefined) return true;
  if (model === "main") return current === null;
  return current !== null && model.branchId === current.branchId;
}

function isLineageStore(registry: BranchRegistry): registry is BranchRegistry & LineageStore {
  return typeof Reflect.get(registry, "rows") === "function" && typeof Reflect.get(registry, "createCopy") === "function";
}

/**
 * Answers branch and history requests for one hub. Creating or closing a
 * branch needs model editing access; listing and reading need only the read
 * access every connection already passed.
 */
export class BranchService {
  private branch: BranchRef | null;
  readonly baseModelId: string;

  constructor(private readonly opts: BranchServiceOptions) {
    this.branch = opts.branch ?? null;
    this.baseModelId = parseBranchModelId(opts.modelId)?.baseModelId ?? opts.modelId;
  }

  /** This service merges branches into branches and forks named branches (#1339): its host gave it `mergeInto` and copies record a parent. */
  servesMergeInto(): boolean {
    return this.opts.mergeInto !== undefined && isLineageStore(this.opts.registry);
  }

  /** This service answers `coverage_check` (its host gave it the model's head). */
  servesCoverage(): boolean {
    return this.opts.head !== undefined;
  }

  /** The branch this hub serves (null on Main). */
  current(): BranchRef | null {
    return this.branch;
  }

  private readonly stateListeners = new Set<(ref: BranchRef) => void>();

  /** The branch's record changed elsewhere (closed, merged, rebased). Listeners hear state or base-revision changes. */
  setCurrent(ref: BranchRef): void {
    const prior = this.branch;
    if (!prior || ref.modelId !== prior.modelId) return;
    this.branch = ref;
    if (prior.state === ref.state && prior.baseRevision === ref.baseRevision) return;
    for (const listener of this.stateListeners) {
      try {
        listener(ref);
      } catch (err) {
        console.error("[bim-sync] a branch state listener failed", { modelId: ref.modelId, state: ref.state, err });
      }
    }
  }

  /**
   * Main's records and connections at this branch's start, for `ids` (#1335):
   * the "base version of an element on this branch" the history reads use
   * (revisions at or below the base are Main's). Null on Main.
   */
  async branchBase(ids: readonly string[]): Promise<BranchBase | null> {
    const branch = this.branch;
    if (!branch) return null;
    const history = this.opts.history;
    if (!history.connectionsAt) throw new BranchRefusal("This model server can't read Main's connections at a branch's start yet.");
    const unique = [...new Set(ids)];
    const [elements, connections] = await Promise.all([history.elementsAt(branch.baseRevision, unique), history.connectionsAt(branch.baseRevision, unique)]);
    const { parentBranchId } = await this.withParent(branch);
    return { revision: branch.baseRevision, ...(parentBranchId ? { parentBranchId } : {}), elements, connections };
  }

  /** Called once per change of this branch's state (the hub tells its connections). */
  onStateChange(listener: (ref: BranchRef) => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  async handle(msg: BranchClientMessage, who: BranchCaller, visibleRevision?: (head: number) => number): Promise<BranchServerMessage> {
    const { requestId } = msg;
    try {
      return await this.answer(msg, who, visibleRevision);
    } catch (err) {
      if (err instanceof BranchRefusal || err instanceof ForkHistoryError || err instanceof CoverageRefusal || err instanceof LineageError) return { type: "request_refused", requestId, reason: err.message };
      console.error("[bim-sync] branch request failed", { type: msg.type, modelId: this.opts.modelId, err });
      return { type: "request_refused", requestId, reason: REQUEST_FAILED };
    }
  }

  private async answer(msg: BranchClientMessage, who: BranchCaller, visibleRevision?: (head: number) => number): Promise<BranchServerMessage> {
    const { requestId } = msg;
    const registry = this.opts.registry;
    switch (msg.type) {
      case "branch_list":
        return { type: "branches", requestId, branches: await this.withParents(who.lineage && isLineageStore(registry) ? await this.readableBranches(registry, who.lineage, msg.includeNested === true && this.servesMergeInto()) : await registry.list(this.baseModelId)) };
      case "branch_create": {
        if (!who.canWrite) throw new BranchRefusal(BRANCH_EDIT_REQUIRED);
        const named = await this.namedFork(msg.from, who);
        if (named) {
          const head = await named.history.headRevision();
          const from = msg.fromRevision ?? head;
          if (from < head) forkSteps(head, from, await named.history.changesBetween(from, head));
          else if (from > head) throw new BranchRefusal(`Version ${from} is newer than the branch it would start from (it is at version ${head}).`);
          if (named.branch) {
            const branch = await createChildLineage(registry, { parent: named.branch, name: msg.name, baseRevision: from, createdBy: who.actorId });
            return { type: "branch_saved", requestId, branch: await this.withParent(branch) };
          }
          const forkSettings = named.history.settingsAt ? await named.history.settingsAt(from) : undefined;
          const branch = await registry.create({ baseModelId: this.baseModelId, name: msg.name, baseRevision: from, createdBy: who.actorId, ...(forkSettings ? { settings: forkSettings } : {}) });
          return { type: "branch_saved", requestId, branch };
        }
        const head = await this.opts.history.headRevision();
        const from = msg.fromRevision ?? head;
        if (from < head) forkSteps(head, from, await this.opts.history.changesBetween(from, head));
        else if (from > head) throw new BranchRefusal(`Version ${from} is newer than this model (it is at version ${head}).`);
        const forkSettings = this.opts.history.settingsAt ? await this.opts.history.settingsAt(from) : undefined;
        // Round 11 (L11): any copy can be a parent; a branch session makes a copy of itself.
        const branch = this.branch
          ? await createChildLineage(registry, { parent: this.branch, name: msg.name, baseRevision: from, createdBy: who.actorId })
          : await registry.create({ baseModelId: this.baseModelId, name: msg.name, baseRevision: from, createdBy: who.actorId, ...(forkSettings ? { settings: forkSettings } : {}) });
        return { type: "branch_saved", requestId, branch: await this.withParent(branch) };
      }
      case "branch_close": {
        if (!who.canWrite && !who.lineage) throw new BranchRefusal(BRANCH_EDIT_REQUIRED);
        const id = branchModelId(this.baseModelId, msg.branchId);
        if (who.lineage && isLineageStore(registry)) this.requireEditOn(await registry.rows(this.baseModelId), who.lineage, msg.branchId);
        const branch = await registry.close(id, who.actorId);
        this.setCurrent(branch);
        return { type: "branch_saved", requestId, branch };
      }
      case "branch_rebase": {
        const branch = this.branch;
        if (!branch) throw new BranchRefusal(NOT_ON_A_BRANCH);
        if (!branchAcceptsEdits(branch.state)) throw new BranchRefusal(branchClosedMessage(branch.state));
        if (!who.canWrite && !who.lineage) throw new BranchRefusal(BRANCH_EDIT_REQUIRED);
        if (!this.opts.rebase) throw new BranchRefusal("Rebasing from Main isn't available on this model server yet.");
        await this.requireRebaseAccess(branch, who.lineage, msg.onto === "main");
        const resolutions: readonly MergeResolution[] | undefined = msg.resolutions?.map((r) => ({
          elementId: asElementId(r.elementId),
          ...(r.field !== undefined ? { field: r.field } : {}),
          choose: r.choose,
          ...(r.value !== undefined ? { value: r.value } : {}),
        }));
        const result = await this.opts.rebase(who, resolutions);
        if (result.status === "rebased") this.setCurrent(result.branch);
        return { type: "branch_rebase_result", requestId, ...result, branch: await this.withParent(result.branch) };
      }
      case "branch_merge_into":
        return this.mergeInto(msg, who);
      case "version_list":
        return { type: "versions", requestId, head: await this.opts.history.headRevision(), versions: await registry.versions(this.opts.modelId) };
      case "version_save": {
        if (!who.canWrite) throw new BranchRefusal("You can view this model but not save versions. Ask a project admin for model editing access.");
        const head = await this.opts.history.headRevision();
        const revision = msg.revision ?? head;
        if (revision > head) throw new BranchRefusal(`Version ${revision} is newer than this model (it is at version ${head}).`);
        return { type: "version_saved", requestId, version: await registry.saveVersion({ modelId: this.opts.modelId, revision, name: msg.name, savedBy: who.actorId }) };
      }
      case "version_delete": {
        if (!who.canWrite) throw new BranchRefusal("You can view this model but not delete versions. Ask a project admin for model editing access.");
        await registry.deleteVersion(this.opts.modelId, msg.versionId);
        return { type: "version_deleted", requestId, versionId: msg.versionId };
      }
      case "state_at": {
        let history = this.opts.history;
        if (msg.model === "main") {
          history = this.branch ? this.mainHistory() : this.opts.history;
        } else if (msg.model && typeof msg.model === "object") {
          history = (await this.branchHistoryOf(msg.model.branchId, who)).history;
        } else {
          history = this.opts.history;
        }
        // Only a read of this copy can show the caller's own edit that is still being saved; Main and other copies keep their own.
        const visible = stateAtReadsThisCopy(msg.model, this.branch) ? visibleRevision : undefined;
        let at = msg.revision;
        if (at === "head") {
          const head = await history.headRevision();
          at = visible?.(head) ?? head;
        }
        if (visible && visible(at) < at) throw new BranchRefusal(HISTORY_EDIT_PENDING);
        return { type: "state_at_result", requestId, revision: at, elements: await history.elementsAt(at, msg.ids) };
      }
      case "branch_base": {
        const base = await this.branchBase(msg.ids);
        if (!base) throw new BranchRefusal(DISCARD_ON_MAIN);
        return { type: "branch_base_result", requestId, base };
      }
      case "undo_history":
        return answerUndoHistory(requestId, msg.revision, this.opts.history, this.branch, visibleRevision, msg.recent === true);
      case "changed_between": {
        // Symmetric branch/model endpoint comparison (supports `Main <-> Branch`, `Branch A <-> Branch B`, or `revA <-> revB`).
        if (typeof msg.to === "object" && msg.to !== null) {
          type Hist = typeof this.opts.history;
          const resolveEndpoint = async (
            ep: number | "head" | { readonly model: "main"; readonly revision: number | "head" } | { readonly branchId: string; readonly revision: number | "head" },
          ): Promise<{ readonly kind: "main"; readonly history: Hist; readonly rev: number } | { readonly kind: "branch"; readonly branch: BranchRef; readonly history: Hist; readonly rev: number }> => {
            if (typeof ep === "number" || ep === "head") {
              const rev = ep === "head" ? await this.opts.history.headRevision() : ep;
              return this.branch
                ? { kind: "branch", branch: this.branch, history: this.opts.history, rev }
                : { kind: "main", history: this.opts.history, rev };
            }
            if ("model" in ep) {
              const main = this.branch ? this.mainHistory() : this.opts.history;
              const rev = ep.revision === "head" ? await main.headRevision() : ep.revision;
              return { kind: "main", history: main, rev };
            }
            const b = await this.branchHistoryOf(ep.branchId, who);
            const rev = ep.revision === "head" ? await b.history.headRevision() : ep.revision;
            return { kind: "branch", branch: b.branch, history: b.history, rev };
          };

          const left = await resolveEndpoint(msg.from);
          const right = await resolveEndpoint(msg.to);
          const ids = new Set<string>();
          if (left.kind === "main" && right.kind === "main") {
            const lo = Math.min(left.rev, right.rev);
            const hi = Math.max(left.rev, right.rev);
            for (const id of await idsChangedBetween(left.history, lo, hi)) ids.add(id);
          } else if (left.kind === "main" && right.kind === "branch") {
            for (const id of await idsChangedMainVsBranch(right.branch, right.history, left.history, left.rev)) ids.add(id);
          } else if (left.kind === "branch" && right.kind === "main") {
            for (const id of await idsChangedMainVsBranch(left.branch, left.history, right.history, right.rev)) ids.add(id);
          } else if (left.kind === "branch" && right.kind === "branch") {
            if (left.branch.branchId === right.branch.branchId) {
              const lo = Math.min(left.rev, right.rev);
              const hi = Math.max(left.rev, right.rev);
              for (const id of await idsChangedBetween(left.history, lo, hi)) ids.add(id);
            } else {
              const main = this.branch ? this.mainHistory() : this.opts.history;
              const mainHead = await main.headRevision();
              for (const id of await idsChangedBetween(left.history, left.branch.baseRevision, left.rev)) ids.add(id);
              for (const id of await idsChangedBetween(right.history, right.branch.baseRevision, right.rev)) ids.add(id);
              if (left.branch.baseRevision !== right.branch.baseRevision) {
                const minBase = Math.min(left.branch.baseRevision, right.branch.baseRevision);
                const maxBase = Math.min(mainHead, Math.max(left.branch.baseRevision, right.branch.baseRevision));
                for (const id of await idsChangedBetween(main, minBase, maxBase)) ids.add(id);
              }
            }
          }
          return { type: "changed_between_result", requestId, ids: [...ids].sort(), truncated: false };
        }

        const to = msg.to === "head" ? await this.opts.history.headRevision() : msg.to;
        if (typeof msg.from === "number") return { type: "changed_between_result", requestId, ids: await idsChangedBetween(this.opts.history, msg.from, to), truncated: false };
        if ("branchId" in msg.from) {
          const other = await this.branchHistoryOf(msg.from.branchId, who);
          const otherRev = msg.from.revision === "head" ? await other.history.headRevision() : msg.from.revision;
          const ids = new Set<string>();
          if (!this.branch) {
            for (const id of await idsChangedMainVsBranch(other.branch, other.history, this.opts.history, to)) ids.add(id);
          } else if (other.branch.branchId === this.branch.branchId) {
            for (const id of await idsChangedBetween(this.opts.history, otherRev, to)) ids.add(id);
          } else {
            const main = this.mainHistory();
            const mainHead = await main.headRevision();
            const minBase = Math.min(this.branch.baseRevision, other.branch.baseRevision);
            for (const id of await idsChangedBetween(this.opts.history, this.branch.baseRevision, to)) ids.add(id);
            for (const id of await idsChangedBetween(other.history, other.branch.baseRevision, otherRev)) ids.add(id);
            if (this.branch.baseRevision !== other.branch.baseRevision) {
              const maxBase = Math.min(mainHead, Math.max(this.branch.baseRevision, other.branch.baseRevision));
              for (const id of await idsChangedBetween(main, minBase, maxBase)) ids.add(id);
            }
          }
          return { type: "changed_between_result", requestId, ids: [...ids].sort(), truncated: false };
        }
        const branch = this.branch;
        if (!branch) throw new BranchRefusal(NOT_ON_A_BRANCH);
        const main = this.mainHistory();
        const mainRevision = msg.from.revision === "head" ? await main.headRevision() : msg.from.revision;
        const ids = await idsChangedMainVsBranch(branch, this.opts.history, main, mainRevision);
        return { type: "changed_between_result", requestId, ids, truncated: false };
      }
      case "history_log": {
        const limit = Math.min(200, Math.max(1, msg.limit ?? 60));
        const includeBranches = msg.includeBranches ?? true;
        const main = this.branch ? this.mainHistory() : this.opts.history;
        const mainHead = await main.headRevision();
        // Cursors are exclusive revisions. New edits cannot shift the page boundary.
        const lanes = msg.lanes && new Map(msg.lanes.map(lane => [lane.branchId, lane.before]));
        const mainTo = Math.max(0, Math.min(mainHead, (msg.mainBefore ?? mainHead + 1) - 1));
        const mainFrom = Math.max(0, mainTo - limit);
        const rawMain = mainTo > mainFrom ? await main.changesBetween(mainFrom, mainTo) : [];
        let hasOlder = mainFrom > 0 && rawMain.length === limit;
        // The requested lanes are a filter, never a grant. Resolve visibility
        // once for both history lanes and the source fields on landing rows.
        const permitted = who.lineage && isLineageStore(registry)
          ? await this.readableBranches(registry, who.lineage, lanes !== undefined && this.servesMergeInto())
          : undefined;
        const sources = permitted && new Set(permitted.map(b => b.branchId));
        const mainCommits = rawMain.slice(-limit).map((cs) => summarizeChangeset(cs, HISTORY_MAIN_LINEAGE_ID, sources));
        const branchCommits: Record<string, readonly HistoryCommitSummary[]> = {};
        if (includeBranches) {
          const readBranchOwn = async (branch: BranchRef, history: HistoryReader): Promise<readonly HistoryCommitSummary[]> => {
            const head = await history.headRevision();
            const to = Math.min(head, (lanes?.get(branch.branchId) ?? head + 1) - 1);
            if (to <= branch.baseRevision) return [];
            const from = Math.max(branch.baseRevision, to - limit);
            const rawB = await history.changesBetween(from, to);
            if (from > branch.baseRevision && rawB.length === limit) hasOlder = true;
            return rawB
              .filter((cs) => Number(cs.revision) > branch.baseRevision)
              .slice(-limit)
              .map((cs) => summarizeChangeset(cs, branch.branchId, sources));
          };
          if (this.opts.historyOfBranch) {
            const visible = permitted ?? await registry.list(this.baseModelId);
            for (const b of visible) {
              if (lanes && !lanes.has(b.branchId)) continue;
              try {
                if (this.branch && b.branchId === this.branch.branchId) {
                  branchCommits[b.branchId] = await readBranchOwn(b, this.opts.history);
                } else {
                  const opened = await this.branchHistoryOf(b.branchId, who);
                  branchCommits[b.branchId] = await readBranchOwn(b, opened.history);
                }
              } catch {
                branchCommits[b.branchId] = [];
              }
            }
          } else if (this.branch && (!lanes || lanes.has(this.branch.branchId))) {
            try {
              branchCommits[this.branch.branchId] = await readBranchOwn(this.branch, this.opts.history);
            } catch {
              branchCommits[this.branch.branchId] = [];
            }
          }
        }
        return { type: "history_log_result", requestId, mainHead, mainCommits, branchCommits, hasOlder };
      }
      case "coverage_check": {
        const head = this.opts.head;
        if (!head) throw new CoverageRefusal(COVERAGE_WORDS.unavailable);
        return answerCoverage(msg, { history: this.opts.history, main: this.opts.main ?? null, branch: this.branch, head });
      }
    }
  }

  /** Each branch with the branch it was forked from (#1339); a branch forked from Main (or on a registry without copy rows) has none. */
  private async withParents(refs: readonly BranchRef[]): Promise<BranchRef[]> {
    const registry = this.opts.registry;
    if (!isLineageStore(registry) || refs.length === 0) return [...refs];
    const rows = await registry.rows(this.baseModelId);
    const byId = new Map(rows.map((r) => [r.lineage.id, r.lineage] as const));
    return refs.map((ref) => {
      const parentId = byId.get(ref.branchId)?.parent?.lineageId;
      const parent = parentId ? byId.get(parentId) : undefined;
      if (!parent || parent.parent === null) {
        if (ref.parentBranchId === undefined) return ref;
        const { parentBranchId: _drop, ...rest } = ref;
        return rest;
      }
      return { ...ref, parentBranchId: parent.id };
    });
  }

  /** A directly shared child can be editable without reading the copy a rebase would bring in. */
  private async requireRebaseAccess(branch: BranchRef, principal: PrincipalLineage | undefined, mainOnly: boolean): Promise<void> {
    const registry = this.opts.registry;
    if (!isLineageStore(registry)) {
      if (mainOnly && branch.parentBranchId !== undefined) throw new BranchRefusal(REBASE_ONTO_MAIN_NESTED);
      return;
    }
    const rows = await registry.rows(this.baseModelId);
    const byId = new Map(rows.map(row => [row.lineage.id, row]));
    const links = lineageChain(id => byId.get(id)?.lineage, branch.branchId);
    const rights = principal?.rightsOf(links.map(({ lineage }) => byId.get(lineage.id)!));
    if (rights && !rightsOn(rights, branch.branchId).has("edit")) throw new BranchRefusal(LINEAGE_RIGHTS_WORDS.noEdit);
    const merged = new Set<string>();
    if (this.opts.rebaseReparents) {
      for (const { lineage } of links.slice(1)) {
        if (lineage.parent === null || (await registry.get(lineageModelId(this.baseModelId, lineage)))?.state !== "merged") break;
        merged.add(lineage.id);
      }
    }
    const target = mergeTarget(links, lineage => merged.has(lineage.id));
    if (!target || (rights && !rightsOn(rights, target.lineage.id).has("read"))) throw new BranchRefusal(LINEAGE_RIGHTS_WORDS.noRead);
    if (mainOnly && target.lineage.parent !== null) throw new BranchRefusal(REBASE_ONTO_MAIN_NESTED);
  }

  private async withParent(ref: BranchRef): Promise<BranchRef> {
    return (await this.withParents([ref]))[0] ?? ref;
  }

  /**
   * A fork from a named line (#1339): `from` a branch id, or "main". Null when `from` names this session's own
   * line (the round 8b/11 path: a branch session copies itself, a Main session starts a branch from Main).
   */
  private async namedFork(from: string | undefined, who: BranchCaller): Promise<{ readonly branch: BranchRef | null; readonly history: HistoryReader } | null> {
    if (from === undefined) return null;
    if (from.toLowerCase() === "main") {
      if (!this.branch) return null;
      if ((await this.withParent(this.branch)).parentBranchId !== undefined || !this.opts.main) throw new BranchRefusal(FORK_MAIN_FROM_BRANCH);
      return { branch: null, history: this.opts.main };
    }
    if (this.branch && from === this.branch.branchId) return null;
    if (!this.servesMergeInto()) throw new BranchRefusal(MERGE_INTO_UNAVAILABLE);
    const opened = await this.branchHistoryOf(from, who);
    if (!branchAcceptsEdits(opened.branch.state)) throw new BranchRefusal(`Branch "${opened.branch.name}" is ${opened.branch.state}, so a new branch can't start from it. Pick an open branch.`);
    return opened;
  }

  /** #1339: merge one branch into another; never into Main. A preview saves nothing; an apply lands one revision on the target. */
  private async mergeInto(msg: Extract<BranchClientMessage, { type: "branch_merge_into" }>, who: BranchCaller): Promise<BranchServerMessage> {
    const { requestId } = msg;
    const registry = this.opts.registry;
    const host = this.opts.mergeInto;
    if (msg.target.toLowerCase() === "main") throw new BranchRefusal(MERGE_INTO_MAIN_REFUSED);
    if (msg.source.toLowerCase() === "main") throw new BranchRefusal(MERGE_FROM_MAIN);
    if (!host || !isLineageStore(registry)) throw new BranchRefusal(MERGE_INTO_UNAVAILABLE);
    if (msg.source === msg.target) throw new BranchRefusal(MERGE_INTO_SAME);
    const rows = await registry.rows(this.baseModelId);
    const targetRow = rows.find((r) => r.lineage.id === msg.target);
    const sourceRow = rows.find((r) => r.lineage.id === msg.source);
    if (!targetRow || !sourceRow) throw new BranchRefusal(NO_SUCH_COPY);
    // The model's first line is Main, whatever its id: only the reviewed merge changes it.
    if (targetRow.lineage.parent === null) throw new BranchRefusal(MERGE_INTO_MAIN_REFUSED);
    if (sourceRow.lineage.parent === null) throw new BranchRefusal(MERGE_FROM_MAIN);
    const [sourceRef, targetRef] = await Promise.all([registry.get(lineageModelId(this.baseModelId, sourceRow.lineage)), registry.get(lineageModelId(this.baseModelId, targetRow.lineage))]);
    if (!sourceRef || !targetRef) throw new BranchRefusal(NO_SUCH_COPY);
    const [source, target] = await this.withParents([sourceRef, targetRef]);
    if (!source || !target) throw new BranchRefusal(NO_SUCH_COPY);
    if (!branchAcceptsEdits(target.state)) throw new BranchRefusal(`Branch "${target.name}" is ${target.state}, so nothing can be merged into it. Pick an open branch.`);
    if (!branchAcceptsEdits(source.state)) throw new BranchRefusal(`Branch "${source.name}" is ${source.state}; only an open branch's work can be merged.`);
    // Check every write before either side changes. Carrying work needs read on the source; closing it needs the same edit right as branch_close.
    if (who.lineage) {
      this.requireEditOn(rows, who.lineage, target.branchId);
      if (msg.closeSource) this.requireEditOn(rows, who.lineage, source.branchId);
      await this.branchHistoryOf(source.branchId, who);
    } else if (!who.canWrite) {
      throw new BranchRefusal(BRANCH_EDIT_REQUIRED);
    }
    const ancestor = commonAncestor(lineageLookup(rows.map((r) => r.lineage)), source.branchId, target.branchId);
    const resolutions: readonly MergeResolution[] | undefined = msg.resolutions?.map((r) => ({
      elementId: asElementId(r.elementId),
      ...(r.field !== undefined ? { field: r.field } : {}),
      choose: r.choose,
      ...(r.value !== undefined ? { value: r.value } : {}),
    }));
    const [sourceLine, targetLine] = await Promise.all([host.line(source.branchId), host.line(target.branchId)]);
    const computed = await computeBranchMergeInto({ source, target, ancestorRevision: ancestor.revision, sourceLine, targetLine, ...(resolutions && resolutions.length > 0 ? { resolutions } : {}) });
    const { plan } = computed;
    const where = `"${source.name}" into "${target.name}"`;
    const counts = `${plan.creates.length} new, ${plan.edits.length} changed, ${plan.deletes.length} removed`;
    const answer = {
      type: "branch_merge_into_result" as const,
      requestId,
      source,
      target,
      base: { kind: computed.base.kind, revision: computed.base.sourceRevision },
      sourceHead: computed.sourceHead,
      targetHead: computed.targetHead,
      creates: plan.creates,
      edits: plan.edits,
      deletes: plan.deletes,
      autoMergedIds: plan.autoMergedIds,
      conflicts: plan.conflicts,
      ...(plan.resolutions.length > 0 ? { resolutions: plan.resolutions } : {}),
    };
    // What the supplied resolutions did: applied, not applied, or naming nothing in this merge.
    const resolved = plan.resolutions.length > 0 ? ` ${mergeResolutionWords(plan.resolutions)}` : "";
    if (plan.conflicts.length > 0) {
      return { ...answer, status: "conflict", message: `Merging ${where} has ${plan.conflicts.length} conflict${plan.conflicts.length === 1 ? "" : "s"}. Nothing was changed. ${mergeIntoConflictWords(plan.conflicts, target.name, source.name)}${resolved}` };
    }
    if (!mergeIntoPlanHasWrites(plan)) {
      const why = plan.resolutions.some((r) => r.outcome === "applied")
        ? "The selected resolutions leave no changes to merge."
        : `"${target.name}" already has everything from "${source.name}". Nothing to merge.`;
      return { ...answer, status: "up_to_date", message: why + resolved };
    }
    if (msg.preview) {
      return { ...answer, status: "preview", message: `Merge ${where} would land one revision on "${target.name}": ${counts}.${msg.closeSource ? ` This would also close "${source.name}" and keep its history.` : ""} Nothing is saved until a person approves it.${resolved}` };
    }
    if (msg.expect && (msg.expect.sourceHead !== computed.sourceHead || msg.expect.targetHead !== computed.targetHead)) throw new BranchRefusal(MERGE_INTO_STALE);
    const actor = { id: who.actorId, name: who.actorId, kind: who.actorId.startsWith("agent:") ? ("agent" as const) : ("human" as const) };
    const label = `Merge "${source.name}" into "${target.name}"${msg.summary ? `: ${msg.summary}` : ""}`.slice(0, 160);
    const landed = await host.land({ target, source, actor, plan, sourceRevision: computed.sourceHead, targetHead: computed.targetHead, label });
    if (!landed.ok) throw new BranchRefusal(landed.message);
    let sourceClosed = false;
    let sourceAfter = source;
    if (msg.closeSource) {
      sourceAfter = await this.withParent(await registry.close(source.modelId, who.actorId));
      this.setCurrent(sourceAfter);
      sourceClosed = true;
    }
    return {
      ...answer,
      source: sourceAfter,
      status: "merged",
      revision: landed.revision,
      ...(sourceClosed ? { sourceClosed } : {}),
      message: `Merged ${where} as Rev ${landed.revision} (${counts}).${sourceClosed ? ` "${source.name}" is closed; its history is kept.` : ""}${resolved}`,
    };
  }

  /** Only parent-aware branch lists and explicitly requested history lanes include nested forks. */
  private async readableBranches(store: LineageStore, lineage: PrincipalLineage, includeNested = false): Promise<BranchRef[]> {
    const rows = await store.rows(this.baseModelId);
    const byId = new Map(rows.map((r) => [r.lineage.id, r]));
    const lookup = lineageLookup(rows.map((r) => r.lineage));
    const out: { ref: BranchRef; at: string }[] = [];
    for (const row of rows) {
      const parent = row.lineage.parent ? byId.get(row.lineage.parent.lineageId) : undefined;
      const ref = lineageAsBranchRef(this.baseModelId, row.lineage, parent?.lineage);
      // Only parent-aware peers can safely display a stored fork of a fork.
      if (!ref && !(includeNested && parent?.lineage.parent)) continue;
      const chain = lineageChain(lookup, row.lineage.id).flatMap((l) => byId.get(l.lineage.id) ?? []);
      const rights = lineage.rightsOf(chain);
      if (!rightsOn(rights, row.lineage.id).has("read")) continue;
      // A direct grant on a child does not by itself disclose its parent.
      if (!ref && chain.some(({ lineage: ancestor }) => !rightsOn(rights, ancestor.id).has("read"))) continue;
      const branch = await this.opts.registry.get(lineageModelId(this.baseModelId, row.lineage)) ?? ref;
      if (branch) out.push({ ref: branch, at: row.lineage.createdAt });
    }
    return out.sort((a, b) => b.at.localeCompare(a.at)).map((o) => o.ref);
  }

  private requireEditOn(rows: readonly LineageRow[], lineage: PrincipalLineage, lineageId: string): void {
    const byId = new Map(rows.map((r) => [r.lineage.id, r]));
    if (!byId.has(lineageId)) throw new BranchRefusal(NO_SUCH_COPY);
    const chain: LineageRow[] = lineageChain(lineageLookup(rows.map((r) => r.lineage)), lineageId).flatMap((l) => byId.get(l.lineage.id) ?? []);
    if (!rightsOn(lineage.rightsOf(chain), lineageId).has("edit")) throw new BranchRefusal(LINEAGE_RIGHTS_WORDS.noEdit);
  }

  private async branchHistoryOf(branchId: string, who: BranchCaller): Promise<{ readonly history: HistoryReader; readonly branch: BranchRef }> {
    if (!this.opts.historyOfBranch) throw new BranchRefusal("This model server can compare with Main only.");
    if (who.lineage && isLineageStore(this.opts.registry)) {
      const rows = await this.opts.registry.rows(this.baseModelId);
      const byId = new Map(rows.map((r) => [r.lineage.id, r]));
      if (!byId.has(branchId)) throw new BranchRefusal(NO_SUCH_COPY);
      const chain: LineageRow[] = lineageChain(lineageLookup(rows.map((r) => r.lineage)), branchId).flatMap((l) => byId.get(l.lineage.id) ?? []);
      if (!rightsOn(who.lineage.rightsOf(chain), branchId).has("read")) throw new BranchRefusal(LINEAGE_RIGHTS_WORDS.noRead);
    }
    const found = await this.opts.historyOfBranch(branchId);
    if (!found) throw new BranchRefusal(NO_SUCH_COPY);
    return found;
  }

  private mainHistory(): HistoryReader {
    if (!this.branch || !this.opts.main) throw new BranchRefusal(NOT_ON_A_BRANCH);
    return this.opts.main;
  }
}
