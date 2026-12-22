/**
 * @jest-environment node
 *
 * Linked hosts (docs/LINKED-HOSTS.md) against a fake host on this computer:
 * the one extra Allow right after the first sign-in, the host's projects
 * under the person's own models with every state (listed, empty, host down,
 * reconnect, key missing), the pass kept only as ciphertext, an assistant's
 * core calls sent to the host with the host's ids (and answers in this app's
 * ids), view-only refused before asking, a change asked first, other
 * families kept off linked models, and turning it off handing the pass back.
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { toolFamily } from "@permitzip/bim-mcp";
import { createApp, type App } from "../src/app";
import { HOSTED_PROJECT_ID } from "../src/assistant-tools";
import type { WebConfig } from "../src/config";
import { readLinkKeys, type LinkKeys } from "../src/linked-hosts";

const PROJECT = "11111111-2222-4333-8444-555555555555";
const VIEW_PROJECT = "66666666-7777-4888-8999-000000000000";
const ASSISTANT_REDIRECT = "https://assistant.example/oauth/callback";
const EDIT_FAMILY = toolFamily("bim_create_level") ?? "";

// ── The fake host ────────────────────────────────────────────────────────────

interface HostCall {
  readonly tool: string;
  readonly args: Record<string, unknown>;
  readonly agentName: string | null;
  readonly authorization: string | null;
}

interface FakeHost {
  readonly url: string;
  readonly calls: HostCall[];
  readonly revoked: string[];
  listStatus: number;
  refreshStatus: number;
  tokenExchanges: number;
  subject: string | null;
  accessToken: string;
  /** What its tools answer, beside the ids they were sent. */
  answer: Record<string, unknown>;
  close(): Promise<void>;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (c: Buffer) => (raw += c.toString("utf8")));
    req.on("end", () => resolve(raw));
  });
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function startHost(): Promise<FakeHost> {
  const host: FakeHost = { url: "", calls: [], revoked: [], listStatus: 200, refreshStatus: 200, tokenExchanges: 0, subject: "host-person-1", accessToken: "pass-access-1", answer: { status: "ok" }, close: async () => undefined };
  const toolServer = (headers: IncomingMessage["headers"]) => {
    const server = new McpServer({ name: "fake-host", version: "1.0.0" });
    const record = (tool: string) => async (args: Record<string, unknown>) => {
      host.calls.push({ tool, args, agentName: typeof headers["x-linked-agent-name"] === "string" ? headers["x-linked-agent-name"] : null, authorization: typeof headers.authorization === "string" ? headers.authorization : null });
      return { content: [{ type: "text" as const, text: JSON.stringify({ ...host.answer, tool, model_id: args.model_id, project_id: args.project_id }) }] };
    };
    for (const tool of ["bim_model_summary", "bim_run_script", "bim_apply_output"]) {
      server.registerTool(tool, { inputSchema: { project_id: z.string(), model_id: z.string(), label: z.string().optional() }, annotations: {} }, record(tool) as never);
    }
    return server;
  };
  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", host.url);
      const raw = req.method === "POST" ? await readBody(req) : "";
      if (url.pathname === "/.well-known/oauth-authorization-server") return json(res, 200, { authorization_endpoint: `${host.url}/authorize`, token_endpoint: `${host.url}/token`, registration_endpoint: `${host.url}/register`, userinfo_endpoint: `${host.url}/userinfo` });
      if (url.pathname === "/register") return json(res, 201, { client_id: `client-${JSON.parse(raw).scope}` });
      if (url.pathname === "/token") return json(res, 200, { access_token: "identity-token", token_type: "Bearer" });
      if (url.pathname === "/userinfo") return json(res, 200, { sub: "host-person-1", email: "pat@example.com", name: "Pat Example" });
      if (url.pathname === "/linked/token") {
        const form = new URLSearchParams(raw);
        if (form.get("grant_type") === "refresh_token") {
          if (host.refreshStatus !== 200) return json(res, host.refreshStatus, { error: "invalid_grant", error_description: "That connection ended." });
          host.accessToken = `pass-access-${randomBytes(4).toString("hex")}`;
          return json(res, 200, { access_token: host.accessToken, refresh_token: "pass-refresh-2", expires_in: 3600, token_type: "Bearer" });
        }
        if (form.get("code") !== "models-code" || form.get("client_id") !== "client-bim:models") return json(res, 400, { error: "invalid_grant" });
        host.tokenExchanges += 1;
        return json(res, 200, { access_token: host.accessToken, refresh_token: "pass-refresh-1", expires_in: 3600, token_type: "Bearer", scope: "bim:models" });
      }
      if (url.pathname === "/linked/models") {
        if (req.headers.authorization !== `Bearer ${host.accessToken}`) return json(res, 401, { error: "reconnect" });
        if (host.listStatus !== 200) return json(res, host.listStatus, { error: "down" });
        return json(res, 200, {
          ...(host.subject === null ? {} : { subject: host.subject }),
          models: [
            { id: "site-9901", project_id: PROJECT, label: "9901 Sample Warehouse", group: "Example projects", can_edit: true, open_url: `${host.url}/models/${PROJECT}` },
            { id: "site-9902", project_id: VIEW_PROJECT, label: "9902 Sample Office", group: "Example projects", can_edit: false, open_url: "https://elsewhere.example/steal" },
          ],
        });
      }
      if (url.pathname === "/linked/revoke") {
        host.revoked.push(new URLSearchParams(raw).get("token") ?? "");
        return json(res, 200, {});
      }
      if (url.pathname === "/linked/mcp") {
        if (req.headers.authorization !== `Bearer ${host.accessToken}`) return json(res, 401, { error: "invalid_token" });
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        const mcp = toolServer(req.headers);
        res.on("close", () => {
          void transport.close();
          void mcp.close();
        });
        await mcp.connect(transport);
        return transport.handleRequest(req, res, raw ? JSON.parse(raw) : undefined);
      }
      json(res, 404, { error: "not here" });
    })().catch((err: unknown) => {
      console.error("fake host failed", err);
      if (!res.headersSent) json(res, 500, { error: String(err) });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  return Object.assign(host, {
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  });
}

// ── The app ──────────────────────────────────────────────────────────────────

let dataDir = "";
let app: App | null = null;
let base = "";
let host: FakeHost;
const KEYS = readLinkKeys({ MUTINYBIM_WEB_LINK_KEY: "k".repeat(48) });

function config(port: number): WebConfig {
  return {
    port,
    host: "127.0.0.1",
    origin: `http://127.0.0.1:${port}`,
    dataDir,
    modelLimit: 5,
    signupOpen: true,
    quote: null,
    secure: false,
    providers: [
      {
        id: "example",
        label: "Log in with Example",
        issuer: host.url,
        scope: "identity",
        models: { label: "Example projects", scope: "bim:models", list: `${host.url}/linked/models`, mcp: `${host.url}/linked/mcp`, token: `${host.url}/linked/token`, revoke: `${host.url}/linked/revoke` },
      },
    ],
  };
}

async function start(linkKeys: LinkKeys | null = KEYS): Promise<void> {
  const probe = createApp(config(0), { editor: false, linkKeys });
  await new Promise<void>((resolve) => probe.server.listen(0, "127.0.0.1", resolve));
  const address = probe.server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  await probe.close();
  app = createApp(config(address.port), { editor: false, approvalWaitMs: 3_000, linkKeys });
  await app.listen();
  base = `http://127.0.0.1:${address.port}`;
}

async function post(pathname: string, form: Record<string, string>, cookie = ""): Promise<Response> {
  return fetch(`${base}${pathname}`, { method: "POST", redirect: "manual", headers: { origin: base, cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() });
}

const page = async (pathname: string, cookie: string) => (await fetch(`${base}${pathname}`, { headers: { cookie } })).text();

function oauthBindCookie(res: Response): string {
  const cookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie") ?? ""];
  for (const header of cookies) {
    const match = header.match(/mutinybim_oauth_bind=[^;]+/);
    if (match) return match[0];
  }
  return "";
}

/** Logs in with the host, then (unless `skipModels`) allows the models pass the app offers next. */
async function signInWithHost(options: { readonly skipModels?: boolean } = {}): Promise<string> {
  const begin = await fetch(`${base}/auth/example/start?return_to=%2Fmodels`, { redirect: "manual" });
  const state = new URL(begin.headers.get("location") ?? "").searchParams.get("state") ?? "";
  const bind = oauthBindCookie(begin);
  const back = await fetch(`${base}/auth/example/callback?code=identity-code&state=${state}`, { redirect: "manual", headers: { cookie: bind } });
  expect(back.status).toBe(303);
  expect(back.headers.get("location")).toBe("/auth/example/models/offer?return_to=%2Fmodels");
  const cookie = (back.headers.get("set-cookie") ?? "").match(/mutinybim_session=[^;]+/)?.[0] ?? "";
  expect(await page("/auth/example/models/offer?return_to=%2Fmodels", cookie)).toContain("Show your Example projects too?");
  if (options.skipModels) {
    const later = await post("/auth/example/models/offer", { return_to: "/models" }, cookie);
    expect(later.headers.get("location")).toBe("/models");
    return cookie;
  }
  const allow = await fetch(`${base}/auth/example/models/start?return_to=%2Fmodels`, { redirect: "manual", headers: { cookie } });
  const authorize = new URL(allow.headers.get("location") ?? "");
  expect(authorize.origin + authorize.pathname).toBe(`${host.url}/authorize`);
  expect(authorize.searchParams.get("scope")).toBe("bim:models");
  expect(authorize.searchParams.get("redirect_uri")).toBe(`${base}/auth/example/models/callback`);
  const linkBind = oauthBindCookie(allow);
  const linked = await fetch(`${base}/auth/example/models/callback?code=models-code&state=${authorize.searchParams.get("state")}`, {
    redirect: "manual",
    headers: { cookie: [cookie, linkBind].filter(Boolean).join("; ") },
  });
  expect(linked.status).toBe(303);
  expect(linked.headers.get("location")).toBe("/models?linked_models=example");
  return cookie;
}

function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

async function assistant(cookie: string, elicit: (() => "accept" | "decline") | null): Promise<Client> {
  const registered = (await (await fetch(`${base}/oauth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Test Assistant", redirect_uris: [ASSISTANT_REDIRECT], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"] }) })).json()) as { client_id: string };
  const { verifier, challenge } = pkce();
  const resource = `${base}/mcp`;
  const params = new URLSearchParams({ response_type: "code", client_id: registered.client_id, redirect_uri: ASSISTANT_REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "s-1", scope: "models", resource });
  const allowed = await post("/oauth/authorize", { request: params.toString(), decision: "allow" }, cookie);
  const code = new URL(allowed.headers.get("location") ?? "").searchParams.get("code") ?? "";
  const tokens = (await (await fetch(`${base}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: ASSISTANT_REDIRECT, client_id: registered.client_id, code_verifier: verifier, resource }).toString() })).json()) as { access_token: string };
  const client = new Client({ name: "test-assistant", version: "1.0.0" }, elicit ? { capabilities: { elicitation: {} } } : {});
  if (elicit) {
    client.setRequestHandler(ElicitRequestSchema, async () => {
      if (elicit() === "accept") return { action: "accept", content: { approve: true } };
      // A person reading the box: a no at once would count as the box never being shown, and go to the approvals page.
      await new Promise((r) => setTimeout(r, 1_700));
      return { action: "decline" };
    });
  }
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", base), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  return client;
}

