/**
 * @jest-environment node
 *
 * "Your AI, your bill": the person's AI key never reaches the MutinyBIM server. A real app serves the Settings page,
 * its script and the model summary; Ask AI runs its real flow (summary from the server, answer from a recorded
 * vendor). Every request the server receives, and every call the server makes out, is checked for the key.
 */
import type { IncomingMessage } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp, type App } from "../src/app";
import type { WebConfig } from "../src/config";
import type { Fetch } from "../src/oauth";
import { askAboutModel } from "../client/ask-model";
import type { AiFetch } from "@permitzip/bim-ai";

// Windows cannot fsync a directory (EPERM), which the app does after writing a new model; the rest of the app
// suite hits the same wall there. Let that one call pass on Windows only, so this test runs everywhere.
jest.mock("node:fs/promises", () => {
  const real = jest.requireActual<typeof import("node:fs/promises")>("node:fs/promises");
  if (process.platform !== "win32") return real;
  return {
    ...real,
    open: async (...args: Parameters<typeof real.open>) => {
      const handle = await real.open(...args);
      if (!(await handle.stat()).isDirectory()) return handle;
      const sync = handle.sync.bind(handle);
      handle.sync = () => sync().catch((err: unknown) => {
        if ((err as { code?: string }).code !== "EPERM") throw err;
      });
      return handle;
    },
  };
});

const KEY = "sk-ant-api03-not-a-real-key-7f3c9e1d2b4a";

let dataDir = "";
let app: App | null = null;
let base = "";
const atServer: { method: string; url: string; headers: string; body: string }[] = [];
const outbound: string[] = [];

beforeAll(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mutinybim-ai-key-"));
  const serverFetch: Fetch = (async (input: unknown, init?: unknown) => {
    outbound.push(JSON.stringify({ input: String(input), init }));
    throw new Error("this test makes no outbound call");
  }) as unknown as Fetch;
  const config = (port: number): WebConfig => ({ port, host: "127.0.0.1", origin: `http://127.0.0.1:${port}`, dataDir, modelLimit: 3, signupOpen: true, providers: [], quote: null, secure: false });
  const probe = createApp(config(0), { editor: false });
  await new Promise<void>((resolve) => probe.server.listen(0, "127.0.0.1", resolve));
  const address = probe.server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  await probe.close();
  app = createApp(config(address.port), { editor: false, fetchImpl: serverFetch });
  // Everything the server is sent, as it arrives: the request line, every header, and the body (tapped where the
  // HTTP parser hands it over, so the app still reads it normally).
  app.server.prependListener("request", (req: IncomingMessage) => {
    const row = { method: req.method ?? "", url: req.url ?? "", headers: JSON.stringify(req.rawHeaders), body: "" };
    atServer.push(row);
    const push = req.push.bind(req);
    req.push = (chunk: unknown, encoding?: BufferEncoding) => {
      if (chunk) row.body += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
      return push(chunk, encoding);
    };
  });
  await app.listen();
  base = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await app?.close();
  await rm(dataDir, { recursive: true, force: true });
});

async function post(pathname: string, form: Record<string, string>, cookie = ""): Promise<Response> {
  return fetch(`${base}${pathname}`, { method: "POST", redirect: "manual", headers: { origin: base, cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() });
}

test("Settings and Ask AI send the key only to the AI vendor, never to this server", async () => {
  const signup = await post("/signup", { name: "Sam Example", email: "sam@example.com", password: "correct-horse" });
  const cookie = signup.headers.get("set-cookie")?.match(/mutinybim_session=[^;]+/)?.[0] ?? "";
  expect(cookie).not.toBe("");
  const made = await post("/models", { name: "Community Hall", start: "blank" }, cookie);
  const modelId = made.headers.get("location")?.match(/\/m\/([a-z0-9-]+)/)?.[1] ?? "";
  expect(modelId).not.toBe("");

  const settings = await (await fetch(`${base}/settings`, { headers: { cookie } })).text();
  expect(settings).toContain('id="ai-settings"');
  expect(settings).toContain('value="openrouter"');
  const script = await fetch(`${base}/static/settings.js`);
  expect(script.status).toBe(200);
  expect(await script.text()).toContain("mutinybim.ai.v2");

  // The page reads its own server with the cookie, exactly as the browser would.
  const pageFetch = async (url: string, init: { signal?: AbortSignal; credentials: "same-origin" }) =>
    fetch(new URL(url, base), { signal: init.signal, headers: { cookie } });
  const toVendor: { url: string; headers: Record<string, string>; body: string }[] = [];
  const vendor: AiFetch = async (url, init) => {
    toVendor.push({ url, headers: init.headers, body: init.body });
    const events = [
      { type: "message_start", message: { id: "m", model: "claude-sonnet-5-5", usage: { input_tokens: 9 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "One level, no walls yet." } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 6 } },
      { type: "message_stop" },
    ];
    const sse = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
    async function* body() { yield new TextEncoder().encode(sse); }
    return { ok: true, status: 200, headers: { get: () => null }, body: body(), text: async () => sse };
  };

  const answer = await askAboutModel(
    { provider: "anthropic", key: KEY, model: "", baseUrl: "" },
    { modelId, modelName: "Community Hall", question: "What is in this model?", fetch: vendor, pageFetch },
  );
  expect(answer).toBe("One level, no walls yet.");

  // The vendor got the key, in its header, with the summary the server gave.
  expect(toVendor).toHaveLength(1);
  const [call] = toVendor;
  if (!call) throw new Error("nothing reached the vendor");
  expect(call.url).toBe("https://api.anthropic.com/v1/messages");
  expect(call.headers["x-api-key"]).toBe(KEY);
  expect(call.body).toContain("Community Hall");

  // The server saw the summary read, and never the key: not in a path, a header or a body.
  expect(atServer.some((r) => r.method === "GET" && r.url === `/api/hosted/models/${modelId}/summary`)).toBe(true);
  for (const row of atServer) expect(JSON.stringify(row)).not.toContain(KEY);
  // Nor did the server call anyone with it.
  for (const call of outbound) expect(call).not.toContain(KEY);
});
