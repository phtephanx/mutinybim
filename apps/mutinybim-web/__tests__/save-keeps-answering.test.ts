/**
 * @jest-environment node
 *
 * A save is checked after it lands, on the same thread that answers everyone.
 * While it is checked, the health probe is still answered. A client that never
 * saw the answer (it timed out while the server was busy) sends the same apply
 * again, from the same connection or a new one, and reads the saved result:
 * the script, the save and the check do not run twice. After a restart the
 * retry is refused and nothing lands twice.
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { connect as openSocket, type Socket } from "node:net";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { LintEngine } from "@permitzip/bim-lint";
import { LocalScriptRunner } from "@permitzip/bim-script-runner/local";
import { createApp, type App } from "../src/app";
import { HOSTED_PROJECT_ID } from "../src/assistant-tools";
import type { WebConfig } from "../src/config";
import { localScripts, type HostedScripts } from "../src/script-sandbox";

const REDIRECT = "https://assistant.example/oauth/callback";
const runner = new LocalScriptRunner({ repoRoot: path.resolve(__dirname, "../../..") });
const scripts: HostedScripts = localScripts(runner);

let dataDir = "";
let port = 0;
let app: App;
let base = "";

async function start(): Promise<void> {
  const config = (p: number): WebConfig => ({ port: p, host: "127.0.0.1", origin: `http://127.0.0.1:${p}`, dataDir, modelLimit: 5, signupOpen: true, providers: [], quote: null, secure: false });
  if (!port) {
    const probe = createApp(config(0), { editor: false, scripts });
    await new Promise<void>((resolve) => probe.server.listen(0, "127.0.0.1", resolve));
    const address = probe.server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    port = address.port;
    await probe.close();
  }
  app = createApp(config(port), { editor: false, scripts });
  await app.listen();
  base = `http://127.0.0.1:${port}`;
}

async function post(pathname: string, form: Record<string, string>, cookie = ""): Promise<Response> {
  return fetch(`${base}${pathname}`, { method: "POST", redirect: "manual", headers: { origin: base, cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() });
}

async function signUp(email: string, name: string): Promise<string> {
  const response = await post("/signup", { name, email, password: "correct-horse" });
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

/** Registers "Test Assistant", the person allows it, and the code is swapped for an access token. */
async function signInAssistant(cookie: string, scope = "models"): Promise<string> {
  const registered = (await (await fetch(`${base}/oauth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Test Assistant", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" }) })).json()) as { client_id: string };
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const resource = `${base}/mcp`;
  const params = new URLSearchParams({ response_type: "code", client_id: registered.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "s", scope, resource });
  const allowed = await post("/oauth/authorize", { request: params.toString(), decision: "allow" }, cookie);
  const code = new URL(allowed.headers.get("location") ?? "").searchParams.get("code") ?? "";
  const token = await fetch(`${base}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: registered.client_id, code_verifier: verifier, resource }).toString() });
  return ((await token.json()) as { access_token: string }).access_token;
}

async function connect(access: string): Promise<Client> {
  const client = new Client({ name: "test-assistant", version: "1.0.0" }, { capabilities: { elicitation: {} } });
  client.setRequestHandler(ElicitRequestSchema, async () => ({ action: "accept", content: { approve: true } }));
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", base), { requestInit: { headers: { authorization: `Bearer ${access}` } } }));
  return client;
}

type Body = Record<string, unknown>;

async function call(client: Client, name: string, args: Body): Promise<Body> {
  const result = await client.callTool({ name, arguments: args });
  const text = ((result as { content?: { text?: string }[] }).content ?? []).map((c) => c.text ?? "").join("\n");
  return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text };
}

const addLevel = `import { defineScript } from "@permitzip/bim-script";
  export default defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run(ctx) {
    ctx.edit({ type: "create_level", levelId: "level-once", name: "Once", elevationMm: 9000 });
  } });`;

const renameLevel = `import { defineScript } from "@permitzip/bim-script";
  export default defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run(ctx) {
    ctx.edit({ type: "update_level", levelId: ctx.model.levels()[0].id, name: "Synthetic level" });
  } });`;

let cookie = "";
let token = "";
let modelId = "";

beforeAll(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mutinybim-save-answers-"));
  await start();
  cookie = await signUp("save-owner@example.test", "Save owner");
  modelId = await makeModel(cookie, "Synthetic save");
  token = await signInAssistant(cookie);
}, 180_000);
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  await app.close();
  await rm(dataDir, { recursive: true, force: true });
});

async function preview(client: Client, source: string): Promise<Body> {
  const made = await call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, branch: "main", script: { source } });
  expect(made).toMatchObject({ status: "previewed" });
  return (made.apply_with as { args: Body }).args;
}

test("the health probe is answered while a save is being checked", async () => {
  const client = await connect(token);
  const probe: Socket = await new Promise((resolve, reject) => {
    const socket: Socket = openSocket(port, "127.0.0.1", () => resolve(socket)).on("error", reject);
  });
  probe.resume();
  try {
    const args = await preview(client, renameLevel);
    const order: string[] = [];
    app.server.on("request", (req) => { if (req.url === "/healthz") order.push("healthz"); });
    const build = LintEngine.prototype.build;
    jest.spyOn(LintEngine.prototype, "build").mockImplementation(function (this: LintEngine, ...given) {
      order.push(`index ${given[0].revision}`);
      // The probe arrives while the thread is busy with this step.
      probe.write(`GET /healthz HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n\r\n`);
      return build.apply(this, given);
    });
    const saved = await call(client, "bim_apply_output", args);
    expect(saved).toMatchObject({ status: "saved", verification: { landed: { changed: 1 } } });
    // The check reads the model before the save, then after it: someone else gets a turn between the two.
    const after = order.lastIndexOf(`index ${String(saved.revision)}`);
    const before = order.lastIndexOf(`index ${Number(saved.revision) - 1}`);
    expect(before).toBeGreaterThanOrEqual(0);
    expect(after).toBeGreaterThan(before);
    expect(order.slice(before, after)).toContain("healthz");
  } finally {
    probe.destroy();
    await client.close();
  }
}, 180_000);

test("an apply sent again reads the saved result, and a restart never lands it twice", async () => {
  const client = await connect(token);
  const args = await preview(client, addLevel);
  const saved = await call(client, "bim_apply_output", args);
  expect(saved).toMatchObject({ status: "saved" });

  const run = jest.spyOn(runner, "run");
  const build = jest.spyOn(LintEngine.prototype, "build");
  expect(await call(client, "bim_apply_output", args)).toMatchObject({ status: "saved", revision: saved.revision });
  await client.close();
  const again = await connect(token);
  expect(await call(again, "bim_apply_output", args)).toMatchObject({ status: "saved", revision: saved.revision, verification: saved.verification });
  expect(run).not.toHaveBeenCalled();
  expect(build).not.toHaveBeenCalled();
  await again.close();

  await app.close();
  await start();
  // The first request can go out on a kept connection the old server closed.
  await fetch(`${base}/healthz`).catch(() => fetch(`${base}/healthz`));
  const restarted = await connect(token);
  const late = await call(restarted, "bim_apply_output", args);
  expect(late.status).not.toBe("saved");
  expect((await app.models.head(modelId)).revision).toBe(saved.revision);
  await restarted.close();
}, 180_000);