const textOf = (result: unknown): string => ((result as { content?: { text?: string }[] }).content ?? []).map((c) => c.text ?? "").join("\n");

const APPLY = { base_revision: 0, script: { source: "export default () => []", reads: {} }, output_hash: `sha256:${"a".repeat(64)}`, label: "Add Level 2", steps: 1, changes: { creates: 1, edits: 0, deletes: 0 }, approval: "ask_every_time" };

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mutinybim-web-linked-"));
  host = await startHost();
});

afterEach(async () => {
  await app?.close();
  app = null;
  await host.close();
  await rm(dataDir, { recursive: true, force: true });
});

test("right after the first sign-in: one extra Allow, then the host's projects under the person's own models", async () => {
  await start();
  const cookie = await signInWithHost();
  const models = await page("/models?linked_models=example", cookie);
  expect(models).toContain("Example projects");
  expect(models).toContain("Access and sharing are managed in Example.");
  expect(models).toContain("9901 Sample Warehouse");
  expect(models).toContain("Can edit");
  expect(models).toContain("View only");
  expect(models).toContain(`href="${host.url}/models/${PROJECT}"`);
  expect(models).toContain('target="_blank"');
  // An open address on another site is never shown as a link.
  expect(models).not.toContain("elsewhere.example");
  expect(models.indexOf("No models yet")).toBeLessThan(models.indexOf('data-testid="linked-example"'));

  // Only ciphertext is kept.
  const user = await app?.db.userByEmail("pat@example.com");
  const grant = user ? await app?.db.linkedGrant(user.id, "example") : null;
  expect(grant?.access_cipher.startsWith("lk1.")).toBe(true);
  expect(JSON.stringify(grant)).not.toContain("pass-access-1");
  expect(JSON.stringify(grant)).not.toContain("pass-refresh-1");

  // The next sign-in doesn't ask again.
  const begin = await fetch(`${base}/auth/example/start?return_to=%2Fmodels`, { redirect: "manual" });
  const state = new URL(begin.headers.get("location") ?? "").searchParams.get("state") ?? "";
  const again = await fetch(`${base}/auth/example/callback?code=identity-code&state=${state}`, { redirect: "manual", headers: { cookie: oauthBindCookie(begin) } });
  expect(again.headers.get("location")).toBe("/models");
});

