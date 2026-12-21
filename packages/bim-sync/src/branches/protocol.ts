import { z } from "zod";
import type { BimElement, BranchBase, BranchRef, Changeset, HistoryCommitSummary, MergeConflict, MergeResolutionOutcome, SavedVersion } from "@permitzip/bim-kernel";
import { coverageCheckSchema, type CoverageResult } from "./coverage";
import { STATE_AT_MAX_IDS, UNDO_HISTORY_MAX_CHANGESETS } from "./limits";

/**
 * Branch and history messages (round 8b). A client sends them only when the
 * server's welcome advertised the feature; every request carries a
 * `requestId` and gets exactly one answer with the same id.
 */

/** The server lists, creates and closes branches and serves `<base>~<branch>` model ids. */
export const BRANCHES_SESSIONS_FEATURE = "branches:sessions";
/** The server answers `state_at` and `changed_between` (elements at a revision; ids changed between two). */
export const HISTORY_REVISION_READS_FEATURE = "history:revision_reads";
/**
 * The server answers `undo_history`: this model's (on a branch, this branch's)
 * committed changesets from a revision onward, so a script host can preview a
 * collaborative undo and an agent's client can predict it (#1335).
 */
export const HISTORY_UNDO_READS_FEATURE = "history:undo_reads";
/**
 * The server answers `branch_base` (Main's records and connections at a
 * branch's start, for given ids) and supplies the same base to
 * `discard_branch_changes`, which it decides (#1335). Served with branches.
 */
export const BRANCHES_DISCARD_CHANGES_FEATURE = "branches:discard_changes";

/**
 * Round 9: the server sends `branch_state` to every connection on a branch
 * whose state changed (closed or merged, here or on another machine). Sent
 * only to a peer that advertises it; an older page learns on its next edit.
 */
export const BRANCHES_STATE_BROADCAST_FEATURE = "branches:state_broadcast";

/**
 * #1339: the server forks a branch from a named branch (`branch_create.from`),
 * merges one branch into another (`branch_merge_into`, never into Main) and
 * rebases onto a chosen line (`branch_rebase.onto`). Served: a hub advertises
 * it only when its host serves branch-to-branch merges; a client sends these
 * fields and messages only then. An older client never sends them, and an
 * older server's branches (no parent) read as children of Main.
 */
export const BRANCHES_MERGE_INTO_FEATURE = "branches:merge_into";

/** The branch this session is on changed state; the page updates in place (no reconnect). */
export interface BranchStateMessage {
  readonly type: "branch_state";
  readonly branch: BranchRef;
}

/** Most ids one `state_at` may ask for (a schedule page, a merge part); defined in `./limits` so a page can read it alone. */
export { STATE_AT_MAX_IDS, UNDO_HISTORY_MAX_CHANGESETS };

const requestId = z.string().min(1).max(100);
const revision = z.number().int().min(0);
/** A revision, or that model's head now (a copy's session learns its parent's head this way). */
const revisionOrHead = z.union([revision, z.literal("head")]);
/** A branch id, or "main". */
const branchRef = z.string().min(1).max(64);

export const branchRebaseResolutionSchema = z
  .object({
    elementId: z.string().min(1).max(200),
    field: z.string().min(1).max(200).optional(),
    choose: z.enum(["ours", "theirs", "custom"]),
    value: z.unknown().optional(),
  })
  .strict();

export type BranchRebaseResolutionWire = z.infer<typeof branchRebaseResolutionSchema>;

