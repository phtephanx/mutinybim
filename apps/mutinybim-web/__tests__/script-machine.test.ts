/**
 * @jest-environment node
 *
 * The hosted app's sealed scripts on a script machine of their own
 * (MUTINYBIM_WEB_SCRIPT_URL + MUTINYBIM_WEB_SCRIPT_SECRET). With them set, an
 * assistant's bim_run_script (a clash check here) runs in the box there and
 * its report comes back here as it would from this machine's box. With
 * neither set, scripts run in this machine's box as before. A half-set
 * configuration doesn't stop the server: scripts are refused in words naming
 * what to set. A script machine that can't be reached refuses in words; only
 * MUTINYBIM_WEB_SCRIPT_FALLBACK=local runs the script here instead.
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { startScriptMachine, type StartedScriptMachine } from "@permitzip/bim-mcp/script-machine";
import { DEFAULT_SETTINGS } from "@permitzip/bim-kernel";
import { SLICE_FORMAT, type DiscoveryRequest, type ModelSlice, type ScriptRunRequest, type ScriptRunResult } from "@permitzip/bim-script";
import { LocalScriptRunner } from "@permitzip/bim-script-runner/local";
import { createApp, scriptMachineFor, type App } from "../src/app";
import { HOSTED_PROJECT_ID } from "../src/assistant-tools";
import { parseScriptMachine, type WebConfig } from "../src/config";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const REDIRECT = "https://assistant.example/oauth/callback";
/** Test-only shared secret: long enough, and plainly not real. */
const SECRET = "hosted-script-machine-test-secret-".padEnd(48, "0");
const EMPTY: ModelSlice = { format: SLICE_FORMAT, version: 1, modelId: "none", revision: 0, reads: {}, selection: [], elements: {}, connections: [], settings: DEFAULT_SETTINGS, features: [], addOns: [] };
const NOTHING: ScriptRunResult = { ok: true, output: { kind: "edits", label: "Nothing", batches: [], steps: 0 }, bytes: 2, ms: 1 };
const noBox = () => {
  throw new Error("this machine's box is used only with MUTINYBIM_WEB_SCRIPT_FALLBACK=local");
};

async function closedPort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((r) => probe.listen(0, "127.0.0.1", () => r()));
  const { port } = probe.address() as { port: number };
  await new Promise<void>((r) => probe.close(() => r()));
  return port;
}

