// SPDX-License-Identifier: Apache-2.0
//
// Recorded LLM replies for the agent tests: a fake fetch that answers each call with the next turn of a script, as
// OpenAI Chat Completions SSE (the same bytes a vendor sends). A turn may read the last tool answer the loop sent, the
// way a real model reads apply_with.args from a preview. Nothing here calls a network.

import type { AiEndpoint, AiFetch, AiFetchResponse } from "@permitzip/bim-ai";

export interface SentCall {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: Record<string, unknown>;
}

export interface TurnContext {
  /** The last tool answer in the conversation, parsed as JSON (null when there is none or it is words). */
  lastToolAnswer(): Record<string, unknown> | null;
  readonly body: Record<string, unknown>;
}

export interface Usage { readonly prompt_tokens: number; readonly completion_tokens: number }

export type Turn =
  | { readonly text: string; readonly usage?: Usage }
  | {
    readonly tool: string;
    /** The arguments; a string is sent as is, so a turn can end mid-argument the way a reply cut off at its limit does. */
    readonly args: Record<string, unknown> | string | ((ctx: TurnContext) => Record<string, unknown>);
    readonly usage?: Usage;
    /** The vendor's finish_reason (default "tool_calls"). */
    readonly finish?: string;
    readonly secondCall?: { readonly name: string; readonly args: string };
  };

async function* bytes(text: string, size = 64): AsyncGenerator<Uint8Array> {
  const all = new TextEncoder().encode(text);
  for (let i = 0; i < all.length; i += size) yield all.slice(i, i + size);
}

function sse(chunks: readonly unknown[]): AsyncGenerator<Uint8Array> {
  return bytes(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n");
}

/** The chunks of one recorded turn: text in two pieces, or one tool call whose arguments arrive in pieces. */
export function turnChunks(turn: Turn, ctx: TurnContext, n: number): unknown[] {
  const usage = turn.usage ?? { prompt_tokens: 100 + n, completion_tokens: 20 };
  if ("text" in turn) {
    const half = Math.ceil(turn.text.length / 2);
    return [
      { model: "served-model", choices: [{ index: 0, delta: { role: "assistant", content: turn.text.slice(0, half) } }] },
      { choices: [{ index: 0, delta: { content: turn.text.slice(half) } }] },
      { choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage },
    ];
  }
  const args = typeof turn.args === "string" ? turn.args : JSON.stringify(typeof turn.args === "function" ? turn.args(ctx) : turn.args);
  const cut = Math.ceil(args.length / 3);
  return [
    { model: "served-model", choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: `call_${n}`, type: "function", function: { name: turn.tool, arguments: args.slice(0, cut) } }] } }] },
    { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(cut, 2 * cut) } }] } }] },
    { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(2 * cut) } }] } }] },
    ...(turn.secondCall ? [{ choices: [{ index: 0, delta: { tool_calls: [
      { index: 1, id: `second_${n}`, type: "function", function: { name: turn.secondCall.name, arguments: turn.secondCall.args } },
    ] } }] }] : []),
    { choices: [{ index: 0, delta: {}, finish_reason: turn.finish ?? "tool_calls" }], usage },
  ];
}

export function contextOf(body: Record<string, unknown>): TurnContext {
  return {
    body,
    lastToolAnswer() {
      const messages = (body.messages ?? []) as { role?: string; content?: unknown }[];
      const last = [...messages].reverse().find((m) => m.role === "tool");
      if (typeof last?.content !== "string") return null;
      // The loop sends a tool's answer inside <tool-data> marks; the answer is between them.
      const inside = /^<tool-data[^>]*>\n([\s\S]*)\n<\/tool-data>/.exec(last.content)?.[1] ?? last.content;
      try { return JSON.parse(inside) as Record<string, unknown>; } catch { return null; }
    },
  };
}

/** A fetch that answers each call with the next turn, and records what was sent. */
export function recordedReplies(turns: readonly Turn[]): { fetch: AiFetch; sent: SentCall[] } {
  const sent: SentCall[] = [];
  const queue = [...turns];
  const fetch: AiFetch = async (url, init) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    sent.push({ url, headers: init.headers, body });
    const turn = queue.shift();
    if (!turn) throw new Error("the recording has no more turns");
    const response: AiFetchResponse = {
      ok: true, status: 200, body: sse(turnChunks(turn, contextOf(body), sent.length)),
      headers: { get: (n: string) => (n.toLowerCase() === "x-request-id" ? `req_${sent.length}` : null) },
      text: async () => "",
    };
    return response;
  };
  return { fetch, sent };
}

/** A recorded endpoint: a fake address, a key from a test reference, one model. */
export const RECORDED_ENDPOINT: AiEndpoint = {
  id: "recorded", label: "Recorded replies", stack: "openai-compatible", aiVendor: "recorded",
  dialects: ["openai-chat"], baseUrl: "https://llm.example/v1",
  auth: { scheme: "bearer", secretRef: "test:key" },
  models: { main: { upstreamId: "recorded-model" } },
};

export const resolveSecret = (ref: string) => (ref === "test:key" ? "sk-test-not-real" : undefined);

/** The same model for every task class the loop routes by. */
export const ROUTES = {
  plan: [{ endpointId: "recorded", logicalId: "main" }],
  script: [{ endpointId: "recorded", logicalId: "main" }],
  review: [{ endpointId: "recorded", logicalId: "main" }],
};

export const LEVEL_SCRIPT = `import { defineScript, units, building } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    ctx.label("Add Level 2 at 3.5 m");
    building.level(ctx, { name: "Level 2", elevation: units.m(3.5) });
  },
});
`;

/** The recorded run that adds a level: plan, look it up, check, preview, apply what the preview said, summary. */
export function addLevelTurns(modelId: string, summary = "Added Level 2 at 3.5 m."): Turn[] {
  return [
    { text: "I will add Level 2 at 3.5 m with building.level, check and preview it, then apply the preview." },
    { tool: "bim_script_reference", args: { search: "level" } },
    { tool: "bim_check_output", args: { script: { source: LEVEL_SCRIPT } } },
    { tool: "bim_run_script", args: { model_id: modelId, script: { source: LEVEL_SCRIPT } } },
    { tool: "bim_apply_output", args: (ctx) => ((ctx.lastToolAnswer()?.apply_with as { args?: Record<string, unknown> } | undefined)?.args ?? { model_id: modelId }) },
    { text: summary },
  ];
}
