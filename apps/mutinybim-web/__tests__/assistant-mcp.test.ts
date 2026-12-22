/**
 * @jest-environment node
 *
 * Outside assistants over the internet: discovery (protected resource and
 * authorization server metadata), dynamic registration, sign-in with PKCE,
 * tokens (refresh rotation, a reused refresh token ends the grant), the
 * core-only default tool list, a family at /packs/<family>/mcp, every
 * change asking the person (in the assistant, or on the approvals page),
 * and a model shared view-only staying view-only.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { CORE_TOOLS, CORE_TOOL_BUDGET, PACK_CONTROL_TOOL, toolFamily } from "@permitzip/bim-mcp";
import { AgentSession } from "@permitzip/bim-sync";
import { WebSocket } from "ws";
import { createUploads } from "../src/uploads";
import { ifcReferences, placement, withIfcVersion } from "../src/ifc-references";
import { managedFiles } from "../src/managed-files";
import { webRest } from "../src/db-supabase";
import type { Fetch } from "../src/oauth";
import type { IfcReference } from "@permitzip/bim-script/model-files";
import { createApp, type App } from "../src/app";
import { createLocalWebStorage } from "../src/web-storage";
import { approvalTitle } from "../src/assistant-approvals";
import { checkAuthorize, redirectUriMatches } from "../src/assistant-auth";
import { HOSTED_PROJECT_ID } from "../src/assistant-tools";
import type { WebConfig } from "../src/config";
import { openDb, type ShareRole } from "../src/db";
import { DatabaseSync } from "node:sqlite";
import { shareByInvitation } from "../__fixtures__/invitation";
import { seedTeamShare } from "../__fixtures__/team-share";

let dataDir = "";
let app: App | null = null;
let base = "";
const REDIRECT = "https://assistant.example/oauth/callback";
const EDIT_FAMILY = toolFamily("bim_create_level") ?? "";

function config(port: number): WebConfig {
  return { port, host: "127.0.0.1", origin: `http://127.0.0.1:${port}`, dataDir, modelLimit: 5, signupOpen: true, providers: [], quote: null, secure: false };
}

async function start(): Promise<void> {
  const probe = createApp(config(0), { editor: false });
  await new Promise<void>((resolve) => probe.server.listen(0, "127.0.0.1", resolve));
  const address = probe.server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  await probe.close();
  app = createApp(config(address.port), { editor: false, approvalWaitMs: 4_000 });
  await app.listen();
  base = `http://127.0.0.1:${address.port}`;
}

async function post(pathname: string, form: Record<string, string>, cookie = ""): Promise<Response> {
  return fetch(`${base}${pathname}`, { method: "POST", redirect: "manual", headers: { origin: base, cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() });
}

async function signUp(email: string, name: string): Promise<string> {
  const response = await post("/signup", { name, email, password: "correct-horse" });
  expect(response.status).toBe(303);
  const cookie = (response.headers.get("set-cookie") ?? "").match(/mutinybim_session=[^;]+/)?.[0];
  if (!cookie) throw new Error("no session cookie");
  return cookie;
}

async function makeModel(cookie: string, name: string): Promise<string> {
  const response = await post("/models", { name, start: "blank" }, cookie);
  const id = response.headers.get("location")?.match(/\/m\/([a-z0-9-]+)/)?.[1];
  if (!id) throw new Error("no model id");
  return id;
}

async function register(redirectUris: readonly string[] = [REDIRECT]): Promise<Response> {
  return fetch(`${base}/oauth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Test Assistant", redirect_uris: redirectUris, token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"] }) });
}

function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

/** The whole sign-in an assistant does: register, the person allows, the code for tokens. */
async function signInAssistant(cookie: string, resource = `${base}/mcp`, scope = "models"): Promise<{ clientId: string; access: string; refresh: string; consentHtml: string }> {
  const registered = (await (await register()).json()) as { client_id: string };
  const { verifier, challenge } = pkce();
  const params = new URLSearchParams({ response_type: "code", client_id: registered.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "s-1", scope, resource });
  const consent = await fetch(`${base}/oauth/authorize?${params}`, { headers: { cookie } });
  expect(consent.status).toBe(200);
  const consentHtml = await consent.text();
  expect(consentHtml).toContain("Let “Test Assistant” use your models?");
  // The browser checks form-action on every redirect after Allow, and an assistant's callback can go on to its app scheme.
  expect(consent.headers.get("content-security-policy")).not.toContain("form-action");
  const allowed = await post("/oauth/authorize", { request: params.toString(), decision: "allow" }, cookie);
  expect(allowed.status).toBe(303);
  const back = new URL(allowed.headers.get("location") ?? "");
  expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
  expect(back.searchParams.get("state")).toBe("s-1");
  expect(back.searchParams.get("iss")).toBe(base);
  const code = back.searchParams.get("code") ?? "";
  const token = async (verifierUsed: string) =>
    fetch(`${base}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: registered.client_id, code_verifier: verifierUsed, resource }).toString() });
  const wrong = await token(pkce().verifier);
  expect(wrong.status).toBe(400);
  expect(((await wrong.json()) as { error: string }).error).toBe("invalid_grant");
  // A wrong verifier used the code up, as a stolen code would be: sign in again for a fresh one.
  const again = await post("/oauth/authorize", { request: params.toString(), decision: "allow" }, cookie);
  const code2 = new URL(again.headers.get("location") ?? "").searchParams.get("code") ?? "";
  const ok = await fetch(`${base}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code: code2, redirect_uri: REDIRECT, client_id: registered.client_id, code_verifier: verifier, resource }).toString() });
  expect(ok.status).toBe(200);
  const tokens = (await ok.json()) as { access_token: string; refresh_token: string; token_type: string; expires_in: number };
  expect(tokens.token_type).toBe("Bearer");
  expect(tokens.expires_in).toBe(3600);
  const reused = await fetch(`${base}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code: code2, redirect_uri: REDIRECT, client_id: registered.client_id, code_verifier: verifier }).toString() });
  expect(reused.status).toBe(400);
  return { clientId: registered.client_id, access: tokens.access_token, refresh: tokens.refresh_token, consentHtml };
}

async function connect(access: string, pathname = "/mcp", elicit?: (message: string) => "accept" | "decline" | Promise<"accept" | "decline">): Promise<Client> {
  const client = new Client({ name: "test-assistant", version: "1.0.0" }, elicit ? { capabilities: { elicitation: {} } } : {});
  if (elicit) {
    client.setRequestHandler(ElicitRequestSchema, async (request) => {
      const said = await elicit(String(request.params.message));
      return said === "accept" ? { action: "accept", content: { approve: true } } : { action: "decline" };
    });
  }
  await client.connect(new StreamableHTTPClientTransport(new URL(pathname, base), { requestInit: { headers: { authorization: `Bearer ${access}` } } }));
  return client;
}

function textOf(result: unknown): string {
  const content = (result as { content?: { text?: string }[] }).content ?? [];
  return content.map((c) => c.text ?? "").join("\n");
}

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mutinybim-web-mcp-"));
  await start();
});

afterEach(async () => {
  await app?.close();
  app = null;
  await rm(dataDir, { recursive: true, force: true });
});

test("discovery: /mcp asks for sign-in and names its metadata, which names this app's sign-in server", async () => {
  const bare = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: "{}" });
  expect(bare.status).toBe(401);
  const challenge = bare.headers.get("www-authenticate") ?? "";
  expect(challenge).toContain(`resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`);
  expect(challenge).toContain('scope="models"');
  const resource = (await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json()) as Record<string, unknown>;
  expect(resource).toMatchObject({ resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: ["models"] });
  const family = (await (await fetch(`${base}/.well-known/oauth-protected-resource/packs/${EDIT_FAMILY}/mcp`)).json()) as Record<string, unknown>;
  expect(family.resource).toBe(`${base}/packs/${EDIT_FAMILY}/mcp`);
  expect((await fetch(`${base}/.well-known/oauth-protected-resource/packs/everything/mcp`)).status).toBe(404);
  const server = (await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json()) as Record<string, unknown>;
  expect(server).toMatchObject({
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  });
});

test("registration refuses unsafe return addresses; sign-in needs the person, PKCE and a one-time code", async () => {
  const evil = await register(["http://evil.example/cb"]);
  expect(evil.status).toBe(400);
  expect(((await evil.json()) as { error: string }).error).toBe("invalid_redirect_uri");
  expect((await register(["javascript:alert(1)"])).status).toBe(400);
  const okDesktop = await register(["http://127.0.0.1:33418/callback", "cursor://anysphere.cursor-mcp/oauth/callback"]);
  expect(okDesktop.status).toBe(201);

  const registered = (await (await register()).json()) as { client_id: string };
  const signedOut = await fetch(`${base}/oauth/authorize?client_id=${registered.client_id}&response_type=code`, { redirect: "manual" });
  expect(signedOut.status).toBe(303);
  expect(signedOut.headers.get("location")).toMatch(/^\/login\?return_to=%2Foauth%2Fauthorize/);

  const cookie = await signUp("sam@example.com", "Sam Example");
  const wrongBack = await fetch(`${base}/oauth/authorize?${new URLSearchParams({ client_id: registered.client_id, response_type: "code", redirect_uri: "https://elsewhere.example/cb", code_challenge: pkce().challenge, code_challenge_method: "S256" })}`, { headers: { cookie }, redirect: "manual" });
  expect(wrongBack.status).toBe(400);
  expect(await wrongBack.text()).toContain("didn&#x27;t register");
  const noPkce = await fetch(`${base}/oauth/authorize?${new URLSearchParams({ client_id: registered.client_id, response_type: "code", redirect_uri: REDIRECT, state: "x" })}`, { headers: { cookie }, redirect: "manual" });
  expect(noPkce.status).toBe(303);
  expect(new URL(noPkce.headers.get("location") ?? "").searchParams.get("error")).toBe("invalid_request");
  const otherServer = await fetch(`${base}/oauth/authorize?${new URLSearchParams({ client_id: registered.client_id, response_type: "code", redirect_uri: REDIRECT, code_challenge: pkce().challenge, code_challenge_method: "S256", resource: "https://other.example/mcp" })}`, { headers: { cookie }, redirect: "manual" });
  expect(new URL(otherServer.headers.get("location") ?? "").searchParams.get("error")).toBe("invalid_target");

  const declined = await post("/oauth/authorize", { request: new URLSearchParams({ client_id: registered.client_id, response_type: "code", redirect_uri: REDIRECT, code_challenge: pkce().challenge, code_challenge_method: "S256", state: "d" }).toString(), decision: "deny" }, cookie);
  expect(new URL(declined.headers.get("location") ?? "").searchParams.get("error")).toBe("access_denied");

  const tokens = await signInAssistant(cookie);
  const connectPage = await (await fetch(`${base}/connect`, { headers: { cookie } })).text();
  expect(connectPage).toContain(`${base}/mcp`);
  expect(connectPage).toContain("Test Assistant");
  expect(tokens.access.startsWith("mba_")).toBe(true);
});

test("tokens: refresh rotates, a reused refresh token ends the sign-in, and signing out from Connect ends it too", async () => {
  const cookie = await signUp("sam@example.com", "Sam Example");
  const first = await signInAssistant(cookie);
  const refresh = (token: string) => fetch(`${base}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: token, client_id: first.clientId }).toString() });
  const rotated = await refresh(first.refresh);
  expect(rotated.status).toBe(200);
  const next = (await rotated.json()) as { access_token: string; refresh_token: string };
  expect(next.refresh_token).not.toBe(first.refresh);
  const oldAccess = await fetch(`${base}/mcp`, { method: "POST", headers: { authorization: `Bearer ${first.access}`, "content-type": "application/json" }, body: "{}" });
  expect(oldAccess.status).toBe(401);
  expect(oldAccess.headers.get("www-authenticate")).toContain('error="invalid_token"');
  const client = await connect(next.access_token);
  await client.close();
  const replay = await refresh(first.refresh);
  expect(replay.status).toBe(400);
  const ended = await fetch(`${base}/mcp`, { method: "POST", headers: { authorization: `Bearer ${next.access_token}`, "content-type": "application/json" }, body: "{}" });
  expect(ended.status).toBe(401);

  const second = await signInAssistant(cookie);
  const page = await (await fetch(`${base}/connect`, { headers: { cookie } })).text();
  const grantId = page.match(/\/connect\/assistants\/([0-9a-f-]{36})\/delete/)?.[1];
  expect(grantId).toBeTruthy();
  await post(`/connect/assistants/${grantId}/delete`, {}, cookie);
  expect((await fetch(`${base}/mcp`, { method: "POST", headers: { authorization: `Bearer ${second.access}`, "content-type": "application/json" }, body: "{}" })).status).toBe(401);
});

