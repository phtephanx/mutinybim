// SPDX-License-Identifier: Apache-2.0
//
// @permitzip/bim-ai: the LLM layer shared by the web app, the CLI and a future in-editor agent.
// Vendor-neutral types, profiles keyed by serving stack and model, request shaping, two fetch adapters
// (OpenAI Chat Completions and Anthropic Messages), a client with retries, a rule-based router with budgets and data
// policy, and receipts. Layer 1: imports no @permitzip package and has no runtime dependencies.

export * from "./types";
export * from "./errors";
export * from "./endpoint";
export * from "./profiles";
export {
  conversationProblems, CONTEXT_MARGIN_TOKENS, effortFor, estimatePromptTokens, forbiddenKeys, MIN_OUTPUT_TOKENS, outputLimit,
  profileProblems, sanitizeSchema, sanitizeTool, shapeRequest, stripForbidden, type Shaped, type ShapedRequest,
} from "./shape";
export { readSse, type ByteSource, type SseEvent } from "./sse";
export { parseToolInput, type AdapterContext, type AdapterEvent, type DialectAdapter } from "./adapters/adapter";
export { chatUsage, markCache, openAiChatAdapter } from "./adapters/openai-chat";
export { ANTHROPIC_VERSION, anthropicMessagesAdapter, messagesUsage } from "./adapters/anthropic-messages";
export * from "./receipts";
export * from "./router";
export * from "./client";
