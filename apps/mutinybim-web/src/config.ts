/**
 * Everything a deployment chooses, read once from the environment. The app
 * runs with none of it set (a local server on 127.0.0.1:3100 with email
 * sign-in only); a hosted deployment adds its public address, its data folder
 * and, if it wants them, sign-in providers and a quote link.
 *
 *   MUTINYBIM_WEB_PORT            port (default 3100)
 *   MUTINYBIM_WEB_HOST            listen address (default 127.0.0.1; 0.0.0.0 in a container)
 *   MUTINYBIM_WEB_ORIGIN          public address, e.g. https://app.mutinybim.com (default http://127.0.0.1:<port>)
 *   MUTINYBIM_WEB_DATA            folder for the account database and model files (default ./mutinybim-web-data)
 *   MUTINYBIM_WEB_MODEL_LIMIT     models one account may own (default 25)
 *   MUTINYBIM_WEB_SIGNUP          "open" (default) or "closed" (existing accounts and providers only)
 *   MUTINYBIM_WEB_PROVIDERS       JSON array of sign-in providers (see OAuthProviderConfig)
 *   MUTINYBIM_WEB_QUOTE           JSON object: a link that asks a services firm for a quote (see QuoteConfig).
 *                                 Off when unset: no button, page or wording about quotes anywhere.
 *   MUTINYBIM_WEB_SCRIPTS         where outside assistants' scripts run: "sealed" (default; the sealed box,
 *                                 Linux with bubblewrap), "off", or "local" (a fresh process on this
 *                                 computer, allowed only when the public address is a loopback address)
 *   MUTINYBIM_WEB_SCRIPT_RUNNER   folder holding the runner's two built files (default /usr/local/lib/mutinybim/script-runner)
 *   MUTINYBIM_WEB_SCRIPT_RUNS     scripts running at once on this machine (default 2; each may use about 1.2 GB)
 *   MUTINYBIM_WEB_SUPABASE_URL    optional Supabase project URL (e.g. https://<ref>.supabase.co); turns on Supabase Auth (email, Google, password reset emails)
 *   MUTINYBIM_WEB_SUPABASE_PUBLISHABLE_KEY  Supabase publishable (or anon) key; required when MUTINYBIM_WEB_SUPABASE_URL is set
 *   MUTINYBIM_WEB_SUPABASE_SECRET_KEY       optional Supabase secret (service_role) key; stores app records in Supabase Postgres instead of local SQLite
 *   MUTINYBIM_WEB_SUPABASE_GOOGLE "0"/"false" hides "Continue with Google" when Supabase Auth is on (default on)
 *   MUTINYBIM_WEB_TRUST_PROXY     "1"/"true" trusts Fly-Client-IP / X-Forwarded-For for rate limits (default on when FLY_APP_NAME is set)
 *   MUTINYBIM_WEB_MAIL            "off" (default) or "smtp": the app's own email (password reset links)
 *   MUTINYBIM_WEB_MAIL_URL        SMTP server, e.g. smtps://user:password@smtp.example.com:465 or smtp://…:587 (STARTTLS
 *                                 is required unless the server is this computer); a secret, so set it as one
 *   MUTINYBIM_WEB_MAIL_FROM       sender, e.g. "MutinyBIM <no-reply@app.example.com>"; required when mail is on
 *   MUTINYBIM_WEB_RENDER_URL      optional render machine, e.g. http://mutinybim-render.flycast (Fly's private network):
 *                                 presentation renders run there instead of on this machine (README "Render machine")
 *   MUTINYBIM_WEB_RENDER_SECRET   the secret this app and its render machine share (at least 32 characters); a secret
 *   MUTINYBIM_WEB_RENDER_FALLBACK "refuse" (default): a render the render machine can't take is refused in words;
 *                                 "local": it renders on this machine instead
 *   MUTINYBIM_WEB_SCRIPT_URL      optional script machine, e.g. http://mutinybim-scripts.flycast (Fly's private network):
 *                                 sealed script runs happen in the box there instead of on this machine (README "Script machine")
 *   MUTINYBIM_WEB_SCRIPT_SECRET   the secret this app and its script machine share (at least 32 characters); a secret
 *   MUTINYBIM_WEB_SCRIPT_FALLBACK "refuse" (default): a script the script machine can't take is refused in words;
 *                                 "local": it runs in this machine's box instead
 *   MUTINYBIM_BUILD               this build's commit (a Docker build argument); the render and script machines refuse another build
 *
 * Provider and quote settings are addresses and labels only. No secret is
 * read here: providers are public clients (authorization code with PKCE,
 * registering themselves dynamically when no client id is given). A provider
 * may also be a linked host (its `models`, docs/LINKED-HOSTS.md); the key the
 * app keeps those passes under is read by linked-hosts.ts, not here.
 */
