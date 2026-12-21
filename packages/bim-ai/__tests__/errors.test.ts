// SPDX-License-Identifier: Apache-2.0
//
// Errors map to kinds a person can act on, and only the right kinds are retryable.

import { httpError, kindForStatus, LlmError, PLAIN_WORDS, retryAfterMs, streamError, toLlmError } from "../src";

const headers = (h: Record<string, string>) => ({ get: (n: string) => h[n.toLowerCase()] ?? null });

describe("error kinds", () => {
  it.each([
    [401, "", "auth"], [403, "", "auth"], [402, "", "budget"], [429, "", "rate_limit"], [400, "bad field", "bad_request"],
    [404, "model not found", "bad_request"], [422, "", "bad_request"], [400, "maximum context length is 8192 tokens", "context_overflow"],
    [413, "", "context_overflow"], [408, "", "network"], [409, "", "server"], [500, "", "server"], [529, "overloaded", "server"],
  ])("HTTP %i %s -> %s", (status, body, kind) => {
    expect(kindForStatus(status, body)).toBe(kind);
  });

  it("retries only rate_limit, server and network", () => {
    const kinds = Object.keys(PLAIN_WORDS) as (keyof typeof PLAIN_WORDS)[];
    expect(kinds.filter((k) => new LlmError(k, "x").retryable).sort()).toEqual(["network", "rate_limit", "server"]);
  });

  it("maps vendor error types sent inside a stream", () => {
    expect(streamError({ type: "overloaded_error" }, "e").kind).toBe("server");
    expect(streamError({ type: "rate_limit_error" }, "e").kind).toBe("rate_limit");
    expect(streamError({ type: "authentication_error" }, "e").kind).toBe("auth");
    expect(streamError({ type: "invalid_request_error", message: "prompt is too long" }, "e").kind).toBe("context_overflow");
    expect(streamError({ code: 429 }, "e").kind).toBe("rate_limit");
    expect(streamError({ message: "boom" }, "e").kind).toBe("server");
  });

  it("reads retry-after in milliseconds, seconds or as a date, capped at five minutes", () => {
    expect(retryAfterMs(headers({ "retry-after-ms": "1500" }))).toBe(1500);
    expect(retryAfterMs(headers({ "retry-after": "12" }))).toBe(12_000);
    expect(retryAfterMs(headers({ "retry-after": "9999" }))).toBe(300_000);
    const now = Date.parse("2026-12-14T10:00:00Z");
    expect(retryAfterMs(headers({ "retry-after": "Mon, 14 Dec 2026 10:00:30 GMT" }), now)).toBe(30_000);
    expect(retryAfterMs(headers({}))).toBeUndefined();
    expect(httpError(429, "slow down", "ep", headers({ "retry-after": "3" })).retryAfterMs).toBe(3000);
  });

  it("tells aborts from network failures, and gives plain words with what to do next", () => {
    const abort = new AbortController();
    abort.abort();
    expect(toLlmError(new Error("x"), "ep", abort.signal).kind).toBe("aborted");
    expect(toLlmError(new TypeError("fetch failed"), "ep").kind).toBe("network");
    for (const text of Object.values(PLAIN_WORDS)) expect(text).toMatch(/\.$/);
    expect(httpError(401, "no", "anthropic").message).toMatch(/Check the key in Settings/);
  });
});
