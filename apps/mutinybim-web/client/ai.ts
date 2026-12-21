/**
 * Bring-your-own AI, entirely in the browser. The person's key is kept in this
 * browser's storage and sent only to their AI vendor, never to the MutinyBIM
 * server. This app has no AI account and pays for no model use.
 *
 * The calls go through @permitzip/bim-ai: one endpoint per saved setting, the
 * vendor's profile from bim-ai's table, streamed answers, and bim-ai's error
 * kinds turned into the plain words below.
 */
import {
  DIRECT_PROFILES, findProfile, createAiClient, isLlmError,
  type AiEndpoint, type AiFetch, type LlmError, type LlmProfile,
} from "@permitzip/bim-ai";

export type AiProvider = "anthropic" | "openai" | "xai" | "openrouter" | "compatible";

export interface AiSettings {
  readonly provider: AiProvider;
  readonly key: string;
  readonly model: string;
  /** For "compatible": the provider's OpenAI-style address, ending in /v1. */
  readonly baseUrl: string;
}

/** Where the settings live now: `{ version: 2, provider, key, model, baseUrl }`. */
export const STORAGE_KEY = "mutinybim.ai.v2";
/** Where they lived before bim-ai. Read once, copied to v2, then removed. */
export const LEGACY_STORAGE_KEY = "mutinybim.ai.v1";

export const PROVIDERS: readonly AiProvider[] = ["anthropic", "openai", "xai", "openrouter", "compatible"];

export const DEFAULT_MODELS: Readonly<Record<AiProvider, string>> = {
  anthropic: "claude-sonnet-5-5",
  openai: "gpt-5-mini",
  xai: "grok-4-fast",
  openrouter: "openrouter/auto",
  compatible: "",
};

const PROVIDER_NAMES: Readonly<Record<AiProvider, string>> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  xai: "xAI",
  openrouter: "OpenRouter",
  compatible: "your provider",
};

/** The bim-ai serving stack (which profiles apply) for each choice. */
const STACKS: Readonly<Record<AiProvider, string>> = {
  anthropic: "anthropic",
  openai: "openai",
  xai: "xai",
  openrouter: "openrouter",
  compatible: "openai-compatible",
};

const FIXED_URLS: Readonly<Partial<Record<AiProvider, string>>> = {
  anthropic: "https://api.anthropic.com/v1",
  openai: "https://api.openai.com/v1",
  xai: "https://api.x.ai/v1",
  openrouter: "https://openrouter.ai/api/v1",
};

const OPENROUTER_RE = /^https:\/\/openrouter\.ai\/api\/v1\/?$/i;

function isProvider(value: unknown): value is AiProvider {
  return typeof value === "string" && (PROVIDERS as readonly string[]).includes(value);
}

function parseSettings(raw: string): AiSettings | null {
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null) return null;
  const p = parsed as Record<string, unknown>;
  if (!isProvider(p.provider) || typeof p.key !== "string" || p.key === "") return null;
  const baseUrl = typeof p.baseUrl === "string" ? p.baseUrl : "";
  // A v1 "compatible" setting that pointed at OpenRouter becomes the OpenRouter choice, with the same key.
  const provider = p.provider === "compatible" && OPENROUTER_RE.test(baseUrl.trim()) ? "openrouter" : p.provider;
  return { provider, key: p.key, model: typeof p.model === "string" ? p.model : "", baseUrl: provider === "compatible" ? baseUrl : "" };
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch (err) {
    console.error("[mutinybim-web ai] this browser won't let the page read its storage", err);
    return null;
  }
}

/**
 * The saved settings, or null. Settings saved before bim-ai (`mutinybim.ai.v1`) are moved to v2 the first time
 * they are read. If the browser refuses the write, the old entry stays and is still used, so no key is lost.
 */
export function readAiSettings(): AiSettings | null {
  const store = storage();
  if (!store) return null;
  let raw: string | null;
  let legacy = false;
  try {
    raw = store.getItem(STORAGE_KEY);
    if (!raw) {
      raw = store.getItem(LEGACY_STORAGE_KEY);
      legacy = raw !== null;
    }
  } catch (err) {
    console.error("[mutinybim-web ai] this browser won't let the page read its storage", err);
    return null;
  }
  if (!raw) return null;
  let settings: AiSettings | null;
  try {
    settings = parseSettings(raw);
  } catch {
    console.error("[mutinybim-web ai] the saved AI settings are unreadable");
    return null;
  }
  if (settings && legacy) {
    try {
      saveAiSettings(settings);
    } catch (err) {
      console.error("[mutinybim-web ai] couldn't move the saved AI settings to the new format; still using the old entry", err);
    }
  }
  return settings;
}