export const branchClientMessageSchemas = [
  z.object({ type: z.literal("branch_list"), requestId, includeNested: z.boolean().optional() }),
  /** From the head, or from a saved or issued version. On a copy's session: a copy of that copy. */
  /** `from` (#1339, `branches:merge_into`): the branch to fork, by id, or "main"; absent: this session's copy. */
  z.object({ type: z.literal("branch_create"), requestId, name: z.string().trim().min(1).max(80), fromRevision: revision.optional(), from: branchRef.optional() }),
  z.object({ type: z.literal("branch_close"), requestId, branchId: z.string().min(1).max(64) }),
  /** Pull/rebase the parent's (Main's) latest changes into the current open branch, optionally resolving listed conflicts. */
  z.object({
    type: z.literal("branch_rebase"),
    requestId,
    resolutions: z.array(branchRebaseResolutionSchema).max(500).optional(),
    /** #1339: "parent" (the default) or "main". A branch whose parent is Main rebases onto Main either way. */
    onto: z.enum(["parent", "main"]).optional(),
  }),
  /**
   * #1339: merge branch `source` into branch `target` (ids). Never into Main: Main only changes through the
   * reviewed merge. `preview`: plan only, nothing saved. To apply, send the heads the preview was read at;
   * a moved branch is refused so a person never approves a merge they didn't see.
   */
  z.object({
    type: z.literal("branch_merge_into"),
    requestId,
    source: branchRef,
    target: branchRef,
    preview: z.boolean().optional(),
    summary: z.string().trim().min(1).max(400).optional(),
    resolutions: z.array(branchRebaseResolutionSchema).max(500).optional(),
    closeSource: z.boolean().optional(),
    expect: z.object({ sourceHead: revision, targetHead: revision }).strict().optional(),
  }),
  z.object({ type: z.literal("version_list"), requestId }),
  z.object({ type: z.literal("version_save"), requestId, name: z.string().trim().min(1).max(80), revision: revision.optional() }),
  z.object({ type: z.literal("version_delete"), requestId, versionId: z.string().min(1).max(100) }),
  /**
   * On a copy's session, `model: "main"` reads the copy it came from (its parent, at any depth) at that
   * revision ("head": the parent now). The wire value stays "main" for older peers; it means "the parent".
   * The answer names the revision read.
   */
  z.object({
    type: z.literal("state_at"),
    requestId,
    revision: revisionOrHead,
    ids: z.array(z.string().min(1).max(200)).max(STATE_AT_MAX_IDS),
    model: z.union([z.literal("main"), z.object({ branchId: z.string().min(1).max(64) })]).optional(),
  }),
  z.object({
    type: z.literal("changed_between"),
    requestId,
    from: z.union([
      revision,
      z.object({ model: z.literal("main"), revision: revisionOrHead }),
      z.object({ branchId: z.string().min(1).max(64), revision: revisionOrHead }),
    ]),
    to: z.union([
      revision,
      z.literal("head"),
      z.object({ model: z.literal("main"), revision: revisionOrHead }),
      z.object({ branchId: z.string().min(1).max(64), revision: revisionOrHead }),
    ]),
  }),
  z.object({
    type: z.literal("history_log"),
    requestId,
    limit: z.number().int().min(1).max(200).optional(),
    includeBranches: z.boolean().optional(),
    /** A page narrows the caller's readable branches. Omit for legacy all-branch clients. */
    lanes: z.array(z.object({ branchId: z.string().min(1).max(64), before: revision.optional() })).max(16).optional(),
    mainBefore: revision.optional(),
  }),
  /** The committed changesets from `revision` to the head of this session's model or branch (`history:undo_reads`). */
  z.object({
    type: z.literal("undo_history"),
    requestId,
    revision: z.number().int().min(1),
    /** Recent history: start at the oldest change this copy keeps at or after `revision` (never before a branch started) instead of refusing. */
    recent: z.boolean().optional(),
  }),
  /** Main's records and connections at this branch's start, for these ids (`branches:discard_changes`). */
  z.object({ type: z.literal("branch_base"), requestId, ids: z.array(z.string().min(1).max(200)).min(1).max(500) }),
  /** Round 9: who covers a change, read by the server from its own history (`history:coverage_read`). */
  coverageCheckSchema,
] as const;

export type BranchClientMessage = z.infer<(typeof branchClientMessageSchemas)[number]>;

export const BRANCH_CLIENT_TYPES: ReadonlySet<string> = new Set(branchClientMessageSchemas.map((s) => s.shape.type.value));

/** Where a branch-to-branch merge started from: the fork point, or the source's head at the last merge into this target. */
export interface BranchMergeIntoBaseWire {
  readonly kind: "fork" | "last_merge";
  /** The revision of the source's line the base was read at. */
  readonly revision: number;
}

