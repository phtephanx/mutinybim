// SPDX-License-Identifier: Apache-2.0
//
// The client: retry and no-retry rules, stream vs complete retries,
// locked single-endpoint mode, router fallback, budgets, data policy and receipts. Recorded replies only.

import {
  createAiClient, createRouter, findProfile, LlmError, type AiEndpoint, type LlmEvent, type LlmProfile, type LlmRequest, type Receipt,
} from "../src";
import { chatSse, chatText, endpoint, fakeFetch, resolveSecret, type Answer } from "./fixtures";

const ASK: LlmRequest = { messages: [{ role: "user", parts: [{ type: "text", text: "task" }] }], system: "sys" };

const PROXY: AiEndpoint = endpoint({ id: "proxy", stack: "litellm", baseUrl: "http://localhost:4000/v1/", locked: true,
  models: { claude: { upstreamId: "anthropic/claude-opus-5-5" }, flash: { upstreamId: "gemini/gemini-3-flash" } } });

/** Host-supplied profiles for a locked single-endpoint LiteLLM-style proxy: Claude with cache marks, Gemini without. */
const GENERIC = findProfile("openai-compatible", "*");
const PROXY_PROFILES: LlmProfile[] = [
  { ...GENERIC, id: "litellm/claude-opus-5-5", stack: "litellm", model: "claude-opus-5-5", label: "Claude via a proxy", family: "claude",
    contextWindow: 200_000, maxOutputTokens: 32_000, maxTokensParam: "max_completion_tokens", cache: "breakpoints",
    effort: { param: "reasoning_effort", allowed: ["low", "medium", "high", "max"], highest: "max", default: "max", gatewayDefault: null, aliases: {} },
    sampling: { temperature: false, topP: false, topK: false } },
  { ...GENERIC, id: "litellm/gemini-3-flash", stack: "litellm", model: "gemini-3-flash", label: "Gemini via a proxy", family: "gemini",
    contextWindow: 1_048_576, maxOutputTokens: 32_000, maxTokensParam: "max_completion_tokens", cache: "automatic",
    effort: { param: "reasoning_effort", allowed: ["low", "medium", "high"], highest: "high", default: "high", gatewayDefault: null, aliases: {} } },
];

function client(answers: Answer[], over: Partial<Parameters<typeof createAiClient>[0]> = {}) {
  const f = fakeFetch(answers);
  const sleeps: number[] = [];
  const receipts: Receipt[] = [];
  let clock = 1_000;
  const c = createAiClient({ endpoints: [PROXY], profiles: PROXY_PROFILES, fetch: f.fetch, resolveSecret, sleep: async (ms) => { sleeps.push(ms); },
    now: () => (clock += 5), newId: () => `r${receipts.length + 1}`, onReceipt: (r) => receipts.push(r), ...over });
  return { c, sent: f.sent, sleeps, receipts };
}