export function saveAiSettings(settings: AiSettings): void {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 2, ...settings }));
  window.localStorage.removeItem(LEGACY_STORAGE_KEY);
}

export function forgetAiSettings(): void {
  window.localStorage.removeItem(STORAGE_KEY);
  window.localStorage.removeItem(LEGACY_STORAGE_KEY);
}

export function providerName(settings: Pick<AiSettings, "provider">): string {
  return PROVIDER_NAMES[settings.provider];
}

export interface ModelChoice {
  readonly id: string;
  readonly label: string;
  readonly usual: boolean;
}

/**
 * The models to offer for a choice: the usual one first, then every model bim-ai's profile table knows for that
 * vendor by name. An empty list means the person types the model name (a generic OpenAI-style address).
 */
export function modelChoices(provider: AiProvider): readonly ModelChoice[] {
  const usual = DEFAULT_MODELS[provider];
  const known = DIRECT_PROFILES.filter((p) => p.stack === STACKS[provider] && p.model !== "*");
  const choices: ModelChoice[] = known.map((p) => ({ id: p.model, label: p.label, usual: p.model === usual }));
  if (usual && !choices.some((c) => c.id === usual)) choices.unshift({ id: usual, label: usual, usual: true });
  return choices.sort((a, b) => Number(b.usual) - Number(a.usual));
}

/** The profile bim-ai will use for these settings: what the request is shaped to. */
export function profileFor(settings: Pick<AiSettings, "provider" | "model">): LlmProfile {
  return findProfile(STACKS[settings.provider], modelOf(settings) || "unknown");
}

function modelOf(settings: Pick<AiSettings, "provider" | "model">): string {
  return settings.model.trim() || DEFAULT_MODELS[settings.provider];
}

/** A failure the page can show as is. */
export class AiError extends Error {}

const SETTINGS = "Settings → Your AI";

function baseUrlOf(settings: AiSettings): string {
  const fixed = FIXED_URLS[settings.provider];
  if (fixed) return fixed;
  const base = settings.baseUrl.trim().replace(/\/+$/, "");
  let address: URL | undefined;
  try {
    address = new URL(base);
  } catch {
    // Use the same guidance for malformed and disallowed URLs.
  }
  if (!address || address.protocol !== "https:" || address.username || address.password ||
      base.includes("?") || base.includes("#") || address.origin === globalThis.location?.origin) {
    throw new AiError(`Enter your provider's address (it starts with https:// and usually ends in /v1) in ${SETTINGS}.`);
  }
  return address.href.replace(/\/+$/, "");
}

/** The bim-ai endpoint for these settings. It holds a reference to the key, never the key. */
export function endpointFor(settings: AiSettings): AiEndpoint {
  const model = modelOf(settings);
  if (!model) throw new AiError(`Enter the model name for your provider in ${SETTINGS}.`);
  const anthropic = settings.provider === "anthropic";
  return {
    id: `browser-${settings.provider}`,
    label: providerName(settings),
    aiVendor: settings.provider === "openrouter" ? "gateway:openrouter" : settings.provider,
    stack: STACKS[settings.provider],
    dialects: [anthropic ? "anthropic-messages" : "openai-chat"],
    baseUrl: baseUrlOf(settings),
    auth: { scheme: anthropic ? "x-api-key" : "bearer", secretRef: `browser:${STORAGE_KEY}` },
    models: { main: { upstreamId: model } },
    // Someone is waiting at the screen: no silent retries, and a stuck call gives up after two minutes.
    limits: { timeoutMs: 120_000, retryWaitsMs: [] },
    costSource: settings.provider === "openrouter" ? "endpoint" : "none",
    browserSafe: true,
  };
}

