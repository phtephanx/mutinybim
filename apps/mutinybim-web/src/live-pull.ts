// SPDX-License-Identifier: Apache-2.0
import { branchModelId, forkState, ForkHistoryError, modelChange, projectModelForAudience, summarizeChangeset } from "@permitzip/bim-kernel";
import type { InMemoryBranchHost, PullCommit, PullRequestAction, PullRequestView } from "@permitzip/bim-sync";
import { MergeRefusal, stale, unavailable } from "./hosted-pull-access";

type Comparison = Extract<PullRequestAction, { action: "pullGet" }>["compare"];

// A saved revision is immutable. Reuse only summaries, never snapshots or permissions.
const recentHistory = new WeakMap<object, { from: number; head: number; commits: PullCommit[] }>();

/** Called only after checking membership and visibility of both sides. Never
 * take a model ID or a historical revision from the caller. */
export async function readReview(host: InMemoryBranchHost, modelId: string, pull: PullRequestView, compare: Comparison) {
  if (compare) {
    if (compare.branchHead !== pull.branchHead || compare.mainHead !== pull.mainHead) throw stale();
    const snapshot = async (id: string, revision: number) => {
      const served = await host.open(id);
      if (!served) throw unavailable();
      const head = await served.sequencer.head();
      try {
        const changes = head.revision === revision ? [] : await served.store.changesSince(revision);
        return projectModelForAudience(forkState(head, revision, changes));
      } catch (error) {
        if (error instanceof ForkHistoryError) throw new MergeRefusal(409, "This saved revision is no longer available.");
        throw error;
      }
    };
    const before = await snapshot(pull.targetId ? branchModelId(modelId, pull.targetId) : modelId, pull.mainHead);
    const after = await snapshot(branchModelId(modelId, pull.branchId), pull.branchHead);
    // Nearly all of both is the same. An older page, or an element order the page could not give back, gets both whole.
    const change = compare.changesOnly ? modelChange(before, after) : null;
    return { comparison: change ? { before, change } : { before, after }, pull };
  }

  // Read only this copy's own log. A fork must never present inherited Main
  // revisions as edits on this branch, even after a restart.
  const source = await host.open(branchModelId(modelId, pull.branchId));
  if (!source) throw unavailable();
  const from = Math.max(pull.baseRevision, pull.branchHead - 200);
  const earlierCommits = from > pull.baseRevision;
  const cached = recentHistory.get(source.store);
  if (cached?.from === from && cached.head === pull.branchHead) {
    return { pull: { ...pull, commits: cached.commits, earlierCommits } };
  }
  const changes = await source.store.changesSince(from);
  const commits = changes.filter(c => c.revision <= pull.branchHead).map(change => {
    const { revision, committedAt, actorKind, actorName, summary, elementCount } = summarizeChangeset(change, pull.branchId);
    const first = change.elements[0];
    const label = first?.kind === "sheet" ? [first.number, first.title].join(" ") :
      first?.kind === "view" || first?.kind === "level" ? first.name : undefined;
    const text = label ? [summary, label].join(" · ") : summary;
    return { revision, committedAt, actorKind, actorName, summary: text.slice(0, 280), elementCount };
  });
  recentHistory.set(source.store, { head: pull.branchHead, from, commits });
  return { pull: { ...pull, commits, earlierCommits } };
}
