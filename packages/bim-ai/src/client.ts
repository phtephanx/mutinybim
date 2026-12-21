// SPDX-License-Identifier: Apache-2.0
//
// One client for every endpoint: pick the target (pinned, routed or the only one), shape the request to the model's
// profile, refuse locally what would be refused remotely, send it, retry what is worth retrying, fall back along the
// route when allowed, and write a receipt for every call. Works wherever fetch does (browser, Node, workers).
//
// Rules:
// - A 400 is never resent unchanged; only rate_limit, server and network failures are retried, after fixed
//   waits (5, 15, 30, 60, 120 s) or the longer wait the vendor asked for (retry-after-ms, retry-after; capped 300 s).
// - stream() retries only before the first piece of the answer has been handed out; complete() without a delta observer also retries a
//   stream cut short, since nothing has been handed out yet.
// - A locked endpoint is the only endpoint: a client with one may hold no other, and nothing falls back away from it.
// - Keys are resolved per call through the host's resolver and never kept, logged or put in a receipt.

import { anthropicMessagesAdapter } from "./adapters/anthropic-messages";
import type { AdapterContext, AdapterEvent, DialectAdapter } from "./adapters/adapter";
import { openAiChatAdapter } from "./adapters/openai-chat";
import { authHeaders, checkEndpoint, joinUrl, type AiEndpoint, type SecretResolver } from "./endpoint";
import { httpError, LlmError, PLAIN_WORDS, toLlmError, type LlmErrorKind } from "./errors";
import { BUILT_IN_PROFILES, findProfile, profileById, PROFILES_VERSION, type LlmProfile } from "./profiles";
import { priceFor, receiptCost, type AiPriceTable } from "./receipts";
import { createRouter, worstCaseCost, type AiRouter, type AiRouterConfig, type RouteTarget } from "./router";
import { conversationProblems, estimatePromptTokens, profileProblems, shapeRequest, stripForbidden } from "./shape";
import type { ByteSource } from "./sse";
import {
  EMPTY_USAGE, type Attempt, type Dialect, type FinishReason, type LlmEvent, type LlmMessage, type LlmReply,
  type LlmRequest, type Part, type Receipt, type Usage, type WarningCode,
} from "./types";

export interface AiFetchResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  readonly body: ByteSource | null;
  text(): Promise<string>;
}

export type AiFetch = (url: string, init: {
  method: "POST"; headers: Record<string, string>; body: string; signal: AbortSignal;
}) => Promise<AiFetchResponse>;

export interface AiClientOptions {
  readonly endpoints: readonly AiEndpoint[];
  /** Extra profiles, checked before the built-in ones. */
  readonly profiles?: readonly LlmProfile[];
  readonly router?: AiRouter | AiRouterConfig;
  /** Called once per target tried, with that call's receipt (success or failure). */
  readonly onReceipt?: (receipt: Receipt) => void;
  /** Turns a secret reference into the key, per call. Without it only endpoints with auth "none" work. */
  readonly resolveSecret?: SecretResolver;
  readonly prices?: AiPriceTable;
  readonly fetch?: AiFetch;
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly now?: () => number;
  readonly newId?: () => string;
}

export interface AiClient {
  readonly endpoints: readonly AiEndpoint[];
  readonly router: AiRouter | undefined;
  /** True when the client is locked to its one endpoint. */
  readonly locked: boolean;
  /** Streams one answer. The last event is "finish"; failures are thrown as LlmError. */
  stream(request: LlmRequest): AsyncGenerator<LlmEvent>;
  /** Assemble a reply. Observing live text opts into stream retry rules. */
  complete(request: LlmRequest, onText?: (delta: string) => void): Promise<LlmReply>;
}

const ADAPTERS: Partial<Record<Dialect, DialectAdapter>> = {
  "openai-chat": openAiChatAdapter,
  "anthropic-messages": anthropicMessagesAdapter,
};

const DEFAULT_TIMEOUT_MS = 600_000;
/** The default retry waits: 5, 15, 30, 60 and 120 seconds. */
export const DEFAULT_RETRY_WAITS_MS: readonly number[] = Object.freeze([5_000, 15_000, 30_000, 60_000, 120_000]);

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new Error("aborted")); return; }
    const onAbort = () => { clearTimeout(timer); reject(new Error("aborted")); };
    const timer = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function defaultId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return c?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function defaultFetch(): AiFetch {
  const f = (globalThis as { fetch?: unknown }).fetch;
  if (typeof f !== "function") {
    return async () => { throw new LlmError("unsupported", "This runtime has no fetch. Pass one in the client options."); };
  }
  return (url, init) => (f as (u: string, i: unknown) => Promise<AiFetchResponse>)(url, init);
}