test("shutdown drains a running MCP tool after its response stream disconnects", async () => {
  const cookie = await signUp("sam@example.com", "Sam Example");
  const { access } = await signInAssistant(cookie);
  const client = await connect(access);
  const current = app!;
  const events: string[] = [];
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const close = current.db.close.bind(current.db);
  jest.spyOn(current.db, "close").mockImplementation(async () => { events.push("records"); await close(); });
  jest.spyOn(current.db, "modelsOf").mockImplementationOnce(async () => {
    entered.resolve();
    await release.promise;
    events.push("tool");
    return [];
  });
  const pending = client.callTool({ name: "bim_model_summary", arguments: { model_id: "list" } }).catch(() => null);
  try {
    await entered.promise;
    const closed = new Promise<void>((resolve) => current.server.once("close", resolve));
    const done = current.close();
    app = null;
    await closed;
    await new Promise<void>((resolve) => setImmediate(resolve));
    release.resolve();
    await done;
    expect(events).toEqual(["tool", "records"]);
  } finally {
    release.resolve();
    await client.close();
    await pending;
  }
});

test("/mcp lists only the core (ten at most); /packs/<family>/mcp adds that family", async () => {
  const cookie = await signUp("sam@example.com", "Sam Example");
  const { access } = await signInAssistant(cookie);
  const core = await connect(access);
  const names = (await core.listTools()).tools.map((t) => t.name);
  expect(names).toEqual([...CORE_TOOLS, PACK_CONTROL_TOOL]);
  expect(names.length).toBeLessThanOrEqual(CORE_TOOL_BUDGET);
  expect(core.getInstructions()).toContain("Sam Example");
  await core.close();
  const family = await connect(access, `/packs/${EDIT_FAMILY}/mcp`);
  expect((await family.listTools()).tools.map((t) => t.name)).toContain("bim_create_level");
  await family.close();
});

test("every change asks first: the assistant's own box, or the approvals page; a decline changes nothing", async () => {
  const cookie = await signUp("sam@example.com", "Sam Example");
  const modelId = await makeModel(cookie, "Sample Warehouse");
  const { access } = await signInAssistant(cookie);
  const levels = async () => Object.values((await app?.models.head(modelId))?.elements ?? {}).filter((e) => e.kind === "level").length;
  expect(await levels()).toBe(1);

  const asked: string[] = [];
  const withBox = await connect(access, `/packs/${EDIT_FAMILY}/mcp`, (message) => (asked.push(message), "accept"));
  const landed = await withBox.callTool({ name: "bim_create_level", arguments: { project_id: HOSTED_PROJECT_ID, model_id: modelId, name: "Level 2", elevation_ft: 12 } });
  expect(asked[0]).toContain("Sample Warehouse");
  expect(textOf(landed)).toContain('"saved"');
  expect(await levels()).toBe(2);
  await withBox.close();

  // A person who reads the box and says no: declined, nothing changes.
  const declining = await connect(access, `/packs/${EDIT_FAMILY}/mcp`, () => new Promise((r) => setTimeout(() => r("decline"), 1_700)));
  const refused = await declining.callTool({ name: "bim_create_level", arguments: { project_id: HOSTED_PROJECT_ID, model_id: modelId, name: "Level 3", elevation_ft: 24 } });
  expect(textOf(refused)).toContain("declined");
  expect(await levels()).toBe(2);
  await declining.close();

  // An assistant that says no at once never showed the box: the change waits on the approvals page instead.
  const hasty = await connect(access, `/packs/${EDIT_FAMILY}/mcp`, () => "decline");
  const hastyCall = textOf(await hasty.callTool({ name: "bim_create_level", arguments: { project_id: HOSTED_PROJECT_ID, model_id: modelId, name: "Hasty", elevation_ft: 50 } }));
  expect(hastyCall).toContain("awaiting_approval");
  const hastyId = hastyCall.match(/\/approvals\/([0-9a-f-]{36})/)?.[1];
  expect((await post(`/approvals/${hastyId}`, { decision: "decline" }, cookie)).status).toBe(200);
  expect(await levels()).toBe(2);
  await hasty.close();

  // A declined edit still has a history link. Only a waiting edit has an approval form.
  const waitingEdit = async () => (await (await fetch(`${base}/approvals`, { headers: { cookie } })).text()).match(/ action="\/approvals\/([0-9a-f-]{36})"/)?.[1];
  expect(await waitingEdit()).toBeUndefined();

  // No approval box: the change waits on the approvals page; approving it there lands it.
  const plain = await connect(access, `/packs/${EDIT_FAMILY}/mcp`);
  const call = plain.callTool({ name: "bim_create_level", arguments: { project_id: HOSTED_PROJECT_ID, model_id: modelId, name: "Level 3", elevation_ft: 24 } });
  let approvalId: string | undefined;
  for (let i = 0; i < 40 && !approvalId; i += 1) {
    await new Promise((r) => setTimeout(r, 50));
    approvalId = await waitingEdit();
  }
  expect(approvalId).toBeTruthy();
  expect(approvalId).not.toBe(hastyId);
  const answered = await post(`/approvals/${approvalId}`, { decision: "approve" }, cookie);
  expect(answered.status).toBe(200);
  expect(textOf(await call)).toContain('"saved"');
  expect(await levels()).toBe(3);

  // Nobody answers in time: the call returns "waiting", and approving later still lands it.
  const late = await plain.callTool({ name: "bim_create_level", arguments: { project_id: HOSTED_PROJECT_ID, model_id: modelId, name: "Level 4", elevation_ft: 36 } });
  const words = textOf(late);
  expect(words).toContain("awaiting_approval");
  const lateId = words.match(/\/approvals\/([0-9a-f-]{36})/)?.[1];
  expect(await levels()).toBe(3);
  const page = await (await post(`/approvals/${lateId}`, { decision: "approve" }, cookie)).text();
  expect(page).toContain("Approved and applied");
  expect(await levels()).toBe(4);
  await plain.close();
}, 30_000);

