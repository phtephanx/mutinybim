// SPDX-License-Identifier: Apache-2.0
//
// Anthropic Messages, direct or at any address that speaks it (Azure Foundry's /anthropic route, gateways, vLLM,
// llama.cpp). Thinking blocks come back and are sent back unchanged, byte for byte, on the same model. Cache
// breakpoints go on the last tool, the system prompt and the newest message (3 of the 4 allowed), and the tool order
// and system text are never changed, so the vendor's prefix cache keeps working. A forced tool choice is never
// sent (a 400 on current models). Facts: https://platform.claude.com/docs (Messages API and streaming).

import { LlmError, PLAIN_WORDS, streamError } from "../errors";
import { setPath, type ShapedRequest } from "../shape";
import { readSse, type ByteSource } from "../sse";
import type { FinishReason, LlmMessage, Opaque, Part, Usage } from "../types";
import { isObject, num, parseStreamObject, parseToolInput, type DialectAdapter, type AdapterContext, type AdapterEvent } from "./adapter";

type Json = Record<string, unknown>;

/** The Messages API version sent unless the endpoint's headers name another. */
export const ANTHROPIC_VERSION = "2023-06-01";

const EPHEMERAL = { type: "ephemeral" } as const;

function blocksOf(m: LlmMessage, ctx: AdapterContext): Json[] {
  const echo = new Set(ctx.profile.reasoning.echo);
  return m.parts.flatMap((p: Part): Json[] => {
    switch (p.type) {
      case "text": return p.text ? [{ type: "text", text: p.text }] : [];
      case "image": return [{ type: "image", source: p.url ? { type: "url", url: p.url } : { type: "base64", media_type: p.mediaType, data: p.data ?? "" } }];
      case "file": return [{ type: "document", source: { type: "base64", media_type: p.mediaType, data: p.data } }];
      case "reasoning":
        // Only blocks this model wrote go back, and exactly as they came; shapeRequest already dropped the others.
        return p.opaque && echo.has(p.opaque.kind as never) && isObject(p.opaque.data) ? [p.opaque.data] : [];
      case "tool-call": return [{ type: "tool_use", id: p.id, name: p.name, input: isObject(p.input) ? p.input : {} }];
      case "tool-result": return [{ type: "tool_result", tool_use_id: p.callId, content: p.output, ...(p.isError ? { is_error: true } : {}) }];
    }
  });
}

function wireMessages(req: ShapedRequest, ctx: AdapterContext): Json[] {
  const out: { role: string; content: Json[] }[] = [];
  for (const m of req.messages) {
    const role = m.role === "assistant" ? "assistant" : "user";
    const content = blocksOf(m, ctx);
    if (!content.length) continue;
    const prev = out.at(-1);
    // Tool results and the next user text form one user turn; parallel results all go back in one message.
    if (prev && prev.role === role) prev.content.push(...content);
    else out.push({ role, content });
  }
  if (req.cache) {
    const lastBlock = out.at(-1)?.content.at(-1);
    if (lastBlock && lastBlock.type !== "thinking" && lastBlock.type !== "redacted_thinking") lastBlock.cache_control = EPHEMERAL;
  }
  return out;
}

const FINISH: Readonly<Record<string, FinishReason>> = {
  end_turn: "stop", stop_sequence: "stop", max_tokens: "length", model_context_window_exceeded: "length",
  tool_use: "tool-calls", refusal: "refused", pause_turn: "other",
};

/** Usage from an Anthropic `usage` object. inputTokens counts cache reads and writes too. */
export function messagesUsage(usage: Json): Partial<Usage> {
  const fresh = num(usage.input_tokens);
  const read = num(usage.cache_read_input_tokens);
  const write = num(usage.cache_creation_input_tokens);
  const out: { -readonly [K in keyof Usage]?: Usage[K] } = {};
  if (fresh !== null || read !== null || write !== null) out.inputTokens = (fresh ?? 0) + (read ?? 0) + (write ?? 0);
  if (read !== null) out.cacheReadTokens = read;
  if (write !== null) out.cacheWriteTokens = write;
  if (num(usage.output_tokens) !== null) out.outputTokens = num(usage.output_tokens);
  return out;
}

interface Block { type: string; raw: Json; text: string; thinking: string; signature: string; json: string; id: string; name: string }

