// SPDX-License-Identifier: Apache-2.0
//
// One adapter per wire dialect. An adapter turns a shaped request into a body and a vendor's stream into events;
// it never retries, routes or counts money (the client does that).

import type { AiEndpoint } from "../endpoint";
import type { LlmProfile } from "../profiles";
import type { ShapedRequest } from "../shape";
import type { ByteSource } from "../sse";
import type { Dialect, FinishReason, Part, Usage } from "../types";

export interface AdapterContext {
  readonly endpoint: AiEndpoint;
  readonly profile: LlmProfile;
  /** The upstream model id sent on the wire. */
  readonly upstreamId: string;
}

/** What an adapter yields while it reads a stream. */
export type AdapterEvent =
  | { readonly type: "text-delta"; readonly delta: string }
  | { readonly type: "reasoning-delta"; readonly delta: string }
  | { readonly type: "tool-input-start"; readonly id: string; readonly name: string }
  | { readonly type: "tool-input-delta"; readonly id: string; readonly delta: string }
  /** A finished part of the assistant message, in order. */
  | { readonly type: "part"; readonly part: Part }
  | { readonly type: "usage"; readonly usage: Partial<Usage> }
  | { readonly type: "response-model"; readonly model: string }
  | { readonly type: "done"; readonly reason: FinishReason };

export interface DialectAdapter {
  readonly dialect: Dialect;
  /** The path after the endpoint's base URL. */
  readonly path: string;
  /** Headers besides auth and the endpoint's own. */
  headers(ctx: AdapterContext): Record<string, string>;
  body(request: ShapedRequest, ctx: AdapterContext): Record<string, unknown>;
  /** Throws LlmError for an in-stream error or a stream cut before its end. */
  parse(source: ByteSource, ctx: AdapterContext): AsyncGenerator<AdapterEvent>;
}

/** The input of a tool call from its JSON text: an object, `{}` for empty text, or the text itself when unparsable. */
export function parseToolInput(text: string): unknown {
  if (!text.trim()) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Ignore malformed and non-object SSE data before interpreting any vendor event names. */
export function parseStreamObject(data: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(data);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

export const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
