import { randomUUID } from "node:crypto";
import { branchAcceptsEdits, branchModelId, openRebaseChild, MODEL_SETTINGS_MERGE_ID, parseBranchModelId, type BranchRef, type MergeConflict } from "@permitzip/bim-kernel";
import { MERGE_INTO_MAIN_SCRIPT_ERROR, mergeProposalChecksAsync, type MergeProposalChecks, type ScriptPullRequest, type ScriptBranchRebaseResolution, type SliceBranchInfo, type SliceBranchProposal } from "@permitzip/bim-script";
import type { AgentSession, BranchMergeIntoResult } from "@permitzip/bim-sync";
import type { Extra } from "./caller";
import type { ModelAccess, ModelArgs, ToolResult } from "./host";

/**
 * Hosted model branching contracts and standalone session helpers for MCP tools.
 *
 * Host applications (such as hosted thread workspaces with durable branch
 * bookmarks) can supply their own `BranchActions` implementation; standalone
 * servers fall back to `sessionBranchActions`, which talks directly to the
 * model server via `branch_create` / `branch_list` / `branch_rebase` / `branch_close` / `merge_preview`
 * and tracks the caller's active branch in memory.
 */

export type AgentBranchResult =
  | {
      readonly status: "started";
      readonly branch: BranchRef;
      readonly thread: "switched" | "no_thread" | "not_switched";
      readonly message: string;
    }
  | {
      readonly status: "checked_out";
      readonly branch: BranchRef | null;
      readonly thread: "switched" | "no_thread" | "not_switched";
      readonly message: string;
    }
  | {
      readonly status: "rebased" | "up_to_date";
      readonly branch: BranchRef;
      readonly previousBaseRevision: number;
      readonly baseRevision: number;
      readonly branchHead: number;
      readonly mainHead: number;
      readonly autoMergedIds: readonly string[];
      /** Records kept as the branch stores them, each with the problem it already had. */
      readonly warnings?: readonly { readonly elementIds: readonly string[]; readonly words: string }[];
      readonly message: string;
    }
  | {
      readonly status: "conflict";
      readonly branch: BranchRef;
      readonly previousBaseRevision: number;
      readonly baseRevision: number;
      readonly branchHead: number;
      readonly mainHead: number;
      readonly autoMergedIds: readonly string[];
      readonly conflicts: readonly MergeConflict[];
      readonly message: string;
    }
  | {
      readonly status: "closed";
      /** The branch as the model server saved it (`state: "closed"`): history kept, read-only. */
      readonly branch: BranchRef;
      /** "switched" when the closed branch was this caller's active branch and the thread went back to Main. */
      readonly thread?: "switched" | "no_thread" | "not_switched";
      readonly message: string;
    }
  | {
      readonly status: "proposed";
      readonly proposalId: string;
      /** True when it replaced this person's earlier proposal for the branch (the same id when nothing changed). */
      readonly refreshed?: boolean;
      readonly message: string;
      /** The automated checks run over what the branch changed, attached to the proposal (absent: the host couldn't tell what changed). Never blocking. */
      readonly checks?: MergeProposalChecks;
    }
  | {
      /** #1339: a branch-to-branch merge: `preview` (nothing saved), `merged`, `conflict` or `up_to_date`. */
      readonly status: "merge_into";
      readonly result: BranchMergeIntoResult;
      readonly message: string;
    }
  | {
      readonly status: "refused";
      readonly message: string;
    };

/** The branch actions open to one caller, behind approval. */
export interface CallerBranchActions {
  /**
   * Start a branch from the current session. It never moves the caller's current branch: other agents may
   * share the connection. The result names the branch; the caller opts in with `branch` or `checkout`.
   */
  start(input: {
    readonly session: AgentSession;
    readonly name: string;
    readonly fromVersion?: number;
    /** #1339: the branch to start from (id or exact name) or "main"; absent: the session's own line. */
    readonly from?: string;
  }): Promise<AgentBranchResult>;
  /**
   * Switch this connection onto an existing open branch (by id or name), or "main" to return to Main. Later calls
   * that name no branch read and preview there; an apply still lands only on the line its preview ran on.
   */
  checkout(input: {
    readonly session: AgentSession;
    readonly target: string;
  }): Promise<AgentBranchResult>;
  /** Pull/rebase Main's latest changes into the current open branch, optionally supplying explicit conflict resolutions (`ours` = Main, `theirs` = branch). */
  rebaseFromMain?(input: {
    readonly session: AgentSession;
    readonly summary?: string;
    readonly resolutions?: readonly ScriptBranchRebaseResolution[];
    /** #1339: "parent" (default) or "main". */
    readonly onto?: "parent" | "main";
  }): Promise<AgentBranchResult>;
  /** #1339: merge a branch into another branch (never Main). Optional for custom hosts; the tool falls back to `mergeIntoBranchSession`. */
  mergeInto?(input: MergeIntoSessionInput): Promise<AgentBranchResult>;
  /**
   * Close a branch (by id, composite id or exact name): it keeps its history and becomes read-only.
   * Never a delete. Optional for custom hosts; the tool falls back to `closeBranchSession`.
   */
  close?(input: {
    readonly session: AgentSession;
    readonly target: string;
    readonly reason?: string;
  }): Promise<AgentBranchResult>;
  /** Record a proposal for this branch. The proposal does not apply changes. */
  proposeMerge(input: {
    readonly session: AgentSession;
    /** Display only, from the caller's visible branches. */
    readonly parentName?: string | undefined;
    readonly userId: string;
    readonly summary?: string;
    /** The plan the person approved (from `planProposal`). A host saves exactly it or refuses as stale. */
    readonly plan?: BranchProposalPlan;
  }): Promise<AgentBranchResult>;
  /**
   * What `proposeMerge` would save for the session's branch, read without saving: the preview of
   * `bim_run_script` and the words of its approval. Optional: a host whose review store computes the
   * proposal itself supplies it, and the approved plan is passed back to `proposeMerge`.
   */
  planProposal?(input: { readonly session: AgentSession }): Promise<BranchProposalPlanResult>;
  /**
   * Open merge proposals on the session's model, newest first, each with the automated checks run when it was
   * proposed (a script reads them on the branch's `proposal` in `branches.list`). Optional: a host that keeps
   * no proposals leaves it out.
   */
  proposals?(input: { readonly session: AgentSession; readonly branches?: readonly BranchRef[] }): Promise<readonly MergeProposalRecord[] | BranchProposalsRead>;
}