test.each([false, true])("a change approved as the call stops waiting respects the originating grant (revoked: %s)", async revoked => {
  const cookie = await signUp("sam@example.com", "Sam Example");
  const modelId = await makeModel(cookie, "Sample Warehouse");
  const { access } = await signInAssistant(cookie);
  const levels = async () => Object.values((await app?.models.head(modelId))?.elements ?? {}).filter((e) => e.kind === "level").length;
  const plain = await connect(access, `/packs/${EDIT_FAMILY}/mcp`);
  const call = plain.callTool({ name: "bim_create_level", arguments: { project_id: HOSTED_PROJECT_ID, model_id: modelId, name: "Level 2", elevation_ft: 12 } });
  let id: string | undefined;
  for (let i = 0; i < 40 && !id; i += 1) {
    await new Promise((r) => setTimeout(r, 50));
    id = (await (await fetch(`${base}/approvals`, { headers: { cookie } })).text()).match(/ action="\/approvals\/([0-9a-f-]{36})"/)?.[1];
  }
  // A hosted account database answers over the network: hold its answer to the approval until the call has given up.
  const db = app!.db;
  const write = db.updateAssistantApproval.bind(db);
  const recorded = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  jest.spyOn(db, "updateAssistantApproval").mockImplementationOnce(async (...args) => {
    const saved = await write(...args);
    recorded.resolve();
    await answer.promise;
    return saved;
  });
  const approved = post(`/approvals/${id}`, { decision: "approve" }, cookie);
  await recorded.promise;
  expect(textOf(await call)).toContain("awaiting_approval");
  if (revoked) {
    await fetch(`${base}/oauth/revoke`, { method: "POST", body: new URLSearchParams({ token: access }) });
    await signInAssistant(cookie); // A new connection under the same name cannot inherit the old request.
  }
  answer.resolve();
  const words = revoked ? "disconnected" : "Approved and applied";
  expect(await (await approved).text()).toContain(words);
  expect(await (await fetch(`${base}/approvals/${id}`, { headers: { cookie } })).text()).toContain(words);
  expect(await levels()).toBe(revoked ? 1 : 2);
  await plain.close();
}, 30_000);

test("a direct edit rechecks the assistant grant when the page answers a waiting call", async () => {
  const cookie = await signUp("sam@example.com", "Sam Example");
  const modelId = await makeModel(cookie, "Sample Warehouse");
  const { access } = await signInAssistant(cookie);
  const user = await app!.db.userByEmail("sam@example.com");
  const client = await connect(access, `/packs/${EDIT_FAMILY}/mcp`);
  try {
    const call = client.callTool({ name: "bim_create_level", arguments: { project_id: HOSTED_PROJECT_ID, model_id: modelId, name: "Level 2", elevation_ft: 12 } });
    let id: string | undefined;
    for (let i = 0; i < 40 && !id; i++) {
      await new Promise(r => setTimeout(r, 50));
      id = (await (await fetch(`${base}/approvals`, { headers: { cookie } })).text()).match(/ action="\/approvals\/([0-9a-f-]{36})"/)?.[1];
    }
    expect(id).toBeTruthy();
    await app!.db.deleteAssistantGrantsOf(user!.id);
    await post(`/approvals/${id}`, { decision: "approve" }, cookie);
    const result = await call;
    expect(textOf(result)).toContain("disconnected");
    expect(Object.values((await app!.models.head(modelId)).elements).filter(e => e.kind === "level")).toHaveLength(1);
  } finally { await client.close(); }
}, 30_000);

test("a waiting change shows on every signed-in page and to the editor, only to its person, and reads Applied once it landed", async () => {
  const sam = await signUp("sam@example.com", "Sam Example");
  const pat = await signUp("pat@example.com", "Pat Example");
  const modelId = await makeModel(sam, "Sample Warehouse");
  const { access } = await signInAssistant(sam);
  const pageOf = async (pathname: string, cookie: string) => (await fetch(`${base}${pathname}`, { headers: { cookie } })).text();
  const waitingOf = (cookie: string) => fetch(`${base}/api/hosted/approvals/waiting`, { headers: cookie ? { cookie } : {} });
  type Waiting = { waiting: { id: string; assistant: string; modelId: string; modelName: string; title: string; href: string }[] };

  // Nothing waiting: the Approvals link is there with no count, and no notice.
  const quiet = await pageOf("/models", sam);
  expect(quiet).toContain('data-testid="nav-approvals"');
  expect(quiet).toMatch(/hidden=""[^>]*data-testid="nav-approvals-count">0</);
  expect(quiet).not.toContain('data-testid="approval-notice"');
  expect(quiet).toContain("<title>My models");
  expect(await (await waitingOf(sam)).json()).toEqual({ waiting: [] });

  const plain = await connect(access, `/packs/${EDIT_FAMILY}/mcp`);
  const call = plain.callTool({ name: "bim_create_level", arguments: { project_id: HOSTED_PROJECT_ID, model_id: modelId, name: "Level 2", elevation_ft: 12 } });
  let waiting: Waiting["waiting"] = [];
  for (let i = 0; i < 40 && waiting.length === 0; i += 1) {
    await new Promise((r) => setTimeout(r, 50));
    waiting = ((await (await waitingOf(sam)).json()) as Waiting).waiting;
  }
  expect(waiting).toHaveLength(1);
  const id = waiting[0]?.id ?? "";
  expect(waiting[0]).toMatchObject({ assistant: "Test Assistant", modelId, modelName: "Sample Warehouse", title: "Create level “Level 2”, in “Sample Warehouse”", href: `/approvals/${id}` });

  // Only its person: someone else and a signed-out caller see nothing, and can't answer it.
  expect(await (await waitingOf(pat)).json()).toEqual({ waiting: [] });
  expect((await waitingOf("")).status).toBe(401);
  expect(await pageOf("/models", pat)).not.toContain('data-testid="approval-notice"');
  expect((await post(`/approvals/${id}`, { decision: "approve" }, pat)).status).toBe(404);
  const elsewhere = await fetch(`${base}/approvals/${id}`, { method: "POST", headers: { origin: "https://elsewhere.example", cookie: sam, "content-type": "application/x-www-form-urlencoded" }, body: "decision=approve" });
  expect(elsewhere.status).toBe(403);
  expect((await post(`/approvals/${id}`, {}, sam)).status).toBe(400);
  expect(((await (await waitingOf(sam)).json()) as Waiting).waiting).toHaveLength(1);

  // My models (and the other signed-in pages) say so: the count, who, which model by name, and Approve / Decline.
  for (const pathname of ["/models", "/connect", "/settings"]) {
    const shown = await pageOf(pathname, sam);
    expect(shown).toMatch(/data-testid="nav-approvals-count">1</);
    expect(shown).toContain('data-testid="approval-notice"');
    expect(shown).toContain("Test Assistant is waiting for your approval to change “Sample Warehouse”");
    expect(shown).toContain(`action="/approvals/${id}"`);
    expect(shown).toContain("<title>(1) ");
    expect(shown).toContain('src="/static/approvals.js"');
  }
  expect((await fetch(`${base}/static/approvals.js`)).status).toBe(200);

  // Approved from the editor's notice (a background post that reads JSON) while the assistant's call still waits.
  const answered = await fetch(`${base}/approvals/${id}`, { method: "POST", headers: { origin: base, cookie: sam, accept: "application/json", "content-type": "application/x-www-form-urlencoded" }, body: "decision=approve" });
  expect(answered.status).toBe(200);
  expect(await answered.json()).toMatchObject({ id, state: "approved" });
  expect(textOf(await call)).toContain('"saved"');

  // The assistant applied it, so the page must not go on saying "applying it now".
  const item = await pageOf(`/approvals/${id}`, sam);
  expect(item).toContain("Approved and applied (model revision");
  expect(item).toContain(">Applied<");
  expect(item).not.toContain("applying it now");
  expect(await (await waitingOf(sam)).json()).toEqual({ waiting: [] });
  const after = await pageOf("/models", sam);
  expect(after).not.toContain('data-testid="approval-notice"');
  expect(after).toMatch(/hidden=""[^>]*data-testid="nav-approvals-count">0</);
  await plain.close();
}, 30_000);

