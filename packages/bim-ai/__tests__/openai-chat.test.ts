// SPDX-License-Identifier: Apache-2.0
//
// OpenAI Chat Completions: SSE assembly, streamed tool arguments, every
// reasoning field in use, and the fields that must go back unchanged (Gemini thought signatures, OpenRouter
// reasoning_details, LiteLLM thinking blocks). Recorded replies only.

import { createAiClient, findProfile, markCache, openAiChatAdapter, readSse, type AdapterEvent, type LlmEvent } from "../src";
import { bytes, chatSse, endpoint, fakeFetch, resolveSecret } from "./fixtures";

const ctxFor = (stack: string, upstreamId: string) => ({ endpoint: endpoint({ id: "ep", stack }), profile: findProfile(stack, upstreamId), upstreamId });

async function collect(stream: AsyncIterable<AdapterEvent>): Promise<AdapterEvent[]> {
  const out: AdapterEvent[] = [];
  for await (const e of stream) out.push(e);
  return out;
}

describe("SSE reader", () => {
  it("joins data lines, skips comments, takes CRLF and events cut mid-line", async () => {
    const text = ": keep-alive\r\nevent: a\r\ndata: one\r\ndata: two\r\n\r\ndata: {\"x\":\"é\"}\n\n";
    const out = [];
    for await (const e of readSse(bytes(text, 3))) out.push(e);
    expect(out).toEqual([{ event: "a", data: "one\ntwo" }, { event: "message", data: '{"x":"é"}' }]);
  });
});