/** A proposal as the host's review store would save it: the branch and target heads and the parts it pins. */
export interface BranchProposalPlan {
  /** Nested destination pinned by a hosted review. Absent for Main. */
  readonly targetId?: string;
  readonly branchId: string;
  readonly branchName: string;
  /** "Main", or the parent branch's name for a nested branch. */
  readonly targetName: string;
  readonly baseRevision: number;
  readonly branchHead: number;
  /** The target's revision the proposal compares against. */
  readonly targetHead: number;
  /** One per part a reviewer decides, with the digest that pins its changes. */
  readonly parts: readonly { readonly discipline: string; readonly elementIds: readonly string[]; readonly deltaDigest: string }[];
  readonly conflicts: readonly { readonly elementId: string; readonly words: string }[];
  /** This person's open proposal for the branch, which saving refreshes. */
  readonly refreshes?: string;
  /** A hosted discussion must keep its identity and version through approval. */
  readonly pull?: { readonly id: string; readonly version: number };
  readonly checksWords?: string;
}
export type BranchProposalPlanResult =
  // Findings describe the preview. Keep them out of the plan that binds approval.
  | { readonly status: "planned"; readonly plan: BranchProposalPlan; readonly checkResults?: ScriptPullRequest["checks"] }
  | { readonly status: "refused"; readonly message: string };

/** A merge proposal a host keeps: the branch's proposal as scripts read it, and which branch it is. */
export type MergeProposalRecord = Omit<SliceBranchProposal, "state"> & {
  readonly state?: string;
  readonly branchId: string;
  readonly branchName: string;
  readonly proposedBy: string;
  readonly proposedAt: string;
  readonly branchHead: number;
  readonly checks: MergeProposalChecks;
};

/** A host can supply waiting status without making detailed findings available. */
export type BranchProposalInfo = SliceBranchProposal & { readonly branchId: string };
export interface BranchProposalsRead {
  readonly waiting: readonly BranchProposalInfo[];
  /** True only for a complete review store. Standalone servers only see the proposals they made. */
  readonly complete: boolean;
}

type Proposals = readonly MergeProposalRecord[] | BranchProposalsRead;

/** Merge proposals a host keeps, by base model (the standalone servers keep them in memory). */
export interface MergeProposalStore {
  /** Records a proposal; a branch proposed again replaces its earlier record and keeps its id. */
  record(baseModelId: string, proposal: Omit<MergeProposalRecord, "id"> & { readonly id?: string }): MergeProposalRecord;
  /** Open proposals on a model, newest first. */
  list(baseModelId: string): readonly MergeProposalRecord[];
}

/** Most proposals the in-memory store keeps per model (the oldest drop off first). */
export const MAX_STORED_PROPOSALS = 50;

export function createMergeProposalStore(): MergeProposalStore {
  const byModel = new Map<string, MergeProposalRecord[]>();
  return {
    record(baseModelId, proposal) {
      const rows = byModel.get(baseModelId) ?? [];
      const earlier = rows.find((p) => p.branchId === proposal.branchId);
      const saved: MergeProposalRecord = { ...proposal, id: earlier?.id ?? proposal.id ?? randomUUID() };
      const next = [saved, ...rows.filter((p) => p.branchId !== proposal.branchId)].slice(0, MAX_STORED_PROPOSALS);
      byModel.set(baseModelId, next);
      return saved;
    },
    list(baseModelId) {
      return [...(byModel.get(baseModelId) ?? [])];
    },
  };
}

/**
 * What the branch changed: the merge preview's parts when the server previews merges, else the ids changed
 * since the branch base. Null when neither can be read.
 */
async function branchChangedIds(session: AgentSession, branch: BranchRef, preview: { readonly parts: readonly { readonly elementIds: readonly string[] }[] } | null): Promise<readonly string[] | null> {
  if (preview) return [...new Set(preview.parts.flatMap((p) => p.elementIds))].filter((id) => id !== MODEL_SETTINGS_MERGE_ID);
  try {
    const head = session.revision();
    if (head <= branch.baseRevision) return [];
    const ans = await session.request({ type: "changed_between", from: branch.baseRevision, to: head });
    return ans.type === "changed_between_result" ? ans.ids : null;
  } catch {
    return null;
  }
}

/** The branch actions for a caller on a project (resolved after the caller's own checks). */
export type BranchActions = (extra: Extra, projectId: string) => Promise<CallerBranchActions>;

export const NO_BRANCHES_MESSAGE =
  "Branches need a hosted MutinyBIM model server; this server edits Main only.";

/**
 * Said instead of claiming a proposal when the model server doesn't review merges (its welcome
 * didn't advertise `branches:merge`): the same check the editor makes before it offers a merge review.
 */