test("an approval's title names the model and what changes, never the model's id", () => {
  const modelId = "m-0123456789abcdef0123";
  expect(approvalTitle({ summary: `land "Mechanical: supply ductwork" in model ${modelId} as one undo step: 319 new, 0 changed, 0 deleted`, modelId, modelName: "Sample Project" })).toBe("Mechanical: supply ductwork — 319 new, 0 changed, 0 deleted, in “Sample Project”");
  expect(approvalTitle({ summary: `land "Mechanical: supply ductwork" (the agent's description) in model ${modelId} as one undo step: 319 new, 0 changed, 0 deleted`, modelId, modelName: "Sample Project" })).toBe("Mechanical: supply ductwork — 319 new, 0 changed, 0 deleted, in “Sample Project”");
  expect(approvalTitle({ summary: `make the edit "create_level" in model ${modelId}`, modelId, modelName: "Sample Project" })).toBe("Make the edit \"create_level\" in “Sample Project”");
  expect(approvalTitle({ summary: "save 2 part types (Fan, Coil) and the script version to the library", modelId: "", modelName: "your script library" })).toBe("Save 2 part types (Fan, Coil) and the script version to the library");
});

test("an assistant lists East plant once and reads its new role in the same session", async () => {
  const alex = await signUp("alex@example.test", "Alex");
  const bea = await signUp("bea@example.test", "Bea");
  const modelId = await makeModel(alex, "East plant");
  const alexId = (await app?.db.userByEmail("alex@example.test"))?.id;
  const beaId = (await app?.db.userByEmail("bea@example.test"))?.id;
  if (!alexId || !beaId || !app) throw new Error("Missing fixture accounts");
  const sqlitePath = path.join(dataDir, "accounts.sqlite");
  seedTeamShare(sqlitePath, { id: "mech", name: "Mechanical", ownerId: alexId, memberId: beaId, modelId, role: "edit" });
  await shareByInvitation(base, dataDir, { owner: alex, recipient: bea, modelId, email: "bea@example.test", role: "view" });
  await app.db.transfers.offer("open-offer", modelId, alexId, beaId, "none");
  const { access, consentHtml } = await signInAssistant(bea);
  expect(consentHtml).toContain("and the 1 shared with you");
  const client = await connect(access);
  try {
    const listing = () => client.callTool({ name: "bim_model_summary", arguments: { model_id: "list" } }).then(textOf);
    expect(client.getInstructions()).toContain("you can edit, shared by Alex, via Mechanical");
    expect((await listing()).match(/East plant/g)).toHaveLength(1);
    const db = new DatabaseSync(sqlitePath);
    try { db.prepare("DELETE FROM team_shares WHERE team_id = ? AND model_id = ?").run("mech", modelId); }
    finally { db.close(); }
    const changed = await listing();
    expect(changed).toContain(`East plant (model_id ${modelId}, view only, shared by Alex)`);
    expect(changed).not.toContain("Mechanical");
    expect(await app.db.transfers.respond("open-offer", beaId, "accept", 5)).toMatchObject({ state: "accepted" });
  } finally { await client.close(); }
}, 30_000);

test("two teams, an overlapping member and an invited reviewer keep their exact hosted model and history scope as grants change", async () => {
  if (!app) throw new Error("Missing test app");
  const db = app.db;
  async function person(name: string) {
    const email = `${name.toLowerCase().replaceAll(" ", "-")}@example.test`;
    const cookie = await signUp(email, name);
    const user = await db.userByEmail(email);
    if (!user) throw new Error(`Missing fixture account: ${name}`);
    return { name, email, cookie, id: user.id };
  }
  const owner = await person("Model Owner");
  const northMember = await person("North Member");
  const southMember = await person("South Member");
  const both = await person("Both Teams");
  const guest = await person("Guest Reviewer");
  const north = { id: await makeModel(owner.cookie, "North plant matrix"), name: "North plant matrix", datum: "North archive datum", added: "North after issue", version: "North issued history" };
  const south = { id: await makeModel(owner.cookie, "South plant matrix"), name: "South plant matrix", datum: "South archive datum", added: "South after issue", version: "South issued history" };
  const levelId = "matrix-datum"; // Deliberately the same element id on both models.
  const addedId = "matrix-after-issue";
  const sqlitePath = path.join(dataDir, "accounts.sqlite");
  seedTeamShare(sqlitePath, { id: "north-team", name: "North engineering", ownerId: owner.id, memberId: northMember.id, modelId: north.id, role: "edit" });
  seedTeamShare(sqlitePath, { id: "south-team", name: "South engineering", ownerId: owner.id, memberId: southMember.id, modelId: south.id, role: "view" });
  // There are no team-management forms yet. Team fixtures seed the real roster and share tables.
  const sqlite = new DatabaseSync(sqlitePath);
  try {
    const addMember = sqlite.prepare("INSERT INTO team_members(team_id, user_id, role, added_by, created_at) VALUES (?, ?, 'member', ?, ?)");
    for (const teamId of ["north-team", "south-team"]) addMember.run(teamId, both.id, owner.id, new Date().toISOString());
  } finally { sqlite.close(); }
  for (const reviewer of [both, guest]) {
    await shareByInvitation(base, dataDir, { owner: owner.cookie, recipient: reviewer.cookie, modelId: north.id, email: reviewer.email, role: "view" });
  }

  const sessions: AgentSession[] = [];
  const assistants: Client[] = [];
  async function editor(user: typeof owner, id: string) {
    const session = await AgentSession.open({
      url: `${base.replace(/^http/, "ws")}/sync`, token: "local", modelId: id,
      actor: { id: user.id, name: user.name, kind: "human" }, timeoutMs: 4_000,
      // Unlike API key attachment, this uses the same authenticated session cookie as an editor tab.
      socketFactory: (url, handlers) => {
        const ws = new WebSocket(url, { headers: { cookie: user.cookie } });
        ws.on("open", handlers.onOpen);
        ws.on("message", (data) => handlers.onMessage(data.toString()));
        ws.on("close", (_code, reason) => handlers.onClose(reason.toString()));
        ws.on("error", (error) => handlers.onClose(error.message));
        return ws;
      },
    });
    sessions.push(session);
    return session;
  }
  async function issueHistory(model: typeof north) {
    const session = await editor(owner, model.id);
    try {
      const before = await session.edit({ type: "create_level", levelId, name: model.datum, elevationMm: 3000 }, { idempotencyKey: "matrix-pinned" });
      expect(before.status).toBe("saved");
      if (before.status !== "saved") throw new Error("No saved datum");
      const saved = await session.request({ type: "version_save", name: model.version, revision: before.revision });
      expect(saved).toMatchObject({ type: "version_saved", version: { modelId: model.id, revision: before.revision, name: model.version, savedBy: owner.id } });
      if (saved.type !== "version_saved") throw new Error("No saved version");
      const after = await session.edit({ type: "create_level", levelId: addedId, name: model.added, elevationMm: 6000 }, { idempotencyKey: "matrix-after" });
      if (after.status !== "saved") throw new Error("No edit after saved version");
      expect(after.revision).toBeGreaterThan(before.revision);
      return { ...model, saved: saved.version, head: after.revision };
    } finally { session.close(); }
  }
  async function expectHistory(session: AgentSession, model: Awaited<ReturnType<typeof issueHistory>>) {
    expect(session.model()).toMatchObject({ modelId: model.id, revision: model.head, elements: { [addedId]: { name: model.added } } });
    expect(await session.request({ type: "version_list" })).toMatchObject({ type: "versions", head: model.head, versions: [model.saved] });
    expect(await session.request({ type: "state_at", revision: model.saved.revision, ids: [levelId, addedId] })).toMatchObject({
      type: "state_at_result", revision: model.saved.revision, elements: { [levelId]: { name: model.datum }, [addedId]: null },
    });
  }
  type IssuedModel = Awaited<ReturnType<typeof issueHistory>>;
  type AccessPair = readonly [ShareRole | null, ShareRole | null];
  async function expectReads(user: typeof owner, client: Client, models: readonly [IssuedModel, IssuedModel], access: AccessPair) {
    const headers = { cookie: user.cookie };
    const listing = await fetch(`${base}/models`, { headers });
    expect(listing.status).toBe(200);
    const page = await listing.text();
    const tools = textOf(await client.callTool({ name: "bim_model_summary", arguments: { model_id: "list" } }));
    for (const [i, model] of models.entries()) {
      const other = models[i === 0 ? 1 : 0];
      const response = await fetch(`${base}/api/hosted/models/${model.id}/summary`, { headers });
      const answer = await client.callTool({ name: "bim_query_elements", arguments: { model_id: model.id, ids: [levelId, addedId] } });
      const text = textOf(answer);
      const role = access[i];
      if (role) {
        expect(page).toContain(model.name);
        expect(tools).toContain(`${model.name} (model_id ${model.id}, ${role === "edit" ? "you can edit" : "view only"}, shared by ${owner.name}`);
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ revision: model.head, levels: expect.arrayContaining([model.datum, model.added]) });
        expect(answer.isError).toBeFalsy();
        expect(text).toContain(model.datum);
        expect(text).toContain(model.added);
      } else {
        expect(page).not.toContain(model.name);
        expect(tools).not.toContain(model.id);
        expect(response.status).toBe(404);
        const pageError = await response.text();
        expect(pageError).not.toContain(model.datum);
        expect(pageError).not.toContain(model.added);
        expect(answer.isError).toBe(true);
        expect(text).toContain("isn't in your account or shared with you");
        expect(text).not.toContain(model.datum);
        expect(text).not.toContain(model.added);
        await expect(editor(user, model.id)).rejects.toMatchObject({ code: "denied" });
      }
      expect(text).not.toContain(other.datum);
    }
  }

  try {
    const issued = [await issueHistory(north), await issueHistory(south)] as const;
    const reviewers = [
      { user: northMember, before: ["edit", null], after: [null, null] },
      { user: southMember, before: [null, "view"], after: [null, "view"] },
      { user: both, before: ["edit", "view"], after: ["view", "view"] },
      { user: guest, before: ["view", null], after: [null, null] },
    ] as const;
    const signedIn = [];
    for (const reviewer of reviewers) {
      const client = await connect((await signInAssistant(reviewer.user.cookie)).access);
      assistants.push(client);
      signedIn.push({ ...reviewer, client });
    }
    for (const { user, client, before } of signedIn) await expectReads(user, client, issued, before);
    const [northEditor, southEditor, bothNorth, bothSouth, guestNorth] = await Promise.all([
      editor(northMember, north.id), editor(southMember, south.id), editor(both, north.id), editor(both, south.id), editor(guest, north.id),
    ]);
    await expectHistory(northEditor, issued[0]);
    await expectHistory(guestNorth, issued[0]);
    await expectHistory(bothNorth, issued[0]);
    await expectHistory(southEditor, issued[1]);
    await expectHistory(bothSouth, issued[1]);
    expect(await guestNorth.request({ type: "version_save", name: "Not mine to save" })).toMatchObject({ type: "request_refused", reason: expect.stringContaining("not save versions") });

    const removeGuest = await post(`/models/${north.id}/share/${guest.id}/delete`, {}, owner.cookie);
    expect(removeGuest.status).toBe(200);
    expect(await removeGuest.text()).toContain("They no longer have access.");
    const shares = new DatabaseSync(sqlitePath);
    try {
      expect(shares.prepare("DELETE FROM team_shares WHERE team_id = ? AND model_id = ?").run("north-team", north.id).changes).toBe(1);
    } finally { shares.close(); }

    // Re-use the OAuth sessions. Current grants, not what the person saw at consent, govern every read.
    for (const { user, client, after } of signedIn) await expectReads(user, client, issued, after);
    await expect(guestNorth.request({ type: "version_list" })).rejects.toMatchObject({ code: "closed" });
    // Roster changes are seeded directly above. The next privileged sync request rechecks them.
    await expect(northEditor.request({ type: "state_at", revision: issued[0].saved.revision, ids: [levelId] })).rejects.toThrow("Lost the connection to the model server before it answered");
    const alternate = await editor(both, north.id);
    await expectHistory(alternate, issued[0]);
    expect(await alternate.request({ type: "version_save", name: "Team edit is gone" })).toMatchObject({ type: "request_refused", reason: expect.stringContaining("not save versions") });
    await expectHistory(southEditor, issued[1]);
    await expectHistory(bothSouth, issued[1]);
  } finally {
    for (const session of sessions) session.close();
    await Promise.all(assistants.map((client) => client.close()));
  }
}, 30_000);

