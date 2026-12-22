import type { ScriptContext } from "./context";
import type { ScriptBranchRebaseResolution } from "./output";
import { branchApprovalsOf, undoneRevisions, type BranchApprovals } from "@permitzip/bim-kernel";
import type { ScriptUndoHistory, SliceBranchInfo } from "./slice";
import { ScriptBuildError, onWorkingIfAny, recordBranchAction, workingSlice } from "./working";

/**
 * Script-first hosted branching kit: inspect the active hosted branch, list
 * hosted branches on the model, create a new branch (from Main or from another
 * branch), switch the connection's current branch, pull the parent's changes into
 * the active branch, merge one branch into another branch (never into Main),
 * propose merging the current branch into its parent (each branch's open proposal
 * and the automated checks the host ran on it ride on `list` and `current`),
 * or close a finished branch (read-only, history kept).
 *
 * Main only changes through the reviewed merge (`proposeMerge`). A
 * branch-to-branch merge (`mergeInto`) is refused when its target is Main.
 *
 * Branch lifecycle actions (`create`, `checkout`, `rebase`, `rebaseFromMain`, `mergeInto`, `proposeMerge`, `close`)
 * are mutually exclusive with model edits and part-type definitions: run a branch
 * action in its own script first, then run edit scripts on that branch.
 *
 * `branches.undo` is an edit, not a lifecycle action: it takes back one of your
 * own saved revisions on this branch (#1335) and must be the script's only edit.
 */

export { ScriptBuildError };

/** One of your own saved revisions on this branch, from the history `reads.undo` read (newest first). */
export interface OwnRevision {
  readonly revision: number;
  /** The command the revision saved (`batch_edits` for a script result, `undo` for an undo). */
  readonly command: string;
  /** The script result's label when it had one. */
  readonly label?: string;
  readonly committedAt: string;
  /** Elements the revision wrote or removed. */
  readonly elements: number;
  /** A standing undo has taken it back. */
  readonly undone: boolean;
}

export interface BranchDiscardSpec {
  /** Elements to take back to the parent’s version at the branch base (Main or a parent branch). */
  readonly ids: readonly string[];
  /** Why, in words (shown on the approval and in history). */
  readonly reason?: string;
}

export interface BranchApprovalsSpec {
  /**
   * `"each_step"` (default) asks a person to approve branch work. An owner
   * choosing `"none"` allows authorized editors' agents to work unattended
   * on all verified development branches, including deletes, merges into
   * the active development branch and rebases. Closure always asks.
   */
  readonly approvals: BranchApprovals;
}

export interface BranchUndoSpec {
  /** One of your own saved revisions; default: your newest one that isn't an undo and still stands. */
  readonly revision?: number;
}

export interface BranchCreateSpec {
  readonly name: string;
  /** The branch to start from (#1339): `"main"`, or a branch's id or exact name. Absent: the thread's current branch (Main when on Main). */
  readonly from?: string;
  /** A revision of the line it starts from (its head when absent). */
  readonly fromRevision?: number;
}

export interface BranchRebaseSpec {
  /**
   * `"parent"` (default): the branch it was started from. `"main"`: for a branch started from Main, or one whose
   * parent already merged into Main (it re-parents onto Main). Once the parent merged, `"parent"` goes there too.
   */
  readonly onto?: "parent" | "main";
  readonly summary?: string;
  /** Conflict resolutions (`ours` = the line rebased onto, `theirs` = this branch, `custom` = `value`). */
  readonly resolutions?: readonly BranchRebaseResolution[];
}

export interface BranchMergeIntoSpec {
  /** The branch whose work is merged (id or exact name). Absent: the current branch. */
  readonly source?: string;
  /** The branch that receives it (id or exact name). Never `"main"`: use `branches.proposeMerge`. */
  readonly target: string;
  readonly summary?: string;
  /**
   * Conflict resolutions (`ours` = target, `theirs` = source, `custom` = `value`). `ours` on the whole element also
   * keeps the target's copy of an element without a conflict (an auto-merged or plain incoming change), for example one
   * locked or pinned on the target (`locked_on_target`). The preview reports each as applied, not applied or unmatched.
   */
  readonly resolutions?: readonly BranchRebaseResolution[];
  /** Close the source after the merge lands (its history is kept). Requires edit access to the source. */
  readonly closeSource?: boolean;
}

