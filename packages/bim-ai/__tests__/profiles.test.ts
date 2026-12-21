// SPDX-License-Identifier: Apache-2.0
//
// Profiles: every built-in profile shapes a representative conversation with tools into a body its model takes;
// parameters a model refuses are stripped; facts cite a source or say "assumed". No network: fetch is faked.

import {
  BUILT_IN_PROFILES, createAiClient, effortFor, findProfile, forbiddenKeys, LlmError,
  profileProblems, sanitizeSchema, shapeRequest, type AiEndpoint, type LlmMessage, type LlmProfile, type ToolSpec,
} from "../src";
import { chatSse, chatText, endpoint, fakeFetch, messagesSse, messagesText, resolveSecret } from "./fixtures";

const deep = (levels: number): Record<string, unknown> =>
  levels === 0 ? { type: "string" } : { type: "object", properties: { next: deep(levels - 1) } };

const TOOLS: ToolSpec[] = [
  { name: "bash", description: "Run a shell command in the task container.",
    inputSchema: { type: "object", properties: { command: { type: "string" }, timeout_sec: { type: "integer", minimum: 1 } },
      required: ["command"], additionalProperties: false } },
  { name: "write_file", description: "Write a file.",
    inputSchema: { $schema: "http://json-schema.org/draft-07/schema#", type: "object",
      properties: { path: { type: "string", format: "uri-reference" }, content: { type: "string" }, append: { type: ["boolean", "null"] } },
      required: ["path", "content", "missing"] } },
  // The kind of schema a task MCP server can list: $defs/$ref, nullable unions, numeric enums, const, oneOf,
  // additionalProperties, examples and defaults, an empty object, a tuple, deep nesting, a recursive $ref.
  { name: "excel_v2_write_range", description: "x".repeat(10_000), strict: true,
    inputSchema: {
      type: "object",
      $defs: {
        Cell: { type: "object", properties: { value: { anyOf: [{ type: "string" }, { type: "number" }, { type: "null" }] },
          style: { $ref: "#/$defs/Style" } }, required: ["value"] },
        Style: { type: "object", properties: { bold: { type: "boolean", default: false }, size: { enum: [8, 10, 12] } } },
        Node: { type: "object", properties: { child: { $ref: "#/$defs/Node" } } },
      },
      properties: {
        sheet: { type: "string", examples: ["Sheet1"], minLength: 1 },
        mode: { const: "overwrite" },
        kind: { oneOf: [{ type: "string", enum: ["a", "b", ""] }, { type: "null" }] },
        cells: { type: "array", items: { $ref: "#/$defs/Cell" }, minItems: 1 },
        options: { type: "object", properties: {}, additionalProperties: { type: "string" } },
        pair: { type: "array", items: [{ type: "string" }, { type: "number" }] },
        tree: { $ref: "#/$defs/Node" },
        nested: deep(14),
        merged: { allOf: [{ type: "object", properties: { a: { type: "string" } } }, { properties: { b: { type: "integer" } } }] },
        untyped: {},
        missing: { $ref: "#/$defs/Nope" },
      },
      required: ["sheet", "cells"],
    } },
  { name: "mcp_find", description: "Find task MCP tools.", inputSchema: {} },
];

const SYSTEM = "You are an engineering agent.";

/** A conversation with two parallel tool calls; the second carries a Gemini thought signature for `upstreamId`. */
const conversation = (stack: string, upstreamId: string): LlmMessage[] => [
  { role: "user", parts: [{ type: "text", text: "Size the cables and write the schedule." }] },
  { role: "assistant", parts: [
    { type: "reasoning", text: "Two reads first." },
    { type: "tool-call", id: "c1", name: "bash", input: { command: "ls" } },
    { type: "tool-call", id: "c2", name: "write_file", input: { path: "a.md", content: "x" },
      opaque: { stack, upstreamId, kind: "thought_signature", data: { google: { thought_signature: "sig" } } } }] },
  { role: "tool", parts: [{ type: "tool-result", callId: "c1", output: "a.md\nb.xlsx" }, { type: "tool-result", callId: "c2", output: "ok" }] },
  { role: "assistant", parts: [{ type: "text", text: "Read the files; writing the schedule next." }] },
  { role: "user", parts: [{ type: "text", text: "Continue." }] },
];

/** Body keys some model refuses, smuggled in through endpoint extensions: each must be stripped before sending. */
const BAD_PARAMS = {
  temperature: 0.2, top_p: 0.9, top_k: 40, thinking: { type: "enabled", budget_tokens: 4000 }, thinking_budget: 0,
  thinkingBudget: 0, budget_tokens: 100, parallel_tool_calls: true, web_search_options: {}, mcp_servers: [],
  extra_body: "x", output_config: {}, chat_template_kwargs: {}, max_tokens: 10_000_000, n: 2, functions: [],
};

