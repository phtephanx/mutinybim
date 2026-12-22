// SPDX-License-Identifier: Apache-2.0
//
// Which LLM drove a run, from the receipts bim-ai wrote for every call. The record stays off the kernel and off the
// changeset: it travels with each bim_apply_output call in the MCP request's `_meta` (the slot every host decision
// already receives as `extra`), and in the run's own result. Nothing in the stored model format changes.

import { isObject } from "./record";
import type { Receipt } from "@permitzip/bim-ai";

/** The `_meta` key a bim_apply_output call carries its AgentRun under. */
export const AGENT_RUN_META_KEY = "mutinybim/agent-run";

export interface AgentRunTokens {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly reasoning: number;
  /** input + output (cache and reasoning tokens are inside those). */
  readonly total: number;
}

export interface AgentRunCost {
  /** USD for the run so far, or null when any call has no known price. */
  readonly usd: number | null;
  /** Where the figure came from: one source for every call, "mixed", or "unknown" when a call has no price. */
  readonly source: "endpoint" | "price-table" | "mixed" | "unknown";
  /** Calls with no known price. */
  readonly unpricedCalls: number;
}

/**
 * One agent run's provenance: which endpoint and LLM answered, and what the run has used so far. Shown next to an
 * apply (an approval card, a review queue); never inside the building model.
 */
export interface AgentRun {
  /** The run (also the agent's runId on the model server, when the host uses it). */
  readonly runId: string;
  readonly agentName: string;
  /** The endpoint of the latest answered call: the one whose answer asked for this step. */
  readonly endpointId: string | null;
  /** What the vendor said answered (not what was asked for); null when it did not say. */
  readonly llmModel: string | null;
  /** The id that was asked for on the wire. */
  readonly upstreamId: string | null;
  readonly aiVendor: string | null;
  readonly profile: { readonly id: string; readonly version: string } | null;
  /** Answered calls so far. */
  readonly calls: number;
  readonly tokens: AgentRunTokens;
  readonly cost: AgentRunCost;
  /**
   * True only when MutinyBIM made every LLM call itself and these figures come from its own receipts. A record an
   * outside client sends about itself is a claim, and a host reads it as unverified (`agentRunOf`).
   */
  readonly verified: boolean;
}

/** The AgentRun for a run so far, from its receipts (calls that failed are not counted). */
export function agentRunFrom(receipts: readonly Receipt[], who: { readonly runId: string; readonly agentName: string }): AgentRun {
  const ok = receipts.filter((r) => r.outcome === "ok");
  const last = ok.at(-1);
  const sum = (pick: (r: Receipt) => number | null) => ok.reduce((n, r) => n + (pick(r) ?? 0), 0);
  const input = sum((r) => r.usage.inputTokens);
  const output = sum((r) => r.usage.outputTokens);
  const unpriced = ok.filter((r) => r.cost.usd === null).length;
  const sources = new Set(ok.flatMap((r) => (r.cost.usd === null ? [] : [r.cost.source])));
  const usd = ok.reduce((n, r) => n + (r.cost.usd ?? 0), 0);
  const cost: AgentRunCost = unpriced > 0 || ok.length === 0
    ? { usd: null, source: "unknown", unpricedCalls: unpriced }
    : { usd: Math.round(usd * 1e6) / 1e6, source: sources.size === 1 ? ([...sources][0] as "endpoint" | "price-table") : "mixed", unpricedCalls: 0 };
  return {
    runId: who.runId,
    agentName: who.agentName,
    endpointId: last?.endpointId ?? null,
    llmModel: last?.llmModel ?? null,
    upstreamId: last?.upstreamId ?? null,
    aiVendor: last?.aiVendor ?? null,
    profile: last ? { id: last.profile.id, version: last.profile.version } : null,
    calls: ok.length,
    tokens: {
      input, output,
      cacheRead: sum((r) => r.usage.cacheReadTokens),
      cacheWrite: sum((r) => r.usage.cacheWriteTokens),
      reasoning: sum((r) => r.usage.reasoningTokens),
      total: input + output,
    },
    cost,
    verified: true,
  };
}

const isCount = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

/** External clients can send partial metadata. Check nested fields before
 * exposing a receipt to the approval gate or displaying its costs. */
function isAgentRun(run: unknown): run is AgentRun {
  if (!isObject(run) || typeof run.runId !== "string" || typeof run.agentName !== "string") return false;
  const { profile, tokens, cost } = run;
  return [run.endpointId, run.llmModel, run.upstreamId, run.aiVendor].every(v => v === null || typeof v === "string")
    && (profile === null || (isObject(profile) && typeof profile.id === "string" && typeof profile.version === "string"))
    && isCount(run.calls) && typeof run.verified === "boolean"
    && isObject(tokens) && [tokens.input, tokens.output, tokens.cacheRead, tokens.cacheWrite, tokens.reasoning, tokens.total].every(isCount)
    && isObject(cost) && isCount(cost.unpricedCalls)
    && (cost.usd === null || (typeof cost.usd === "number" && Number.isFinite(cost.usd) && cost.usd >= 0))
    && (cost.source === "endpoint" || cost.source === "price-table" || cost.source === "mixed" || cost.source === "unknown");
}

/**
 * The AgentRun a tool call carries in its request `_meta`, for a host's approval gate or ledger. `trusted` is the
 * host's own word that the caller is its in-process agent; anything else is a client's claim about itself, so it is
 * returned with `verified: false`.
 */
export function agentRunOf(extra: unknown, options: { readonly trusted: boolean }): AgentRun | null {
  const meta = isObject(extra) && isObject(extra._meta) ? extra._meta : undefined;
  const run = meta?.[AGENT_RUN_META_KEY];
  if (!isAgentRun(run)) return null;
  return { ...run, verified: options.trusted && run.verified === true };
}