const UNKNOWN_MODEL_RE = /model[^.]{0,60}(not[ _-]?found|does not exist|doesn't exist|unknown|invalid|not available|no such)|(unknown|invalid|no such)[^.]{0,20}model|not_found_error|model_not_found/i;

function wordsFor(err: LlmError, name: string): string {
  switch (err.kind) {
    case "auth":
      return `${name} refused the key. Check it in ${SETTINGS} (it may be mistyped, revoked or out of credit).`;
    case "rate_limit":
      return `${name} says you've hit your rate limit or spending limit. Wait a minute or check your ${name} account.`;
    case "budget":
      return `${name} says your account is out of credit or over its spending limit. Check your ${name} account.`;
    case "server":
      return `${name} had a problem answering. Try again in a minute.`;
    case "network":
      return `Couldn't reach ${name} from this browser. Check your connection. If it keeps failing, ${name} may not accept requests from web pages; connect your assistant app instead (Connect an assistant).`;
    case "context_overflow":
      return `The question and the model summary are too long for this AI model. Ask a shorter question, or pick a model with a larger window in ${SETTINGS}.`;
    case "bad_request":
      if (err.status === 404 || UNKNOWN_MODEL_RE.test(err.message)) return `${name} doesn't know that model name. Pick the usual one in ${SETTINGS}.`;
      return `${name} answered with an error (${err.status ?? "in the answer"}). Try another model in ${SETTINGS}.`;
    case "unsupported":
    case "policy":
      return `This AI setup can't be used from this page. Check the provider, address and model in ${SETTINGS}.`;
    case "aborted":
      return "Stopped.";
  }
}

function abortError(): DOMException {
  return new DOMException("The question was stopped.", "AbortError");
}

export interface AskInput {
  readonly system: string;
  readonly question: string;
  readonly signal?: AbortSignal;
  /** Called with each piece of the answer as it arrives. */
  readonly onText?: (delta: string, soFar: string) => void;
  /** Most tokens in the answer. */
  readonly maxOutputTokens?: number;
  /** For tests: the fetch to use. Defaults to the browser's. */
  readonly fetch?: AiFetch;
}

const browserFetch: AiFetch = (url, init) => globalThis.fetch(url, { ...init, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer" }) as unknown as ReturnType<AiFetch>;

/**
 * One question, one streamed answer, straight from the browser to the person's AI vendor. Resolves to the whole
 * answer; throws AiError with words to show, or a DOMException named AbortError when the signal stops it.
 */
export async function askStream(settings: AiSettings, input: AskInput): Promise<string> {
  const name = providerName(settings);
  const endpoint = endpointFor(settings);
  const client = createAiClient({
    endpoints: [endpoint],
    // The key is handed over per call and never kept by bim-ai.
    resolveSecret: (ref) => (ref === endpoint.auth.secretRef ? settings.key : undefined),
    fetch: input.fetch ?? browserFetch,
  });
  let text = "";
  try {
    for await (const event of client.stream({
      task: "ask",
      system: input.system,
      messages: [{ role: "user", parts: [{ type: "text", text: input.question }] }],
      effort: "low",
      maxOutputTokens: input.maxOutputTokens ?? 4096,
      signal: input.signal,
      tag: { purpose: "web-ask-ai" },
    })) {
      if (event.type === "text-delta" && event.delta) {
        text += event.delta;
        input.onText?.(event.delta, text);
      } else if (event.type === "finish" && (event.reason === "refused" || event.reason === "content-filter")) {
        throw new AiError(`${name} declined to answer that question.`);
      }
    }
  } catch (err) {
    if (err instanceof AiError) throw err;
    if (input.signal?.aborted || (isLlmError(err) && err.kind === "aborted")) throw abortError();
    if (isLlmError(err)) {
      // Kind and status only: the message can quote the vendor's reply, and nothing here may log a key.
      console.error("[mutinybim-web ai] the AI vendor refused the request", { provider: settings.provider, kind: err.kind, status: err.status });
      throw new AiError(wordsFor(err, name));
    }
    console.error("[mutinybim-web ai] asking failed");
    throw new AiError(`Asking ${name} failed for a reason this page can't name. Try again.`);
  }
  if (!text.trim()) throw new AiError(`${name} answered, but with nothing this page can show.`);
  return text;
}

/** One question, the whole answer at once (Settings' key test). */
export function ask(settings: AiSettings, input: Omit<AskInput, "onText">): Promise<string> {
  return askStream(settings, input);
}