function setup(profile: LlmProfile, answers = 1, extra: Partial<AiEndpoint> = {}) {
  const upstreamId = profile.model === "*" ? "x-unlisted-model" : profile.model;
  const reply = () => ({ status: 200, body: profile.dialect === "anthropic-messages" ? messagesSse(messagesText("ok")) : chatSse(chatText("ok")) });
  const f = fakeFetch(Array.from({ length: answers }, reply));
  const ep = endpoint({ id: "ep", stack: profile.stack, dialects: [profile.dialect], models: { main: { upstreamId } }, locked: true, ...extra });
  const client = createAiClient({ endpoints: [ep], fetch: f.fetch, resolveSecret, sleep: async () => {}, profiles: [] });
  return { client, sent: f.sent, upstreamId };
}

const request = (profile: LlmProfile, upstreamId: string, extra: object = {}) => ({
  system: SYSTEM, messages: conversation(profile.stack, upstreamId), tools: TOOLS, toolChoice: "auto" as const, ...extra,
});

// ---------------------------------------------------------------- the table

describe("profile table", () => {
  it("gives every profile a source or an assumption for its window, output cap and effort", () => {
    for (const p of BUILT_IN_PROFILES) {
      for (const key of ["contextWindow", "maxOutputTokens", "effort"]) {
        expect([p.id, key, p.sources[key]]).toEqual([p.id, key, expect.stringMatching(/assumed|https?:\/\//)]);
      }
    }
  });

  it("has unique ids, each `<stack>/<model>`", () => {
    const ids = BUILT_IN_PROFILES.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of BUILT_IN_PROFILES) expect(p.id).toBe(`${p.stack}/${p.model}`);
  });

  it("matches prefixed and family names, and falls back per stack", () => {
    expect(findProfile("anthropic", "anthropic/claude-opus-5-5").model).toBe("claude-opus-5-5");
    expect(findProfile("anthropic", "anthropic/claude-opus-5-5").sources.matched).toBeUndefined();
    expect(findProfile("anthropic", "anthropic/claude-opus-5-5").id).toBe("anthropic/claude-opus-5-5");
    expect(findProfile("gemini-openai", "gemini-5-xenon").family).toBe("gemini");
    expect(findProfile("gemini-openai", "gemini-5-xenon").sources.matched).toMatch(/assumed/);
    expect(findProfile("openai-compatible", "some-local-model").family).toBe("unknown");
    expect(findProfile("anthropic", "claude-opus-5-5").dialect).toBe("anthropic-messages");
    expect(findProfile("anthropic", "claude-haiku-4-5").contextWindow).toBe(200_000);
    expect(findProfile("vllm", "qwen-9").stack).toBe("vllm");
    expect(findProfile("nobody-knows", "x").stack).toBe("openai-compatible");
  });

  it("keys the same model differently by stack", () => {
    const direct = findProfile("anthropic", "claude-opus-5-5");
    const proxy = findProfile("anthropic-openai", "claude-opus-5-5");
    expect(direct.dialect).toBe("anthropic-messages");
    expect(proxy.dialect).toBe("openai-chat");
    expect(direct.contextWindow).not.toBe(proxy.contextWindow);
  });
});

// ---------------------------------------------------------------- every built-in profile

describe.each(BUILT_IN_PROFILES.map((p) => [p.id, p] as const))("%s", (_id, profile) => {
  it("shapes a conversation with tools into a body with no forbidden parameter", async () => {
    const { client, sent, upstreamId } = setup(profile, 1, { extensions: BAD_PARAMS });
    const reply = await client.complete(request(profile, upstreamId, { temperature: 0.2, topP: 0.9, topK: 40, effort: "max" }));
    expect(reply.finish).toBe("stop");
    const body = sent[0]?.body as Record<string, unknown>;
    expect(profileProblems(profile, body)).toEqual([]);
    for (const key of forbiddenKeys(profile)) expect([key, key in body]).toEqual([key, false]);
    expect(body.model).toBe(upstreamId);
    expect(body.stream).toBe(true);
    expect(Number(body[profile.maxTokensParam])).toBeLessThanOrEqual(profile.maxOutputTokens);
    const tools = body.tools as Record<string, unknown>[];
    expect(tools).toHaveLength(TOOLS.length);
    const text = JSON.stringify(tools);
    expect(text).not.toContain("$ref");
    if (profile.tools.strict === "drop") expect(text).not.toContain("strict");
    expect(reply.receipt.shaped.some((n) => n.startsWith("stripped:"))).toBe(true);
  });

  it("never sends a forced tool choice the model refuses", async () => {
    const { client, sent, upstreamId } = setup(profile);
    await client.complete(request(profile, upstreamId, { toolChoice: "required" }));
    const choice = sent[0]?.body.tool_choice;
    if (profile.tools.toolChoice.includes("required")) expect(choice).toBe("required");
    else if (profile.tools.toolChoice.includes("auto")) expect(choice === "auto" || (choice as { type?: string })?.type === "auto").toBe(true);
    else expect(choice).toBeUndefined();
  });

  it("never retries a 400", async () => {
    const upstreamId = profile.model === "*" ? "x-unlisted-model" : profile.model;
    const f = fakeFetch([{ status: 400, text: "invalid argument" }, { status: 200, body: chatSse(chatText("x")) }]);
    const sleeps: number[] = [];
    const client = createAiClient({ endpoints: [endpoint({ id: "ep", stack: profile.stack, dialects: [profile.dialect],
      models: { m: { upstreamId } }, locked: true })], fetch: f.fetch, resolveSecret, sleep: async (ms) => { sleeps.push(ms); } });
    await expect(client.complete(request(profile, upstreamId))).rejects.toMatchObject({ kind: "bad_request" });
    expect(f.sent).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("refuses locally, with no HTTP call, what cannot be repaired", async () => {
    const { client, sent, upstreamId } = setup(profile);
    const many: ToolSpec[] = Array.from({ length: profile.tools.maxTools + 1 }, (_, i) =>
      ({ name: `t${i}`, description: "", inputSchema: { type: "object", properties: {} } }));
    await expect(client.complete(request(profile, upstreamId, { tools: many }))).rejects.toThrow(/at most 128/);
    await expect(client.complete(request(profile, upstreamId, { tools: [{ name: "bad name", description: "", inputSchema: {} }] })))
      .rejects.toBeInstanceOf(LlmError);
    expect(sent).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- shaping details

describe("shaping details", () => {
  const msgs = conversation("gemini-openai", "x");

  it("clamps the output limit to the room left in a small window", () => {
    const big: LlmMessage[] = [{ role: "user", parts: [{ type: "text", text: "y".repeat(330_000) }] }];
    const { request: r } = shapeRequest(findProfile("openrouter", "x"), { messages: big, effort: "high", maxOutputTokens: 32000 });
    expect(r.maxOutputTokens).toBeLessThan(32000);
    expect(r.maxOutputTokens).toBeGreaterThanOrEqual(1024);
  });

  it("maps effort levels a model does not take", () => {
    const shaped = (stack: string, model: string, effort: string) =>
      shapeRequest(findProfile(stack, model), { messages: msgs, effort: effort as never }).request.effort;
    expect(shaped("gemini-openai", "gemini-3-pro", "medium")).toBe("medium");
    expect(shaped("gemini-openai", "gemini-3-pro", "xhigh")).toBe("high");
    expect(shaped("openai", "gpt-5", "max")).toBe("high");
    expect(shaped("openai", "gpt-5", "bogus")).toBe("high");
    expect(shaped("anthropic", "claude-opus-5-5", "xhigh")).toBe("xhigh");
    expect(shaped("vllm", "qwen-9", "high")).toBeUndefined();
  });

  it("never turns thinking off where the model cannot, and warns when it rounds", () => {
    const claude = findProfile("anthropic", "claude-opus-5-5");
    expect(effortFor(claude, "none")).toBe("low");
    const s = shapeRequest(claude, { messages: msgs, effort: "none" });
    expect(s.warnings).toContainEqual({ code: "effort-rounded", detail: "effort:none->low" });
    expect(effortFor(claude, undefined)).toBe("high");
  });

  it("rewrites a schema into Gemini's subset", () => {
    const out = sanitizeSchema(TOOLS[2]?.inputSchema, findProfile("gemini-openai", "gemini-3-pro"));
    const props = out.properties as Record<string, Record<string, unknown>>;
    expect(props.kind).toEqual({ type: "string", enum: ["a", "b"], nullable: true });
    expect(props.mode).toEqual({ type: "string", enum: ["overwrite"] });
    expect((props.cells?.items as Record<string, unknown>).type).toBe("object");
    expect(JSON.stringify(out)).not.toContain("additionalProperties");
    expect(JSON.stringify(out)).not.toContain("examples");
    expect(Object.keys(props.merged?.properties as object).sort()).toEqual(["a", "b"]);
    expect(out.required).toEqual(["sheet", "cells"]);
  });

  it("keeps plain JSON Schema for OpenAI-compatible models, with $refs inlined", () => {
    const out = sanitizeSchema(TOOLS[2]?.inputSchema, findProfile("vllm", "qwen-9"));
    const props = out.properties as Record<string, Record<string, unknown>>;
    expect("$defs" in out).toBe(false);
    expect(((props.cells?.items as Record<string, unknown>).properties as Record<string, unknown>).style).toBeDefined();
    expect(String(props.missing?.description)).toMatch(/unresolved/);
    expect(sanitizeSchema({}, findProfile("vllm", "qwen-9"))).toEqual({ type: "object", properties: {} });
  });

  it("drops reasoning data written by another model and keeps the text", () => {
    const s = shapeRequest(findProfile("gemini-openai", "gemini-3-flash"), { messages: conversation("gemini-openai", "gemini-3-pro") }, "gemini-3-flash");
    const call = s.request.messages[1]?.parts.find((p) => p.type === "tool-call" && p.id === "c2");
    expect(call && "opaque" in call).toBe(false);
    expect(s.warnings.map((w) => w.code)).toContain("opaque-dropped");
  });
});
