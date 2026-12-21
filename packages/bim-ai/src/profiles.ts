// SPDX-License-Identifier: Apache-2.0
//
// A profile says what a request to one model, behind one serving stack, may carry: the dialect, the window, the
// output limit and its parameter name, the reasoning levels and where they go, which sampling parameters are taken,
// tool limits, the schema dialect, caching, the reasoning fields to send back, and parameters never to send. The
// same model behaves differently behind different stacks (Qwen on vLLM is not Qwen on Ollama; Claude through a
// LiteLLM proxy is not Claude on the Anthropic API), so a profile is keyed by (stack, model).
//
// Every fact carries its source in `sources`: a public document, or "assumed: ..." with the reason a conservative
// value was picked.

import type { Dialect, Effort, ToolChoice } from "./types";

export type EffortLevel = Exclude<Effort, "none">;

/** The version of the built-in profile table, recorded in every receipt. Bump it when a fact changes. */
export const PROFILES_VERSION = "2026-12-14";

/** How tool parameter schemas are cleaned and checked before they are sent. */
export type SchemaDialect =
  /** Plain JSON Schema, local $refs inlined (OpenAI-compatible servers, Claude). */
  | "json-schema"
  /** The OpenAPI subset Gemini function declarations take (LiteLLM's `Schema` TypedDict). */
  | "gemini-openapi";

/**
 * Provider data the adapter sends back on later turns when it came from the same stack and model:
 * - "anthropic-thinking": Anthropic thinking and redacted_thinking blocks, unchanged
 * - "anthropic-block": other Anthropic content blocks the API needs back (compaction, server tools), unchanged
 * - "thinking_blocks": LiteLLM's Claude thinking blocks on an OpenAI-shaped message
 * - "provider_specific_fields": LiteLLM's vendor fields on an OpenAI-shaped message
 * - "reasoning_details": OpenRouter's structured reasoning, required back with tool calls
 * - "thought_signature": Gemini's `extra_content` on a tool call, required back on Gemini 3+
 * - "reasoning_content": the reasoning text itself, sent back as `reasoning_content`
 */
export type EchoKind = "anthropic-thinking" | "anthropic-block" | "thinking_blocks" | "provider_specific_fields"
  | "reasoning_details" | "thought_signature" | "reasoning_content";

export interface LlmProfile {
  /** `${stack}/${model}`. */
  readonly id: string;
  /** The serving stack this profile describes: "anthropic", "openai", "openrouter", "vllm", ... */
  readonly stack: string;
  /** The bare model id, or "*" for the stack's fallback profile. */
  readonly model: string;
  /** Other model ids this profile covers (matched against the bare id, after exact ids). */
  readonly match?: RegExp;
  readonly label: string;
  readonly family: string;
  /** The dialect requests are shaped for. The endpoint must speak it. */
  readonly dialect: Dialect;
  /** Tokens shared by prompt, thinking and output. */
  readonly contextWindow: number;
  /** The most output tokens a request asks for; requests are clamped to this. */
  readonly maxOutputTokens: number;
  readonly maxTokensParam: "max_tokens" | "max_completion_tokens";
  readonly effort: {
    /** Where the level goes in the body, as a dotted path; null for a model without levels (nothing is sent). */
    readonly param: "reasoning_effort" | "output_config.effort" | "reasoning.effort" | null;
    readonly allowed: readonly EffortLevel[];
    /** The level used when the requested one is not allowed and has no alias. */
    readonly highest: EffortLevel | null;
    /** The level used when a request names none. */
    readonly default: EffortLevel | null;
    /** What the vendor or gateway uses when a request sets none (why the level is always explicit). */
    readonly gatewayDefault: EffortLevel | null;
    /** Requested level -> level sent, for levels the model does not take. */
    readonly aliases: Partial<Record<Effort, EffortLevel>>;
  };
  /** Anthropic Messages: the thinking setting sent with every request. */
  readonly thinking?: { readonly type: "adaptive"; readonly display?: "summarized" | "omitted" };
  readonly reasoning: { readonly echo: readonly EchoKind[] };
  /** Sampling parameters that may be sent at all. */
  readonly sampling: { readonly temperature: boolean; readonly topP: boolean; readonly topK: boolean };
  readonly tools: {
    readonly maxTools: number;
    /** tool_choice values that may be sent. Others become "auto" (or are left out when "auto" is not here). */
    readonly toolChoice: readonly ToolChoice[];
    /** Whether the model may answer one turn with several tool calls (every call then needs its own result). */
    readonly parallelCalls: boolean;
    readonly nameRe: RegExp;
    readonly schemaDialect: SchemaDialect;
    readonly maxSchemaDepth: number;
    readonly maxDescriptionChars: number;
    /** Whether a tool's `strict` flag is sent ("send") or left out because it is ignored or refused ("drop"). */
    readonly strict: "send" | "drop";
    /** Anthropic Messages: stream tool input as it is written (`eager_input_streaming`). */
    readonly eagerInputStreaming?: boolean;
  };
  readonly input: { readonly image: boolean; readonly pdf: boolean };
  /** "breakpoints": the vendor caches only at marked points (Claude); "automatic": prefix caching; "none". */
  readonly cache: "breakpoints" | "automatic" | "none";
  /** Ask for usage in the stream (`stream_options.include_usage`). */
  readonly streamUsage: boolean;
  /** Top-level body keys never sent to this model (removed when present, including from endpoint extensions). */
  readonly forbiddenParams: readonly string[];
  readonly sources: Readonly<Record<string, string>>;
}