/** Said when `branches.mergeInto` names Main as its target. */
export const MERGE_INTO_MAIN_SCRIPT_ERROR =
  "mergeInto only targets branches. For a proposal into Main, use branches.proposeMerge(ctx) from a branch whose parent is Main.";

export interface BranchCheckoutSpec {
  /** Branch id, exact branch name, or `"main"`. */
  readonly target: string;
}

export interface BranchProposeMergeSpec {
  readonly summary?: string;
}

export interface BranchCloseSpec {
  /** Branch id, composite `<model>~<branch id>`, or exact branch name. Never `"main"`. */
  readonly target: string;
  /** Why the branch is closed (shown on the approval and in the result). */
  readonly reason?: string;
}

export type BranchRebaseResolution = ScriptBranchRebaseResolution;

export interface BranchRebaseFromMainSpec {
  readonly summary?: string;
  /** Optional explicit conflict resolutions (`ours` = Main, `theirs` = branch, `custom` = explicit `value`). */
  readonly resolutions?: readonly BranchRebaseResolution[];
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function validateBranchText(raw: unknown, label: string, maxLen: number): string {
  if (typeof raw !== "string") throw new ScriptBuildError(`${label} must be a non-empty string.`);
  const trimmed = raw.trim();
  if (trimmed.length === 0) throw new ScriptBuildError(`${label} must not be empty.`);
  if (trimmed.length > maxLen) throw new ScriptBuildError(`${label} must be at most ${maxLen} characters (got ${trimmed.length}).`);
  if (hasControlChars(trimmed)) throw new ScriptBuildError(`${label} must not contain control characters.`);
  return trimmed;
}

function validateResolutions(raw: readonly BranchRebaseResolution[] | undefined): BranchRebaseResolution[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) throw new ScriptBuildError("resolutions must be an array of { elementId, field?, choose, value? }.");
  if (raw.length > 500) throw new ScriptBuildError(`resolutions supports at most 500 entries (got ${raw.length}).`);
  return raw.map((entry, idx) => {
    if (!entry || typeof entry !== "object") throw new ScriptBuildError(`resolutions[${idx}] must be an object.`);
    const elementId = validateBranchText(entry.elementId, `resolutions[${idx}].elementId`, 200);
    const field = entry.field !== undefined ? validateBranchText(entry.field, `resolutions[${idx}].field`, 200) : undefined;
    if (entry.choose !== "ours" && entry.choose !== "theirs" && entry.choose !== "custom") {
      throw new ScriptBuildError(`resolutions[${idx}].choose must be "ours", "theirs", or "custom".`);
    }
    return { elementId, ...(field !== undefined ? { field } : {}), choose: entry.choose, ...(entry.value !== undefined ? { value: entry.value } : {}) };
  });
}