function mergeUsage(into: Record<string, unknown>, next: Partial<Usage>): void {
  for (const [k, v] of Object.entries(next)) if (v !== null && v !== undefined) into[k] = v;
}

interface Prepared {
  readonly endpoint: AiEndpoint;
  readonly upstreamId: string;
  readonly profile: LlmProfile;
  readonly adapter: DialectAdapter;
  readonly ctx: AdapterContext;
  readonly body: string;
  readonly notes: readonly string[];
  readonly warnings: readonly { code: WarningCode; detail: string }[];
  readonly estimate: { tokens: number; costUsd: number | null };
}

export function createAiClient(options: AiClientOptions): AiClient {
  const endpoints = new Map<string, AiEndpoint>();
  for (const e of options.endpoints) {
    checkEndpoint(e);
    if (endpoints.has(e.id)) throw new LlmError("unsupported", `Two AI endpoints share the id "${e.id}". Give each its own id.`);
    endpoints.set(e.id, e);
  }
  const lockedTo = options.endpoints.find((e) => e.locked);
  if (lockedTo && endpoints.size > 1) {
    throw new LlmError("unsupported", `The AI endpoint "${lockedTo.id}" is locked, so it must be the only one. Remove the others.`, { endpoint: lockedTo.id });
  }
  const router = options.router === undefined ? undefined
    : "plan" in options.router ? options.router : createRouter(options.router);
  for (const chain of Object.values(router?.config.routes ?? {})) {
    for (const t of chain) {
      if (!endpoints.has(t.endpointId)) {
        throw new LlmError("unsupported", lockedTo
          ? `A route names "${t.endpointId}", but this setup is locked to "${lockedTo.id}". Route only to it.`
          : `A route names the AI endpoint "${t.endpointId}", which is not configured.`);
      }
    }
  }
  const profiles = [...(options.profiles ?? []), ...BUILT_IN_PROFILES];
  const fetchFn = options.fetch ?? defaultFetch();
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? Date.now;
  const newId = options.newId ?? defaultId;

  function targetsFor(request: LlmRequest): RouteTarget[] {
    if (request.endpointId !== undefined) {
      const e = endpoints.get(request.endpointId);
      if (!e) {
        throw new LlmError("unsupported", lockedTo
          ? `This setup is locked to the AI endpoint "${lockedTo.id}"; "${request.endpointId}" may not be used.`
          : `The AI endpoint "${request.endpointId}" is not configured.`, { endpoint: request.endpointId });
      }
      if (router && !router.allows(e)) {
        throw new LlmError("policy", `The AI endpoint "${e.id}" does not meet the data policy. ${PLAIN_WORDS.policy}`, { endpoint: e.id });
      }
      return [{ endpointId: e.id, logicalId: request.logicalId ?? Object.keys(e.models)[0] ?? "" }];
    }
    if (router) return router.plan(request.task, endpoints);
    const only = endpoints.size === 1 ? [...endpoints.values()][0] : undefined;
    if (!only) throw new LlmError("unsupported", "Several AI endpoints are set up: name one in the request, or add a router.");
    return [{ endpointId: only.id, logicalId: request.logicalId ?? Object.keys(only.models)[0] ?? "" }];
  }

  function prepare(target: RouteTarget, request: LlmRequest): Prepared {
    const endpoint = endpoints.get(target.endpointId) as AiEndpoint;
    const model = endpoint.models[target.logicalId];
    if (!model) {
      throw new LlmError("unsupported", `The AI endpoint "${endpoint.id}" has no model "${target.logicalId}".`, { endpoint: endpoint.id });
    }
    const profile = model.profileId ? profileById(model.profileId, profiles) : findProfile(endpoint.stack, model.upstreamId, profiles);
    if (!profile) throw new LlmError("unsupported", `No LLM profile "${model.profileId}".`, { endpoint: endpoint.id });
    const adapter = ADAPTERS[profile.dialect];
    if (!adapter || !endpoint.dialects.includes(profile.dialect)) {
      throw new LlmError("unsupported", `The AI endpoint "${endpoint.id}" does not speak ${profile.dialect}, which ${profile.id} needs.`, { endpoint: endpoint.id });
    }
    const shaped = shapeRequest(profile, request, model.upstreamId);
    const refuse = (problems: string[]) => new LlmError("bad_request",
      `Refused before sending to ${endpoint.id} (${profile.id}): ${problems.slice(0, 5).join("; ")}`, { endpoint: endpoint.id });
    const problems = conversationProblems(profile, shaped.request);
    if (problems.length) throw refuse(problems);
    const ctx: AdapterContext = { endpoint, profile, upstreamId: model.upstreamId };
    const body = adapter.body(shaped.request, ctx);
    for (const [k, v] of Object.entries(endpoint.extensions ?? {})) if (!(k in body)) body[k] = v;
    const stripped = stripForbidden(profile, body);
    const wire = profileProblems(profile, body);
    if (wire.length) throw refuse(wire);
    const promptTokens = estimatePromptTokens(shaped.request);
    return {
      endpoint, upstreamId: model.upstreamId, profile, adapter, ctx, body: JSON.stringify(body),
      notes: [...shaped.notes, ...stripped], warnings: shaped.warnings,
      estimate: {
        tokens: promptTokens + shaped.request.maxOutputTokens,
        costUsd: worstCaseCost(priceFor(options.prices, endpoint.id, model.upstreamId), promptTokens, shaped.request.maxOutputTokens),
      },
    };
  }

  function receipt(p: Prepared | undefined, target: RouteTarget, request: LlmRequest, startedAt: number, fields: {
    outcome: "ok" | "error"; errorKind: LlmErrorKind | null; finish: FinishReason | null; usage: Usage;
    llmModel: string | null; attempts: Attempt[]; requestId: string | null;
  }): Receipt {
    const endedAt = now();
    const endpoint = endpoints.get(target.endpointId);
    return {
      id: newId(), at: new Date(startedAt).toISOString(), endedAt: new Date(endedAt).toISOString(), ms: endedAt - startedAt,
      outcome: fields.outcome, errorKind: fields.errorKind,
      endpointId: target.endpointId, aiVendor: endpoint?.aiVendor ?? endpoint?.stack ?? "unknown",
      dialect: p?.profile.dialect ?? endpoint?.dialects[0] ?? "openai-chat",
      upstreamId: p?.upstreamId ?? endpoint?.models[target.logicalId]?.upstreamId ?? target.logicalId,
      llmModel: fields.llmModel, profile: { id: p?.profile.id ?? "", version: PROFILES_VERSION },
      task: request.task ?? null, finish: fields.finish, usage: fields.usage,
      cost: p && endpoint ? receiptCost(endpoint, p.upstreamId, fields.usage, options.prices) : { usd: null, source: "unknown" },
      shaped: p?.notes ?? [], attempts: fields.attempts, requestId: fields.requestId, tag: request.tag ?? null,
    };
  }

  function emit(r: Receipt): void {
    router?.record(r);
    options.onReceipt?.(r);
  }

  async function* execute(request: LlmRequest, live: boolean): AsyncGenerator<LlmEvent> {
    const targets = targetsFor(request);
    let lastError: LlmError | undefined;
    for (const [t, target] of targets.entries()) {
      const startedAt = now();
      const attempts: Attempt[] = [];
      let prepared: Prepared | undefined;
      let committed = false;
      try {
        prepared = prepare(target, request);
        router?.check({ ...prepared.estimate, target: `${target.endpointId}/${prepared.upstreamId}` });
        const p = prepared;
        yield { type: "start", endpointId: p.endpoint.id, upstreamId: p.upstreamId, target: t + 1 };
        for (const w of p.warnings) yield { type: "warning", code: w.code, detail: w.detail };
        const waits = p.endpoint.limits?.retryWaitsMs ?? DEFAULT_RETRY_WAITS_MS;
        for (let attempt = 0; ; attempt++) {
          const t0 = now();
          const controller = new AbortController();
          const onAbort = () => controller.abort();
          if (request.signal?.aborted) controller.abort();
          request.signal?.addEventListener("abort", onAbort, { once: true });
          const timer = setTimeout(() => controller.abort(), p.endpoint.limits?.timeoutMs ?? DEFAULT_TIMEOUT_MS);
          let status: number | null = null;
          try {
            if (request.signal?.aborted) throw new LlmError("aborted", PLAIN_WORDS.aborted, { endpoint: p.endpoint.id });
            const headers = { ...p.adapter.headers(p.ctx), ...(p.endpoint.headers ?? {}), ...(await authHeaders(p.endpoint, options.resolveSecret)) };
            const res = await fetchFn(joinUrl(p.endpoint.baseUrl, p.adapter.path), { method: "POST", headers, body: p.body, signal: controller.signal });
            status = res.status;
            const requestId = res.headers.get("x-request-id") ?? res.headers.get("request-id");
            if (!res.ok) throw httpError(res.status, (await res.text().catch(() => "")).slice(0, 4000), p.endpoint.id, res.headers);
            if (!res.body) throw new LlmError("network", `${PLAIN_WORDS.network} (${p.endpoint.id}: an empty reply)`, { endpoint: p.endpoint.id });
            const parts: Part[] = [];
            const usage: Record<string, unknown> = { ...EMPTY_USAGE };
            let llmModel: string | null = null;
            let finish: FinishReason = "other";
            const buffered: LlmEvent[] = [];
            for await (const ev of p.adapter.parse(res.body, p.ctx) as AsyncGenerator<AdapterEvent>) {
              if (request.signal?.aborted) throw new LlmError("aborted", PLAIN_WORDS.aborted, { endpoint: p.endpoint.id });
              let event: LlmEvent | undefined;
              if (ev.type === "text-delta" || ev.type === "reasoning-delta" || ev.type === "tool-input-start" || ev.type === "tool-input-delta") event = ev;
              else if (ev.type === "part") {
                parts.push(ev.part);
                if (ev.part.type === "tool-call") {
                  const { id, name, input, opaque } = ev.part;
                  event = { type: "tool-call", id, name, input, ...(opaque ? { opaque } : {}) };
                }
              } else if (ev.type === "usage") mergeUsage(usage, ev.usage);
              else if (ev.type === "response-model") llmModel = ev.model;
              else if (ev.type === "done") finish = ev.reason;
              if (!event) continue;
              if (live) { committed = true; yield event; } else buffered.push(event);
            }
            if (request.signal?.aborted) throw new LlmError("aborted", PLAIN_WORDS.aborted, { endpoint: p.endpoint.id });
            yield* buffered;
            attempts.push({ endpointId: p.endpoint.id, upstreamId: p.upstreamId, status, errorKind: null, ms: now() - t0 });
            const message: LlmMessage = { role: "assistant", parts };
            const r = receipt(p, target, request, startedAt, {
              outcome: "ok", errorKind: null, finish, usage: usage as unknown as Usage, llmModel, attempts, requestId,
            });
            emit(r);
            yield { type: "finish", reason: finish, usage: r.usage, message, receipt: r };
            return;
          } catch (caught) {
            const err = toLlmError(caught, p.endpoint.id, request.signal);
            attempts.push({ endpointId: p.endpoint.id, upstreamId: p.upstreamId, status, errorKind: err.kind, ms: now() - t0 });
            const wait = waits[attempt];
            if (!err.retryable || committed || wait === undefined) throw err;
            try {
              await sleep(Math.max(wait, err.retryAfterMs ?? 0), request.signal);
            } catch {
              throw new LlmError("aborted", PLAIN_WORDS.aborted, { endpoint: p.endpoint.id });
            }
          } finally {
            clearTimeout(timer);
            request.signal?.removeEventListener("abort", onAbort);
          }
        }
      } catch (caught) {
        const err = toLlmError(caught, target.endpointId, request.signal);
        emit(receipt(prepared, target, request, startedAt, {
          outcome: "error", errorKind: err.kind, finish: null, usage: EMPTY_USAGE, llmModel: null, attempts, requestId: null,
        }));
        lastError = err;
        const next = targets[t + 1];
        if (committed || !next || !router || !router.shouldFallBack(err.kind)) throw err;
        yield { type: "warning", code: "fallback",
          detail: `${target.endpointId}/${target.logicalId} failed (${err.kind}); trying ${next.endpointId}/${next.logicalId}` };
      }
    }
    throw lastError ?? new LlmError("unsupported", "No AI endpoint could take this request.");
  }

  return {
    endpoints: options.endpoints,
    router,
    locked: lockedTo !== undefined,
    stream: (request) => execute(request, true),
    async complete(request, onText) {
      const warnings: { code: WarningCode; detail: string }[] = [];
      for await (const ev of execute(request, !!onText)) {
        if (ev.type === "text-delta") onText?.(ev.delta);
        if (ev.type === "warning") warnings.push({ code: ev.code, detail: ev.detail });
        if (ev.type !== "finish") continue;
        const parts = ev.message.parts;
        return {
          message: ev.message,
          text: parts.map((p) => (p.type === "text" ? p.text : "")).join(""),
          reasoning: parts.map((p) => (p.type === "reasoning" ? p.text : "")).join(""),
          toolCalls: parts.flatMap((p) => (p.type === "tool-call" ? [{ id: p.id, name: p.name, input: p.input }] : [])),
          finish: ev.reason, usage: ev.usage, receipt: ev.receipt, warnings,
        };
      }
      throw new LlmError("network", `${PLAIN_WORDS.network} (the answer ended without finishing)`);
    },
  };
}