// ================================================================ shared facts

const NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;
// Gemini function names must start with a letter or underscore (assumed from the Gemini API's documented rule).
const GEMINI_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/;

const ASSUMED_DEPTH = "assumed: 10 levels; deeper subtrees are replaced before sending (no documented limit found)";
const ASSUMED_DESC = "assumed: 4,096 characters; longer descriptions are cut (no documented limit found)";

const NO_LEVELS: LlmProfile["effort"] = { param: null, allowed: [], highest: null, default: null, gatewayDefault: null, aliases: {} };

// ================================================================ direct vendors and open servers

const ANTHROPIC_DOCS = "https://platform.claude.com/docs (models overview and Messages API; model table cached 2026-11-03)";
const ANTHROPIC_OAI = "https://platform.claude.com/docs/en/api/openai-sdk (read 2026-12-14)";
const GEMINI_OAI = "https://aistudio.google.com/docs/openai (read 2026-12-14; 'still in beta')";
const GEMINI_SIG = "https://docs.cloud.google.com/vertex-ai/generative-ai/docs/thought-signatures (Gemini 3+ enforces thought signatures on tool calls)";
const OPENROUTER = "https://openrouter.ai/docs/use-cases/reasoning-tokens and /usage-accounting (read 2026-12-14)";
const VLLM = "https://docs.vllm.ai/en/latest/features/tool_calling.html and reasoning_outputs.html (pages dated 2026-12-12)";
const OLLAMA = "https://docs.ollama.com/api/openai-compatibility (read 2026-12-14, undated)";
const LLAMACPP = "https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md (read 2026-12-14)";

type Facts = Omit<LlmProfile, "id" | "sources"> & { sources: Record<string, string> };

function make(f: Facts): LlmProfile {
  return { ...f, id: `${f.stack}/${f.model}` };
}

const FIVE_LEVELS: readonly EffortLevel[] = ["low", "medium", "high", "xhigh", "max"];