test("hosted IFC placement pins Main, link, version and adjustment through approval and Update file", async () => {
  await app?.close();
  const referenceId = randomUUID(), expectedVersionId = randomUUID();
  const file = { id: expectedVersionId, fileId: randomUUID(), number: 1, bytes: 9, fragBytes: 8, originalFileName: "Entry.ifc",
    createdAt: "2026-01-01", suppliedBy: { name: "Test", organization: null } };
  const before = { x: 1, y: 2, z: 3, rotationDeg: 0 }, after = { x: -1.5, y: 0, z: 4, rotationDeg: 90 };
  let reference: IfcReference = { id: referenceId, currentVersionId: expectedVersionId, versions: [file],
    label: "Entry", disciplines: ["architecture"], contributor: null, adjustment: before, adjustedAt: null };
  let revision = 1, saves = 0, model = "";
  const fetchImpl: Fetch = async (input, init) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/rpc/web_upload_usage")) return Response.json({ quota: 1000, used: 9, reserved: 0, categories: { ifc: 9 } });
    if (url.pathname.endsWith("/web_ifc_references") && url.searchParams.get("model_id") === "eq." + model) {
      return Response.json([{ revision, data: reference }]);
    }
    if (url.pathname.endsWith("/rpc/web_save_ifc")) {
      const body = JSON.parse(String(init?.body));
      if (body.p_revision !== revision || body.p_id !== referenceId || body.p_model !== model) return Response.json(false);
      saves++;
      revision++;
      reference = body.p_data;
      return Response.json(true);
    }
    return Response.json([]);
  };
  const backend = { url: "https://example.test", secretKey: "test", fetchImpl };
  const db = webRest(backend), managed = managedFiles(backend), uploads = createUploads(db, { id: "test", managed });
  const ifc = ifcReferences(db, uploads, managed);
  app = createApp(config(Number(new URL(base).port)), {
    editor: false, storage: context => ({ ...createLocalWebStorage(context), uploads, ifc }),
  });
  await app.listen();
  const owner = await signUp("owner@example.com", "Owner");
  model = await makeModel(owner, "Entry model");
  const viewer = await signUp("viewer@example.com", "Viewer");
  const ownerId = (await app.db.userByEmail("owner@example.com"))?.id;
  const viewerId = (await app.db.userByEmail("viewer@example.com"))?.id;
  if (!ownerId || !viewerId) throw new Error("Missing synthetic accounts");
  expect(await app.db.share({ modelId: model, userId: viewerId, invitedBy: ownerId, role: "view" })).toBe(true);
  const asked: string[] = [];
  let onApprove: (() => void) | undefined;
  const client = await connect((await signInAssistant(owner)).access, "/mcp", message => {
    asked.push(message);
    onApprove?.();
    return "accept";
  });
  const reader = await connect((await signInAssistant(viewer)).access);
  try {
    const tools = (await client.listTools()).tools;
    expect(tools.length).toBeLessThanOrEqual(CORE_TOOL_BUDGET);
    for (const name of ["bim_run_script", "bim_apply_output"]) {
      const schema = tools.find(t => t.name === name)?.inputSchema;
      expect(Object.keys(schema?.properties ?? {})).toEqual(expect.arrayContaining(["script", "values", "branch"]));
      expect(JSON.stringify(schema).includes("ifc-placement")).toBe(true);
    }
    const call = async (name: string, args: Record<string, unknown>, who = client) =>
      JSON.parse(textOf(await who.callTool({ name, arguments: args })));
    const { script } = await call("bim_script_reference", { topic: "ifc-placement" });
    const target = { branch: "main", model_id: model, script };
    expect(await call("bim_check_output", target)).toMatchObject({ ok: true });
    expect(await call("bim_run_script", target, reader)).toMatchObject({ canEdit: false, references: [
      { referenceId, currentVersionId: expectedVersionId, referenceRevision: 1, adjustment: before },
    ] });
    const privateModel = await makeModel(owner, "Private entry");
    expect(await call("bim_run_script", { ...target, model_id: privateModel }, reader)).toMatchObject({ status: "refused" });
    const values = { referenceId, expectedVersionId, expectedReferenceRevision: 1, ...after };
    const preview = { ...target, values };
    for (const args of [{ ...preview, branch: "other" }, { ...preview, values: { ...values, x: 1e7 } },
      { ...preview, values: { ...values, expectedVersionId: randomUUID() } }]) {
      expect(await call("bim_run_script", args)).toMatchObject({ status: "refused" });
    }
    expect(await call("bim_run_script", preview, reader)).toMatchObject({ status: "refused" });
    const result = await call("bim_run_script", preview);
    expect(result).toMatchObject({ status: "preview", before, after });
    const { tool, args } = result.apply_with;
    expect(await call(tool, args, reader)).toMatchObject({ status: "refused" });
    expect(await call(tool, { ...args, values: { ...values, y: 3 } })).toMatchObject({ status: "refused" });
    expect(asked).toHaveLength(0);
    onApprove = () => { reference.adjustment = { ...before, x: 0 }; };
    expect(await call(tool, args)).toMatchObject({ status: "refused" });
    reference.adjustment = before;
    onApprove = () => { reference.currentVersionId = randomUUID(); };
    expect(await call(tool, args)).toMatchObject({ status: "refused" });
    reference.currentVersionId = expectedVersionId;
    onApprove = () => { revision++; };
    expect(await call(tool, args)).toMatchObject({ status: "refused" });
    expect(saves).toBe(0);
    onApprove = undefined;
    const next = await call("bim_run_script", { ...target, values: { ...values, expectedReferenceRevision: revision } });
    expect(await call(tool, next.apply_with.args)).toMatchObject({ status: "saved", referenceId, adjustment: after });
    expect(asked).toHaveLength(4);
    expect(asked[3]).toContain(referenceId);
    expect(asked[3]).toContain(JSON.stringify(after));
    expect(await call(tool, next.apply_with.args)).toMatchObject({ status: "refused" });
    expect(saves).toBe(1);
    const updated = { ...file, number: 2, id: randomUUID(), fileId: randomUUID() };
    reference = withIfcVersion(reference, referenceId, { action: "link", referenceId, label: "Entry", fileId: updated.fileId,
      discipline: "architecture" }, updated);
    expect(reference).toMatchObject({ id: referenceId, currentVersionId: updated.id, versions: [updated, file], adjustment: after });
    expect(await ifc.session(model)).toMatchObject([{ id: referenceId, ifcPlacement: placement(after) }]);
    expect(await call("bim_run_script", target, reader)).toMatchObject({ references: [
      { referenceId, currentVersionId: updated.id, adjustment: after },
    ] });

    // Revoking this assistant while the final model revision loads must still prevent the write.
    const undo = await call("bim_run_script", { ...target, values: {
      ...values, ...before, expectedVersionId: updated.id, expectedReferenceRevision: revision,
    } });
    const host = app;
    const change = ifc.change.bind(ifc);
    jest.spyOn(ifc, "change").mockImplementationOnce(async (...args) => {
      const head = host.models.headFor.bind(host.models);
      jest.spyOn(host.models, "headFor").mockImplementationOnce(async (...ids) => {
        const current = await head(...ids);
        await host.db.deleteAssistantGrantsOf(ownerId);
        return current;
      });
      return change(...args);
    });
    const revoked = await call(tool, undo.apply_with.args);
    expect(saves).toBe(1);
    expect(revoked).toMatchObject({ status: "refused", nothing_changed: true });
    expect(reference.adjustment).toEqual(after);
  } finally { await client.close(); await reader.close(); }
}, 120000);

