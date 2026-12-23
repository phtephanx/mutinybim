/**
 * The approval hook: a person decides every edit and every library save
 * before it lands. A gated tool first re-runs and re-checks what was
 * previewed, then asks the gate, and lands only on yes.
 *
 * Three gates ship:
 *
 * - `hostDecidedApproval`: the host's own agent harness asked the person
 *   before the call reached the tool (an Approve card backed by a durable
 *   ledger, or the MCP client's own confirmation). The tool never records
 *   or invents approval state itself.
 * - `elicitationApproval`: the tool server asks the person directly through
 *   MCP elicitation, which the client shows to the person and the agent
 *   cannot answer. A client without elicitation is refused in words.
 * - `autoApproval`: yes in a local demo on your own computer only
 *   (`--approve auto`). File exports, branch rule changes and coverage confirmations still ask.
 */

import { parseBranchModelId } from "@permitzip/bim-kernel";
import { CONSEQUENCES_HEADING, consequenceLines, type ApplyConsequences } from "@permitzip/bim-script";

/** Bounded linework for an exact, checked edit. Coordinates are normalized for the review canvas. */
export interface ScriptApprovalPlan {
  readonly panels: readonly {
    readonly level: string;
    readonly before: string;
    readonly after: string;
    readonly unchanged: string;
    /** Inverse canvas transform for a feedback pin. Not rendered or sent to browser clients. */
    readonly worldBasis?: { readonly centerXmm: number; readonly centerYmm: number; readonly mmPerUnit: number };
  }[];
  readonly omitted: number;
}

export interface ApprovalProposal {
  readonly tool: string;
  readonly projectId: string;
  readonly modelId?: string;
  /** One line the person reads: what lands and where. */
  readonly summary: string;
  readonly tier: "session_allowed" | "ask_every_time";
  readonly reasons?: readonly string[];
  /** Checked action identity for hosts that persist an approval for a later retry. */
  readonly outputEvidence?: {
    readonly baseRevision: number;
    readonly previewHash: string;
    readonly outputHash: string;
  };
  /** File effects for the person's confirmation, never download URLs or file paths. */
  readonly exportDetails?: readonly string[];
  /** Optional visual evidence from the checked base and result, never supplied by the script. */
  readonly planReview?: ScriptApprovalPlan;
  /** Binds a deferred approval to the same pinned preview, even when two previews have the same title and counts. */
  readonly previewBinding?: string;
  /** Existing approval gate retry binding for an exact, staged model action. */
  readonly reviewedActionReceipt?: string;
  /** Publication to a shared review requires the signed-in person's confirmation on the host. */
  readonly pullComment?: true;
  /**
   * The ids this result changes and the ids its script read explicitly (at
   * most MAX_TOUCHED_IDS; absent when there are more). A host that keeps an
   * approval waiting compares them with what landed since
   * `outputEvidence.baseRevision` to tell a disjoint later change (still
   * approvable) from a conflicting one.
   */
  readonly touchedIds?: readonly string[];
  /** Set when the model moved past the previewed revision and the same output re-checked cleanly on this later head. */
  readonly rebasedOnto?: number;
  /**
   * Set when the model's branch approval rule lets this result land without
   * a per-step approval (#1402): an ordinary result on a branch, never Main,
   * and Main's owner has allowed unattended work. A gate lands it
   * without asking (`by: "branch_rule"`) after its own access checks; a gate
   * may still ask.
   */
  readonly branchRule?: BranchRuleGrant;
  /** Changing future approval requirements always needs explicit consent, even in a local demo. */
  readonly changesBranchApprovals?: true;
  /**
   * What the apply really does, by consequence family (deletes, exports,
   * sign-offs, geometry, properties, creates), with a bounded before → after
   * sample. Computed by the tool from the staged steps and the checked model
   * diff, never from the agent's words. Every gate shows it (`proposalLines`).
   */
  readonly consequences?: ApplyConsequences;
  /** Setting, removing or granting an exception to a confirmed project target. */
  readonly changesCoverage?: true;
}

/**
 * The lines a person reads before saying yes: the summary, the reasons it
 * asks, the consequences by family and the files it exports. Every gate that
 * asks in words (the MCP approval box, a CLI, a hosted page) reads these.
 */
export function proposalLines(proposal: ApprovalProposal, extra: readonly string[] = []): string[] {
  // With consequences, each exported file is described under their export heading; without, the export lines stand alone.
  const fileLines = proposal.exportDetails ?? [];
  const exportsShown = proposal.consequences?.exportsFiles === true;
  // The agent's description first, marked as such in the summary; what the apply really does directly under it.
  return [
    proposal.summary,
    ...(proposal.consequences ? [CONSEQUENCES_HEADING, ...consequenceLines(proposal.consequences, { fileLines })] : []),
    ...(proposal.reasons ?? []),
    ...extra,
    ...(exportsShown ? [] : fileLines),
  ];
}