function claude(model: string, label: string, contextWindow: number, maxOutputTokens: number, extra: Partial<Facts> = {}): LlmProfile {
  return make({
    stack: "anthropic", model, label, family: "claude", dialect: "anthropic-messages",
    contextWindow, maxOutputTokens, maxTokensParam: "max_tokens",
    effort: { param: "output_config.effort", allowed: FIVE_LEVELS, highest: "max", default: "high", gatewayDefault: "medium",
      aliases: { none: "low", minimal: "low" } },
    thinking: { type: "adaptive", display: "summarized" },
    reasoning: { echo: ["anthropic-thinking", "anthropic-block"] },
    sampling: { temperature: false, topP: false, topK: false },
    tools: { maxTools: 128, toolChoice: ["auto", "none"], parallelCalls: true, nameRe: NAME_RE, schemaDialect: "json-schema",
      maxSchemaDepth: 10, maxDescriptionChars: 4096, strict: "send", eagerInputStreaming: true },
    input: { image: true, pdf: true },
    cache: "breakpoints",
    streamUsage: false,
    forbiddenParams: ["temperature", "top_p", "top_k", "budget_tokens"],
    ...extra,
    sources: {
      contextWindow: ANTHROPIC_DOCS, maxOutputTokens: ANTHROPIC_DOCS,
      effort: `${ANTHROPIC_DOCS}: output_config.effort low..max; thinking cannot be disabled on Opus 5.5 (none is sent as low); default "high" is our choice (assumed: the API default on Opus 5.5 is medium)`,
      thinking: `${ANTHROPIC_DOCS}: thinking {type: adaptive}; budget_tokens is a 400; display "summarized" so reasoning can be shown`,
      echo: `${ANTHROPIC_DOCS}: thinking blocks must be passed back unchanged on the same model`,
      sampling: `${ANTHROPIC_DOCS}: temperature/top_p/top_k removed on current models (400)`,
      toolChoice: `${ANTHROPIC_DOCS}: forced tool_choice any/tool is a 400 on Opus 5.5, Sonnet 5.5, Fable 5.1/5.2`,
      strict: `${ANTHROPIC_DOCS}: strict: true per tool`,
      eagerInputStreaming: `${ANTHROPIC_DOCS}: eager_input_streaming streams tool input; the client validates the parsed input`,
      cacheMarks: `${ANTHROPIC_DOCS}: prefix caching over tools -> system -> messages, up to 4 breakpoints`,
      maxTools: "assumed: 128, the same cap as the OpenAI-compatible route",
      nameRe: "assumed: Anthropic's tool-name rule ^[a-zA-Z0-9_-]{1,64}$",
      maxSchemaDepth: ASSUMED_DEPTH, maxDescriptionChars: ASSUMED_DESC, parallelCalls: `${ANTHROPIC_DOCS}: parallel tool use is on by default`,
      input: `${ANTHROPIC_DOCS}: image and document (PDF) blocks`,
      ...(extra.sources ?? {}),
    },
  });
}

function compatible(stack: string, label: string, docs: string, extra: Partial<Facts> = {}): LlmProfile {
  return make({
    stack, model: "*", label, family: "unknown", dialect: "openai-chat",
    contextWindow: 32_768, maxOutputTokens: 8_192, maxTokensParam: "max_tokens",
    effort: NO_LEVELS,
    reasoning: { echo: [] },
    sampling: { temperature: true, topP: true, topK: false },
    tools: { maxTools: 128, toolChoice: ["auto", "none"], parallelCalls: true, nameRe: NAME_RE, schemaDialect: "json-schema",
      maxSchemaDepth: 10, maxDescriptionChars: 4096, strict: "drop" },
    input: { image: true, pdf: false },
    cache: "automatic",
    streamUsage: true,
    forbiddenParams: ["top_k"],
    ...extra,
    sources: {
      contextWindow: "assumed: 32,768; the real window depends on how the server was started (set a profile for the model)",
      maxOutputTokens: "assumed: 8,192, conservative for an open model",
      effort: "assumed: no reasoning level is sent; most open models take none",
      toolChoice: "assumed: auto/none only; a forced or named choice depends on the server's tool parser",
      strict: "assumed: dropped; support differs by server and parser",
      reasoning: `${docs}; the adapter reads reasoning, reasoning_content and reasoning_details in every reply`,
      input: "assumed: images as base64 data; PDFs refused locally",
      maxTokensParam: "assumed: max_tokens, the field every compatible server reads",
      ...(extra.sources ?? {}),
    },
  });
}