test("hosted IFC summaries use each authorized model even during concurrent reads", async () => {
  await app?.close();
  const read = jest.fn(async (model: string, allowed: () => Promise<boolean>) => {
    if (!await allowed()) throw new Error("Access denied.");
    return { sources: [{ modelId: "link-" + model, label: "reference-" + model, elements: [] }], note: "Viewer bounds only." };
  });
  app = createApp(config(Number(new URL(base).port)), {
    editor: false,
    storage: context => ({
      ...createLocalWebStorage(context),
      ifc: { registrationEmpty: async () => false, plans: async () => ({ backgrounds: [], skipped: [] }), surfaces: read, open: async () => null, reap: async () => {}, change: async () => null,
        isCurrentSource: async () => false,
        panel: async () => { throw new Error("Unexpected panel read"); }, session: async () => [] },
    }),
  });
  await app.listen();
  const owner = await signUp("owner@example.com", "Example Owner");
  const a = await makeModel(owner, "A");
  const b = await makeModel(owner, "B");
  const other = await makeModel(await signUp("other@example.com", "Example Other"), "Other");
  const client = await connect((await signInAssistant(owner)).access);
  try {
    const summary = (model_id: string) => client.callTool({ name: "bim_model_summary", arguments: { model_id } });
    const [first, second, denied] = await Promise.all([summary(a), summary(b), summary(other)]);
    expect(textOf(first)).toContain("reference-" + a);
    expect(textOf(first)).not.toContain("reference-" + b);
    expect(textOf(second)).toContain("reference-" + b);
    expect(denied.isError).toBe(true);
    expect(read.mock.calls.map(c => c[0]).sort()).toEqual([a, b].sort());
  } finally { await client.close(); }
}, 30000);

test("a model shared view-only: the assistant reads it but can't change it, and is never asked to approve", async () => {
  const sam = await signUp("sam@example.com", "Sam Example");
  const modelId = await makeModel(sam, "Sample Warehouse");
  const pat = await signUp("pat@example.com", "Pat Example");
  await shareByInvitation(base, dataDir, { owner: sam, recipient: pat, modelId, email: "pat@example.com", role: "view" });
  const strangerModel = await makeModel(sam, "Not shared");

  const { access } = await signInAssistant(pat);
  const asked: string[] = [];
  const client = await connect(access, `/packs/${EDIT_FAMILY}/mcp`, (message) => (asked.push(message), "accept"));
  const read = await client.callTool({ name: "bim_model_summary", arguments: { model_id: modelId } });
  expect(read.isError).toBeFalsy();
  const edit = await client.callTool({ name: "bim_create_level", arguments: { project_id: HOSTED_PROJECT_ID, model_id: modelId, name: "Level 2", elevation_ft: 12 } });
  expect(textOf(edit)).toContain("view-only");
  expect(asked).toEqual([]);
  const levels = Object.values((await app?.models.head(modelId))?.elements ?? {}).filter((e) => e.kind === "level").length;
  expect(levels).toBe(1);
  const notShared = await client.callTool({ name: "bim_model_summary", arguments: { model_id: strangerModel } });
  expect(notShared.isError).toBe(true);
  expect(textOf(notShared)).toContain("isn't in your account or shared with you");
  // An assistant that was never shown the sign-in instructions can still find the person's models.
  const tools = await client.listTools();
  expect(JSON.stringify(tools.tools.find((t) => t.name === "bim_model_summary")?.inputSchema)).toContain('Pass \\"list\\"');
  const listed = await client.callTool({ name: "bim_model_summary", arguments: { model_id: "list" } });
  expect(listed.isError).toBeFalsy();
  expect(textOf(listed)).toContain(`Sample Warehouse (model_id ${modelId}, view only, shared by Sam Example)`);
  expect(textOf(listed)).not.toContain(strangerModel);
  await client.close();
}, 30_000);