/** #1339: the answer to `branch_merge_into`. */
export interface BranchMergeIntoResult {
  readonly type: "branch_merge_into_result";
  readonly requestId: string;
  /** `preview`: a plan, nothing saved. `merged`: one revision landed on the target. `conflict`: nothing saved. `up_to_date`: nothing to carry. */
  readonly status: "preview" | "merged" | "conflict" | "up_to_date";
  readonly source: BranchRef;
  readonly target: BranchRef;
  readonly base: BranchMergeIntoBaseWire;
  readonly sourceHead: number;
  readonly targetHead: number;
  readonly creates: readonly string[];
  readonly edits: readonly string[];
  readonly deletes: readonly string[];
  readonly autoMergedIds: readonly string[];
  /** Each conflict; `locked_on_target` names an element a lock on the target holds (`lock`: its kind, reason and who locked it). */
  readonly conflicts: readonly MergeConflict[];
  /** What became of each supplied resolution (`applied`, `not_applied`, `unmatched`), in the order given. Absent when none were supplied, and from older servers. */
  readonly resolutions?: readonly MergeResolutionOutcome[];
  /** `merged`: the target's new revision. */
  readonly revision?: number;
  /** `merged` with `closeSource`: the source as saved (closed). */
  readonly sourceClosed?: boolean;
  readonly message: string;
}

export type BranchServerMessage =
  | { readonly type: "branches"; readonly requestId: string; readonly branches: readonly BranchRef[] }
  | { readonly type: "branch_saved"; readonly requestId: string; readonly branch: BranchRef }
  | {
      readonly type: "branch_rebase_result";
      readonly requestId: string;
      readonly status: "rebased" | "up_to_date" | "conflict";
      readonly branch: BranchRef;
      readonly previousBaseRevision: number;
      readonly baseRevision: number;
      readonly branchHead: number;
      readonly mainHead: number;
      readonly autoMergedIds: readonly string[];
      readonly conflicts: readonly MergeConflict[];
      /** Rebased only: records kept as the branch stores them, each with the problem it already had (a newer server sends them). */
      readonly warnings?: readonly { readonly elementIds: readonly string[]; readonly words: string }[];
      readonly message: string;
    }
  | BranchMergeIntoResult
  | { readonly type: "versions"; readonly requestId: string; readonly head: number; readonly versions: readonly SavedVersion[] }
  | { readonly type: "version_saved"; readonly requestId: string; readonly version: SavedVersion }
  | { readonly type: "version_deleted"; readonly requestId: string; readonly versionId: string }
  | { readonly type: "state_at_result"; readonly requestId: string; readonly revision: number; readonly elements: Readonly<Record<string, BimElement | null>> }
  | { readonly type: "changed_between_result"; readonly requestId: string; readonly ids: readonly string[]; readonly truncated: false }
  /** Oldest first, starting at the revision asked for, through the head the caller can see. */
  | { readonly type: "undo_history_result"; readonly requestId: string; readonly changesets: readonly Changeset[] }
  | { readonly type: "branch_base_result"; readonly requestId: string; readonly base: BranchBase }
  | {
      readonly type: "history_log_result";
      readonly requestId: string;
      readonly mainHead: number;
      readonly hasOlder?: boolean;
      readonly mainCommits: readonly HistoryCommitSummary[];
      readonly branchCommits: Readonly<Record<string, readonly HistoryCommitSummary[]>>;
    }
  | CoverageResult
  /** Not done, in words a person can act on. */
  | { readonly type: "request_refused"; readonly requestId: string; readonly reason: string };

export const BRANCH_SERVER_TYPES: readonly BranchServerMessage["type"][] = [
  "branches",
  "branch_saved",
  "branch_rebase_result",
  "branch_merge_into_result",
  "versions",
  "version_saved",
  "version_deleted",
  "state_at_result",
  "changed_between_result",
  "undo_history_result",
  "branch_base_result",
  "history_log_result",
  "coverage_result",
  "request_refused",
];

export function isBranchClientMessage(msg: { readonly type: string }): msg is BranchClientMessage {
  return BRANCH_CLIENT_TYPES.has(msg.type);
}

/** Said when asked for a branch on a server (or a release) that does not serve it. */
export const BRANCHES_UNAVAILABLE = "Branches aren't available on this model server yet.";
export const BRANCH_EDIT_REQUIRED = "You can view this model but not start or close branches. Ask a project admin for model editing access.";