describe("the script machine's settings", () => {
  it("are off with neither address nor secret: scripts stay in this machine's box", () => {
    expect(parseScriptMachine({})).toBeNull();
    expect(scriptMachineFor({ scriptMachine: parseScriptMachine({}) }, noBox)).toBeUndefined();
  });

  it("read the address, the secret and the fallback, and apply only to sealed scripts", () => {
    const machine = parseScriptMachine({ MUTINYBIM_WEB_SCRIPT_URL: "http://mutinybim-scripts.flycast/", MUTINYBIM_WEB_SCRIPT_SECRET: SECRET });
    expect(machine).toEqual({ url: "http://mutinybim-scripts.flycast", secret: SECRET, fallback: "refuse" });
    expect(parseScriptMachine({ MUTINYBIM_WEB_SCRIPT_URL: "http://mutinybim-scripts.flycast", MUTINYBIM_WEB_SCRIPT_SECRET: SECRET, MUTINYBIM_WEB_SCRIPT_FALLBACK: "local", MUTINYBIM_BUILD: "abc123" }))
      .toEqual({ url: "http://mutinybim-scripts.flycast", secret: SECRET, fallback: "local", build: "abc123" });
    expect(scriptMachineFor({ scriptMachine: machine }, noBox)).toMatchObject({ sealed: true });
    expect(scriptMachineFor({ scriptMachine: machine, scripts: { mode: "off" } }, noBox)).toBeUndefined();
    expect(scriptMachineFor({ scriptMachine: machine, scripts: { mode: "local" } }, noBox)).toBeUndefined();
  });

  it("refuse every script in words when half set, and the server still starts", async () => {
    const cases: [NodeJS.ProcessEnv, string][] = [
      [{ MUTINYBIM_WEB_SCRIPT_URL: "http://mutinybim-scripts.flycast" }, "MUTINYBIM_WEB_SCRIPT_SECRET isn't set."],
      [{ MUTINYBIM_WEB_SCRIPT_URL: "http://mutinybim-scripts.flycast", MUTINYBIM_WEB_SCRIPT_SECRET: "short" }, "MUTINYBIM_WEB_SCRIPT_SECRET is shorter than 32 characters."],
      [{ MUTINYBIM_WEB_SCRIPT_URL: "ftp://mutinybim-scripts.flycast", MUTINYBIM_WEB_SCRIPT_SECRET: SECRET }, "MUTINYBIM_WEB_SCRIPT_URL isn't http or https."],
      [{ MUTINYBIM_WEB_SCRIPT_URL: `http://user:${SECRET}@mutinybim-scripts.flycast`, MUTINYBIM_WEB_SCRIPT_SECRET: SECRET }, "MUTINYBIM_WEB_SCRIPT_URL carries a user name or password; put the secret in MUTINYBIM_WEB_SCRIPT_SECRET."],
      [{ MUTINYBIM_WEB_SCRIPT_URL: "http://mutinybim-scripts.flycast", MUTINYBIM_WEB_SCRIPT_SECRET: SECRET, MUTINYBIM_WEB_SCRIPT_FALLBACK: "maybe" }, 'MUTINYBIM_WEB_SCRIPT_FALLBACK is "refuse" or "local", not "maybe".'],
    ];
    for (const [env, why] of cases) {
      const scriptMachine = parseScriptMachine(env);
      const words = `This server's script machine isn't set up: ${why} The script didn't run. Ask the server's operator to fix it.`;
      expect(scriptMachine).toEqual({ issue: words });
      const logged: string[] = [];
      const scripts = scriptMachineFor({ scriptMachine }, noBox, (line) => logged.push(line));
      expect(logged).toEqual([words]);
      expect(logged.join("")).not.toContain(SECRET);
      expect(await scripts!.availability()).toEqual({ ok: false, reason: words });
      expect(await scripts!.run("sam", { source: "", scriptHash: "sha256:x", values: {}, slice: EMPTY })).toMatchObject({ ok: false, code: "runner_error", message: words });
    }
    expect(parseScriptMachine({ MUTINYBIM_WEB_SCRIPT_SECRET: SECRET })).toEqual({ issue: expect.stringContaining("no MUTINYBIM_WEB_SCRIPT_URL") });
  });

  it("refuse in words when the script machine can't be reached, rather than run on the shared machine", async () => {
    const port = await closedPort();
    const lines: string[] = [];
    const scripts = scriptMachineFor({ scriptMachine: { url: `http://127.0.0.1:${port}`, secret: SECRET, fallback: "refuse" } }, noBox, (line) => lines.push(line), { wakeMs: 300 });
    expect(await scripts!.run("sam", { source: "", scriptHash: "sha256:down", values: {}, slice: EMPTY })).toMatchObject({
      ok: false,
      code: "runner_error",
      message: expect.stringContaining(`The script machine (127.0.0.1:${port}) can't be reached: ECONNREFUSED. The script didn't run.`),
    });
    expect(lines).toEqual([`script machine at 127.0.0.1:${port} unreachable (ECONNREFUSED); script refused`]);
  }, 30_000);

  it("run in this machine's box only when the operator chose MUTINYBIM_WEB_SCRIPT_FALLBACK=local", async () => {
    const port = await closedPort();
    const here: (ScriptRunRequest | DiscoveryRequest)[] = [];
    const scripts = scriptMachineFor({ scriptMachine: { url: `http://127.0.0.1:${port}`, secret: SECRET, fallback: "local" } }, () => ({ runHere: async (request) => (here.push(request), NOTHING) }), () => {}, { wakeMs: 300 });
    const request: ScriptRunRequest = { source: "", scriptHash: "sha256:here", values: {}, slice: EMPTY };
    expect(await scripts!.run("sam", request)).toEqual(NOTHING);
    expect(here).toEqual([request]);
  }, 30_000);

  it("keep one run at a time per person here, whatever machine the box is on", async () => {
    const started = await startScriptMachine({ secret: SECRET, host: "127.0.0.1", port: 0, maxRunning: 4, box: { run: async () => (await new Promise((r) => setTimeout(r, 200)), NOTHING) } });
    try {
      const scripts = scriptMachineFor({ scriptMachine: { url: started.url, secret: SECRET, fallback: "refuse" }, scripts: { mode: "sealed", maxRunning: 2 } }, noBox);
      const run = (user: string, n: number) => scripts!.run(user, { source: "", scriptHash: `sha256:${user}-${n}`, values: {}, slice: EMPTY });
      const runs = [run("sam", 1), run("sam", 2), run("sam", 3)];
      expect(await run("sam", 4)).toMatchObject({ ok: false, message: expect.stringContaining("running and waiting") });
      expect(await Promise.all(runs)).toEqual([NOTHING, NOTHING, NOTHING]);
    } finally {
      await started.close();
    }
  }, 30_000);
});

