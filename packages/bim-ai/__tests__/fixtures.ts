// SPDX-License-Identifier: Apache-2.0
//
// Recorded-reply helpers: SSE byte streams cut at awkward places, and a fake fetch that answers from a script.
// No test calls a network.

import type { AiEndpoint, AiFetch, AiFetchResponse } from "../src";

/** Bytes of a text, cut into pieces of `size` bytes, so parsers see lines and UTF-8 split across reads. */
export async function* bytes(text: string, size = 7): AsyncGenerator<Uint8Array> {
  const all = new TextEncoder().encode(text);
  for (let i = 0; i < all.length; i += size) yield all.slice(i, i + size);
}

/** An OpenAI-style SSE stream: `data: {...}` per chunk, then `data: [DONE]` unless `done` is false. */
export function chatSse(chunks: readonly unknown[], done = true): AsyncGenerator<Uint8Array> {
  return bytes(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + (done ? "data: [DONE]\n\n" : ""));
}

/** Text answer chunks in three pieces, with usage on the last. */
export function chatText(text: string, usage: Record<string, unknown> = { prompt_tokens: 10, completion_tokens: 3 }): unknown[] {
  const third = Math.ceil(text.length / 3);
  return [
    { model: "served-model", choices: [{ index: 0, delta: { role: "assistant", content: text.slice(0, third) } }] },
    { choices: [{ index: 0, delta: { content: text.slice(third, 2 * third) } }] },
    { choices: [{ index: 0, delta: { content: text.slice(2 * third) } }] },
    { choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage },
  ];
}

/** An Anthropic SSE stream: `event: <type>` + `data: {...}` per event. */
export function messagesSse(events: readonly Record<string, unknown>[]): AsyncGenerator<Uint8Array> {
  return bytes(events.map((e) => `event: ${String(e.type)}\ndata: ${JSON.stringify(e)}\n\n`).join(""), 11);
}

export function messagesText(text: string): Record<string, unknown>[] {
  return [
    { type: "message_start", message: { id: "msg_1", model: "claude-opus-5-5", usage: { input_tokens: 20, cache_read_input_tokens: 100, cache_creation_input_tokens: 5, output_tokens: 1 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "ping" },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 7 } },
    { type: "message_stop" },
  ];
}

export type Answer =
  | { status: number; body?: AsyncIterable<Uint8Array>; text?: string; headers?: Record<string, string> }
  | Error;

export interface Sent { url: string; headers: Record<string, string>; body: Record<string, unknown> }

/** A fetch that answers from a list, one answer per call, and records what was sent. */
export function fakeFetch(answers: Answer[]): { fetch: AiFetch; sent: Sent[] } {
  const sent: Sent[] = [];
  const fetch: AiFetch = async (url, init) => {
    sent.push({ url, headers: init.headers, body: JSON.parse(init.body) as Record<string, unknown> });
    const a = answers.shift();
    if (!a) throw new Error("no more answers");
    if (a instanceof Error) throw a;
    const response: AiFetchResponse = {
      ok: a.status >= 200 && a.status < 300, status: a.status, body: a.body ?? null,
      headers: { get: (n: string) => a.headers?.[n.toLowerCase()] ?? null },
      text: async () => a.text ?? "",
    };
    return response;
  };
  return { fetch, sent };
}

export const resolveSecret = (ref: string) => (ref === "test:key" ? "sk-test-not-real" : undefined);

export function endpoint(over: Partial<AiEndpoint> & Pick<AiEndpoint, "id" | "stack">): AiEndpoint {
  return {
    dialects: ["openai-chat"], baseUrl: "https://gw.example/v1", auth: { scheme: "bearer", secretRef: "test:key" },
    models: { main: { upstreamId: "some-model" } }, ...over,
  };
}
