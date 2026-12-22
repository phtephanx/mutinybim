// SPDX-License-Identifier: Apache-2.0
//
// Who says yes before an agent's edit lands. The agent never answers for itself:
//
// - `askPerson` (the default): the person at the screen is asked about each apply. With nobody to ask, nothing lands.
// - `checksGated`: a trusted mode for unattended runs. The exact apply is first rehearsed on a copy of the current
//   model, and it lands only if MutinyBIM's own verdict on what the rehearsal landed is "verified". The verdict comes
//   from bim_apply_output's `verification` field; a MutinyBIM build that does not report one gets no auto-apply.
//   Script edits that export files always ask a person, as `--approve auto` does.
//
// The decision is taken inside bim-mcp's approval gate (`agentApprovalGate`), after the tool has re-run and re-checked
// the preview, on the same proposal a person's approval card shows.

import { proposalLines, type ApprovalDecision, type ApprovalGate, type ApprovalProposal } from "@permitzip/bim-mcp";
import { agentRunOf, type AgentRun } from "./provenance";
import type { AgentRunState } from "./state";

/** The script an apply lands, as the agent sent it to bim_run_script. */
export interface AgentScript {
  readonly source: string;
  readonly values?: Readonly<Record<string, string | number | boolean>>;
}

/** What an approval sees: the tool's proposal, the script behind it, the run's provenance, the MCP request. */
export interface ApplyReview {
  readonly proposal: ApprovalProposal;
  /** null when the agent's script for this apply is not known (an apply by id the run did not preview). */
  readonly script: AgentScript | null;
  readonly agentRun: AgentRun | null;
  /** The tool call's MCP request extra (the host's own reads go through it). */
  readonly extra: unknown;
}

export type AgentDecision =
  | { readonly approved: true; readonly by: string; readonly note?: string }
  | { readonly approved: false; readonly message: string };

export interface AgentApproval {
  /** "ask", "checks", or a host's own mode. */
  readonly mode: string;
  decide(review: ApplyReview): Promise<AgentDecision>;
}

/** How a host asks the person at the screen. "unavailable": nobody can be asked (no terminal, a CI job). */
export type PersonAsker = (question: string) => Promise<"yes" | "no" | "unavailable">;

export const NOBODY_TO_ASK =
  "Not applied: nobody was here to approve it, and an agent never approves its own edits. Run it where you can answer, or use --approve checks to let MutinyBIM's checks decide.";
export const DECLINED = "Not applied: you declined it. Nothing changed.";

/** The question a person reads before an agent's edit lands. */
export function approvalQuestion(review: ApplyReview): string {
  const p = review.proposal;
  const run = review.agentRun;
  const who = run ? `${run.agentName} (${run.llmModel ?? run.upstreamId ?? "an LLM"} via ${run.endpointId ?? "an AI endpoint"})` : "The agent";
  // What it does comes from the tool's own reading of the staged steps and the model diff, not from the agent.
  const [, ...rest] = proposalLines(p);
  const lines = [
    `${who} wants to apply to ${p.modelId ?? p.projectId}: ${p.summary}`,
    ...rest.map((line) => (line.startsWith("  ") ? `  ${line}` : `  - ${line}`)),
  ];
  return `${lines.join("\n")}\nApply it?`;
}

/** The default: ask the person about every apply; with no way to ask, refuse. */
export function askPerson(ask?: PersonAsker): AgentApproval {
  return {
    mode: "ask",
    async decide(review) {
      if (!ask) return { approved: false, message: NOBODY_TO_ASK };
      const answer = await ask(approvalQuestion(review));
      if (answer === "yes") return { approved: true, by: "person" };
      return { approved: false, message: answer === "no" ? DECLINED : NOBODY_TO_ASK };
    },
  };
}

/** MutinyBIM's verdict on what an apply landed, as bim_apply_output reports it (feat: apply verifies what landed). */
export interface ApplyVerification {
  readonly verdict: string;
  readonly summary?: string;
  readonly reasons?: readonly string[];
}

