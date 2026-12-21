/**
 * Bring-your-own AI in the browser (client/ai.ts on @permitzip/bim-ai): what is sent to each vendor, the streamed
 * answer, the plain words for each failure, Stop, and moving settings saved under mutinybim.ai.v1 to v2 without
 * losing the key. Recorded replies only: no test reaches a network.
 */
import { AiError, askStream, DEFAULT_MODELS, forgetAiSettings, LEGACY_STORAGE_KEY, modelChoices, profileFor, readAiSettings, saveAiSettings, STORAGE_KEY, type AiSettings } from "../client/ai";
import { askAboutModel } from "../client/ask-model";
import type { AiFetch } from "@permitzip/bim-ai";

const KEY = "sk-test-not-a-real-key-0123456789";

interface Sent { readonly url: string; readonly headers: Record<string, string>; readonly body: Record<string, unknown> }
interface Reply { readonly status?: number; readonly chunks?: readonly string[]; readonly text?: string; readonly hang?: boolean }

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/** A fetch that answers from a recording and keeps what was sent. A `hang` reply stops after its chunks until aborted. */
function recorded(reply: Reply | Error): { fetch: AiFetch; sent: Sent[] } {
  const sent: Sent[] = [];
  const fetch: AiFetch = async (url, init) => {
    sent.push({ url, headers: init.headers, body: JSON.parse(init.body) as Record<string, unknown> });
    if (reply instanceof Error) throw reply;
    const status = reply.status ?? 200;
    async function* body(): AsyncGenerator<Uint8Array> {
      for (const c of reply instanceof Error ? [] : reply.chunks ?? []) yield bytes(c);
      if (!(reply instanceof Error) && reply.hang) {
        await new Promise((_, reject) => {
          const stop = () => reject(new DOMException("aborted", "AbortError"));
          if (init.signal.aborted) stop();
          else init.signal.addEventListener("abort", stop, { once: true });
        });
      }
    }
    return { ok: status >= 200 && status < 300, status, headers: { get: () => null }, body: body(), text: async () => reply.text ?? "" };
  };
  return { fetch, sent };
}

