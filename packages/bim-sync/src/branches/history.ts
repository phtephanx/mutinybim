import {
  asElementId,
  changedBetween,
  changedMainVsBranch,
  connectionsAt,
  ForkHistoryError,
  settingsAt,
  stateAt,
  type BimElement,
  type BranchRef,
  type Changeset,
  type Connection,
  type ConnectionChanges,
  type ElementId,
  type ModelSettings,
  type ModelState,
} from "@permitzip/bim-kernel";
import { connectionChangesSinceFork, netConnectionChanges } from "@permitzip/bim-kernel/lineages";
import { lineageHistory } from "../lineages/history";

/**
 * History reads one model's session answers (`state_at`, `changed_between`).
 * On a branch, revisions at or below its base are Main's, so they are read
 * from Main's history; the branch's own changesets start after its base.
 */
export interface HistoryReader {
  headRevision(): Promise<number>;
  /** The given elements at `revision` (null: not present then). */
  elementsAt(revision: number, ids: readonly string[]): Promise<Record<string, BimElement | null>>;
  /** Changesets with revision in (from, to]. */
  changesBetween(from: number, to: number): Promise<readonly Changeset[]>;
  /** Optional historical model settings reader at `revision`. */
  settingsAt?(revision: number): Promise<ModelSettings>;
  /** Optional: the connections touching any of `ids` at `revision` (a branch's discard reads Main's at its base). */
  connectionsAt?(revision: number, ids: readonly string[]): Promise<readonly Connection[]>;
}

/** What a history reader needs from a commit store (InMemoryCommitStore, PostgresCommitStore). */
export interface HistorySource {
  head(): Promise<ModelState>;
  changesSince(revision: number): Promise<readonly Changeset[]>;
}

export function storeHistory(store: HistorySource): HistoryReader {
  return {
    async headRevision() {
      return (await store.head()).revision;
    },
    async elementsAt(revision, ids) {
      const head = await store.head();
      const after = revision < head.revision ? await store.changesSince(revision) : [];
      return stateAt(head, revision, after, ids.map(asElementId));
    },
    async changesBetween(from, to) {
      if (to <= from) return [];
      return (await store.changesSince(from)).filter((cs) => cs.revision <= to);
    },
    async settingsAt(revision) {
      const head = await store.head();
      const after = revision < head.revision ? await store.changesSince(revision) : [];
      return settingsAt(head, revision, after);
    },
    async connectionsAt(revision, ids) {
      const head = await store.head();
      const after = revision < head.revision ? await store.changesSince(revision) : [];
      return connectionsAt(head, revision, after, ids.map(asElementId));
    },
  };
}

/**
 * A branch's history: its own changesets after its base, its base's at and
 * below it. A two-link lineage chain (round 11): the same code reads a copy
 * of a copy at any depth (`lineageHistory`).
 */
export function branchHistory(branch: Pick<BranchRef, "baseRevision"> | (() => number), own: HistorySource, main: HistoryReader): HistoryReader {
  const ownReader = storeHistory(own);
  const baseOf = typeof branch === "function" ? branch : () => branch.baseRevision;
  const delegate = (): HistoryReader =>
    lineageHistory(
      [
        { lineage: { id: "own", parent: { lineageId: "base", revision: baseOf() } } },
        { lineage: { id: "base", parent: null } },
      ],
      (id) => (id === "own" ? ownReader : main),
    );
  return {
    headRevision: () => delegate().headRevision(),
    elementsAt: (revision, ids) => delegate().elementsAt(revision, ids),
    changesBetween: (from, to) => delegate().changesBetween(from, to),
    settingsAt: async (revision) => {
      const fn = delegate().settingsAt;
      if (fn) return fn(revision);
      return (await own.head()).settings;
    },
    connectionsAt: (revision, ids) => {
      const fn = delegate().connectionsAt;
      if (!fn) throw new ForkHistoryError("This model server can't read connections at a past revision yet.");
      return fn(revision, ids);
    },
  };
}