describe("retries", () => {
  it("retries 429 and 5xx with the default waits, then succeeds", async () => {
    const t = client([{ status: 429 }, { status: 503 }, { status: 200, body: chatSse(chatText("hello")) }]);
    const r = await t.c.complete(ASK);
    expect(r.text).toBe("hello");
    expect(t.sleeps).toEqual([5000, 15000]);
    expect(t.sent).toHaveLength(3);
    expect(t.sent[0]?.url).toBe("http://localhost:4000/v1/chat/completions");
    expect(r.receipt.attempts.map((a) => [a.status, a.errorKind])).toEqual([[429, "rate_limit"], [503, "server"], [200, null]]);
  });

  it("honours a longer retry-after, in seconds or milliseconds", async () => {
    const t = client([{ status: 429, headers: { "retry-after": "40" } }, { status: 529, headers: { "retry-after-ms": "21000" } },
      { status: 200, body: chatSse(chatText("ok")) }]);
    await t.c.complete(ASK);
    expect(t.sleeps).toEqual([40000, 21000]);
  });

  it("retries dropped connections and streams cut before their finish reason", async () => {
    const cut = [{ choices: [{ index: 0, delta: { content: "par" } }] }];
    const t = client([new TypeError("fetch failed"), { status: 200, body: chatSse(cut, false) }, { status: 200, body: chatSse(chatText("whole")) }]);
    const r = await t.c.complete(ASK);
    expect(r.text).toBe("whole");
    expect(t.sent).toHaveLength(3);
  });

  it("stream() does not retry once part of the answer has been handed out", async () => {
    const cut = [{ choices: [{ index: 0, delta: { content: "par" } }] }];
    const t = client([{ status: 200, body: chatSse(cut, false) }, { status: 200, body: chatSse(chatText("whole")) }]);
    const seen: LlmEvent[] = [];
    await expect((async () => { for await (const e of t.c.stream(ASK)) seen.push(e); })()).rejects.toMatchObject({ kind: "network" });
    expect(seen).toContainEqual({ type: "text-delta", delta: "par" });
    expect(t.sent).toHaveLength(1);
  });

  it("never retries a 400", async () => {
    const t = client([{ status: 400, text: "bad field" }, { status: 200, body: chatSse(chatText("x")) }]);
    await expect(t.c.complete(ASK)).rejects.toMatchObject({ kind: "bad_request", status: 400 });
    expect(t.sent).toHaveLength(1);
    expect(t.sleeps).toEqual([]);
    expect(t.receipts).toHaveLength(1);
    expect(t.receipts[0]).toMatchObject({ outcome: "error", errorKind: "bad_request", endpointId: "proxy" });
  });

  it("reports a context-full 400 as context_overflow, without retrying", async () => {
    const t = client([{ status: 400, text: "prompt is too long: 300000 tokens > 200000 maximum" }]);
    await expect(t.c.complete(ASK)).rejects.toMatchObject({ kind: "context_overflow" });
    expect(t.sent).toHaveLength(1);
  });

  it("does not retry auth failures or an in-stream bad request", async () => {
    const t = client([{ status: 401, text: "invalid x-api-key" }]);
    await expect(t.c.complete(ASK)).rejects.toMatchObject({ kind: "auth" });
    const u = client([{ status: 200, body: chatSse([{ error: { type: "invalid_request_error", message: "nope" } }]) }]);
    await expect(u.c.complete(ASK)).rejects.toMatchObject({ kind: "bad_request" });
    expect(t.sent.length + u.sent.length).toBe(2);
  });

  it("gives up after the last wait", async () => {
    const t = client(Array.from({ length: 6 }, () => ({ status: 500 })));
    await expect(t.c.complete(ASK)).rejects.toMatchObject({ kind: "server" });
    expect(t.sent).toHaveLength(6);
    expect(t.sleeps).toEqual([5000, 15000, 30000, 60000, 120000]);
  });

  it("stops retrying once aborted", async () => {
    const abort = new AbortController();
    const t = client([{ status: 503 }, { status: 503 }], { sleep: async () => { abort.abort(); throw new Error("aborted"); } });
    await expect(t.c.complete({ ...ASK, signal: abort.signal })).rejects.toMatchObject({ kind: "aborted" });
    expect(t.sent).toHaveLength(1);
  });

  it("refuses a malformed conversation locally, before any HTTP call", async () => {
    const t = client([{ status: 200, body: chatSse(chatText("ok")) }]);
    const dangling: LlmRequest = { messages: [...ASK.messages,
      { role: "assistant", parts: [{ type: "tool-call", id: "c1", name: "bash", input: {} }] }] };
    await expect(t.c.complete(dangling)).rejects.toThrow(/have no results/);
    const orphan: LlmRequest = { messages: [...ASK.messages, { role: "tool", parts: [{ type: "tool-result", callId: "x", output: "r" }] }] };
    await expect(t.c.complete(orphan)).rejects.toThrow(/unknown tool call/);
    const notObject: LlmRequest = { messages: [...ASK.messages,
      { role: "assistant", parts: [{ type: "tool-call", id: "a", name: "bash", input: "[1]" }] },
      { role: "tool", parts: [{ type: "tool-result", callId: "a", output: "r" }] }] };
    await expect(t.c.complete(notObject)).rejects.toThrow(/not a JSON object/);
    await expect(t.c.complete({ messages: [...ASK.messages, { role: "assistant", parts: [{ type: "text", text: "" }] }] })).rejects.toThrow(/empty assistant/);
    await expect(t.c.complete({ messages: [] })).rejects.toThrow(/no messages/);
    expect(t.sent).toHaveLength(0);
  });
});

