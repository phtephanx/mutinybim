/**
 * The hosted MutinyBIM web app: accounts, a person's models and the ones
 * shared with them, the editor, the model server those models sync through,
 * bring-your-own-AI settings, the page for connecting an outside assistant,
 * and an optional quote link.
 * One Node process, no framework; see README.md.
 */
import { byteRange, mediaType, uploadInput } from "./uploads";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import postcss from "postcss";
import { WebSocketServer, type WebSocket } from "ws";
import { parseAgentSubject, parseBranchModelId } from "@permitzip/bim-kernel";
import { createDefaultThermalAnalysisRunner, RenderJobError, renderServiceRenderer, resolveThermalWorkerEnv, scriptMachineRunner, TOOL_FAMILIES, type PresentationRenderer, type RenderServiceClientOptions, type ScriptMachineClientOptions } from "@permitzip/bim-mcp";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import {
  AnalyticalDesignDaySolver,
  HttpThermalSolver,
  compileModelToEpJson,
  extractThermalEnvelopeAndAssumptions,
  validateEpJsonDocument,
} from "@permitzip/bim-pack-thermal";
import { previewPart } from "@permitzip/bim-script-runner";
import { LocalScriptRunner } from "@permitzip/bim-script-runner/local";
import { principalForAgentKey, readClientMessage, type HubConnection } from "@permitzip/bim-sync";
import { createEditorDemo, type EditorDemo } from "../../../packages/bim-editor/demo/server";
import { PlanCutFailure } from "./ifc-plan-backgrounds";
import { hostedEditorInputs } from "./editor-inputs";
import { BODY_LIMIT } from "./body-limit";
import { errorSummary, mergeLogin, MergeRefusal, mergeRequest } from "./hosted-merges";
import { parseHostedApprovalDetail, parseHostedApprovalList, parseHostedApprovalSubmission, type HostedApprovalProvider, type HostedApprovalSubmission } from "./hosted-approvals";
import { ApprovalBook, approvalTitle } from "./assistant-approvals";
import { approveAuthorize, checkAuthorize, errorRedirect, verifyAccessToken, type AssistantAuthOptions } from "./assistant-auth";
import { createAssistantTools, type AttachModel, type ModelEndpoint } from "./assistant-tools";
import type { OAuthProviderConfig, WebConfig } from "./config";
import { DEFAULT_RUNNER_DIR, localScripts, ScriptSandbox, scriptMachineIssue, scriptMachineScripts, scriptsOff, sealedScripts, type HostedScripts } from "./script-sandbox";
import { isColorScheme, openDb, type Db, type ModelAccess, type ModelRow, type ShareRole, type UserRow } from "./db";
import { withoutInternalNotesOnWire } from "./internal-note-wire";
import { NotePublication } from "./note-publication";
import { openSupabaseStore } from "./db-supabase";
import { createThermalWorkerFetch } from "./thermal-fetch";
import { esc, formatWhen, setWaitingApprovals, type Flash } from "./ui";
import { DEFAULT_STARTER, type ModelStore, isStarterKind, previewOfStarter, summarize } from "./models";
import { createLocalWebStorage, type WebModelHub, type WebModels, type WebStorage, type WebStorageFactory } from "./web-storage";
import { watchReview } from "./review-watch";
import { parseReviewPublicationRequest, parseReviewPublicationResponse } from "./model-reviews";
import { parseReviewAlternativeRequest, parseReviewAlternativeResponse, parseReviewProposal } from "./model-reviews";
import { comparisonContextAvailable } from "./review-comparison";
import { parseReviewList, parseReviewListRequest, parseModelReviews, parseReviewDetail, parseReviewDetailRequest, parseReviewContext, parseReviewSelection, ReviewAccessDenied, ReviewContextChanged, type ModelReview, type ModelReviewProvider, type ReviewContext } from "./model-reviews";
import { createSiteContextHandler } from "@permitzip/bim-site-context";
import type { StoredObject } from "@permitzip/bim-object-store";
import type { ObjectStoreError } from "@permitzip/bim-object-store/errors";
import type { Result } from "@permitzip/bim-object-store/result";
import { downloadName, isBearerExport } from "./model-files";
import { finishSignIn, SignInError, startSignIn, type Fetch } from "./oauth";
import { createLinkedHosts, LINK_STATE_PREFIX, linkedReturnFor, readLinkKeys, type LinkedProvider, type LinkKeys } from "./linked-hosts";
import { readReviewFeedback, requestedPlanReview, returnedPlanReview } from "./approval-feedback";
import { earlyAccessPage, invitationStatus, readChoice, type EarlyAccessProvider } from "./early-access";
import { approvalPlanMode } from "./approval-plan-view";
import { approvalPlanEvidence, approvalStanding, standingAllowsApproval, type ApprovalStanding } from "./approval-plan";
import { hostedApprovalUnavailablePage, hostedApprovalPage, approvalPage, approvalsPage, assistantConsentPage, confirmEmailPage, connectPage, copyAccessPage, filesPage, forgotPage, forkPage, invitationPage, landingPage, linkedOfferPage, loginPage, messagePage, modelsPage, notePublicationPage, privacyPage, quotePage, resetPage, settingsPage, sharePage, signupPage, supabaseResetPage, termsPage, type LinkedModelsView, type LinkedSwitch } from "./pages";
import { confirmMail, EMAIL_SHAPE, invitationMail, resetMail, smtpMailer, type Mailer } from "./mailer";
import { INVITATION_DAYS, normalizeInviteEmail, type InvitationRole } from "./model-invitations";
import { bindOAuthState, CONFIRM_LINK_HOURS, digest, hashPassword, issueEmailConfirmation, issuePasswordReset, pkcePair, randomToken, verifyPassword } from "./secrets";
import { exchangePkceCode, googleAuthorizeUrl, requestPasswordReset, signInWithPassword, signUpWithPassword, SupabaseAuthError, updatePassword, verifyTokenHash, type SupabaseUser } from "./supabase-auth";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(HERE, "..");
const SESSION_COOKIE = "mutinybim_session";
const OAUTH_BIND_COOKIE = "mutinybim_oauth_bind";
const SUPABASE_PKCE_COOKIE = "mutinybim_sb_pkce";
const SUPABASE_RECOVERY_COOKIE = "mutinybim_sb_recovery";
const SESSION_DAYS = 30;
const SESSION_TOUCH_MS = 5 * 60_000;
const PRE_AUTH_WS_BYTES = 64 * 1024;
const PRE_AUTH_WS_TIMEOUT_MS = 15_000;
/** After a linked sign-in, a password can be set without the old one for this long (the recovery path). */
const RECOVERY_WINDOW_MS = 10 * 60_000;

function safeDecodeUriComponent(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

/** Short, non-PII device/browser label derived from User-Agent for the active-sessions list. */
function browserLabel(req?: IncomingMessage): string {
  const ua = typeof req?.headers["user-agent"] === "string" ? req.headers["user-agent"] : "";
  if (!ua) return "Browser";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\/|Opera/.test(ua)
      ? "Opera"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Chrome\/|CriOS\//.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : "Browser";
  const osName = /iPhone|iPad|iPod/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Macintosh|Mac OS X/.test(ua)
        ? "macOS"
        : /Windows/.test(ua)
          ? "Windows"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  return osName ? `${browser} on ${osName}` : browser;
}

/** Resolves the caller's IP for rate limiting, trusting Fly-Client-IP / X-Forwarded-For only behind a trusted proxy. */
function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const fly = req.headers["fly-client-ip"];
    if (typeof fly === "string" && fly.trim() !== "") return fly.trim();
    const forwarded = req.headers["x-forwarded-for"];
    if (typeof forwarded === "string") {
      const first = forwarded.split(",")[0]?.trim();
      if (first) return first;
    }
  }
  return req.socket.remoteAddress ?? "?";
}

export type { HostedApprovalProvider, HostedApprovalTarget, HostedApprovalCard, HostedApprovalDetail, HostedApprovalSubmission } from "./hosted-approvals";
export type { ModelReview, ModelReviewProvider, ModelReviewTarget, ReviewDetail, ReviewProposal, ReviewAlternativeRequest, ReviewAlternativeResponse } from "./model-reviews";

/** Identity read from the app's existing native session, never from a request body. */
export interface VerifiedWebSession { readonly id: string; readonly userId: string }

export interface AppOptions<Models extends WebModels = ModelStore> {
  /** A prepared records backend, independent of the login provider. The app owns its lifetime. */
  readonly records?: (config: WebConfig) => Db;
  /** Run one HTTP request or socket message with its verified native session; null for other authentication. */
  readonly withVerifiedSession?: <T>(session: VerifiedWebSession | null, action: () => Promise<T>) => Promise<T>;
  /** A complete host storage bundle. Omit to retain the personal/self-hosted disk stores. */
  readonly storage?: WebStorageFactory<Models>;
  /** Optional reader for the signed-in person's published reviews of this exact model head. */
  readonly reviews?: ModelReviewProvider;
  /** Optional human checkpoints in the existing Approvals pages; absent in personal deployments. */
  readonly approvalProvider?: HostedApprovalProvider;
  /** Optional host contact list. Personal deployments have no invitation or signup routes. */
  readonly earlyAccess?: EarlyAccessProvider;
  /** Used by tests to answer the sign-in provider's addresses. */
  readonly fetchImpl?: Fetch;
  /** Skip the editor bundle (tests that only need accounts and sync). */
  readonly editor?: boolean;
  /** Used by tests to answer where an assistant's metadata address points. */
  readonly resolveHost?: (hostname: string) => Promise<readonly string[]>;
  /** How long an assistant's change waits on the approvals page inside its tool call (tests shorten it). */
  readonly approvalWaitMs?: number;
  /** How long an assistant's bim_apply_output works before it answers pending (tests shorten it; default from bim-mcp). */
  readonly applyAnswerMs?: number;
  /** Where assistants' scripts run (tests pass a runner on this computer); default from the config. */
  readonly scripts?: HostedScripts;
  /** The key linked-host passes are kept under (tests); default MUTINYBIM_WEB_LINK_KEY. null: linked hosts off. */
  readonly linkKeys?: LinkKeys | null;
  /** Delivers the app's email (tests pass a recording mailer). Default: SMTP when MUTINYBIM_WEB_MAIL=smtp; null: none. */
  readonly mailer?: Mailer | null;
}

/**
 * Who makes presentation renders: the render machine when one is configured,
 * else (undefined) a render job on this machine, as before. A render machine
 * that can't be reached refuses the render in words unless the operator chose
 * MUTINYBIM_WEB_RENDER_FALLBACK=local: rendering here instead would load the
 * shared machine the render machine exists to spare, and hide the outage.
 */
export function renderMachineFor(
  config: Pick<WebConfig, "render">,
  log: (line: string) => void = (line) => console.warn(`[mutinybim-web] ${line}`),
  /** Tests shorten how long a stopped render machine is waited for. */
  client: Pick<RenderServiceClientOptions, "wakeMs"> = {},
): PresentationRenderer | undefined {
  const chosen = config.render;
  if (!chosen) return undefined;
  if ("issue" in chosen) {
    log(chosen.issue);
    return async () => {
      throw new RenderJobError(chosen.issue);
    };
  }
  return renderServiceRenderer({ ...client, url: chosen.url, secret: chosen.secret, fallback: chosen.fallback, ...(chosen.build ? { build: chosen.build } : {}), log });
}

/**
 * Sealed scripts on the script machine when one is configured, else
 * (undefined) in this machine's box, as before. A script machine that can't
 * be reached refuses the script in words unless the operator chose
 * MUTINYBIM_WEB_SCRIPT_FALLBACK=local: running here instead would load the
 * shared machine the script machine exists to spare, and hide the outage.
 */
export function scriptMachineFor(
  config: Pick<WebConfig, "scriptMachine" | "scripts">,
  /** This machine's own box: used only for MUTINYBIM_WEB_SCRIPT_FALLBACK=local. */
  local: () => Pick<ScriptSandbox, "runHere">,
  log: (line: string) => void = (line) => console.warn(`[mutinybim-web] ${line}`),
  /** Tests shorten how long a stopped script machine is waited for. */
  client: Pick<ScriptMachineClientOptions, "wakeMs"> = {},
): HostedScripts | undefined {
  const chosen = config.scriptMachine;
  if (!chosen || (config.scripts?.mode ?? "sealed") !== "sealed") return undefined;
  if ("issue" in chosen) {
    log(chosen.issue);
    return scriptMachineIssue(chosen.issue);
  }
  const box = chosen.fallback === "local" ? local() : null;
  const machine = scriptMachineRunner({ ...client, url: chosen.url, secret: chosen.secret, fallback: chosen.fallback, ...(box ? { local: { run: (request) => box.runHere(request) } } : {}), ...(chosen.build ? { build: chosen.build } : {}), log });
  return scriptMachineScripts(machine, { ...(config.scripts?.maxRunning ? { maxRunning: config.scripts.maxRunning } : {}) });
}

/** The scripts setting as a runner: the sealed box (default; on the script machine when one is set), off, or this computer's own runner (loopback servers only). */
function scriptsFor(config: WebConfig): HostedScripts {
  const chosen = config.scripts ?? { mode: "sealed" };
  if (chosen.mode === "off") return scriptsOff("Scripts are off on this server. Turn on a tool family with bim_enable_pack and use its tools, or run the script with the open-source kit on your own computer and send its output to bim_apply_output.");
  if (chosen.mode === "local") {
    console.warn("[mutinybim-web] scripts run in plain local processes (MUTINYBIM_WEB_SCRIPTS=local): for one person's own computer only");
    return localScripts(new LocalScriptRunner({ repoRoot: path.resolve(APP_DIR, "../..") }));
  }
  const box = () => new ScriptSandbox({ runnerDir: chosen.runnerDir ?? DEFAULT_RUNNER_DIR, workDir: path.join(os.tmpdir(), "mutinybim-script-requests"), ...(chosen.maxRunning ? { maxRunning: chosen.maxRunning } : {}) });
  return scriptMachineFor(config, box) ?? sealedScripts(box());
}

export interface App<Models extends WebModels = ModelStore> {
  readonly server: Server;
  readonly db: Db;
  readonly models: Models;
  listen(): Promise<void>;
  /** Waits for work the app finished after replying, such as sending email. */
  settled(): Promise<void>;
  close(): Promise<void>;
}

class Refusal extends Error {
  constructor(readonly status: number, readonly words: string) {
    super(words);
  }
}

/** An opened stored file, or a refusal saying the file store isn't answering (the failure is logged, never shown). */
function openedOrRefuse<T>(opened: Result<T, ObjectStoreError>, fileId: string): T {
  if (opened.ok) return opened.value;
  const { error } = opened;
  console.error("[mutinybim-web] a stored file couldn't be opened", {
    fileId, error: error._tag, ...(error._tag === "ObjectStoreUnavailable" ? { operation: error.operation, backend: error.backend, detail: error.detail } : {}),
  });
  throw new Refusal(503, "The file store isn't answering right now. Try the download again in a minute.");
}

/** RFC 8187 attr-char excludes these four characters left by encodeURIComponent. */
function uploadAttachment(name: string): string {
  const encoded = encodeURIComponent(name).replace(/['()*]/g, ch => "%" + ch.charCodeAt(0).toString(16).toUpperCase());
  return "attachment; filename*=UTF-8''" + encoded;
}

/** Send an opened stored file as a private download. Its stream is cancelled when the response can't start. */
async function sendStored(res: ServerResponse, stored: StoredObject, headers: Record<string, string>, status = 200): Promise<void> {
  try {
    res.writeHead(status, { "content-length": String(stored.info.sizeBytes), "cache-control": "private, no-store", "x-content-type-options": "nosniff", ...headers });
  } catch (error) {
    await stored.body.cancel().catch(() => undefined);
    throw error;
  }
  // SAFETY: Node's web ReadableStream and the DOM lib's are the same runtime class; TypeScript sees two declarations.
  const body = Readable.fromWeb(stored.body as NodeReadableStream<Uint8Array>);
  // Someone cancelling a download isn't an error.
  await pipeline(body, res).catch((err: unknown) => {
    if (errorCode(err) !== "ERR_STREAM_PREMATURE_CLOSE") throw err;
  });
}

function send(res: ServerResponse, status: number, type: string, body: string | Uint8Array, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store", ...headers });
  res.end(body);
}

function html(res: ServerResponse, status: number, body: string, headers: Record<string, string> = {}, uploadOrigin?: string): void {
  // Allow an explicitly configured local development bucket on upload pages only.
  const local = uploadOrigin && /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$/.test(uploadOrigin) ? " " + uploadOrigin : "";
  send(res, status, "text/html; charset=utf-8", body, {
    "content-security-policy": "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: wss: https:" + local + "; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self' https:",
    "x-content-type-options": "nosniff",
    "referrer-policy": "same-origin",
    ...headers,
  });
}

function uploadPage(url: URL) {
  const raw = url.searchParams.get("page");
  return raw && /^[0-9]{1,6}$/.test(raw) ? Number(raw) : 0;
}

const compress = promisify(gzip);

function json(res: ServerResponse, status: number, body: unknown): void {
  send(res, status, "application/json", JSON.stringify(body));
}

function redirect(res: ServerResponse, location: string, headers: Record<string, string | string[]> = {}): void {
  res.writeHead(303, { location, "cache-control": "no-store", ...headers });
  res.end();
}

function cookies(req: IncomingMessage): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at <= 0) continue;
    const key = part.slice(0, at).trim();
    const raw = part.slice(at + 1).trim();
    out.set(key, safeDecodeUriComponent(raw) ?? raw);
  }
  return out;
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buf.length;
    if (size > BODY_LIMIT) throw new Refusal(413, "That form was too large.");
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function readForm(req: IncomingMessage): Promise<URLSearchParams> {
  return new URLSearchParams(await readBody(req));
}

/** The `scheme` of a small JSON body (the editor's theme toggle), or null. */
async function readJson(req: IncomingMessage): Promise<unknown> {
  const text = await readBody(req);
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null && "scheme" in parsed ? parsed.scheme : null;
  } catch (err) {
    console.error("[mutinybim-web] a JSON body didn't parse", { err });
    return null;
  }
}

/** The path of the page a form was posted from, when it was this app. */
function refererPath(req: IncomingMessage): string | null {
  const referer = req.headers.referer;
  if (!referer) return null;
  try {
    const url = new URL(referer);
    return url.host === req.headers.host ? url.pathname + url.search : null;
  } catch (err) {
    console.error("[mutinybim-web] the referer wasn't an address", { err });
    return null;
  }
}

/** Only addresses inside this app may be a return target (no open redirect). */
function safeReturn(value: string | null | undefined, fallback = "/models"): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || /[^!-~]|\\/.test(value)) return fallback;
  return value;
}

/**
 * For pages whose address holds a one-time token: the Referer header carries only
 * this app's origin, never the path with the token, even to this site. Not
 * "no-referrer", which makes browsers send `Origin: null` on the page's own form
 * posts, so the same-site check would refuse them.
 */
const TOKEN_PAGE = { "referrer-policy": "strict-origin" } as const;

/** An error's code or name, for logs that must not repeat its message. */
function errorCode(err: unknown): string {
  if (err instanceof Error) return "code" in err && (typeof err.code === "string" || typeof err.code === "number") ? String(err.code) : err.name;
  return typeof err;
}

function baseModelOf(modelId: string): string {
  return parseBranchModelId(modelId)?.baseModelId ?? modelId;
}

/** Per-address attempt counter for sign-in forms (resets each window). */
class Throttle {
  private readonly hits = new Map<string, { count: number; until: number }>();
  constructor(private readonly limit: number, private readonly windowMs: number) {}
  allow(key: string): boolean {
    const nowMs = Date.now();
    const entry = this.hits.get(key);
    if (!entry || entry.until < nowMs) {
      this.hits.set(key, { count: 1, until: nowMs + this.windowMs });
      return true;
    }
    entry.count += 1;
    return entry.count <= this.limit;
  }
}

export function createApp(config: WebConfig, options?: AppOptions): App;
export function createApp<Models extends WebModels>(config: WebConfig, options: AppOptions<Models> & { readonly storage: WebStorageFactory<Models> }): App<Models>;
export function createApp(config: WebConfig, options: AppOptions<WebModels> = {}): App<WebModels> {
  installFirstPartyAddOns();
  const db: Db = options.records !== undefined ? options.records(config) : config.supabase?.secretKey
    ? openSupabaseStore({ url: config.supabase.url, secretKey: config.supabase.secretKey, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}) })
    : openDb(path.join(config.dataDir, "accounts.sqlite"));
  let storage: WebStorage | undefined;
  try {
    storage = (options.storage === undefined ? createLocalWebStorage : options.storage)({ config, db });
    return buildApp(config, options, db, storage);
  } catch (err) {
    void closeStorage(db, storage).catch((problem: unknown) =>
      console.error("[mutinybim-web] startup cleanup failed", { code: errorCode(problem) }));
    throw err;
  }
}

async function closeStorage(db: Db, storage?: WebStorage): Promise<void> {
  try { if (storage) await storage.close(); }
  finally { await db.close(); }
}

