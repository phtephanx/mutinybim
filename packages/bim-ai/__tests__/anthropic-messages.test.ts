// SPDX-License-Identifier: Apache-2.0
//
// Anthropic Messages: SSE parsing with thinking, signatures and streamed tool input; thinking blocks sent back
// unchanged on the same model and dropped on another; cache breakpoints; no forced tool choice; the browser header.
// Recorded replies only.

import { anthropicMessagesAdapter, createAiClient, findProfile, type AdapterEvent, type AiEndpoint, type LlmMessage } from "../src";
import { bytes, endpoint, fakeFetch, messagesSse, messagesText, resolveSecret } from "./fixtures";

const ANTHROPIC: AiEndpoint = endpoint({
  id: "anthropic", stack: "anthropic", aiVendor: "anthropic", dialects: ["anthropic-messages"], baseUrl: "https://api.anthropic.com/v1",
  auth: { scheme: "x-api-key", secretRef: "test:key" },
  models: { opus: { upstreamId: "claude-opus-5-5" }, sonnet: { upstreamId: "claude-sonnet-5-5" } },
});

const THINKING_TOOL_TURN = [
  { type: "message_start", message: { model: "claude-opus-5-5", usage: { input_tokens: 50, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0, output_tokens: 1 } } },
  { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "Count the " } },
  { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "walls." } },
  { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "EqQBCgIYAh" } },
  { type: "content_block_stop", index: 0 },
  { type: "content_block_start", index: 1, content_block: { type: "redacted_thinking", data: "ENCRYPTED==" } },
  { type: "content_block_stop", index: 1 },
  { type: "content_block_start", index: 2, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 2, delta: { type: "text_delta", text: "Running a script." } },
  { type: "content_block_stop", index: 2 },
  { type: "content_block_start", index: 3, content_block: { type: "tool_use", id: "toolu_1", name: "bim_run_script", input: {} } },
  { type: "content_block_delta", index: 3, delta: { type: "input_json_delta", partial_json: "" } },
  { type: "content_block_delta", index: 3, delta: { type: "input_json_delta", partial_json: '{"script": "kit.' } },
  { type: "content_block_delta", index: 3, delta: { type: "input_json_delta", partial_json: 'walls().length"}' } },
  { type: "content_block_stop", index: 3 },
  { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 42 } },
  { type: "message_stop" },
];

const TOOLS = [
  { name: "bim_check_output", description: "Check a script", inputSchema: { type: "object", properties: { script: { type: "string" } } } },
  { name: "bim_run_script", description: "Run a script", inputSchema: { type: "object", properties: { script: { type: "string" } } }, strict: true },
];

const ASK: LlmMessage = { role: "user", parts: [{ type: "text", text: "How many walls?" }] };