export const MERGE_REVIEWS_UNAVAILABLE_MESSAGE =
  "Merge reviews aren't available on this model server, so no merge proposal was made. Ask the model server administrator to connect an approval provider. The branch and its work are unchanged.";

/**
 * Validates `model_id` + optional `branch` without rewriting a composite
 * `<base>~<branchId>` `model_id` (preserving composite IDs for hosted apps that
 * route and gate approvals directly by composite `model_id`). Throws if both a
 * composite `model_id` and a conflicting `branch` argument are supplied.
 */
export function validateBranchModelArgs<T extends { readonly model_id: string; readonly branch?: string }>(
  args: T,
): T {
  const explicitBranch = args.branch !== undefined ? args.branch.trim() : undefined;
  const parsed = parseBranchModelId(args.model_id);
  if (!parsed) {
    if (explicitBranch !== undefined && explicitBranch !== args.branch) {
      return { ...args, branch: explicitBranch };
    }
    return args;
  }
  if (explicitBranch !== undefined && explicitBranch.length > 0) {
    if (explicitBranch !== parsed.branchId && explicitBranch !== args.model_id) {
      throw new Error(
        `Conflicting branch targets: model_id "${args.model_id}" already specifies branch "${parsed.branchId}", but branch="${args.branch}" was also passed. Pass the base model_id "${parsed.baseModelId}" with branch="${explicitBranch}", or omit branch.`,
      );
    }
  }
  if (args.branch !== undefined) {
    const rest = { ...args };
    delete (rest as { branch?: string }).branch;
    return rest;
  }
  return args;
}

/**
 * Normalizes `model_id` + optional `branch`: if an agent passes a composite
 * branch model ID like `"demo-site~624678f6c9ef"` directly as `model_id`,
 * gracefully splits it into `{ model_id: "demo-site", branch: "624678f6c9ef" }`
 * unless a conflicting `branch` argument was also supplied.
 */
export function normalizeBranchModelArgs<T extends { readonly model_id: string; readonly branch?: string }>(
  args: T,
): T {
  const validated = validateBranchModelArgs(args);
  const parsed = parseBranchModelId(validated.model_id);
  if (!parsed) return validated;
  return {
    ...validated,
    model_id: parsed.baseModelId,
    branch: parsed.branchId,
  };
}

export type ResolvedBranchTarget =
  | { readonly ok: true; readonly branchId: string | null; readonly branch: BranchRef | null }
  | { readonly ok: false; readonly message: string };

/**
 * Resolves a branch target (`"main"`, branch ID, composite `<base>~<id>`, or
 * case-insensitive branch name) against the model server's known branches.
 */
export function resolveBranchTarget(
  branches: readonly BranchRef[],
  rawTarget: string,
): ResolvedBranchTarget {
  const target = rawTarget.trim();
  if (target.length === 0) {
    return { ok: false, message: 'Branch target must not be empty. Pass a branch id, exact branch name, or "main".' };
  }
  if (target.toLowerCase() === "main") {
    return { ok: true, branchId: null, branch: null };
  }
  const byId = branches.find((b) => b.branchId === target);
  if (byId) return { ok: true, branchId: byId.branchId, branch: byId };

  const composite = parseBranchModelId(target);
  if (composite) {
    // A composite identifies one specific copy. Never reinterpret an old or
    // foreign id as a branch of this model or as a replacement branch's name.
    const byComposite = branches.find((b) => b.modelId === target);
    if (byComposite) return { ok: true, branchId: byComposite.branchId, branch: byComposite };
    return { ok: false, message: "That branch isn't available on this model. Check branches.list(ctx) and preview again." };
  }

  const lower = target.toLowerCase();
  const byName = branches.filter((b) => b.name.toLowerCase() === lower);
  if (byName.length === 1) {
    return { ok: true, branchId: byName[0]!.branchId, branch: byName[0]! };
  }
  if (byName.length > 1) {
    const openMatches = byName.filter((b) => branchAcceptsEdits(b.state));
    if (openMatches.length === 1) {
      return { ok: true, branchId: openMatches[0]!.branchId, branch: openMatches[0]! };
    }
    const ids = byName.map((b) => `${b.name} (${b.branchId}, ${b.state})`).join(", ");
    return {
      ok: false,
      message: `Multiple branches match "${target}": ${ids}. Pass the branch id instead.`,
    };
  }

  const open = branches.filter((b) => branchAcceptsEdits(b.state));
  const openSummary =
    open.length > 0
      ? `Open branches: ${open.map((b) => `"${b.name}" (${b.branchId})`).join(", ")}.`
      : "No open hosted branches exist on this model yet.";
  return {
    ok: false,
    message: `No hosted branch "${target}" found. ${openSummary} Pass "main" to target Main.`,
  };
}

export const MAIN_CANNOT_CLOSE_MESSAGE =
  "Main can't be closed. Name the branch to close (its id or exact name); see branches.list(ctx).";

/**
 * Resolves `branches.close`'s target and refuses what can't be closed: Main, an unknown or
 * ambiguous branch, a composite id for another model, or a branch already merged or closed.
 * Whether the caller may close it is the model server's decision (`branch_close`).
 */