import path from "node:path";
import { z } from "zod";
import { storageAddress } from "./upload-target";
import { err, ok } from "@permitzip/bim-object-store/result";

export interface SupabaseConfig {
  /** Project URL, e.g. https://<ref>.supabase.co (no trailing slash). */
  readonly url: string;
  /** Publishable (or anon) key used for Auth REST endpoints. */
  readonly publishableKey: string;
  /** Optional secret (service_role) key; when set, app metadata is kept in Supabase Postgres instead of SQLite. */
  readonly secretKey?: string;
  /** Show "Continue with Google" via Supabase Auth (default true). */
  readonly google: boolean;
}

export interface OAuthProviderConfig {
  /** Short id used in addresses (`/auth/<id>/start`) and stored with each linked account. */
  readonly id: string;
  /** Button text, e.g. "Log in with Example". */
  readonly label: string;
  /** The authorization server's address; its `/.well-known/oauth-authorization-server` (or `openid-configuration`) is read. */
  readonly issuer: string;
  /** A pre-registered public client id. Absent: the app registers itself (RFC 7591) and remembers the id. */
  readonly clientId?: string;
  /** Scopes to ask for (default "openid email profile"). */
  readonly scope?: string;
  /** The name shown on the provider's consent screen when the app registers itself. */
  readonly clientName?: string;
  /** Optional email domains (e.g. ["example.com"]) that see a one-time opt-in prompt to link this provider after signing in another way. */
  readonly domains?: readonly string[];
  /** The provider is also a linked host: it lists models people can open there and serves the open tools for them. */
  readonly models?: LinkedModelsConfig;
}

/** A linked host (docs/LINKED-HOSTS.md): addresses and a scope, nothing secret. */
export interface LinkedModelsConfig {
  /** The heading people see over these models, e.g. "Example projects". */
  readonly label: string;
  /** The narrow scope that opens models there (asked for on its own, after sign-in). */
  readonly scope: string;
  /** GET with the pass: the models this person may open there. */
  readonly list: string;
  /** The host's MCP tool server for those models (the open core). */
  readonly mcp: string;
  /** Where the pass is issued and refreshed (default: the issuer's token endpoint). */
  readonly token?: string;
  /** Where the pass is handed back when the person turns this off (RFC 7009). */
  readonly revoke?: string;
}

export interface QuoteConfig {
  /** Button text, e.g. "Get an engineering quote". */
  readonly label: string;
  /** Who the quote comes from, in the page's words ("Example Engineering"). */
  readonly provider: string;
  /** The quote form. The app adds `source`, `model` and `email` query values the form may read. */
  readonly url: string;
  /** One or two sentences on the quote page about what the firm does. */
  readonly blurb?: string;
}

export interface WebConfig {
  readonly port: number;
  readonly host: string;
  readonly origin: string;
  readonly dataDir: string;
  readonly modelLimit: number;
  readonly signupOpen: boolean;
  readonly providers: readonly OAuthProviderConfig[];
  readonly quote: QuoteConfig | null;
  /** True when the public address is https (cookies are then marked Secure). */
  readonly secure: boolean;
  /** Where outside assistants' scripts run (absent: the sealed box with its defaults). */
  readonly scripts?: ScriptsConfig;
  /** Optional Supabase Auth (+ optional Postgres metadata store). Absent: built-in email/password + SQLite. */
  readonly supabase?: SupabaseConfig | null;
  /** Trust reverse-proxy client IP headers (Fly-Client-IP / X-Forwarded-For) for sign-in rate limiting. */
  readonly trustProxy?: boolean;
  /** Outgoing mail (MUTINYBIM_WEB_MAIL). Absent or null: the app sends no email. */
  readonly mail?: MailConfig | null;
  /** A render machine for presentation renders (MUTINYBIM_WEB_RENDER_URL). Absent or null: they render on this machine. */
  readonly render?: RenderMachineConfig | null;
  /** A script machine for sealed script runs (MUTINYBIM_WEB_SCRIPT_URL). Absent or null: they run in this machine's box. */
  readonly scriptMachine?: ScriptMachineConfig | null;
}