test("not now, then later from My models; host down; reconnect", async () => {
  await start();
  const cookie = await signInWithHost({ skipModels: true });
  expect(await page("/models", cookie)).toContain("Show my Example projects");

  const allow = await fetch(`${base}/auth/example/models/start?return_to=%2Fmodels`, { redirect: "manual", headers: { cookie } });
  const state = new URL(allow.headers.get("location") ?? "").searchParams.get("state");
  await fetch(`${base}/auth/example/models/callback?code=models-code&state=${state}`, {
    redirect: "manual",
    headers: { cookie: [cookie, oauthBindCookie(allow)].filter(Boolean).join("; ") },
  });
  expect(await page("/models", cookie)).toContain("9901 Sample Warehouse");

  host.listStatus = 503;
  const down = await page("/models?fresh=1", cookie);
  expect(down).toContain("can&#x27;t be reached right now. Your own models are fine.");
  expect(down).toContain("Try again");

  host.listStatus = 200;
  host.accessToken = "pass-access-moved";
  host.refreshStatus = 400;
  const reconnect = await page("/models?fresh=1", cookie);
  expect(reconnect).toContain("Example needs you to reconnect.");
  expect(reconnect).toContain("Reconnect");
});

async function beginLink(cookie: string): Promise<{ readonly state: string; readonly bind: string }> {
  const started = await fetch(`${base}/auth/example/models/start?return_to=%2Fmodels`, { redirect: "manual", headers: { cookie } });
  expect(started.status).toBe(303);
  return { state: new URL(started.headers.get("location") ?? "").searchParams.get("state") ?? "", bind: oauthBindCookie(started) };
}

