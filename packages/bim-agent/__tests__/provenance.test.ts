/**
 * @jest-environment node
 */
// SPDX-License-Identifier: Apache-2.0

import type { Receipt } from "@permitzip/bim-ai";
import { AGENT_RUN_META_KEY, agentRunFrom, agentRunOf, createAgentRunState } from "../src";

function receipt(over: Partial<Receipt> = {}): Receipt {
  return {
    id: "r", at: "2026-12-14T10:00:00.000Z", endedAt: "2026-12-14T10:00:01.000Z", ms: 1000, outcome: "ok", errorKind: null,
    endpointId: "ep", aiVendor: "vendor", dialect: "openai-chat", upstreamId: "asked", llmModel: "answered",
    profile: { id: "openai-compatible/*", version: "1" }, task: "script", finish: "stop",
    usage: { inputTokens: 100, outputTokens: 10, cacheReadTokens: 40, cacheWriteTokens: null, reasoningTokens: 5 },
    cost: { usd: 0.001, source: "price-table", priceAsOf: "2026-12-01" }, shaped: [], attempts: [], requestId: null, tag: null,
    ...over,
  };
}

const who = { runId: "run-1", agentName: "agent" };

describe("agentRunFrom", () => {
  it("adds up answered calls and names the latest endpoint and model", () => {
    const run = agentRunFrom([receipt(), receipt({ endpointId: "ep2", llmModel: "m2", cost: { usd: 0.002, source: "price-table" } }),
      receipt({ outcome: "error", errorKind: "rate_limit", usage: { inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, reasoningTokens: null }, cost: { usd: null, source: "unknown" } })], who);
    expect(run).toEqual({
      runId: "run-1", agentName: "agent", endpointId: "ep2", llmModel: "m2", upstreamId: "asked", aiVendor: "vendor",
      profile: { id: "openai-compatible/*", version: "1" }, calls: 2,
      tokens: { input: 200, output: 20, cacheRead: 80, cacheWrite: 0, reasoning: 10, total: 220 },
      cost: { usd: 0.003, source: "price-table", unpricedCalls: 0 }, verified: true,
    });
  });

  it("says unknown, not a partial sum, when any call has no price, and mixed when the sources differ", () => {
    expect(agentRunFrom([receipt(), receipt({ cost: { usd: null, source: "unknown" } })], who).cost).toEqual({ usd: null, source: "unknown", unpricedCalls: 1 });
    expect(agentRunFrom([receipt(), receipt({ cost: { usd: 0.5, source: "endpoint" } })], who).cost).toEqual({ usd: 0.501, source: "mixed", unpricedCalls: 0 });
    expect(agentRunFrom([], who)).toMatchObject({ calls: 0, endpointId: null, llmModel: null, cost: { usd: null, source: "unknown" } });
  });
});

describe("agentRunOf", () => {
  const run = agentRunFrom([receipt()], who);
  it("rejects incomplete or malformed provenance before the approval gate", () => {
    for (const record of [who, { ...run, tokens: null }, { ...run, cost: { ...run.cost, usd: "free" } }, { ...run, verified: "true" }]) {
      expect(agentRunOf({ _meta: { [AGENT_RUN_META_KEY]: record } }, { trusted: true })).toBeNull();
    }
  });
  it("reads the record from a tool call's _meta, verified only for the host's own agent", () => {
    const extra = { _meta: { [AGENT_RUN_META_KEY]: run } };
    expect(agentRunOf(extra, { trusted: true })).toEqual(run);
    expect(agentRunOf(extra, { trusted: false })).toEqual({ ...run, verified: false });
    expect(agentRunOf({}, { trusted: true })).toBeNull();
    expect(agentRunOf({ _meta: { [AGENT_RUN_META_KEY]: { runId: 1 } } }, { trusted: true })).toBeNull();
  });
});

describe("createAgentRunState", () => {
  it("follows a script sent once and patched by id, and refuses an ambiguous patch", () => {
    const state = createAgentRunState({ runId: "r" });
    state.rememberScript("scr_1", { source: "const a = 1; const b = 2;" });
    expect(state.scriptFor({ source: "x" })).toEqual({ source: "x" });
    expect(state.scriptFor({ id: "scr_1" }, { n: 2 })).toEqual({ source: "const a = 1; const b = 2;", values: { n: 2 } });
    expect(state.scriptFor({ id: "scr_1", replace: [{ old: "a = 1", new: "a = 3" }] })).toEqual({ source: "const a = 3; const b = 2;" });
    expect(state.scriptFor({ id: "scr_1", replace: [{ old: "const", new: "let" }] })).toBeNull();
    expect(state.scriptFor({ id: "scr_unknown" })).toBeNull();
    expect(state.scriptFor("nope")).toBeNull();
  });
});