describe("request body", () => {
  it("streams, sets the effort explicitly, and marks the proxy Claude's cache", async () => {
    const t = client([{ status: 200, body: chatSse(chatText("ok")) }]);
    await t.c.complete(ASK);
    const body = t.sent[0]?.body as Record<string, unknown>;
    expect(body).toMatchObject({ model: "anthropic/claude-opus-5-5", stream: true, reasoning_effort: "max", max_completion_tokens: 32000 });
    expect((body.messages as { content: unknown }[])[0]?.content).toEqual([{ type: "text", text: "sys", cache_control: { type: "ephemeral" } }]);
    expect(t.sent[0]?.headers.authorization).toBe("Bearer sk-test-not-real");
  });

  it("uses high effort for Gemini and no cache marks", async () => {
    const t = client([{ status: 200, body: chatSse(chatText("ok")) }]);
    await t.c.complete({ ...ASK, logicalId: "flash" });
    expect(t.sent[0]?.body.reasoning_effort).toBe("high");
    expect((t.sent[0]?.body.messages as { content: unknown }[])[0]?.content).toBe("sys");
  });
});

describe("locked single-endpoint mode", () => {
  it("refuses any other endpoint, in the request, in the config and in a route", async () => {
    const t = client([]);
    expect(t.c.locked).toBe(true);
    await expect(t.c.complete({ ...ASK, endpointId: "anthropic" })).rejects.toMatchObject({ kind: "unsupported", message: expect.stringMatching(/locked to/) });
    const other = endpoint({ id: "other", stack: "openai" });
    expect(() => createAiClient({ endpoints: [PROXY, other] })).toThrow(/locked/);
    expect(() => createAiClient({ endpoints: [PROXY], router: { routes: { default: [{ endpointId: "other", logicalId: "main" }] } } })).toThrow(/locked to "proxy"/);
    expect(t.sent).toHaveLength(0);
  });

  it("still routes between models on the locked endpoint", async () => {
    const t = client([{ status: 503 }, { status: 200, body: chatSse(chatText("from flash")) }], {
      router: { routes: { script: [{ endpointId: "proxy", logicalId: "claude" }, { endpointId: "proxy", logicalId: "flash" }] } },
      endpoints: [{ ...PROXY, limits: { retryWaitsMs: [] } }],
    });
    const r = await t.c.complete({ ...ASK, task: "script" });
    expect(r.text).toBe("from flash");
    expect(r.warnings.map((w) => w.code)).toContain("fallback");
    expect(t.receipts.map((x) => [x.upstreamId, x.outcome])).toEqual([["anthropic/claude-opus-5-5", "error"], ["gemini/gemini-3-flash", "ok"]]);
  });
});