describe("openai-chat stream", () => {
  it.each(["length", "max_tokens", "max_output_tokens"])("normalizes an output limit reported as %s", async (finish_reason) => {
    const events = await collect(openAiChatAdapter.parse(chatSse([
      { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "one", function: { name: "lookup", arguments: "{}" } }] }, finish_reason }] },
    ]), ctxFor("openai-compatible", "example")));
    expect(events.at(-1)).toEqual({ type: "done", reason: "length" });
  });

  it("assembles tool calls by index and keeps vendor fields and signed thinking blocks", async () => {
    const events = await collect(openAiChatAdapter.parse(chatSse([
      { model: "claude-opus-5-5", choices: [{ index: 0, delta: { role: "assistant", thinking_blocks: [{ type: "thinking", thinking: "hm" }] } }] },
      { choices: [{ index: 0, delta: { thinking_blocks: [{ type: "thinking", thinking: "m", signature: "sig" }] } }] },
      { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "bash", arguments: '{"comm' } }] } }] },
      { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: 'and":"ls"}' } }] } }] },
      { choices: [{ index: 0, delta: { tool_calls: [{ index: 1, id: "c2", function: { name: "read_file", arguments: "{}" },
        extra_content: { google: { thought_signature: "ts" } } }] } }] },
      { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 9, completion_tokens: 4,
        prompt_tokens_details: { cached_tokens: 3 }, completion_tokens_details: { reasoning_tokens: 2 } } },
    ]), ctxFor("openai-compatible", "claude-opus-5-5")));
    expect(events.filter((e) => e.type === "tool-input-start")).toEqual([
      { type: "tool-input-start", id: "c1", name: "bash" }, { type: "tool-input-start", id: "c2", name: "read_file" }]);
    expect(events.filter((e) => e.type === "tool-input-delta").map((e) => (e as { delta: string }).delta)).toEqual(['{"comm', 'and":"ls"}', "{}"]);
    const parts = events.flatMap((e) => (e.type === "part" ? [e.part] : []));
    expect(parts).toEqual([
      { type: "reasoning", text: "", opaque: { stack: "openai-compatible", upstreamId: "claude-opus-5-5", kind: "thinking_blocks",
        data: [{ type: "thinking", thinking: "hmm", signature: "sig" }] } },
      { type: "tool-call", id: "c1", name: "bash", input: { command: "ls" } },
      { type: "tool-call", id: "c2", name: "read_file", input: {},
        opaque: { stack: "openai-compatible", upstreamId: "claude-opus-5-5", kind: "thought_signature", data: { google: { thought_signature: "ts" } } } },
    ]);
    expect(events).toContainEqual({ type: "usage", usage: { inputTokens: 9, outputTokens: 4, cacheReadTokens: 3, cacheWriteTokens: null,
      reasoningTokens: 2, reportedCostUsd: null } });
    expect(events).toContainEqual({ type: "response-model", model: "claude-opus-5-5" });
    expect(events.at(-1)).toEqual({ type: "done", reason: "tool-calls" });
  });

  it("drops a thinking block that never got its signature", async () => {
    const events = await collect(openAiChatAdapter.parse(chatSse([
      { choices: [{ index: 0, delta: { thinking_blocks: [{ type: "thinking", thinking: "half" }], content: "hi" } }] },
      { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
    ]), ctxFor("openai-compatible", "claude-opus-5-5")));
    expect(events.filter((e) => e.type === "part")).toEqual([{ type: "part", part: { type: "text", text: "hi" } }]);
  });

  it.each([
    ["reasoning_content (llama.cpp, older vLLM)", "reasoning_content", "llama.cpp"],
    ["reasoning (vLLM, OpenRouter)", "reasoning", "vllm"],
  ])("reads %s", async (_name, field, stack) => {
    const events = await collect(openAiChatAdapter.parse(chatSse([
      { choices: [{ index: 0, delta: { [field]: "think " } }] },
      { choices: [{ index: 0, delta: { [field]: "more" } }] },
      { choices: [{ index: 0, delta: { content: "answer" }, finish_reason: "stop" }] },
    ]), ctxFor(stack, "qwen-9")));
    expect(events.filter((e) => e.type === "reasoning-delta").map((e) => (e as { delta: string }).delta)).toEqual(["think ", "more"]);
    expect(events.filter((e) => e.type === "part").map((e) => (e as { part: unknown }).part)).toEqual([
      { type: "reasoning", text: "think more" }, { type: "text", text: "answer" }]);
  });

  it("joins OpenRouter reasoning_details by index and reads usage.cost", async () => {
    const events = await collect(openAiChatAdapter.parse(chatSse([
      { choices: [{ index: 0, delta: { reasoning: "a", reasoning_details: [{ type: "reasoning.text", index: 0, text: "a" }] } }] },
      { choices: [{ index: 0, delta: { reasoning: "b", reasoning_details: [{ type: "reasoning.text", index: 0, text: "b", signature: "s" }] } }] },
      { choices: [{ index: 0, delta: { content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 2, cost: 0.0012 } },
    ]), ctxFor("openrouter", "anthropic/claude-sonnet-5")));
    const reasoning = events.find((e) => e.type === "part" && e.part.type === "reasoning");
    expect(reasoning).toEqual({ type: "part", part: { type: "reasoning", text: "ab", opaque: {
      stack: "openrouter", upstreamId: "anthropic/claude-sonnet-5", kind: "reasoning_details",
      data: [{ type: "reasoning.text", index: 0, text: "ab", signature: "s" }] } } });
    expect(events).toContainEqual(expect.objectContaining({ type: "usage", usage: expect.objectContaining({ reportedCostUsd: 0.0012 }) }));
  });

  it("fails as a network error when the stream is cut before its finish", async () => {
    const cut = openAiChatAdapter.parse(chatSse([{ choices: [{ index: 0, delta: { content: "par" } }] }], false), ctxFor("vllm", "m"));
    await expect(collect(cut)).rejects.toMatchObject({ kind: "network" });
  });

  it("maps an in-stream error to its kind", async () => {
    const bad = openAiChatAdapter.parse(chatSse([{ error: { type: "invalid_request_error", message: "nope" } }]), ctxFor("vllm", "m"));
    await expect(collect(bad)).rejects.toMatchObject({ kind: "bad_request" });
    const full = openAiChatAdapter.parse(chatSse([{ error: { code: 400, message: "maximum context length is 8192 tokens" } }]), ctxFor("vllm", "m"));
    await expect(collect(full)).rejects.toMatchObject({ kind: "context_overflow" });
  });
});

describe("openai-chat round trip", () => {
  it("echoes a Gemini thought signature on the next turn, for the same model only", async () => {
    const answer = chatSse([
      { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "bash", arguments: '{"command":"ls"}' },
        extra_content: { google: { thought_signature: "SIG-1" } } }] } }] },
      { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] },
    ]);
    const f = fakeFetch([{ status: 200, body: answer }, { status: 200, body: chatSse([{ choices: [{ index: 0, delta: { content: "done" }, finish_reason: "stop" }] }]) },
      { status: 200, body: chatSse([{ choices: [{ index: 0, delta: { content: "done" }, finish_reason: "stop" }] }]) }]);
    const ep = endpoint({ id: "gemini", stack: "gemini-openai", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      models: { flash: { upstreamId: "gemini-3.8-flash" }, pro: { upstreamId: "gemini-3.1-pro" } } });
    const client = createAiClient({ endpoints: [ep], fetch: f.fetch, resolveSecret });
    const tools = [{ name: "bash", description: "run", inputSchema: { type: "object", properties: { command: { type: "string" } } } }];
    const first = await client.complete({ messages: [{ role: "user", parts: [{ type: "text", text: "go" }] }], tools });
    const history = [{ role: "user" as const, parts: [{ type: "text" as const, text: "go" }] }, first.message,
      { role: "tool" as const, parts: [{ type: "tool-result" as const, callId: "c1", output: "a.md" }] }];
    await client.complete({ messages: history, tools, logicalId: "flash" });
    const sentCall = ((f.sent[1]?.body.messages as Record<string, unknown>[])[1]?.tool_calls as Record<string, unknown>[])[0];
    expect(sentCall?.extra_content).toEqual({ google: { thought_signature: "SIG-1" } });
    // Switching model: the signature belongs to gemini-3.8-flash and is not sent to another model.
    await client.complete({ messages: history, tools, logicalId: "pro" });
    expect(JSON.stringify(f.sent[2]?.body)).not.toContain("SIG-1");
    expect(f.sent[0]?.url).toBe("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
  });

  it("streams tool arguments as events, then the parsed call", async () => {
    const f = fakeFetch([{ status: 200, body: chatSse([
      { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "s1", function: { name: "bim_run_script", arguments: "" } }] } }] },
      { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '{"script":"const w = ' } }] } }] },
      { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: 'kit.walls();"}' } }] } }] },
      { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] },
    ]) }]);
    const client = createAiClient({ endpoints: [endpoint({ id: "local", stack: "vllm", auth: { scheme: "none" }, baseUrl: "http://localhost:8000/v1" })], fetch: f.fetch });
    const seen: LlmEvent[] = [];
    for await (const e of client.stream({ messages: [{ role: "user", parts: [{ type: "text", text: "count walls" }] }],
      tools: [{ name: "bim_run_script", description: "Run a script", inputSchema: { type: "object", properties: { script: { type: "string" } } } }] })) seen.push(e);
    expect(seen.filter((e) => e.type === "tool-input-delta").map((e) => (e as { delta: string }).delta)).toEqual(['{"script":"const w = ', 'kit.walls();"}']);
    expect(seen).toContainEqual({ type: "tool-call", id: "s1", name: "bim_run_script", input: { script: "const w = kit.walls();" } });
    expect(seen.at(-1)?.type).toBe("finish");
    expect(f.sent[0]?.headers.authorization).toBeUndefined();
  });

  it("marks only the first and last message for the proxy's Claude cache", () => {
    const marked = markCache([{ role: "system", content: "s" }, { role: "user", content: "t" }, { role: "user", content: "z" }]);
    expect(marked[1]?.content).toBe("t");
    expect(marked[0]?.content).toEqual([{ type: "text", text: "s", cache_control: { type: "ephemeral" } }]);
  });
});
