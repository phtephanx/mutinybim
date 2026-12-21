/**
 * @jest-environment node
 *
 * The hosted app's renders on a render machine of their own
 * (MUTINYBIM_WEB_RENDER_URL + MUTINYBIM_WEB_RENDER_SECRET). With them set, a
 * script's `rendering.renderStill` is made there and saved here as the same
 * Render file. With neither set, renders stay on this machine as before. A
 * half-set configuration doesn't stop the server: its renders are refused in
 * words naming what to set. A render machine that can't be reached refuses
 * in words; only MUTINYBIM_WEB_RENDER_FALLBACK=local renders here instead.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { RenderJobError } from "@permitzip/bim-mcp";
import { renderServiceRenderer, startRenderService, type StartedRenderService } from "@permitzip/bim-mcp/render-service";
import { LocalScriptRunner } from "@permitzip/bim-script-runner/local";
import { createApp, renderMachineFor, type App } from "../src/app";
import { HOSTED_PROJECT_ID } from "../src/assistant-tools";
import { parseRender, type WebConfig } from "../src/config";
import { localScripts } from "../src/script-sandbox";
import { modeledPartModel } from "../../../packages/bim-mcp/testing/modeled-part";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const REDIRECT = "https://assistant.example/oauth/callback";
/** Test-only shared secret: long enough, and plainly not real. */
const SECRET = "hosted-render-test-secret-".padEnd(48, "0");

describe("the render machine's settings", () => {
  it("are off with neither address nor secret: renders stay on this machine", () => {
    expect(parseRender({})).toBeNull();
    expect(renderMachineFor({ render: parseRender({}) })).toBeUndefined();
  });

  it("read the address, the secret and the fallback, never showing the secret", () => {
    expect(parseRender({ MUTINYBIM_WEB_RENDER_URL: "http://mutinybim-render.flycast/", MUTINYBIM_WEB_RENDER_SECRET: SECRET }))
      .toEqual({ url: "http://mutinybim-render.flycast", secret: SECRET, fallback: "refuse" });
    expect(parseRender({ MUTINYBIM_WEB_RENDER_URL: "http://mutinybim-render.flycast", MUTINYBIM_WEB_RENDER_SECRET: SECRET, MUTINYBIM_WEB_RENDER_FALLBACK: "local", MUTINYBIM_BUILD: "abc123" }))
      .toEqual({ url: "http://mutinybim-render.flycast", secret: SECRET, fallback: "local", build: "abc123" });
  });

  it("refuse every render in words when half set, and the server still starts", async () => {
    const cases: [NodeJS.ProcessEnv, string][] = [
      [{ MUTINYBIM_WEB_RENDER_URL: "http://mutinybim-render.flycast" }, "MUTINYBIM_WEB_RENDER_SECRET isn't set."],
      [{ MUTINYBIM_WEB_RENDER_URL: "http://mutinybim-render.flycast", MUTINYBIM_WEB_RENDER_SECRET: "short" }, "MUTINYBIM_WEB_RENDER_SECRET is shorter than 32 characters."],
      [{ MUTINYBIM_WEB_RENDER_URL: "ftp://mutinybim-render.flycast", MUTINYBIM_WEB_RENDER_SECRET: SECRET }, "MUTINYBIM_WEB_RENDER_URL isn't http or https."],
      [{ MUTINYBIM_WEB_RENDER_URL: "http://mutinybim-render.flycast", MUTINYBIM_WEB_RENDER_SECRET: SECRET, MUTINYBIM_WEB_RENDER_FALLBACK: "maybe" }, 'MUTINYBIM_WEB_RENDER_FALLBACK is "refuse" or "local", not "maybe".'],
    ];
    for (const [env, why] of cases) {
      const render = parseRender(env);
      expect(render).toEqual({ issue: `This server's render machine isn't set up: ${why} Nothing was rendered. Ask the server's operator to fix it.` });
      const logged: string[] = [];
      const renderer = renderMachineFor({ render }, (line) => logged.push(line));
      expect(logged).toEqual([(render as { issue: string }).issue]);
      expect(logged.join("")).not.toContain(SECRET);
      await expect(renderer!({} as never, {} as never)).rejects.toThrow(new RenderJobError((render as { issue: string }).issue));
    }
    expect(parseRender({ MUTINYBIM_WEB_RENDER_SECRET: SECRET })).toEqual({ issue: expect.stringContaining("no MUTINYBIM_WEB_RENDER_URL") });
  });

  it("refuse in words when the render machine can't be reached, rather than render on the shared machine", async () => {
    const probe = createServer();
    await new Promise<void>((r) => probe.listen(0, "127.0.0.1", () => r()));
    const { port } = probe.address() as { port: number };
    await new Promise<void>((r) => probe.close(() => r()));
    const lines: string[] = [];
    // A stopped machine gets a minute to start (here 300 ms); a refused connection is retried until then.
    const renderer = renderMachineFor({ render: { url: `http://127.0.0.1:${port}`, secret: SECRET, fallback: "refuse" } }, (line) => lines.push(line), { wakeMs: 300 });
    const request = { target: "still", scope: { kind: "model" }, label: "Overview", render: { kind: "still", width: 32, height: 18, samples: 1, bounces: 1 } } as const;
    await expect(renderer!({ modelId: "m", revision: 1, elements: {}, connections: [], settings: {} } as never, request as never))
      .rejects.toThrow(`The render machine (127.0.0.1:${port}) can't be reached: ECONNREFUSED. Nothing was rendered.`);
    expect(lines).toEqual([`render machine at 127.0.0.1:${port} unreachable (ECONNREFUSED); render refused`]);
  }, 30_000);
});