export function resolveCloseTarget(
  branches: readonly BranchRef[],
  rawTarget: string,
  baseModelId?: string,
): { readonly ok: true; readonly branch: BranchRef } | { readonly ok: false; readonly message: string } {
  const composite = parseBranchModelId(rawTarget.trim());
  if (composite && baseModelId !== undefined && composite.baseModelId !== baseModelId) {
    return { ok: false, message: `"${rawTarget.trim()}" is a branch of model ${composite.baseModelId}, not ${baseModelId}.` };
  }
  const resolved = resolveBranchTarget(branches, rawTarget);
  if (!resolved.ok) return resolved;
  if (!resolved.branch) return { ok: false, message: MAIN_CANNOT_CLOSE_MESSAGE };
  const branch = resolved.branch;
  // Never interpret a composite id as a name if access to the original target changed.
  if ((composite && branch.modelId !== rawTarget.trim()) || (baseModelId !== undefined && branch.baseModelId !== baseModelId)) {
    return { ok: false, message: "That branch isn't available on this model. Check branches.list(ctx) and preview again." };
  }
  if (!branchAcceptsEdits(branch.state)) {
    return { ok: false, message: `Branch "${branch.name}" (${branch.branchId}) is already ${branch.state}; only an open branch can be closed.` };
  }
  return { ok: true, branch };
}

/** Lists hosted branches from a connected session, or returns `[]` when branches are unavailable. */
export async function listSessionBranches(session: AgentSession): Promise<readonly BranchRef[]> {
  if (!session.branchesAvailable()) return [];
  const reply = await session.request({ type: "branch_list" });
  return reply.type === "branches" ? reply.branches : [];
}

/** Converts a kernel `BranchRef` to the script slice's branch metadata shape. */
export function toSliceBranchInfo(ref: BranchRef, proposals: Proposals = []): SliceBranchInfo {
  // Only an open branch has an open proposal: one merged or closed since has nothing left to review.
  const waiting = "waiting" in proposals ? proposals.waiting : proposals;
  const record = branchAcceptsEdits(ref.state) ? waiting.find((p) => p.branchId === ref.branchId) : undefined;
  const proposal: SliceBranchProposal | undefined = record
    ? {
        id: record.id,
        state: record.state ?? "open",
        ...(record.summary ? { summary: record.summary } : {}),
        ...(record.proposedBy !== undefined ? { proposedBy: record.proposedBy } : {}),
        ...(record.proposedAt !== undefined ? { proposedAt: record.proposedAt } : {}),
        ...(record.branchHead !== undefined ? { branchHead: record.branchHead } : {}),
        ...(record.mainHead !== undefined ? { mainHead: record.mainHead } : {}),
        ...(record.checks ? { checks: record.checks } : {}),
      }
    : undefined;
  const known = !branchAcceptsEdits(ref.state) || proposal || ("complete" in proposals && proposals.complete);
  return {
    id: ref.branchId,
    name: ref.name,
    state: ref.state,
    baseRevision: ref.baseRevision,
    parentId: ref.parentBranchId ?? null,
    ...(known ? { proposal: proposal ?? null } : {}),
  };
}

/** Only branches returned by the latest authorized list may carry derived findings.
 * A cached welcome still identifies the current copy when the list is unavailable.
 */
export function sliceBranchContext(current: BranchRef | null, visible: readonly BranchRef[], proposals: Proposals = []) {
  const complete = "complete" in proposals && proposals.complete;
  const byBranch = new Map<string, BranchProposalInfo>();
  // The newest record comes first. Index once, including on large hosted branch lists.
  for (const record of "waiting" in proposals ? proposals.waiting : proposals) {
    if (!byBranch.has(record.branchId)) byBranch.set(record.branchId, { ...record, state: record.state ?? "open" });
  }
  const branches = visible.map((b) => {
    const found = byBranch.get(b.branchId);
    return toSliceBranchInfo(b, { waiting: found ? [found] : [], complete });
  });
  const index = current ? visible.findIndex((b) => b.modelId === current.modelId) : -1;
  return { branches, branch: current ? branches[index] ?? toSliceBranchInfo(current) : null };
}

/**
 * The current branch of each MCP connection (in memory, for standalone servers), read by every call that names
 * no branch. Every agent sharing a connection shares this entry, so only an explicit `branches.checkout` (or
 * closing the current branch) writes it; `branches.create` never does, and an apply never follows it.
 */
export interface ActiveBranchStore {
  get(callerKey: string, baseModelId: string): string | null;
  set(callerKey: string, baseModelId: string, branchId: string | null): void;
}

export function createActiveBranchStore(): ActiveBranchStore {
  const byCaller = new Map<string, Map<string, string>>();
  return {
    get(callerKey, baseModelId) {
      return byCaller.get(callerKey)?.get(baseModelId) ?? null;
    },
    set(callerKey, baseModelId, branchId) {
      let models = byCaller.get(callerKey);
      if (!models) {
        if (branchId === null) return;
        models = new Map();
        byCaller.set(callerKey, models);
      }
      if (branchId === null) {
        models.delete(baseModelId);
        if (models.size === 0) byCaller.delete(callerKey);
      } else {
        models.set(baseModelId, branchId);
      }
    },
  };
}

export function callerBranchKey(extra: unknown): string {
  const rec = extra && typeof extra === "object" ? (extra as { sessionId?: unknown; authInfo?: { clientId?: unknown } }) : null;
  const sessionId = typeof rec?.sessionId === "string" && rec.sessionId.length > 0 ? rec.sessionId : null;
  if (sessionId) return `session:${sessionId}`;
  const clientId = typeof rec?.authInfo?.clientId === "string" && rec.authInfo.clientId.length > 0 ? rec.authInfo.clientId : null;
  if (clientId) return `client:${clientId}`;
  return "default";
}

function baseModelIdOf(session: AgentSession): string {
  const modelId = session.model().modelId;
  return parseBranchModelId(modelId)?.baseModelId ?? modelId;
}