test("an assistant can name itself by a client metadata address instead of registering; private addresses are never fetched", async () => {
  await app?.close();
  const clientId = "https://assistant.example/mcp-client.json";
  const fetched: string[] = [];
  const probe = createApp(config(0), { editor: false });
  await new Promise<void>((resolve) => probe.server.listen(0, "127.0.0.1", resolve));
  const address = probe.server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  await probe.close();
  app = createApp(config(address.port), {
    editor: false,
    resolveHost: async (host) => (host === "assistant.example" ? ["203.0.113.7"] : ["10.0.0.5"]),
    fetchImpl: async (url) => {
      fetched.push(url);
      return new Response(JSON.stringify({ client_id: clientId, client_name: "Metadata Assistant", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" }), { status: 200 });
    },
  });
  await app.listen();
  base = `http://127.0.0.1:${address.port}`;
  const cookie = await signUp("sam@example.com", "Sam Example");
  const params = (id: string) => new URLSearchParams({ response_type: "code", client_id: id, redirect_uri: REDIRECT, code_challenge: pkce().challenge, code_challenge_method: "S256" });
  const consent = await fetch(`${base}/oauth/authorize?${params(clientId)}`, { headers: { cookie } });
  expect(consent.status).toBe(200);
  expect(await consent.text()).toContain("Metadata Assistant");
  expect(fetched).toEqual([clientId]);
  const inside = await fetch(`${base}/oauth/authorize?${params("https://intranet.example/client.json")}`, { headers: { cookie } });
  expect(inside.status).toBe(400);
  expect(await inside.text()).toContain("private address");
  expect(fetched).toEqual([clientId]);
});

/** A confidential client: registers for a secret, the person allows, then the code (with PKCE) and the secret for tokens. */
async function signInConfidential(cookie: string, method: "client_secret_post" | "client_secret_basic"): Promise<void> {
  const registration = await fetch(`${base}/oauth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Secret Assistant", redirect_uris: [REDIRECT], token_endpoint_auth_method: method, grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }) });
  expect(registration.status).toBe(201);
  const registered = (await registration.json()) as { client_id: string; client_secret?: string; token_endpoint_auth_method: string; client_secret_expires_at?: number };
  expect(registered.token_endpoint_auth_method).toBe(method);
  expect(registered.client_secret_expires_at).toBe(0);
  const secret = registered.client_secret ?? "";
  expect(secret.length).toBeGreaterThan(30);
  const { verifier, challenge } = pkce();
  const params = new URLSearchParams({ response_type: "code", client_id: registered.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "s-2", scope: "models offline_access" });
  const consent = await fetch(`${base}/oauth/authorize?${params}`, { headers: { cookie } });
  expect(consent.status).toBe(200);
  const allow = async () => new URL((await post("/oauth/authorize", { request: params.toString(), decision: "allow" }, cookie)).headers.get("location") ?? "").searchParams.get("code") ?? "";
  const basic = (id: string, s: string) => `Basic ${Buffer.from(`${encodeURIComponent(id)}:${encodeURIComponent(s)}`).toString("base64")}`;
  const token = (form: Record<string, string>, secretUsed: string | null) => {
    const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
    const body: Record<string, string> = { ...form };
    if (secretUsed !== null && method === "client_secret_basic") headers.authorization = basic(registered.client_id, secretUsed);
    else body.client_id = registered.client_id;
    if (secretUsed !== null && method === "client_secret_post") body.client_secret = secretUsed;
    return fetch(`${base}/oauth/token`, { method: "POST", headers, body: new URLSearchParams(body).toString() });
  };
  const missing = await token({ grant_type: "authorization_code", code: await allow(), redirect_uri: REDIRECT, code_verifier: verifier }, null);
  expect(missing.status).toBe(401);
  expect(((await missing.json()) as { error: string }).error).toBe("invalid_client");
  const wrong = await token({ grant_type: "authorization_code", code: await allow(), redirect_uri: REDIRECT, code_verifier: verifier }, "mbs_not-the-secret");
  expect(wrong.status).toBe(401);
  const noPkce = await token({ grant_type: "authorization_code", code: await allow(), redirect_uri: REDIRECT, code_verifier: pkce().verifier }, secret);
  expect(noPkce.status).toBe(400);
  const ok = await token({ grant_type: "authorization_code", code: await allow(), redirect_uri: REDIRECT, code_verifier: verifier }, secret);
  expect(ok.status).toBe(200);
  const tokens = (await ok.json()) as { access_token: string; refresh_token: string };
  const refreshed = await token({ grant_type: "refresh_token", refresh_token: tokens.refresh_token }, secret);
  expect(refreshed.status).toBe(200);
  const fresh = (await refreshed.json()) as { access_token: string };
  const client = await connect(fresh.access_token);
  expect((await client.listTools()).tools.length).toBeGreaterThan(0);
  await client.close();
}

test("a confidential assistant (client_secret_post) gets a secret at registration and must send it, with PKCE, for tokens", async () => {
  await signInConfidential(await signUp("pat@example.com", "Pat Example"), "client_secret_post");
}, 30_000);

test("a confidential assistant (client_secret_basic) proves its secret with HTTP Basic", async () => {
  await signInConfidential(await signUp("lee@example.com", "Lee Example"), "client_secret_basic");
}, 30_000);

test("a metadata document that prefers private_key_jwt but supports none signs in as a public client; one without none is refused", async () => {
  await app?.close();
  const both = "https://assistant.example/oauth/client-both.json";
  const keyOnly = "https://assistant.example/oauth/client-key-only.json";
  const probe = createApp(config(0), { editor: false });
  await new Promise<void>((resolve) => probe.server.listen(0, "127.0.0.1", resolve));
  const address = probe.server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  await probe.close();
  app = createApp(config(address.port), {
    editor: false,
    resolveHost: async () => ["203.0.113.7"],
    fetchImpl: async (url) => {
      const methods = url === both ? ["none", "private_key_jwt"] : ["private_key_jwt"];
      return new Response(JSON.stringify({ client_id: url, client_name: "Key Assistant", redirect_uris: [REDIRECT], token_endpoint_auth_method: "private_key_jwt", token_endpoint_auth_methods_supported: methods, jwks_uri: "https://assistant.example/oauth/jwks.json" }), { status: 200 });
    },
  });
  await app.listen();
  base = `http://127.0.0.1:${address.port}`;
  const cookie = await signUp("kim@example.com", "Kim Example");
  const { verifier, challenge } = pkce();
  const params = new URLSearchParams({ response_type: "code", client_id: both, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", scope: "models", resource: `${base}/mcp` });
  const consent = await fetch(`${base}/oauth/authorize?${params}`, { headers: { cookie } });
  expect(consent.status).toBe(200);
  expect(await consent.text()).toContain("Key Assistant");
  const allowed = await post("/oauth/authorize", { request: params.toString(), decision: "allow" }, cookie);
  const code = new URL(allowed.headers.get("location") ?? "").searchParams.get("code") ?? "";
  const ok = await fetch(`${base}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: both, code_verifier: verifier }).toString() });
  expect(ok.status).toBe(200);
  const refused = await fetch(`${base}/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id: keyOnly, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256" })}`, { headers: { cookie } });
  expect(refused.status).toBe(400);
});

test("when a metadata address answers 403, pinned Claude and Claude Code still complete sign-in (with ephemeral loopback ports); a live document always wins once reachable", async () => {
  await app?.close();
  const claude = "https://claude.ai/oauth/mcp-oauth-client-metadata";
  const claudeCallback = "https://claude.ai/api/mcp/auth_callback";
  const claudeCode = "https://claude.ai/oauth/claude-code-client-metadata";
  let liveClaude = false;
  const probe = createApp(config(0), { editor: false });
  await new Promise<void>((resolve) => probe.server.listen(0, "127.0.0.1", resolve));
  const address = probe.server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  await probe.close();
  app = createApp(config(address.port), {
    editor: false,
    resolveHost: async () => ["203.0.113.7"],
    fetchImpl: async (url) => {
      if (liveClaude && url === claude) {
        return new Response(JSON.stringify({ client_id: claude, client_name: "Claude Live", redirect_uris: [claudeCallback], token_endpoint_auth_method: "none" }), { status: 200 });
      }
      return new Response("Forbidden", { status: 403 });
    },
  });
  await app.listen();
  base = `http://127.0.0.1:${address.port}`;
  const cookie = await signUp("sam@example.com", "Sam Example");
  const authParams = (id: string, redirect: string, challenge: string) =>
    new URLSearchParams({ response_type: "code", client_id: id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: "S256", scope: "models", resource: `${base}/mcp` });

  // Claude (hosted web/Desktop/iOS/Cowork): pinned fallback works end-to-end when claude.ai answers 403.
  const claudePkce = pkce();
  const claudeReq = authParams(claude, claudeCallback, claudePkce.challenge);
  const claudeConsent = await fetch(`${base}/oauth/authorize?${claudeReq}`, { headers: { cookie } });
  expect(claudeConsent.status).toBe(200);
  expect(await claudeConsent.text()).toContain("Let “Claude” use your models?");
  const claudeAllowed = await post("/oauth/authorize", { request: claudeReq.toString(), decision: "allow" }, cookie);
  expect(claudeAllowed.status).toBe(303);
  const claudeCodeParam = new URL(claudeAllowed.headers.get("location") ?? "").searchParams.get("code") ?? "";
  const claudeToken = await fetch(`${base}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: claudeCodeParam, redirect_uri: claudeCallback, client_id: claude, code_verifier: claudePkce.verifier, resource: `${base}/mcp` }).toString(),
  });
  expect(claudeToken.status).toBe(200);
  const claudeAccess = ((await claudeToken.json()) as { access_token: string }).access_token;
  const claudeClient = await connect(claudeAccess);
  expect((await claudeClient.listTools()).tools.length).toBeGreaterThan(0);
  await claudeClient.close();

  // Claude is still locked to its exact published callback (no arbitrary URL, no non-loopback port swap).
  const elsewhere = await fetch(`${base}/oauth/authorize?${authParams(claude, REDIRECT, pkce().challenge)}`, { headers: { cookie } });
  expect(elsewhere.status).toBe(400);
  expect(await elsewhere.text()).toContain("an address it didn&#x27;t register");
  const wrongPort = await fetch(`${base}/oauth/authorize?${authParams(claude, "https://claude.ai:8443/api/mcp/auth_callback", pkce().challenge)}`, { headers: { cookie } });
  expect(wrongPort.status).toBe(400);

  // Claude Code: pinned fallback + ephemeral loopback port matching (localhost and 127.0.0.1).
  const codePkce = pkce();
  const codeCallback = "http://localhost:3118/callback";
  const codeReq = authParams(claudeCode, codeCallback, codePkce.challenge);
  const codeConsent = await fetch(`${base}/oauth/authorize?${codeReq}`, { headers: { cookie } });
  expect(codeConsent.status).toBe(200);
  const codeHtml = await codeConsent.text();
  expect(codeHtml).toContain("Let “Claude Code” use your models?");
  expect(codeHtml).toContain("localhost:3118");
  const codeAllowed = await post("/oauth/authorize", { request: codeReq.toString(), decision: "allow" }, cookie);
  expect(codeAllowed.status).toBe(303);
  const codeBack = new URL(codeAllowed.headers.get("location") ?? "");
  expect(`${codeBack.origin}${codeBack.pathname}`).toBe(codeCallback);
  const authCode = codeBack.searchParams.get("code") ?? "";
  // Token exchange still requires the exact redirect_uri (including port) used at /oauth/authorize.
  const wrongTokenPort = await fetch(`${base}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: authCode, redirect_uri: "http://localhost:9999/callback", client_id: claudeCode, code_verifier: codePkce.verifier }).toString(),
  });
  expect(wrongTokenPort.status).toBe(400);
  const codeAllowed2 = await post("/oauth/authorize", { request: codeReq.toString(), decision: "allow" }, cookie);
  const authCode2 = new URL(codeAllowed2.headers.get("location") ?? "").searchParams.get("code") ?? "";
  const codeToken = await fetch(`${base}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: authCode2, redirect_uri: codeCallback, client_id: claudeCode, code_verifier: codePkce.verifier, resource: `${base}/mcp` }).toString(),
  });
  expect(codeToken.status).toBe(200);
  expect((await fetch(`${base}/oauth/authorize?${authParams(claudeCode, "http://127.0.0.1:54321/callback", pkce().challenge)}`, { headers: { cookie } })).status).toBe(200);
  expect((await fetch(`${base}/oauth/authorize?${authParams(claudeCode, "http://localhost:3118/other", pkce().challenge)}`, { headers: { cookie } })).status).toBe(400);
  expect((await fetch(`${base}/oauth/authorize?${authParams(claudeCode, "http://[::1]:3118/callback", pkce().challenge)}`, { headers: { cookie } })).status).toBe(400);

  // Connect page shows both assistants by name, not "An assistant".
  const connectHtml = await (await fetch(`${base}/connect`, { headers: { cookie } })).text();
  expect(connectHtml).toContain("Claude");
  expect(connectHtml).toContain("Claude Code");

  // Unknown assistants still see the real fetch error.
  const unknown = await fetch(`${base}/oauth/authorize?${authParams("https://assistant.example/mcp-client.json", REDIRECT, pkce().challenge)}`, { headers: { cookie } });
  expect(unknown.status).toBe(400);
  expect(await unknown.text()).toContain("metadata answered 403");

  // Because the pin is not persisted, a live document takes effect right away once claude.ai answers 200.
  liveClaude = true;
  const liveConsent = await fetch(`${base}/oauth/authorize?${authParams(claude, claudeCallback, pkce().challenge)}`, { headers: { cookie } });
  expect(liveConsent.status).toBe(200);
  expect(await liveConsent.text()).toContain("Let “Claude Live” use your models?");
}, 30_000);

test("the built-in CLI accepts only CLI scopes and its loopback callback", async () => {
  const db = openDb(":memory:");
  try {
    const params = new URLSearchParams({ client_id: "mutiny-cli", response_type: "code", code_challenge: pkce().challenge,
      code_challenge_method: "S256", redirect_uri: "http://127.0.0.1:43210/callback", scope: "cli:read" });
    const check = () => checkAuthorize(params, { origin: "https://example.test", families: [], db });
    expect((await check()).ok).toBe(true);
    params.set("scope", "models");
    expect(await check()).toMatchObject({ ok: false, redirect: expect.stringContaining("invalid_scope") });
    params.set("scope", "cli:read");
    params.set("redirect_uri", "https://example.test/callback");
    expect(await check()).toMatchObject({ ok: false, show: expect.any(String) });
  } finally {
    await db.close();
  }
});

test("stale cached metadata survives a failed refresh, and loopback redirect matching follows RFC 8252 + localhost", async () => {
  expect(redirectUriMatches("http://127.0.0.1/callback", "http://127.0.0.1:43210/callback")).toBe(true);
  expect(redirectUriMatches("http://[::1]/callback", "http://[::1]:43210/callback")).toBe(true);
  expect(redirectUriMatches("http://localhost/callback", "http://localhost:3118/callback")).toBe(true);
  expect(redirectUriMatches("http://localhost/callback", "http://127.0.0.1:3118/callback")).toBe(false);
  expect(redirectUriMatches("http://localhost/callback", "http://localhost:3118/callback?extra=1")).toBe(false);
  expect(redirectUriMatches("http://localhost/callback", "http://localhost:3118/callback#frag")).toBe(false);
  expect(redirectUriMatches("http://localhost/callback", "http://user@localhost:3118/callback")).toBe(false);
  expect(redirectUriMatches("https://localhost/callback", "https://localhost:3118/callback")).toBe(false);
  expect(redirectUriMatches("https://claude.ai/api/mcp/auth_callback", "https://claude.ai/api/mcp/auth_callback")).toBe(true);

  const db = openDb(":memory:");
  try {
    const clientId = "https://assistant.example/oauth/stale-client.json";
    await db.saveAssistantClient({ clientId, clientName: "Cached Assistant", redirectUris: [REDIRECT], kind: "metadata" });
    const staleDb = {
      ...db,
      async assistantClient(id: string) {
        const row = await db.assistantClient(id);
        return row ? { ...row, created_at: "2020-01-01T00:00:00.000Z" } : null;
      },
    };
    const params = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: REDIRECT, code_challenge: pkce().challenge, code_challenge_method: "S256" });
    const on403 = await checkAuthorize(params, {
      origin: "https://app.example",
      families: [],
      db: staleDb,
      resolveHost: async () => ["203.0.113.7"],
      fetchImpl: async () => new Response("Forbidden", { status: 403 }),
    });
    expect(on403.ok).toBe(true);
    if (on403.ok) expect(on403.request.client.client_name).toBe("Cached Assistant");

    const onError = await checkAuthorize(params, {
      origin: "https://app.example",
      families: [],
      db: staleDb,
      resolveHost: async () => ["203.0.113.7"],
      fetchImpl: async () => {
        throw new Error("ECONNRESET");
      },
    });
    expect(onError.ok).toBe(true);
    if (onError.ok) expect(onError.request.client.client_name).toBe("Cached Assistant");
  } finally {
    await db.close();
  }
});

test("CLI grant restricts even an owner to one read-only model and revokes immediately", async () => {
  const cookie = await signUp("sam@example.com", "Sam Example");
  const id = await makeModel(cookie, "Allowed");
  const other = await makeModel(cookie, "Private");
  const scope = `cli:read:${id}`;
  const { access, consentHtml } = await signInAssistant(cookie, undefined, scope);
  expect(consentHtml).toContain("It can’t make changes.");
  const account = () => fetch(`${base}/cli/account`, { headers: { authorization: `Bearer ${access}` } });
  expect((await fetch(`${base}/cli/snapshot?model=${other}`, { headers: { authorization: `Bearer ${access}` } })).status).toBe(403);
  expect(await (await account()).json()).toMatchObject({ scope, models: [{ id }] });
  const client = await connect(access, `/packs/${EDIT_FAMILY}/mcp`);
  try {
    const summary = (model_id: string) => client.callTool({ name: "bim_model_summary", arguments: { model_id } });
    expect((await summary(id)).isError).toBeFalsy();
    expect((await summary(other)).isError).toBe(true);
    expect((await summary("list")).isError).toBe(true);
    const edit = await client.callTool({ name: "bim_create_level", arguments: { project_id: HOSTED_PROJECT_ID, model_id: id, name: "Denied", elevation_ft: 12 } });
    expect(textOf(edit)).toContain("Outside the access");
    await fetch(`${base}/oauth/revoke`, { method: "POST", body: new URLSearchParams({ token: access }) });
    expect((await account()).status).toBe(401);
  } finally {
    await client.close();
  }
});
