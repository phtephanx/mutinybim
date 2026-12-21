// SPDX-License-Identifier: Apache-2.0
//
// Every failure is an LlmError with a kind a person can act on. Only rate_limit, server and network are ever retried;
// a request the vendor refused (bad_request, context_overflow) is never sent again unchanged.

export type LlmErrorKind =
  /** The key is missing, wrong or not allowed to use this model. */
  | "auth"
  /** Too many requests; retried after the wait the vendor asks for. */
  | "rate_limit"
  /** The vendor refused the request as written. Never resent unchanged. */
  | "bad_request"
  /** The conversation no longer fits the model's context window. Shorten it, then try again. */
  | "context_overflow"
  /** The vendor failed or is overloaded. Retried with backoff. */
  | "server"
  /** The connection failed, dropped or timed out. Retried with backoff. */
  | "network"
  /** The caller cancelled. */
  | "aborted"
  /** Refused locally: the endpoint, dialect, model or setting is not supported or not allowed (locked mode, policy). */
  | "unsupported"
  /** Refused locally or by the vendor: a token or money budget is spent (HTTP 402 lands here too). */
  | "budget"
  /** Refused locally: no endpoint meets the data policy (zero retention, no training, region). */
  | "policy";

const RETRYABLE: ReadonlySet<LlmErrorKind> = new Set(["rate_limit", "server", "network"]);

export interface LlmErrorDetails {
  readonly status?: number;
  readonly retryAfterMs?: number;
  readonly endpoint?: string;
  readonly cause?: unknown;
}

export class LlmError extends Error {
  readonly kind: LlmErrorKind;
  readonly status: number | undefined;
  readonly retryAfterMs: number | undefined;
  readonly endpoint: string | undefined;

  constructor(kind: LlmErrorKind, message: string, details: LlmErrorDetails = {}) {
    super(message, details.cause === undefined ? undefined : { cause: details.cause });
    this.name = "LlmError";
    this.kind = kind;
    this.status = details.status;
    this.retryAfterMs = details.retryAfterMs;
    this.endpoint = details.endpoint;
  }

  get retryable(): boolean {
    return RETRYABLE.has(this.kind);
  }
}

export const isLlmError = (e: unknown): e is LlmError => e instanceof LlmError;

/** What a person reads for each kind: what happened and what to do next. */
export const PLAIN_WORDS: Readonly<Record<LlmErrorKind, string>> = Object.freeze({
  auth: "The AI vendor did not accept the key. Check the key in Settings, or that it may use this model.",
  rate_limit: "The AI vendor is busy with too many requests. Wait a moment and try again.",
  bad_request: "The AI vendor refused the request. Try a different model, or report this if it keeps happening.",
  context_overflow: "The conversation is too long for this model. Start a new conversation or pick a model with a larger window.",
  server: "The AI vendor had a problem on its side. Try again in a minute.",
  network: "Could not reach the AI vendor. Check the address and your connection, then try again.",
  aborted: "The request was cancelled.",
  unsupported: "This AI setup is not supported or not allowed here. Check the endpoint and model settings.",
  budget: "The spending limit for AI is used up. Raise the limit or wait for it to reset.",
  policy: "No AI endpoint here meets the data policy for this work. Add one that does, or ask an admin to change the policy.",
});

const CONTEXT_RE = /context.?(length|window)|prompt is too long|maximum prompt length|too many tokens|exceed[^.]{0,40}(token|context)/i;

/** Milliseconds from `retry-after-ms`, or `retry-after` in seconds or as an HTTP date; capped. */
export function retryAfterMs(headers: { get(name: string): string | null } | undefined, now = Date.now(), capMs = 300_000): number | undefined {
  if (!headers) return undefined;
  const ms = Number(headers.get("retry-after-ms"));
  if (Number.isFinite(ms) && ms > 0) return Math.min(ms, capMs);
  const raw = headers.get("retry-after");
  if (!raw) return undefined;
  const sec = Number(raw);
  if (Number.isFinite(sec) && sec >= 0) return Math.min(sec * 1000, capMs);
  const at = Date.parse(raw);
  if (Number.isFinite(at)) return Math.min(Math.max(at - now, 0), capMs);
  return undefined;
}

/** The kind for an HTTP status and its body text. */
export function kindForStatus(status: number, body = ""): LlmErrorKind {
  if (status === 401 || status === 403) return "auth";
  if (status === 402) return "budget";
  if (status === 429) return "rate_limit";
  if (status === 413 || ((status === 400 || status === 422) && CONTEXT_RE.test(body))) return "context_overflow";
  if (status === 408) return "network";
  if (status === 409 || status >= 500) return "server";
  return "bad_request";
}

/** An LlmError from a failed HTTP response. */
export function httpError(status: number, body: string, endpoint: string, headers?: { get(name: string): string | null }): LlmError {
  const kind = kindForStatus(status, body);
  return new LlmError(kind, `${PLAIN_WORDS[kind]} (HTTP ${status} from ${endpoint}: ${body.slice(0, 300)})`, {
    status, endpoint, retryAfterMs: retryAfterMs(headers),
  });
}

/** Provider error types sent inside a stream (Anthropic `error` events, OpenAI-style `{error: {...}}` chunks). */
const TYPE_KINDS: Readonly<Record<string, LlmErrorKind>> = {
  authentication_error: "auth", permission_error: "auth", invalid_api_key: "auth",
  rate_limit_error: "rate_limit", rate_limit_exceeded: "rate_limit",
  overloaded_error: "server", api_error: "server", server_error: "server", timeout_error: "network",
  invalid_request_error: "bad_request", invalid_value: "bad_request", invalid_prompt: "bad_request", not_found_error: "bad_request",
  context_length_exceeded: "context_overflow", request_too_large: "context_overflow",
};

/** An LlmError from an error object the endpoint sent inside the stream. */
export function streamError(error: Record<string, unknown>, endpoint: string): LlmError {
  const text = JSON.stringify(error).slice(0, 300);
  let kind: LlmErrorKind = TYPE_KINDS[String(error.type)] ?? TYPE_KINDS[String(error.code)] ?? "server";
  const code = Number(error.code);
  if (kind === "server" && Number.isInteger(code) && code >= 400) kind = kindForStatus(code, text);
  if ((kind === "bad_request" || kind === "server") && CONTEXT_RE.test(text)) kind = "context_overflow";
  return new LlmError(kind, `${PLAIN_WORDS[kind]} (in-stream error from ${endpoint}: ${text})`, { endpoint });
}

/** Wraps anything thrown by fetch or a stream read. */
export function toLlmError(caught: unknown, endpoint: string, signal?: AbortSignal): LlmError {
  if (caught instanceof LlmError) return caught;
  if (signal?.aborted) return new LlmError("aborted", PLAIN_WORDS.aborted, { endpoint, cause: caught });
  const message = caught instanceof Error ? caught.message : String(caught);
  return new LlmError("network", `${PLAIN_WORDS.network} (${endpoint}: ${message.slice(0, 200)})`, { endpoint, cause: caught });
}