/** Where presentation renders run when not on this machine. */
export type RenderMachineConfig =
  | {
      /** The render machine's address on the private network. */
      readonly url: string;
      /** The secret both machines share. Never logged. */
      readonly secret: string;
      /** When it can't be reached: refuse in words (default) or render here. */
      readonly fallback: "refuse" | "local";
      /** This build's id, sent so the render machine can refuse a different build. */
      readonly build?: string;
    }
  /** Configured, but not usably: every render is refused with these words (the server still starts). */
  | { readonly issue: string };

/** Where sealed scripts run when not in this machine's box. */
export type ScriptMachineConfig =
  | {
      /** The script machine's address on the private network. */
      readonly url: string;
      /** The secret both machines share. Never logged. */
      readonly secret: string;
      /** When it can't be reached: refuse in words (default) or run in this machine's box. */
      readonly fallback: "refuse" | "local";
      /** This build's id, sent so the script machine can refuse a different build. */
      readonly build?: string;
    }
  /** Configured, but not usably: scripts are refused with these words (the server still starts). */
  | { readonly issue: string };

/** The app's own outgoing mail. Absent: the app sends no email. */
export interface MailConfig {
  readonly kind: "smtp";
  /** smtp:// or smtps:// address, credentials included. Never logged. */
  readonly url: string;
  /** The From header: an address, optionally with a display name. */
  readonly from: string;
}