/** The `verification` of a bim_apply_output answer, or null when the answer has none. */
export function verificationOf(body: Record<string, unknown> | null | undefined): ApplyVerification | null {
  const v = body?.verification;
  if (typeof v !== "object" || v === null || typeof (v as { verdict?: unknown }).verdict !== "string") return null;
  return v as ApplyVerification;
}

/** What a rehearsal of an apply reports: the rehearsal's own bim_apply_output answer, or why there is none. */
export type Rehearsal =
  | { readonly applied: Record<string, unknown> }
  | { readonly failed: string };

/** Lands an apply on a throwaway copy of the current model and returns what bim_apply_output said there. */
export interface ApplyRehearsal {
  rehearse(review: ApplyReview): Promise<Rehearsal>;
}

export const NO_VERIFICATION =
  "Not applied: this MutinyBIM build doesn't report what an apply actually landed (no `verification` in bim_apply_output), so checks mode can't approve on its own. Use --approve ask, or update MutinyBIM.";
export const EXPORTS_ASK = "Not applied: this edit also exports files, and exports always need a person's yes. Use --approve ask.";
export const UNKNOWN_SCRIPT = "Not applied: checks mode can only rehearse a script this run previewed. Preview it with bim_run_script, then apply.";

/**
 * The trusted mode: rehearse the apply on a copy of the current model; land it only when the rehearsal's own
 * verification verdict is "verified". Every other answer (no verdict, "verified with new findings", "mismatch", a
 * rehearsal that did not save) refuses, in words the agent passes on.
 */
export function checksGated(rehearsal: ApplyRehearsal): AgentApproval {
  return {
    mode: "checks",
    async decide(review) {
      if (review.proposal.exportDetails?.length) return { approved: false, message: EXPORTS_ASK };
      if (!review.script) return { approved: false, message: UNKNOWN_SCRIPT };
      let result: Rehearsal;
      try {
        result = await rehearsal.rehearse(review);
      } catch (err) {
        return { approved: false, message: `Not applied: rehearsing it on a copy of the model failed (${err instanceof Error ? err.message : String(err)}). Nothing changed.` };
      }
      if ("failed" in result) return { approved: false, message: `Not applied: rehearsing it on a copy of the model didn't save (${result.failed}). Nothing changed.` };
      if (result.applied.status !== "saved") {
        return { approved: false, message: `Not applied: on a copy of the model the apply answered "${String(result.applied.status)}"${typeof result.applied.message === "string" ? `: ${result.applied.message}` : ""}. Nothing changed.` };
      }
      const v = verificationOf(result.applied);
      if (!v) return { approved: false, message: NO_VERIFICATION };
      if (v.verdict !== "verified") {
        const why = [v.summary, ...(v.reasons ?? [])].filter(Boolean).join("; ");
        return { approved: false, message: `Not applied: MutinyBIM's check of a rehearsal says "${v.verdict}"${why ? ` (${why})` : ""}. Fix the script and preview it again. Nothing changed.` };
      }
      return { approved: true, by: "checks", note: v.summary ?? "verified" };
    },
  };
}

/**
 * bim-mcp's approval gate for a host whose agent is this run: each apply's proposal goes to `approval`, with the
 * script the run previewed and the AgentRun the call carries in `_meta` (trusted: it is this process's own agent).
 * The host decided (mode "host_decided"): the tool never asks through MCP elicitation on top.
 */
export function agentApprovalGate(approval: AgentApproval, state: AgentRunState): ApprovalGate {
  return {
    mode: "host_decided",
    pinBaseRevision: true,
    async decide(extra, proposal): Promise<ApprovalDecision> {
      const review: ApplyReview = {
        proposal,
        script: state.pendingScript(),
        agentRun: agentRunOf(extra, { trusted: true }),
        extra,
      };
      let decision: AgentDecision;
      try {
        decision = await approval.decide(review);
      } catch (err) {
        decision = { approved: false, message: `Not applied: the approval step failed (${err instanceof Error ? err.message : String(err)}). Nothing changed.` };
      }
      state.recordDecision(approval.mode, decision);
      return decision.approved ? { approved: true, by: decision.by } : { approved: false, message: decision.message };
    },
  };
}