/** Pull/rebase Main's latest changes into the current open branch on `session`. */
export async function rebaseBranchSession(input: {
  readonly session: AgentSession;
  readonly summary?: string;
  readonly resolutions?: readonly ScriptBranchRebaseResolution[];
  readonly onto?: "parent" | "main";
}): Promise<AgentBranchResult> {
  const { session, summary, resolutions, onto } = input;
  if (!session.branchesAvailable()) {
    return { status: "refused", message: NO_BRANCHES_MESSAGE };
  }
  const current = session.branch();
  if (!current) {
    return {
      status: "refused",
      message: "Cannot rebase Main onto Main. Create or switch to an open hosted branch first.",
    };
  }
  if (!branchAcceptsEdits(current.state)) {
    return {
      status: "refused",
      message: `Branch "${current.name}" (${current.branchId}) is ${current.state} and cannot be rebased.`,
    };
  }
  // A server that reads `onto` decides it (a branch whose parent already merged into Main rebases onto Main);
  // an older one would rebase onto the parent, so it is refused here.
  if (onto === "main" && current.parentBranchId !== undefined && !session.mergeIntoAvailable()) {
    return { status: "refused", message: REBASE_ONTO_MAIN_NESTED_WORDS };
  }
  const reply = await session.request({
    type: "branch_rebase",
    ...(resolutions && resolutions.length > 0 ? { resolutions: [...resolutions] } : {}),
    // Sent only to a server that reads it; an older server rebases onto the parent (Main) either way.
    ...(onto !== undefined && session.mergeIntoAvailable() ? { onto } : {}),
  });
  if (reply.type === "request_refused") {
    return { status: "refused", message: reply.reason };
  }
  if (reply.type !== "branch_rebase_result") {
    return { status: "refused", message: `Unexpected model server reply (${reply.type}) while rebasing branch "${current.name}".` };
  }
  const note = summary ? ` (${summary})` : "";
  if (reply.status === "conflict") {
    return {
      status: "conflict",
      branch: reply.branch,
      previousBaseRevision: reply.previousBaseRevision,
      baseRevision: reply.baseRevision,
      branchHead: reply.branchHead,
      mainHead: reply.mainHead,
      autoMergedIds: reply.autoMergedIds,
      conflicts: reply.conflicts,
      message: `${reply.message}${note}`,
    };
  }
  return {
    status: reply.status,
    branch: reply.branch,
    previousBaseRevision: reply.previousBaseRevision,
    baseRevision: reply.baseRevision,
    branchHead: reply.branchHead,
    mainHead: reply.mainHead,
    autoMergedIds: reply.autoMergedIds,
    ...(reply.warnings && reply.warnings.length > 0 ? { warnings: reply.warnings } : {}),
    message: `${reply.message}${note}`,
  };
}

/**
 * Whether `branch` now goes to Main: it started from Main, or every branch above it already merged
 * into its own parent up to Main (re-parent on merge). A parent missing from the list answers no;
 * the model server decides again either way.
 */
export function parentLineMergedIntoMain(branch: BranchRef, known: readonly BranchRef[]): boolean {
  if (branch.parentBranchId === undefined) return true;
  const byId = new Map<string, BranchRef>();
  for (const ref of known) if (ref.baseModelId === branch.baseModelId) byId.set(ref.branchId, ref);
  const seen = new Set([branch.branchId]);
  for (let at = branch; at.parentBranchId !== undefined;) {
    const parent = byId.get(at.parentBranchId);
    if (!parent || parent.state !== "merged" || seen.has(parent.branchId)) return false;
    seen.add(parent.branchId);
    at = parent;
  }
  return true;
}

/**
 * Find a visible copy that still depends on this fork, including through merged
 * intermediates. The authority still checks the full lineage when saving.
 */
export function rebaseChildRefusal(branch: BranchRef, known: readonly BranchRef[]): string | null {
  const child = openRebaseChild(branch, known);
  return child ? `Cannot rebase while the open child copy ${JSON.stringify(child.name)} (${child.branchId}) depends on this branch's history. Review its changes, then merge it or close it if unneeded before rebasing.` : null;
}

export const REBASE_ONTO_MAIN_NESTED_WORDS =
  "This branch was started from another branch, so it rebases onto that branch. Merge it into its parent (branches.mergeInto), or start a branch from Main for work that goes straight to Main.";
export const MERGE_INTO_UNAVAILABLE_WORDS =
  "Merging one branch into another isn't available on this model server yet. Ask your administrator to update the server.";
export const MERGE_INTO_MAIN_WORDS = MERGE_INTO_MAIN_SCRIPT_ERROR;

export interface MergeIntoSessionInput {
  readonly session: AgentSession;
  /** Source branch (id or exact name); absent: the session's branch. */
  readonly source?: string;
  readonly target: string;
  readonly summary?: string;
  readonly resolutions?: readonly ScriptBranchRebaseResolution[];
  readonly closeSource?: boolean;
  /** true: plan only, nothing saved. */
  readonly preview: boolean;
  /** For an apply: the heads the person approved; a moved branch is refused. */
  readonly expect?: { readonly sourceHead: number; readonly targetHead: number };
}