/** Direct vendors, gateways and open servers. Exact models before each stack's "*" fallback. */
export const DIRECT_PROFILES: readonly LlmProfile[] = Object.freeze([
  claude("claude-opus-5-5", "Claude Opus 5.5", 1_000_000, 128_000),
  claude("claude-sonnet-5-5", "Claude Sonnet 5.5", 1_000_000, 128_000),
  claude("claude-fable-5-2", "Claude Fable 5.2", 1_000_000, 128_000),
  claude("claude-haiku-5-5", "Claude Haiku 5.5", 1_000_000, 128_000),
  claude("*", "Claude (other model)", 200_000, 32_000, {
    match: /^claude-/i,
    sources: { contextWindow: "assumed: 200,000, the smallest current Claude window (Haiku 4.5)",
      maxOutputTokens: "assumed: 32,000, conservative for older Claude models" },
  }),
  // Claude through Anthropic's OpenAI compatibility layer: only when a single-endpoint rule forces it.
  make({
    stack: "anthropic-openai", model: "*", label: "Claude via the OpenAI compatibility layer", family: "claude", dialect: "openai-chat",
    contextWindow: 200_000, maxOutputTokens: 32_000, maxTokensParam: "max_tokens",
    effort: NO_LEVELS, reasoning: { echo: [] },
    sampling: { temperature: false, topP: false, topK: false },
    tools: { maxTools: 128, toolChoice: ["auto", "none"], parallelCalls: true, nameRe: NAME_RE, schemaDialect: "json-schema",
      maxSchemaDepth: 10, maxDescriptionChars: 4096, strict: "drop" },
    input: { image: true, pdf: false }, cache: "none", streamUsage: true,
    forbiddenParams: ["temperature", "top_p", "top_k", "reasoning_effort", "n", "logprobs", "seed", "user", "thinking"],
    sources: {
      effort: `${ANTHROPIC_OAI}: reasoning_effort is ignored; thinking is not returned`,
      sampling: `${ANTHROPIC_OAI}: temperature below 1 or top_p other than 0.99 is a 400 on Claude 4.7+`,
      toolChoice: `${ANTHROPIC_OAI}: forced tool_choice is a 400 on current models`,
      strict: `${ANTHROPIC_OAI}: strict is ignored`, cacheMarks: `${ANTHROPIC_OAI}: no prompt caching`,
      input: `${ANTHROPIC_OAI}: audio and file parts are a 400`,
      contextWindow: "assumed: 200,000", maxOutputTokens: "assumed: 32,000",
    },
  }),
  make({
    stack: "openai", model: "*", match: /^(gpt-|o\d)/i, label: "OpenAI (Chat Completions)", family: "openai", dialect: "openai-chat",
    contextWindow: 128_000, maxOutputTokens: 32_000, maxTokensParam: "max_completion_tokens",
    effort: { param: "reasoning_effort", allowed: ["low", "medium", "high"], highest: "high", default: "medium", gatewayDefault: "medium",
      aliases: { none: "low", minimal: "low", xhigh: "high", max: "high" } },
    reasoning: { echo: [] },
    sampling: { temperature: false, topP: false, topK: false },
    tools: { maxTools: 128, toolChoice: ["auto", "none", "required"], parallelCalls: true, nameRe: NAME_RE, schemaDialect: "json-schema",
      maxSchemaDepth: 10, maxDescriptionChars: 4096, strict: "send" },
    input: { image: true, pdf: false }, cache: "automatic", streamUsage: true,
    forbiddenParams: ["top_k", "max_tokens"],
    sources: {
      dialect: "https://developers.openai.com/api/docs/guides/migrate-to-responses: Chat Completions remains supported; Responses is recommended (no Responses adapter yet)",
      maxTokensParam: "assumed: max_completion_tokens, which reasoning models require",
      effort: "assumed: low/medium/high on reasoning models; other levels are rounded",
      sampling: "assumed: reasoning models refuse non-default temperature/top_p, so none is sent",
      contextWindow: "assumed: 128,000, conservative; set an exact profile for the model",
      maxOutputTokens: "assumed: 32,000, conservative",
      toolChoice: "assumed: OpenAI takes auto, none and required",
      strict: "assumed: OpenAI honours strict function schemas",
      input: "assumed: images; PDFs refused locally until file parts are tested",
      cacheMarks: "assumed: OpenAI caches prompt prefixes automatically and reports cached_tokens",
    },
  }),
  make({
    stack: "gemini-openai", model: "*", match: /gemini/i, label: "Gemini (OpenAI compatibility)", family: "gemini", dialect: "openai-chat",
    contextWindow: 1_048_576, maxOutputTokens: 65_536, maxTokensParam: "max_tokens",
    effort: { param: "reasoning_effort", allowed: ["low", "medium", "high"], highest: "high", default: "high", gatewayDefault: null,
      aliases: { none: "low", minimal: "low", xhigh: "high", max: "high" } },
    reasoning: { echo: ["thought_signature"] },
    sampling: { temperature: true, topP: true, topK: false },
    tools: { maxTools: 128, toolChoice: ["auto", "none"], parallelCalls: true, nameRe: GEMINI_NAME_RE, schemaDialect: "gemini-openapi",
      maxSchemaDepth: 10, maxDescriptionChars: 4096, strict: "drop" },
    input: { image: true, pdf: false }, cache: "automatic", streamUsage: true,
    forbiddenParams: ["top_k", "thinking_budget", "thinkingBudget", "budget_tokens"],
    sources: {
      effort: `${GEMINI_OAI}: reasoning_effort maps to thinking levels and cannot turn thinking off on Gemini 3 or 4 (none is sent as low); xhigh only on two Gemini 4 models, so it is rounded`,
      echo: `${GEMINI_OAI}; ${GEMINI_SIG}: tool_calls[].extra_content.google.thought_signature must be echoed`,
      schemaDialect: "assumed: Gemini's OpenAPI subset, the safe choice for function declarations",
      contextWindow: "assumed: 1,048,576 (Gemini long-context family)", maxOutputTokens: "assumed: 65,536",
      maxTokensParam: "assumed: max_tokens", toolChoice: "assumed: auto/none only", strict: "assumed: dropped",
      input: "assumed: images; PDFs refused locally", cacheMarks: `${GEMINI_OAI}: implicit caching`,
    },
  }),
  make({
    stack: "xai", model: "*", match: /grok/i, label: "xAI Grok", family: "grok", dialect: "openai-chat",
    contextWindow: 131_072, maxOutputTokens: 32_000, maxTokensParam: "max_tokens",
    effort: NO_LEVELS, reasoning: { echo: [] },
    sampling: { temperature: true, topP: true, topK: false },
    tools: { maxTools: 128, toolChoice: ["auto", "none"], parallelCalls: true, nameRe: NAME_RE, schemaDialect: "json-schema",
      maxSchemaDepth: 10, maxDescriptionChars: 4096, strict: "drop" },
    input: { image: true, pdf: false }, cache: "automatic", streamUsage: true,
    forbiddenParams: ["top_k"],
    sources: {
      dialect: "apps/mutinybim-web/client/ai.ts already calls xAI at /chat/completions",
      effort: "assumed: no level is sent; which Grok models take reasoning_effort was not checked",
      contextWindow: "assumed: 131,072", maxOutputTokens: "assumed: 32,000", maxTokensParam: "assumed: max_tokens",
      toolChoice: "assumed: auto/none only", strict: "assumed: dropped", input: "assumed: images; PDFs refused locally",
      cacheMarks: "assumed: automatic prefix caching",
    },
  }),
  compatible("openrouter", "OpenRouter", OPENROUTER, {
    contextWindow: 131_072, maxOutputTokens: 32_000,
    effort: { param: "reasoning.effort", allowed: ["minimal", "low", "medium", "high", "xhigh", "max"], highest: "max", default: "medium",
      gatewayDefault: null, aliases: {} },
    reasoning: { echo: ["reasoning_details"] },
    sources: {
      effort: `${OPENROUTER}: one reasoning object, effort none..max, for every model`,
      echo: `${OPENROUTER}: send reasoning_details back unchanged with tool calls`,
      cost: `${OPENROUTER}: usage.cost on every response`,
      contextWindow: "assumed: 131,072; depends on the routed model", maxOutputTokens: "assumed: 32,000",
    },
  }),
  compatible("vllm", "vLLM", VLLM, { sources: {
    reasoning: `${VLLM}: the field is reasoning; reasoning_content is deprecated but still read`,
    toolChoice: `${VLLM}: a named choice without a tool parser is a 400; required is parser-dependent`,
    strict: `${VLLM}: the hf parser rejects strict`,
  } }),
  compatible("ollama", "Ollama", OLLAMA, {
    tools: { maxTools: 128, toolChoice: [], parallelCalls: true, nameRe: NAME_RE, schemaDialect: "json-schema",
      maxSchemaDepth: 10, maxDescriptionChars: 4096, strict: "drop" },
    effort: { param: "reasoning_effort", allowed: ["low", "medium", "high"], highest: "high", default: "medium", gatewayDefault: null,
      aliases: { minimal: "low", xhigh: "high", max: "high" } },
    sources: {
      toolChoice: `${OLLAMA}: tool_choice is not supported, so it is never sent`,
      effort: `${OLLAMA}: reasoning_effort supported; level names are model-defined (low/medium/high assumed)`,
      contextWindow: `${OLLAMA}: the context size cannot be set through the OpenAI API (num_ctx in a Modelfile); 32,768 assumed`,
    },
  }),
  compatible("llama.cpp", "llama.cpp server", LLAMACPP, { sources: {
    reasoning: `${LLAMACPP}: reasoning_format=deepseek puts thoughts in reasoning_content`,
  } }),
  compatible("openai-compatible", "Any OpenAI-compatible server", "assumed: an unknown server"),
]);