/** What lets a branch result land without asking: the branch, and the rule read from Main at apply time. */
export interface BranchRuleGrant {
  readonly projectId: string;
  readonly baseModelId: string;
  readonly branchId: string;
  readonly approvals: "none";
}

/** Both hosted and local gates require a grant for this exact branch and project. */
export function branchRuleApplies(proposal: ApprovalProposal): boolean {
  const grant = proposal.branchRule;
  const on = proposal.modelId ? parseBranchModelId(proposal.modelId) : null;
  return !!on && grant?.approvals === "none" && grant.projectId === proposal.projectId &&
    grant.baseModelId === on.baseModelId && grant.branchId === on.branchId &&
    !proposal.changesBranchApprovals && !proposal.changesCoverage && !proposal.pullComment && !proposal.reviewedActionReceipt && !proposal.exportDetails?.length;
}

/** Said on a result that landed under the branch rule. */
export const BRANCH_RULE_NOTE = "Landed without a per-step approval: the model owner enabled unattended work on eligible development branches with branches.setApprovals. Main still asks.";

/** Touched ids an approval carries at most; past this a host treats any later change as stale. */
export const MAX_TOUCHED_IDS = 5000;

/** Human feedback about the exact output they returned without approval. An optional pin gives the plan review coordinates and its approximate point in model millimetres. */
export interface ScriptReviewFeedback {
  readonly approval_id: string;
  readonly model_id: string;
  readonly base_revision: number;
  readonly note: string;
  readonly pin?: { readonly panel: number; readonly level: string; readonly x: number; readonly y: number; readonly model_mm?: { readonly x: number; readonly y: number } };
}

export type ApprovalDecision = { readonly approved: true; readonly by: string } | {
  readonly approved: false;
  readonly message: string;
  /** Only an explicit no from the reviewer. An expired grant, a pending request or an unavailable client is not a decline. */
  readonly declined?: true;
  /** Nobody answered, and nobody can any more: the model changed what this preview touches while it waited. */
  readonly outdated?: true;
  readonly reviewFeedback?: ScriptReviewFeedback;
};

/** What the tool server can do to reach the person during a call. */
export interface ApprovalIo {
  /** Ask the person yes or no through the client; "unsupported" when the client can't ask. */
  confirm(message: string): Promise<"approved" | "declined" | "unsupported">;
  /**
   * Present inside `bim_apply_output`, which answers `pending` in time while
   * the person decides and carries on. A gate names where the person approves
   * (a link), and may keep waiting for as long as its approval stays open:
   * the agent reads the outcome by sending the same call again.
   */
  waiting?(where: { readonly url?: string; readonly message: string }): void;
  /** Inside `bim_apply_output`: true once the call answered pending, so a gate may wait past its in-call wait. */
  answeredPending?(): boolean;
}

export interface ApprovalGate {
  /** Shown in the server's description of itself. */
  readonly mode: "host_decided" | "elicitation" | "auto";
  /** When true, approvals are bound to the exact previewed base_revision (e.g. deferred retry approvals), so advancing HEAD returns stale_preview instead of rebasing disjoint previews. */
  readonly pinBaseRevision?: boolean;
  /**
   * With pinBaseRevision: a pinned script result whose model moved on still
   * lands when it is the same work (#1401): the script re-runs at the new
   * head, makes the same output, passes the checks and touches nothing that
   * changed since the preview. The approval stays bound to the previewed
   * revision (`outputEvidence.baseRevision`) and says `rebasedOnto`. Any
   * overlap is still stale_preview, with the conflicting ids.
   */
  readonly rebaseUnchangedOutput?: boolean;
  decide(extra: unknown, proposal: ApprovalProposal, io: ApprovalIo): Promise<ApprovalDecision>;
}

export const hostDecidedApproval: ApprovalGate = {
  mode: "host_decided",
  async decide() {
    return { approved: true, by: "host" };
  },
};

export const ELICITATION_UNSUPPORTED =
  "Not applied: your agent client can't ask you to approve this change (it doesn't support MCP elicitation). Use a client that does, or restart the server with --approve auto for a local demo where every change lands without asking.";

