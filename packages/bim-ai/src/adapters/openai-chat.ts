// SPDX-License-Identifier: Apache-2.0
//
// OpenAI Chat Completions, as OpenAI, xAI, OpenRouter, Gemini's compatibility layer, LiteLLM, vLLM, Ollama,
// llama.cpp and most gateways speak it. Streams over SSE. Reads every reasoning field in use (`reasoning_content`,
// `reasoning`, `reasoning_details`, LiteLLM `thinking_blocks`) and sends back what the profile says must be echoed
// (Gemini thought signatures, OpenRouter reasoning_details, LiteLLM thinking blocks).

import { LlmError, PLAIN_WORDS, streamError } from "../errors";
import { setPath } from "../shape";
import type { ShapedRequest } from "../shape";
import { readSse, type ByteSource } from "../sse";
import type { FinishReason, LlmMessage, Opaque, Part, Usage } from "../types";
import { isObject, num, parseStreamObject, parseToolInput, type DialectAdapter, type AdapterContext, type AdapterEvent } from "./adapter";

type Json = Record<string, unknown>;

const present = (o: Json) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null));

/** Copies of the first and last message with cache_control, for Claude behind a proxy (2 of its 4 breakpoints). */
export function markCache(messages: readonly Json[]): Json[] {
  const mark = { type: "ephemeral" };
  return messages.map((m, i) => {
    if (i !== 0 && i !== messages.length - 1) return m;
    return typeof m.content === "string" && m.content
      ? { ...m, content: [{ type: "text", text: m.content, cache_control: mark }] }
      : { ...m, cache_control: mark };
  });
}

function dataUrl(mediaType: string, data: string): string {
  return `data:${mediaType};base64,${data}`;
}

function userContent(parts: readonly Part[]): string | Json[] {
  if (parts.every((p) => p.type === "text")) {
    const texts = parts as readonly Extract<Part, { type: "text" }>[];
    if (texts.length === 1) return texts[0]?.text ?? "";
  }
  return parts.flatMap((p): Json[] => {
    if (p.type === "text") return [{ type: "text", text: p.text }];
    if (p.type === "image") return [{ type: "image_url", image_url: { url: p.url ?? dataUrl(p.mediaType, p.data ?? "") } }];
    if (p.type === "file") return [{ type: "file", file: { filename: p.name ?? "document.pdf", file_data: dataUrl(p.mediaType, p.data) } }];
    return [];
  });
}

function toWire(m: LlmMessage, ctx: AdapterContext): Json[] {
  const echo = new Set(ctx.profile.reasoning.echo);
  if (m.role === "user") return [{ role: "user", content: userContent(m.parts) }];
  if (m.role === "tool") {
    return m.parts.flatMap((p) => (p.type === "tool-result" ? [{ role: "tool", tool_call_id: p.callId, content: p.output }] : []));
  }
  const text = m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
  const calls = m.parts.filter((p) => p.type === "tool-call");
  const msg: Json = { role: "assistant", content: text || (calls.length ? null : "") };
  const reasoning = m.parts.filter((p) => p.type === "reasoning");
  for (const r of reasoning) {
    if (r.opaque && echo.has(r.opaque.kind as never)) msg[r.opaque.kind] = r.opaque.data;
  }
  const reasoningText = reasoning.map((r) => r.text).join("");
  if (echo.has("reasoning_content") && reasoningText) msg.reasoning_content = reasoningText;
  if (calls.length) {
    msg.tool_calls = calls.map((c) => ({
      id: c.id, type: "function",
      function: { name: c.name, arguments: typeof c.input === "string" ? c.input : JSON.stringify(c.input) },
      ...(c.opaque && c.opaque.kind === "thought_signature" && echo.has("thought_signature") ? { extra_content: c.opaque.data } : {}),
    }));
  }
  return [msg];
}