const sse = (chunks: readonly unknown[], done = true) => [...chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`), ...(done ? ["data: [DONE]\n\n"] : [])];
const chat = (...pieces: string[]) => sse([
  ...pieces.map((content, i) => ({ ...(i === 0 ? { model: "served" } : {}), choices: [{ index: 0, delta: { content } }] })),
  { choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 12, completion_tokens: 4 } },
]);
const messages = (...pieces: string[]) => [
  { type: "message_start", message: { id: "msg_1", model: "claude-sonnet-5-5", usage: { input_tokens: 20, output_tokens: 1 } } },
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  ...pieces.map((text) => ({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } })),
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 7 } },
  { type: "message_stop" },
].map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);

/** The one call that was sent. */
function first(sent: readonly Sent[]): Sent {
  const call = sent[0];
  if (!call) throw new Error("nothing was sent");
  return call;
}

const settings = (over: Partial<AiSettings>): AiSettings => ({ provider: "openai", key: KEY, model: "", baseUrl: "", ...over });
const question = { system: "You help.", question: "How many walls?" };

async function asked(s: AiSettings, reply: Reply | Error) {
  const { fetch, sent } = recorded(reply);
  const deltas: string[] = [];
  const result = await askStream(s, { ...question, fetch, onText: (d) => deltas.push(d) }).then((text) => ({ text }), (error: unknown) => ({ error }));
  return { ...result, sent, deltas };
}

beforeEach(() => {
  window.localStorage.clear();
  jest.spyOn(console, "error").mockImplementation(() => {});
});

describe("each vendor gets its own call, straight from the browser, and the answer streams", () => {
  test("Anthropic: Messages API, the key in x-api-key, the browser header, the usual model", async () => {
    const r = await asked(settings({ provider: "anthropic" }), { chunks: messages("Twelve ", "walls.") });
    expect(r).toMatchObject({ text: "Twelve walls." });
    expect(r.deltas).toEqual(["Twelve ", "walls."]);
    expect(r.sent).toHaveLength(1);
    const call = first(r.sent);
    expect(call.url).toBe("https://api.anthropic.com/v1/messages");
    expect(call.headers).toMatchObject({ "x-api-key": KEY, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" });
    expect(call.headers.authorization).toBeUndefined();
    expect(call.body).toMatchObject({ model: DEFAULT_MODELS.anthropic, stream: true, max_tokens: 4096, output_config: { effort: "low" } });
    expect(call.body.system).toEqual([expect.objectContaining({ type: "text", text: "You help." })]);
  });

  test("OpenAI: Chat Completions with a bearer key and a low reasoning effort", async () => {
    const r = await asked(settings({ provider: "openai" }), { chunks: chat("Twelve ", "walls", ".") });
    expect(r).toMatchObject({ text: "Twelve walls." });
    expect(r.deltas).toEqual(["Twelve ", "walls", "."]);
    expect(first(r.sent).url).toBe("https://api.openai.com/v1/chat/completions");
    expect(first(r.sent).headers.authorization).toBe(`Bearer ${KEY}`);
    expect(first(r.sent).body).toMatchObject({ model: "gpt-5-mini", stream: true, reasoning_effort: "low", max_completion_tokens: 4096 });
  });

  test("xAI: its own address, the typed model, no reasoning level (its profile takes none)", async () => {
    const r = await asked(settings({ provider: "xai", model: "grok-4" }), { chunks: chat("Twelve walls.") });
    expect(r).toMatchObject({ text: "Twelve walls." });
    expect(first(r.sent).url).toBe("https://api.x.ai/v1/chat/completions");
    expect(first(r.sent).body).toMatchObject({ model: "grok-4" });
    expect(first(r.sent).body.reasoning_effort).toBeUndefined();
  });

  test("OpenRouter: the gateway address, its auto model and its reasoning object", async () => {
    const r = await asked(settings({ provider: "openrouter" }), { chunks: chat("Twelve walls.") });
    expect(r).toMatchObject({ text: "Twelve walls." });
    expect(first(r.sent).url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(first(r.sent).headers.authorization).toBe(`Bearer ${KEY}`);
    expect(first(r.sent).body).toMatchObject({ model: "openrouter/auto", reasoning: { effort: "low" } });
  });

  test("Another OpenAI-style address: https only, the typed model, a trailing slash is fine", async () => {
    const r = await asked(settings({ provider: "compatible", baseUrl: "https://llm.example.org/v1/", model: "local-model" }), { chunks: chat("Twelve walls.") });
    expect(r).toMatchObject({ text: "Twelve walls." });
    expect(first(r.sent).url).toBe("https://llm.example.org/v1/chat/completions");
    expect(first(r.sent).body).toMatchObject({ model: "local-model" });
  });

  test("the key is only ever a header: never in the address or the body", async () => {
    for (const provider of ["anthropic", "openai", "xai", "openrouter"] as const) {
      const r = await asked(settings({ provider }), { chunks: provider === "anthropic" ? messages("ok") : chat("ok") });
      expect(first(r.sent).url).not.toContain(KEY);
      expect(JSON.stringify(first(r.sent).body)).not.toContain(KEY);
    }
  });
});

describe("failures read as plain words, as before", () => {
  const words = async (s: AiSettings, reply: Reply | Error) => {
    const r = await asked(s, reply);
    expect("error" in r && r.error).toBeInstanceOf(AiError);
    return (r as { error: AiError }).error.message;
  };

  test.each([
    [401, "Anthropic refused the key. Check it in Settings → Your AI (it may be mistyped, revoked or out of credit)."],
    [403, "Anthropic refused the key. Check it in Settings → Your AI (it may be mistyped, revoked or out of credit)."],
    [404, "Anthropic doesn't know that model name. Pick the usual one in Settings → Your AI."],
    [429, "Anthropic says you've hit your rate limit or spending limit. Wait a minute or check your Anthropic account."],
    [402, "Anthropic says your account is out of credit or over its spending limit. Check your Anthropic account."],
    [500, "Anthropic had a problem answering. Try again in a minute."],
    [529, "Anthropic had a problem answering. Try again in a minute."],
  ])("HTTP %i", async (status, expected) => {
    expect(await words(settings({ provider: "anthropic" }), { status, text: "{}" })).toBe(expected);
  });

  test("a 400 that names an unknown model is the unknown-model message; any other 400 names the status", async () => {
    expect(await words(settings({ provider: "openai", model: "gpt-nope" }), { status: 400, text: '{"error":{"code":"model_not_found","message":"The model `gpt-nope` does not exist"}}' }))
      .toBe("OpenAI doesn't know that model name. Pick the usual one in Settings → Your AI.");
    expect(await words(settings({ provider: "openai" }), { status: 400, text: '{"error":{"message":"bad field"}}' }))
      .toBe("OpenAI answered with an error (400). Try another model in Settings → Your AI.");
  });

  test("a prompt that is too long says so", async () => {
    expect(await words(settings({ provider: "openrouter" }), { status: 400, text: "This model's maximum context length is 8192 tokens" }))
      .toMatch(/too long for this AI model/);
  });

  test("a failed connection (no CORS, offline) points to Connect an assistant", async () => {
    expect(await words(settings({ provider: "xai" }), new TypeError("Failed to fetch")))
      .toBe("Couldn't reach xAI from this browser. Check your connection. If it keeps failing, xAI may not accept requests from web pages; connect your assistant app instead (Connect an assistant).");
  });

  test("an error inside the stream gets the same words", async () => {
    const overloaded = [`event: error\ndata: ${JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } })}\n\n`];
    expect(await words(settings({ provider: "anthropic" }), { chunks: overloaded })).toBe("Anthropic had a problem answering. Try again in a minute.");
  });

  test("no retries: a 429 is shown at once, after one call", async () => {
    const r = await asked(settings({ provider: "openai" }), { status: 429, text: "{}" });
    expect(r.sent).toHaveLength(1);
  });

  test.each([
    { delta: { refusal: "declined" }, finish_reason: "stop" },
    { delta: {}, finish_reason: "content_filter" },
  ])("a refused stream after partial text does not finish successfully", async (last) => {
    const reply = recorded({ chunks: sse([{ choices: [{ delta: { content: "partial" } }] }, { choices: [last] }]) });
    await expect(askStream(settings({ provider: "openai" }), { system: "summary", question: "read", fetch: reply.fetch }))
      .rejects.toThrow(/declined/);
    expect(reply.sent).toHaveLength(1);
  });

  test("an empty answer, a refusal, a bad address and a missing model name", async () => {
    expect(await words(settings({ provider: "openai" }), { chunks: chat("") })).toBe("OpenAI answered, but with nothing this page can show.");
    const refused = [
      { type: "message_start", message: { id: "m", model: "claude-sonnet-5-5", usage: {} } },
      { type: "message_delta", delta: { stop_reason: "refusal" }, usage: { output_tokens: 0 } },
      { type: "message_stop" },
    ].map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    expect(await words(settings({ provider: "anthropic" }), { chunks: refused })).toBe("Anthropic declined to answer that question.");
    for (const baseUrl of ["", "http://llm.example.org/v1", "llm.example.org/v1"]) {
      const r = await asked(settings({ provider: "compatible", baseUrl, model: "m" }), { chunks: chat("x") });
      expect((r as { error: AiError }).error.message).toBe("Enter your provider's address (it starts with https:// and usually ends in /v1) in Settings → Your AI.");
      expect(r.sent).toHaveLength(0);
    }
    const noModel = await asked(settings({ provider: "compatible", baseUrl: "https://llm.example.org/v1" }), { chunks: chat("x") });
    expect((noModel as { error: AiError }).error.message).toBe("Enter the model name for your provider in Settings → Your AI.");
  });

  test("nothing logged names the key", async () => {
    const log = jest.spyOn(console, "error").mockImplementation(() => {});
    await asked(settings({ provider: "openai" }), { status: 401, text: `{"error":"bad key ${KEY}"}` });
    expect(log).toHaveBeenCalled();
    expect(JSON.stringify(log.mock.calls)).not.toContain(KEY);
  });
});

test("Stop ends the stream: the pieces so far were shown, then an AbortError, not an error message", async () => {
  const { fetch } = recorded({ chunks: chat("Twelve ", "walls").slice(0, 2), hang: true });
  const controller = new AbortController();
  const deltas: string[] = [];
  const asking = askStream(settings({ provider: "openai" }), {
    ...question, fetch, signal: controller.signal,
    onText: (d) => {
      deltas.push(d);
      if (deltas.length === 2) controller.abort();
    },
  });
  await expect(asking).rejects.toMatchObject({ name: "AbortError" });
  await expect(asking).rejects.toBeInstanceOf(DOMException);
  expect(deltas).toEqual(["Twelve ", "walls"]);
});

test("a signal stopped before asking sends nothing", async () => {
  const { fetch, sent } = recorded({ chunks: chat("x") });
  const controller = new AbortController();
  controller.abort();
  await expect(askStream(settings({}), { ...question, fetch, signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
  expect(sent).toHaveLength(0);
});

describe("saved settings", () => {
  const v1 = { provider: "anthropic", key: KEY, model: "claude-opus-5-5", baseUrl: "" };

  test("a key saved under mutinybim.ai.v1 is read, moved to v2, and the old entry removed", () => {
    window.localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(v1));
    expect(readAiSettings()).toEqual(v1);
    expect(window.localStorage.getItem(LEGACY_STORAGE_KEY)).toBeNull();
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null")).toEqual({ version: 2, ...v1 });
    expect(readAiSettings()).toEqual(v1);
  });

  test("a v1 'other address' pointing at OpenRouter becomes the OpenRouter choice, same key", () => {
    window.localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify({ provider: "compatible", key: KEY, model: "anthropic/claude-sonnet-4.5", baseUrl: "https://openrouter.ai/api/v1" }));
    expect(readAiSettings()).toEqual({ provider: "openrouter", key: KEY, model: "anthropic/claude-sonnet-4.5", baseUrl: "" });
  });

  test("if the browser refuses the write, the v1 key is still used and still there", () => {
    window.localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(v1));
    jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    expect(readAiSettings()).toEqual(v1);
    expect(window.localStorage.getItem(LEGACY_STORAGE_KEY)).not.toBeNull();
  });

  test("v2 wins over a stale v1; Forget removes both; unreadable or keyless entries count as none", () => {
    window.localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(v1));
    saveAiSettings({ provider: "xai", key: "other-key", model: "", baseUrl: "" });
    expect(window.localStorage.getItem(LEGACY_STORAGE_KEY)).toBeNull();
    expect(readAiSettings()?.provider).toBe("xai");
    window.localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(v1));
    forgetAiSettings();
    expect(readAiSettings()).toBeNull();
    window.localStorage.setItem(STORAGE_KEY, "{not json");
    expect(readAiSettings()).toBeNull();
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ provider: "openai", key: "" }));
    expect(readAiSettings()).toBeNull();
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ provider: "someone-else", key: KEY }));
    expect(readAiSettings()).toBeNull();
  });
});

test("the model list comes from bim-ai's profile table, the usual model first", () => {
  const anthropic = modelChoices("anthropic");
  expect(anthropic[0]).toEqual({ id: DEFAULT_MODELS.anthropic, label: "Claude Sonnet 5.5", usual: true });
  expect(anthropic.map((c) => c.id)).toEqual(expect.arrayContaining(["claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-haiku-5-5"]));
  expect(modelChoices("openrouter")).toEqual([{ id: "openrouter/auto", label: "openrouter/auto", usual: true }]);
  expect(modelChoices("openai")[0]).toMatchObject({ id: "gpt-5-mini", usual: true });
  expect(modelChoices("compatible")).toEqual([]);
  expect(profileFor({ provider: "anthropic", model: "claude-opus-5-5" }).id).toBe("anthropic/claude-opus-5-5");
  expect(profileFor({ provider: "openrouter", model: "" }).stack).toBe("openrouter");
});

test("invalid addresses and the app origin never receive a compatible key", async () => {
  const { fetch, sent } = recorded({ chunks: chat("x") });
  for (const baseUrl of ["https://user@example.com", "https://example.com/v1?query", "https://example.com/#fragment", window.location.origin]) {
    await expect(askStream(settings({ provider: "compatible", model: "custom", baseUrl }), { ...question, fetch })).rejects.toBeInstanceOf(AiError);
  }
  expect(sent).toHaveLength(0);
});

test("browser calls block redirects and omit cookies and page URLs", async () => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, "fetch");
  const browser = jest.fn(recorded({ chunks: chat("yes") }).fetch);
  Object.defineProperty(globalThis, "fetch", { configurable: true, value: browser });
  try {
    await expect(askStream(settings({}), question)).resolves.toBe("yes");
    expect(browser).toHaveBeenCalledWith("https://api.openai.com/v1/chat/completions", expect.objectContaining({
      credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
    }));
  } finally {
    if (prior) Object.defineProperty(globalThis, "fetch", prior);
    else Reflect.deleteProperty(globalThis, "fetch");
  }
});

test("a denied summary never sends a question to the vendor", async () => {
  const { fetch, sent } = recorded({ chunks: chat("x") });
  await expect(askAboutModel(settings({}), {
    modelId: "demo", modelName: "Example", question: "How many doors?", fetch,
    pageFetch: async () => ({ ok: false, status: 401, json: async () => null }),
  })).rejects.toThrow("You are signed out");
  expect(sent).toHaveLength(0);
});
