/**
 * @jest-environment node
 *
 * An assistant fetches its own export. The `download_url` in `exported_files`
 * takes the same bearer token as the tool server, under the same model-read
 * authorization, so an agent never has to rebuild a GLB through `ctx.report`.
 *
 * - Allowed: the exporting assistant's `models` token, a view-only reader's
 *   token, and a CLI grant naming exactly that model or copy.
 * - Refused: no credentials, another person's token, a CLI grant for another
 *   model (or for Main, on a copy's file), an unknown, expired or revoked
 *   token (never rescued by a browser cookie), and a reader whose share ended.
 * - A script's renders (PNG stills, ZIPs of frames) are not model files a
 *   token may fetch: like the other non-GLB formats they open in the
 *   signed-in browser of someone who can open the model.
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { LocalScriptRunner } from "@permitzip/bim-script-runner/local";
import { AgentSession } from "@permitzip/bim-sync";
import WebSocket from "ws";
import { shareByInvitation } from "../__fixtures__/invitation";
import { createApp, type App } from "../src/app";
import { HOSTED_PROJECT_ID } from "../src/assistant-tools";
import type { WebConfig } from "../src/config";
import { localScripts } from "../src/script-sandbox";
import { digest } from "../src/secrets";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const REDIRECT = "https://assistant.example/oauth/callback";
const scripts = localScripts(new LocalScriptRunner({ repoRoot: REPO_ROOT }));
const EXPORT = `import { defineScript } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) {
  ctx.export({ target: "glb", scope: { kind: "model" }, label: "Flythrough", fileName: "flythrough.glb" });
  ctx.export({ target: "ifc", scope: { kind: "model" }, label: "Coordination", fileName: "coordination.ifc" });
  ctx.export({ target: "obj", scope: { kind: "model" }, label: "Mesh", fileName: "mesh.obj" });
} });`;

let dataDir = "";
let app: App | null = null;
let base = "";

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mutinybim-web-bearer-files-"));
  const config = (port: number): WebConfig => ({
    port, host: "127.0.0.1", origin: `http://127.0.0.1:${port}`, dataDir, modelLimit: 5, signupOpen: true, providers: [], quote: null, secure: false,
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

async function makeModel(cookie: string, name: string, start: "blank" | "sample" = "blank"): Promise<string> {
  const response = await post("/models", { name, start }, cookie);
  const id = response.headers.get("location")?.match(/\/m\/([a-z0-9-]+)/)?.[1];
  if (!id) throw new Error("no model id");
  return id;
}

/** The person allows a new assistant (or CLI) with this scope; the code is swapped for an access token. */
async function token(cookie: string, scope = "models"): Promise<string> {
  const registered = (await (await fetch(`${base}/oauth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Test Assistant", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" }) })).json()) as { client_id: string };
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const resource = `${base}/mcp`;
  const params = new URLSearchParams({ response_type: "code", client_id: registered.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "s", scope, resource });
  const allowed = await post("/oauth/authorize", { request: params.toString(), decision: "allow" }, cookie);
  const code = new URL(allowed.headers.get("location") ?? "").searchParams.get("code") ?? "";
  const answer = await fetch(`${base}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: registered.client_id, code_verifier: verifier, resource }).toString() });
  const access = ((await answer.json()) as { access_token?: string }).access_token;
  if (!access) throw new Error(`no access token for ${scope}`);
  return access;
}

type Row = { target: string; download_url: string; download_auth?: string; sha256: string };