/** Resolves a merge's source and target to branch ids, refusing Main as a target in words. */
export function resolveMergeIntoTargets(
  branches: readonly BranchRef[],
  current: BranchRef | null,
  source: string | undefined,
  target: string,
): { readonly ok: true; readonly source: BranchRef; readonly target: BranchRef } | { readonly ok: false; readonly message: string } {
  if (target.trim().toLowerCase() === "main") return { ok: false, message: MERGE_INTO_MAIN_WORDS };
  const to = resolveBranchTarget(branches, target);
  if (!to.ok) return to;
  if (!to.branch) return { ok: false, message: MERGE_INTO_MAIN_WORDS };
  let from: BranchRef | null = null;
  if (source === undefined) {
    from = current ? (branches.find((b) => b.branchId === current.branchId) ?? current) : null;
    if (!from) return { ok: false, message: "This session is on Main. Name the branch to merge with source, or switch to it first." };
  } else {
    const resolved = resolveBranchTarget(branches, source);
    if (!resolved.ok) return resolved;
    if (!resolved.branch) return { ok: false, message: "Main isn't merged into a branch. Pull Main's changes with branches.rebase(ctx) on the branch instead." };
    from = resolved.branch;
  }
  if (from.branchId === to.branch.branchId) return { ok: false, message: "A branch can't be merged into itself. Pick a different target branch." };
  if (!branchAcceptsEdits(to.branch.state)) return { ok: false, message: `Branch "${to.branch.name}" (${to.branch.branchId}) is ${to.branch.state}, so nothing can be merged into it.` };
  if (!branchAcceptsEdits(from.state)) return { ok: false, message: `Branch "${from.name}" (${from.branchId}) is ${from.state}; only an open branch's work can be merged.` };
  return { ok: true, source: from, target: to.branch };
}

/** Merge a branch into another branch through the model server (`branch_merge_into`, #1339). */
export async function mergeIntoBranchSession(input: MergeIntoSessionInput): Promise<AgentBranchResult> {
  const { session } = input;
  if (!session.branchesAvailable()) return { status: "refused", message: NO_BRANCHES_MESSAGE };
  if (!session.mergeIntoAvailable()) return { status: "refused", message: MERGE_INTO_UNAVAILABLE_WORDS };
  const resolved = resolveMergeIntoTargets(await listSessionBranches(session), session.branch(), input.source, input.target);
  if (!resolved.ok) return { status: "refused", message: resolved.message };
  const reply = await session.request({
    type: "branch_merge_into",
    source: resolved.source.branchId,
    target: resolved.target.branchId,
    ...(input.preview ? { preview: true } : {}),
    ...(input.summary ? { summary: input.summary } : {}),
    ...(input.resolutions && input.resolutions.length > 0 ? { resolutions: [...input.resolutions] } : {}),
    ...(input.closeSource ? { closeSource: true } : {}),
    ...(input.expect ? { expect: input.expect } : {}),
  });
  if (reply.type === "request_refused") return { status: "refused", message: reply.reason };
  if (reply.type !== "branch_merge_into_result") {
    return { status: "refused", message: `Unexpected model server reply (${reply.type}) while merging "${resolved.source.name}" into "${resolved.target.name}".` };
  }
  return { status: "merge_into", result: reply, message: reply.message };
}

/**
 * Close a branch through the model server (`branch_close`). The server checks the caller may edit
 * that branch and that it is still open; a closed branch keeps its history and refuses edits.
 */
export async function closeBranchSession(input: {
  readonly session: AgentSession;
  readonly target: string;
  readonly reason?: string;
}): Promise<AgentBranchResult> {
  const { session, target, reason } = input;
  if (!session.branchesAvailable()) {
    return { status: "refused", message: NO_BRANCHES_MESSAGE };
  }
  const resolved = resolveCloseTarget(await listSessionBranches(session), target, baseModelIdOf(session));
  if (!resolved.ok) return { status: "refused", message: resolved.message };
  const reply = await session.request({ type: "branch_close", branchId: resolved.branch.branchId });
  if (reply.type === "request_refused") {
    return { status: "refused", message: reply.reason };
  }
  if (reply.type !== "branch_saved") {
    return { status: "refused", message: `Unexpected model server reply (${reply.type}) while closing branch "${resolved.branch.name}".` };
  }
  const note = reason ? ` (${reason})` : "";
  return {
    status: "closed",
    branch: reply.branch,
    message: `Closed branch "${reply.branch.name}" (${reply.branch.branchId})${note}. Its history is kept and it is now read-only; nothing was deleted.`,
  };
}

/**
 * Built-in standalone `BranchActions` that talks directly to the model server
 * over `AgentSession` (`branch_create`, `branch_list`, `branch_rebase`, `merge_preview`)
 * and optionally tracks the caller's active branch in an in-memory store.
 */