function buildApp(config: WebConfig, options: AppOptions<WebModels>, db: Db, storage: WebStorage): App<WebModels> {
  const reviews = options.reviews;
  let closing: Promise<void> | undefined;
  // Closing a transport cannot cancel work already admitted to the backend.
  const inFlight = new Set<Promise<unknown>>();
  function track(work: Promise<unknown>): void {
    inFlight.add(work);
    const done = () => { inFlight.delete(work); };
    void work.then(done, done);
  }
  const { models, creator, files: fileStore, library: libraryAssetStore, uploads, ifc } = storage;
  const bucketTests = new Throttle(6, 60_000);
  const planCuts = new Throttle(30, 60_000);
  const fileUploads = new Throttle(30, 60_000);
  const libraryWrites = new Throttle(60, 60_000);
  const libraryUploads = new Throttle(12, 60_000);
  const siteContextHandler = createSiteContextHandler();
  const throttle = new Throttle(20, 10 * 60_000);
  const mailer = options.mailer !== undefined ? options.mailer : config.mail ? smtpMailer(config.mail) : null;
  // A few reset emails per address per hour, so nobody can flood an inbox or keep replacing its link.
  const resetMailLimit = new Throttle(3, 60 * 60_000);
  // The same for confirmation emails, which a signed-in person asks for about their own address.
  const confirmMailLimit = new Throttle(3, 60 * 60_000);
  // Invitations: a cap per owner on making them, and per invited address on emailing them.
  const inviteLimit = new Throttle(30, 60 * 60_000);
  const inviteMailLimit = new Throttle(3, 60 * 60_000);
  const afterReply = new Set<Promise<void>>();
  const ipOf = (req: IncomingMessage): string => clientIp(req, Boolean(config.trustProxy));
  const syncUrl = `${config.origin.replace(/^http/, "ws")}/sync`;
  const canReviewPlan = async (personId: string, modelId: string): Promise<boolean> => {
    const baseId = baseModelOf(modelId);
    const found = await db.accessTo(personId, baseId);
    return Boolean(found && (await models.copyAdmission(baseId, modelId, personId, found.access !== "view"))?.canWrite);
  };
  const approvals = new ApprovalBook(db, canReviewPlan);
  const notePublication = new NotePublication(db, models);
  setWaitingApprovals((userId) => approvals.cachedWaiting(userId));
  const linkedHosts = createLinkedHosts({ config, db, keys: options.linkKeys !== undefined ? options.linkKeys : readLinkKeys(), ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}) });
  const assistantAuth: AssistantAuthOptions = { origin: config.origin, families: TOOL_FAMILIES, db, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}), ...(options.resolveHost ? { resolveHost: options.resolveHost } : {}) };

  const editor: EditorDemo | null =
    options.editor === false
      ? null
      : createEditorDemo({
          ...hostedEditorInputs,
          outDir: process.env.MUTINYBIM_WEB_BUILD ?? path.join(config.dataDir, "editor-build"),
          // The image's sources never change: don't stat every input on each editor request.
          watchSources: process.env.NODE_ENV !== "production",
          mainModelId: async () => "unused",
          authority: async () => ({ error: "Open the model from My models." }),
        });

  const scripts = new Map<string, Promise<string>>();
  const bundleClient = (name: "settings" | "uploads"): Promise<string> => {
    const script = scripts.get(name) ?? build({ entryPoints: [path.join(APP_DIR, `client/${name}.ts`)], bundle: true, write: false, format: "esm", platform: "browser", target: "es2022", minify: true, logLevel: "silent" })
      .then((r) => r.outputFiles[0]?.text ?? "")
      .catch((err: unknown) => {
        scripts.delete(name);
        throw err;
      });
    scripts.set(name, script);
    return script;
  };

  let appCss: Promise<string> | null = null;
  const bundleCss = (): Promise<string> => {
    const from = path.join(APP_DIR, "styles/app.css");
    appCss ??= Promise.all([readFile(from, "utf8"), import("@tailwindcss/postcss")])
      .then(([source, { default: tailwind }]) => postcss([tailwind({ base: APP_DIR })]).process(source, { from }))
      .then((r) => r.css)
      .catch((err: unknown) => {
        appCss = null;
        throw err;
      });
    return appCss;
  };

  const sessionTouchAt = new Map<string, number>();
  const touchSessionIfStale = (tokenHash: string): void => {
    const nowMs = Date.now();
    const last = sessionTouchAt.get(tokenHash);
    if (last !== undefined && nowMs - last < SESSION_TOUCH_MS) return;
    sessionTouchAt.set(tokenHash, nowMs);
    if (sessionTouchAt.size > 4096) sessionTouchAt.clear();
    track(db.touchSession(tokenHash).catch(() => {}));
  };

  const sessionToken = (req: IncomingMessage): string | null => cookies(req).get(SESSION_COOKIE) ?? null;
  const sessionUser = async (req: IncomingMessage): Promise<UserRow | null> => {
    const token = sessionToken(req);
    if (!token) return null;
    const hash = digest(token);
    const person = await db.userBySession(hash);
    if (person) touchSessionIfStale(hash);
    return person;
  };
  /** True when this session came from a linked sign-in in the last few minutes (setting a password needs no old one then). */
  const recentProviderSignIn = async (req: IncomingMessage): Promise<boolean> => {
    const token = sessionToken(req);
    const info = token ? await db.session(digest(token)) : null;
    return Boolean(info && info.via !== "password" && info.via !== "reset" && Date.now() - Date.parse(info.created_at) < RECOVERY_WINDOW_MS);
  };

  const makeCookie = (name: string, value: string, maxAgeS: number, cookiePath = "/"): string =>
    `${name}=${encodeURIComponent(value)}; Path=${cookiePath}; HttpOnly; SameSite=Lax; Max-Age=${maxAgeS}${config.secure ? "; Secure" : ""}`;

  const sessionCookie = (token: string, maxAgeS: number): string => makeCookie(SESSION_COOKIE, token, maxAgeS, "/");

  const startSession = async (userId: string, via: string, req?: IncomingMessage): Promise<string> => {
    const token = randomToken();
    const hash = digest(token);
    await db.createSession(hash, userId, new Date(Date.now() + SESSION_DAYS * 86_400_000), via, { label: browserLabel(req) });
    sessionTouchAt.set(hash, Date.now());
    return sessionCookie(token, SESSION_DAYS * 86_400);
  };

  /**
   * Ensures a Supabase Auth user has a matching local user + identity row.
   * An existing account is attached by email only when this sign-in came
   * through Google and Google reported the address verified. Supabase marks
   * every address confirmed when its "Confirm email" setting is off, so a
   * password sign-up proves nothing. An emailed link isn't enough either: the
   * Supabase user behind it may carry a password someone else chose. For the
   * same reason the Supabase user must sign in only through Google: Supabase
   * merges a Google sign-in into an existing Supabase user with that address,
   * which may already hold someone else's password.
   */
  async function syncSupabaseUser(sbUser: SupabaseUser, options?: { readonly allowCreate?: boolean; readonly provenBy?: "google" }): Promise<{ readonly user: UserRow; readonly created: boolean } | "email_in_use" | null> {
    const isGoogle = sbUser.providers.includes("google");
    const byIdentity = await db.userByIdentity("supabase", sbUser.id);
    if (byIdentity) {
      if (isGoogle) await db.linkIdentity("google", sbUser.id, byIdentity.id);
      return { user: byIdentity, created: false };
    }
    const byEmail = await db.userByEmail(sbUser.email);
    let created = false;
    if (byEmail) {
      if (options?.provenBy !== "google" || !sbUser.emailConfirmed || !sbUser.googleVerifiedEmail) {
        console.warn("[mutinybim-web] a supabase sign-in used an existing account's email; not attached", { userId: byEmail.id });
        return "email_in_use";
      }
      await db.linkIdentity("supabase", sbUser.id, byEmail.id);
    } else {
      if (options?.allowCreate === false || !config.signupOpen) return null;
      created = await db.createSupabaseUser({ id: sbUser.id, email: sbUser.email, displayName: sbUser.displayName });
    }
    // A duplicate insert can lose to a different binding. Only the stored
    // subject owner can receive this session or its Google sign-in marker.
    const linked = await db.userByIdentity("supabase", sbUser.id);
    if (!linked || linked.id !== (byEmail?.id ?? sbUser.id)) return "email_in_use";
    if (isGoogle) await db.linkIdentity("google", sbUser.id, linked.id);
    if (created) console.log("[mutinybim-web] account synced from supabase", { userId: linked.id, google: isGoogle });
    return { user: linked, created };
  }

  /** A form post or cookie-authenticated WebSocket upgrade must come from this app's own origin. */
  const sameOrigin = (req: IncomingMessage): boolean => {
    const fetchSite = req.headers["sec-fetch-site"];
    if (fetchSite !== undefined && fetchSite !== "same-origin") return false;
    const origin = req.headers.origin;
    if (!origin) return true;
    if (origin === config.origin) return true;
    const host = req.headers.host;
    if (!host) return false;
    return origin === `${config.secure ? "https" : "http"}://${host}`;
  };

  const NOT_YOURS = "That model isn't in your account or shared with you. It may have been deleted, or its owner stopped sharing it.";
  // The same words whether the file never existed or its model isn't the person's to see.
  const NO_FILE = "That file isn't here. It may have been deleted with its model, or the model is no longer shared with you.";
  /** A model the person owns or that was shared with them. */
  async function copyExportAccess(personId: string, modelId: string) {
    const baseId = parseBranchModelId(modelId)?.baseModelId;
    if (!baseId) return null;
    const found = await db.accessTo(personId, baseId);
    return found ? models.copyAdmission(baseId, modelId, personId, found.access !== "view") : null;
  }

  /** A share can outlive a signed-out browser. Verify both after storage I/O. */
  async function liveFileGrant<T>(req: IncomingMessage, user: UserRow, lookup: Promise<T>): Promise<T | null> {
    const grant = await lookup;
    return grant && (await sessionUser(req))?.id === user.id ? grant : null;
  }

  /** Recheck the grant after bucket I/O, immediately before releasing a bearer URL. */
  async function redirectDownload(res: ServerResponse, fileId: string, key: string, name: string, contentType: string,
    stillAllowed: () => Promise<boolean>, expectedBytes?: number): Promise<void> {
    const store = fileStore.remoteDownloads;
    if (!store?.signReadUrl) throw new Refusal(503, "This store cannot sign download links.");
    const info = openedOrRefuse(await store.head(key), fileId);
    if (!info || (expectedBytes !== undefined && info.sizeBytes !== expectedBytes)) throw new Refusal(404, NO_FILE);
    const url = openedOrRefuse(await store.signReadUrl(key, { expiresInSeconds: 300, downloadName: name, contentType }), fileId);
    if (!await stillAllowed()) throw new Refusal(404, NO_FILE);
    res.writeHead(302, { location: url, "cache-control": "private, no-store", "referrer-policy": "no-referrer" });
    res.end();
  }

  /**
   * Who is asking for a stored file: the browser's signed-in person, or the
   * person behind an assistant's or CLI's bearer token, so an assistant can
   * fetch the `download_url` its own export returned. A bearer request never
   * falls back to the browser's cookie. A CLI grant reaches only the one model
   * or copy it names (a copy grant only a proposal or private copy, as its
   * tools do); a `models` grant reaches what its person can open. `current`
   * rechecks the session or grant after storage I/O, immediately before bytes
   * or a signed link leave the app.
   */
  interface FileReader {
    readonly person: UserRow;
    readonly exportsOnly: boolean;
    readonly reaches: (modelId: string, copyRole?: string) => boolean;
    readonly current: () => Promise<boolean>;
  }
  async function fileReader(req: IncomingMessage, user: UserRow | null): Promise<FileReader | "refused" | null> {
    // Only a bearer token is an assistant's. A browser behind a proxy's Basic sign-in still uses its cookie.
    const bearer = req.headers.authorization;
    if (bearer === undefined || !/^bearer(?:\s|$)/i.test(bearer)) {
      return user ? { person: user, exportsOnly: false, reaches: () => true, current: async () => (await sessionUser(req))?.id === user.id } : null;
    }
    // Scoped stores verify the browser session only; they take no bearer here, as uploads take none.
    const signed = options.withVerifiedSession ? null : await verifyAccessToken(bearer, assistantAuth);
    if (!signed) return "refused";
    const { cli } = signed;
    return {
      person: signed.user, exportsOnly: true,
      reaches: (modelId, copyRole) => !cli || (cli.target === modelId &&
        (cli.kind !== "branch" || copyRole === "proposal" || copyRole === "private_option")),
      current: async () => {
        const now = await verifyAccessToken(bearer, assistantAuth);
        return now?.grantId === signed.grantId && now.scope === signed.scope && now.user.id === signed.user.id;
      },
    };
  }

  /** A stored file's download (`/files/<id>`, its issue manifest, or a copy's export): true when this request was one. */
  async function serveStoredFile(req: IncomingMessage, res: ServerResponse, pathname: string, user: UserRow | null): Promise<boolean> {
    if (req.method !== "GET") return false;
    const copyFileRoute = pathname.match(/^\/models\/([a-z0-9-]+)\/files\/copy\/([A-Za-z0-9_-]{1,64})\/(f-[0-9a-f]{32})$/);
    const fileRoute = copyFileRoute ? null : pathname.match(/^\/files\/(f-[0-9a-f]{32})(\/manifest)?$/);
    if (!copyFileRoute && !fileRoute) return false;
    const reader = await fileReader(req, user);
    if (reader === null) return false;
    if (reader === "refused") {
      res.writeHead(401, { "content-type": "application/json", "cache-control": "no-store", "www-authenticate": 'Bearer error="invalid_token"' });
      res.end(JSON.stringify({ error: "This server did not accept that access token. It may have expired or been revoked. Reconnect the assistant, then fetch the link again." }));
      return true;
    }
    const person = reader.person;
    if (copyFileRoute?.[1] && copyFileRoute[2] && copyFileRoute[3]) {
      const scope = `${copyFileRoute[1]}~${copyFileRoute[2]}`;
      const readable = async () => {
        const copy = await copyExportAccess(person.id, scope);
        return Boolean(copy && reader.reaches(scope, copy.role));
      };
      if (!await readable()) throw new Refusal(404, NO_FILE);
      const file = await fileStore.copyExport(scope, copyFileRoute[3]);
      if (!file || (reader.exportsOnly && !isBearerExport(file.kind, file.content_type))) throw new Refusal(404, NO_FILE);
      const stillAllowed = async () => await readable() && await reader.current();
      if (fileStore.remoteDownloads?.signReadUrl) {
        await redirectDownload(res, file.id, file.storage_key, file.download_name, file.content_type, stillAllowed, file.size_bytes);
        return true;
      }
      const stored = openedOrRefuse(await fileStore.open(file), file.id);
      if (!stored) throw new Refusal(404, NO_FILE);
      let sendable = false;
      try {
        // Checked again after opening: access can change while the file opens.
        sendable = stored.info.sizeBytes === file.size_bytes && await stillAllowed();
      } finally {
        if (!sendable) await stored.body.cancel().catch(() => undefined);
      }
      if (!sendable) throw new Refusal(404, NO_FILE);
      await sendStored(res, stored, {
        "content-type": file.content_type,
        "content-disposition": `attachment; filename="${file.download_name}"`,
        etag: `"${file.sha256}"`,
      });
      return true;
    }
    if (!fileRoute?.[1]) return false;
    const file = await db.files.byId(fileRoute[1]);
    // A model export grant does not include printed sets, issued sets or their manifests.
    if (reader.exportsOnly && (!file || !isBearerExport(file.kind, file.content_type))) throw new Refusal(404, NO_FILE);
    const found = file && reader.reaches(file.model_id) ? await db.accessTo(person.id, file.model_id) : null;
    if (!file || !found) throw new Refusal(404, NO_FILE);
    const manifest = Boolean(fileRoute[2]);
    if (manifest && (!fileStore.remoteDownloads || file.kind !== "issued_set" || !/\/issues\/[^/]+\/[^/]+\.pdf$/.test(file.storage_key))) {
      throw new Refusal(404, NO_FILE);
    }
    const key = manifest ? file.storage_key.replace(/[^/]+$/, "manifest.json") : file.storage_key;
    const name = manifest ? "manifest.json" : downloadName(found.model.name, file);
    const contentType = manifest ? "application/json" : file.content_type;
    const stillAllowed = async () => Boolean(await db.accessTo(person.id, file.model_id)) && await reader.current();
    if (fileStore.remoteDownloads?.signReadUrl) {
      await redirectDownload(res, file.id, key, name, contentType, stillAllowed);
      return true;
    }
    const stored = openedOrRefuse(await fileStore.open({ storage_key: key }), file.id);
    if (!stored) {
      console.error("[mutinybim-web] a listed file's contents are missing from storage", { fileId: file.id, modelId: file.model_id });
      throw new Refusal(404, "That file's contents are no longer stored on this server. Print or issue the set again.");
    }
    // A share, session or grant may have changed while the file opened.
    let sendable = false;
    try { sendable = await stillAllowed(); }
    finally { if (!sendable) await stored.body.cancel().catch(() => undefined); }
    if (!sendable) throw new Refusal(404, NO_FILE);
    await sendStored(res, stored, {
      "content-type": contentType,
      "content-disposition": `attachment; filename="${name}"`,
    });
    return true;
  }

  const reachableModel = async (user: UserRow, modelId: string): Promise<{ readonly model: ModelRow; readonly access: ModelAccess }> => {
    const found = await db.accessTo(user.id, modelId);
    if (!found) throw new Refusal(404, NOT_YOURS);
    return found;
  };

  async function reviewRevision(user: UserRow, modelId: string, branch: string | null): Promise<number> {
    const { model, access } = await reachableModel(user, modelId);
    const requested = branch === null ? model.id : `${model.id}~${branch}`;
    if (branch !== null && (!parseBranchModelId(requested) ||
        !await models.copyAdmission(model.id, requested, user.id, access !== "view"))) {
      throw new Refusal(404, NOT_YOURS);
    }
    const head = await models.headFor(model.id, requested);
    if (!head) throw new Refusal(404, NOT_YOURS);
    return head.revision;
  }

  /** Renaming, deleting and sharing are the owner's alone. */
  const ownModel = async (user: UserRow, modelId: string): Promise<ModelRow> => {
    const found = await reachableModel(user, modelId);
    if (found.access !== "owner") throw new Refusal(403, `Only the owner can do that. You can ${found.access === "edit" ? "edit" : "view"} “${found.model.name}”.`);
    return found.model;
  };

  const providerOf = (id: string): OAuthProviderConfig => {
    const provider = config.providers.find((p) => p.id === id);
    if (!provider) throw new Refusal(404, "That way of signing in isn't set up on this server.");
    return provider;
  };

  const callbackUri = (provider: OAuthProviderConfig) => `${config.origin}/auth/${provider.id}/callback`;
  const supabaseCallbackUri = () => `${config.origin}/auth/supabase/callback`;

  const linkedProviderOf = (id: string): LinkedProvider => {
    const provider = linkedHosts.provider(id);
    if (!provider) throw new Refusal(404, "Projects from that sign-in aren't set up on this server.");
    return provider;
  };

  /** Right after a sign-in with a linked host, once: offer to show its models too (or go straight on). */
  const afterSignIn = async (userId: string, provider: OAuthProviderConfig, returnTo: string): Promise<string> => {
    const host = linkedHosts.provider(provider.id);
    if (!host || (await db.linkedGrant(userId, host.id)) || (await db.linkedOfferAnswered(userId, host.id))) return returnTo;
    return `/auth/${host.id}/models/offer?return_to=${encodeURIComponent(returnTo)}`;
  };

  /** The linked hosts' sections on My models: for each host this person signs in with (or already linked). */
  async function linkedModelsView(user: UserRow, fresh: boolean): Promise<LinkedModelsView> {
    const mine = await db.identitiesOf(user.id);
    const eligible: LinkedProvider[] = [];
    for (const p of linkedHosts.providers) {
      if (mine.includes(p.id) || (await db.linkedGrant(user.id, p.id))) eligible.push(p);
    }
    const sections = await Promise.all(eligible.map((p) => linkedHosts.view(user, p, { fresh })));
    const keyMissing = linkedHosts.keyMissing ? config.providers.filter((p) => p.models && mine.includes(p.id)) : [];
    const emailDomain = user.email.split("@")[1]?.toLowerCase() ?? "";
    const linkPrompts: OAuthProviderConfig[] = [];
    if (emailDomain) {
      for (const p of config.providers) {
        if (!p.domains?.includes(emailDomain) || mine.includes(p.id)) continue;
        if (await db.linkedOfferAnswered(user.id, `link-prompt:${p.id}`)) continue;
        linkPrompts.push(p);
      }
    }
    return { sections, keyMissing, linkPrompts };
  }

  async function linkedSwitches(user: UserRow): Promise<{ readonly provider: LinkedProvider; readonly state: LinkedSwitch }[]> {
    return Promise.all(
      linkedHosts.providers.map(async (provider) => {
        const grant = await db.linkedGrant(user.id, provider.id);
        return { provider, state: !grant ? "off" : grant.state === "reconnect" ? "reconnect" : "on" };
      }),
    );
  }

  async function modelsView(user: UserRow, flash: Flash | null, status = 200, fresh = false, response?: string | null): Promise<{ status: number; body: string }> {
    const [own, shared, linked, pending, inbox, invitations, usage, early] = await Promise.all([
      db.modelsOf(user.id), db.sharedWith(user.id), linkedModelsView(user, fresh), db.pendingCreations(user.id), db.transfers.inbox(user.id),
      // Invitations wait for a confirmed address: until then the account may not be the inbox's owner.
      user.email_confirmed_at ? db.invitations.inbox(user.email) : Promise.resolve([]),
      uploads?.usage(user.id),
      invitationStatus(options.earlyAccess, user.id),
    ]);
    const offer = early?.state === "invite" && (user.email_confirmed_at || mailer) ? options.earlyAccess?.offer : undefined;
    let notice: Flash = null;
    if (response === "later" && early?.state === "later") notice = { kind: "ok", text: "We’ll show the invitation again in two weeks. You can join sooner in Settings." };
    if (response === "decline" && early?.state === "declined") notice = { kind: "ok", text: "Invitation dismissed. You can join later in Settings." };
    if (response === "withdraw" && early?.state === "declined") notice = { kind: "ok", text: "You’re off the list. No signup details are on file." };
    return { status, body: modelsPage(config, user, own, shared, flash ?? notice ?? undefined, linked, pending, inbox, invitations, usage, offer) };
  }

  /** Runs work after the reply has gone; `settled()` and `close()` wait for it. */
  function afterReplying(work: () => Promise<void>): void {
    const running: Promise<void> = work()
      .catch((err: unknown) => console.error("[mutinybim-web] work after a reply failed", { code: errorCode(err) }))
      .finally(() => afterReply.delete(running));
    afterReply.add(running);
  }

  /** Emails a reset link when an account uses this address and its hourly limit allows. Never logs the link. */
  async function mailResetLink(email: string): Promise<void> {
    const links = db.resetMail;
    if (!mailer || !links) return;
    const person = await db.userByEmail(email);
    if (!person) return;
    // Checked before a new link is made, so an over-limit request leaves the last emailed link working.
    if (!resetMailLimit.allow(person.email)) {
      console.log("[mutinybim-web] reset email skipped: hourly limit for this address", { userId: person.id });
      return;
    }
    const token = await issuePasswordReset(links.stage, person.id);
    const tokenHash = digest(token);
    try {
      await mailer.send(resetMail(config.origin, person.email, token));
    } catch (err) {
      links.discard(tokenHash);
      // A transport's error can echo the message, so only its code is logged.
      console.error("[mutinybim-web] reset email failed", { userId: person.id, code: errorCode(err) });
      return;
    }
    links.delivered(tokenHash);
    console.log("[mutinybim-web] reset email sent", { userId: person.id });
  }

  /** Emails a link that confirms the account's current address, within its hourly limit. Never logs the link. */
  async function mailConfirmation(person: UserRow): Promise<void> {
    if (!mailer) return;
    if (!confirmMailLimit.allow(person.email)) {
      console.log("[mutinybim-web] confirmation email skipped: hourly limit for this address", { userId: person.id });
      return;
    }
    const token = await issueEmailConfirmation(db, person.id, person.email);
    const tokenHash = digest(token);
    try {
      await mailer.send(confirmMail(config.origin, person.email, token));
    } catch (err) {
      await db.finishEmailConfirmationMail(tokenHash, false);
      console.error("[mutinybim-web] confirmation email failed", { userId: person.id, code: errorCode(err) });
      return;
    }
    await db.finishEmailConfirmationMail(tokenHash, true);
    console.log("[mutinybim-web] confirmation email sent", { userId: person.id });
  }

  /** Emails an invitation link within the invited address's hourly limit. Never logs the link or the address. */
  async function mailInvitation(invitationId: string, to: string, token: string, invite: { readonly inviter: string; readonly model: string; readonly role: InvitationRole }): Promise<void> {
    if (!mailer) return;
    if (!inviteMailLimit.allow(to)) {
      console.log("[mutinybim-web] invitation email skipped: hourly limit for this address", { invitationId });
      return;
    }
    try {
      await mailer.send(invitationMail(config.origin, to, token, invite));
      console.log("[mutinybim-web] invitation email sent", { invitationId });
    } catch (err) {
      console.error("[mutinybim-web] invitation email failed", { invitationId, code: errorCode(err) });
    }
  }

  /** The owner's Share page: personal shares, open invitations and any ownership offer. */
  async function shareView(user: UserRow, model: ModelRow, options: { email?: string; flash?: Flash; link?: { readonly email: string; readonly url: string } } = {}): Promise<string> {
    const [shares, offer, invitations] = await Promise.all([db.sharesOf(model.id), db.transfers.outgoing(model.id), db.invitations.outgoing(model.id, user.id)]);
    return sharePage(config, user, model, shares, { ...options, offer, invitations, mail: mailer !== null });
  }

  /** The Settings page, which knows whether this server sends email and lists active sessions. */
  const settings = (person: UserRow, linked: readonly string[], opts: Parameters<typeof settingsPage>[3] = {}): string => settingsPage(config, person, linked, { ...opts, mail: mailer !== null, earlyAccess: options.earlyAccess?.offer.name });

  async function settingsSessions(userId: string, req: IncomingMessage) {
    const token = sessionToken(req);
    const currentHash = token ? digest(token) : null;
    const rows = await db.sessionsOf(userId, currentHash);
    const byId = new Map<string, number>();
    for (const set of live.values()) {
      for (const entry of set) {
        if (entry.active && entry.userId === userId && entry.auth.kind === "session") {
          byId.set(entry.auth.sessionId, (byId.get(entry.auth.sessionId) ?? 0) + 1);
        }
      }
    }
    if (byId.size === 0) return rows;
    return rows.map((row) => ({ ...row, liveModels: byId.get(row.id) ?? 0 }));
  }

  async function renderSettings(
    person: UserRow,
    req: IncomingMessage,
    opts: {
      readonly flash?: Flash | null;
      readonly passwordFree?: boolean;
      readonly linkedModels?: NonNullable<Parameters<typeof settingsPage>[3]>["linkedModels"];
    } = {},
  ): Promise<string> {
    const [linked, linkedModels, sessions, usage] = await Promise.all([
      db.identitiesOf(person.id),
      opts.linkedModels ? Promise.resolve(opts.linkedModels) : linkedSwitches(person),
      settingsSessions(person.id, req),
      uploads?.usage(person.id),
    ]);
    return settings(person, linked, {
      ...(opts.flash ? { flash: opts.flash } : {}),
      ...(opts.passwordFree !== undefined ? { passwordFree: opts.passwordFree } : {}),
      linkedModels,
      usage,
      sessions,
    });
  }

  async function handleAuthCallback(req: IncomingMessage, res: ServerResponse, url: URL, provider: OAuthProviderConfig): Promise<void> {
    const clearBind = makeCookie(OAUTH_BIND_COOKIE, "", 0, `/auth/${provider.id}/callback`);
    const error = url.searchParams.get("error");
    if (error) {
      const words = error === "access_denied" ? `You didn't allow MutinyBIM on ${provider.label.replace(/^Log in with /i, "")}. Nothing changed.` : `${provider.label} sign-in stopped (${error}). Try again, or sign in with email.`;
      return html(res, 400, loginPage(config, { returnTo: "/models", flash: { kind: "error", text: words } }), { "set-cookie": clearBind });
    }
    const code = url.searchParams.get("code");
    const stateParam = url.searchParams.get("state");
    const browserNonce = cookies(req).get(OAUTH_BIND_COOKIE) ?? null;
    const state = stateParam && browserNonce ? await db.takeOAuthState(bindOAuthState(stateParam, browserNonce)) : null;
    if (!code || !state || state.provider !== provider.id || state.return_to.startsWith(LINK_STATE_PREFIX)) {
      return html(res, 400, loginPage(config, { returnTo: "/models", flash: { kind: "error", text: "That sign-in link expired, was already used, or was opened in a different browser. Start again." } }), { "set-cookie": clearBind });
    }
    const person = await finishSignIn({ provider, redirectUri: callbackUri(provider), code, codeVerifier: state.code_verifier, db, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}) });
    const linking = state.return_to.startsWith("link:");
    const returnTo = safeReturn(linking ? state.return_to.slice(5) : state.return_to);
    const known = await db.userByIdentity(provider.id, person.subject);
    async function confirmProviderEmail(user: UserRow): Promise<void> {
      if (person.emailVerified && person.email && !user.email_confirmed_at) {
        await db.confirmIdentityEmail(provider.id, person.subject, user.id, person.email);
      }
    }
    if (linking) {
      const current = await sessionUser(req);
      if (!current) return redirect(res, "/login?return_to=%2Fsettings", { "set-cookie": clearBind });
      if (known && known.id !== current.id) {
        return html(res, 409, await renderSettings(current, req, { flash: { kind: "error", text: `That ${provider.label.replace(/^Log in with /i, "")} account is already linked to another MutinyBIM account.` } }), { "set-cookie": clearBind });
      }
      await db.linkIdentity(provider.id, person.subject, current.id);
      await confirmProviderEmail(current);
      console.log("[mutinybim-web] linked a sign-in", { provider: provider.id, userId: current.id });
      return redirect(res, await afterSignIn(current.id, provider, `${returnTo}${returnTo.includes("?") ? "&" : "?"}linked=${provider.id}`), { "set-cookie": clearBind });
    }
    if (known) {
      await confirmProviderEmail(known);
      console.log("[mutinybim-web] signed in", { provider: provider.id, userId: known.id });
      return redirect(res, await afterSignIn(known.id, provider, returnTo), { "set-cookie": [clearBind, await startSession(known.id, provider.id, req)] });
    }
    if (!person.email) return html(res, 400, loginPage(config, { returnTo, flash: { kind: "error", text: `${provider.label} didn't share an email address, which a MutinyBIM account needs. Sign up with email instead.` } }), { "set-cookie": clearBind });
    const sameEmail = await db.userByEmail(person.email);
    if (sameEmail) {
      const how = config.supabase?.google ? "Google or your password" : "its password";
      return html(res, 409, loginPage(config, { email: person.email, returnTo: "/settings", flash: { kind: "error", text: `A MutinyBIM account with ${person.email} already exists. Log in with ${how}, then link ${provider.label.replace(/^Log in with /i, "")} under Settings → Ways to log in.` } }), { "set-cookie": clearBind });
    }
    if (!config.signupOpen) return html(res, 403, loginPage(config, { returnTo, flash: { kind: "error", text: "New accounts can't be made on this server right now." } }), { "set-cookie": clearBind });
    const user = await db.createUser({ id: randomUUID(), email: person.email, displayName: person.name ?? person.email.split("@")[0] ?? "You", passwordHash: null });
    await db.linkIdentity(provider.id, person.subject, user.id);
    await confirmProviderEmail(user);
    console.log("[mutinybim-web] account made through a sign-in provider", { provider: provider.id, userId: user.id });
    return redirect(res, await afterSignIn(user.id, provider, returnTo), { "set-cookie": [clearBind, await startSession(user.id, provider.id, req)] });
  }

  /** Finishes a Supabase Auth callback (Google OAuth PKCE, email confirmation, or password recovery). */
  async function handleSupabaseCallback(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const sb = config.supabase;
    if (!sb) throw new Refusal(404, "Supabase sign-in isn't set up on this server.");
    const clearPkce = makeCookie(SUPABASE_PKCE_COOKIE, "", 0, "/auth/supabase/callback");
    const error = url.searchParams.get("error");
    if (error) {
      const desc = url.searchParams.get("error_description");
      const words = error === "access_denied" ? "You didn't allow Google sign-in. Nothing changed." : desc ? `Sign-in stopped: ${desc}` : `Sign-in stopped (${error}). Try again, or sign in with email.`;
      return html(res, 400, loginPage(config, { returnTo: "/models", flash: { kind: "error", text: words } }), { "set-cookie": clearPkce });
    }
    const code = url.searchParams.get("code");
    const tokenHash = url.searchParams.get("token_hash");
    const rawType = url.searchParams.get("type");
    const pkceStateKey = cookies(req).get(SUPABASE_PKCE_COOKIE) ?? null;
    const state = pkceStateKey ? await db.takeOAuthState(pkceStateKey) : null;
    let verified: { readonly user: SupabaseUser; readonly accessToken: string };
    let flow: "google" | "signup" | "recovery" | "email" = "email";
    let viaPkce = false;
    let returnTo = "/models";
    try {
      if (code) {
        if (!state || !state.provider.startsWith("supabase-")) {
          return html(res, 400, loginPage(config, { returnTo: "/models", flash: { kind: "error", text: "That sign-in link expired or was opened in a different browser. Start again." } }), { "set-cookie": clearPkce });
        }
        verified = await exchangePkceCode(sb, { code, codeVerifier: state.code_verifier }, options.fetchImpl);
        viaPkce = true;
        returnTo = safeReturn(state.return_to);
        if (state.provider === "supabase-google") flow = "google";
        else if (state.provider === "supabase-recovery") flow = "recovery";
        else if (state.provider === "supabase-signup") flow = "signup";
      } else if (tokenHash && (rawType === "signup" || rawType === "recovery" || rawType === "magiclink" || rawType === "email")) {
        verified = await verifyTokenHash(sb, { tokenHash, type: rawType }, options.fetchImpl);
        flow = rawType === "recovery" ? "recovery" : rawType === "signup" ? "signup" : "email";
        if (state) returnTo = safeReturn(state.return_to);
      } else {
        return html(res, 400, loginPage(config, { returnTo: "/models", flash: { kind: "error", text: "That sign-in link was incomplete or expired. Start again." } }), { "set-cookie": clearPkce });
      }
    } catch (err) {
      if (!(err instanceof SupabaseAuthError)) throw err;
      console.error("[mutinybim-web] supabase callback verification failed", { code: err.code, status: err.status });
      return html(res, err.status, loginPage(config, { returnTo: "/models", flash: { kind: "error", text: err.words } }), { "set-cookie": clearPkce });
    }
    const synced = await syncSupabaseUser(verified.user, flow === "google" ? { provenBy: "google" } : {});
    if (synced === "email_in_use") {
      return html(res, 409, loginPage(config, { returnTo: "/models", flash: { kind: "error", text: "That email belongs to an existing MutinyBIM account. Log in with that account's password, or reset it." } }), { "set-cookie": clearPkce });
    }
    if (!synced) {
      return html(res, 403, loginPage(config, { returnTo: "/models", flash: { kind: "error", text: "New accounts can't be made on this server right now." } }), { "set-cookie": clearPkce });
    }
    // Record a confirmed address only when the proof belongs to this browser's own sign-in: Google with no
    // password on the Supabase user and Google's own word for this address (the proof that attaches an
    // existing account), or a sign-up link opened in the browser that chose the password (PKCE).
    // A link opened anywhere else may confirm a Supabase user whose password someone else chose.
    // A local account that still holds a pre-migration password isn't confirmed this way either: whoever chose
    // that password keeps signing in with it. Its owner confirms with a mailed link after a password log-in.
    if (verified.user.emailConfirmed && !synced.user.password_hash
      && ((flow === "google" && verified.user.googleVerifiedEmail) || (flow === "signup" && viaPkce))) {
      await db.confirmIdentityEmail("supabase", verified.user.id, synced.user.id, verified.user.email);
    }
    if (flow === "recovery") {
      const cookiesOut = [
        clearPkce,
        await startSession(synced.user.id, "recovery", req),
        makeCookie(SUPABASE_RECOVERY_COOKIE, verified.accessToken, 600, "/reset-password"),
      ];
      return redirect(res, "/reset-password", { "set-cookie": cookiesOut });
    }
    const via = flow === "google" || verified.user.providers.includes("google") ? "google" : "supabase";
    const destination = synced.created && returnTo === "/models" ? "/models?welcome=1" : returnTo;
    return redirect(res, destination, { "set-cookie": [clearPkce, await startSession(synced.user.id, via, req)] });
  }

  /** Back from the linked host: keep its pass, then show its models. */
  async function handleLinkedCallback(req: IncomingMessage, res: ServerResponse, url: URL, provider: LinkedProvider): Promise<void> {
    const clearBind = makeCookie(OAUTH_BIND_COOKIE, "", 0, `/auth/${provider.id}/models/callback`);
    const current = await sessionUser(req);
    if (!current) return redirect(res, "/login?return_to=%2Fmodels", { "set-cookie": clearBind });
    const host = provider.label.replace(/^Log in with /i, "");
    const error = url.searchParams.get("error");
    if (error) {
      const words = error === "access_denied" ? `You didn't allow it on ${host}. Nothing changed; you can turn it on later under Settings.` : `${host} stopped (${error}${url.searchParams.get("error_description") ? `: ${url.searchParams.get("error_description")}` : ""}). Try again.`;
      const view = await modelsView(current, { kind: "error", text: words }, 400);
      return html(res, view.status, view.body, { "set-cookie": clearBind });
    }
    const code = url.searchParams.get("code");
    const stateParam = url.searchParams.get("state");
    const browserNonce = cookies(req).get(OAUTH_BIND_COOKIE) ?? null;
    const state = stateParam && browserNonce ? await db.takeOAuthState(bindOAuthState(stateParam, browserNonce)) : null;
    const linkedReturn = state ? linkedReturnFor(current, state.return_to) : null;
    if (!code || !state || state.provider !== provider.id || linkedReturn === null) {
      const view = await modelsView(current, { kind: "error", text: "That link expired, was already used, or was opened in a different browser. Start again." }, 400);
      return html(res, view.status, view.body, { "set-cookie": clearBind });
    }
    await linkedHosts.finish(provider, current, code, state.code_verifier);
    const returnTo = safeReturn(linkedReturn);
    return redirect(res, `${returnTo}${returnTo.includes("?") ? "&" : "?"}linked_models=${provider.id}`, { "set-cookie": clearBind });
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", config.origin);
    const { pathname } = url;
    const method = req.method ?? "GET";
    const user = await sessionUser(req);
    if (user && !pathname.startsWith("/dist/") && !pathname.startsWith("/assets/") && !pathname.startsWith("/static/")) {
      await approvals.waiting(user.id);
    }

    // The tool server and its sign-in addresses take requests from assistants (other origins, bearer tokens, no cookies).
    if (!options.withVerifiedSession && await assistantTools.handle(req, res, url)) return;

    if (method === "POST" && !sameOrigin(req)) throw new Refusal(403, "That form came from another site, so it was not accepted. Reload this app and try again.");

    const reference = pathname.match(/^\/api\/models\/([a-z0-9-]+)\/uploads\/ifc(?:\/([a-f0-9-]{36}))?$/);
    const upload = reference ?? pathname.match(/^\/api\/models\/([a-z0-9-]+)\/uploads(?:\/([a-f0-9-]{36})(?:\/(commit|cancel|content))?)?$/);
    if (uploads && upload?.[1]) {
      // Bearer access is limited to this route and the named Main model.
      // Never fall back to ambient cookies when a bearer grant is invalid.
      const bearer = req.headers.authorization;
      const signed = bearer !== undefined && !options.withVerifiedSession ? await verifyAccessToken(bearer, assistantAuth) : null;
      if (bearer !== undefined && ((signed?.cli?.kind !== "links" && signed?.cli?.kind !== "files") || signed.cli.target !== upload[1])) {
        return json(res, 403, { error: "Authorize model files for this model." });
      }
      const actor = signed?.user ?? user;
      if (!actor) return json(res, 401, { error: "Sign in first." });
      const model = upload[1], id = upload[2], action = upload[3];
      const grant = async () => {
        const lookup = db.accessTo(actor.id, model);
        if (!signed) return liveFileGrant(req, actor, lookup);
        const access = await lookup;
        const now = await verifyAccessToken(bearer, assistantAuth);
        return now?.grantId === signed.grantId && now.scope === signed.scope && now.user.id === actor.id ? access : null;
      };
      const access = await grant();
      if (!access) throw new Refusal(404, NO_FILE);
      if (reference) {
        if (!ifc) throw new Refusal(404, NO_FILE);
        if (method === "GET" && !id) {
          const result = url.searchParams.has("session") ? await ifc.session(model)
            : await ifc.panel(model, access.access !== "view" && (!signed || signed.cli?.kind === "links"));
          if (!await grant()) throw new Refusal(404, NO_FILE);
          return json(res, 200, result);
        }
        if (method === "GET" && id) {
          const stored = await ifc.open(model, id);
          if (!stored) throw new Refusal(404, NO_FILE);
          if (!await grant().catch(() => null)) {
            await stored.body.cancel();
            throw new Refusal(404, NO_FILE);
          }
          return sendStored(res, stored, { "content-type": "application/octet-stream", "content-disposition": "attachment" }, 200);
        }
        if (url.searchParams.has("plan")) {
          if (method !== "POST" || id || signed || req.headers.origin !== config.origin) throw new Refusal(403, "Open plans in this model.");
          if (!planCuts.allow(actor.id)) throw new Refusal(429, "Wait before requesting another cut.");
          let input: unknown;
          try { input = JSON.parse(await readBody(req)); } catch { throw new Refusal(400, "Invalid view settings."); }
          const result = await ifc.plans(model, input, async () => !!await grant())
            .catch((error: unknown) => error instanceof PlanCutFailure ? error : null);
          if (!result || !await grant()) return json(res, 409, { error: "The linked plan is unavailable. Check access and reload the view." });
          if (result instanceof PlanCutFailure) return json(res, 409, { error: result.message });
          return json(res, 200, result);
        }
        if (method !== "POST" || id) throw new Refusal(405, "Method not allowed.");
        if (access.access === "view" || (signed ? signed.cli?.kind !== "links" : req.headers.origin !== config.origin))
          throw new Refusal(403, "Authorize IFC changes for this model.");
        if (!fileUploads.allow(actor.id)) throw new Refusal(429, "Wait before changing another link.");
        const raw = await readBody(req);
        let body: unknown;
        try { body = JSON.parse(raw); } catch { throw new Refusal(400, "Invalid IFC details."); }
        const result = await ifc.change(model, actor.id, actor.display_name, body, canWrite).catch(() => null);
        if (!result) return json(res, 409, { error: "Couldn’t save this link. Check the IFC, refresh the list and retry when conversion is available." });
        return json(res, 200, result);
      }
      if (method === "PUT" && action === "content" && id) {
        if (access.access === "view" || !sameOrigin(req) || (!signed && req.headers.origin !== config.origin))
          throw new Refusal(403, "Edit access is required.");
        if (req.headers["if-none-match"] !== "*" || req.headers["content-type"] !== "application/octet-stream" ||
            !await uploads.receive(actor.id, model, id, Number(req.headers["content-length"]), req, canWrite))
          throw new Refusal(409, "Upload unavailable or incomplete.");
        return json(res, 201, { id });
      }
      if (method === "POST") {
        if (access.access === "view" || (!signed && req.headers.origin !== config.origin)) throw new Refusal(403, "Edit access is required.");
        if (!id) {
          if (!fileUploads.allow(actor.id)) throw new Refusal(429, "Wait a minute before uploading more files.");
          const raw = await readBody(req);
          let body: unknown;
          try { body = JSON.parse(raw); } catch { throw new Refusal(400, "Invalid file details."); }
          const input = uploadInput.safeParse(body);
          if (!input.success) throw new Refusal(400, "Choose a supported file up to 512 MiB or an IFC up to 150 MiB.");
          const target = await uploads.start(actor.id, model, input.data);
          if (target === "full") throw new Refusal(413, "There isn’t enough upload space for this file.");
          if (!target || !await canWrite()) throw new Refusal(404, NO_FILE);
          return json(res, 201, target);
        }
        if (action === "cancel") {
          await uploads.cancel(actor.id, model, id);
          return json(res, 200, { cancelled: true });
        }
        if (action === "commit") {
          const item = await uploads.find(model, id, actor.id);
          if (!item) throw new Refusal(404, NO_FILE);
          if (!await uploads.finish(actor.id, item, canWrite)) throw new Refusal(409, "Upload expired, incomplete or access changed.");
          return json(res, 200, { id });
        }
      }
      async function canWrite() {
        const current = await grant();
        return !!current && current.access !== "view";
      }
      if (method === "GET" && !id) {
        const files = await uploads.list(model, uploadPage(url));
        if (!await grant()) throw new Refusal(404, NO_FILE);
        return json(res, 200, { more: files.length > 100, files: files.slice(0, 100).map(({ id, name, category, size_bytes }) => ({ id, name, category, sizeBytes: size_bytes })) });
      }
      if ((method === "GET" || method === "HEAD") && id && !action) {
        const item = await uploads.find(model, id);
        if (!item) throw new Refusal(404, NO_FILE);
        // Panel links expire when the reference is switched or unlinked. Ordinary Files downloads stay independent.
        const pinned = url.searchParams.has("referenceId") || url.searchParams.has("versionId");
        const currentSource = async () => !pinned || !!await ifc?.isCurrentSource(model, item, url.searchParams);
        if (!await currentSource()) throw new Refusal(404, NO_FILE);
        if (method === "GET" && url.searchParams.has("metadata")) {
          if (!await grant()) throw new Refusal(404, NO_FILE);
          return json(res, 200, { id, name: item.name, sizeBytes: item.size_bytes, category: item.category });
        }
        const total = item.size_bytes;
        const range = req.headers.range ? byteRange(req.headers.range, total) : undefined;
        if (range === null) return send(res, 416, "application/octet-stream", "", { "content-range": `bytes */${total}` });
        const type = mediaType(item.name) ?? (/\.png$/i.test(item.name) ? "image/png" : /\.jpe?g$/i.test(item.name) ? "image/jpeg" : undefined);
        const headers = {
          "content-type": type ?? "application/octet-stream", "accept-ranges": "bytes",
          "content-disposition": type && !url.searchParams.has("download") ? "inline" : uploadAttachment(item.name),
          "content-security-policy": "default-src 'none'; sandbox", "cross-origin-resource-policy": "same-origin",
          ...(range && { "content-range": `bytes ${range.start}-${range.end}/${total}` }),
        };
        const stored = await uploads.open(item, range);
        if (!stored) throw new Refusal(404, NO_FILE);
        // Opening remote storage can outlast a version change or unlink.
        if (!await currentSource().catch(() => false) || !await grant().catch(() => null)) {
          await stored.body.cancel();
          throw new Refusal(404, NO_FILE);
        }
        if (method === "HEAD") {
          await stored.body.cancel();
          res.writeHead(range ? 206 : 200, { ...headers, "cache-control": "private, no-store", "content-length": stored.info.sizeBytes });
          res.end();
          return;
        }
        return sendStored(res, stored, headers, range ? 206 : 200);
      }
      throw new Refusal(405, "Method not allowed.");
    }

    if ((method === "GET" || method === "HEAD") && pathname === "/media/showcase-flythrough-theme.ogg") {
      const theme = await readFile(path.join(APP_DIR, "../../packages/bim-devserver/assets/showcase-flythrough-theme.ogg"));
      const range = req.headers.range ? byteRange(req.headers.range, theme.length) : undefined;
      if (range === null) return send(res, 416, "audio/ogg", "", { "content-range": `bytes */${theme.length}` });
      const bytes = range ? theme.subarray(range.start, range.end + 1) : theme;
      return send(res, range ? 206 : 200, "audio/ogg", bytes, {
        "accept-ranges": "bytes", "content-length": String(bytes.length), "cache-control": "public, max-age=3600",
        ...(range && { "content-range": `bytes ${range.start}-${range.end}/${theme.length}` }),
      });
    }
    if (method === "GET" && pathname === "/healthz") return json(res, 200, { ok: true });
    if (method === "GET" && pathname === "/static/app.css") return send(res, 200, "text/css; charset=utf-8", await bundleCss(), { "cache-control": "public, max-age=300" });
    if (method === "GET" && pathname === "/static/confirm.js") return send(res, 200, "text/javascript; charset=utf-8", await readFile(path.join(APP_DIR, "public/confirm.js")), { "cache-control": "public, max-age=300" });
    if (method === "GET" && pathname === "/static/approvals.js") return send(res, 200, "text/javascript; charset=utf-8", await readFile(path.join(APP_DIR, "public/approvals.js")), { "cache-control": "public, max-age=300" });
    if (method === "GET" && pathname === "/static/approval-feedback.js") return send(res, 200, "text/javascript; charset=utf-8", await readFile(path.join(APP_DIR, "public/approval-feedback.js")), { "cache-control": "public, max-age=300" });
    if (method === "GET" && pathname === "/static/uploads.js") return send(res, 200, "text/javascript; charset=utf-8", await bundleClient("uploads"));
    if (method === "GET" && pathname === "/static/settings.js") return send(res, 200, "text/javascript; charset=utf-8", await bundleClient("settings"), { "cache-control": "public, max-age=300" });

    if (method === "GET" && pathname === "/") return user ? redirect(res, "/models") : html(res, 200, landingPage(config));

    if (pathname === "/login") {
      if (method === "GET") {
        const returnTo = safeReturn(url.searchParams.get("return_to"));
        const headers = returnTo.startsWith("/invitations/") ? TOKEN_PAGE : {};
        return user ? redirect(res, returnTo, headers) : html(res, 200, loginPage(config, { returnTo }), headers);
      }
      if (method === "POST") {
        const form = await readForm(req);
        const email = (form.get("email") ?? "").trim().toLowerCase();
        const password = form.get("password") ?? "";
        const returnTo = safeReturn(form.get("return_to"));
        if (!throttle.allow(`login:${ipOf(req)}`)) return html(res, 429, loginPage(config, { email, returnTo, flash: { kind: "error", text: "Too many tries from here. Wait ten minutes, then try again." } }));
        if (config.supabase) {
          // Pre-migration local accounts still hold an scrypt hash; the right password opens them without linking anything.
          const localAccount = async (): Promise<UserRow | null> => {
            const legacy = email ? await db.userByEmail(email) : null;
            return legacy?.password_hash && (await verifyPassword(password, legacy.password_hash)) ? legacy : null;
          };
          try {
            const signedIn = await signInWithPassword(config.supabase, { email, password }, options.fetchImpl);
            const synced = await syncSupabaseUser(signedIn.user);
            if (synced === "email_in_use") {
              // The Supabase user stays unattached, but whoever knows this account's own password is its owner.
              const legacy = await localAccount();
              if (legacy) return redirect(res, returnTo, { "set-cookie": await startSession(legacy.id, "password", req) });
              return html(res, 409, loginPage(config, { email, returnTo, flash: { kind: "error", text: "That email belongs to an existing MutinyBIM account. Log in with that account's password, or reset it." } }));
            }
            if (!synced) return html(res, 403, loginPage(config, { email, returnTo, flash: { kind: "error", text: "New accounts can't be made on this server right now." } }));
            return redirect(res, returnTo, { "set-cookie": await startSession(synced.user.id, "password", req) });
          } catch (err) {
            if (!(err instanceof SupabaseAuthError)) throw err;
            if (err.code === "invalid_credentials") {
              const legacy = await localAccount();
              if (legacy) return redirect(res, returnTo, { "set-cookie": await startSession(legacy.id, "password", req) });
            }
            return html(res, err.status, loginPage(config, { email, returnTo, flash: { kind: "error", text: err.words } }));
          }
        }
        const found = email ? await db.userByEmail(email) : null;
        const ok = found?.password_hash ? await verifyPassword(password, found.password_hash) : false;
        if (!found || !ok) {
          const words = found && !found.password_hash ? "This account signs in through a linked account (no password). Use the button below." : "That email and password don't match an account. Check both and try again.";
          return html(res, 401, loginPage(config, { email, returnTo, flash: { kind: "error", text: words } }));
        }
        return redirect(res, returnTo, { "set-cookie": await startSession(found.id, "password", req) });
      }
    }

    if (pathname === "/forgot") {
      const mail = mailer !== null;
      if (method === "GET") return user ? redirect(res, "/settings#password") : html(res, 200, forgotPage(config, { mail }));
      if (method === "POST" && (config.supabase || mail)) {
        const form = await readForm(req);
        const email = (form.get("email") ?? "").trim().toLowerCase();
        if (!throttle.allow(`forgot:${ipOf(req)}`)) return html(res, 429, forgotPage(config, { email, mail, flash: { kind: "error", text: "Too many reset requests from here. Wait ten minutes, then try again." } }));
        if (!EMAIL_SHAPE.test(email)) return html(res, 400, forgotPage(config, { email, mail, flash: { kind: "error", text: "Enter a full email address, like name@example.com." } }));
        const sent = `If an account uses ${email}, we sent a password reset link. Check your inbox.`;
        if (!config.supabase) {
          // Reply before the lookup, so the time it takes can't tell anyone whether the account exists.
          html(res, 200, forgotPage(config, { email, mail, flash: { kind: "ok", text: sent } }));
          return afterReplying(() => mailResetLink(email));
        }
        const { verifier, challenge } = pkcePair();
        const state = randomToken();
        await db.saveOAuthState({ state, provider: "supabase-recovery", codeVerifier: verifier, returnTo: "/reset-password" });
        try {
          await requestPasswordReset(config.supabase, { email, redirectTo: supabaseCallbackUri(), codeChallenge: challenge }, options.fetchImpl);
        } catch (err) {
          if (err instanceof SupabaseAuthError && err.status === 429) {
            return html(res, 429, forgotPage(config, { email, mail, flash: { kind: "error", text: err.words } }));
          }
          console.error("[mutinybim-web] supabase password reset request failed", { err });
        }
        return html(res, 200, forgotPage(config, { email, mail, flash: { kind: "ok", text: sent } }), {
          "set-cookie": makeCookie(SUPABASE_PKCE_COOKIE, state, 900, "/auth/supabase/callback"),
        });
      }
    }

    if (pathname === "/reset-password" && config.supabase) {
      const recoveryToken = cookies(req).get(SUPABASE_RECOVERY_COOKIE) ?? null;
      if (!user || !recoveryToken) return redirect(res, "/forgot");
      if (method === "GET") return html(res, 200, supabaseResetPage({ email: user.email }));
      if (method === "POST") {
        const password = (await readForm(req)).get("password") ?? "";
        if (password.length < 8) return html(res, 400, supabaseResetPage({ email: user.email, flash: { kind: "error", text: "Use a password of at least 8 characters." } }));
        try {
          await updatePassword(config.supabase, { accessToken: recoveryToken, password }, options.fetchImpl);
        } catch (err) {
          if (!(err instanceof SupabaseAuthError)) throw err;
          return html(res, err.status, supabaseResetPage({ email: user.email, flash: { kind: "error", text: err.words } }));
        }
        await revokeUserCredentials(user.id, null);
        console.log("[mutinybim-web] password reset through supabase recovery", { userId: user.id });
        return redirect(res, "/models?reset=1", {
          "set-cookie": [makeCookie(SUPABASE_RECOVERY_COOKIE, "", 0, "/reset-password"), await startSession(user.id, "reset", req)],
        });
      }
    }

    const reset = pathname.match(/^\/reset\/([A-Za-z0-9_-]{20,80})$/);
    if (reset?.[1]) {
      const tokenHash = digest(reset[1]);
      const person = await db.userByPasswordReset(tokenHash);
      if (method === "GET") return html(res, person ? 200 : 410, resetPage({ token: reset[1], email: person?.email ?? null }), TOKEN_PAGE);
      if (method === "POST") {
        if (!person) return html(res, 410, resetPage({ token: reset[1], email: null }), TOKEN_PAGE);
        const password = (await readForm(req)).get("password") ?? "";
        if (password.length < 8) return html(res, 400, resetPage({ token: reset[1], email: person.email, flash: { kind: "error", text: "Use a password of at least 8 characters." } }), TOKEN_PAGE);
        // The link is checked again where it is used up: of two uses at once, only one saves a password.
        const redeemed = await db.redeemPasswordReset(tokenHash, await hashPassword(password));
        if (!redeemed) return html(res, 410, resetPage({ token: reset[1], email: null }), TOKEN_PAGE);
        await revokeUserCredentials(redeemed.id, null);
        console.log("[mutinybim-web] password reset with a reset link", { userId: redeemed.id });
        return redirect(res, "/models?reset=1", { "set-cookie": await startSession(redeemed.id, "reset", req) });
      }
    }

    if (method === "GET" && pathname === "/terms") return html(res, 200, termsPage());
    if (method === "GET" && pathname === "/privacy") return html(res, 200, privacyPage());

    if (pathname === "/signup") {
      if (method === "GET") {
        const returnTo = safeReturn(url.searchParams.get("return_to"));
        const headers = returnTo.startsWith("/invitations/") ? TOKEN_PAGE : {};
        return user ? redirect(res, returnTo, headers) : html(res, 200, signupPage(config, { returnTo }), headers);
      }
      if (method === "POST") {
        const form = await readForm(req);
        const returnTo = safeReturn(form.get("return_to"));
        const headers = returnTo.startsWith("/invitations/") ? TOKEN_PAGE : {};
        if (!config.signupOpen) return html(res, 403, signupPage(config, { returnTo }), headers);
        const destination = returnTo === "/models" ? "/models?welcome=1" : returnTo;
        const email = (form.get("email") ?? "").trim().toLowerCase();
        const name = (form.get("name") ?? "").trim().slice(0, 80);
        const password = form.get("password") ?? "";
        const fail = (text: string, status = 400) => html(res, status, signupPage(config, { email, name, returnTo, flash: { kind: "error", text } }), headers);
        if (!throttle.allow(`signup:${ipOf(req)}`)) return fail("Too many sign-ups from here. Wait ten minutes, then try again.", 429);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail("Enter a full email address, like name@example.com.");
        if (!name) return fail("Enter your name; it's what people editing with you see.");
        if (password.length < 8) return fail("Use a password of at least 8 characters.");
        // The sign-up page requires the agreement box (HTML `required`, so a
        // browser can't submit without it). A post that sends no `agree` field
        // at all, such as the app's own tests, is accepted; an explicit "no"
        // is refused.
        if (form.has("agree") && form.get("agree") !== "1") return fail("Tick the box to agree to the Terms of use and the Privacy notice.");
        if (config.supabase) {
          const { verifier, challenge } = pkcePair();
          const state = randomToken();
          await db.saveOAuthState({ state, provider: "supabase-signup", codeVerifier: verifier, returnTo });
          try {
            const signedUp = await signUpWithPassword(config.supabase, { email, password, displayName: name, redirectTo: supabaseCallbackUri(), codeChallenge: challenge }, options.fetchImpl);
            if (signedUp.alreadyExists) return fail("An account with that email already exists. Log in instead.", 409);
            if (signedUp.needsConfirmation) {
              return html(res, 200, loginPage(config, { email, returnTo, flash: { kind: "ok", text: `Check your email — we sent a confirmation link to ${email}. Open it to finish creating your account.` } }), {
                ...headers,
                "set-cookie": makeCookie(SUPABASE_PKCE_COOKIE, state, 900, "/auth/supabase/callback"),
              });
            }
            const synced = await syncSupabaseUser({ ...signedUp.user, displayName: name });
            if (synced === "email_in_use") return fail("An account with that email already exists. Log in instead.", 409);
            if (!synced) return fail("New accounts can't be made on this server right now.", 403);
            console.log("[mutinybim-web] account made", { userId: synced.user.id, auth: "supabase" });
            return redirect(res, destination, { "set-cookie": await startSession(synced.user.id, "password", req) });
          } catch (err) {
            if (!(err instanceof SupabaseAuthError)) throw err;
            return fail(err.words, err.status);
          }
        }
        if (await db.userByEmail(email)) return fail("An account with that email already exists. Log in instead.", 409);
        const created = await db.createUser({ id: randomUUID(), email, displayName: name, passwordHash: await hashPassword(password) });
        console.log("[mutinybim-web] account made", { userId: created.id });
        redirect(res, destination, { "set-cookie": await startSession(created.id, "password", req) });
        if (mailer) afterReplying(() => mailConfirmation(created));
        return;
      }
    }

    if (method === "POST" && pathname === "/logout") {
      const token = cookies(req).get(SESSION_COOKIE);
      if (token) {
        const hash = digest(token);
        await db.deleteSession(hash);
        disconnectSession(hash);
      }
      return redirect(res, "/", { "set-cookie": sessionCookie("", 0) });
    }

    if (method === "GET" && pathname === "/auth/supabase/google/start") {
      if (!config.supabase?.google) throw new Refusal(404, "Google sign-in isn't set up on this server.");
      const returnTo = safeReturn(url.searchParams.get("return_to"));
      const { verifier, challenge } = pkcePair();
      const state = randomToken();
      await db.saveOAuthState({ state, provider: "supabase-google", codeVerifier: verifier, returnTo });
      const target = googleAuthorizeUrl(config.supabase, { redirectTo: supabaseCallbackUri(), codeChallenge: challenge });
      return redirect(res, target, { "set-cookie": makeCookie(SUPABASE_PKCE_COOKIE, state, 900, "/auth/supabase/callback") });
    }

    if (method === "GET" && pathname === "/auth/supabase/callback") {
      return handleSupabaseCallback(req, res, url);
    }

    const authStart = pathname.match(/^\/auth\/([a-z0-9-]+)\/start$/);
    if (method === "GET" && authStart?.[1]) {
      const provider = providerOf(authStart[1]);
      const returnTo = safeReturn(url.searchParams.get("return_to"));
      const linking = url.searchParams.get("link") === "1";
      if (linking && !user) return redirect(res, "/login?return_to=%2Fsettings");
      try {
        const browserNonce = randomToken();
        const target = await startSignIn({ provider, redirectUri: callbackUri(provider), returnTo: linking ? `link:${returnTo}` : returnTo, db, browserNonce, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}) });
        return redirect(res, target, { "set-cookie": makeCookie(OAUTH_BIND_COOKIE, browserNonce, 900, `/auth/${provider.id}/callback`) });
      } catch (err) {
        if (!(err instanceof SignInError)) throw err;
        console.error("[mutinybim-web] starting a provider sign-in failed", { provider: provider.id, err: err.message });
        return html(res, 502, loginPage(config, { returnTo, flash: { kind: "error", text: err.words } }));
      }
    }
    const linkPromptDismiss = pathname.match(/^\/auth\/([a-z0-9-]+)\/link-prompt\/dismiss$/);
    if (user && method === "POST" && linkPromptDismiss?.[1]) {
      const provider = providerOf(linkPromptDismiss[1]);
      await db.answerLinkedOffer(user.id, `link-prompt:${provider.id}`);
      return redirect(res, "/models");
    }
    const linkedRoute = pathname.match(/^\/auth\/([a-z0-9-]+)\/models\/(start|callback|offer)$/);
    if (linkedRoute?.[1] && linkedRoute[2]) {
      const provider = linkedProviderOf(linkedRoute[1]);
      if (!user) return redirect(res, `/login?return_to=${encodeURIComponent(linkedRoute[2] === "callback" ? "/models" : pathname + url.search)}`);
      const returnTo = safeReturn(url.searchParams.get("return_to"));
      try {
        if (method === "GET" && linkedRoute[2] === "offer") return html(res, 200, linkedOfferPage(config, user, provider, returnTo));
        if (method === "POST" && linkedRoute[2] === "offer") {
          await db.answerLinkedOffer(user.id, provider.id);
          return redirect(res, safeReturn((await readForm(req)).get("return_to")));
        }
        if (method === "GET" && linkedRoute[2] === "start") {
          await db.answerLinkedOffer(user.id, provider.id);
          const browserNonce = randomToken();
          return redirect(res, await linkedHosts.start(provider, user, returnTo, browserNonce), {
            "set-cookie": makeCookie(OAUTH_BIND_COOKIE, browserNonce, 900, `/auth/${provider.id}/models/callback`),
          });
        }
        if (method === "GET" && linkedRoute[2] === "callback") return await handleLinkedCallback(req, res, url, provider);
      } catch (err) {
        if (!(err instanceof SignInError)) throw err;
        console.error("[mutinybim-web] linking a host's models failed", { provider: provider.id, err: err.message });
        const view = await modelsView(user, { kind: "error", text: err.words }, 502);
        return html(res, view.status, view.body);
      }
    }
    const authCallback = pathname.match(/^\/auth\/([a-z0-9-]+)\/callback$/);
    if (method === "GET" && authCallback?.[1]) {
      const provider = providerOf(authCallback[1]);
      try {
        return await handleAuthCallback(req, res, url, provider);
      } catch (err) {
        if (!(err instanceof SignInError)) throw err;
        console.error("[mutinybim-web] finishing a provider sign-in failed", { provider: provider.id, err: err.message });
        return html(res, 502, loginPage(config, { returnTo: "/models", flash: { kind: "error", text: err.words } }));
      }
    }

    // Stored files answer a signed-in browser or an assistant's bearer token.
    if (await serveStoredFile(req, res, pathname, user)) return;

    // Everything below needs a signed-in person.
    if (!user) {
      if (pathname.startsWith("/api/")) return json(res, 401, { error: "You are signed out. Log in again." });
      if (method === "GET" && (pathname.startsWith("/m/") || pathname.startsWith("/models/") || pathname.startsWith("/files/") || ["/models", "/settings", "/connect", "/quote", "/approvals"].includes(pathname) || pathname.startsWith("/approvals/") || pathname === "/oauth/authorize")) {
        return redirect(res, `/login?return_to=${encodeURIComponent(pathname + url.search)}`);
      }
    }

    if (user && pathname === "/api/hosted/merges") {
      if (method !== "POST") return json(res, 405, { error: "Use the editor to review a merge." });
      const token = sessionToken(req);
      if (!token || !req.headers.origin || req.headers["x-merge-user"] !== user.id ||
          req.headers["content-type"]?.split(";")[0] !== "application/json") {
        return json(res, 403, { error: "Reload the editor before reviewing merges." });
      }
      const body = await readBody(req);
      let input;
      try { input = mergeRequest.parse(JSON.parse(body)); }
      catch { return json(res, 400, { error: "Invalid merge request." }); }
      const access = await db.accessTo(user.id, input.projectId);
      if (!access || access.access === "view") return json(res, 404, { error: "This merge isn't available to you." });
      try {
        const merges = await models.mergesFor?.(input.projectId);
        if (!merges) return json(res, 503, { error: "This host does not support branch review." });
        const result = await merges.handle({ userId: user.id, tokenHash: digest(token) }, input.request);
        // Only the on-demand comparison carries two full model snapshots.
        if ("comparison" in result && result.comparison && req.headers["accept-encoding"]?.split(",").some(v => v.trim() === "gzip")) {
          const compressed = await compress(JSON.stringify(result), { level: 1 });
          return send(res, 200, "application/json", compressed, { "content-encoding": "gzip", vary: "Accept-Encoding" });
        }
        return json(res, 200, result);
      } catch (err) {
        if (err instanceof MergeRefusal) return json(res, err.status, { error: err.message });
        console.error("[mutinybim-web] merge review unavailable", { action: input.request.action, ...errorSummary(err) });
        return json(res, 503, { error: "Merge review is unavailable. Try again." });
      }
    }

    if (user && pathname.startsWith("/api/library/")) {
      // Model sharing does not grant catalog publishing rights. Until the host
      // has a library role and verified team, only personal saves are allowed.
      if (await libraryAssetStore.handleNodeRequest(req, res, {
        actorUserId: user.id,
        actorTeamId: null,
        authorizeWrite: async (_request, scope) => {
          if (scope !== undefined && scope !== "personal") {
            return { ok: false, status: 403, error: "Shared library publishing is unavailable." };
          }
          if (!libraryWrites.allow(user.id) || (pathname === "/api/library/blobs" && !libraryUploads.allow(user.id))) {
            return { ok: false, status: 429, error: "Too many library writes. Try again in a minute." };
          }
          return { ok: true };
        },
      })) return;
    }

    if (user && pathname === "/api/site-context") {
      if (await siteContextHandler(req, res, url)) return;
    }

    if (options.earlyAccess && pathname === "/early-access") {
      const provider = options.earlyAccess;
      if (!user) return redirect(res, "/login?return_to=%2Fearly-access");
      if (method === "POST") {
        if (req.headers.origin !== config.origin || req.headers["content-type"]?.split(";")[0] !== "application/x-www-form-urlencoded") {
          throw new Refusal(403, "Return to My models and try again.");
        }
        const choice = readChoice(await readForm(req), user, provider.offer);
        if (!choice || (await sessionUser(req))?.id !== user.id) {
          return html(res, 400, messagePage(config, user, "Check your signup", "Check your account, name, firm, role and contact permission.", { href: "/early-access", label: "Review details" }));
        }
        try {
          await provider.respond(user.id, choice);
        } catch {
          return html(res, 503, messagePage(config, user, "Couldn’t save your choice", "Try again in a moment.", { href: "/early-access", label: "Try again" }));
        }
        return redirect(res, choice.action === "join" ? "/early-access" : "/models?early=" + choice.action);
      }
      if (method === "GET") {
        const status = await invitationStatus(provider, user.id);
        if (!status) return html(res, 503, messagePage(config, user, "Early access is unavailable", "Try again later.", { href: "/models", label: "Back to my models" }));
        return html(res, 200, earlyAccessPage(config, user, provider.offer, status, url.searchParams));
      }
    }

    if (user && pathname === "/models") {
      if (method === "GET") {
        const welcome = url.searchParams.get("welcome") === "1";
        await creator.recover(user.id);
        const deleted = url.searchParams.get("deleted");
        const joined = url.searchParams.get("joined");
        const flash = welcome ? { kind: "ok" as const, text: `Welcome, ${user.display_name}. Make your first model below.` }
          : deleted ? { kind: "ok" as const, text: `Deleted “${deleted}”.` }
          : joined ? { kind: "ok" as const, text: `Accepted. “${joined.slice(0, 120)}” is under Shared with you.` }
          : url.searchParams.get("invitation") === "declined" ? { kind: "ok" as const, text: "Invitation declined. Nothing was shared." }
          : url.searchParams.get("reset") === "1" ? { kind: "ok" as const, text: "Your new password is saved. You were signed out everywhere else." }
          : null;
        const linkedId = url.searchParams.get("linked_models");
        const linkedProvider = linkedId ? linkedHosts.provider(linkedId) : null;
        const linkedSignInId = url.searchParams.get("linked");
        const linkedSignIn = linkedSignInId ? config.providers.find((p) => p.id === linkedSignInId) : null;
        const view = await modelsView(
          user,
          flash ??
            (linkedProvider
              ? { kind: "ok", text: `Done. Your ${linkedProvider.models.label} are below.` }
              : linkedSignIn
                ? { kind: "ok", text: `Linked. You can now log in with ${linkedSignIn.label.replace(/^Log in with /i, "")}.` }
                : null),
          200,
          url.searchParams.get("fresh") === "1" || Boolean(linkedProvider),
          url.searchParams.get("early"),
        );
        return html(res, view.status, view.body);
      }
      if (method === "POST") {
        const form = await readForm(req);
        const name = (form.get("name") ?? "").trim().slice(0, 120);
        const start = form.get("start") ?? DEFAULT_STARTER;
        if (!name) {
          const view = await modelsView(user, { kind: "error", text: "Give the model a name." }, 400);
          return html(res, view.status, view.body);
        }
        if (!isStarterKind(start) || !previewOfStarter(start)) {
          const view = await modelsView(user, { kind: "error", text: "That model starter is not available. Choose one of the starters below." }, 400);
          return html(res, view.status, view.body);
        }
        const key = form.get("creation_key") ?? randomUUID();
        if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(key)) {
          const view = await modelsView(user, { kind: "error", text: "Open My models and submit a fresh creation form." }, 400);
          return html(res, view.status, view.body);
        }
        const result = await creator.create(user.id, key, name, start, config.modelLimit);
        if (result === "quota") {
          const unit = config.modelLimit === 1 ? "model" : "models";
          const view = await modelsView(user, { kind: "error", text: `A free account keeps up to ${config.modelLimit} ${unit}. Free a slot to make another.` }, 409);
          return html(res, view.status, view.body);
        }
        if (result === "conflict") {
          const view = await modelsView(user, { kind: "error", text: "This form already requested a different model. Use a fresh form to make another." }, 409);
          return html(res, view.status, view.body);
        }
        if (result === "busy") {
          res.setHeader("retry-after", "1");
          const view = await modelsView(user, { kind: "error", text: "Your model is being created. Reopen My models to see it." }, 503);
          return html(res, view.status, view.body);
        }
        if (result.state === "abandoned") {
          const view = await modelsView(user, { kind: "error", text: "The starter could not be published. Use a fresh form to create the model." }, 410);
          return html(res, view.status, view.body);
        }
        return redirect(res, `/m/${result.model_id}?view=plan`);
      }
    }
    if (user && method === "POST" && pathname === "/models/creations/cancel") {
      const form = await readForm(req);
      const result = await creator.cancel(user.id, form.get("creation_key") ?? "");
      if (result === "busy") {
        const view = await modelsView(user, { kind: "error", text: "This model is being saved. Reopen My models to check its status." }, 409);
        return html(res, view.status, view.body);
      }
      return redirect(res, "/models");
    }

    const forkRoute = pathname.match(/^\/models\/([a-z0-9-]+)\/fork$/);
    if (user && forkRoute?.[1] && (method === "GET" || method === "POST")) {
      const source = await ownModel(user, forkRoute[1]);
      if (method === "GET") return html(res, 200, forkPage(config, user, source, (await models.head(source.id)).revision));
      const form = await readForm(req);
      const nonce = form.get("creation_key") ?? "";
      const name = (form.get("name") ?? "").trim();
      const rawRevision = form.get("source_revision") ?? "";
      const revision = Number(rawRevision);
      if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(nonce) || !name || name.length > 120 || !/^\d+$/.test(rawRevision) || !Number.isSafeInteger(revision)) {
        throw new Refusal(400, "Open the fork form again, name the copy and confirm the source revision.");
      }
      const prior = await creator.forkReceipt(user.id, nonce, source.id, revision);
      if (prior?.state === "ready" && prior.name === name) return redirect(res, `/m/${prior.model_id}?view=plan`);
      const model = await models.head(source.id);
      if (model.revision !== revision) throw new Refusal(409, "The original changed. Open the fork form again to review the saved revision.");
      await ownModel(user, source.id);
      const result = await creator.fork(user.id, nonce, name, model, config.modelLimit);
      if (result === "quota") throw new Refusal(409, "Your account has no free model slot for this fork.");
      if (result === "conflict") throw new Refusal(409, "This form already requested a different model. Use a fresh fork form.");
      if (result === "busy") throw new Refusal(503, "This fork is still being created. Reopen My models or submit the same form again.");
      if (result.state === "abandoned") throw new Refusal(410, "The fork could not be saved. Reopen the original and use a fresh form.");
      return redirect(res, `/m/${result.model_id}?view=plan`);
    }
    const modelAction = pathname.match(/^\/models\/([a-z0-9-]+)\/(rename|delete)$/);
    if (user && method === "POST" && modelAction?.[1]) {
      const model = await ownModel(user, modelAction[1]);
      if (modelAction[2] === "rename") {
        const name = ((await readForm(req)).get("name") ?? "").trim().slice(0, 120);
        if (!name) {
          const view = await modelsView(user, { kind: "error", text: "A model needs a name." }, 400);
          return html(res, view.status, view.body);
        }
        if (!(await db.renameModel(model.id, name, user.id))) throw new Refusal(404, NOT_YOURS);
        return redirect(res, "/models");
      }
      // Read before the delete takes the rows with it: they say where the model's stored files are.
      const stored = await db.files.of(model.id);
      if (!(await db.deleteModel(model.id, user.id))) throw new Refusal(404, NOT_YOURS);
      disconnect(model.id, null);
      // Before the model's own file is set aside: this never throws, so the files go even if that fails.
      await fileStore.removeStored(model.id, stored);
      await models.remove(model.id);
      console.log("[mutinybim-web] model deleted", { modelId: model.id, userId: user.id, files: stored.length });
      return redirect(res, `/models?deleted=${encodeURIComponent(model.name)}`);
    }

    const offerRoute = pathname.match(/^\/models\/([a-z0-9-]+)\/transfer$/);
    if (user && method === "POST" && offerRoute?.[1]) {
      const model = await ownModel(user, offerRoute[1]);
      const form = await readForm(req);
      const retained = form.get("retained") ?? "edit";
      if (retained !== "edit" && retained !== "view" && retained !== "none") throw new Refusal(400, "Choose your access after the transfer.");
      const result = await db.transfers.offer(randomUUID(), model.id, user.id, form.get("recipient") ?? "", retained);
      if (result === "unavailable") throw new Refusal(404, NOT_YOURS);
      if (result === "exists") throw new Refusal(409, "An offer is already open. Cancel it before sending another.");
      if (typeof result === "string") throw new Refusal(409, "Choose someone who has a direct share on this model.");
      return redirect(res, `/models/${model.id}/share`);
    }
    const receiptRoute = pathname.match(/^\/transfers\/([a-f0-9-]{36})\/receipt$/);
    if (user && method === "GET" && receiptRoute?.[1]) {
      const receipt = await db.transfers.forRecipient(receiptRoute[1], user.id);
      if (receipt?.state !== "accepted" || !receipt.accepted_at) throw new Refusal(404, "This transfer receipt is unavailable.");
      return html(res, 200, messagePage(config, user, "Ownership transfer accepted",
        `You accepted “${receipt.model_name}” from ${receipt.sender_name} on ${formatWhen(receipt.accepted_at)}.`,
        { href: "/models", label: "My models" }));
    }
    const answerRoute = pathname.match(/^\/transfers\/([a-f0-9-]{36})\/(accept|decline|cancel)$/);
    if (user && method === "POST" && answerRoute?.[1]) {
      const action = answerRoute[2];
      if (action !== "accept" && action !== "decline" && action !== "cancel") throw new Refusal(404, NOT_YOURS);
      // The database can commit even if its reply is lost. Identify the affected live sessions first.
      const candidate = action === "accept" ? await db.transfers.forRecipient(answerRoute[1], user.id) : null;
      let result;
      try {
        result = await db.transfers.respond(answerRoute[1], user.id, action, config.modelLimit);
      } catch (err) {
        if (candidate?.state === "open") {
          disconnect(candidate.model_id, candidate.sender_id);
          disconnect(candidate.model_id, candidate.recipient_id);
        }
        throw err;
      }
      if (result === "quota") {
        const view = await modelsView(user, { kind: "error", text: "Your account has no free model slot. Free a slot and accept this offer again before it expires." }, 409);
        return html(res, view.status, view.body);
      }
      if (typeof result === "string") throw new Refusal(404, "This transfer offer is unavailable.");
      const expected = action === "accept" ? "accepted" : action === "decline" ? "declined" : "cancelled";
      if (result.state !== expected) {
        const message = action === "accept"
          ? "Check My models for a newer offer. If you still need one, ask the model owner to send a new offer."
          : "Check My models for current offers.";
        return html(res, 409, messagePage(config, user, "Ownership offer ended", message, { href: "/models", label: "My models" }));
      }
      if (action === "accept") {
        if (candidate?.state === "open") {
          disconnect(result.model_id, result.sender_id);
          disconnect(result.model_id, result.recipient_id);
        }
        return redirect(res, `/transfers/${result.id}/receipt`);
      }
      return redirect(res, action === "cancel" ? `/models/${result.model_id}/share` : "/models");
    }
    const shareRoute = pathname.match(/^\/models\/([a-z0-9-]+)\/share$/);
    if (user && shareRoute?.[1]) {
      const model = await ownModel(user, shareRoute[1]);
      if (method === "GET") return html(res, 200, await shareView(user, model));
      if (method === "POST") {
        if (!user.email_confirmed_at) {
          return html(res, 403, await shareView(user, model, { flash: { kind: "error", text: "Confirm your email before sending invitations." } }));
        }
        const form = await readForm(req);
        const email = normalizeInviteEmail(form.get("email") ?? "");
        const role: ShareRole = form.get("role") === "view" ? "view" : "edit";
        const fail = async (status: number, text: string) => html(res, status, await shareView(user, model, { email, flash: { kind: "error", text } }));
        if (email.length > 254 || !EMAIL_SHAPE.test(email)) return fail(400, "Enter one email address, like colleague@example.com.");
        if (email === normalizeInviteEmail(user.email)) return fail(400, "That's your own address; you already own this model.");
        if (!inviteLimit.allow(user.id)) return fail(429, "You've sent a lot of invitations this hour. Wait a while, then try again.");
        // Nothing here asks whether an account uses this address, so the reply is the same either way (#27).
        const id = randomUUID();
        const token = randomToken();
        const saved = await db.invitations.create({ id, modelId: model.id, ownerId: user.id, email, role, tokenHash: digest(token),
          expiresAt: new Date(Date.now() + INVITATION_DAYS * 86_400_000) });
        if (!saved) throw new Refusal(404, NOT_YOURS);
        console.log("[mutinybim-web] model invitation saved", { modelId: model.id, ownerId: user.id, invitationId: id, role });
        if (mailer) {
          html(res, 200, await shareView(user, model, { flash: { kind: "ok", text: `Invitation saved. We're emailing a link to ${email}. Nothing is shared until they accept.` } }));
          return afterReplying(() => mailInvitation(id, email, token, { inviter: user.display_name, model: model.name, role }));
        }
        // With mail off the owner sends the link. It's shown this once; only its digest is kept.
        return html(res, 200, await shareView(user, model, { flash: { kind: "ok", text: `Invitation saved for ${email}. Nothing is shared until they accept.` },
          link: { email, url: `${config.origin}/invitations/${token}` } }));
      }
    }
    const roleRoute = pathname.match(/^\/models\/([a-z0-9-]+)\/share\/([0-9a-f-]{36})\/role$/);
    if (user && method === "POST" && roleRoute?.[1] && roleRoute[2]) {
      const model = await ownModel(user, roleRoute[1]);
      const person = (await db.sharesOf(model.id)).find((s) => s.user_id === roleRoute[2]);
      if (!person) return html(res, 404, await shareView(user, model, { flash: { kind: "error", text: "That personal share was removed. Invite them again to give them access." } }));
      const form = await readForm(req);
      const role = form.get("role");
      if (role !== "view" && role !== "edit") throw new Refusal(400, "Choose View only or Can edit.");
      if (!(await db.changeShareRole(model.id, person.user_id, user.id, form.get("grant_id") ?? "", role))) {
        return html(res, 409, await shareView(user, model, { flash: { kind: "error", text: "That share changed. Check the current access before editing it again." } }));
      }
      await refreshMemberAccess(model.id, person.user_id);
      console.log("[mutinybim-web] model share changed", { modelId: model.id, ownerId: user.id, userId: person.user_id, role });
      return html(res, 200, await shareView(user, model, { flash: { kind: "ok", text: `Saved ${person.display_name}’s personal share as ${role === "edit" ? "Can edit" : "View only"}.` } }));
    }
    const cancelInvite = pathname.match(/^\/models\/([a-z0-9-]+)\/invitations\/([0-9a-f-]{36})\/cancel$/);
    if (user && method === "POST" && cancelInvite?.[1] && cancelInvite[2]) {
      const model = await ownModel(user, cancelInvite[1]);
      const cancelled = await db.invitations.cancel(cancelInvite[2], model.id, user.id);
      if (cancelled) console.log("[mutinybim-web] model invitation cancelled", { modelId: model.id, ownerId: user.id, invitationId: cancelInvite[2] });
      return html(res, 200, await shareView(user, model, { flash: { kind: "ok",
        text: cancelled ? "Invitation cancelled. Its link no longer works." : "That invitation was already answered, replaced or cancelled." } }));
    }
    const unshareRoute = pathname.match(/^\/models\/([a-z0-9-]+)\/share\/([0-9a-f-]{36})\/delete$/);
    if (user && method === "POST" && unshareRoute?.[1] && unshareRoute[2]) {
      const model = await ownModel(user, unshareRoute[1]);
      const removed = (await db.sharesOf(model.id)).find((s) => s.user_id === unshareRoute[2]);
      if (!(await db.unshare(model.id, unshareRoute[2], user.id))) throw new Refusal(404, NOT_YOURS);
      const access = await refreshMemberAccess(model.id, unshareRoute[2]);
      console.log("[mutinybim-web] model unshared", { modelId: model.id, ownerId: user.id, userId: unshareRoute[2] });
      const remaining = access === "edit" ? "They can still edit it." : access === "view" ? "They can still view it."
        : access === "owner" ? "They now own it." : "They no longer have access.";
      return html(res, 200, await shareView(user, model, {
        flash: { kind: "ok", text: removed ? `Removed ${removed.display_name}’s personal share. ${remaining}` : "There was no personal share to remove." } }));
    }

    // A model's stored files (#30): anyone who can open the model can list and download them, view-only included.
    const copyAccessRoute = pathname.match(/^\/models\/([a-z0-9-]+)\/copy-access(?:\/([A-Za-z0-9_-]{1,64}))?$/);
    if (user && copyAccessRoute?.[1]) {
      const { model } = await reachableModel(user, copyAccessRoute[1]);
      const copies = await models.copySharing(model.id, user.id);
      if (method === "GET" && !copyAccessRoute[2]) {
        const usedIds = [...new Set(copies.flatMap((copy) => copy.shares.map((share) => share.userId)))];
        const people = new Map((await Promise.all(usedIds.map((id) => db.userById(id)))).flatMap((p) => p ? [[p.id, p] as const] : []));
        return html(res, 200, copyAccessPage(config, user, model, copies, people, url.searchParams.get("saved") === "1"), { "cache-control": "no-store" });
      }
      if (method === "POST" && copyAccessRoute[2]) {
        const copyId = copyAccessRoute[2];
        const copy = copies.find((item) => item.id === copyId);
        if (!copy) throw new Refusal(404, "There is no private working copy you created at that address.");
        const form = await readForm(req);
        const decision = form.get("copy_access");
        let target: string;
        if (decision === "remove") {
          target = form.get("recipient") ?? "";
          if (!copy.shares.some((share) => share.userId === target)) throw new Refusal(404, "There is no such copy share.");
        } else {
          if (decision !== "read" && decision !== "edit") throw new Refusal(400, "Choose whether this person can view or edit the copy.");
          const email = normalizeInviteEmail(form.get("email") ?? "");
          const recipient = EMAIL_SHAPE.test(email) ? await db.userByEmail(email) : null;
          if (!recipient || recipient.id === user.id || !recipient.email_confirmed_at || !await db.accessTo(recipient.id, model.id)) {
            throw new Refusal(400, "Choose another person with a confirmed email address and existing model access.");
          }
          target = recipient.id;
        }
        if (!await models.changeCopyShare(model.id, { copyId, creatorId: user.id, userId: target, capability: decision === "remove" ? null : decision })) {
          throw new Refusal(409, "That copy is no longer available for this sharing change.");
        }
        await refreshCopyAccess(model.id, target);
        return redirect(res, `/models/${model.id}/copy-access?saved=1`);
      }
    }

    const noteRoute = pathname.match(/^\/models\/([a-z0-9-]+)\/publish-notes$/);
    if (user && noteRoute?.[1] && (method === "GET" || method === "POST")) {
      const owned = await db.accessTo(user.id, noteRoute[1]);
      if (owned?.access !== "owner") throw new Refusal(404, "You cannot publish notes on this model.");
      const notes = await notePublication.notes(owned.model.id, user.id);
      if (method === "GET") return html(res, 200, notePublicationPage(config, user, owned.model, notes), { "cache-control": "private, no-store" });
      const form = await readForm(req);
      const note = notes.find((row) => row.id === form.get("note_id") && row.digest === form.get("note_digest"));
      if (!note) throw new Refusal(409, "That note is not yours to publish at this revision. Review the current notes and try again.");
      const publicNote = form.get("public_note")?.trim() ?? "";
      if (!publicNote || publicNote.length > 1000) throw new Refusal(400, "Write the exact public wording, from 1 to 1000 characters.");
      const approval = await approvals.create({
        userId: user.id, clientName: "Your note review", modelId: owned.model.id, modelName: owned.model.name,
        summary: `Publish the reviewed wording for “${note.title}” on Main at Rev ${note.revision}`,
        details: [`Public wording (visible to everyone who can read the model): ${publicNote}`],
        kind: "edit", key: null, landing: { format: "mutiny-note-publication/v1", noteId: note.id, revision: note.revision, digest: note.digest, publicNote },
      });
      return redirect(res, `/approvals/${approval.id}`);
    }

    const filesRoute = pathname.match(/^\/models\/([a-z0-9-]+)\/files$/);
    if (user && method === "GET" && filesRoute?.[1]) {
      const { model } = await reachableModel(user, filesRoute[1]);
      const branchId = url.searchParams.get("branch");
      if (branchId !== null) {
        const scope = `${model.id}~${branchId}`;
        if (!await copyExportAccess(user.id, scope)) throw new Refusal(404, NO_FILE);
        const files = await fileStore.copyExports(scope);
        const copy = await liveFileGrant(req, user, copyExportAccess(user.id, scope));
        if (!copy) throw new Refusal(404, NO_FILE);
        return html(res, 200, filesPage(config, user, model, copy.canWrite ? "edit" : "view", files, new Map(), { id: branchId, name: copy.name }), { "cache-control": "private, no-store" });
      }
      const files = await db.files.of(model.id);
      const page = uploadPage(url);
      const [details, items, usage] = await Promise.all([
        fileStore.describe(files), uploads?.list(model.id, page), uploads?.usage(user.id),
      ]);
      const current = await liveFileGrant(req, user, db.accessTo(user.id, model.id));
      if (!current) throw new Refusal(404, NO_FILE);
      return html(res, 200, filesPage(config, user, current.model, current.access, files, details, undefined, items && usage ? { items, usage, page } : undefined), {}, uploads?.origin);
    }

    const inviteLink = pathname.match(/^\/invitations\/([A-Za-z0-9_-]{20,80})$/);
    if (inviteLink?.[1] && method === "GET") {
      if (!user) return redirect(res, `/login?return_to=${encodeURIComponent(pathname)}`, TOKEN_PAGE);
      const card = await db.invitations.byToken(digest(inviteLink[1]));
      // The link points at an invitation; it isn't the proof. Only the invited address, confirmed, can answer.
      if (!card || card.email !== normalizeInviteEmail(user.email) || card.invited_by === user.id) {
        return html(res, 404, invitationPage(user, { state: "unavailable" }), TOKEN_PAGE);
      }
      if (!user.email_confirmed_at) return html(res, 200, invitationPage(user, { state: "unconfirmed", mail: mailer !== null }), TOKEN_PAGE);
      return html(res, 200, invitationPage(user, { state: "open", card }), TOKEN_PAGE);
    }
    const inviteAnswer = pathname.match(/^\/invitations\/([0-9a-f-]{36})\/(accept|decline)$/);
    if (user && method === "POST" && inviteAnswer?.[1]) {
      const action = inviteAnswer[2] === "accept" ? "accept" : "decline";
      const card = user.email_confirmed_at ? (await db.invitations.inbox(user.email)).find((c) => c.id === inviteAnswer[1]) : undefined;
      const answer = card ? await db.invitations.respond(card.id, user.id, action) : "unavailable";
      if (!card || answer === "unavailable") {
        return html(res, 410, messagePage(config, user, "Invitation unavailable",
          "It may have been cancelled, replaced by a newer invitation, already answered or expired, or it's for a different address. Ask the model's owner to invite you again.",
          { href: "/models", label: "My models" }));
      }
      console.log("[mutinybim-web] model invitation answered", { modelId: card.model_id, userId: user.id, invitationId: card.id, answer });
      if (answer === "declined") return redirect(res, "/models?invitation=declined");
      const access = await refreshMemberAccess(card.model_id, user.id);
      return redirect(res, access ? `/m/${encodeURIComponent(card.model_id)}?view=plan` : "/models");
    }

    const confirmLink = pathname.match(/^\/confirm\/([A-Za-z0-9_-]{20,80})$/);
    const requestConfirmation = pathname === "/settings/confirm-email" && method === "POST";
    if (user && !user.email_confirmed_at && config.supabase && (confirmLink || requestConfirmation) && await db.identitySubject(user.id, "supabase")) {
      // An inbox-only session doesn't establish who chose the account password.
      const token = sessionToken(req);
      const session = token && await db.session(digest(token));
      if (!session || session.via !== "password") {
        return html(res, 403, loginPage(config, { email: user.email, returnTo: confirmLink ? pathname : "/settings",
          flash: { kind: "error", text: "Log in with your account password to confirm your email address. If you need a new password, log out and use Forgot your password." } }), TOKEN_PAGE);
      }
    }
    if (confirmLink?.[1]) {
      // The link confirms an address only for the account it was made for, opened while logged in to it.
      // Otherwise whoever reads the inbox could confirm an account someone else made with that address.
      if (!user) return redirect(res, `/login?return_to=${encodeURIComponent(pathname)}`, TOKEN_PAGE);
      if (method === "GET") return html(res, 200, confirmEmailPage(user, { token: confirmLink[1] }), TOKEN_PAGE);
      if (method === "POST") {
        if (await db.redeemEmailConfirmation(digest(confirmLink[1]), user.id)) {
          console.log("[mutinybim-web] email confirmed with a mailed link", { userId: user.id });
          return redirect(res, "/settings?confirmed=1");
        }
        return html(res, 410, confirmEmailPage(user, { token: confirmLink[1], refused: true }), TOKEN_PAGE);
      }
    }
    if (user && requestConfirmation) {
      const options = { passwordFree: await recentProviderSignIn(req) };
      if (!mailer) return html(res, 404, await renderSettings(user, req, { ...options, flash: { kind: "error", text: "This server sends no email." } }));
      if (user.email_confirmed_at) return html(res, 200, await renderSettings(user, req, { ...options, flash: { kind: "ok", text: "Your email is already confirmed." } }));
      html(res, 200, await renderSettings(user, req, { ...options, flash: { kind: "ok", text: `Check ${user.email} for your confirmation link. Open the latest link within ${CONFIRM_LINK_HOURS} hours while logged in to this account.` } }));
      return afterReplying(() => mailConfirmation(user));
    }

    if (user && pathname === "/settings" && method === "GET") {
      const linked = url.searchParams.get("linked");
      const provider = linked ? config.providers.find((p) => p.id === linked) : undefined;
      const linkedProvider = url.searchParams.get("linked_models") ? linkedHosts.provider(url.searchParams.get("linked_models") ?? "") : null;
      const flash: Flash | null = provider ? { kind: "ok", text: `Linked. You can now log in with ${provider.label.replace(/^Log in with /i, "")}.` } : linkedProvider ? { kind: "ok", text: `On. Your ${linkedProvider.models.label} show on My models.` } : url.searchParams.get("confirmed") === "1" && user.email_confirmed_at ? { kind: "ok", text: "Your email is confirmed." } : null;
      return html(res, 200, await renderSettings(user, req, { passwordFree: await recentProviderSignIn(req), flash }));
    }
    const unlinkIdentityRoute = pathname.match(/^\/settings\/identities\/([a-z0-9-]+)\/unlink$/);
    if (user && method === "POST" && unlinkIdentityRoute?.[1]) {
      const provider = providerOf(unlinkIdentityRoute[1]);
      const name = provider.label.replace(/^Log in with /i, "");
      const outcome = await db.unlinkIdentity(user.id, provider.id);
      if (outcome === "last_auth_method") {
        return html(res, 409, await renderSettings(user, req, { passwordFree: await recentProviderSignIn(req), flash: { kind: "error", text: `Can't unlink ${name}: it is your only way to log in. Set a password or link another account first.` } }));
      }
      if (outcome === "not_found") {
        return html(res, 404, await renderSettings(user, req, { passwordFree: await recentProviderSignIn(req), flash: { kind: "error", text: `${name} isn't linked to your account.` } }));
      }
      const host = linkedHosts.provider(provider.id);
      if (host) await linkedHosts.unlink(user, host);
      console.log("[mutinybim-web] unlinked a sign-in", { provider: provider.id, userId: user.id });
      return html(res, 200, await renderSettings(user, req, { passwordFree: await recentProviderSignIn(req), flash: { kind: "ok", text: `Unlinked ${name}. It can no longer sign in to this account.` } }));
    }
    if (user && pathname === "/settings/sessions/revoke-others" && method === "POST") {
      const token = sessionToken(req);
      const currentHash = token ? digest(token) : null;
      await db.deleteSessionsOf(user.id, currentHash);
      disconnectOtherSessions(user.id, currentHash);
      console.log("[mutinybim-web] signed out all other sessions", { userId: user.id });
      return html(res, 200, await renderSettings(user, req, { passwordFree: await recentProviderSignIn(req), flash: { kind: "ok", text: "Signed out all other browsers and closed their open model tabs." } }));
    }
    const revokeSessionRoute = pathname.match(/^\/settings\/sessions\/([0-9a-f-]{36})\/revoke$/);
    if (user && method === "POST" && revokeSessionRoute?.[1]) {
      const targetId = revokeSessionRoute[1];
      const token = sessionToken(req);
      const currentInfo = token ? await db.session(digest(token)) : null;
      const revoked = await db.deleteSessionById(targetId, user.id);
      if (!revoked) {
        return html(res, 404, await renderSettings(user, req, { passwordFree: await recentProviderSignIn(req), flash: { kind: "error", text: "That session is already signed out." } }));
      }
      disconnectSessionById(targetId);
      console.log("[mutinybim-web] revoked a browser session", { userId: user.id, sessionId: targetId });
      if (currentInfo?.id === targetId) {
        return redirect(res, "/login", { "set-cookie": sessionCookie("", 0) });
      }
      return html(res, 200, await renderSettings(user, req, { passwordFree: await recentProviderSignIn(req), flash: { kind: "ok", text: "Session revoked. That browser was signed out and its open model tabs were closed." } }));
    }
    const linkedOff = pathname.match(/^\/settings\/linked\/([a-z0-9-]+)\/off$/);
    if (user && method === "POST" && linkedOff?.[1]) {
      const provider = linkedProviderOf(linkedOff[1]);
      await linkedHosts.unlink(user, provider);
      return html(res, 200, await renderSettings(user, req, { flash: { kind: "ok", text: `Off. ${provider.models.label} no longer show here, and your assistants can't reach them through this app.` } }));
    }
    if (user && pathname === "/settings/profile" && method === "POST") {
      const name = ((await readForm(req)).get("name") ?? "").trim().slice(0, 80);
      if (!name) return html(res, 400, await renderSettings(user, req, { flash: { kind: "error", text: "Your name can't be empty." } }));
      await db.renameUser(user.id, name);
      const fresh = (await db.userById(user.id)) ?? user;
      return html(res, 200, await renderSettings(fresh, req, { flash: { kind: "ok", text: "Saved." } }));
    }
    if (user && pathname === "/settings/password" && method === "POST") {
      const form = await readForm(req);
      const password = form.get("password") ?? "";
      const passwordFree = await recentProviderSignIn(req);
      const fail = async (status: number, text: string) => html(res, status, await renderSettings(user, req, { passwordFree, flash: { kind: "error", text } }));
      if (!throttle.allow(`password:${user.id}`)) return fail(429, "Too many tries. Wait ten minutes, then try again.");
      if (password.length < 8) return fail(400, "Use a new password of at least 8 characters.");
      if (config.supabase) {
        const current = form.get("current") ?? "";
        if (!current) return fail(400, "Enter your current password. Signed up with Google? Log out and use Forgot your password to set an email password.");
        try {
          const verified = await signInWithPassword(config.supabase, { email: user.email, password: current }, options.fetchImpl);
          await updatePassword(config.supabase, { accessToken: verified.accessToken, password }, options.fetchImpl);
        } catch (err) {
          if (!(err instanceof SupabaseAuthError)) throw err;
          const words = err.code === "invalid_credentials" ? "Your current password isn't right. Forgot it? Log out, then use “Forgot your password?” on the log-in page." : err.words;
          return fail(err.status, words);
        }
        const token = sessionToken(req);
        await revokeUserCredentials(user.id, token ? digest(token) : null);
        console.log("[mutinybim-web] password updated in supabase", { userId: user.id });
        const fresh = (await db.userById(user.id)) ?? user;
        return html(res, 200, await renderSettings(fresh, req, { flash: { kind: "ok", text: "Password saved. All other browsers, agent keys, and AI assistant connections were signed out." } }));
      }
      if (user.password_hash && !passwordFree && !(await verifyPassword(form.get("current") ?? "", user.password_hash))) return fail(401, "Your current password isn't right. Forgot it? Log out, then use “Forgot your password?” on the log-in page.");
      await db.setPassword(user.id, await hashPassword(password));
      const token = sessionToken(req);
      await revokeUserCredentials(user.id, token ? digest(token) : null);
      console.log("[mutinybim-web] password set", { userId: user.id, recovery: passwordFree });
      const fresh = (await db.userById(user.id)) ?? user;
      return html(res, 200, await renderSettings(fresh, req, { flash: { kind: "ok", text: "Password saved. All other browsers, agent keys, and AI assistant connections were signed out." } }));
    }
    if (user && uploads?.personal && pathname === "/settings/storage" && method === "POST") {
      if (req.headers.origin !== config.origin || req.headers.authorization) throw new Refusal(403, "Open Settings to connect storage.");
      if (!bucketTests.allow(user.id)) throw new Refusal(429, "Wait a minute before testing another connection.");
      const action = await uploads.personal.configure(user.id, await readForm(req)).catch(() => null);
      if (action === "save" || action === "disconnect") return redirect(res, "/settings#storage");
      return html(res, action ? 200 : 400, messagePage(config, user, action ? "Connection verified" : "Couldn’t connect",
        action ? "This bucket supports create-only uploads. Save the connection to use it." :
          "Check your provider, region and keys. The bucket must support create-only writes and allow reads and deletes.",
        { href: "/settings#storage", label: "Storage settings" }), { "cache-control": "no-store" });
    }
    if (user && pathname === "/settings/scheme" && method === "POST") {
      const json = (req.headers["content-type"] ?? "").startsWith("application/json");
      const raw = json ? await readJson(req) : (await readForm(req)).get("scheme");
      if (!isColorScheme(raw)) {
        if (json) return send(res, 400, "application/json", JSON.stringify({ error: "Pick light, dark or system." }));
        throw new Refusal(400, "Pick light, dark or auto.");
      }
      await db.setColorScheme(user.id, raw);
      if (json) return send(res, 204, "text/plain", "");
      return redirect(res, safeReturn(refererPath(req), "/models"));
    }

    if (user && pathname === "/connect" && method === "GET") return html(res, 200, await connectView(user, null));
    const assistantDelete = pathname.match(/^\/connect\/assistants\/([0-9a-f-]{36})\/delete$/);
    if (user && method === "POST" && assistantDelete?.[1]) {
      await db.deleteAssistantGrant(assistantDelete[1], user.id);
      assistantTools.endGrant(assistantDelete[1]);
      console.log("[mutinybim-web] an assistant was signed out", { userId: user.id });
      return html(res, 200, await connectView(user, null, { kind: "ok", text: "Signed out. That assistant can no longer reach your models; it asks you to sign in again next time." }));
    }

    if (pathname === "/oauth/authorize" && user && (method === "GET" || method === "POST")) {
      const form = method === "POST" ? await readForm(req) : null;
      const params = form ? new URLSearchParams(form.get("request") ?? "") : url.searchParams;
      const checked = await checkAuthorize(params, assistantAuth);
      if (!checked.ok && "show" in checked) return html(res, 400, messagePage(config, user, "This assistant can't connect", checked.show, { href: "/connect", label: "Connect an assistant" }));
      if (!checked.ok) return redirect(res, checked.redirect);
      const back = new URL(checked.request.redirectUri);
      const web = back.protocol === "https:" || back.protocol === "http:";
      if (!form) {
        // No form-action: the browser applies it to every redirect after the form posts, and an assistant's
        // callback can redirect on to its own app scheme (Cursor: www.cursor.com → cursor.com → cursor://),
        // which no source list can name in advance.
        const csp = `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'`;
        const [ownModels, sharedModels] = await Promise.all([db.modelsOf(user.id), db.sharedWith(user.id)]);
        return html(res, 200, assistantConsentPage(config, user, { scope: checked.request.scope, clientName: checked.request.client.client_name, backTo: web ? back.host : back.protocol.replace(/:$/, ""), request: params.toString(), models: ownModels.length, shared: sharedModels.length }), { "content-security-policy": csp });
      }
      if (form.get("decision") !== "allow") {
        console.log("[mutinybim-web] a person declined an assistant", { userId: user.id, clientId: checked.request.client.client_id });
        return redirect(res, errorRedirect(config.origin, checked.request.redirectUri, checked.request.state, "access_denied", "The person declined."));
      }
      return redirect(res, await approveAuthorize(checked.request, user, assistantAuth));
    }

    const checkpointSession = async () => {
      if (!user || req.headers.authorization) throw new Error("Native sign-in required");
      const token = sessionToken(req);
      const loginHash = token ? digest(token) : null;
      const login = loginHash ? await db.session(loginHash) : null;
      if (!login || login.user.id !== user.id || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(login.id)) throw new Error("Native sign-in required");
      return {
        target: { userId: user.id, sessionId: login.id },
        recheck: async () => {
          const current = loginHash ? await db.session(loginHash) : null;
          if (current?.user.id !== user.id || current.id !== login.id) throw new Error("Sign-in changed");
        },
      };
    };
    if (user && pathname === "/approvals" && method === "GET") {
      const pending = await approvals.of(user.id);
      if (!options.approvalProvider) return html(res, 200, approvalsPage(config, user, pending));
      try {
        const login = await checkpointSession();
        let hosted: ReturnType<typeof parseHostedApprovalList>;
        try {
          hosted = parseHostedApprovalList(await options.approvalProvider.list(login.target));
        } catch {
          await login.recheck();
          return html(res, 503, approvalsPage(config, user, pending, [], true), { "cache-control": "no-store" });
        }
        await login.recheck();
        return html(res, 200, approvalsPage(config, user, pending, hosted.filter(item => !pending.some(existing => existing.id === item.id))), { "cache-control": "no-store" });
      } catch {
        return html(res, 503, messagePage(config, user, "Approvals unavailable", "Your project checkpoints could not be read. Reload this page to try again.", { href: "/approvals", label: "Reload approvals" }), { "cache-control": "no-store" });
      }
    }
    const approvalRoute = pathname.match(/^\/approvals\/([0-9a-fA-F-]{36})$/);
    if (user && approvalRoute?.[1]) {
      const id = approvalRoute[1];
      const hidden = "That approval request isn't yours, or you no longer have access to review it. Nothing changed.";
      const headers = { "cache-control": "no-store" };
      const mode = approvalPlanMode(url.searchParams.get("view"));
      const wantsJson = method === "POST" && (req.headers.accept ?? "").includes("application/json");
      const notFound = () => wantsJson ? json(res, 404, { error: hidden }) : html(res, 404, messagePage(config, user, "Not found", hidden, { href: "/approvals", label: "Approvals" }), headers);
      if (method === "GET" || method === "POST") {
        const pending = await approvals.get(user.id, id);
        if (!pending) {
          if (!options.approvalProvider) return notFound();
          // The host receives only the persisted native identity. It must authorize the exact
          // action inside its transaction; neither this form nor a prior GET confers authority.
          let login: Awaited<ReturnType<typeof checkpointSession>> | undefined;
          let submission: HostedApprovalSubmission | undefined;
          try {
            login = await checkpointSession();
            if (method === "POST" && (req.headers.origin !== config.origin || !sameOrigin(req) || req.headers["content-type"]?.split(";")[0] !== "application/x-www-form-urlencoded")) {
              return html(res, 403, messagePage(config, user, "Request unavailable", "Open this request in the app before submitting it.", { href: "/approvals", label: "Approvals" }), headers);
            }
            if (method === "POST") {
              const parsed = parseHostedApprovalSubmission(await readForm(req));
              await login.recheck();
              submission = parsed;
            }
            const detail = submission
              ? await options.approvalProvider.act(login.target, id, submission)
              : await options.approvalProvider.read(login.target, id);
            if (!detail) return html(res, 404, messagePage(config, user, "Request unavailable", "This request is unavailable in your current sign-in.", { href: "/approvals", label: "Approvals" }), headers);
            const checked = parseHostedApprovalDetail(detail, id);
            await login.recheck();
            return html(res, 200, hostedApprovalPage(config, user, checked), headers);
          } catch {
            // A transport failure after a decision does not prove that decision rolled back.
            // Only the original live sign-in may receive the exact retry controls.
            if (login && submission) {
              try { await login.recheck(); } catch { submission = undefined; }
            }
            return html(res, 409, hostedApprovalUnavailablePage(config, user, id, submission), headers);
          }
        }
        const form = method === "POST" ? await readForm(req) : null;
        let standing: ApprovalStanding = { state: "current" };
        const review = pending.kind === "retry" ? approvalPlanEvidence(pending.landing) : undefined;
        const returned = pending.kind === "retry" ? returnedPlanReview(pending.landing) : undefined;
        if ((review || returned) && !await canReviewPlan(user.id, pending.modelId)) return notFound();
        if (review) {
          const baseModelId = baseModelOf(pending.modelId);
          const head = await models.headFor(baseModelId, pending.modelId);
          if (!head) return notFound();
          // #1401: compare with the exact model or branch the plan changes; later work that touches none of its ids leaves it approvable.
          const changesSinceOn = models.changesSinceOn?.bind(models);
          standing = await approvalStanding(review, pending.modelId, head,
            async (revision) => changesSinceOn ? changesSinceOn(baseModelId, pending.modelId, revision) : null);
        }
        const stale = !standingAllowsApproval(standing);
        if (!form) return html(res, 200, approvalPage(config, user, pending, mode, stale, standing), headers);
        // The editor's notice answers in the background and reads the result as JSON; a page form gets the page.
        const decision = form.get("decision");
        if (decision !== "approve" && decision !== "decline" && decision !== "return") throw new Refusal(400, "Choose Approve, Decline or Return for changes. Nothing changed.");
        if (decision !== "decline" && stale) {
          const words = standing.state === "conflict"
            ? `Changes since this proposal touched what it changes (${standing.ids.slice(0, 8).join(", ")}${standing.ids.length > 8 ? ", …" : ""}). Nothing changed from this request. Ask your assistant to preview it again.`
            : "The saved revision changed since this proposal. Nothing changed from this request. Ask your assistant to preview it again.";
          return wantsJson ? json(res, 409, { error: words }) : html(res, 409, approvalPage(config, user, pending, mode, true, standing), headers);
        }
        if (decision === "return") {
          const recipient = requestedPlanReview(pending.landing)?.recipientGrant;
          if (!recipient || !await db.assistantGrantExists(recipient)) throw new Refusal(409, "The requesting assistant cannot receive feedback for this request. Nothing changed.");
          const feedback = readReviewFeedback(pending, form);
          if (typeof feedback === "string") throw new Refusal(400, feedback);
          const item = await approvals.returnForChanges(user.id, id, feedback);
          if (!item) throw new Refusal(409, "This request is not waiting for feedback. Nothing changed.");
          return wantsJson ? json(res, 200, { id: item.id, state: "returned", outcome: item.outcome, title: approvalTitle(item) }) : html(res, 200, approvalPage(config, user, item), headers);
        }
        const item = await approvals.answer(user.id, id, decision === "approve");
        if (!item) return notFound();
        console.log("[mutinybim-web] a person answered an assistant's change", { userId: user.id, approved: decision === "approve", state: item.state });
        if (wantsJson) return json(res, 200, { id: item.id, state: item.state, outcome: item.outcome, title: approvalTitle(item) });
        return html(res, 200, approvalPage(config, user, item), headers);
      }
    }

    if (user && pathname === "/connect/keys" && method === "POST") {
      const label = ((await readForm(req)).get("label") ?? "").trim().slice(0, 60) || "Assistant";
      if ((await db.agentKeysOf(user.id)).length >= 10) return html(res, 409, await connectView(user, null, { kind: "error", text: "You have 10 agent keys, the most one account keeps. Turn one off first." }));
      const key = randomToken("mbk_");
      await db.createAgentKey({ id: randomUUID(), userId: user.id, keyHash: digest(key), label, last4: key.slice(-4) });
      console.log("[mutinybim-web] agent key made", { userId: user.id });
      return html(res, 200, await connectView(user, key, { kind: "ok", text: `Made “${label}”.` }));
    }
    const keyDelete = pathname.match(/^\/connect\/keys\/([0-9a-f-]{36})\/delete$/);
    if (user && method === "POST" && keyDelete?.[1]) {
      await db.deleteAgentKey(keyDelete[1], user.id);
      disconnectAgentKey(keyDelete[1]);
      return html(res, 200, await connectView(user, null, { kind: "ok", text: "Turned off. Assistants using that key can no longer reach your models." }));
    }

    if (user && pathname === "/quote" && method === "GET") {
      // Off unless the deployment sets MUTINYBIM_WEB_QUOTE: then this page is an ordinary "not here".
      if (!config.quote) return html(res, 404, messagePage(config, user, "Not here", "There's no page at this address.", { href: "/models", label: "Back to my models" }));
      const list = await db.modelsOf(user.id);
      const wanted = url.searchParams.get("model");
      const chosen = (wanted ? list.find((m) => m.id === wanted) : undefined) ?? list[0] ?? null;
      let summary = null;
      if (chosen) {
        try {
          summary = summarize(await models.head(chosen.id));
        } catch (err) {
          console.error("[mutinybim-web] the quote page couldn't read the model summary; showing the page without it", { modelId: chosen.id, err });
        }
      }
      return html(res, 200, quotePage(config, config.quote, user, list, chosen, summary));
    }

    if (pathname === "/api/part-preview") {
      res.setHeader("cache-control", "no-store");
      if (!user || req.headers.origin !== config.origin || req.headers["x-part-user"] !== user.id) {
        return json(res, 403, { error: "Sign in again to preview a part." });
      }
      if (!hostedScripts.sealed) return json(res, 503, { error: "This server has no sealed runner. Import a part definition or runner JSON." });
      const answer = await previewPart(req, user.id, hostedScripts);
      return json(res, answer.status, answer.body);
    }

    // What is waiting for this person's answer (the editor's notice and the header count read it every few seconds).
    if (user && method === "GET" && pathname === "/api/hosted/approvals/waiting") return json(res, 200, { waiting: await approvals.waiting(user.id) });

    const reviewRoute = pathname.match(/^\/api\/hosted\/models\/([a-z0-9-]+)\/reviews(\/detail|\/watch|\/list|\/alternative|\/publication)?$/);
    if (user && reviewRoute?.[1]) {
      if (!reviews) return json(res, 404, { error: "Reviews are not enabled." });
      if (reviews.listWatch && (!reviews.context || !reviews.detail || !reviews.watch ||
          !reviews.listWatch.read || !reviews.listWatch.watch)) {
        return json(res, 503, { error: "Live access checks are unavailable." });
      }
      const subroute = reviewRoute[2];
      const publishing = subroute === "/publication";
      if (publishing && (!reviews.publication || !reviews.context)) return json(res, 404, { error: "Publication is not enabled." });
      const responding = subroute === "/alternative";
      if (responding && (!reviews.alternative || !reviews.watch)) return json(res, 404, { error: "Responses are not enabled." });
      const listing = subroute === "/list";
      if (listing && !reviews.listWatch) return json(res, 404, { error: "Live access checks are not enabled." });
      const watching = reviewRoute[2] === "/watch";
      if (watching && !reviews.watch) return json(res, 404, { error: "Live access checks are not enabled." });
      if (subroute && !publishing && (!reviews.context || !reviews.detail)) return json(res, 404, { error: "Shared markups are not enabled." });
      if (subroute ? method !== "POST" : method !== "GET" && !(method === "POST" && reviews.context)) return json(res, 405, { error: "Method not allowed." });
      // The page ID only detects an account switch. The session owns the identity.
      if (!sameOrigin(req) || req.headers["x-review-user"] !== user.id) {
        return json(res, 403, { error: "Reload the editor before reading reviews." });
      }
      const modelId = reviewRoute[1];
      const branch = url.searchParams.get("branch");
      if (url.searchParams.size !== (branch === null ? 0 : 1)) return json(res, 400, { error: "Invalid review request." });
      // Two sign-ins for one account may have different review permissions.
      // Legacy sessions can have a shortened token hash in place of an ID.
      const token = sessionToken(req);
      const loginHash = token ? digest(token) : null;
      const login = loginHash ? await db.session(loginHash) : null;
      if (!login || login.user.id !== user.id || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(login.id)) {
        return json(res, 401, { error: "Sign in again to read reviews." });
      }
      let selection, requested, responseRequest, publicationRequest;
      if (method === "POST") {
        if (!req.headers.origin || req.headers["content-type"]?.split(";")[0] !== "application/json") {
          return json(res, 400, { error: "Use the review controls in this editor." });
        }
        const body = await readBody(req);
        try {
          const input: unknown = JSON.parse(body);
          if (listing || (watching && input && typeof input === "object" && "listKey" in input)) {
            if (!reviews.listWatch) return json(res, 404, { error: "Live access checks are not enabled." });
            requested = parseReviewListRequest(input);
          } else if (publishing) {
            publicationRequest = parseReviewPublicationRequest(input);
          } else if (responding) {
            responseRequest = parseReviewAlternativeRequest(input);
            requested = responseRequest;
          } else if (subroute) requested = parseReviewDetailRequest(input);
          else selection = parseReviewSelection(input);
        }
        catch { return json(res, 400, { error: "Refresh and try again." }); }
      }
      const revision = await reviewRevision(user, modelId, branch);
      const target = { userId: user.id, sessionId: login.id, modelId, branch, revision };
      let context, detail, listKey;
      let responseFirm: string | undefined;
      const selectedName = (value: ReviewContext) => value.choices.find(choice => choice.key === value.selected)?.name;
      let denied = false;
      let items: readonly ModelReview[] = [];
      // A provider call may outlast the sign-in, a share, or the revision it described.
      const recheck = async () => {
        const current = loginHash ? await db.session(loginHash) : null;
        if (current?.user.id !== user.id || current.id !== login.id) throw new Refusal(401, "You are signed out. Log in again.");
        if (await reviewRevision(current.user, modelId, branch) !== revision || items.some(item => item.revision !== revision)) {
          throw new Refusal(409, "The reviews do not match this revision.");
        }
      };
      // A deferred write can outlive a share. Let the provider check again
      // inside its transaction, while the write can still be rolled back.
      const current = async () => {
        try {
          await recheck();
          return true;
        } catch {
          return false;
        }
      };
      // The publishing firm may have no recipient access. Do not read its
      // incoming reviews or infer permission to publish from that list.
      if (publishing) {
        if (!publicationRequest || !reviews.publication || !reviews.context) return json(res, 404, { error: "Publication is not enabled." });
        try {
          const active = parseReviewContext(await reviews.context(target));
          // The displayed name may change without a selection change. It
          // can invalidate a stale screen, never authorize a different firm.
          const firm = selectedName(active);
          if (!firm || req.headers["x-review-firm"] !== encodeURIComponent(firm) || active.version !== publicationRequest.version ||
              (publicationRequest.method !== "list" && publicationRequest.revision !== revision)) throw new ReviewContextChanged();
          await recheck();
          const reply = await reviews.publication(target, publicationRequest, current);
          const result = parseReviewPublicationResponse(reply, publicationRequest);
          if ("choices" in result && result.choices.some(choice => choice.revision !== revision)) throw new ReviewContextChanged();
          if ("choice" in result && result.detail.comparison) {
            const shownId = branch ? `${modelId}~${branch}` : modelId;
            const shown = await models.headFor(modelId, shownId);
            if (!shown || shown.modelId !== shownId || shown.revision !== revision ||
                !comparisonContextAvailable(result.detail.comparison, shown)) throw new ReviewContextChanged();
          }
          const latest = parseReviewContext(await reviews.context(target));
          if (latest.version !== active.version || latest.selected !== active.selected ||
              selectedName(latest) !== firm) throw new ReviewContextChanged();
          await recheck();
          return json(res, 200, result);
        } catch (error) {
          if (error instanceof Refusal) throw error;
          if (error instanceof ReviewContextChanged) return json(res, 409, { error: "Refresh and check the recorded review." });
          if (error instanceof ReviewAccessDenied) return json(res, 403, { error: "Check your access and reopen the model." });
          return json(res, 503, { error: "Reopen the model to check the review." });
        }
      }
      try {
        if (reviews.context) {
          context = parseReviewContext(await reviews.context(target, selection));
          if (selection && context.selected !== selection.key) throw new ReviewContextChanged();
        }
        // Pin the read to the displayed choice even if another tab changes firms.
        if (requested && (!context?.selected || context.version !== requested.version || revision !== requested.revision)) {
          throw new ReviewContextChanged();
        }
        if (reviews.listWatch && context?.selected && (!requested || "listKey" in requested)) {
          const list = parseReviewList(await reviews.listWatch.read(target, context.version));
          listKey = list.listKey;
          items = list.reviews;
          if (requested && requested.listKey !== listKey) throw new ReviewContextChanged();
        } else if (!context || context.selected) {
          items = parseModelReviews(await reviews(target, context?.version), !!(context && reviews.detail));
        }
        const detailKey = requested && "detailKey" in requested ? requested.detailKey : undefined;
        const card = detailKey && items.find(item => item.detailKey === detailKey && item.revision === revision);
        if (detailKey && !card) throw new ReviewContextChanged();
        if (requested && watching && reviews.watch) {
          const key = "listKey" in requested ? requested.listKey : requested.detailKey;
          const watch = "listKey" in requested ? reviews.listWatch?.watch.bind(reviews.listWatch) : reviews.watch.bind(reviews);
          if (!watch) throw new ReviewContextChanged();
          const version = requested.version;
          const controller = new AbortController();
          if (res.destroyed) return;
          res.once("close", () => controller.abort());
          return watchReview(controller, signal => watch(target, version, key, signal), async () => {
            const current = loginHash ? await db.session(loginHash) : null;
            if (current?.user.id !== user.id || current.id !== login.id ||
                await reviewRevision(current.user, modelId, branch) !== revision) throw new ReviewContextChanged();
            if (controller.signal.aborted) return;
            if (!res.headersSent) res.writeHead(200, {
              "content-type": "application/octet-stream", "cache-control": "private, no-store, no-transform",
              "x-content-type-options": "nosniff", "x-accel-buffering": "no",
            });
            if (!res.write(Uint8Array.of(1))) throw new Error("Review connection stalled");
          }, () => {
            if (res.headersSent) res.end();
            else json(res, 403, { error: "Check your access and reopen the model." });
          });
        }
        if (requested && "detailKey" in requested) {
          if (!card || !reviews.detail || !reviews.context) throw new ReviewContextChanged();
          detail = parseReviewDetail(await reviews.detail(target, requested.version, requested.detailKey), requested);
          if (detail.comparison) {
            // Read only this already-authorized copy. Never hydrate a private
            // catalog merely to render a provider's selected after geometry.
            const shownId = branch ? `${modelId}~${branch}` : modelId;
            const shown = await models.headFor(modelId, shownId);
            if (!shown || shown.modelId !== shownId || shown.revision !== revision || !comparisonContextAvailable(detail.comparison, shown)) {
              throw new ReviewContextChanged();
            }
          }
          items = [card];
          // A label can disqualify a stale choice, never authorize one.
          if (reviews.alternative && reviews.watch && context && selectedName(context) === card.firm) responseFirm = card.firm;
        }
        if (requested && reviews.context) {
          const latest = parseReviewContext(await reviews.context(target));
          if (latest.version !== requested.version || latest.selected !== context?.selected) throw new ReviewContextChanged();
          if (responseFirm !== selectedName(latest)) responseFirm = undefined;
        }
      } catch (error) {
        if (error instanceof ReviewContextChanged) return json(res, 409, { error: "Refresh and check the current firm." });
        if (!(error instanceof ReviewAccessDenied)) return json(res, 503, { error: "Reviews are unavailable right now." });
        denied = true;
      }
      await recheck();
      const publication = reviews.publication && context?.selected && (!subroute || listing) ? { publication: true } : {};
      if (denied) return json(res, 403, { context, ...publication, error: "Check your access and reopen the model." });
      if (responding) {
        if (!responseFirm || !responseRequest || !detail || !reviews.alternative || !reviews.context || !reviews.watch) {
          return json(res, 409, { error: "Reopen the sheet before responding." });
        }
        if (responseRequest.method !== "read") {
          try { parseReviewProposal(responseRequest.proposal, detail.sheet); }
          catch { return json(res, 400, { error: "Check the marks against this sheet." }); }
        }
        try {
          const result = parseReviewAlternativeResponse(await reviews.alternative(target, responseRequest, current), responseRequest, detail.sheet);
          const latest = parseReviewContext(await reviews.context(target));
          if (latest.version !== responseRequest.version || latest.selected !== context?.selected ||
              selectedName(latest) !== responseFirm) throw new ReviewContextChanged();
          await recheck();
          return json(res, 200, result);
        } catch (error) {
          if (error instanceof Refusal) throw error;
          if (error instanceof ReviewContextChanged) return json(res, 409, { error: "Refresh and check the current response." });
          if (error instanceof ReviewAccessDenied) return json(res, 403, { error: "Check your access and reopen the model." });
          return json(res, 503, { error: "Reopen the sheet to check the current response." });
        }
      }
      // Start a list subscription with the opaque snapshot only. The browser
      // reopens that exact list after the provider's first positive pulse.
      if (listKey) return json(res, 200, { context, ...publication, watch: true, listKey, revision, reviews: listing ? items : [] });
      return json(res, 200, { context, ...publication, reviews: items, detail,
        ...(responseFirm && { alternatives: true }),
        ...(reviews.watch && reviews.detail && reviews.context && { watch: true }) });
    }
    const summaryRoute = pathname.match(/^\/api\/hosted\/models\/([a-z0-9-]+)\/summary$/);
    if (user && method === "GET" && summaryRoute?.[1]) {
      const { model } = await reachableModel(user, summaryRoute[1]);
      return json(res, 200, summarize(await models.head(model.id)));
    }
    const buildingModel = pathname.match(/^\/api\/projects\/([^/]+)\/building-model$/);
    if (user && method === "GET" && buildingModel?.[1]) {
      const decodedModelId = safeDecodeUriComponent(buildingModel[1]);
      if (!decodedModelId) return json(res, 400, { error: "Invalid model id." });
      const { model, access } = await reachableModel(user, decodedModelId);
      const branch = url.searchParams.get("branch");
      if (branch && !await models.copyAdmission(model.id, `${model.id}~${branch}`, user.id, access !== "view")) {
        return json(res, 404, { error: "No such branch on this model." });
      }
      return json(res, 200, { projectNumber: "", references: [], authority: branch ? { url: syncUrl, modelId: `${model.id}~${branch}`, mainModelId: model.id, branchId: branch } : { url: syncUrl, modelId: model.id } });
    }

    // Authenticated thermal simulation, ASHRAE 90.1/183 envelope summary, and EnergyPlus 26.1 epJSON export.
    if (pathname === "/api/thermal/run" || pathname === "/api/thermal/envelope" || pathname === "/api/thermal/epjson") {
      if (!user) return json(res, 401, { error: "You are signed out. Log in again." });
      const rawModelId = (url.searchParams.get("model") ?? "").trim();
      if (!rawModelId) return json(res, 400, { error: "Pass ?model=<model id>." });
      const baseModelId = parseBranchModelId(rawModelId)?.baseModelId ?? rawModelId;
      const { model, access } = await reachableModel(user, baseModelId);
      if (!await models.copyAdmission(model.id, rawModelId, user.id, access !== "view")) return json(res, 404, { error: "No such branch on this model." });
      const head = await models.headFor(model.id, rawModelId);
      if (!head) return json(res, 404, { error: "No such branch on this model." });

      if (method === "POST" && pathname === "/api/thermal/run") {
        const compiled = compileModelToEpJson(head);
        const validation = validateEpJsonDocument(compiled.epJson);
        if (!validation.ok) {
          return json(res, 422, { ok: false, engine: "epjson_compiler", errors: validation.errors, warnings: compiled.warnings });
        }
        const remoteUrl = (process.env.MUTINYBIM_THERMAL_WORKER_URL ?? process.env.THERMAL_WORKER_URL ?? "").trim();
        if (remoteUrl) {
          const apiKey = (process.env.MUTINYBIM_THERMAL_WORKER_API_KEY ?? process.env.THERMAL_WORKER_API_KEY ?? "").trim();
          const httpSolver = new HttpThermalSolver({
            endpoint: remoteUrl,
            ...(apiKey ? { apiKey } : {}),
            fetchFn: createThermalWorkerFetch(),
          });
          const solved = await httpSolver.solve({ model: head });
          return json(res, solved.status === "succeeded" ? 200 : 502, {
            ok: solved.status === "succeeded",
            mode: "http_worker",
            engineVersion: solved.engineVersion,
            result: solved,
            counts: compiled.counts,
          });
        }
        const refSolver = new AnalyticalDesignDaySolver();
        const solved = await refSolver.solve({ model: head });
        return json(res, 200, {
          ok: solved.status === "succeeded",
          mode: "ashrae_design_day_reference",
          result: solved,
          counts: compiled.counts,
        });
      }

      if (method === "GET" && pathname === "/api/thermal/epjson") {
        const compiled = compileModelToEpJson(head);
        const safeName = (head.modelId || "mutinybim").replace(/[^A-Za-z0-9._-]+/g, "_");
        return send(res, 200, "application/json; charset=utf-8", compiled.jsonText, {
          "x-energyplus-digest": compiled.digest,
          "content-disposition": `attachment; filename="${safeName}-energyplus-26.1.epJSON"`,
        });
      }

      if (method === "GET" && pathname === "/api/thermal/envelope") {
        const report = extractThermalEnvelopeAndAssumptions(head);
        return json(res, 200, {
          assemblies: report.assemblies,
          byOrientation: report.byOrientation,
          totals: report.totals,
          spaceAssumptions: report.spaceAssumptions,
          simulationBasis: report.simulationBasis,
          warnings: report.warnings,
        });
      }
      return json(res, 405, { error: "Method not allowed." });
    }

    const editorPage = pathname.match(/^\/m\/([a-z0-9-]+)\/?$/);
    if (user && method === "GET" && editorPage?.[1]) {
      const { model, access } = await reachableModel(user, editorPage[1]);
      const branch = url.searchParams.get("branch");
      const copy = branch ? await models.copyAdmission(model.id, `${model.id}~${branch}`, user.id, access !== "view") : undefined;
      if (copy === null) return html(res, 404, messagePage(config, user, "Copy not found", "Switch back to Main, or open a copy shared with you."));
      if (!editor) return html(res, 503, messagePage(config, user, "The editor is off", "This server was started without the editor."));
      const owner = access === "owner" ? null : ((await db.userById(model.owner_id))?.display_name ?? "its owner");
      const pageAccess = copy ? (copy.canWrite ? (access === "owner" ? "owner" : "edit") : "view") : access;
      const pageData = JSON.stringify({ modelId: model.id, modelName: model.name, userId: user.id, displayName: user.display_name, uploads: !!uploads, ifc: !!ifc, quoteLabel: config.quote?.label ?? null, access: pageAccess, owner, colorScheme: user.color_scheme, ...(reviews && { reviewsEnabled: true }) }).replace(/</g, "\\u003c");
      return html(res, 200, editorHtml(model.name, pageData, user.color_scheme), {}, uploads?.origin);
    }

    if (editor && (pathname.startsWith("/dist/") || pathname.startsWith("/assets/") || (pathname.startsWith("/mutinybim/") && !/^\/mutinybim\/[^/]+\/?$/.test(pathname)) || pathname.startsWith("/pdfjs/") || pathname.startsWith("/api/") || /\.(wasm|mjs)$/.test(pathname))) {
      if (pathname.startsWith("/api/") && !user) return json(res, 401, { error: "You are signed out. Log in again." });
      if (await editor.handle(req, res, url)) return;
    }
    if (pathname.startsWith("/assets/bim-ui/")) {
      const assetRel = safeDecodeUriComponent(pathname.slice("/assets/bim-ui/".length));
      const file = assetRel === null ? null : path.resolve(APP_DIR, "../../packages/bim-ui/assets", `.${path.sep}${assetRel}`);
      if (file && file.startsWith(path.resolve(APP_DIR, "../../packages/bim-ui/assets") + path.sep)) {
        try {
          return send(res, 200, file.endsWith(".svg") ? "image/svg+xml" : "image/png", await readFile(file), { "cache-control": "public, max-age=3600" });
        } catch (err) {
          console.error("[mutinybim-web] brand file missing", { pathname, err });
        }
      }
    }
    html(res, 404, messagePage(config, user, "Not here", "There's no page at this address.", { href: user ? "/models" : "/", label: user ? "Back to my models" : "Home" }));
  }

  function editorHtml(modelName: string, pageData: string, scheme: string): string {
    return `<!doctype html>
<html lang="en" data-mutiny-scheme="${esc(scheme)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(modelName)} · MutinyBIM</title>
<link rel="icon" type="image/svg+xml" href="/assets/bim-ui/mutiny-icon.svg">
<link rel="stylesheet" href="/dist/styles.css">
<script type="application/json" id="mutinybim-page">${pageData}</script>
</head><body><div id="app"><p style="font:15px system-ui,sans-serif;padding:24px;color:#5d6670" id="loading">Opening the editor…</p></div>
<script type="module" src="/dist/app.js"></script></body></html>`;
  }

  async function requestWithSession(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!options.withVerifiedSession) return handle(req, res);
    // Let the assistant router claim its own requests before touching any browser account.
    const url = new URL(req.url ?? "/", config.origin);
    if (await options.withVerifiedSession(null, () => assistantTools.handle(req, res, url))) return;
    const token = sessionToken(req);
    const session = token ? await db.session(digest(token)) : null;
    return options.withVerifiedSession(session ? { id: session.id, userId: session.user.id } : null, () => handle(req, res));
  }
  const server = createServer((req, res) => {
    if (closing) { res.destroy(); return; }
    track(requestWithSession(req, res).catch(async (err: unknown) => {
      if (err instanceof Refusal) {
        const user = await sessionUser(req).catch(() => null);
        if ((req.url ?? "").startsWith("/api/")) return json(res, err.status, { error: err.words });
        return html(res, err.status, messagePage(config, user, err.status === 404 ? "Not found" : "That didn't work", err.words, { href: user ? "/models" : "/", label: user ? "Back to my models" : "Home" }));
      }
      // Paths and return URLs may contain a live confirmation or reset token.
      console.error("[mutinybim-web] request failed", { method: req.method, route: req.url?.split(/[/?]/, 2)[1], code: errorCode(err) });
      if (res.headersSent) return res.end();
      const words = "The server hit an error it didn't expect. Try again; if it keeps happening, the server log has the details.";
      try {
        html(res, 500, messagePage(config, null, "Something broke", words, { href: "/", label: "Home" }));
      } catch (pageErr) {
        console.error("[mutinybim-web] the error page itself failed; answering in plain text", { pageErr });
        send(res, 500, "text/plain; charset=utf-8", words);
      }
    }));
  });

  type ConnectionAuth =
    | { readonly kind: "session"; readonly sessionId: string; readonly tokenHash: string }
    | { readonly kind: "agentKey"; readonly keyId: string; readonly keyHash: string }
    | { readonly kind: "assistant" };

  // The model server: one address for every model and branch; the first hello names the model.
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024, perMessageDeflate: false });
  server.on("upgrade", (req, socket, head) => {
    if (closing) { socket.destroy(); return; }
    const onPreUpgradeError = () => {
      socket.destroy();
    };
    socket.on("error", onPreUpgradeError);
    const rejectUpgrade = (status: number, reason: string, body: string) => {
      if (!socket.destroyed && socket.writable) {
        socket.write(`HTTP/1.1 ${status} ${reason}\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\n${body}`);
      }
      socket.destroy();
    };
    track((async () => {
      const url = new URL(req.url ?? "/", config.origin);
      if (url.pathname !== "/sync") {
        socket.destroy();
        return;
      }
      const key = url.searchParams.get("key");
      let person: UserRow | null = null;
      let auth: ConnectionAuth | null = null;
      if (key) {
        const keyHash = digest(key);
        const found = await db.agentKeyByHash(keyHash);
        if (found) {
          person = found.user;
          auth = { kind: "agentKey", keyId: found.key.id, keyHash };
        }
      } else {
        if (!sameOrigin(req)) {
          console.warn("[mutinybim-web] a browser model connection was refused: foreign origin");
          rejectUpgrade(403, "Forbidden", "Cross-origin WebSocket connections are not allowed.");
          return;
        }
        const token = sessionToken(req);
        if (token) {
          const tokenHash = digest(token);
          const info = await db.session(tokenHash);
          if (info) {
            touchSessionIfStale(tokenHash);
            person = info.user;
            auth = { kind: "session", sessionId: info.id, tokenHash };
          }
        }
      }
      if (!person || !auth) {
        console.warn("[mutinybim-web] a model connection was refused: not signed in", { agentKey: Boolean(key) });
        rejectUpgrade(401, "Unauthorized", "Sign in (or use an agent key from Connect an assistant) to open this model.");
        return;
      }
      if (socket.destroyed || closing) { socket.destroy(); return; }
      socket.off("error", onPreUpgradeError);
      const resolvedPerson = person;
      const resolvedAuth = auth;
      wss.handleUpgrade(req, socket, head, (ws) => serveSocket(ws, resolvedPerson, url.searchParams.get("model"), resolvedAuth));
    })().catch((err: unknown) => {
      console.error("[mutinybim-web] model socket upgrade failed", { err });
      socket.destroy();
    }));
  });

  /** Open model connections, by base model, so losing access or revoking a session disconnects at once. */
  interface LiveModelConnection {
    readonly base: string;
    readonly modelId: string;
    readonly userId: string;
    readonly access: ModelAccess;
    readonly canWrite: boolean;
    readonly auth: ConnectionAuth;
    active: boolean;
    readonly endpoint: ModelEndpoint;
  }
  interface TrackedSocket {
    readonly ws: WebSocket;
    readonly userId: string;
    readonly auth: ConnectionAuth;
  }
  const live = new Map<string, Set<LiveModelConnection>>();
  const liveSockets = new Set<TrackedSocket>();

  function closeWith(entry: LiveModelConnection, code: number, reason: string): void {
    if (!entry.active) return;
    entry.active = false;
    entry.endpoint.close(code, reason);
  }
  function closeChanged(entry: LiveModelConnection): void {
    closeWith(entry, 4403, "Your access to this model changed. Reopen it from My models.");
  }
  function closeMatching(predicate: (userId: string, auth: ConnectionAuth) => boolean, code: number, reason: string): void {
    for (const set of live.values()) {
      for (const entry of set) {
        if (predicate(entry.userId, entry.auth)) closeWith(entry, code, reason);
      }
    }
    for (const tracked of liveSockets) {
      if (predicate(tracked.userId, tracked.auth)) {
        try {
          tracked.ws.close(code, reason);
        } catch {
          tracked.ws.terminate();
        }
      }
    }
  }
  function disconnectSession(tokenHash: string): void {
    sessionTouchAt.delete(tokenHash);
    closeMatching((_, auth) => auth.kind === "session" && auth.tokenHash === tokenHash, 4401, "You signed out.");
  }
  function disconnectSessionById(sessionId: string): void {
    closeMatching((_, auth) => auth.kind === "session" && auth.sessionId === sessionId, 4401, "This session was signed out.");
  }
  function disconnectOtherSessions(userId: string, exceptTokenHash: string | null): void {
    closeMatching(
      (uid, auth) => uid === userId && auth.kind === "session" && (!exceptTokenHash || auth.tokenHash !== exceptTokenHash),
      4401,
      "This session was signed out from another browser.",
    );
  }
  function disconnectAgentKey(keyId: string): void {
    closeMatching((_, auth) => auth.kind === "agentKey" && auth.keyId === keyId, 4401, "This agent key was turned off.");
  }
  async function revokeUserCredentials(userId: string, exceptSessionHash: string | null): Promise<void> {
    await db.revokeAccountCredentials(userId, exceptSessionHash);
    assistantTools.endUser(userId);
    closeMatching(
      (uid, auth) => uid === userId && !(auth.kind === "session" && exceptSessionHash && auth.tokenHash === exceptSessionHash),
      4401,
      "Your password changed. Sign in again to continue.",
    );
  }

  /** Closes connections to a model: everyone's (`userId` null, the model was deleted) or one person's. They reconnect and are checked again. */
  function disconnect(baseModelId: string, userId: string | null): void {
    for (const entry of live.get(baseModelId) ?? []) {
      if (userId === null || entry.userId === userId) closeChanged(entry);
    }
  }

  /** A copy grant changes only the live connections whose copy access changed. */
  async function refreshCopyAccess(modelId: string, userId: string): Promise<void> {
    await Promise.all([...(live.get(modelId) ?? [])].filter((entry) => entry.userId === userId && entry.modelId !== modelId)
      .map(async (entry) => {
        try {
          const next = await models.copyAdmission(modelId, entry.modelId, userId, entry.access !== "view");
          if (next?.canWrite !== entry.canWrite) closeChanged(entry);
        } catch (error) {
          closeChanged(entry);
          throw error;
        }
      }));
  }

  async function refreshMemberAccess(modelId: string, userId: string): Promise<ModelAccess | null> {
    try {
      const access = (await db.accessTo(userId, modelId))?.access ?? null;
      for (const entry of live.get(modelId) ?? []) {
        if (entry.userId === userId && entry.access !== access) closeChanged(entry);
      }
      return access;
    } catch (error) {
      disconnect(modelId, userId);
      throw error;
    }
  }

  /**
   * One connection to the model server, for a person: the first hello names
   * the model, the person's access to it is checked, and the connection
   * joins that model's hub with a server-verified principal (never a wildcard
   * for agent keys), read-only when the model was shared with them to view.
   */
  function attachConnection(
    person: UserRow,
    actorId: string,
    modelFromUrl: string | null,
    endpoint: ModelEndpoint,
    savedSnapshotReceipts: boolean | undefined,
    auth: ConnectionAuth,
    onJoined?: () => void,
  ): ReturnType<AttachModel> {
    let entry: LiveModelConnection | null = null;
    let conn: HubConnection = {
      id: randomUUID(),
      send(data: string) {
        if (entry?.active === false) return;
        // Existing view and edit grants do not distinguish internal staff from
        // outside reviewers. Until a grant explicitly names an internal team,
        // only the model owner receives private note fields on this transport.
        endpoint.send(withoutInternalNotesOnWire(data, entry?.access === "owner"));
      },
    };
    let joined: WebModelHub | null = null;
    async function authStillValid(binding: LiveModelConnection): Promise<boolean> {
      if (binding.auth.kind === "session") {
        if (!(await db.session(binding.auth.tokenHash))) {
          closeWith(binding, 4401, "This session was signed out.");
          return false;
        }
      } else if (binding.auth.kind === "agentKey") {
        if (!(await db.agentKeyByHash(binding.auth.keyHash))) {
          closeWith(binding, 4401, "This agent key was turned off.");
          return false;
        }
      }
      return true;
    }
    async function current(binding: LiveModelConnection): Promise<boolean> {
      try {
        if (!(await authStillValid(binding))) return false;
        const access = await db.accessTo(person.id, binding.base);
        if (binding.active && access?.access === binding.access) {
          if (binding.modelId === binding.base) return true;
          const copy = await models.copyAdmission(binding.base, binding.modelId, person.id, access.access !== "view");
          if (binding.active && copy?.canWrite === binding.canWrite) return true;
        }
      } catch (err) {
        closeChanged(binding);
        throw err;
      }
      closeChanged(binding);
      return false;
    }
    const deny = (reason: string) => conn.send(JSON.stringify({ type: "denied", reason }));
    return {
      async receive(raw) {
        if (entry?.active === false) return;
        if (!joined) {
          if (Buffer.byteLength(raw) > PRE_AUTH_WS_BYTES) {
            endpoint.close(1009, "Initial hello message is too large.");
            return;
          }
          if (!raw.startsWith('{"type":"hello"')) {
            conn.send(JSON.stringify({ type: "error", message: "Say hello first: this connection has not named a model yet." }));
            return;
          }
          let parsed: unknown;
          try {
            parsed = JSON.parse(raw);
          } catch {
            conn.send(JSON.stringify({ type: "error", message: "Malformed hello message." }));
            return;
          }
          const helloModel = typeof parsed === "object" && parsed !== null && "modelId" in parsed && typeof parsed.modelId === "string" ? parsed.modelId : null;
          const requested = helloModel ?? modelFromUrl;
          if (!requested) return deny("Name a model: this server keeps many.");
          let resolvedActorId = actorId;
          let resolvedActorKind: "human" | "agent" = auth.kind === "session" ? "human" : parseAgentSubject(actorId) ? "agent" : "human";
          let canonicalActor: import("@permitzip/bim-kernel").Actor | undefined;
          if (auth.kind === "agentKey") {
            const rawActor = typeof parsed === "object" && parsed !== null && "actor" in parsed ? parsed.actor : undefined;
            if (
              typeof rawActor !== "object" ||
              rawActor === null ||
              typeof (rawActor as { id?: unknown }).id !== "string" ||
              typeof (rawActor as { name?: unknown }).name !== "string" ||
              ((rawActor as { kind?: unknown }).kind !== "human" && (rawActor as { kind?: unknown }).kind !== "agent")
            ) {
              return deny("Agent keys must send a valid actor in hello.");
            }
            const decision = principalForAgentKey(rawActor as import("@permitzip/bim-kernel").Actor, person.id, { allowLocalPlaceholder: true });
            if (!decision.ok) {
              console.warn("[mutinybim-web] an agent-key connection claimed a disallowed actor", { userId: person.id, reason: decision.reason });
              return deny(decision.reason);
            }
            resolvedActorId = decision.actor.id;
            resolvedActorKind = decision.actor.kind;
            canonicalActor = decision.actor;
          }
          const base = baseModelOf(requested);
          const found = await db.accessTo(person.id, base);
          if (!found) {
            console.warn("[mutinybim-web] a model connection asked for a model its person can't reach", { userId: person.id, actorId: resolvedActorId });
            return deny(NOT_YOURS);
          }
          const admitted = await models.copyAdmission(base, requested, person.id, found.access !== "view");
          if (!admitted) return deny("That branch was closed or no longer exists. Switch back to Main.");
          const hub = await models.hubFor(base, requested);
          if (!hub) return deny("That branch was closed or no longer exists. Switch back to Main.");
          entry = { base, modelId: requested, userId: person.id, access: found.access, canWrite: admitted.canWrite, auth, active: true, endpoint };
          const set = live.get(base) ?? new Set();
          set.add(entry);
          live.set(base, set);
          if (!(await current(entry))) return;
          if (savedSnapshotReceipts && requested === base && found.access !== "view") {
            const binding = entry;
            conn = { ...conn, confirmSavedSnapshot: async (revision) =>
              await current(binding) && await models.confirmSavedRevision(base, revision) && await current(binding) };
          }
          joined = hub;
          onJoined?.();
          const verifiedNoteAccountId = requested === base && (resolvedActorId === person.id || parseAgentSubject(resolvedActorId)?.personSubject === person.id) ? person.id : undefined;
          joined.join(conn, {
            actorId: resolvedActorId,
            actorKind: resolvedActorKind,
            ...(canonicalActor ? { canonicalActor } : {}),
            canWrite: admitted.canWrite,
            canManage: found.access === "owner",
            reportWriteAccess: true,
            lineage: admitted.lineage,
            ...(verifiedNoteAccountId ? { verifiedNoteAccountId } : {}),
          });
        } else if (entry) {
          const message = readClientMessage(raw);
          if (message.ok && message.message.type !== "heartbeat" && message.message.type !== "presence" && !(await current(entry))) return;
          if (message.ok && (message.message.type === "merge_preview" || message.message.type === "merge_apply") && auth.kind === "session") {
            const hub = joined;
            return mergeLogin.run({ userId: person.id, tokenHash: auth.tokenHash }, () => hub.handle(conn, raw));
          }
        }
        await joined.handle(conn, raw);
      },
      async leave() {
        if (entry) for (const set of live.values()) set.delete(entry);
        await joined?.leave(conn);
      },
    };
  }

  const attach: AttachModel = (person, actorId, modelFromUrl, endpoint, savedSnapshotReceipts) =>
    attachConnection(person, actorId, modelFromUrl, endpoint, savedSnapshotReceipts, { kind: "assistant" });

  const hostedScripts = options.scripts ?? scriptsFor(config);
  const renderer = renderMachineFor(config);
  const thermalAnalysisRunner = createDefaultThermalAnalysisRunner({
    resolveWorker: () => resolveThermalWorkerEnv(process.env),
    fetchImpl: createThermalWorkerFetch(),
  });
  const assistantTools = createAssistantTools({
    ...(models.mergesFor ? { mergesFor: (modelId: string) => models.mergesFor!(modelId) } : {}),
    track,
    auth: assistantAuth, db, dataDir: config.dataDir, approvals, landNotePublication: (item, person) => notePublication.land(item, person), attach, scripts: hostedScripts, linked: linkedHosts, clientIp: ipOf,
    canEditCopy: async (personId, modelId, access) => models.copyAdmission(baseModelOf(modelId), modelId, personId, access !== "view"),
    keepCopyExportBasis: (modelId, revision) => models.keepExactCopyRevision(baseModelOf(modelId), modelId, revision),
    modelHead: modelId => models.headFor(baseModelOf(modelId), modelId),
    canPublishFilesFrom: (modelId) => models.filesCanPublishFrom(modelId),
    bearerExportDownloads: !options.withVerifiedSession,
    setFiles: (personId) => fileStore.setFilesFor(personId), saveExport: (input) => fileStore.saveExport(input),
    ...(renderer ? { renderer } : {}),
    ...(ifc ? { ifcPlans: ifc.plans, ifcSurfaces: ifc.surfaces, ifcRegistrationEmpty: ifc.registrationEmpty } : {}),
    ...(ifc && uploads ? { ifcPlacement: { references: ifc, allow: (user: string) => fileUploads.allow(user) } } : {}),
    runAnalyses: thermalAnalysisRunner,
    ...(options.approvalWaitMs !== undefined ? { approvalWaitMs: options.approvalWaitMs } : {}),
    ...(options.applyAnswerMs !== undefined ? { applyAnswerMs: options.applyAnswerMs } : {}),
  });

  async function connectView(user: UserRow, newKey: string | null, flash?: Flash): Promise<string> {
    const linkedLabels: string[] = [];
    for (const p of linkedHosts.providers) {
      if ((await db.linkedGrant(user.id, p.id))?.state === "ok") linkedLabels.push(p.models.label);
    }
    const [ownModels, keys, assistants] = await Promise.all([db.modelsOf(user.id), db.agentKeysOf(user.id), db.assistantGrantsOf(user.id)]);
    return connectPage(config, user, { models: ownModels, keys, assistants, newKey, linkedLabels }, flash);
  }

  function serveSocket(socket: WebSocket, person: UserRow, modelFromUrl: string | null, auth: ConnectionAuth): void {
    const tracked: TrackedSocket = { ws: socket, userId: person.id, auth };
    liveSockets.add(tracked);
    let helloTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      helloTimer = null;
      socket.close(4408, "Timed out waiting for hello.");
    }, PRE_AUTH_WS_TIMEOUT_MS);
    helloTimer.unref?.();
    const clearHelloTimer = () => {
      if (helloTimer) {
        clearTimeout(helloTimer);
        helloTimer = null;
      }
    };
    const viaAgentKey = auth.kind === "agentKey";
    const attachment = attachConnection(
      person,
      person.id,
      modelFromUrl,
      { send: (data) => socket.send(data), close: (code, reason) => socket.close(code, reason) },
      viaAgentKey ? true : undefined,
      auth,
      clearHelloTimer,
    );
    const left = Promise.withResolvers<void>();
    track(left.promise);
    let sessionFailed = false;
    let queue: Promise<void> = Promise.resolve();
    socket.on("message", (data) => {
      const raw = data.toString();
      queue = queue.then(async () => {
        if (!options.withVerifiedSession) return attachment.receive(raw);
        let verified: VerifiedWebSession | null = null;
        if (auth.kind === "session") {
          // A failed lookup must end the subscription as well as reject this message.
          if (sessionFailed) return;
          let session;
          try { session = await db.session(auth.tokenHash); }
          catch (err) {
            sessionFailed = true;
            socket.close(1011, "Could not verify this session.");
            console.error("[mutinybim-web] socket session lookup failed", { code: errorCode(err) });
            return;
          }
          if (!session || session.id !== auth.sessionId || session.user.id !== person.id) {
            sessionFailed = true;
            socket.close(4401, "This session was signed out.");
            return;
          }
          verified = { id: session.id, userId: session.user.id };
        }
        return options.withVerifiedSession(verified, () => attachment.receive(raw));
      }).catch((err: unknown) => console.error("[mutinybim-web] model message failed", { err }));
    });
    socket.on("close", () => {
      clearHelloTimer();
      liveSockets.delete(tracked);
      queue = queue.then(() => attachment.leave()).catch((err: unknown) => console.error("[mutinybim-web] leaving a model failed", { err })).finally(left.resolve);
    });
    socket.on("error", (err) => console.error("[mutinybim-web] model socket error", { err }));
  }

  async function shutdown(): Promise<void> {
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    for (const client of wss.clients) client.terminate();
    // Disconnect streams before draining their handlers.
    server.closeAllConnections();
    try {
      // A handler may be waiting on a failed write. End retries before draining.
      try { await storage.beginShutdown?.(); }
      finally { await assistantTools.close(); }
    } finally {
      await closed;
      while (inFlight.size || afterReply.size) await Promise.allSettled([...inFlight, ...afterReply]);
      await closeStorage(db, storage);
    }
  }

  return {
    server,
    db,
    models,
    listen: () =>
      new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(config.port, config.host, () => {
          server.off("error", reject);
          editor?.warm();
          // Tries the script box once at start, so the log says whether scripts run here.
          void hostedScripts.availability();
          // Sets stored before the files table existed get their rows once, off the request path.
          afterReplying(async () => {
            const result = await fileStore.backfill();
            if (result !== "done_before" && result.found > 0) console.log("[mutinybim-web] stored sets listed for their models' Files pages", result);
          });
          resolve();
        });
      }),
    async settled() {
      while (afterReply.size > 0) await Promise.all(afterReply);
    },
    close() {
      closing ??= shutdown();
      return closing;
    },
  };
}