describe("anthropic-messages stream", () => {
  it("skips non-object event data even when the SSE name would otherwise end the stream", async () => {
    const ctx = { endpoint: ANTHROPIC, profile: findProfile("anthropic", "claude-opus-5-5"), upstreamId: "claude-opus-5-5" };
    const stream = bytes('event: message_stop\ndata: null\n\nevent: message_stop\ndata: []\n\n');
    await expect(anthropicMessagesAdapter.parse(stream, ctx).next()).rejects.toMatchObject({ kind: "network" });
  });

  it("parses thinking, signatures, redacted thinking, text and streamed tool input", async () => {
    const ctx = { endpoint: ANTHROPIC, profile: findProfile("anthropic", "claude-opus-5-5"), upstreamId: "claude-opus-5-5" };
    const events: AdapterEvent[] = [];
    for await (const e of anthropicMessagesAdapter.parse(messagesSse(THINKING_TOOL_TURN), ctx)) events.push(e);
    expect(events.filter((e) => e.type === "reasoning-delta").map((e) => (e as { delta: string }).delta)).toEqual(["Count the ", "walls."]);
    expect(events.filter((e) => e.type === "tool-input-delta").map((e) => (e as { delta: string }).delta)).toEqual(['{"script": "kit.', 'walls().length"}']);
    expect(events.flatMap((e) => (e.type === "part" ? [e.part] : []))).toEqual([
      { type: "reasoning", text: "Count the walls.", opaque: { stack: "anthropic", upstreamId: "claude-opus-5-5", kind: "anthropic-thinking",
        data: { type: "thinking", thinking: "Count the walls.", signature: "EqQBCgIYAh" } } },
      { type: "reasoning", text: "", opaque: { stack: "anthropic", upstreamId: "claude-opus-5-5", kind: "anthropic-thinking",
        data: { type: "redacted_thinking", data: "ENCRYPTED==" } } },
      { type: "text", text: "Running a script." },
      { type: "tool-call", id: "toolu_1", name: "bim_run_script", input: { script: "kit.walls().length" } },
    ]);
    expect(events).toContainEqual({ type: "usage", usage: { inputTokens: 1050, cacheReadTokens: 1000, cacheWriteTokens: 0, outputTokens: 1 } });
    expect(events).toContainEqual({ type: "usage", usage: { outputTokens: 42 } });
    expect(events.at(-1)).toEqual({ type: "done", reason: "tool-calls" });
  });

  it("maps refusal and in-stream errors", async () => {
    const ctx = { endpoint: ANTHROPIC, profile: findProfile("anthropic", "claude-opus-5-5"), upstreamId: "claude-opus-5-5" };
    const refused = [...messagesText("").slice(0, 1), { type: "message_delta", delta: { stop_reason: "refusal" } }, { type: "message_stop" }];
    const out: AdapterEvent[] = [];
    for await (const e of anthropicMessagesAdapter.parse(messagesSse(refused), ctx)) out.push(e);
    expect(out.at(-1)).toEqual({ type: "done", reason: "refused" });
    const overloaded = anthropicMessagesAdapter.parse(messagesSse([{ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }]), ctx);
    await expect((async () => { for await (const _ of overloaded) { /* drain */ } })()).rejects.toMatchObject({ kind: "server" });
    const cut = anthropicMessagesAdapter.parse(messagesSse(messagesText("hi").slice(0, 4)), ctx);
    await expect((async () => { for await (const _ of cut) { /* drain */ } })()).rejects.toMatchObject({ kind: "network" });
  });
});