export function sessionBranchActions(store?: ActiveBranchStore, proposals: MergeProposalStore = createMergeProposalStore()): BranchActions {
  return async (extra, projectId) => {
    const key = callerBranchKey(extra);
    // Model and branch ids can repeat across projects on the same host.
    const proposalScope = (session: AgentSession) => JSON.stringify([projectId, baseModelIdOf(session)]);
    return {
      async start({ session, name, fromVersion, from }) {
        if (!session.branchesAvailable()) {
          return { status: "refused", message: NO_BRANCHES_MESSAGE };
        }
        let fromId: string | undefined;
        if (from !== undefined) {
          const resolved = resolveBranchTarget(await listSessionBranches(session), from);
          if (!resolved.ok) return { status: "refused", message: resolved.message };
          fromId = resolved.branchId ?? "main";
          const own = session.branch()?.branchId ?? "main";
          if (fromId !== own && !session.mergeIntoAvailable()) return { status: "refused", message: MERGE_INTO_UNAVAILABLE_WORDS };
          if (resolved.branch && !branchAcceptsEdits(resolved.branch.state)) {
            return { status: "refused", message: `Branch "${resolved.branch.name}" (${resolved.branch.branchId}) is ${resolved.branch.state}, so a new branch can't start from it.` };
          }
        }
        const reply = await session.request({
          type: "branch_create",
          name,
          ...(fromVersion !== undefined ? { fromRevision: fromVersion } : {}),
          ...(fromId !== undefined && session.mergeIntoAvailable() ? { from: fromId } : {}),
        });
        if (reply.type === "request_refused") {
          return { status: "refused", message: reply.reason };
        }
        if (reply.type !== "branch_saved") {
          return { status: "refused", message: `Unexpected model server reply (${reply.type}) while creating branch "${name}".` };
        }
        // Creating a branch never moves the connection's current branch: every agent sharing this
        // connection keeps its target. The caller opts in with `branch` or an explicit checkout.
        return {
          status: "started",
          branch: reply.branch,
          thread: store ? "not_switched" : "no_thread",
          message: `Created branch "${reply.branch.name}" (${reply.branch.branchId}) from ${reply.branch.parentBranchId ? `branch ${reply.branch.parentBranchId}` : "Main"} Rev ${reply.branch.baseRevision}.` +
            ` This connection's active branch has not changed. To work on the new branch, pass branch: "${reply.branch.branchId}" (or model_id "${baseModelIdOf(session)}~${reply.branch.branchId}"), or check it out with branches.checkout.`,
        };
      },

      async checkout({ session, target }) {
        if (!session.branchesAvailable()) {
          return { status: "refused", message: NO_BRANCHES_MESSAGE };
        }
        const known = await listSessionBranches(session);
        const resolved = resolveBranchTarget(known, target);
        if (!resolved.ok) {
          return { status: "refused", message: resolved.message };
        }
        if (resolved.branch && !branchAcceptsEdits(resolved.branch.state)) {
          return {
            status: "refused",
            message: `Branch "${resolved.branch.name}" (${resolved.branch.branchId}) is ${resolved.branch.state} and cannot be checked out for edits.`,
          };
        }
        const baseId = baseModelIdOf(session);
        if (store) {
          store.set(key, baseId, resolved.branchId);
        }
        return {
          status: "checked_out",
          branch: resolved.branch,
          thread: store ? "switched" : "no_thread",
          message: resolved.branch
            ? `Switched active branch to "${resolved.branch.name}" (${resolved.branch.branchId}).`
            : "Switched active branch to Main.",
        };
      },

      async rebaseFromMain({ session, summary, resolutions, onto }) {
        return rebaseBranchSession({
          session,
          ...(summary !== undefined ? { summary } : {}),
          ...(resolutions && resolutions.length > 0 ? { resolutions } : {}),
          ...(onto !== undefined ? { onto } : {}),
        });
      },

      async mergeInto(input) {
        return mergeIntoBranchSession(input);
      },

      async close({ session, target, reason }) {
        const result = await closeBranchSession({ session, target, ...(reason !== undefined ? { reason } : {}) });
        if (result.status !== "closed") return result;
        const baseId = baseModelIdOf(session);
        if (store && store.get(key, baseId) === result.branch.branchId) {
          // The closed branch refuses edits; this thread's next script runs on Main.
          store.set(key, baseId, null);
          return { ...result, thread: "switched", message: `${result.message} This session is back on Main.` };
        }
        return { ...result, thread: store ? "not_switched" : "no_thread" };
      },

      async proposeMerge({ session, summary, userId, parentName }) {
        if (!session.branchesAvailable()) {
          return { status: "refused", message: NO_BRANCHES_MESSAGE };
        }
        const current = session.branch();
        if (!current) {
          return {
            status: "refused",
            message: "Cannot propose a merge from Main. Create or switch to a hosted branch first.",
          };
        }
        if (!branchAcceptsEdits(current.state)) {
          return {
            status: "refused",
            message: `Branch "${current.name}" (${current.branchId}) is ${current.state} and cannot be proposed for merge.`,
          };
        }
        // No one could review or land a proposal the server can't take: never record one.
        if (!session.mergeAvailable()) {
          return { status: "refused", message: MERGE_REVIEWS_UNAVAILABLE_MESSAGE };
        }
        const revision = session.revision();
        const answer = await session.mergeRequest({ type: "merge_preview" });
        if (answer.type === "merge_refused") {
          return { status: "refused", message: answer.message };
        }
        const preview = answer.type === "merge_preview_result" ? answer.preview : null;
        // Check the branch head. Findings do not prevent recording the proposal.
        const changed = await branchChangedIds(session, current, preview);
        const head = session.model();
        const live = session.branch();
        // The changed ids and findings have to describe the same branch revision.
        // Neither the preview request nor the history fallback holds a lock.
        if (!live || live.modelId !== current.modelId || !branchAcceptsEdits(live.state) ||
            head.modelId !== current.modelId || head.revision !== revision ||
            (preview && (preview.branchId !== current.branchId || preview.branchHead !== revision))) {
          return { status: "refused", message: "The branch changed while preparing the proposal. Preview it again." };
        }
        const checks = await mergeProposalChecksAsync(head, changed, preview ? { comparison: preview, removedOpeningHostIds: preview.removedOpeningHostIds } : {});
        // A branch can advance while the checker yields between sheet batches.
        const after = session.branch();
        if (!after || after.modelId !== current.modelId || !branchAcceptsEdits(after.state) || session.revision() !== revision) {
          return { status: "refused", message: "The branch changed while preparing the proposal. Preview it again." };
        }
        const note = summary ? ` (${summary})` : "";
        const saved = proposals.record(proposalScope(session), {
          branchId: current.branchId,
          branchName: current.name,
          ...(summary ? { summary } : {}),
          proposedBy: userId,
          proposedAt: new Date().toISOString(),
          branchHead: revision,
          ...(preview ? { mainHead: preview.mainHead } : {}),
          checks,
        });
        return {
          status: "proposed",
          proposalId: saved.id,
          message: `This server recorded a proposal to merge branch "${current.name}" (${current.branchId}) into ${parentName ?? "its parent"}${note}. No model changes were applied.` +
            ` Automated checks: ${checks.words} Check the target branch rules before merging.`,
          checks,
        };
      },

      async proposals({ session }) {
        return proposals.list(proposalScope(session));
      },
    };
  };
}