describe("an assistant's clash check on the hosted app's script machine", () => {
  const box = new LocalScriptRunner({ repoRoot: REPO_ROOT });
  let dataDir = "";
  let app: App | null = null;
  let base = "";
  let machine: StartedScriptMachine;
  let runs = 0;

  beforeAll(async () => {
    // Each run the machine finishes is one line in its log; CI has no bubblewrap, so its box is the open runner.
    machine = await startScriptMachine({ secret: SECRET, host: "127.0.0.1", port: 0, box: { run: (request) => ("discover" in request ? box.discover(request) : box.run(request)) }, log: (line) => {
      if (/^run \S+ script done in /.test(line)) runs += 1;
    } });
  });
  afterAll(async () => {
    await machine.close();
    box.dispose();
  });

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(os.tmpdir(), "mutinybim-web-script-machine-"));
    // No `scripts` option: the app's own setting decides, and the script machine is set.
    const config = (port: number): WebConfig => ({
      port, host: "127.0.0.1", origin: `http://127.0.0.1:${port}`, dataDir, modelLimit: 5, signupOpen: true, providers: [], quote: null, secure: false,
      scripts: { mode: "sealed", runnerDir: "/nowhere" },
      scriptMachine: { url: machine.url, secret: SECRET, fallback: "refuse" },
    });
    const probe = createApp(config(0), { editor: false });
    await new Promise<void>((resolve) => probe.server.listen(0, "127.0.0.1", resolve));
    const address = probe.server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    await probe.close();
    app = createApp(config(address.port), { editor: false });
    await app.listen();
    base = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    await app?.close();
    app = null;
    await rm(dataDir, { recursive: true, force: true });
  });

  async function post(pathname: string, form: Record<string, string>, cookie = ""): Promise<Response> {
    return fetch(`${base}${pathname}`, { method: "POST", redirect: "manual", headers: { origin: base, cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() });
  }

  async function signUp(email: string, name: string): Promise<string> {
    const response = await post("/signup", { name, email, password: "correct-horse" });
    const cookie = (response.headers.get("set-cookie") ?? "").match(/mutinybim_session=[^;]+/)?.[0];
    if (!cookie) throw new Error("no session cookie");
    return cookie;
  }

  async function token(cookie: string): Promise<string> {
    const registered = (await (await fetch(`${base}/oauth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Test Assistant", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" }) })).json()) as { client_id: string };
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const resource = `${base}/mcp`;
    const params = new URLSearchParams({ response_type: "code", client_id: registered.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "s", scope: "models", resource });
    const allowed = await post("/oauth/authorize", { request: params.toString(), decision: "allow" }, cookie);
    const code = new URL(allowed.headers.get("location") ?? "").searchParams.get("code") ?? "";
    const answer = await fetch(`${base}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: registered.client_id, code_verifier: verifier, resource }).toString() });
    const access = ((await answer.json()) as { access_token?: string }).access_token;
    if (!access) throw new Error("no access token");
    return access;
  }

  const CLASH_CHECK = `import { checks, defineScript } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run(ctx) {
  ctx.report("Hard clashes", checks.clashReport(ctx, { scope: "all", types: ["hard"], detail: "summary" }));
  ctx.label("Check hard clashes");
} });`;

  it("runs in the box there and reports here, changing nothing", async () => {
    const owner = await signUp("script-machine-owner@example.test", "Script Owner");
    const made = await post("/models", { name: "Example Pavilion", start: "sample" }, owner);
    const modelId = made.headers.get("location")?.match(/\/m\/([a-z0-9-]+)/)?.[1];
    if (!modelId) throw new Error("no model id");
    const client = new Client({ name: "test-assistant", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", base), { requestInit: { headers: { authorization: `Bearer ${await token(owner)}` } } }));
    try {
      const before = runs;
      const result = await client.callTool({ name: "bim_run_script", arguments: { project_id: HOSTED_PROJECT_ID, model_id: modelId, script: { source: CLASH_CHECK, reads: { all: true } } } }, undefined, { timeout: 120_000 });
      const body = JSON.parse(((result as { content?: { text?: string }[] }).content ?? []).map((c) => c.text ?? "").join("\n")) as { status: string; nothing_changed?: boolean; report?: { label: string }[] };
      expect(body).toMatchObject({ status: "reported", nothing_changed: true });
      expect(JSON.stringify(body)).toContain("Hard clashes");
      expect(runs - before).toBe(1);
    } finally {
      await client.close();
    }
  }, 180_000);
});