describe("router", () => {
  const A = endpoint({ id: "a", stack: "openai", aiVendor: "openai", models: { big: { upstreamId: "gpt-test" } }, limits: { retryWaitsMs: [1] },
    dataPolicy: { zdr: false } });
  const B = endpoint({ id: "b", stack: "vllm", auth: { scheme: "none" }, baseUrl: "http://localhost:8000/v1", models: { local: { upstreamId: "qwen-9" } },
    dataPolicy: { zdr: true, noTraining: true, region: "on-prem" } });
  const routes = { routes: { plan: [{ endpointId: "a", logicalId: "big" }, { endpointId: "b", logicalId: "local" }] } };

  it("falls back along the chain after retries on a retryable failure", async () => {
    const t = client([{ status: 500 }, { status: 502 }, { status: 200, body: chatSse(chatText("local answer")) }], { endpoints: [A, B], router: routes });
    const r = await t.c.complete({ ...ASK, task: "plan" });
    expect(r.text).toBe("local answer");
    expect(t.sent.map((s) => s.url)).toEqual(["https://gw.example/v1/chat/completions", "https://gw.example/v1/chat/completions",
      "http://localhost:8000/v1/chat/completions"]);
    expect(r.receipt).toMatchObject({ endpointId: "b", upstreamId: "qwen-9", aiVendor: "vllm", llmModel: "served-model", task: "plan" });
  });

  it("does not fall back on a 400, an auth failure or a context overflow", async () => {
    for (const answer of [{ status: 400, text: "bad" }, { status: 403, text: "forbidden" }, { status: 413, text: "too big" }]) {
      const t = client([answer, { status: 200, body: chatSse(chatText("no")) }], { endpoints: [A, B], router: routes });
      await expect(t.c.complete({ ...ASK, task: "plan" })).rejects.toBeInstanceOf(LlmError);
      expect(t.sent).toHaveLength(1);
    }
  });

  it("uses the default route for an unknown task, and refuses when there is none", async () => {
    const t = client([{ status: 200, body: chatSse(chatText("ok")) }], { endpoints: [A, B],
      router: { routes: { default: [{ endpointId: "b", logicalId: "local" }] } } });
    await t.c.complete({ ...ASK, task: "summarise" });
    expect(t.sent[0]?.url).toContain("localhost:8000");
    const u = client([], { endpoints: [A, B], router: routes });
    await expect(u.c.complete({ ...ASK, task: "classify" })).rejects.toMatchObject({ kind: "unsupported" });
  });

  it("filters endpoints by data policy, and refuses when none is left", async () => {
    const t = client([{ status: 200, body: chatSse(chatText("ok")) }], { endpoints: [A, B], router: { ...routes, dataPolicy: { requireZdr: true } } });
    await t.c.complete({ ...ASK, task: "plan" });
    expect(t.sent.map((s) => s.url)).toEqual(["http://localhost:8000/v1/chat/completions"]);
    const u = client([], { endpoints: [A, B], router: { ...routes, dataPolicy: { region: "eu" } } });
    await expect(u.c.complete({ ...ASK, task: "plan" })).rejects.toMatchObject({ kind: "policy" });
    await expect(u.c.complete({ ...ASK, endpointId: "a" })).rejects.toMatchObject({ kind: "policy" });
    expect(u.sent).toHaveLength(0);
  });

  it("refuses a call that would pass the token budget, before sending it", async () => {
    const router = createRouter({ routes: { default: [{ endpointId: "b", logicalId: "local" }] }, budget: { maxTotalTokens: 9_000 } });
    const t = client([{ status: 200, body: chatSse(chatText("ok", { prompt_tokens: 3000, completion_tokens: 3000 })) }], { endpoints: [A, B], router });
    await t.c.complete({ ...ASK, maxOutputTokens: 1024 });
    expect(router.spent().tokens).toBe(6000);
    await expect(t.c.complete({ ...ASK, maxOutputTokens: 4000 })).rejects.toMatchObject({ kind: "budget" });
    expect(t.sent).toHaveLength(1);
  });

  it.each([
    { budget: { maxCostUsd: 1 }, usage: {} },
    { budget: { maxCostUsd: 1 }, usage: { prompt_tokens: 3 } },
    { budget: { maxTotalTokens: 10000 }, usage: { completion_tokens: 3 } },
  ])("stops before another call when a successful reply leaves $budget unverifiable", async ({ budget, usage }) => {
    const reply = () => ({ status: 200, body: chatSse(chatText("ok", usage)) });
    const t = client([reply(), reply()], {
      endpoints: [A], prices: { "a/gpt-test": { input: 1, output: 1, asOf: "test" } },
      router: { routes: { default: [{ endpointId: "a", logicalId: "big" }] }, budget },
    });
    const request = { ...ASK, maxOutputTokens: 400 };
    await expect(t.c.complete(request)).resolves.toMatchObject({ text: "ok" });
    await expect(t.c.complete(request)).rejects.toMatchObject({ kind: "budget", message: expect.stringContaining("previous") });
    expect(t.sent).toHaveLength(1);
  });

  it("keeps zero usage distinct from missing usage and respects an explicit cost", async () => {
    const t = client([{ cost: 0.01 }, { prompt_tokens: 0, completion_tokens: 0 }, {}].map((usage) =>
      ({ status: 200, body: chatSse(chatText("ok", usage)) })),
    { endpoints: [{ ...A, costSource: "endpoint" }], prices: { "a/gpt-test": { input: 1, output: 1, asOf: "test" } },
      router: { routes: { default: [{ endpointId: "a", logicalId: "big" }] }, budget: { maxCostUsd: 1 } } });
    await t.c.complete({ ...ASK, maxOutputTokens: 400 });
    await t.c.complete({ ...ASK, maxOutputTokens: 400 });
    await t.c.complete({ ...ASK, maxOutputTokens: 400 });
    expect(t.sent).toHaveLength(3);
  });

  it("refuses a call that could pass the money budget, or whose price is unknown", async () => {
    const prices = { "a/gpt-test": { input: 1, output: 100, asOf: "test" } };
    const t = client([{ status: 200, body: chatSse(chatText("ok", { prompt_tokens: 100, completion_tokens: 50 })) }], {
      endpoints: [A, B], prices, router: { routes: { default: [{ endpointId: "a", logicalId: "big" }] }, budget: { maxCostUsd: 0.05 } } });
    const r = await t.c.complete({ ...ASK, maxOutputTokens: 400 });
    expect(r.receipt.cost).toEqual({ usd: (100 * 1 + 50 * 100) / 1e6, source: "price-table", priceAsOf: "test" });
    await expect(t.c.complete({ ...ASK, maxOutputTokens: 32000 })).rejects.toMatchObject({ kind: "budget", message: expect.stringMatching(/spending limit/) });
    await expect(t.c.complete({ ...ASK, endpointId: "b" })).rejects.toMatchObject({ kind: "budget", message: expect.stringMatching(/No price is known/) });
    expect(t.sent).toHaveLength(1);
  });
});