const BRANCH_ROUTED = Symbol.for("@permitzip/bim-mcp/branch-routed");

type BranchRoutableHost = {
  readonly withModel?: ModelAccess["withModel"];
  readonly withArea?: ModelAccess["withArea"];
  readonly edit?: ModelAccess["edit"];
};

type ProbeOpener = <T>(
  extra: unknown,
  args: { project_id: string; model_id: string; branch?: string },
  work: (session: AgentSession) => Promise<T>,
) => Promise<T>;

function isToolResultLike(value: unknown): value is ToolResult {
  return typeof value === "object" && value !== null && Array.isArray((value as ToolResult).content);
}

function toolResultErrorText(result: ToolResult): string {
  const first = result.content[0];
  return first && first.type === "text" && first.text.trim().length > 0
    ? first.text
    : "Failed to open model session while resolving branch target.";
}

function makeProbeOpener(host: BranchRoutableHost): ProbeOpener | null {
  if (host.withModel) {
    const open = host.withModel.bind(host);
    return (extra, args, work) => open(extra, args, work);
  }
  if (host.withArea) {
    const openArea = host.withArea.bind(host);
    return async <T>(
      extra: unknown,
      args: { project_id: string; model_id: string; branch?: string },
      work: (session: AgentSession) => Promise<T>,
    ): Promise<T> => {
      let ran = false;
      let outcome!: T;
      const res = await openArea(extra, args, async (session) => {
        ran = true;
        outcome = await work(session);
        return outcome;
      });
      if (ran) return outcome;
      if (isToolResultLike(res)) throw new Error(toolResultErrorText(res));
      return res;
    };
  }
  return null;
}

async function resolveRoutedModelArgs<T extends ModelArgs>(
  openProbe: ProbeOpener | null,
  extra: unknown,
  rawArgs: T,
  activeBranches?: ActiveBranchStore,
): Promise<T> {
  const validated = validateBranchModelArgs(rawArgs);
  if (parseBranchModelId(validated.model_id)) {
    return validated;
  }
  const baseModelId = validated.model_id;
  if (validated.branch !== undefined) {
    if (validated.branch.trim().toLowerCase() === "main") {
      return { ...validated, model_id: baseModelId, branch: "main" };
    }
    if (!openProbe) return validated;
    const targetBranch = validated.branch;
    const resolvedBranchId = await openProbe(
      extra,
      { project_id: validated.project_id, model_id: baseModelId, branch: "main" },
      async (probe) => {
        if (!probe.branchesAvailable()) {
          throw new Error(`This model server does not support hosted branches; cannot target branch "${targetBranch}".`);
        }
        const known = await listSessionBranches(probe);
        const resolved = resolveBranchTarget(known, targetBranch);
        if (!resolved.ok) throw new Error(resolved.message);
        return resolved.branchId;
      },
    );
    const next = {
      ...validated,
      model_id: resolvedBranchId ? branchModelId(baseModelId, resolvedBranchId) : baseModelId,
    };
    delete (next as { branch?: string }).branch;
    return next;
  }
  const activeBranchId = activeBranches?.get(callerBranchKey(extra), baseModelId) ?? null;
  if (activeBranchId) {
    return { ...validated, model_id: branchModelId(baseModelId, activeBranchId) };
  }
  return validated;
}

/**
 * Wraps a host's `withModel` / `withArea` / `edit` once so every MCP host
 * automatically supports `args.branch` (`"main"`, branch ID, composite
 * `<base>~<id>`, or exact branch name) without duplicating branch-target
 * lookup logic per host. Idempotent: wrapping an already-wrapped host is a
 * no-op.
 */
export function withBranchRouting<H extends BranchRoutableHost>(
  host: H,
  options: { readonly activeBranches?: ActiveBranchStore } = {},
): H {
  if (Reflect.get(host, BRANCH_ROUTED) === true) return host;
  const openProbe = makeProbeOpener(host);
  const { activeBranches } = options;
  const routed: H = {
    ...host,
    ...(host.withModel
      ? {
          withModel: async (extra, args, work) => {
            const targetArgs = await resolveRoutedModelArgs(openProbe, extra, args, activeBranches);
            return host.withModel!(extra, targetArgs, work);
          },
        }
      : {}),
    ...(host.withArea
      ? {
          withArea: async (extra, args, work) => {
            const targetArgs = await resolveRoutedModelArgs(openProbe, extra, args, activeBranches);
            return host.withArea!(extra, targetArgs, work);
          },
        }
      : {}),
    ...(host.edit
      ? {
          edit: async (tool, extra, args, editArgs, build, afterSave) => {
            const targetArgs = await resolveRoutedModelArgs(openProbe, extra, args, activeBranches);
            return host.edit!(tool, extra, targetArgs, editArgs, build, afterSave);
          },
        }
      : {}),
  };
  Object.defineProperty(routed, BRANCH_ROUTED, { value: true, enumerable: false });
  return routed;
}