// Joins one delta's field into the message so far: text joins, objects merge, lists join; Claude thinking blocks (as
// LiteLLM streams them) join until a signature closes the block.
function merged(old: unknown, value: unknown, key: string): unknown {
  if (["content", "reasoning_content", "reasoning"].includes(key) && typeof value === "string") return String(old ?? "") + value;
  if (key === "thinking_blocks" && Array.isArray(value)) {
    const blocks = Array.isArray(old) ? (old as Json[]) : [];
    for (const block of value as Json[]) {
      const last = blocks.at(-1);
      if (!last || last.signature || last.data || block?.data || last.type !== block?.type) blocks.push({ ...block });
      else {
        last.thinking = String(last.thinking ?? "") + String(block.thinking ?? "");
        last.signature = block.signature;
      }
    }
    return blocks;
  }
  if (key === "reasoning_details" && Array.isArray(value)) {
    // assumed: streamed details carry an index; fragments with the same index and type join their text fields.
    const details = Array.isArray(old) ? (old as Json[]) : [];
    for (const item of value as Json[]) {
      const same = isObject(item) && item.index !== undefined
        ? details.find((d) => d.index === item.index && d.type === item.type) : undefined;
      if (!same) { details.push(isObject(item) ? { ...item } : item); continue; }
      for (const [k, v] of Object.entries(item)) {
        same[k] = typeof v === "string" && typeof same[k] === "string" && ["text", "summary", "data"].includes(k) ? same[k] + v : v;
      }
    }
    return details;
  }
  if (isObject(old) && isObject(value)) {
    return { ...old, ...Object.fromEntries(Object.entries(value).map(([k, v]) => [k, merged(old[k], v, k)])) };
  }
  return Array.isArray(old) && Array.isArray(value) ? [...old, ...value] : value;
}

const FINISH: Readonly<Record<string, FinishReason>> = {
  // Some compatible endpoints pass through the upstream token-limit reason.
  stop: "stop", length: "length", max_tokens: "length", max_output_tokens: "length",
  tool_calls: "tool-calls", function_call: "tool-calls", content_filter: "content-filter",
};

/** Usage from a Chat Completions `usage` object (OpenAI, OpenRouter, LiteLLM and compatible servers). */
export function chatUsage(usage: Json): Partial<Usage> {
  const prompt = isObject(usage.prompt_tokens_details) ? usage.prompt_tokens_details : {};
  const completion = isObject(usage.completion_tokens_details) ? usage.completion_tokens_details : {};
  return {
    inputTokens: num(usage.prompt_tokens),
    outputTokens: num(usage.completion_tokens),
    cacheReadTokens: num(prompt.cached_tokens) ?? num(usage.cache_read_input_tokens),
    cacheWriteTokens: num(prompt.cache_write_tokens) ?? num(usage.cache_creation_input_tokens),
    reasoningTokens: num(completion.reasoning_tokens),
    reportedCostUsd: num(usage.cost),
  };
}

interface Call { id: string; name: string; args: string; extra: Json; started: boolean }