export const anthropicMessagesAdapter: DialectAdapter = {
  dialect: "anthropic-messages",
  path: "messages",

  headers(ctx: AdapterContext): Record<string, string> {
    const has = (name: string) => Object.keys(ctx.endpoint.headers ?? {}).some((k) => k.toLowerCase() === name);
    return {
      "content-type": "application/json",
      accept: "text/event-stream",
      ...(has("anthropic-version") ? {} : { "anthropic-version": ANTHROPIC_VERSION }),
      // Anthropic answers browser calls only with this header; set only when the person's own key is in the page.
      ...(ctx.endpoint.browserSafe ? { "anthropic-dangerous-direct-browser-access": "true" } : {}),
    };
  },

  body(req: ShapedRequest, ctx: AdapterContext): Json {
    const { profile } = ctx;
    const body: Json = { model: ctx.upstreamId, [profile.maxTokensParam]: req.maxOutputTokens, stream: true };
    if (req.system !== undefined && req.system !== "") {
      body.system = [{ type: "text", text: req.system, ...(req.cache ? { cache_control: EPHEMERAL } : {}) }];
    }
    body.messages = wireMessages(req, ctx);
    if (req.tools) {
      body.tools = req.tools.map((t, i, all) => ({
        name: t.name, description: t.description, input_schema: t.inputSchema,
        ...(t.strict ? { strict: true } : {}),
        ...(profile.tools.eagerInputStreaming ? { eager_input_streaming: true } : {}),
        ...(req.cache && i === all.length - 1 ? { cache_control: EPHEMERAL } : {}),
      }));
    }
    if (req.toolChoice) body.tool_choice = { type: req.toolChoice === "required" ? "any" : req.toolChoice };
    if (profile.thinking) body.thinking = { ...profile.thinking };
    if (req.effort && profile.effort.param) setPath(body, profile.effort.param, req.effort);
    if (req.temperature !== undefined) body.temperature = req.temperature;
    if (req.topP !== undefined) body.top_p = req.topP;
    if (req.topK !== undefined) body.top_k = req.topK;
    return body;
  },

  async *parse(source: ByteSource, ctx: AdapterContext): AsyncGenerator<AdapterEvent> {
    const blocks = new Map<number, Block>();
    const tag = (kind: string, data: unknown): Opaque => ({ stack: ctx.profile.stack, upstreamId: ctx.upstreamId, kind, data });
    let stop: string | null = null;
    let ended = false;
    for await (const { event, data } of readSse(source)) {
      const payload = parseStreamObject(data);
      if (!payload) continue;
      const type = typeof payload.type === "string" ? payload.type : event;
      if (type === "error") throw streamError(isObject(payload.error) ? payload.error : payload, ctx.endpoint.id);
      if (type === "message_start" && isObject(payload.message)) {
        const message = payload.message;
        if (typeof message.model === "string") yield { type: "response-model", model: message.model };
        if (isObject(message.usage)) yield { type: "usage", usage: messagesUsage(message.usage) };
      } else if (type === "content_block_start" && isObject(payload.content_block)) {
        const raw = payload.content_block;
        const block: Block = { type: String(raw.type), raw, text: String(raw.text ?? ""), thinking: String(raw.thinking ?? ""),
          signature: String(raw.signature ?? ""), json: "", id: String(raw.id ?? ""), name: String(raw.name ?? "") };
        blocks.set(Number(payload.index), block);
        if (block.type === "tool_use") yield { type: "tool-input-start", id: block.id, name: block.name };
        if (block.text) yield { type: "text-delta", delta: block.text };
      } else if (type === "content_block_delta" && isObject(payload.delta)) {
        const block = blocks.get(Number(payload.index));
        const d = payload.delta;
        if (!block) continue;
        if (d.type === "text_delta" && typeof d.text === "string") { block.text += d.text; yield { type: "text-delta", delta: d.text }; }
        else if (d.type === "thinking_delta" && typeof d.thinking === "string") { block.thinking += d.thinking; yield { type: "reasoning-delta", delta: d.thinking }; }
        else if (d.type === "signature_delta" && typeof d.signature === "string") block.signature += d.signature;
        else if (d.type === "input_json_delta" && typeof d.partial_json === "string") {
          block.json += d.partial_json;
          if (d.partial_json) yield { type: "tool-input-delta", id: block.id, delta: d.partial_json };
        }
      } else if (type === "content_block_stop") {
        const index = Number(payload.index);
        const block = blocks.get(index);
        blocks.delete(index);
        if (!block) continue;
        if (block.type === "text") { if (block.text) yield { type: "part", part: { type: "text", text: block.text } }; }
        else if (block.type === "thinking") {
          const whole = { ...block.raw, type: "thinking", thinking: block.thinking, signature: block.signature };
          yield { type: "part", part: { type: "reasoning", text: block.thinking, opaque: tag("anthropic-thinking", whole) } };
        } else if (block.type === "redacted_thinking") {
          yield { type: "part", part: { type: "reasoning", text: "", opaque: tag("anthropic-thinking", block.raw) } };
        } else if (block.type === "tool_use") {
          yield { type: "part", part: { type: "tool-call", id: block.id, name: block.name, input: parseToolInput(block.json) } };
        } else {
          // Any other block (server tools, compaction, fallback) goes back unchanged on the next turn.
          yield { type: "part", part: { type: "reasoning", text: "", opaque: tag("anthropic-block", block.raw) } };
        }
      } else if (type === "message_delta") {
        if (isObject(payload.delta) && typeof payload.delta.stop_reason === "string") stop = payload.delta.stop_reason;
        if (isObject(payload.usage)) yield { type: "usage", usage: messagesUsage(payload.usage) };
      } else if (type === "message_stop") {
        ended = true;
      }
    }
    if (!ended) {
      throw new LlmError("network", `${PLAIN_WORDS.network} (${ctx.endpoint.id}: the stream ended before message_stop)`, { endpoint: ctx.endpoint.id });
    }
    yield { type: "done", reason: FINISH[stop ?? "end_turn"] ?? "other" };
  },
};