/**
 * A history read through `get` on every call: a copy whose parent line can
 * change while it is served (a rebase across a merged parent moves it under
 * the line its parent merged into) reads the line it has now.
 */
export function lazyHistory(get: () => Promise<HistoryReader>): HistoryReader {
  return {
    headRevision: async () => (await get()).headRevision(),
    elementsAt: async (revision, ids) => (await get()).elementsAt(revision, ids),
    changesBetween: async (from, to) => (await get()).changesBetween(from, to),
    settingsAt: async (revision) => {
      const reader = await get();
      if (!reader.settingsAt) throw new ForkHistoryError("This model server can't read model settings at a past revision yet.");
      return reader.settingsAt(revision);
    },
    connectionsAt: async (revision, ids) => {
      const reader = await get();
      if (!reader.connectionsAt) throw new ForkHistoryError("This model server can't read connections at a past revision yet.");
      return reader.connectionsAt(revision, ids);
    },
  };
}

/** Ids touched in (from, to] on this history. */
export async function idsChangedBetween(history: HistoryReader, from: number, to: number): Promise<ElementId[]> {
  return changedBetween(await history.changesBetween(from, to), from, to);
}

/** Ids that may differ between Main at `mainRevision` and this branch's head. */
export async function idsChangedMainVsBranch(branch: Pick<BranchRef, "baseRevision">, own: HistoryReader, main: HistoryReader, mainRevision: number): Promise<ElementId[]> {
  const lo = Math.min(branch.baseRevision, mainRevision);
  const hi = Math.max(branch.baseRevision, mainRevision);
  const branchHead = await own.headRevision();
  const [mainChangesets, branchChangesets] = await Promise.all([main.changesBetween(lo, hi), own.changesBetween(branch.baseRevision, branchHead)]);
  return changedMainVsBranch({ baseRevision: branch.baseRevision, mainRevision, mainChangesets, branchHead, branchChangesets });
}

/**
 * A branch compared with a target its own line doesn't reach directly: its
 * parent (and maybe the parent's parent) already merged into the target
 * (`mergeTarget` in the kernel, "re-parent on merge"). The three-way base is
 * the branch's own line at its base revision; the target pinned that line at
 * `targetPin` (the revision the merged copies forked from).
 */
export interface MergeFork {
  readonly targetPin: number;
}

/** What may differ between a branch's start and the target's head when the branch's parent merged into the target first. */
export interface TargetSinceFork {
  /** The target's changesets in (targetPin, targetHead]. */
  readonly targetChanges: readonly Changeset[];
  /** The merged copies' changesets in (targetPin, base], read on the branch's line. */
  readonly forkChanges: readonly Changeset[];
  /** Ids the target may hold differently from the base: touched on either. A record that is the same on both is no change. */
  readonly touched: ReadonlySet<ElementId>;
  /** What the target made and cut relative to the base. */
  readonly connections: ConnectionChanges;
}

/**
 * The target side of a three-way compare across a merged parent. Everything
 * the merged copies did up to the branch's base is on the target already (it
 * landed there), so the target's changes since the pin and theirs up to the
 * base cover every record that may differ; the base values come from the
 * branch's line (`line.elementsAt(base, …)`).
 */
export async function targetSinceFork(input: { readonly fork: MergeFork; readonly base: number; readonly line: HistoryReader; readonly target: HistoryReader; readonly targetHead: number }): Promise<TargetSinceFork> {
  const { fork, base, line, target, targetHead } = input;
  const [targetChanges, forkChanges] = await Promise.all([target.changesBetween(fork.targetPin, targetHead), line.changesBetween(fork.targetPin, base)]);
  const touched = new Set<ElementId>();
  for (const cs of [...targetChanges, ...forkChanges]) {
    for (const el of cs.elements) touched.add(el.id);
    for (const id of cs.removedIds ?? []) touched.add(id);
  }
  return {
    targetChanges,
    forkChanges,
    touched,
    connections: connectionChangesSinceFork(netConnectionChanges(targetChanges, fork.targetPin, targetHead), netConnectionChanges(forkChanges, fork.targetPin, base)),
  };
}