/** Every built-in profile. */
export const BUILT_IN_PROFILES: readonly LlmProfile[] = DIRECT_PROFILES;

const bareId = (model: string) => model.trim().split("/").at(-1) ?? "";

/**
 * The profile for a model behind a stack: an exact id (full, or with a vendor prefix such as `anthropic/`
 * removed), else the first profile in the stack whose `match` covers it (marked assumed), else the stack's "*"
 * profile, else the generic OpenAI-compatible one. The returned profile's `model` is the bare id asked for.
 */
export function findProfile(stack: string, model: string, profiles: readonly LlmProfile[] = BUILT_IN_PROFILES): LlmProfile {
  const bare = bareId(model);
  const inStack = profiles.filter((p) => p.stack === stack);
  const exact = inStack.find((p) => p.model === model || p.model === bare || p.model.toLowerCase() === bare.toLowerCase());
  if (exact) return exact;
  const matched = inStack.find((p) => p.match?.test(bare) && p.model !== "*") ?? inStack.find((p) => p.match?.test(bare));
  const fallback = matched ?? inStack.find((p) => p.model === "*")
    ?? profiles.find((p) => p.stack === "openai-compatible" && p.model === "*");
  if (!fallback) throw new Error(`no profile for ${stack}/${model} and no generic profile`);
  return {
    ...fallback, model: bare, id: `${fallback.stack}/${bare}`,
    sources: { ...fallback.sources, matched: `assumed: ${model} treated as ${fallback.id} by name` },
  };
}

/** A profile by its id, or undefined. */
export function profileById(id: string, profiles: readonly LlmProfile[] = BUILT_IN_PROFILES): LlmProfile | undefined {
  return profiles.find((p) => p.id === id);
}