describe("the render machine's own process", () => {
  let child: ChildProcess | null = null;
  const lines: string[] = [];
  afterAll(() => {
    child?.kill("SIGTERM");
  });

  it("traces modeled parts from their solids: it loads the solid geometry engine though it never opens a model", async () => {
    const probe = createServer();
    await new Promise<void>((r) => probe.listen(0, "127.0.0.1", () => r()));
    const { port } = probe.address() as { port: number };
    await new Promise<void>((r) => probe.close(() => r()));
    // The entrypoint fly.render.toml runs, as its own process: nothing else has loaded the engine in it.
    child = spawn(process.execPath, ["--import", "tsx", "apps/mutinybim-web/src/render-server.ts"], {
      cwd: REPO_ROOT,
      env: { ...process.env, MUTINYBIM_RENDER_SECRET: SECRET, MUTINYBIM_RENDER_HOST: "127.0.0.1", MUTINYBIM_RENDER_PORT: String(port), MUTINYBIM_RENDER_THREADS: "1", TSX_TSCONFIG_PATH: "apps/mutinybim-web/tsconfig.runtime.json" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const loaded = new Promise<void>((resolve, reject) => {
      const read = (chunk: Buffer) => {
        lines.push(...chunk.toString("utf8").split("\n").filter(Boolean));
        if (lines.some((l) => /solid geometry engine loaded in \d+ ms/.test(l))) resolve();
      };
      child!.stdout!.on("data", read);
      child!.stderr!.on("data", read);
      child!.once("exit", (code) => reject(new Error(`the render machine stopped (exit ${code}): ${lines.join(" | ")}`)));
    });
    await loaded;
    expect(lines.join("\n")).not.toContain(SECRET);
    const request = { target: "still", scope: { kind: "model" }, label: "Tank", render: { kind: "still", width: 48, height: 32, samples: 1, bounces: 1 } } as const;
    const made = await renderServiceRenderer({ url: `http://127.0.0.1:${port}`, secret: SECRET })(modeledPartModel(), request);
    expect(made.mime).toBe("image/png");
    expect(made.warnings.join("\n")).not.toMatch(/solid geometry engine/);
    // Its curved side, not its 12-triangle box.
    expect(made.counts.triangles).toBeGreaterThan(12);
  }, 120_000);
});

describe("a script's render on the hosted app's render machine", () => {
  const scripts = localScripts(new LocalScriptRunner({ repoRoot: REPO_ROOT }));
  let dataDir = "";
  let app: App | null = null;
  let base = "";
  let machine: StartedRenderService;
  let renders = 0;

  beforeAll(async () => {
    // Each job the machine makes is one "done" line in its log.
    machine = await startRenderService({ secret: SECRET, host: "127.0.0.1", port: 0, threads: 2, log: (line) => {
      if (/^job \S+ done in /.test(line)) renders += 1;
    } });
  });
  afterAll(() => machine.close());

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(os.tmpdir(), "mutinybim-web-render-machine-"));
    const config = (port: number): WebConfig => ({
      port, host: "127.0.0.1", origin: `http://127.0.0.1:${port}`, dataDir, modelLimit: 5, signupOpen: true, providers: [], quote: null, secure: false,
      render: { url: machine.url, secret: SECRET, fallback: "refuse" },
    });
    const probe = createApp(config(0), { editor: false, scripts });
    await new Promise<void>((resolve) => probe.server.listen(0, "127.0.0.1", resolve));
    const address = probe.server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    await probe.close();
    app = createApp(config(address.port), { editor: false, scripts });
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

  const RENDER = `import { defineScript, rendering } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) {
  rendering.renderStill(ctx, { width: 64, height: 36, samples: 1, bounces: 1, lighting: "noon", fileName: "overview.png" });
} });`;

  it("is made there and saved here as the Render file the signed-in browser downloads", async () => {
    const owner = await signUp("render-machine-owner@example.test", "Render Owner");
    const made = await post("/models", { name: "Example Pavilion", start: "sample" }, owner);
    const modelId = made.headers.get("location")?.match(/\/m\/([a-z0-9-]+)/)?.[1];
    if (!modelId) throw new Error("no model id");
    const client = new Client({ name: "test-assistant", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", base), { requestInit: { headers: { authorization: `Bearer ${await token(owner)}` } } }));
    type Row = { target: string; mime: string; file_name: string; sha256: string; download_url: string; metadata?: { render?: { quality_tier?: string; threads?: number; trace_ms?: number } } };
    let rows: Row[] = [];
    try {
      const before = renders;
      let body: { status: string; exported_files?: Row[] } = { status: "pending" };
      for (let i = 0; i < 60 && body.status === "pending"; i++) {
        const result = await client.callTool({ name: "bim_run_script", arguments: { project_id: HOSTED_PROJECT_ID, model_id: modelId, script: { source: RENDER, reads: {} } } }, undefined, { timeout: 180_000 });
        body = JSON.parse(((result as { content?: { text?: string }[] }).content ?? []).map((c) => c.text ?? "").join("\n")) as typeof body;
      }
      expect(body.status).toBe("reported");
      rows = body.exported_files ?? [];
      expect(renders - before).toBe(1);
    } finally {
      await client.close();
    }
    const [still] = rows;
    expect(still).toMatchObject({ target: "still", mime: "image/png", file_name: "overview.png", metadata: { render: { quality_tier: "cpu_path_traced", threads: 2, trace_ms: expect.any(Number) } } });
    const png = await fetch(still!.download_url, { headers: { cookie: owner } });
    expect([png.status, png.headers.get("content-type")]).toEqual([200, "image/png"]);
    const bytes = Buffer.from(await png.arrayBuffer());
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(still!.sha256);
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([64, 36]);
  }, 180_000);
});
