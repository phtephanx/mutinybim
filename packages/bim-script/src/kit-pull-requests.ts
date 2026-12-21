// SPDX-License-Identifier: Apache-2.0
import type { ScriptContext } from "./context";
import type { ScriptPullAnchor, ScriptPullComment, ScriptPullConflict, ScriptPullRequest } from "./pull-requests";
import { ScriptBuildError, recordBranchAction, workingSlice } from "./working";

function discussion(ctx: ScriptContext): ScriptPullRequest | null {
  const slice = workingSlice(ctx, "pullRequests.get");
  const id = slice?.reads.pullRequests;
  if (typeof id !== "string") throw new ScriptBuildError("Set reads.pullRequests to the pull request id returned by pullRequests.list.");
  return slice?.pullRequests?.find((p) => p.id === id) ?? null;
}

function postComment(ctx: ScriptContext, body: string, options: Pick<ScriptPullComment, "anchor" | "threadId" | "purpose"> = {}) {
  const pull = discussion(ctx);
  if (!pull?.canComment) throw new ScriptBuildError("This pull request is unavailable or read-only.");
  const { anchor, threadId, purpose } = options;
  if (purpose === "request_review" && pull.status !== "open") throw new ScriptBuildError("Choose a pull request ready for review.");
  if (typeof body !== "string" || !body.trim() || body.trim().length > 4000) throw new ScriptBuildError("Give a comment of 1 to 4000 characters.");
  recordBranchAction(ctx, "pullRequests.comment", {
    action: "pull_comment", id: pull.id, version: pull.version, body: body.trim(),
    ...(purpose ? { purpose } : {}),
    // Match the hosted discussion's revision ID before preview, hashing and approval.
    ...(anchor ? { anchor: { kind: anchor.kind, id: anchor.kind === "revision" ? String(anchor.revision) : anchor.id, revision: anchor.revision } } : {}),
    ...(threadId !== undefined ? { threadId } : {}),
  });
}

export const pullRequests = {
  /** Visible summaries, or null when this host has no model pull request service. */
  list(ctx: ScriptContext): readonly ScriptPullRequest[] | null {
    const slice = workingSlice(ctx, "pullRequests.list");
    if (slice?.reads.pullRequests !== true) throw new ScriptBuildError("Declare reads: { pullRequests: true } to list model pull requests.");
    return slice.pullRequests ?? null;
  },
  /** Live review including recent branch commits. When submitted is present,
   * approvals still belong to that earlier pair of revisions. */
  get(ctx: ScriptContext): ScriptPullRequest | null {
    return discussion(ctx);
  },
  /**
   * What stops the request merging cleanly: each element that conflicts with
   * the target at the revisions `get` reports (`branchHead`, `mainHead`), with
   * its record kind and name, the kind of conflict and the conflicting field
   * paths. A short value is given whole; a long list, map or text is given as
   * counts and a few added, removed or changed ids (`compact`). Empty: no
   * conflicts. `get(ctx).conflictsCount` is the total when the host cut the
   * list. Null when this host has no model pull request service.
   */
  conflicts(ctx: ScriptContext): readonly ScriptPullConflict[] | null {
    const pull = discussion(ctx);
    return pull ? pull.conflicts ?? [] : null;
  },
  comment(ctx: ScriptContext, spec: { body: string; anchor?: ScriptPullAnchor }): void {
    postComment(ctx, spec.body, { anchor: spec.anchor });
  },
  reply(ctx: ScriptContext, spec: { threadId: string; body: string }): void {
    if (!spec.threadId) throw new ScriptBuildError("Choose a discussion thread to reply to.");
    postComment(ctx, spec.body, { threadId: spec.threadId });
  },
  finding(ctx: ScriptContext, spec: { anchor: ScriptPullAnchor; body: string }): void {
    if (!spec.anchor || !spec.body?.trim()) throw new ScriptBuildError("A finding needs an anchor and an explanation.");
    postComment(ctx, spec.body, { purpose: "finding", anchor: spec.anchor });
  },
  requestReview(ctx: ScriptContext, spec: { body: string }): void {
    if (!spec.body?.trim()) throw new ScriptBuildError("Explain what the reviewers should check.");
    postComment(ctx, spec.body, { purpose: "request_review" });
  },
};