export const openAiChatAdapter: DialectAdapter = {
  dialect: "openai-chat",
  path: "chat/completions",

  headers: () => ({ "content-type": "application/json", accept: "text/event-stream" }),

  body(req: ShapedRequest, ctx: AdapterContext): Json {
    const { profile } = ctx;
    const messages: Json[] = [];
    if (req.system !== undefined) messages.push({ role: "system", content: req.system });
    for (const m of req.messages) messages.push(...toWire(m, ctx));
    const body: Json = { model: ctx.upstreamId, messages: req.cache ? markCache(messages) : messages, stream: true };
    if (profile.streamUsage) body.stream_options = { include_usage: true };
    if (req.tools) {
      body.tools = req.tools.map((t) => ({ type: "function", function: {
        name: t.name, description: t.description, parameters: t.inputSchema, ...(t.strict ? { strict: true } : {}) } }));
    }
    if (req.toolChoice) body.tool_choice = req.toolChoice;
    if (req.effort && profile.effort.param) setPath(body, profile.effort.param, req.effort);
    body[profile.maxTokensParam] = req.maxOutputTokens;
    if (req.temperature !== undefined) body.temperature = req.temperature;
    if (req.topP !== undefined) body.top_p = req.topP;
    if (req.topK !== undefined) body.top_k = req.topK;
    return body;
  },

  async *parse(source: ByteSource, ctx: AdapterContext): AsyncGenerator<AdapterEvent> {
    const fields: Json = {};
    const calls: Call[] = [];
    const byIndex = new Map<number, Call>();
    const byId = new Map<string, Call>();
    let last: Call | undefined;
    let finish: string | null = null;
    let done = false;
    let sawModel = false;
    let callCount = 0;
    const newId = () => `call_${ctx.upstreamId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 12)}_${++callCount}_${Date.now().toString(36)}`;
    for await (const { data } of readSse(source)) {
      const raw = data.trim();
      if (raw === "[DONE]") { done = true; continue; }
      const chunk = parseStreamObject(raw);
      if (!chunk) continue;
      if (isObject(chunk.error)) throw streamError(chunk.error, ctx.endpoint.id);
      if (!sawModel && typeof chunk.model === "string" && chunk.model) { sawModel = true; yield { type: "response-model", model: chunk.model }; }
      if (isObject(chunk.usage)) yield { type: "usage", usage: chatUsage(chunk.usage) };
      const choice = (Array.isArray(chunk.choices) ? chunk.choices[0] : undefined) as Json | undefined;
      if (choice?.finish_reason) finish = String(choice.finish_reason);
      const { tool_calls: parts, role: _role, ...delta } = (isObject(choice?.delta) ? choice.delta : {}) as Json;
      for (const [key, value] of Object.entries(present(delta))) fields[key] = merged(fields[key], value, key);
      if (typeof delta.content === "string" && delta.content) yield { type: "text-delta", delta: delta.content };
      for (const key of ["reasoning_content", "reasoning"]) {
        const v = delta[key];
        if (typeof v === "string" && v) yield { type: "reasoning-delta", delta: v };
      }
      for (const part of (Array.isArray(parts) ? parts : []) as Json[]) {
        const { index, id, function: fn, type: _t, ...callFields } = part;
        const idx = typeof index === "number" ? index : undefined;
        const sid = typeof id === "string" && id ? id : undefined;
        let call = (sid && byId.get(sid)) || (idx === undefined ? (sid ? undefined : last) : byIndex.get(idx));
        if (call?.id && sid && call.id !== sid) call = undefined;
        if (!call) {
          call = { id: "", name: "", args: "", extra: {}, started: false };
          calls.push(call);
        }
        if (idx !== undefined) byIndex.set(idx, call);
        if (sid) byId.set(sid, call);
        last = call;
        const { name, arguments: args } = (isObject(fn) ? fn : {}) as Json;
        for (const [k, v] of Object.entries(present(callFields))) call.extra[k] = merged(call.extra[k], v, k);
        call.id ||= sid ?? "";
        call.name ||= typeof name === "string" ? name : "";
        if (!call.started && call.name) {
          call.id ||= newId();
          call.started = true;
          yield { type: "tool-input-start", id: call.id, name: call.name };
        }
        if (typeof args === "string" && args) {
          call.args += args;
          if (call.started) yield { type: "tool-input-delta", id: call.id, delta: args };
        }
      }
    }
    if (finish === null && !done) {
      throw new LlmError("network", `${PLAIN_WORDS.network} (${ctx.endpoint.id}: the stream ended before its finish reason)`, { endpoint: ctx.endpoint.id });
    }
    const tag = (kind: string, data: unknown): Opaque => ({ stack: ctx.profile.stack, upstreamId: ctx.upstreamId, kind, data });
    const reasoningText = String(fields.reasoning_content ?? "") + String(fields.reasoning ?? "");
    const opaque: Opaque[] = [];
    // Claude refuses a thinking block that comes back without its signature.
    const signed = (v: unknown) => (Array.isArray(v) ? (v as Json[]).filter((b) => b?.signature || b?.data) : v);
    if (Array.isArray(fields.thinking_blocks)) {
      const blocks = signed(fields.thinking_blocks) as Json[];
      if (blocks.length) opaque.push(tag("thinking_blocks", blocks));
    }
    if (Array.isArray(fields.reasoning_details) && fields.reasoning_details.length) opaque.push(tag("reasoning_details", fields.reasoning_details));
    if (isObject(fields.provider_specific_fields)) {
      const psf = { ...fields.provider_specific_fields };
      if (Array.isArray(psf.thinking_blocks)) psf.thinking_blocks = signed(psf.thinking_blocks);
      opaque.push(tag("provider_specific_fields", psf));
    }
    if (reasoningText || opaque.length) {
      yield { type: "part", part: { type: "reasoning", text: reasoningText, ...(opaque[0] ? { opaque: opaque[0] } : {}) } };
      for (const o of opaque.slice(1)) yield { type: "part", part: { type: "reasoning", text: "", opaque: o } };
    }
    if (typeof fields.content === "string" && fields.content) yield { type: "part", part: { type: "text", text: fields.content } };
    for (const call of calls) {
      call.id ||= newId();
      const extra = isObject(call.extra.extra_content) ? call.extra.extra_content : undefined;
      yield { type: "part", part: {
        type: "tool-call", id: call.id, name: call.name, input: parseToolInput(call.args),
        ...(extra ? { opaque: tag("thought_signature", extra) } : {}),
      } };
    }
    yield { type: "done", reason: fields.refusal ? "refused" : FINISH[finish ?? "stop"] ?? "other" };
  },
};
