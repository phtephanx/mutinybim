// SPDX-License-Identifier: Apache-2.0
//
// An endpoint is any address that speaks one or more dialects: a vendor API, a gateway, a proxy, a server in the
// building. The config can be committed, shared and logged: it holds a reference to the secret, never the secret.

import type { Dialect } from "./types";
import { LlmError } from "./errors";

export interface AiEndpointModel {
  /** The id sent on the wire: "claude-opus-5-5", "openai/gpt-5", "anthropic/claude-sonnet-5", ... */
  readonly upstreamId: string;
  /** A profile id to use instead of the one looked up by (stack, upstreamId). */
  readonly profileId?: string;
}

export interface AiEndpointAuth {
  /** How the secret is sent. Cloud signatures (SigV4, service accounts) are not supported here. */
  readonly scheme: "bearer" | "x-api-key" | "header" | "none";
  /** The header name for scheme "header". */
  readonly headerName?: string;
  /** Where the secret lives, resolved per call by the host: "env:MUTINYBIM_AI_KEY", "browser:mutinybim.ai.v2", ... */
  readonly secretRef?: string;
}

export interface AiEndpoint {
  /** Stable id used in routes and receipts: "anthropic-direct", "openrouter-user", "local-proxy". */
  readonly id: string;
  readonly label?: string;
  /** The company serving the model, for receipts: "anthropic", "openai", "gateway:openrouter", ... Defaults to the stack. */
  readonly aiVendor?: string;
  /** Which profile family applies: "anthropic", "openai", "gemini-openai", "xai", "openrouter", "vllm", "ollama", "llama.cpp", "openai-compatible". */
  readonly stack: string;
  /** The dialects this address speaks, in order of preference. */
  readonly dialects: readonly Dialect[];
  /** Any URL; https is required except for localhost. Without a trailing path ("https://api.anthropic.com/v1"). */
  readonly baseUrl: string;
  readonly auth: AiEndpointAuth;
  /** Extra headers sent as is (anthropic-version, workspace ids, gateway headers). Never put a key here. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Logical model name -> what this endpoint calls it. */
  readonly models: Readonly<Record<string, AiEndpointModel>>;
  /** Gateway-only body fields (OpenRouter `provider`, Vercel `providerOptions`), merged into every body unchanged. */
  readonly extensions?: Readonly<Record<string, unknown>>;
  readonly dataPolicy?: {
    /** The endpoint keeps no prompts or answers (zero data retention). */
    readonly zdr?: boolean;
    /** The endpoint does not train on prompts or answers. */
    readonly noTraining?: boolean;
    readonly region?: string;
  };
  readonly limits?: {
    /** Whole-call timeout; default 10 minutes. */
    readonly timeoutMs?: number;
    /**
     * Waits before each retry of a rate_limit, server or network failure; the number of entries is the number of
     * retries. Default 5, 15, 30, 60, 120 seconds. A longer retry-after wins, capped at 300 s.
     */
    readonly retryWaitsMs?: readonly number[];
  };
  /** Where the cost in a receipt comes from: the endpoint's reported cost, the caller's price table, or nowhere. */
  readonly costSource?: "endpoint" | "price-table" | "none";
  /** True only if the address answers browser calls (CORS) and the key belongs to the person in the browser. */
  readonly browserSafe?: boolean;
  /** Single-endpoint mode: no call may go anywhere else, and no fallback leaves this endpoint. */
  readonly locked?: boolean;
}

/** Returns the secret for a reference, or undefined. Supplied by the host; this package never stores a key. */
export type SecretResolver = (reference: string, endpoint: AiEndpoint) => string | undefined | Promise<string | undefined>;

const LOCAL_RE = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i;

/** Problems with an endpoint config, or an empty list. */
export function endpointProblems(endpoint: AiEndpoint): string[] {
  const problems: string[] = [];
  const where = `endpoint ${endpoint.id || "(no id)"}`;
  if (!endpoint.id) problems.push(`${where}: no id`);
  if (!endpoint.stack) problems.push(`${where}: no stack`);
  if (!endpoint.dialects.length) problems.push(`${where}: no dialects`);
  if (!/^https:\/\//i.test(endpoint.baseUrl) && !LOCAL_RE.test(endpoint.baseUrl)) {
    problems.push(`${where}: baseUrl must use https (plain http only for localhost)`);
  }
  if (endpoint.auth.scheme === "header" && !endpoint.auth.headerName) problems.push(`${where}: auth scheme "header" needs a header name`);
  if (endpoint.auth.scheme !== "none" && !endpoint.auth.secretRef) problems.push(`${where}: auth needs a secret reference`);
  for (const [name, value] of Object.entries(endpoint.headers ?? {})) {
    if (/^(authorization|x-api-key)$/i.test(name) || /^(sk-|Bearer\s)/.test(value)) {
      problems.push(`${where}: header ${name} looks like a key; put a secret reference in auth instead`);
    }
  }
  if (!Object.keys(endpoint.models).length) problems.push(`${where}: no models`);
  return problems;
}

/** Throws LlmError("unsupported") when the config has problems. */
export function checkEndpoint(endpoint: AiEndpoint): void {
  const problems = endpointProblems(endpoint);
  if (problems.length) throw new LlmError("unsupported", `The AI endpoint settings need fixing: ${problems.join("; ")}`, { endpoint: endpoint.id });
}

/** The auth headers for one call. The key is resolved now and never kept. */
export async function authHeaders(endpoint: AiEndpoint, resolve: SecretResolver | undefined): Promise<Record<string, string>> {
  const { auth } = endpoint;
  if (auth.scheme === "none") return {};
  const key = auth.secretRef && resolve ? await resolve(auth.secretRef, endpoint) : undefined;
  if (!key) {
    throw new LlmError("auth", `No key is set for ${endpoint.label ?? endpoint.id}. Add one in Settings, then try again.`, { endpoint: endpoint.id });
  }
  if (auth.scheme === "bearer") return { authorization: `Bearer ${key}` };
  if (auth.scheme === "x-api-key") return { "x-api-key": key };
  return { [String(auth.headerName).toLowerCase()]: key };
}

/** Joins a base URL and a path without doubling the slash. */
export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}