describe("receipts", () => {
  it("ignores non-object chat events and keeps counters across partial usage reports, including zero", async () => {
    const t = client([{ status: 200, body: chatSse([
      { usage: { prompt_tokens: 12, completion_tokens: 3, cost: 0 } },
      null, [], "ping",
      ...chatText("ok", { prompt_tokens: null, completion_tokens: 0 }),
    ]) }]);
    const r = await t.c.complete(ASK);
    expect(r.text).toBe("ok");
    expect(r.receipt.usage).toEqual({
      inputTokens: 12, outputTokens: 0, cacheReadTokens: null, cacheWriteTokens: null, reasoningTokens: null, reportedCostUsd: 0,
    });
    expect(t.sent).toHaveLength(1);
  });

  it("records usage, the endpoint's own cost, shaping notes and the request id, never the key", async () => {
    const or = endpoint({ id: "openrouter-me", stack: "openrouter", aiVendor: "gateway:openrouter", baseUrl: "https://openrouter.ai/api/v1",
      costSource: "endpoint", models: { sonnet: { upstreamId: "anthropic/claude-sonnet-5" } }, extensions: { provider: { require_parameters: true } } });
    const t = client([{ status: 200, headers: { "x-request-id": "gen-123" },
      body: chatSse(chatText("ok", { prompt_tokens: 1200, completion_tokens: 80, prompt_tokens_details: { cached_tokens: 1000 }, cost: 0.0042 })) }],
    { endpoints: [or] });
    const r = await t.c.complete({ ...ASK, task: "summarise", topK: 5, tag: { purpose: "test", runId: "run-1" } });
    expect(r.receipt).toMatchObject({
      id: "r1", outcome: "ok", endpointId: "openrouter-me", aiVendor: "gateway:openrouter", dialect: "openai-chat",
      upstreamId: "anthropic/claude-sonnet-5", llmModel: "served-model", profile: { id: "openrouter/claude-sonnet-5", version: "2026-12-14" },
      task: "summarise", finish: "stop", requestId: "gen-123", tag: { purpose: "test", runId: "run-1" },
      usage: { inputTokens: 1200, outputTokens: 80, cacheReadTokens: 1000, cacheWriteTokens: null, reasoningTokens: null },
      cost: { usd: 0.0042, source: "endpoint" },
    });
    expect(r.receipt.shaped).toContain("stripped:top_k");
    expect(r.receipt.ms).toBeGreaterThan(0);
    expect(t.sent[0]?.body.provider).toEqual({ require_parameters: true });
    expect(t.sent[0]?.body.reasoning).toEqual({ effort: "medium" });
    expect(JSON.stringify(t.receipts)).not.toContain("sk-test-not-real");
  });

  it("says the cost is unknown when there is no price and no reported cost", async () => {
    const t = client([{ status: 200, body: chatSse(chatText("ok")) }]);
    const r = await t.c.complete(ASK);
    expect(r.receipt.cost).toEqual({ usd: null, source: "unknown" });
  });

  it("fails with auth, before sending, when no key resolves", async () => {
    const t = client([], { resolveSecret: () => undefined });
    await expect(t.c.complete(ASK)).rejects.toMatchObject({ kind: "auth", message: expect.stringMatching(/No key is set/) });
    expect(t.sent).toHaveLength(0);
  });
});