export interface ScriptsConfig {
  readonly mode: "sealed" | "off" | "local";
  readonly runnerDir?: string;
  readonly maxRunning?: number;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

function parseScripts(env: NodeJS.ProcessEnv, origin: string): ScriptsConfig {
  const mode = env.MUTINYBIM_WEB_SCRIPTS ?? "sealed";
  if (mode !== "sealed" && mode !== "off" && mode !== "local") throw new Error(`[mutinybim-web] MUTINYBIM_WEB_SCRIPTS="${mode}" must be sealed, off or local`);
  if (mode === "local" && !LOOPBACK.has(new URL(origin).hostname)) throw new Error("[mutinybim-web] MUTINYBIM_WEB_SCRIPTS=local runs scripts unsealed; it is allowed only when MUTINYBIM_WEB_ORIGIN is a loopback address");
  const runs = Number(env.MUTINYBIM_WEB_SCRIPT_RUNS ?? 2);
  return { mode, ...(env.MUTINYBIM_WEB_SCRIPT_RUNNER ? { runnerDir: env.MUTINYBIM_WEB_SCRIPT_RUNNER } : {}), maxRunning: Number.isInteger(runs) && runs > 0 ? runs : 2 };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJson(name: string, raw: string | undefined): unknown {
  if (!raw || raw.trim() === "") return null;
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(`[mutinybim-web] ${name} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

function linkedAddress(id: string, what: string, value: unknown): string {
  const raw = text(value);
  if (!raw) throw new Error(`[mutinybim-web] provider ${id}: models.${what} is required`);
  const parsed = URL.parse(raw);
  if (!parsed || parsed.username || parsed.password || parsed.hash) throw new Error(`[mutinybim-web] provider ${id}: models.${what} needs a valid address without credentials or a fragment`);
  const local = LOOPBACK.has(parsed.hostname) || parsed.hostname.endsWith(".localhost");
  if (parsed.protocol !== "https:" && !(local && parsed.protocol === "http:")) {
    throw new Error(`[mutinybim-web] provider ${id}: models.${what} must be https (or this computer)`);
  }
  return parsed.toString();
}

function parseLinkedModels(id: string, value: unknown): LinkedModelsConfig | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) throw new Error(`[mutinybim-web] provider ${id}: models must be an object`);
  const label = text(value.label);
  const scope = text(value.scope);
  if (!label || !scope) throw new Error(`[mutinybim-web] provider ${id}: models needs a label and a scope`);
  return {
    label,
    scope,
    list: linkedAddress(id, "list", value.list),
    mcp: linkedAddress(id, "mcp", value.mcp),
    ...(value.token !== undefined ? { token: linkedAddress(id, "token", value.token) } : {}),
    ...(value.revoke !== undefined ? { revoke: linkedAddress(id, "revoke", value.revoke) } : {}),
  };
}

export function parseProviders(raw: string | undefined): readonly OAuthProviderConfig[] {
  const parsed = parseJson("MUTINYBIM_WEB_PROVIDERS", raw);
  if (parsed === null) return [];
  if (!Array.isArray(parsed)) throw new Error("[mutinybim-web] MUTINYBIM_WEB_PROVIDERS must be a JSON array");
  return parsed.map((entry, i) => {
    if (!isRecord(entry)) throw new Error(`[mutinybim-web] provider ${i} is not an object`);
    const id = text(entry.id);
    const label = text(entry.label);
    const issuer = text(entry.issuer);
    if (!id || !/^[a-z0-9-]{1,40}$/.test(id)) throw new Error(`[mutinybim-web] provider ${i} needs an id of lowercase letters, digits or dashes`);
    if (!label || !issuer) throw new Error(`[mutinybim-web] provider ${id} needs a label and an issuer`);
    const issuerUrl = new URL(issuer);
    if (issuerUrl.protocol !== "https:" && issuerUrl.hostname !== "127.0.0.1" && issuerUrl.hostname !== "localhost" && !issuerUrl.hostname.endsWith(".localhost")) {
      throw new Error(`[mutinybim-web] provider ${id}: the issuer must be https (or this computer)`);
    }
    const clientId = text(entry.clientId);
    const scope = text(entry.scope);
    const clientName = text(entry.clientName);
    const domains = parseDomains(id, entry.domains);
    const models = parseLinkedModels(id, entry.models);
    return { id, label, issuer: issuerUrl.toString().replace(/\/$/, ""), ...(clientId ? { clientId } : {}), ...(scope ? { scope } : {}), ...(clientName ? { clientName } : {}), ...(domains ? { domains } : {}), ...(models ? { models } : {}) };
  });
}

function parseDomains(id: string, value: unknown): readonly string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) throw new Error(`[mutinybim-web] provider ${id}: domains must be an array of domain names`);
  const out: string[] = [];
  for (const item of value) {
    const raw = text(item)?.toLowerCase().replace(/^@/, "");
    if (!raw || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(raw)) {
      throw new Error(`[mutinybim-web] provider ${id}: domains entry "${String(item)}" is not a valid domain`);
    }
    if (!out.includes(raw)) out.push(raw);
  }
  return out.length > 0 ? out : undefined;
}

export function parseQuote(raw: string | undefined): QuoteConfig | null {
  const parsed = parseJson("MUTINYBIM_WEB_QUOTE", raw);
  if (parsed === null) return null;
  if (!isRecord(parsed)) throw new Error("[mutinybim-web] MUTINYBIM_WEB_QUOTE must be a JSON object");
  const label = text(parsed.label);
  const provider = text(parsed.provider);
  const url = text(parsed.url);
  if (!label || !provider || !url) throw new Error("[mutinybim-web] MUTINYBIM_WEB_QUOTE needs label, provider and url");
  const parsedUrl = new URL(url);
  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") throw new Error("[mutinybim-web] the quote url must be a web address");
  const blurb = text(parsed.blurb);
  return { label, provider, url: parsedUrl.toString(), ...(blurb ? { blurb } : {}) };
}

export function parseSupabase(env: NodeJS.ProcessEnv): SupabaseConfig | null {
  const rawUrl = text(env.MUTINYBIM_WEB_SUPABASE_URL);
  const publishableKey = text(env.MUTINYBIM_WEB_SUPABASE_PUBLISHABLE_KEY);
  const secretKey = text(env.MUTINYBIM_WEB_SUPABASE_SECRET_KEY);
  if (!rawUrl && !publishableKey && !secretKey) return null;
  if (!rawUrl || !publishableKey) {
    throw new Error("[mutinybim-web] MUTINYBIM_WEB_SUPABASE_URL and MUTINYBIM_WEB_SUPABASE_PUBLISHABLE_KEY must both be set when using Supabase");
  }
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:" && !LOOPBACK.has(parsed.hostname) && !parsed.hostname.endsWith(".localhost")) {
    throw new Error("[mutinybim-web] MUTINYBIM_WEB_SUPABASE_URL must be https (or this computer)");
  }
  const googleRaw = (env.MUTINYBIM_WEB_SUPABASE_GOOGLE ?? "1").trim().toLowerCase();
  const google = googleRaw !== "0" && googleRaw !== "false" && googleRaw !== "off";
  return {
    url: parsed.toString().replace(/\/$/, ""),
    publishableKey,
    ...(secretKey ? { secretKey } : {}),
    google,
  };
}

const SENDER = /^(?:[^<>\r\n]*<[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>|[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+)$/;

/** Reads MUTINYBIM_WEB_MAIL*. Error messages name the setting, never its value: the URL carries a password. */
export function parseMail(env: NodeJS.ProcessEnv): MailConfig | null {
  const kind = (text(env.MUTINYBIM_WEB_MAIL) ?? "off").toLowerCase();
  if (kind === "off") return null;
  if (kind !== "smtp") throw new Error("[mutinybim-web] MUTINYBIM_WEB_MAIL must be off or smtp");
  const url = text(env.MUTINYBIM_WEB_MAIL_URL);
  const from = text(env.MUTINYBIM_WEB_MAIL_FROM);
  if (!url || !from) throw new Error("[mutinybim-web] MUTINYBIM_WEB_MAIL=smtp needs MUTINYBIM_WEB_MAIL_URL and MUTINYBIM_WEB_MAIL_FROM");
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("[mutinybim-web] MUTINYBIM_WEB_MAIL_URL is not an smtp:// or smtps:// address");
  }
  if ((parsed.protocol !== "smtp:" && parsed.protocol !== "smtps:") || !parsed.hostname) {
    throw new Error("[mutinybim-web] MUTINYBIM_WEB_MAIL_URL is not an smtp:// or smtps:// address");
  }
  if (!SENDER.test(from)) throw new Error("[mutinybim-web] MUTINYBIM_WEB_MAIL_FROM must be one address, like \"MutinyBIM <no-reply@example.com>\"");
  return { kind: "smtp", url, from };
}

const bucketSettings = z.object({
  bucket: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
  endpoint: z.url().transform((s) => new URL(s)).refine((url) => !url.search && storageAddress(url)),
  region: z.string().default("us-east-1"),
  pathStyle: z.stringbool().default(false),
  accessKeyId: z.string().min(1),
  secretAccessKey: z.string().min(1),
  downloads: z.enum(["stream", "signed"]).default("stream"),
});
export type BucketSettings = z.infer<typeof bucketSettings>;

class InvalidStorageConfig extends Error {
  readonly _tag = "InvalidStorageConfig";
}

/** Disk needs no configuration. Never include credential values in startup errors. */
export function parseStorage(env: NodeJS.ProcessEnv) {
  const kind = text(env.MUTINYBIM_WEB_STORAGE)?.toLowerCase() ?? "disk";
  if (kind === "disk") return ok(null);
  if (kind !== "s3") return err(new InvalidStorageConfig("MUTINYBIM_WEB_STORAGE must be disk or s3."));
  const settings = bucketSettings.safeParse({
    bucket: text(env.MUTINYBIM_WEB_STORAGE_BUCKET),
    endpoint: text(env.MUTINYBIM_WEB_STORAGE_ENDPOINT),
    region: text(env.MUTINYBIM_WEB_STORAGE_REGION),
    pathStyle: text(env.MUTINYBIM_WEB_STORAGE_PATH_STYLE),
    accessKeyId: text(env.MUTINYBIM_WEB_STORAGE_ACCESS_KEY_ID),
    secretAccessKey: text(env.MUTINYBIM_WEB_STORAGE_SECRET_ACCESS_KEY),
    downloads: text(env.MUTINYBIM_WEB_STORAGE_DOWNLOADS),
  });
  if (settings.success) return ok(settings.data);
  const fields = settings.error.issues.map((issue) => issue.path.join(".")).join(", ");
  return err(new InvalidStorageConfig(`Check the MUTINYBIM_WEB_STORAGE settings for ${fields}.`));
}

/** The sender's domain, which the startup log may show. */
export function senderDomain(mail: MailConfig): string {
  return mail.from.match(/@([^\s>]+)>?$/)?.[1] ?? "?";
}

function parseTrustProxy(env: NodeJS.ProcessEnv): boolean {
  const explicit = text(env.MUTINYBIM_WEB_TRUST_PROXY)?.toLowerCase();
  if (explicit === "1" || explicit === "true" || explicit === "yes") return true;
  if (explicit === "0" || explicit === "false" || explicit === "no") return false;
  return Boolean(text(env.FLY_APP_NAME));
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): WebConfig {
  const port = Number(env.MUTINYBIM_WEB_PORT ?? 3100);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error(`[mutinybim-web] MUTINYBIM_WEB_PORT="${env.MUTINYBIM_WEB_PORT}" is not a port`);
  const host = env.MUTINYBIM_WEB_HOST ?? "127.0.0.1";
  const origin = (env.MUTINYBIM_WEB_ORIGIN ?? `http://127.0.0.1:${port}`).replace(/\/$/, "");
  const modelLimit = Number(env.MUTINYBIM_WEB_MODEL_LIMIT ?? 25);
  return {
    port,
    host,
    origin,
    dataDir: path.resolve(env.MUTINYBIM_WEB_DATA ?? "mutinybim-web-data"),
    modelLimit: Number.isInteger(modelLimit) && modelLimit > 0 ? modelLimit : 25,
    signupOpen: (env.MUTINYBIM_WEB_SIGNUP ?? "open") !== "closed",
    providers: parseProviders(env.MUTINYBIM_WEB_PROVIDERS),
    quote: parseQuote(env.MUTINYBIM_WEB_QUOTE),
    secure: origin.startsWith("https://"),
    scripts: parseScripts(env, origin),
    supabase: parseSupabase(env),
    trustProxy: parseTrustProxy(env),
    mail: parseMail(env),
    render: parseRender(env),
    scriptMachine: parseScriptMachine(env),
  };
}

/** A machine of the app's own on the private network (render machine, script machine), as configured. */
type MachineSetting = { readonly url: string; readonly secret: string; readonly fallback: "refuse" | "local"; readonly build?: string } | { readonly issue: string };

/**
 * A machine of the app's own from its three settings. A half-set
 * configuration doesn't stop the server: the work it would take is refused
 * in words that name what to set, and the start-up log says the same.
 * Neither ever shows the secret.
 */
function parseMachine(env: NodeJS.ProcessEnv, names: { readonly url: string; readonly secret: string; readonly fallback: string }, machine: string, nothing: string): MachineSetting | null {
  const url = text(env[names.url]);
  const secret = env[names.secret]?.trim() || undefined;
  const fallbackRaw = (text(env[names.fallback]) ?? "refuse").toLowerCase();
  if (!url) {
    return secret ? { issue: `This server has ${names.secret} but no ${names.url}, so it doesn't know where its ${machine} is. ${nothing} Ask the server's operator to set both, or neither.` } : null;
  }
  const off = (why: string) => ({ issue: `This server's ${machine} isn't set up: ${why} ${nothing} Ask the server's operator to fix it.` });
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return off(`${names.url} isn't an address.`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return off(`${names.url} isn't http or https.`);
  if (parsed.username || parsed.password) return off(`${names.url} carries a user name or password; put the secret in ${names.secret}.`);
  if (!secret) return off(`${names.secret} isn't set.`);
  if (secret.length < 32) return off(`${names.secret} is shorter than 32 characters.`);
  if (fallbackRaw !== "refuse" && fallbackRaw !== "local") return off(`${names.fallback} is "refuse" or "local", not "${fallbackRaw}".`);
  const build = text(env.MUTINYBIM_BUILD);
  return { url: parsed.href.replace(/\/$/, ""), secret, fallback: fallbackRaw, ...(build ? { build } : {}) };
}

/** The render machine (MUTINYBIM_WEB_RENDER_URL, _SECRET, _FALLBACK). */
export function parseRender(env: NodeJS.ProcessEnv): RenderMachineConfig | null {
  return parseMachine(env, { url: "MUTINYBIM_WEB_RENDER_URL", secret: "MUTINYBIM_WEB_RENDER_SECRET", fallback: "MUTINYBIM_WEB_RENDER_FALLBACK" }, "render machine", "Nothing was rendered.");
}

/**
 * The script machine (MUTINYBIM_WEB_SCRIPT_URL, _SECRET, _FALLBACK): where
 * the sealed box runs outside assistants' scripts when not on this machine.
 * Only the sealed setting sends scripts there; with scripts off or local it
 * is unused.
 */
export function parseScriptMachine(env: NodeJS.ProcessEnv): ScriptMachineConfig | null {
  return parseMachine(env, { url: "MUTINYBIM_WEB_SCRIPT_URL", secret: "MUTINYBIM_WEB_SCRIPT_SECRET", fallback: "MUTINYBIM_WEB_SCRIPT_FALLBACK" }, "script machine", "The script didn't run.");
}