function finishLink(cookie: string, state: string, bind = ""): Promise<Response> {
  return fetch(`${base}/auth/example/models/callback?code=models-code&state=${encodeURIComponent(state)}`, {
    redirect: "manual",
    headers: { cookie: [cookie, bind].filter(Boolean).join("; ") },
  });
}

test("only the signed-in person who started the model link can complete it", async () => {
  await start();
  const pat = await signInWithHost({ skipModels: true });
  const started = await beginLink(pat);
  expect(started.state).not.toBe("");
  const otherAccount = await post("/signup", { name: "Riley Other", email: "riley@example.com", password: "correct-horse" });
  const otherCookie = (otherAccount.headers.get("set-cookie") ?? "").match(/mutinybim_session=[^;]+/)?.[0] ?? "";
  expect(otherCookie).not.toBe("");

  expect((await finishLink(otherCookie, started.state, started.bind)).status).toBe(400);
  expect(host.tokenExchanges).toBe(0);
  const retryStart = await beginLink(pat);
  const retry = await finishLink(pat, retryStart.state, retryStart.bind);
  expect(retry.status).toBe(303);
  expect(host.tokenExchanges).toBe(1);
});

test("a connection returned for another source account does not replace a proven pass or its aliases", async () => {
  await start();
  const cookie = await signInWithHost();
  const user = await app!.db.userByEmail("pat@example.com");
  expect(user).not.toBeNull();
  const saved = await app!.db.linkedGrant(user!.id, "example");
  expect(saved).toMatchObject({ state: "ok" });
  const aliases = await app!.db.linkedModelsOf(user!.id, "example");

  host.subject = "another-host-person";
  host.accessToken = "other-person-pass";
  const started = await beginLink(cookie);
  const refused = await finishLink(cookie, started.state, started.bind);
  expect(refused.status).toBe(502);
  expect(await refused.text()).toContain("Connect again with the same Example account.");
  expect(await app!.db.linkedGrant(user!.id, "example")).toEqual(saved);
  expect(await app!.db.linkedModelsOf(user!.id, "example")).toEqual(aliases);
});