export function elicitationApproval(): ApprovalGate {
  return {
    mode: "elicitation",
    async decide(_extra, proposal, io) {
      if (branchRuleApplies(proposal)) return { approved: true, by: "branch_rule" };
      const rebased = proposal.rebasedOnto !== undefined && proposal.outputEvidence ? [rebasedWords(proposal.outputEvidence.baseRevision, proposal.rebasedOnto)] : [];
      const lines = proposalLines(proposal, rebased).join("\n");
      let answer: Awaited<ReturnType<ApprovalIo["confirm"]>>;
      try {
        io.waiting?.({ message: "Waiting for the person to approve it in the agent client's approval box." });
        answer = await io.confirm(`MutinyBIM wants to ${lines}\nApprove?`);
      } catch (err) {
        console.error("[bim-mcp] asking the person to approve failed", { tool: proposal.tool, err });
        return { approved: false, message: `Not applied: asking you to approve failed (${err instanceof Error ? err.message : String(err)}). Nothing changed.` };
      }
      if (answer === "approved") return { approved: true, by: "person" };
      if (answer === "unsupported" && proposal.changesCoverage) return {
        approved: false, message: "Floor finish coverage changes require explicit approval. Use an agent client with MCP elicitation. Nothing changed.",
      };
      if (answer === "unsupported") return { approved: false, message: proposal.exportDetails?.length
        ? "Not applied: exporting files from a script with changes requires explicit approval. Use an agent client with MCP elicitation. Nothing changed."
        : ELICITATION_UNSUPPORTED };
      return { approved: false, declined: true, message: "Not applied: you declined it. Nothing changed." };
    },
  };
}

/** What a person reads when a waiting change was re-checked on a later head (#1401). */
export function rebasedWords(previewed: number, onto: number): string {
  return `Rebased onto Rev ${onto}: the changes since the previewed Rev ${previewed} touch nothing this change touches or reads, and the script makes the same output there.`;
}

export const AUTO_APPROVAL_NOTE = "Landed without asking: this server runs with --approve auto (a local demo).";

export const autoApproval: ApprovalGate = {
  mode: "auto",
  async decide() {
    return { approved: true, by: "auto" };
  },
};

/** What one apply does that decides its gate. */
export interface GateCall {
  readonly exportsFiles: boolean;
  /** The result changes the model's branch approval rule (#1402). */
  readonly changesBranchApprovals?: boolean;
  readonly changesCoverage?: boolean;
}

/**
 * The gate that decides one apply. `--approve auto` lands changes without
 * asking, except file exports, branch rule changes and coverage confirmations.
 * These ask the person. The apply asks this gate and the preview
 * reports it (`approvalAsks`), so the two can't disagree.
 */
export function gateFor(gate: ApprovalGate, call: GateCall): ApprovalGate {
  return (call.exportsFiles || call.changesBranchApprovals || call.changesCoverage) && gate.mode === "auto" ? elicitationApproval() : gate;
}

/**
 * What this server does when the result is applied, whatever its risk tier
 * (`ApprovalProposal.tier`, the preview's `approval`) says:
 *
 * - `every_time`: this server asks the person on every apply.
 * - `host_decides`: the host's own approval step decides; only a
 *   `session_allowed` result may ride its "Approve for this session".
 * - `not_asked`: `--approve auto`, a local demo; it lands without asking.
 */
export type ApprovalAsks = "every_time" | "host_decides" | "not_asked";

export function approvalAsks(gate: ApprovalGate, call: GateCall): ApprovalAsks {
  const mode = gateFor(gate, call).mode;
  switch (mode) {
    case "elicitation": return "every_time";
    case "host_decided": return "host_decides";
    case "auto": return "not_asked";
    default: {
      // A new gate mode must say here what it asks, so a preview never guesses.
      const unknown: never = mode;
      throw new Error(`No approval_asks for gate mode ${String(unknown)}.`);
    }
  }
}

const APPROVE_SCHEMA = { type: "object" as const, properties: { approve: { type: "boolean" as const, title: "Approve", description: "Land this change" } }, required: ["approve"] };

/**
 * How a tool reaches the person from inside a call when it has only the
 * request (MCP elicitation over the request's own channel). A client that
 * can't ask answers "unsupported".
 */
export function approvalIoFromRequest(extra: unknown): ApprovalIo {
  return {
    async confirm(message) {
      const send = typeof extra === "object" && extra !== null && "sendRequest" in extra ? (extra as { sendRequest: unknown }).sendRequest : undefined;
      if (typeof send !== "function") return "unsupported";
      const { ElicitResultSchema } = await import("@modelcontextprotocol/sdk/types.js");
      try {
        const answer = await (send as (r: unknown, s: typeof ElicitResultSchema) => Promise<{ action: string; content?: Record<string, unknown> }>)({ method: "elicitation/create", params: { message, requestedSchema: APPROVE_SCHEMA } }, ElicitResultSchema);
        return answer.action === "accept" && answer.content?.approve === true ? "approved" : "declined";
      } catch (err) {
        if (err instanceof Error && /elicitation/i.test(err.message)) return "unsupported";
        throw err;
      }
    },
  };
}