/** Run all formats together to verify each link gets its own download policy. */
async function exportWith(access: string, modelId: string) {
  const client = new Client({ name: "test-assistant", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", base), { requestInit: { headers: { authorization: `Bearer ${access}` } } }));
  try {
    const result = await client.callTool({ name: "bim_run_script", arguments: { project_id: HOSTED_PROJECT_ID, model_id: modelId, script: { source: EXPORT, reads: {} } } });
    const text = ((result as { content?: { text?: string }[] }).content ?? []).map((c) => c.text ?? "").join("\n");
    const body = JSON.parse(text) as { status: string; exported_files?: Row[] };
    expect(body.status).toBe("reported");
    const [file, ifc, obj] = body.exported_files ?? [];
    if (file?.target !== "glb" || ifc?.target !== "ifc" || obj?.target !== "obj") throw new Error(`unexpected exports: ${text}`);
    return { file, ifc, obj };
  } finally { await client.close(); }
}

const bearer = (url: string, access: string, cookie?: string) =>
  fetch(url, { redirect: "manual", headers: { authorization: `Bearer ${access}`, ...(cookie ? { cookie } : {}) } });

async function expectOtherFormats(owner: string, access: string, ifc: Row, obj: Row): Promise<void> {
  expect(ifc.download_auth).toContain("Authorization: Bearer");
  await expectBytes(await bearer(ifc.download_url, access), ifc.sha256, "ISO-10303-21;");
  expect(obj.download_auth).toBeUndefined();
  expect((await bearer(obj.download_url, access, owner)).status).toBe(404);
  const browser = await fetch(obj.download_url, { headers: { cookie: owner } });
  expect(browser.status).toBe(200);
  expect(createHash("sha256").update(Buffer.from(await browser.arrayBuffer())).digest("hex")).toBe(obj.sha256);
}

async function expectBytes(response: Response, sha256: string, header = "glTF"): Promise<void> {
  expect(response.status).toBe(200);
  const bytes = Buffer.from(await response.arrayBuffer());
  expect(bytes.subarray(0, header.length).toString()).toBe(header);
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(sha256);
}

test("a Main export's download takes the exporting token and refuses other people, other models and dead tokens", async () => {
  const owner = await signUp("owner@example.test", "Example Owner");
  const readerEmail = "reader@example.test";
  const reader = await signUp(readerEmail, "Example Reader");
  const stranger = await signUp("stranger@example.test", "Example Stranger");
  const modelId = await makeModel(owner, "Example Showroom");
  const otherModel = await makeModel(owner, "Example Annex");
  const ownerToken = await token(owner);

  const { file, ifc, obj } = await exportWith(ownerToken, modelId);
  expect(new URL(file.download_url).pathname).toMatch(/^\/files\/f-[0-9a-f]{32}$/);
  expect(file.download_auth).toContain("Authorization: Bearer");

  // Allowed: the token that made it, with no browser cookie at all, and a CLI grant naming this model.
  await expectBytes(await bearer(file.download_url, ownerToken), file.sha256);
  await expectBytes(await bearer(file.download_url, await token(owner, `cli:read:${modelId}`)), file.sha256);
  await expectOtherFormats(owner, ownerToken, ifc, obj);
  // A browser still downloads with its cookie; with nothing, the browser is sent to sign in.
  await expectBytes(await fetch(file.download_url, { headers: { cookie: owner } }), file.sha256);
  const anonymous = await fetch(file.download_url, { redirect: "manual" });
  expect(anonymous.status).toBe(303);
  expect(anonymous.headers.get("location")).toMatch(/^\/login\?/);

  // Refused: another person, and the owner's own grant for another model, get the missing-file answer.
  const strangerToken = await token(stranger);
  expect((await bearer(file.download_url, strangerToken)).status).toBe(404);
  expect((await fetch(file.download_url, { headers: { cookie: stranger } })).status).toBe(404);
  expect((await bearer(file.download_url, await token(owner, `cli:read:${otherModel}`))).status).toBe(404);
  expect((await bearer(file.download_url, await token(owner, `cli:files:${otherModel}`))).status).toBe(404);
  // CLI exports require a named target, even for a person with general model read access.
  expect((await bearer(file.download_url, await token(owner, "cli:read"))).status).toBe(404);
  // Model read access through the assistant cannot release printed or issued sets.
  const row = await app!.db.files.byId(new URL(file.download_url).pathname.split("/").at(-1)!);
  if (!row) throw new Error("Expected an export row");
  for (const kind of ["printed_set", "issued_set"]) {
    jest.spyOn(app!.db.files, "byId").mockResolvedValueOnce({ ...row, kind });
    expect((await bearer(file.download_url, ownerToken, owner)).status).toBe(404);
  }
  expect((await bearer(file.download_url + "/manifest", ownerToken, owner)).status).toBe(404);
  // A proxy's Basic sign-in is not a bearer: the browser's cookie still decides.
  await expectBytes(await fetch(file.download_url, { headers: { authorization: "Basic dXNlcjpwYXNz", cookie: owner } }), file.sha256);
  expect((await fetch(file.download_url, { headers: { authorization: "Basic dXNlcjpwYXNz", cookie: stranger } })).status).toBe(404);
  // A bad bearer is never rescued by the owner's own cookie.
  // HTTP trims an empty credential down to just the scheme.
  const empty = await bearer(file.download_url, "", owner);
  expect(empty.status).toBe(401);
  expect(empty.headers.get("www-authenticate")).toContain("invalid_token");
  const unknown = await bearer(file.download_url, `mba_${randomBytes(24).toString("base64url")}`, owner);
  expect(unknown.status).toBe(401);
  expect(unknown.headers.get("www-authenticate")).toContain("invalid_token");

  // A view-only reader's assistant can read the model, so it can read the file, until the share ends.
  await shareByInvitation(base, dataDir, { owner, recipient: reader, modelId, email: readerEmail, role: "view" });
  const readerToken = await token(reader);
  await expectBytes(await bearer(file.download_url, readerToken), file.sha256);
  const readerId = (await app!.db.userByEmail(readerEmail))!.id;
  expect((await post(`/models/${modelId}/share/${readerId}/delete`, {}, owner)).status).toBe(200);
  expect((await bearer(file.download_url, readerToken)).status).toBe(404);

  // An expired token, then a revoked one.
  const expiring = await token(owner);
  await expectBytes(await bearer(file.download_url, expiring), file.sha256);
  const accounts = new DatabaseSync(path.join(dataDir, "accounts.sqlite"));
  try {
    const changed = accounts.prepare("UPDATE assistant_grants SET access_expires_at = ? WHERE access_hash = ?")
      .run(new Date(Date.now() - 1_000).toISOString(), digest(expiring));
    expect(changed.changes).toBe(1);
  } finally { accounts.close(); }
  expect((await bearer(file.download_url, expiring)).status).toBe(401);
  expect((await bearer(file.download_url, expiring, owner)).status).toBe(401);
  await fetch(`${base}/oauth/revoke`, { method: "POST", body: new URLSearchParams({ token: ownerToken }) });
  expect((await bearer(file.download_url, ownerToken)).status).toBe(401);
}, 120_000);

test("a private copy's export takes a token that reaches that copy and refuses one for Main or another person", async () => {
  const email = "copy-owner@example.test";
  const owner = await signUp(email, "Copy Owner");
  const stranger = await signUp("copy-stranger@example.test", "Copy Stranger");
  const baseId = await makeModel(owner, "Example Workshop");
  const principal = (await app!.db.userByEmail(email))!;
  const main = await AgentSession.open({
    url: `${base.replace(/^http/, "ws")}/sync`, token: "local", modelId: baseId,
    actor: { id: principal.id, kind: "human", name: principal.display_name }, timeoutMs: 4000,
    socketFactory: (url, handles) => {
      const ws = new WebSocket(url, { headers: { cookie: owner } });
      ws.on("open", handles.onOpen);
      ws.on("message", (data) => handles.onMessage(data.toString()));
      ws.on("close", (_code, reason) => handles.onClose(reason.toString()));
      ws.on("error", (error) => handles.onClose(error.message));
      return ws;
    },
  });
  const made = async (name: string) => {
    const answer = await main.lineageRequest({ type: "lineage_create", name, role: "private_option" });
    if (answer.type !== "lineage_saved") throw new Error(JSON.stringify(answer));
    return answer.lineage.id;
  };
  let branchId = "", siblingId = "";
  try {
    branchId = await made("Option A");
    siblingId = await made("Option B");
  } finally { main.close(); }
  const copyId = `${baseId}~${branchId}`;
  const ownerToken = await token(owner);

  const { file, ifc, obj } = await exportWith(ownerToken, copyId);
  expect(file.download_url).toContain(`/models/${baseId}/files/copy/${branchId}/`);
  expect(file.download_auth).toContain("Authorization: Bearer");

  await expectBytes(await bearer(file.download_url, ownerToken), file.sha256);
  await expectBytes(await bearer(file.download_url, await token(owner, `cli:branch:${copyId}`)), file.sha256);
  await expectBytes(await bearer(file.download_url, await token(owner, `cli:read:${copyId}`)), file.sha256);

  await expectOtherFormats(owner, ownerToken, ifc, obj);
  // A grant for Main or for the sibling copy names a different model than this file's.
  expect((await bearer(file.download_url, await token(owner, `cli:read:${baseId}`))).status).toBe(404);
  expect((await bearer(file.download_url, await token(owner, `cli:branch:${baseId}~${siblingId}`))).status).toBe(404);
  // The same file id under the sibling copy is not there.
  expect((await bearer(file.download_url.replace(`/copy/${branchId}/`, `/copy/${siblingId}/`), ownerToken)).status).toBe(404);
  // Someone who cannot open the model, with or without a token.
  expect((await bearer(file.download_url, await token(stranger))).status).toBe(404);
  expect((await fetch(file.download_url, { headers: { cookie: stranger } })).status).toBe(404);
}, 120_000);

const RENDER = `import { defineScript, rendering, units } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) {
  rendering.renderStill(ctx, { width: 64, height: 36, samples: 1, bounces: 1, lighting: "noon", fileName: "overview.png" });
  const path = rendering.cameraPath(ctx, { name: "Orbit", keyframes: [
    { timeSec: 0, eye: [units.m(-40), units.m(-40), units.m(20)], target: [units.m(0), units.m(0), units.m(3)] },
    { timeSec: 0.5, eye: [units.m(-30), units.m(-45), units.m(18)], target: [units.m(0), units.m(0), units.m(3)] },
  ] });
  rendering.renderFlythrough(ctx, { path, width: 32, height: 18, samples: 1, bounces: 1, fps: 2, fileName: "orbit.zip" });
} });`;

test("a script's render is saved as a Render file the signed-in browser downloads and a model token can't", async () => {
  const owner = await signUp("render-owner@example.test", "Render Owner");
  const stranger = await signUp("render-stranger@example.test", "Render Stranger");
  const modelId = await makeModel(owner, "Example Pavilion", "sample");
  const ownerToken = await token(owner);
  const client = new Client({ name: "test-assistant", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", base), { requestInit: { headers: { authorization: `Bearer ${ownerToken}` } } }));
  let rows: (Row & { mime: string; file_name: string; metadata?: { render?: { quality_tier?: string; frames?: number } } })[] = [];
  try {
    const result = await client.callTool({ name: "bim_run_script", arguments: { project_id: HOSTED_PROJECT_ID, model_id: modelId, script: { source: RENDER, reads: {} } } }, undefined, { timeout: 180_000 });
    const text = ((result as { content?: { text?: string }[] }).content ?? []).map((c) => c.text ?? "").join("\n");
    const body = JSON.parse(text) as { status: string; exported_files?: typeof rows };
    expect(body.status).toBe("reported");
    rows = body.exported_files ?? [];
  } finally { await client.close(); }
  const [still, frames] = rows;
  expect([still?.target, still?.mime, still?.file_name, frames?.target, frames?.mime]).toEqual(["still", "image/png", "overview.png", "flythrough", "application/zip"]);
  expect([still?.metadata?.render?.quality_tier, frames?.metadata?.render?.frames]).toEqual(["cpu_path_traced", 2]);
  for (const row of [still!, frames!]) {
    expect(new URL(row.download_url).pathname).toMatch(/^\/files\/f-[0-9a-f]{32}$/);
    expect(row.download_auth).toBeUndefined();
    // The token that made it, even beside the owner's cookie, gets the missing-file answer.
    const status = async (answer: Promise<Response>) => { const r = await answer; await r.arrayBuffer(); return r.status; };
    expect(await status(bearer(row.download_url, ownerToken))).toBe(404);
    expect(await status(bearer(row.download_url, ownerToken, owner))).toBe(404);
    expect(await status(fetch(row.download_url, { headers: { cookie: stranger } }))).toBe(404);
    expect(await status(fetch(row.download_url, { redirect: "manual" }))).toBe(303);
  }
  const png = await fetch(still!.download_url, { headers: { cookie: owner } });
  expect([png.status, png.headers.get("content-type")]).toEqual([200, "image/png"]);
  const bytes = Buffer.from(await png.arrayBuffer());
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(still!.sha256);
  expect([bytes.subarray(1, 4).toString(), bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual(["PNG", 64, 36]);
  const zip = await fetch(frames!.download_url, { headers: { cookie: owner } });
  expect(zip.status).toBe(200);
  const zipBytes = Buffer.from(await zip.arrayBuffer());
  expect(zipBytes.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  expect(createHash("sha256").update(zipBytes).digest("hex")).toBe(frames!.sha256);
  expect(zip.headers.get("content-disposition")).toMatch(/^attachment; filename="Example-Pavilion-Orbit-rev\d+\.zip"$/);
  const stored = await app!.db.files.byId(new URL(still!.download_url).pathname.split("/").at(-1)!);
  expect(stored?.kind).toBe("export_render");
}, 180_000);