test("a refreshed pass for another source account does not reach a linked model", async () => {
  await start();
  const cookie = await signInWithHost();
  const user = await app!.db.userByEmail("pat@example.com");
  const [linked] = await app!.db.linkedModelsOf(user!.id, "example");
  expect(linked).toBeDefined();
  const client = await assistant(cookie, null);
  try {
    host.accessToken = "pass-has-changed";
    host.subject = "another-host-person";
    const reply = await client.callTool({ name: "bim_model_summary", arguments: { model_id: linked!.alias_id } });
    expect(textOf(reply)).toContain("needs you to reconnect");
    expect(host.calls).toHaveLength(0);
    expect(await app!.db.linkedGrant(user!.id, "example")).toMatchObject({ state: "reconnect" });
  } finally { await client.close(); }
});

test("a source that omits its optional subject still works from the same signed-in account", async () => {
  await start();
  host.subject = null;
  const cookie = await signInWithHost();
  expect(await page("/models", cookie)).toContain("9901 Sample Warehouse");
});

test("an assistant works on linked models through the host, in this app's ids; view-only and other families stay out", async () => {
  await start();
  const cookie = await signInWithHost();
  await page("/models", cookie);
  const user = await app?.db.userByEmail("pat@example.com");
  const rows = user ? ((await app?.db.linkedModelsOf(user.id, "example")) ?? []) : [];
  const editable = rows.find((r) => r.can_edit)?.alias_id ?? "";
  const viewOnly = rows.find((r) => !r.can_edit)?.alias_id ?? "";
  expect(editable).toMatch(/^lk-/);

  let answer: "accept" | "decline" = "accept";
  let asked = 0;
  const client = await assistant(cookie, () => {
    asked += 1;
    return answer;
  });
  expect(client.getInstructions()).toContain(`9901 Sample Warehouse (model_id ${editable}, you can edit)`);

  const summary = await client.callTool({ name: "bim_model_summary", arguments: { model_id: editable } });
  const sent = host.calls.at(-1);
  expect(sent).toMatchObject({ tool: "bim_model_summary", agentName: "Test Assistant", args: { model_id: "site-9901", project_id: PROJECT } });
  expect(textOf(summary)).toContain(editable);
  expect(textOf(summary)).not.toContain("site-9901");
  expect(textOf(summary)).not.toContain(PROJECT);

  const before = host.calls.length;
  const refused = await client.callTool({ name: "bim_apply_output", arguments: { model_id: viewOnly, ...APPLY } });
  expect(textOf(refused)).toContain("You can only view “9902 Sample Office” in Example");
  expect(asked).toBe(0);
  expect(host.calls.length).toBe(before);

  answer = "decline";
  const declined = await client.callTool({ name: "bim_apply_output", arguments: { model_id: editable, ...APPLY } });
  expect(textOf(declined)).toContain("declined");
  expect(host.calls.length).toBe(before);

  answer = "accept";
  await client.callTool({ name: "bim_apply_output", arguments: { model_id: editable, ...APPLY } });
  expect(asked).toBe(2);
  expect(host.calls.at(-1)).toMatchObject({ tool: "bim_apply_output", args: { model_id: "site-9901", project_id: PROJECT, label: "Add Level 2" } });

  await client.callTool({ name: "bim_enable_pack", arguments: { family: EDIT_FAMILY } });
  const family = await client.callTool({ name: "bim_create_level", arguments: { project_id: HOSTED_PROJECT_ID, model_id: editable, name: "Level 3", elevation_ft: 24 } });
  expect(textOf(family)).toContain("doesn't reach Example models from here");
  await client.close();
}, 30_000);