describe("endpoint config", () => {
  it("refuses plain http except localhost, a key in headers, and duplicate ids", () => {
    expect(() => createAiClient({ endpoints: [endpoint({ id: "x", stack: "openai", baseUrl: "http://example.com/v1" })] })).toThrow(/https/);
    expect(() => createAiClient({ endpoints: [endpoint({ id: "x", stack: "openai", headers: { Authorization: "Bearer sk-1" } })] })).toThrow(/looks like a key/);
    const e = endpoint({ id: "x", stack: "openai" });
    expect(() => createAiClient({ endpoints: [e, e] })).toThrow(/share the id/);
  });

  it("refuses a dialect the endpoint does not speak", async () => {
    const t = client([], { endpoints: [endpoint({ id: "x", stack: "anthropic", dialects: ["openai-chat"], models: { m: { upstreamId: "claude-opus-5-5" } } })] });
    await expect(t.c.complete(ASK)).rejects.toMatchObject({ kind: "unsupported", message: expect.stringMatching(/does not speak anthropic-messages/) });
  });
});

describe("refusals, live text and cancelling", () => {
  it("reads an OpenAI refusal field as refused, even when the finish reason is stop", async () => {
    const t = client([{ status: 200, body: chatSse([{ choices: [{ index: 0, delta: { content: "partial " } }] },
      { choices: [{ index: 0, delta: { refusal: "declined" }, finish_reason: "stop" }] }]) }]);
    const r = await t.c.complete(ASK);
    expect(r.finish).toBe("refused");
    expect(r.receipt.finish).toBe("refused");
  });

  it("hands complete()'s text to an observer as it arrives, and then no longer retries a cut stream", async () => {
    const seen: string[] = [];
    const t = client([{ status: 200, body: chatSse(chatText("hello there")) }]);
    const r = await t.c.complete(ASK, (delta) => seen.push(delta));
    expect(seen.join("")).toBe("hello there");
    expect(seen.length).toBeGreaterThan(1);
    expect(r.text).toBe("hello there");

    const cut = [{ choices: [{ index: 0, delta: { content: "par" } }] }];
    const u = client([{ status: 200, body: chatSse(cut, false) }, { status: 200, body: chatSse(chatText("whole")) }]);
    await expect(u.c.complete(ASK, () => undefined)).rejects.toMatchObject({ kind: "network" });
    expect(u.sent).toHaveLength(1);
  });

  it("stops reading a stream as soon as the caller cancels", async () => {
    const abort = new AbortController();
    const seen: string[] = [];
    const t = client([{ status: 200, body: chatSse(chatText("one two three")) }]);
    await expect(t.c.complete({ ...ASK, signal: abort.signal }, (delta) => { seen.push(delta); abort.abort(); }))
      .rejects.toMatchObject({ kind: "aborted" });
    expect(seen).toHaveLength(1);
    expect(t.sent).toHaveLength(1);
  });
});
