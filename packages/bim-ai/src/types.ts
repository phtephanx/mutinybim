// SPDX-License-Identifier: Apache-2.0
//
// The vendor-neutral shapes of an LLM call: messages and their parts, tools, the request, the streamed events,
// usage, receipts and the reply. Every dialect adapter maps these to one wire format and back.
//
// Naming: "model" already means the building model in MutinyBIM and "provider" the login system, so this package
// says LLM or AI, "vendor" for the company serving the model, `upstreamId` for the id sent on the wire and
// `llmModel` for the id the vendor says answered.

/** How hard a model thinks. "none" asks for no thinking where the model allows it. */
export type Effort = "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

/** The wire formats an endpoint can speak. Only the first two have adapters so far. */
export type Dialect = "openai-chat" | "anthropic-messages" | "open-responses" | "ai-sdk";

/** A routing key: "plan", "script", "summarise", "classify", or any other string. */
export type TaskClass = "plan" | "script" | "summarise" | "classify" | (string & {});

/**
 * Vendor data needed back unchanged on the next turn: Anthropic thinking blocks, OpenRouter reasoning_details,
 * Gemini thought signatures, LiteLLM thinking_blocks. Tied to the serving stack and the upstream model that wrote
 * it; any other stack or model never receives it (it is dropped and the readable text is kept).
 */
export interface Opaque {
  readonly stack: string;
  readonly upstreamId: string;
  /** What the data is: "anthropic-thinking", "anthropic-block", "thinking_blocks", "reasoning_details", "thought_signature", ... */
  readonly kind: string;
  readonly data: unknown;
}

export type Part =
  | { readonly type: "text"; readonly text: string }
  /** An image, as base64 data or an https URL. */
  | { readonly type: "image"; readonly mediaType: string; readonly data?: string; readonly url?: string }
  /** A document (PDF), as base64 data. */
  | { readonly type: "file"; readonly mediaType: string; readonly data: string; readonly name?: string }
  | { readonly type: "reasoning"; readonly text: string; readonly opaque?: Opaque }
  | { readonly type: "tool-call"; readonly id: string; readonly name: string; readonly input: unknown; readonly opaque?: Opaque }
  | { readonly type: "tool-result"; readonly callId: string; readonly output: string; readonly isError?: boolean };

export interface LlmMessage {
  readonly role: "user" | "assistant" | "tool";
  readonly parts: readonly Part[];
}

/** A function the model may call. `inputSchema` is JSON Schema with an object at the root. */
export interface ToolSpec {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly strict?: boolean;
}

/** "required" is sent only where the profile allows it; elsewhere it becomes "auto" with a warning. */
export type ToolChoice = "auto" | "none" | "required";

export interface LlmRequest {
  /** The routing key. Without a router it is only copied into the receipt. */
  readonly task?: TaskClass;
  /** Kept byte-stable by the adapters so vendor prompt caches keep working. */
  readonly system?: string;
  readonly messages: readonly LlmMessage[];
  /** Sent in this order; never sorted (a reordered tool list breaks prompt caching). */
  readonly tools?: readonly ToolSpec[];
  readonly toolChoice?: ToolChoice;
  readonly effort?: Effort;
  readonly maxOutputTokens?: number;
  readonly temperature?: number;
  readonly topP?: number;
  readonly topK?: number;
  /** "auto" (default) marks cache breakpoints where the profile says the vendor needs them. */
  readonly cache?: "auto" | "off";
  readonly signal?: AbortSignal;
  /** Pin the call to one endpoint, and optionally one logical model on it. Bypasses the routes, not the policy. */
  readonly endpointId?: string;
  readonly logicalId?: string;
  /** Copied into the receipt. */
  readonly tag?: { readonly purpose: string; readonly runId?: string };
}

export type FinishReason = "stop" | "length" | "tool-calls" | "refused" | "content-filter" | "other";

export interface Usage {
  /** All input tokens, cache reads and writes included (each is priced separately). */
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly cacheReadTokens: number | null;
  readonly cacheWriteTokens: number | null;
  readonly reasoningTokens: number | null;
  /** A cost the endpoint itself reported (OpenRouter `usage.cost`), in USD. */
  readonly reportedCostUsd?: number | null;
}

export type WarningCode = "param-dropped" | "effort-rounded" | "tool-choice-changed" | "output-clamped" | "opaque-dropped" | "fallback";

export type LlmEvent =
  | { readonly type: "start"; readonly endpointId: string; readonly upstreamId: string; readonly target: number }
  | { readonly type: "warning"; readonly code: WarningCode; readonly detail: string }
  | { readonly type: "text-delta"; readonly delta: string }
  | { readonly type: "reasoning-delta"; readonly delta: string }
  | { readonly type: "tool-input-start"; readonly id: string; readonly name: string }
  /** A fragment of a tool call's JSON arguments, as the model writes it (a long script arrives here piece by piece). */
  | { readonly type: "tool-input-delta"; readonly id: string; readonly delta: string }
  | { readonly type: "tool-call"; readonly id: string; readonly name: string; readonly input: unknown; readonly opaque?: Opaque }
  | { readonly type: "finish"; readonly reason: FinishReason; readonly usage: Usage; readonly message: LlmMessage; readonly receipt: Receipt };

export interface LlmReply {
  /** The assistant message to append to the conversation; opaque vendor data is inside it. */
  readonly message: LlmMessage;
  readonly text: string;
  readonly reasoning: string;
  readonly toolCalls: readonly { readonly id: string; readonly name: string; readonly input: unknown }[];
  readonly finish: FinishReason;
  readonly usage: Usage;
  readonly receipt: Receipt;
  readonly warnings: readonly { readonly code: WarningCode; readonly detail: string }[];
}

/** One HTTP attempt inside a call. */
export interface Attempt {
  readonly endpointId: string;
  readonly upstreamId: string;
  readonly status: number | null;
  readonly errorKind: string | null;
  readonly ms: number;
}

/**
 * What one call cost and where it went: the record bim-agent and provenance will store. Never holds a key, a prompt
 * or an answer.
 */
export interface Receipt {
  readonly id: string;
  /** When the call started (ISO 8601). */
  readonly at: string;
  readonly endedAt: string;
  readonly ms: number;
  readonly outcome: "ok" | "error";
  readonly errorKind: string | null;
  readonly endpointId: string;
  /** The company serving the model, an open string: "anthropic", "openai", "gateway:openrouter", ... */
  readonly aiVendor: string;
  readonly dialect: Dialect;
  /** What we asked for: the id sent on the wire. */
  readonly upstreamId: string;
  /** What the vendor says answered, when it said. */
  readonly llmModel: string | null;
  readonly profile: { readonly id: string; readonly version: string };
  readonly task: string | null;
  readonly finish: FinishReason | null;
  readonly usage: Usage;
  readonly cost: { readonly usd: number; readonly source: "endpoint" | "price-table"; readonly priceAsOf?: string }
    | { readonly usd: null; readonly source: "unknown" };
  /** What the profile changed in the request: `stripped:temperature`, `effort:xhigh->max`, ... */
  readonly shaped: readonly string[];
  readonly attempts: readonly Attempt[];
  /** The gateway's own request id header, when it sent one. */
  readonly requestId: string | null;
  readonly tag: LlmRequest["tag"] | null;
}

export const EMPTY_USAGE: Usage = Object.freeze({
  inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, reasoningTokens: null,
});