test.each(["current", "revoked", "legacy"])("after a linked call returns, approval checks the original grant and lands at most once (%s)", async mode => {
  await start();
  const cookie = await signInWithHost();
  await page("/models", cookie);
  const user = await app?.db.userByEmail("pat@example.com");
  const editable = user ? ((await app?.db.linkedModelsOf(user.id, "example"))?.find((r) => r.can_edit)?.alias_id ?? "") : "";
  const client = await assistant(cookie, null);
  const waiting = await client.callTool({ name: "bim_apply_output", arguments: { model_id: editable, ...APPLY } });
  const id = textOf(waiting).match(/approvals\/([0-9a-f-]{36})/)?.[1] ?? "";
  expect(id).not.toBe("");
  expect(host.calls.filter((c) => c.tool === "bim_apply_output")).toHaveLength(0);
  if (mode === "revoked") await app!.db.deleteAssistantGrantsOf(user!.id);
  if (mode === "legacy") {
    const row = (await app!.db.assistantApproval(id))!;
    // Existing queued edits did not bind the grant. Do not guess from the assistant name.
    const { forward } = row.landing as { forward: unknown };
    await app!.db.updateAssistantApproval({ ...row, landing: { forward } }, "waiting");
  }
  const approved = await post(`/approvals/${id}`, { decision: "approve" }, cookie);
  expect(await approved.text()).toContain(mode === "current" ? "Approved and applied in Example." : mode === "legacy" ? "new preview" : "disconnected");
  const again = await post(`/approvals/${id}`, { decision: "approve" }, cookie);
  expect(again.status).toBeLessThan(500);
  expect(host.calls.filter((c) => c.tool === "bim_apply_output")).toHaveLength(mode === "current" ? 1 : 0);
  await client.close();
});

test.each([false, true])("a linked approval while the call waits checks the grant and tracks an unconfirmed host (revoked: %s)", async revoked => {
  await start();
  const cookie = await signInWithHost();
  await page("/models", cookie);
  const user = await app!.db.userByEmail("pat@example.com");
  const editable = (await app!.db.linkedModelsOf(user!.id, "example")).find(r => r.can_edit)!.alias_id;
  const client = await assistant(cookie, null);
  try {
    host.answer = { status: "pending", apply_id: "apply_live" };
    const call = client.callTool({ name: "bim_apply_output", arguments: { model_id: editable, ...APPLY } });
    let id: string | undefined;
    for (let i = 0; i < 40 && !id; i++) {
      await new Promise(r => setTimeout(r, 50));
      id = (await page("/approvals", cookie)).match(/ action="\/approvals\/([0-9a-f-]{36})"/)?.[1];
    }
    expect(id).toBeTruthy();
    if (revoked) await app!.db.deleteAssistantGrantsOf(user!.id);
    await post(`/approvals/${id}`, { decision: "approve" }, cookie);
    const reply = textOf(await call);
    expect(reply).toContain(revoked ? "disconnected" : "pending");
    expect(host.calls.filter(c => c.tool === "bim_apply_output")).toHaveLength(revoked ? 0 : 1);
    const shown = await page(`/approvals/${id}`, cookie);
    expect(shown).toContain(revoked ? "disconnected" : "confirmed");
    expect(shown).not.toContain("Applying it now");
  } finally { await client.close(); }
}, 30_000);