describe("anthropic-messages requests", () => {
  it("sends thinking blocks back unchanged on the same model, with cache breakpoints and no sampling", async () => {
    const f = fakeFetch([{ status: 200, body: messagesSse(THINKING_TOOL_TURN) }, { status: 200, body: messagesSse(messagesText("12 walls")) }]);
    const receipts: unknown[] = [];
    const client = createAiClient({ endpoints: [ANTHROPIC], fetch: f.fetch, resolveSecret, onReceipt: (r) => receipts.push(r),
      prices: { "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5, asOf: "2026-11-03 (test fixture)" } } });
    const first = await client.complete({ system: "You write MutinyBIM scripts.", messages: [ASK], tools: TOOLS, temperature: 0.5, effort: "xhigh" });
    expect(first.finish).toBe("tool-calls");
    expect(first.toolCalls).toEqual([{ id: "toolu_1", name: "bim_run_script", input: { script: "kit.walls().length" } }]);
    expect(first.receipt).toMatchObject({ endpointId: "anthropic", aiVendor: "anthropic", dialect: "anthropic-messages", upstreamId: "claude-opus-5-5",
      llmModel: "claude-opus-5-5", outcome: "ok", usage: { inputTokens: 1050, cacheReadTokens: 1000, outputTokens: 42 },
      cost: { source: "price-table", priceAsOf: "2026-11-03 (test fixture)" } });
    // 50 fresh at $4, 1000 cache reads at $0.20, 42 out at $20, per million.
    expect(first.receipt.cost.usd).toBeCloseTo((50 * 4 + 1000 * 0.2 + 42 * 20) / 1e6, 12);
    expect(JSON.stringify(first.receipt)).not.toContain("sk-test-not-real");

    const body0 = f.sent[0]?.body as Record<string, unknown>;
    expect(f.sent[0]?.url).toBe("https://api.anthropic.com/v1/messages");
    expect(f.sent[0]?.headers).toMatchObject({ "x-api-key": "sk-test-not-real", "anthropic-version": "2023-06-01" });
    expect(f.sent[0]?.headers["anthropic-dangerous-direct-browser-access"]).toBeUndefined();
    expect(body0).toMatchObject({ model: "claude-opus-5-5", stream: true, thinking: { type: "adaptive", display: "summarized" },
      output_config: { effort: "xhigh" }, tool_choice: { type: "auto" } });
    expect("temperature" in body0).toBe(false);
    expect(body0.system).toEqual([{ type: "text", text: "You write MutinyBIM scripts.", cache_control: { type: "ephemeral" } }]);
    const tools = body0.tools as Record<string, unknown>[];
    expect(tools.map((t) => t.name)).toEqual(["bim_check_output", "bim_run_script"]);
    expect(tools[0]).not.toHaveProperty("cache_control");
    expect(tools[1]).toMatchObject({ strict: true, eager_input_streaming: true, cache_control: { type: "ephemeral" } });

    const history: LlmMessage[] = [ASK, first.message,
      { role: "tool", parts: [{ type: "tool-result", callId: "toolu_1", output: "12" }] },
      { role: "user", parts: [{ type: "text", text: "Thanks." }] }];
    const second = await client.complete({ system: "You write MutinyBIM scripts.", messages: history, tools: TOOLS });
    expect(second.text).toBe("12 walls");
    const body1 = f.sent[1]?.body as { messages: { role: string; content: Record<string, unknown>[] }[]; tools: unknown; system: unknown };
    expect(body1.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(body1.messages[1]?.content).toEqual([
      { type: "thinking", thinking: "Count the walls.", signature: "EqQBCgIYAh" },
      { type: "redacted_thinking", data: "ENCRYPTED==" },
      { type: "text", text: "Running a script." },
      { type: "tool_use", id: "toolu_1", name: "bim_run_script", input: { script: "kit.walls().length" } },
    ]);
    // The tool result and the next text form one user turn; the newest block carries the third breakpoint.
    expect(body1.messages[2]?.content).toEqual([{ type: "tool_result", tool_use_id: "toolu_1", content: "12" },
      { type: "text", text: "Thanks.", cache_control: { type: "ephemeral" } }]);
    // The prefix is byte-stable: same system and tools as the first call.
    expect(JSON.stringify(body1.system)).toBe(JSON.stringify(body0.system));
    expect(JSON.stringify(body1.tools)).toBe(JSON.stringify(body0.tools));
    expect(receipts).toHaveLength(2);
  });

  it("drops another model's thinking blocks and never forces a tool", async () => {
    const f = fakeFetch([{ status: 200, body: messagesSse(messagesText("ok")) }]);
    const client = createAiClient({ endpoints: [ANTHROPIC], fetch: f.fetch, resolveSecret });
    const fromOpus: LlmMessage = { role: "assistant", parts: [
      { type: "reasoning", text: "opus thought", opaque: { stack: "anthropic", upstreamId: "claude-opus-5-5", kind: "anthropic-thinking",
        data: { type: "thinking", thinking: "opus thought", signature: "OPUS" } } },
      { type: "text", text: "Hello." }] };
    const reply = await client.complete({ messages: [ASK, fromOpus, ASK], tools: TOOLS, toolChoice: "required", logicalId: "sonnet" });
    const body = f.sent[0]?.body as Record<string, unknown>;
    expect(JSON.stringify(body)).not.toContain("OPUS");
    expect(body.tool_choice).toEqual({ type: "auto" });
    expect(reply.warnings.map((w) => w.code)).toEqual(expect.arrayContaining(["opaque-dropped", "tool-choice-changed"]));
  });

  it("adds the browser header only for a browser-safe endpoint", async () => {
    const f = fakeFetch([{ status: 200, body: messagesSse(messagesText("ok")) }]);
    const client = createAiClient({ endpoints: [{ ...ANTHROPIC, browserSafe: true }], fetch: f.fetch, resolveSecret });
    await client.complete({ messages: [ASK] });
    expect(f.sent[0]?.headers["anthropic-dangerous-direct-browser-access"]).toBe("true");
  });

  it("sends images and PDFs as content blocks", async () => {
    const f = fakeFetch([{ status: 200, body: messagesSse(messagesText("ok")) }]);
    const client = createAiClient({ endpoints: [ANTHROPIC], fetch: f.fetch, resolveSecret });
    await client.complete({ messages: [{ role: "user", parts: [
      { type: "file", mediaType: "application/pdf", data: "JVBERi0=" }, { type: "image", mediaType: "image/png", data: "iVBOR=" },
      { type: "text", text: "Read the sheet." }] }], cache: "off" });
    const content = (f.sent[0]?.body.messages as { content: unknown[] }[])[0]?.content;
    expect(content).toEqual([
      { type: "document", source: { type: "base64", media_type: "application/pdf", data: "JVBERi0=" } },
      { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBOR=" } },
      { type: "text", text: "Read the sheet." }]);
  });
});