export const branches = {
  /** Returns the current hosted branch metadata for this script run (with its open merge `proposal` and that proposal's automated `checks`), or `null` when on Main. */
  current(ctx: ScriptContext): (SliceBranchInfo & { readonly revision: number }) | null {
    const slice = workingSlice(ctx, "branches.current");
    return slice?.branch ? { ...slice.branch, revision: slice.revision } : null;
  },

  /**
   * Returns every hosted branch on this model, open, merged and closed (empty when on a server without branches or
   * when none exist). `proposal` is a pending merge (`null`: none; absent: the
   * host can't tell). Approval decisions are separate. An approved proposal can still be open.
   * A branch proposed for review may carry `proposal`: its id, summary, who proposed it and when, and `checks`, the
   * automated checks the host ran over what the branch changed (like CI on a pull request): counts by severity, each
   * check (clash, validation, sheet) and the top findings. The target branch can require complete checks with no errors on the latest revision.
   */
  list(ctx: ScriptContext): readonly SliceBranchInfo[] {
    const known = workingSlice(ctx, "branches.list")?.branches;
    return known ? [...known] : [];
  },

  /**
   * Your own saved revisions on this branch, newest first, from the history the
   * script declared with `reads: { undo: true }` (or `{ undo: <revision> }`).
   */
  ownRevisions(ctx: ScriptContext): readonly OwnRevision[] {
    const read = undoRead(ctx, "branches.ownRevisions");
    const undone = undoneRevisions(read.history);
    return read.history
      .filter((cs) => cs.actor.id === read.actorId)
      .sort((a, b) => b.revision - a.revision)
      .map((cs) => {
        const label = "label" in cs.command && typeof cs.command.label === "string" ? cs.command.label : undefined;
        return {
          revision: cs.revision,
          command: cs.command.type,
          ...(label ? { label } : {}),
          committedAt: cs.committedAt,
          elements: new Set([...cs.elements.map((el) => el.id), ...(cs.removedIds ?? [])]).size,
          undone: undone.has(cs.revision),
        };
      });
  },

  /**
   * Undo one of your own saved revisions on this branch (#1335): the kernel's
   * collaborative undo, previewed like any result and applied as one undo step.
   * Run it alone (no other edits in the script). Elements come back with their
   * original ids. Refused when the revision isn't yours or anyone changed the
   * same elements since. Returns the revision undone.
   */
  undo(ctx: ScriptContext, spec?: BranchUndoSpec): number {
    let revision = spec?.revision;
    if (revision !== undefined && (typeof revision !== "number" || !Number.isInteger(revision) || revision < 1)) {
      throw new ScriptBuildError("branches.undo: revision must be a whole revision number of 1 or more.");
    }
    if (revision === undefined) {
      const latest = branches.ownRevisions(ctx).find((r) => r.command !== "undo" && !r.undone);
      if (!latest) throw new ScriptBuildError("branches.undo: none of your own saved revisions on this branch is left to undo in the history this run read.");
      revision = latest.revision;
    }
    ctx.edit({ type: "undo", revision });
    return revision;
  },

  /**
   * Discard this branch's changes to these elements (#1335): each goes back to
   * the parent’s version at the branch base (Main or a parent branch). Created on the branch → removed;
   * deleted → back with its original id; edited → the parent’s record. Runs are
   * re-attached to the parts they were connected to on the parent; a connection that
   * can't be put back refuses, naming why. The model server reads the branch base,
   * the host previews it like any result, and it applies through
   * `bim_apply_output` as one step. Refused on Main, for ids on neither side,
   * and for locked elements. Run it alone (no other edits in the script).
   */
  discardChanges(ctx: ScriptContext, spec: BranchDiscardSpec): void {
    const ids = spec?.ids;
    if (!Array.isArray(ids) || ids.length === 0) throw new ScriptBuildError("branches.discardChanges: ids must list at least one element id.");
    if (ids.length > 500) throw new ScriptBuildError(`branches.discardChanges: at most 500 ids in one discard (got ${ids.length}); split the work.`);
    const clean = ids.map((id, i) => validateBranchText(id, `ids[${i}]`, 200));
    const reason = spec.reason !== undefined ? validateBranchText(spec.reason, "Discard reason", 200) : undefined;
    ctx.edit({ type: "discard_branch_changes", ids: [...new Set(clean)], ...(reason ? { reason } : {}) });
  },

  /**
   * Requests creating a new hosted branch (from Main, the current branch, or `from` another branch). It never moves
   * the connection's current branch; work on it by passing `branch` to the tools, or with `checkout`.
   */
  create(ctx: ScriptContext, spec: BranchCreateSpec): void {
    const name = validateBranchText(spec?.name, "Branch name", 80);
    const from = spec.from !== undefined ? validateBranchText(spec.from, "from", 80) : undefined;
    if (spec.fromRevision !== undefined) {
      if (typeof spec.fromRevision !== "number" || !Number.isInteger(spec.fromRevision) || spec.fromRevision < 0) {
        throw new ScriptBuildError("fromRevision must be a non-negative integer.");
      }
    }
    recordBranchAction(ctx, "branches.create", {
      action: "create",
      name,
      ...(from !== undefined ? { from } : {}),
      ...(spec.fromRevision !== undefined ? { fromRevision: spec.fromRevision } : {}),
    });
  },

  /**
   * Requests switching this connection onto an existing open branch (by id or exact name), or `"main"` to return to
   * Main. Calls that name no branch then read there; an apply lands only on the line its preview ran on.
   */
  checkout(ctx: ScriptContext, spec: BranchCheckoutSpec): void {
    const target = validateBranchText(spec?.target, "Checkout target", 80);
    recordBranchAction(ctx, "branches.checkout", { action: "checkout", target });
  },

  /**
   * Requests a merge proposal into the parent branch or Main. Once the parent branch has merged into its own parent
   * (Main), the proposal goes there, compared from where this branch started: the parent's work is already there.
   * The author or owner can refresh a stale open pull request.
   * The person approves each apply; it never applies the merge.
   * Read hosted preview findings in `proposal.check_results`. The checks saved on
   * `branches.current(ctx)?.proposal` may cover an older source revision.
   */
  proposeMerge(ctx: ScriptContext, spec?: BranchProposeMergeSpec): void {
    let summary: string | undefined;
    if (spec?.summary !== undefined) {
      summary = validateBranchText(spec.summary, "Merge summary", 400);
    }
    recordBranchAction(ctx, "branches.proposeMerge", {
      action: "propose_merge",
      ...(summary !== undefined ? { summary } : {}),
    });
  },

  /**
   * Requests pulling the parent's latest changes into the current open branch (#1339): its parent branch, or Main
   * for a branch started from Main. Once the parent has merged into Main, the rebase goes onto Main and the branch
   * then starts from Main (re-parent on merge). `onto: "main"` is for a branch started from Main or one whose parent
   * already merged into Main. The branch approval rule applies.
   */
  rebase(ctx: ScriptContext, spec?: BranchRebaseSpec): void {
    const onto = spec?.onto;
    if (onto !== undefined && onto !== "parent" && onto !== "main") throw new ScriptBuildError('onto must be "parent" or "main".');
    const summary = spec?.summary !== undefined ? validateBranchText(spec.summary, "Rebase summary", 400) : undefined;
    const resolutions = validateResolutions(spec?.resolutions);
    recordBranchAction(ctx, "branches.rebase", {
      action: "rebase",
      ...(onto !== undefined ? { onto } : {}),
      ...(summary !== undefined ? { summary } : {}),
      ...(resolutions && resolutions.length > 0 ? { resolutions } : {}),
    });
  },

  /**
   * Requests merging one hosted branch into another (#1339): `source` (default: the current branch) into `target`.
   * Never into Main (refused: use `branches.proposeMerge`). The preview lists creates, edits, deletes and conflicts,
   * including every element the merge would change that is locked or pinned on the target (`locked_on_target`, with
   * the lock's kind, reason and who locked it), since landing it would be refused. The branch approval rule
   * applies, and each merge lands as one revision on the target. Resolve conflicts with `resolutions` (`ours` = target, `theirs` =
   * source, `custom` = `value`); `ours` on a whole element also keeps the target's copy of one without a conflict.
   */
  mergeInto(ctx: ScriptContext, spec: BranchMergeIntoSpec): void {
    const target = validateBranchText(spec?.target, "Merge target", 80);
    if (target.toLowerCase() === "main") throw new ScriptBuildError(MERGE_INTO_MAIN_SCRIPT_ERROR);
    const source = spec.source !== undefined ? validateBranchText(spec.source, "Merge source", 80) : undefined;
    if (source !== undefined && source.toLowerCase() === "main") {
      throw new ScriptBuildError("Main isn't merged into a branch. Pull Main's changes with branches.rebase(ctx) on the branch instead.");
    }
    if (source !== undefined && source === target) throw new ScriptBuildError("A branch can't be merged into itself. Pick a different target branch.");
    const summary = spec.summary !== undefined ? validateBranchText(spec.summary, "Merge summary", 400) : undefined;
    if (spec.closeSource !== undefined && typeof spec.closeSource !== "boolean") throw new ScriptBuildError("closeSource must be true or false.");
    const resolutions = validateResolutions(spec.resolutions);
    recordBranchAction(ctx, "branches.mergeInto", {
      action: "merge_into",
      target,
      ...(source !== undefined ? { source } : {}),
      ...(summary !== undefined ? { summary } : {}),
      ...(resolutions && resolutions.length > 0 ? { resolutions } : {}),
      ...(spec.closeSource ? { closeSource: true } : {}),
    });
  },

  /** Requests pulling/rebasing Main's latest changes into the current open hosted branch, optionally supplying explicit conflict resolutions (`ours` = Main, `theirs` = branch, `custom`). Kept as an alias of `branches.rebase(ctx)`: on a branch started from another branch it pulls from that parent. */
  rebaseFromMain(ctx: ScriptContext, spec?: BranchRebaseFromMainSpec): void {
    let summary: string | undefined;
    if (spec?.summary !== undefined) {
      summary = validateBranchText(spec.summary, "Rebase summary", 400);
    }
    let resolutions: BranchRebaseResolution[] | undefined;
    if (spec?.resolutions !== undefined) {
      if (!Array.isArray(spec.resolutions)) {
        throw new ScriptBuildError("resolutions must be an array of { elementId, field?, choose, value? }.");
      }
      if (spec.resolutions.length > 500) {
        throw new ScriptBuildError(`resolutions supports at most 500 entries (got ${spec.resolutions.length}).`);
      }
      resolutions = spec.resolutions.map((entry, idx) => {
        if (!entry || typeof entry !== "object") {
          throw new ScriptBuildError(`resolutions[${idx}] must be an object.`);
        }
        const elementId = validateBranchText(entry.elementId, `resolutions[${idx}].elementId`, 200);
        const field = entry.field !== undefined ? validateBranchText(entry.field, `resolutions[${idx}].field`, 200) : undefined;
        if (entry.choose !== "ours" && entry.choose !== "theirs" && entry.choose !== "custom") {
          throw new ScriptBuildError(`resolutions[${idx}].choose must be "ours", "theirs", or "custom".`);
        }
        return {
          elementId,
          ...(field !== undefined ? { field } : {}),
          choose: entry.choose,
          ...(entry.value !== undefined ? { value: entry.value } : {}),
        };
      });
    }
    recordBranchAction(ctx, "branches.rebaseFromMain", {
      action: "rebase_from_main",
      ...(summary !== undefined ? { summary } : {}),
      ...(resolutions && resolutions.length > 0 ? { resolutions } : {}),
    });
  },

  /**
   * The branch approval rule in force (#1402), read on Main: `"none"` lets
   * agent edits on branches land without a per-step approval, `"each_step"` (default)
   * asks a person for each. Main always asks. On a branch this reads the
   * value Main had when the branch started; previews say the rule in force.
   */
  approvals(ctx: ScriptContext): BranchApprovals {
    return onWorkingIfAny(ctx, (model) => branchApprovalsOf(model.settings)) ?? branchApprovalsOf(undefined);
  },

  /**
   * Main's owner only (a model manager): turn per-step approval on branches
   * on (default `"each_step"`) or off (`"none"`) for all eligible development branches. Run it
   * on Main; a person approves it, it lands as one revision in Main's
   * history, and anyone else is refused by the model server. No-op when the
   * rule is already `approvals`. Sign-offs and locks, library writes, file
   * exports, proposing a merge and closing a branch ask every time
   * whatever the rule.
   */
  setApprovals(ctx: ScriptContext, spec: BranchApprovalsSpec): void {
    const approvals = spec?.approvals;
    if (approvals !== "each_step" && approvals !== "none") {
      throw new ScriptBuildError('branches.setApprovals: approvals must be "each_step" (ask at each step) or "none" (no per-step approval on branches).');
    }
    if (workingSlice(ctx, "branches.setApprovals")?.branch) {
      throw new ScriptBuildError('branches.setApprovals: the rule is set on Main. Run this script with branch: "main".');
    }
    const current = branches.approvals(ctx);
    if (current === approvals) return;
    ctx.edit({ type: "set_branch_approvals", approvals, expected: current });
  },

  /**
   * Requests closing a hosted branch (by id, composite id or exact name). A closed branch keeps its
   * history and becomes read-only; closing is never a delete. Main, merged or already-closed branches,
   * and branches the person may not edit, are refused. A person approves every close.
   */
  close(ctx: ScriptContext, spec: BranchCloseSpec): void {
    const target = validateBranchText(spec?.target, "Close target", 200);
    if (target.toLowerCase() === "main") {
      throw new ScriptBuildError("Main can't be closed. Name the branch to close (its id or exact name); see branches.list(ctx).");
    }
    let reason: string | undefined;
    if (spec.reason !== undefined) {
      reason = validateBranchText(spec.reason, "Close reason", 400);
    }
    recordBranchAction(ctx, "branches.close", {
      action: "close",
      target,
      ...(reason !== undefined ? { reason } : {}),
    });
  },
};

/** The history `reads.undo` gave this run, or a build error saying what to declare. */
function undoRead(ctx: ScriptContext, helper: string): Extract<ScriptUndoHistory, { readonly history: unknown }> {
  const slice = workingSlice(ctx, helper);
  if (slice?.reads.undo === undefined) throw new ScriptBuildError(`${helper}: declare reads: { undo: true } so the host reads this branch's recent history.`);
  // An older host reads no history: nothing of yours is in it (an undo step then says so in words).
  const read = slice.undo ?? { actorId: "", history: [] };
  if ("refused" in read) throw new ScriptBuildError(`${helper}: ${read.refused}`);
  return read;
}