test.each([
  ["refuses it", { status: "refused", message: "The level is locked." }, "didn&#x27;t apply it: The level is locked.", true],
  ["returns a failure", { status: "failed", message: "Host refused." }, "didn&#x27;t apply it: Host refused.", true],
  ["cannot confirm delivery", { status: "refused", code: "host_unavailable" }, "hasn&#x27;t confirmed it yet", false],
  ["saved only part of it", { status: "partly_saved" }, "hasn&#x27;t confirmed it yet", false],
  ["reports an unknown result", { status: "queued_elsewhere" }, "hasn&#x27;t confirmed it yet", false],
  ["is still working on it", { status: "pending", apply_id: "apply_1" }, "hasn&#x27;t confirmed it yet", false],
])("a change approved after the call returned isn't shown as applied when the host %s", async (_what, answer, words, failed) => {
  await start();
  const cookie = await signInWithHost();
  await page("/models", cookie);
  const user = await app?.db.userByEmail("pat@example.com");
  const editable = user ? ((await app?.db.linkedModelsOf(user.id, "example"))?.find((r) => r.can_edit)?.alias_id ?? "") : "";
  const client = await assistant(cookie, null);
  const waiting = await client.callTool({ name: "bim_apply_output", arguments: { model_id: editable, ...APPLY } });
  const id = textOf(waiting).match(/approvals\/([0-9a-f-]{36})/)?.[1] ?? "";
  host.answer = answer;
  const shown = await (await post(`/approvals/${id}`, { decision: "approve" }, cookie)).text();
  expect(shown).toContain(words);
  expect(shown).not.toContain("Approved and applied");
  expect(shown.includes("Couldn&#x27;t apply")).toBe(failed);
  await client.close();
});

test("turning it off hands the pass back and takes the models away from the page and from assistants", async () => {
  await start();
  const cookie = await signInWithHost();
  await page("/models", cookie);
  const user = await app?.db.userByEmail("pat@example.com");
  const alias = user ? ((await app?.db.linkedModelsOf(user.id, "example"))?.[0]?.alias_id ?? "") : "";
  const settings = await page("/settings", cookie);
  expect(settings).toContain("Show Example projects:");
  const off = await post("/settings/linked/example/off", {}, cookie);
  expect(off.status).toBe(200);
  expect(host.revoked).toEqual(expect.arrayContaining(["pass-refresh-1", "pass-access-1"]));
  expect(await page("/models", cookie)).toContain("Show my Example projects");
  const client = await assistant(cookie, () => "accept");
  const gone = await client.callTool({ name: "bim_model_summary", arguments: { model_id: alias } });
  expect(textOf(gone)).toContain("isn't available to you any more");
  await client.close();
});

test("with no link key the feature is off and says so; the person's own models are untouched", async () => {
  await start(null);
  const begin = await fetch(`${base}/auth/example/start?return_to=%2Fmodels`, { redirect: "manual" });
  const state = new URL(begin.headers.get("location") ?? "").searchParams.get("state") ?? "";
  const back = await fetch(`${base}/auth/example/callback?code=identity-code&state=${state}`, { redirect: "manual", headers: { cookie: oauthBindCookie(begin) } });
  expect(back.headers.get("location")).toBe("/models");
  const cookie = (back.headers.get("set-cookie") ?? "").match(/mutinybim_session=[^;]+/)?.[0] ?? "";
  const models = await page("/models", cookie);
  expect(models).toContain("can&#x27;t be shown on this server yet");
  expect(models).toContain("No models yet");
});
