/**
 * @jest-environment node
 *
 * Scripts from an outside assistant over /mcp, and what survives a restart.
 *
 * - The rooftop unit recipe end to end: the assistant reads the reference
 *   (scripts ready), checks the starter part script, previews it (nothing
 *   saved) and saves its part types after the person approves in the
 *   assistant's own box.
 * - A layout script: preview changes nothing; bim_apply_output waits for the
 *   person on the approvals page and lands when they approve. A model shared
 *   view-only previews but never lands, and nobody is asked.
 * - A restart: the assistant's session carries on (with the family it turned
 *   on) and a change approved after the restart still lands.
 * - A script is sent once: the preview names it by id, and the id still lands
 *   after a restart, in a new session of the same person, and for nobody
 *   else (kept scripts live in the account database).
 *
 * The runner here is the open local one (this test runs on any computer);
 * the sealed box it runs in on the server is script-sandbox.test.ts.
 */
import { createHash, randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { toolFamily } from "@permitzip/bim-mcp";
import { KIT_EXAMPLE_SOURCES, starterScriptItems } from "@permitzip/bim-script";
import { LocalScriptRunner } from "@permitzip/bim-script-runner/local";
import { AgentSession } from "@permitzip/bim-sync";
import WebSocket from "ws";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react/pure";
import { JSDOM } from "jsdom";
import { createElement } from "react";
import { branchApprovalsOf } from "@permitzip/bim-kernel";
import { confirmAddress, shareByInvitation } from "../__fixtures__/invitation";
import { seedTeamShare } from "../__fixtures__/team-share";
import { ApprovalNotices } from "../client/ApprovalNotices";
import { createApp, type App } from "../src/app";
import { approvalStanding, type ApprovalPlanEvidence } from "../src/approval-plan";
import { webRest } from "../src/db-supabase";
import { ifcReferences } from "../src/ifc-references";
import { managedFiles } from "../src/managed-files";
import { createUploads } from "../src/uploads";
import { createLocalWebStorage } from "../src/web-storage";
import { hostedSurfaces } from "../src/ifc-surfaces";
import type { IfcReference } from "@permitzip/bim-script/model-files";
import { HOSTED_PROJECT_ID } from "../src/assistant-tools";
import type { WebConfig } from "../src/config";
import { localScripts, type HostedScripts } from "../src/script-sandbox";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const REDIRECT = "https://assistant.example/oauth/callback";
const EDIT_FAMILY = toolFamily("bim_create_level") ?? "";
const scripts: HostedScripts = localScripts(new LocalScriptRunner({ repoRoot: REPO_ROOT }));

let dataDir = "";
let port = 0;
let app: App | null = null;
let base = "";

function config(p: number): WebConfig {
  return { port: p, host: "127.0.0.1", origin: `http://127.0.0.1:${p}`, dataDir, modelLimit: 5, signupOpen: true, providers: [], quote: null, secure: false };
}

async function start(approvalWaitMs = 1_500, applyAnswerMs?: number): Promise<void> {
  if (!port) {
    const probe = createApp(config(0), { editor: false, scripts });
    await new Promise<void>((resolve) => probe.server.listen(0, "127.0.0.1", resolve));
    const address = probe.server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    port = address.port;
    await probe.close();
  }
  app = createApp(config(port), { editor: false, approvalWaitMs, scripts, ...(applyAnswerMs !== undefined ? { applyAnswerMs } : {}) });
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

async function connect(access: string, elicit?: (message: string) => "accept" | "decline" | Promise<"accept" | "decline">): Promise<Client> {
  const client = new Client({ name: "test-assistant", version: "1.0.0" }, elicit ? { capabilities: { elicitation: {} } } : {});
  if (elicit) {
    client.setRequestHandler(ElicitRequestSchema, async (request) => (await elicit(String(request.params.message)) === "accept" ? { action: "accept", content: { approve: true } } : { action: "decline" }));
  }
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", base), { requestInit: { headers: { authorization: `Bearer ${access}` } } }));
  return client;
}

type Body = Record<string, unknown>;

async function call(client: Client, name: string, args: Body): Promise<Body> {
  const result = await client.callTool({ name, arguments: args });
  const text = ((result as { content?: { text?: string }[] }).content ?? []).map((c) => c.text ?? "").join("\n");
  return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text };
}

async function waitingApproval(cookie: string): Promise<string> {
  for (let i = 0; i < 60; i += 1) {
    // The history page can still link an earlier, already approved branch creation.
    const id = (await (await fetch(`${base}/api/hosted/approvals/waiting`, { headers: { cookie } })).text()).match(/\/approvals\/([0-9a-f-]{36})"/)?.[1];
    if (id) return id;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("no approval request appeared");
}

/** #1402: the model owner's branch approval rule, set on Main. */
const APPROVALS_SCRIPT = (approvals: "each_step" | "none") => `import { defineScript, branches } from "@permitzip/bim-script";
  export default defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) { branches.setApprovals(ctx, { approvals: ${JSON.stringify(approvals)} }); } });`;

const LEVEL_SCRIPT = (id: string, name: string, mm: number) =>
  [
    'import { defineScript } from "@permitzip/bim-script";',
    "export default defineScript({",
    '  kind: "layout",',
    "  reads: { levels: true },",
    "  parameters: {},",
    "  run(ctx) {",
    `    ctx.edit({ type: "create_level", levelId: "${id}", name: "${name}", elevationMm: ${mm} });`,
    "  },",
    "});",
    "",
  ].join("\n");

/** Mount the shipped editor notice in a browser DOM. Supply only the real session cookie from this fixture's signup. */
async function approveInEditor(cookie: string, modelId: string, modelName: string, requestId: string, beforeClick: () => Promise<void>): Promise<void> {
  const dom = new JSDOM("<!doctype html><body></body>", { url: `${base}/m/${modelId}`, pretendToBeVisual: true });
  const originals = new Map<string, PropertyDescriptor | undefined>();
  const replace = (key: string, value: unknown) => {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };
  const network = globalThis.fetch;
  const answers: string[] = [];
  replace("window", dom.window);
  replace("document", dom.window.document);
  // Node's fetch has no browser cookie jar or document origin. Forward only the editor's same-origin requests.
  replace("fetch", (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (typeof input !== "string" || !input.startsWith("/") || input.startsWith("//")) return network(input, init);
    const url = new URL(input, base);
    if (url.pathname !== "/api/hosted/approvals/waiting" && url.pathname !== `/approvals/${requestId}`) throw new Error(`unexpected editor request: ${url.pathname}`);
    const headers = new Headers(init?.headers);
    headers.set("cookie", cookie);
    if (init?.method === "POST") {
      headers.set("origin", base);
      answers.push(String(init.body));
    }
    return network(url, { ...init, headers });
  });
  try {
    const onSignedOut = jest.fn();
    const ui = render(createElement(ApprovalNotices, { modelId, modelName, onSignedOut }));
    const button = await ui.findByRole("button", { name: "Approve" });
    expect(ui.getByRole("region", { name: "Waiting for your approval" }).textContent).toContain("to change this model");
    expect(ui.getByRole("link", { name: "See exactly what changes" }).getAttribute("href")).toBe(`/approvals/${requestId}`);
    await beforeClick();
    expect(answers).toEqual([]);
    fireEvent.click(button);
    // The disabled button contains a spinner while the answer is being sent. Wait for the notice itself to leave.
    await waitFor(() => expect(ui.queryByTestId("approval-notice")).toBeNull());
    expect(answers).toEqual(["decision=approve"]);
    expect(onSignedOut).not.toHaveBeenCalled();
  } finally {
    cleanup();
    // React's scheduler can still hold a setImmediate task that reads `window`.
    // Let it run while the JSDOM globals exist, or it throws after they are removed.
    for (let i = 0; i < 3; i++) await new Promise<void>((resolve) => setImmediate(resolve));
    dom.window.close();
    for (const [key, original] of originals) {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

/** Click the actual form on the approvals page and submit what the clicked button put in the form. */
async function approveOnPage(cookie: string, requestId: string): Promise<void> {
  const url = `${base}/approvals/${requestId}`;
  const html = await (await fetch(url, { headers: { cookie } })).text();
  const dom = new JSDOM(html, { url });
  try {
    const button = dom.window.document.querySelector<HTMLButtonElement>('button[value="approve"]');
    const form = button?.form;
    if (!form || !button) throw new Error("no approval form");
    expect(form.method).toBe("post");
    expect(new URL(form.action).pathname).toBe(`/approvals/${requestId}`);
    const submitted = Promise.withResolvers<Response>();
    form.addEventListener("submit", (raw) => {
      raw.preventDefault();
      const event = raw as SubmitEvent;
      const data = new dom.window.FormData(form, event.submitter);
      void post(new URL(form.action).pathname, Object.fromEntries([...data].map(([key, value]) => [key, String(value)])), cookie).then(submitted.resolve, submitted.reject);
    }, { once: true });
    button.click();
    expect((await submitted.promise).ok).toBe(true);
  } finally {
    dom.window.close();
  }
}

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mutinybim-web-scripts-"));
  port = 0;
  await start();
});

afterEach(async () => {
  await app?.close();
  app = null;
  await rm(dataDir, { recursive: true, force: true });
});

async function hostedFiles(owner: string, modelId: string) {
  const response = await fetch(`${base}/models/${modelId}/files`, { headers: { cookie: owner } });
  expect(response.status).toBe(200);
  const dom = new JSDOM(await response.text());
  try {
    return [...dom.window.document.querySelectorAll('[data-testid="model-file"] a[download]')].map((a) => a.getAttribute("href"));
  } finally {
    dom.window.close();
  }
}

test("linkedPointSamples carries only the requested host measurements through an authorized script", async () => {
  await app?.close();
  const read = jest.fn(async (model: string, allowed: () => Promise<boolean>, points?: readonly { xMm: number; yMm: number }[]) => {
    if (!await allowed()) throw new Error("Access denied.");
    const samples = points?.map(p => ({ ...p, status: "hit" as const, hits: [{
      modelId: "ref-" + model, revision: "aligned", globalId: "roof", ifcClass: "IFCROOF", zMm: [7000, 7220],
    }] }));
    return { sources: [{ modelId: "ref-" + model, label: "Synthetic", elements: [] }], samples, note: null };
  });
  app = createApp(config(port), {
    editor: false, scripts, storage: context => ({
      ...createLocalWebStorage(context),
      ifc: { registrationEmpty: async () => false, surfaces: read, open: async () => null, reap: async () => {}, change: async () => null,
        plans: async () => { throw new Error("Unexpected plan read during mesh sampling"); },
        isCurrentSource: async () => { throw new Error("Unexpected source download"); },
        panel: async () => { throw new Error("Unexpected panel read"); }, session: async () => [] },
    }),
  });
  await app.listen();
  const owner = await signUp("owner@example.com", "Owner");
  const allowed = await makeModel(owner, "Mine");
  const denied = await makeModel(await signUp("other@example.com", "Other"), "Other");
  const client = await connect(await signInAssistant(owner));
  try {
    const source = [
      'import { defineScript } from "@permitzip/bim-script";',
      'export default defineScript({ kind: "report", reads: { linkedPoints: [{ xMm: 100, yMm: -200 }] }, parameters: {},',
      '  run(ctx) { ctx.report("mesh", ctx.model.linkedPointSamples()); } });',
    ].join("\n");
    const run = (model_id: string) => call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id, script: { source } });
    const report = await run(allowed);
    expect(report).toMatchObject({ status: "reported", report: [{ label: "mesh", value: [
      { xMm: 100, yMm: -200, status: "hit", hits: [{ modelId: "ref-" + allowed, globalId: "roof", zMm: [7000, 7220] }] },
    ] }] });
    expect((await run(denied)).report).toBeUndefined();
    expect(read.mock.calls.map(c => c[0])).toEqual([allowed]);
  } finally { await client.close(); }
}, 120000);

test("authenticated action review binds allowed levels and native writes to the separately downloaded saved IFC", async () => {
  const owner = await signUp("author@example.com", "Example Author");
  const editor = await signUp("editor@example.com", "Example Editor");
  const modelId = await makeModel(owner, "Action review");
  await shareByInvitation(base, dataDir, { owner, recipient: editor, modelId, email: "editor@example.com", role: "edit" });
  const access = await signInAssistant(owner);
  const client = await connect(access);
  const other = await connect(await signInAssistant(editor));
  try {
    const target = { project_id: HOSTED_PROJECT_ID, model_id: modelId };
    const before = (await app?.models.head(modelId))!;
    const levels = Object.values(before.elements).filter((e) => e.kind === "level").map((e) => e.id).sort();
    const reviewed = "ctx.reviewActions();";
    const readLevels = 'ctx.report("Allowed levels", ctx.model.levels().map((level) => level.id).sort());';
    const source = LEVEL_SCRIPT("reviewed-level", "Approved storey", 4000).replace("ctx.edit(", [
      reviewed, readLevels,
      'ctx.export({ target: "ifc", scope: { kind: "model" }, label: "Excluded", fileName: "excluded.ifc" });',
      "ctx.edit(",
    ].join("\n"));
    const script = { source, reads: { levels: true } };
    const reference = await call(client, "bim_script_reference", { search: "reviewActions" });
    expect(reference.hits).toContainEqual(expect.objectContaining({ kind: "function", name: "ctx.reviewActions" }));
    const checked = await call(client, "bim_check_output", { script });
    expect(checked).toMatchObject({ status: "ok" });
    const preview = await call(client, "bim_run_script", { ...target, script: { id: checked.script_id } });
    expect(preview).toMatchObject({
      status: "previewed", report: [{ label: "Allowed levels", value: levels }],
      action_receipt: {
        status: "staged",
        input: { base_revision: before.revision, declared_reads: script.reads, allowed_slice_hash: expect.stringMatching(/^sha256:[a-f0-9]{64}$/) },
        proposed: { model: { records: { ids: ["reviewed-level"] } }, files: [{ file_name: "excluded.ifc", status: "excluded" }] },
      },
    });
    const args = (preview.apply_with as { args: Body }).args;
    const receipt = preview.action_receipt as Body;
    expect(receipt.id).toEqual(expect.stringMatching(/^sha256:[a-f0-9]{64}$/));
    expect(args.action_receipt_id).toBe(receipt.id);
    const pending = await call(client, "bim_apply_output", args);
    const unattempted = { id: receipt.id, status: "unattempted", actual: { model: "unattempted", file_writes: [] } };
    expect(pending).toMatchObject({ status: "not_approved", action_receipt: unattempted });
    expect((pending.action_receipt as Body).actual).not.toHaveProperty("writes");
    expect(await app?.models.head(modelId)).toEqual(before);
    expect(await hostedFiles(owner, modelId)).toEqual([]);
    const ownerApproval = await waitingApproval(owner);
    await approveOnPage(owner, ownerApproval);

    // The owner's kept script is private. The editor needs a separate approval even with a valid preview.
    expect(await call(other, "bim_apply_output", args)).toMatchObject({ status: "refused", nothing_changed: true });
    expect(await app?.models.head(modelId)).toEqual(before);
    expect(await hostedFiles(owner, modelId)).toEqual([]);

    const editorPreview = await call(other, "bim_run_script", { ...target, script });
    expect(editorPreview).toMatchObject({
      status: "previewed", action_receipt: { status: "staged", input: { base_revision: before.revision }, proposed: receipt.proposed },
    });
    const editorArgs = (editorPreview.apply_with as { args: Body }).args;
    const editorPending = await call(other, "bim_apply_output", editorArgs);
    expect(editorPending).toMatchObject({
      status: "not_approved", nothing_changed: true,
      action_receipt: { ...unattempted, id: (editorPreview.action_receipt as Body).id },
    });
    const editorApproval = await waitingApproval(editor);
    expect(editorApproval).not.toBe(ownerApproval);
    expect(editorPending.message).toContain(`/approvals/${editorApproval}`);
    expect((await post(`/approvals/${editorApproval}`, { decision: "decline" }, editor)).status).toBe(200);
    expect(await app?.models.head(modelId)).toEqual(before);
    expect(await hostedFiles(owner, modelId)).toEqual([]);

    // Even identical edits cannot borrow approval from a different source.
    const changed = { ...script, source: source.replace(reviewed, reviewed + " /* changed */") };
    const refused = await call(client, "bim_apply_output", { ...args, script: changed });
    expect(refused).toMatchObject({ status: "stale_preview", nothing_changed: true, action_receipt: unattempted });
    expect(await app?.models.head(modelId)).toEqual(before);
    expect(await hostedFiles(owner, modelId)).toEqual([]);

    const saved = await call(client, "bim_apply_output", args);
    const revision = before.revision + 1;
    expect(saved).toMatchObject({ status: "saved", revision, action_receipt: {
      id: receipt.id, input: receipt.input, status: "applied", actual: {
        model: "applied", committed_revision: revision, writes_status: "observed", file_writes: [],
        writes: { updated: { ids: ["reviewed-level"] }, removed: { ids: [] } },
      },
    } });
    expect((await app?.models.head(modelId))?.elements["reviewed-level"]).toMatchObject({ name: "Approved storey" });
    expect(await hostedFiles(owner, modelId)).toEqual([]);

    // A fresh authenticated read can export the committed model. The excluded request stays excluded.
    const fresh = await connect(access);
    try {
      const read = { reads: script.reads, source: `import { defineScript } from "@permitzip/bim-script";
        export default defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run(ctx) {
          ${readLevels}
          ctx.export({ target: "ifc", scope: { kind: "model" }, label: "Saved level", fileName: "saved.ifc" });
        } });` };
      expect(await call(fresh, "bim_check_output", { script: read })).toMatchObject({ status: "ok" });
      const report = await call(fresh, "bim_run_script", { ...target, script: read });
      expect(report).toMatchObject({
        status: "reported", report: [{ value: [...levels, "reviewed-level"].sort() }],
        exported_files: [{ target: "ifc", revision }],
      });
      const [file] = report.exported_files as [{ download_url: string; sha256: string }];
      const download = await fetch(file.download_url, { headers: { cookie: owner } });
      expect(download.status).toBe(200);
      const bytes = Buffer.from(await download.arrayBuffer());
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(file.sha256);
      expect(bytes.toString()).toContain("Approved storey");
      expect(await hostedFiles(owner, modelId)).toEqual([new URL(file.download_url).pathname]);
      expect((await app?.models.head(modelId))?.revision).toBe(revision);
    } finally {
      await fresh.close();
    }
  } finally {
    await other.close();
    await client.close();
  }
}, 120_000);

test("the hosted files list and downloads stay empty until the exact export-bearing edit is approved and saved", async () => {
  const owner = await signUp("author@example.com", "Example Author");
  const unintended = await signUp("other@example.com", "Other User");
  const modelId = await makeModel(owner, "Example Export Model");
  const client = await connect(await signInAssistant(owner));
  const other = await connect(await signInAssistant(unintended));
  try {
    const savedHead = () => app?.models.head(modelId);
    const listFiles = () => hostedFiles(owner, modelId);
    const before = (await savedHead())!;
    const source = KIT_EXAMPLE_SOURCES["export-3d-object"]!;
    const preview = (scriptSource: string) => call(client, "bim_run_script", {
      project_id: HOSTED_PROJECT_ID, model_id: modelId, script: { source: scriptSource, reads: { levels: true } },
    });
    const original = await preview(source);
    expect(original).toMatchObject({
      status: "previewed", approval: "ask_every_time",
      export_manifest: { destination: { model_id: modelId }, status: "pending_approval" },
    });
    expect(original.exported_files).toBeUndefined();
    expect(await listFiles()).toEqual([]);
    const originalArgs = (original.apply_with as { args: Body }).args;
    expect(await call(other, "bim_apply_output", originalArgs)).not.toMatchObject({ status: "saved" });
    const request = call(client, "bim_apply_output", originalArgs);
    void request.catch(() => {});
    const id = await waitingApproval(owner);
    expect(await request).toMatchObject({ status: "not_approved" });
    expect(await savedHead()).toEqual(before);
    expect(await listFiles()).toEqual([]);
    expect((await post(`/approvals/${id}`, { decision: "approve" }, unintended)).ok).toBe(false);
    const card = await (await fetch(`${base}/approvals/${id}`, { headers: { cookie: owner } })).text();
    expect(card).toContain("AHU-1.glb");
    await approveOnPage(owner, id);
    const changed = await preview(source.replace('"AHU-1.glb"', '"other-destination.glb"'));
    expect(changed.label).toBe(original.label);
    expect(changed.changes).toEqual(original.changes);
    const changedArgs = (changed.apply_with as { args: Body }).args;
    expect(await call(client, "bim_apply_output", changedArgs)).toMatchObject({ status: "not_approved" });
    expect(await savedHead()).toEqual(before);
    expect(await listFiles()).toEqual([]);
    const saved = await call(client, "bim_apply_output", originalArgs);
    expect(saved).toMatchObject({ status: "saved", revision: before.revision + 1 });
    const rows = saved.exported_files as { download_url: string; target: string; revision: number; sha256: string }[];
    expect(rows).toHaveLength(3);
    const glb = rows.find((row) => row.target === "glb")!;
    expect(glb.revision).toBe((await savedHead())?.revision);
    const bytes = Buffer.from(await (await fetch(glb.download_url, { headers: { cookie: owner } })).arrayBuffer());
    expect(bytes.subarray(0, 4).toString()).toBe("glTF");
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(glb.sha256);
    expect((await fetch(glb.download_url, { headers: { cookie: unintended } })).ok).toBe(false);
    const after = await listFiles();
    expect(after.sort()).toEqual(rows.map((row) => new URL(row.download_url).pathname).sort());
    expect(await call(client, "bim_apply_output", originalArgs)).not.toMatchObject({ status: "saved" });
    expect((await listFiles()).sort()).toEqual(after);
    const readOnly = `import { defineScript } from "@permitzip/bim-script";
      export default defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) {
        ctx.export({ target: "glb", scope: { kind: "model" }, label: "Saved model", fileName: "read-only.glb" });
      } });`;
    const report = await call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, script: { source: readOnly, reads: {} } });
    expect(report).toMatchObject({ status: "reported", exported_files: [expect.objectContaining({ revision: glb.revision })] });
    expect(report.apply_with).toBeUndefined();
    expect(await listFiles()).toHaveLength(4);
    expect((await savedHead())?.revision).toBe(glb.revision);
  } finally {
    await other.close();
    await client.close();
  }
}, 120_000);

test("revoking a shared editor after approval blocks the exact pending export and its retry", async () => {
  const owner = await signUp("owner@studio.example", "Studio Owner");
  const email = "author@consultant.example";
  const editor = await signUp(email, "Consultant");
  const modelId = await makeModel(owner, "Review Coordination");
  await shareByInvitation(base, dataDir, { owner, recipient: editor, modelId, email, role: "edit" });
  const user = await app!.db.userByEmail(email);
  if (!user) throw new Error("Missing invited editor");
  const before = await app!.models.head(modelId);
  const target = { project_id: HOSTED_PROJECT_ID, model_id: modelId };
  const client = await connect(await signInAssistant(editor));
  try {
    const script = { source: KIT_EXAMPLE_SOURCES["export-3d-object"]!, reads: { levels: true } };
    const preview = await call(client, "bim_run_script", { ...target, script });
    expect(preview).toMatchObject({
      status: "previewed", export_manifest: { destination: { model_id: modelId }, status: "pending_approval" },
    });
    const args = (preview.apply_with as { args: Body }).args;
    const pending = call(client, "bim_apply_output", args);
    void pending.catch(() => {});
    const approvalId = await waitingApproval(editor);
    expect(await pending).toMatchObject({ status: "not_approved" });
    await approveOnPage(editor, approvalId);
    expect(await app!.models.head(modelId)).toEqual(before);
    expect(await app!.db.files.of(modelId)).toEqual([]);

    const removed = await post(`/models/${modelId}/share/${user.id}/delete`, {}, owner);
    expect(removed.status).toBe(200);
    expect(await removed.text()).toContain("They no longer have access.");
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await call(client, "bim_apply_output", args);
      expect(JSON.stringify(result)).toContain("isn't in your account or shared with you");
      expect(result.exported_files).toBeUndefined();
      expect(await app!.models.head(modelId)).toEqual(before);
      expect(await app!.db.files.of(modelId)).toEqual([]);
      expect(await app!.db.sharesOf(modelId)).toEqual([]);
    }

    // Re-admission can restore reads without restoring the previous write authority.
    await shareByInvitation(base, dataDir, { owner, recipient: editor, modelId, email, role: "view" });
    const readOnly = await app!.db.sharesOf(modelId);
    expect(readOnly).toMatchObject([{ user_id: user.id, role: "view" }]);
    expect(await call(client, "bim_model_summary", target)).toMatchObject({ revision: before.revision });
    const replay = await call(client, "bim_apply_output", args);
    expect(JSON.stringify(replay)).toContain("view-only");
    expect(replay.exported_files).toBeUndefined();
    expect(await app!.db.sharesOf(modelId)).toEqual(readOnly);
    expect(await app!.models.head(modelId)).toEqual(before);
    expect(await app!.db.files.of(modelId)).toEqual([]);
  } finally {
    await client.close();
  }
}, 120_000);

test("a person returns a pinned plan only to its requesting assistant grant without applying or exporting", async () => {
  await app?.close();
  await start(10_000);
  const owner = await signUp("feedback-owner@example.test", "Review owner");
  const other = await signUp("feedback-other@example.test", "Other person");
  const modelId = await makeModel(owner, "Review feedback example");
  const access = await signInAssistant(owner);
  const otherGrant = await signInAssistant(owner);
  const client = await connect(access);
  const siblingConnection = await connect(otherGrant);
  const note = "Please shift this location away from the service clearance.";
  const source = KIT_EXAMPLE_SOURCES["export-3d-object"]!;
  const head = await app!.models.head(modelId);
  const get = (url: string, actor = owner) => fetch(`${base}${url}`, { headers: { cookie: actor } });
  const preview = (agent: Client, scriptSource: string) => call(agent, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, script: { source: scriptSource, reads: { levels: true } } });
  try {
    const queued = await preview(client, source);
    expect(queued).toMatchObject({ status: "previewed", export_manifest: { status: "pending_approval" } });
    const args = (queued.apply_with as { args: Body }).args;
    const active = call(client, "bim_apply_output", args);
    void active.catch(() => {});
    const id = await waitingApproval(owner);
    const path = `/approvals/${id}`;
    const page = await get(path);
    expect(page.status).toBe(200);
    const dom = new JSDOM(await page.text());
    try {
      const form = dom.window.document.querySelector<HTMLFormElement>("form[data-review-feedback]")!;
      expect(form.querySelector('button[value="return"]')?.textContent).toBe("Return for changes");
      expect(form.querySelector('textarea[name="note"]')?.getAttribute("maxlength")).toBe("800");
      expect(dom.window.document.querySelector('svg[data-feedback-panel="0"] [data-feedback-pin]')).not.toBeNull();
      expect(dom.window.document.querySelector('script[src="/static/approval-feedback.js"]')).not.toBeNull();
    } finally { dom.window.close(); }
    expect(await (await get("/static/approval-feedback.js")).text()).toContain("getScreenCTM");
    const form = { decision: "return", note, panel: "0", pin_x: "320", pin_y: "180" };
    expect((await post(path, form, other)).status).toBe(404);
    expect((await post(path, { ...form, pin_x: "900" }, owner)).status).toBe(400);
    expect(await app!.models.head(modelId)).toEqual(head);
    expect((await post(path, form, owner)).status).toBe(200);
    const result = await active;
    expect(result).toMatchObject({ status: "revision_requested", nothing_changed: true, review_feedback: { approval_id: id, model_id: modelId, base_revision: head!.revision, note, pin: { panel: 0, level: expect.any(String), x: 320, y: 180, model_mm: { x: expect.any(Number), y: expect.any(Number) } } } });
    expect(await app!.models.head(modelId)).toEqual(head);
    expect(await app!.db.files.of(modelId)).toEqual([]);
    expect((await (await get(path)).text())).toContain("Returned for changes");
    expect((await (await get(path)).text())).not.toContain(note);
    expect((await post(path, form, owner)).status).toBe(409);
    expect((await (await post(path, { decision: "approve" }, owner)).text())).toContain("Returned for changes");
    expect(await call(siblingConnection, "bim_apply_output", args)).toMatchObject({ status: "not_approved", nothing_changed: true });
    expect(await call(siblingConnection, "bim_apply_output", args)).not.toHaveProperty("review_feedback");
    expect(await call(client, "bim_apply_output", args)).toEqual(result);

    await siblingConnection.close();
    await app!.close();
    await start();
    // Restore the authenticated session on the same origin. Node can try one old keep-alive socket first.
    await client.listTools().catch((err: unknown) => {
      if (!String(err).includes("fetch failed")) throw err;
      return client.listTools();
    });
    const original = client;
    try {
      expect(await call(original, "bim_apply_output", args)).toEqual(result);
      const revised = await preview(original, source.replace('"AHU-1.glb"', '"revised-ahu.glb"'));
      const revisedArgs = (revised.apply_with as { args: Body }).args;
      const holding = await call(original, "bim_apply_output", revisedArgs);
      expect(holding).toMatchObject({ status: "not_approved" });
      expect(holding).not.toHaveProperty("review_feedback");
      const newId = String(holding.message).match(/\/approvals\/([0-9a-f-]{36})/)?.[1];
      expect(newId).toBeDefined();
      expect(newId).not.toBe(id);
      // A late response with no live apply call still reaches only this grant's exact retry.
      expect((await post(`/approvals/${newId}`, { decision: "return", note: "Check the revised name too." }, owner)).status).toBe(200);
      expect(await call(original, "bim_apply_output", revisedArgs)).toMatchObject({ status: "revision_requested", review_feedback: { approval_id: newId, note: "Check the revised name too." } });
      expect(await app!.models.head(modelId)).toEqual(head);
      expect(await app!.db.files.of(modelId)).toEqual([]);
    } finally { await original.close(); }
  } finally { await client.close(); await siblingConnection.close(); }
}, 120_000);

test("a physical script routes to exact before/after review, with restart, light/dark and stale refusal", async () => {
  const email = "plan-owner@example.test";
  const owner = await signUp(email, "Plan owner");
  const other = await signUp("plan-other@example.test", "Other person");
  const modelId = await makeModel(owner, "Plan review example");
  const account = (await app!.db.userByEmail(email))!;
  const forms: string[] = [];
  const client = await connect(await signInAssistant(owner), (words) => (forms.push(words), "accept"));
  const reads = { levels: true, kinds: ["wall"] };
  const before = (await app!.models.head(modelId))!;
  function argsFor(model: string, scriptSource: string) {
    return { project_id: HOSTED_PROJECT_ID, model_id: model, script: { reads, source: scriptSource } };
  }
  const seed = `import { defineScript } from "@permitzip/bim-script";
    export default defineScript({ kind: "layout", reads: ${JSON.stringify(reads)}, parameters: {}, run(ctx) {
      const levelId = ctx.model.levels()[0].id;
      for (const [elementId, y] of [["move-wall", 0], ["delete-wall", 600]] as const) ctx.edit({ type: "create_element", kind: "wall", elementId, levelId, placement: { kind: "line", start: { x: 0, y }, end: { x: 2000, y } }, size: { thicknessMm: 150 } });
    } });`;
  const change = `import { defineScript } from "@permitzip/bim-script";
    export default defineScript({ kind: "layout", reads: ${JSON.stringify(reads)}, parameters: {}, run(ctx) {
      const levelId = ctx.model.levels()[0].id;
      ctx.edit({ type: "set_element_placement", elementId: "move-wall", placement: { kind: "line", levelId, start: { x: 0, y: 1200 }, end: { x: 2000, y: 1200 }, startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "bottom" } });
      ctx.edit({ type: "delete_elements", ids: ["delete-wall"], policy: "disconnect" });
      ctx.edit({ type: "create_level", levelId: "nonvisual-level", name: "Nonvisual level", elevationMm: 9000 });
    } });`;
  async function ask(input: Body, useClient = client) {
    const preview = await call(useClient, "bim_run_script", input);
    expect(preview).toMatchObject({ status: "previewed" });
    const args = (preview.apply_with as { args: Body }).args;
    const result = await call(useClient, "bim_apply_output", args);
    expect(result).toMatchObject({ status: "not_approved" });
    const id = String(result.message).match(/\/approvals\/([0-9a-f-]{36})/)?.[1];
    if (!id) throw new Error(JSON.stringify(result));
    return { args, id, url: `/approvals/${id}` };
  }
  const get = (url: string, actor = owner) => fetch(`${base}${url}`, { headers: { cookie: actor } });
  try {
    const initial = await ask(argsFor(modelId, seed));
    expect(forms).toEqual([]);
    expect(await app!.models.head(modelId)).toEqual(before);
    const initialBefore = await get(`${initial.url}?view=before`);
    expect(await initialBefore.text()).toContain("No shown outline at this level before the change.");
    await approveOnPage(owner, initial.id);
    expect(await call(client, "bim_apply_output", initial.args)).toMatchObject({ status: "saved" });
    const head = (await app!.models.head(modelId))!;
    const pending = await ask(argsFor(modelId, change));
    expect(forms).toEqual([]);
    expect(await app!.models.head(modelId)).toEqual(head);
    expect((await get(pending.url, other)).status).toBe(404);
    expect((await post(pending.url, { decision: "approve" }, other)).status).toBe(404);
    const aside = (await (await get("/api/hosted/approvals/waiting")).json()) as { waiting: unknown[] };
    expect(aside.waiting).toContainEqual(expect.objectContaining({ id: pending.id, modelId, hasPlan: true }));
    expect(JSON.stringify(aside)).not.toContain('"panels"');
    let overlay: { before: string | null; after: string | null } | undefined;
    for (const scheme of ["light", "dark"] as const) {
      await app!.db.setColorScheme(account.id, scheme);
      for (const mode of ["overlay", "before", "after"] as const) {
        const page = await get(`${pending.url}?view=${mode}`);
        expect(page.status).toBe(200);
        expect(page.headers.get("cache-control")).toBe("no-store");
        const doc = new JSDOM(await page.text());
        try {
          const { document } = doc.window;
          expect(document.documentElement.getAttribute("data-mutiny-scheme")).toBe(scheme);
          expect(document.querySelector('[data-testid="approval-plan"]')?.textContent).toContain(`Saved revision ${head.revision}`);
          expect(document.querySelector('[data-testid="approval-plan"]')?.textContent).toContain("1 changed record is not pictured");
          expect(document.querySelector("a[aria-current=true]")?.getAttribute("href")).toBe(`${pending.url}?view=${mode}`);
          const old = document.querySelector('[data-layer="before"]');
          const proposed = document.querySelector('[data-layer="after"]');
          if (mode === "overlay") {
            expect(old?.getAttribute("stroke-dasharray")).toBe("5 4");
            expect(old?.getAttribute("stroke")).toBe("var(--mutiny-danger)");
            expect(proposed?.getAttribute("stroke")).toBe("var(--mutiny-selection)");
            overlay = { before: old!.getAttribute("d"), after: proposed!.getAttribute("d") };
            expect(overlay.before).not.toBe(overlay.after);
          } else if (mode === "before") {
            expect(proposed).toBeNull();
            expect(old?.getAttribute("d")).toBe(overlay?.before);
          } else {
            expect(old).toBeNull();
            expect(proposed?.getAttribute("d")).toBe(overlay?.after);
          }
        } finally { doc.window.close(); }
      }
    }
    await client.close();
    await app!.close();
    port = 0;
    await start();
    expect((await (await get(pending.url)).text())).toContain("Review before and after");
    const next = await connect(await signInAssistant(owner), () => "accept");
    try {
      const advance = await call(next, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, script: { source: LEVEL_SCRIPT("advance", "Saved later", 6000), reads: { levels: true } } });
      expect(await call(next, "bim_apply_output", (advance.apply_with as { args: Body }).args)).toMatchObject({ status: "saved" });
      // #1401: a later level touches nothing this proposal changes or reads, so it stays approvable, rebased.
      expect(await (await get(pending.url)).text()).toContain('data-testid="approval-rebased"');
      // Someone moves a wall this proposal deletes: now it conflicts.
      const main = (await (await app!.models.host(modelId)).open(modelId))!;
      const headNow = await main.sequencer.head();
      const levelId = Object.values(headNow.elements).find((el) => el.kind === "level")!.id;
      expect(await main.sequencer.submit({
        idempotencyKey: "editor-moves-deleted-wall", baseRevision: headNow.revision, clientSessionId: "editor",
        actor: { id: "editor-person", name: "Editor person", kind: "human" },
        command: { type: "set_element_placement", elementId: "delete-wall", placement: { kind: "line", levelId, start: { x: 0, y: 900 }, end: { x: 2000, y: 900 }, startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "bottom" } } as never,
      })).toMatchObject({ status: "committed" });
      const stale = await get(pending.url);
      const staleText = await stale.text();
      expect(staleText).toContain('data-testid="approval-conflict"');
      expect(staleText).toContain("delete-wall");
      expect((await post(pending.url, { decision: "approve" }, owner)).status).toBe(409);
      expect((await post(pending.url, { decision: "return", note: "Stale review" }, owner)).status).toBe(409);
      expect((await app!.models.head(modelId))?.elements["delete-wall"]).toBeDefined();
      expect((await post(pending.url, { decision: "decline" }, owner)).status).toBe(200);
      expect((await (await get(pending.url)).text())).not.toContain('data-testid="approval-plan"');
    } finally { await next.close(); }
  } finally { await client.close(); }
}, 120_000);

test("#1401: an approval requires complete history on the requested branch", async () => {
  const review: ApprovalPlanEvidence = { format: "script-plan/v1", baseRevision: 10, touchedIds: ["wall"], plan: { panels: [], omitted: 0 } };
  const head = { modelId: "home~a", revision: 12 };
  const first = { revision: 11, elements: [{ id: "elsewhere" }] };
  const last = { revision: 12, elements: [] };
  for (const history of [null, [], [first], [last], [first, first], [first, last, last]]) {
    expect(await approvalStanding(review, head.modelId, head, async () => history)).toEqual({ state: "stale" });
  }
  expect(await approvalStanding(review, "home", head, async () => [first, last])).toEqual({ state: "stale" });
  expect(await approvalStanding(review, head.modelId, head, async () => [first, last])).toMatchObject({ state: "rebased" });
  expect(await approvalStanding(review, head.modelId, head, async () => [first, { ...last, removedIds: ["wall"] }])).toMatchObject({ state: "conflict", ids: ["wall"] });
});

test("#1401: a pending approval on a person's own branch names that branch and stays approvable while Main and another branch move", async () => {
  const owner = await signUp("branch-approver@example.test", "Branch approver");
  const modelId = await makeModel(owner, "Branch approval example");
  const client = await connect(await signInAssistant(owner), () => "accept");
  const elsewhere = await connect(await signInAssistant(owner), () => "accept");
  const reads = { levels: true, kinds: ["wall"] };
  const branchScript = (name: string) => `import { defineScript, branches } from "@permitzip/bim-script";
    export default defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) { branches.create(ctx, { name: ${JSON.stringify(name)}, from: "main" }); } });`;
  const wallScript = `import { defineScript } from "@permitzip/bim-script";
    export default defineScript({ kind: "layout", reads: ${JSON.stringify(reads)}, parameters: {}, run(ctx) {
      const levelId = ctx.model.levels()[0].id;
      ctx.edit({ type: "create_element", kind: "wall", elementId: "branch-wall", levelId, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 3000, y: 0 } }, size: { thicknessMm: 150 } });
    } });`;
  const land = async (who: Client, args: Body) => {
    const preview = await call(who, "bim_run_script", args);
    expect(preview).toMatchObject({ status: "previewed" });
    return call(who, "bim_apply_output", (preview.apply_with as { args: Body }).args);
  };
  try {
    const started = await land(client, { project_id: HOSTED_PROJECT_ID, model_id: modelId, script: { source: branchScript("Architect A") } });
    expect(started).toMatchObject({ status: "saved", branch_result: "started" });
    const onA = `${modelId}~${(started.branch as { id: string }).id}`;
    // Creating a branch doesn't move the connection; the caller opts in with branch.
    const preview = await call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, branch: (started.branch as { id: string }).id, script: { reads, source: wallScript } });
    expect(preview).toMatchObject({ status: "previewed" });
    const args = (preview.apply_with as { args: Body }).args;
    expect(args).toMatchObject({ model_id: onA });
    const waiting = await call(client, "bim_apply_output", args);
    expect(waiting).toMatchObject({ status: "not_approved" });
    const id = String(waiting.message).match(/\/approvals\/([0-9a-f-]{36})/)?.[1];
    if (!id) throw new Error(JSON.stringify(waiting));
    const approveDisabled = async () => {
      const doc = new JSDOM(await (await fetch(`${base}/approvals/${id}`, { headers: { cookie: owner } })).text());
      try {
        const text = doc.window.document.body.textContent ?? "";
        return { disabled: doc.window.document.querySelector<HTMLButtonElement>('button[value="approve"]')?.disabled, stale: text.includes("The saved revision changed since this proposal"), branchLink: doc.window.document.querySelector(`a[href*="?branch="]`) !== null };
      } finally { doc.window.close(); }
    };
    expect(await approveDisabled()).toEqual({ disabled: false, stale: false, branchLink: true });

    // Main moves, and another person's branch moves, while it waits.
    expect(await land(elsewhere, { project_id: HOSTED_PROJECT_ID, model_id: modelId, branch: "main", script: { source: LEVEL_SCRIPT("main-later", "Main later", 6000), reads: { levels: true } } })).toMatchObject({ status: "saved" });
    const other = await land(elsewhere, { project_id: HOSTED_PROJECT_ID, model_id: modelId, branch: "main", script: { source: branchScript("Engineer B") } });
    expect(other).toMatchObject({ status: "saved", branch_result: "started" });
    expect(await land(elsewhere, { project_id: HOSTED_PROJECT_ID, model_id: modelId, branch: "Engineer B", script: { source: LEVEL_SCRIPT("b-later", "B later", 7000), reads: { levels: true } } })).toMatchObject({ status: "saved" });
    expect(await approveDisabled()).toEqual({ disabled: false, stale: false, branchLink: true });

    // Another writer lands disjoint work on the same branch: the card says it was rebased and stays approvable.
    expect(await land(elsewhere, { project_id: HOSTED_PROJECT_ID, model_id: onA, script: { source: LEVEL_SCRIPT("a-later", "A later", 8000), reads: { levels: true } } })).toMatchObject({ status: "saved" });
    expect(await approveDisabled()).toEqual({ disabled: false, stale: false, branchLink: true });
    const rebasedPage = await (await fetch(`${base}/approvals/${id}`, { headers: { cookie: owner } })).text();
    expect(rebasedPage).toContain('data-testid="approval-rebased"');
    expect(rebasedPage).toMatch(/Rebased onto Rev \d+/);

    await approveOnPage(owner, id);
    expect(await call(client, "bim_apply_output", args)).toMatchObject({ status: "saved", rebased_from_revision: args.base_revision });

    // An overlapping change while a second card waits: a clear conflict, Approve off, and nothing lands.
    const moveScript = (y: number) => `import { defineScript } from "@permitzip/bim-script";
      export default defineScript({ kind: "layout", reads: { levels: true, ids: ["branch-wall"] }, parameters: {}, run(ctx) {
        const levelId = ctx.model.levels()[0].id;
        ctx.edit({ type: "set_element_placement", elementId: "branch-wall", placement: { kind: "line", levelId, start: { x: 0, y: ${y} }, end: { x: 3000, y: ${y} }, startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "bottom" } });
      } });`;
    const second = await call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: onA, script: { source: moveScript(900) } });
    expect(second).toMatchObject({ status: "previewed" });
    const secondArgs = (second.apply_with as { args: Body }).args;
    const secondWait = await call(client, "bim_apply_output", secondArgs);
    const secondId = String(secondWait.message).match(/\/approvals\/([0-9a-f-]{36})/)?.[1];
    if (!secondId) throw new Error(JSON.stringify(secondWait));
    // Someone in the editor moves the same wall on the branch.
    const branchLine = (await (await app!.models.host(modelId)).open(onA))!;
    const branchHead = await branchLine.sequencer.head();
    const levelId = Object.values(branchHead.elements).find((el) => el.kind === "level")!.id;
    const moved = await branchLine.sequencer.submit({
      idempotencyKey: "editor-moves-wall", baseRevision: branchHead.revision, clientSessionId: "editor",
      actor: { id: "editor-person", name: "Editor person", kind: "human" },
      command: { type: "set_element_placement", elementId: "branch-wall", placement: { kind: "line", levelId, start: { x: 0, y: 1800 }, end: { x: 3000, y: 1800 }, startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "bottom" } } as never,
    });
    expect(moved.status).toBe("committed");
    const conflictPage = await (await fetch(`${base}/approvals/${secondId}`, { headers: { cookie: owner } })).text();
    expect(conflictPage).toContain('data-testid="approval-conflict"');
    expect(conflictPage).toContain("branch-wall");
    expect((await post(`/approvals/${secondId}`, { decision: "approve" }, owner)).status).toBe(409);
    const refused = await call(client, "bim_apply_output", secondArgs);
    expect(refused).toMatchObject({ status: "stale_preview" });
    expect(JSON.stringify(refused)).toContain("branch-wall");
    const [base0, branchId] = onA.split("~");
    const host = await app!.models.host(base0!);
    expect((await (await host.open(onA))!.sequencer.head()).elements["branch-wall"]).toBeDefined();
    expect((await app!.models.head(modelId)).elements["branch-wall"]).toBeUndefined();
    expect((await app!.models.head(modelId)).elements["main-later"]).toBeDefined();
    expect(branchId).toBeTruthy();
  } finally { await client.close(); await elsewhere.close(); }
}, 180_000);

test("#1402: the owner must opt into unattended development work and can revoke it", async () => {
  const owner = await signUp("rule-owner@example.test", "Rule owner");
  const editorEmail = "rule-editor@example.test";
  const editor = await signUp(editorEmail, "Rule editor");
  const modelId = await makeModel(owner, "Branch rule example");
  await shareByInvitation(base, dataDir, { owner, recipient: editor, modelId, email: editorEmail, role: "edit" });
  const ownerClient = await connect(await signInAssistant(owner), () => "accept");
  const editorClient = await connect(await signInAssistant(editor), () => "accept");
  const wallScript = (id: string) => `import { defineScript } from "@permitzip/bim-script";
    export default defineScript({ kind: "layout", reads: { levels: true, kinds: ["wall"] }, parameters: {}, run(ctx) {
      const levelId = ctx.model.levels()[0].id;
      ctx.edit({ type: "create_element", kind: "wall", elementId: ${JSON.stringify(id)}, levelId, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 3000, y: 0 } }, size: { thicknessMm: 150 } });
    } });`;
  const reads = { levels: true, kinds: ["wall"] };
  try {
    const preview = await call(editorClient, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, branch: "main", script: { source: `import { defineScript, branches } from "@permitzip/bim-script";
      export default defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) { branches.create(ctx, { name: "Editor work", from: "main" }); } });` } });
    const started = await call(editorClient, "bim_apply_output", (preview.apply_with as { args: Body }).args);
    expect(started).toMatchObject({ status: "saved", branch_result: "started" });
    const onBranch = `${modelId}~${(started.branch as { id: string }).id}`;

    // The accepted branch creation has an approval record even when answered in the assistant's box.
    const editorApprovals = async () => {
      const page = await fetch(`${base}/approvals`, { headers: { cookie: editor } });
      expect(page.status).toBe(200);
      return (await page.text()).match(/\/approvals\/[0-9a-f-]{36}(?=")/g) ?? [];
    };
    const created = await editorApprovals();
    expect(created).toHaveLength(1);

    // Creating a branch doesn't move the connection, so name the branch.
    const before = await call(editorClient, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, branch: onBranch, script: { reads, source: wallScript("protected") } });
    expect(before).toMatchObject({ status: "previewed" });
    expect(before).not.toHaveProperty("lands_without_approval");
    const enable = await call(ownerClient, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, branch: "main", script: { source: APPROVALS_SCRIPT("none") } });
    expect(enable).toMatchObject({ status: "previewed", approval: "ask_every_time" });
    expect(await call(ownerClient, "bim_apply_output", (enable.apply_with as { args: Body }).args)).toMatchObject({ status: "saved" });

    // A wall with a plan review: on Main it waits for the approvals page; on the editor's branch it lands.
    const wall = await call(editorClient, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, branch: onBranch, script: { reads, source: wallScript("rule-wall") } });
    expect(wall).toMatchObject({ status: "previewed", lands_without_approval: true });
    const landed = await call(editorClient, "bim_apply_output", (wall.apply_with as { args: Body }).args);
    expect(landed).toMatchObject({ status: "saved", approved_by: "branch_rule" });
    expect(await editorApprovals()).toEqual(created);
    expect((await app!.models.headFor(modelId, onBranch))?.elements["rule-wall"]).toBeDefined();

    // An editor can't change the rule; the model's owner can.
    const editorTry = await call(editorClient, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, branch: "main", script: { source: APPROVALS_SCRIPT("each_step") } });
    expect(editorTry).toMatchObject({ status: "previewed" });
    const refused = await call(editorClient, "bim_apply_output", (editorTry.apply_with as { args: Body }).args);
    expect(JSON.stringify(refused)).toContain("Only the model's owner");
    const ownerSet = await call(ownerClient, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, branch: "main", script: { source: APPROVALS_SCRIPT("each_step") } });
    expect(await call(ownerClient, "bim_apply_output", (ownerSet.apply_with as { args: Body }).args)).toMatchObject({ status: "saved" });

    // Now the editor's next branch wall waits for a person.
    const next = await call(editorClient, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, branch: onBranch, script: { reads, source: wallScript("rule-wall-2") } });
    expect(next).toMatchObject({ status: "previewed" });
    expect(next).not.toHaveProperty("lands_without_approval");
    const waiting = await call(editorClient, "bim_apply_output", (next.apply_with as { args: Body }).args);
    expect(waiting).toMatchObject({ status: "not_approved" });
    const waitingLink = String(waiting.message).match(/\/approvals\/[0-9a-f-]{36}/)?.[0];
    expect(waitingLink).toBeDefined();
    expect(created).not.toContain(waitingLink);
    expect(await editorApprovals()).toContain(waitingLink);
  } finally {
    await ownerClient.close();
    await editorClient.close();
  }
}, 240_000);

test("a collaborator's assistant finds both branches it made on a shared model, by name and id", async () => {
  const owner = await signUp("shared-owner@example.test", "Shared owner");
  const editorEmail = "shared-editor@example.test";
  const editor = await signUp(editorEmail, "Shared editor");
  const modelId = await makeModel(owner, "Shared branching example");
  await shareByInvitation(base, dataDir, { owner, recipient: editor, modelId, email: editorEmail, role: "edit" });
  const client = await connect(await signInAssistant(editor), () => "accept");
  const branchScript = (name: string) => `import { defineScript, branches } from "@permitzip/bim-script";
    export default defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) { branches.create(ctx, { name: ${JSON.stringify(name)}, from: "main" }); } });`;
  const listScript = `import { defineScript, branches } from "@permitzip/bim-script";
    export default defineScript({ kind: "report", reads: {}, parameters: {}, run(ctx) { ctx.report("list", branches.list(ctx)); } });`;
  try {
    const made: string[] = [];
    for (const name of ["Editor first", "Editor second"]) {
      const preview = await call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, branch: "main", script: { source: branchScript(name) } });
      expect(preview).toMatchObject({ status: "previewed" });
      const saved = await call(client, "bim_apply_output", (preview.apply_with as { args: Body }).args);
      expect(saved).toMatchObject({ status: "saved", branch_result: "started" });
      made.push((saved.branch as { id: string }).id);
    }
    const listed = await call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, branch: "main", script: { source: listScript } });
    const list = (listed.report as { label: string; value: { id: string; name: string }[] }[]).find((r) => r.label === "list")?.value ?? [];
    expect(list.map((b) => b.id)).toEqual(expect.arrayContaining(made));
    for (const target of ["Editor second", made[1]!]) {
      const read = await call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, branch: target, script: { source: listScript } });
      expect(read).toMatchObject({ status: "reported" });
    }
    const summary = await call(client, "bim_model_summary", { project_id: HOSTED_PROJECT_ID, model_id: modelId, branch: "Editor second" });
    expect(JSON.stringify(summary)).not.toMatch(/No branch|not found|isn't/i);
  } finally { await client.close(); }
}, 180_000);

test("after a collaborator branches twice from a session on their first branch, both people find both branches the same way", async () => {
  const ownerEmail = "nested-owner@example.test";
  const editorEmail = "nested-editor@example.test";
  const owner = await signUp(ownerEmail, "Nested owner");
  const editor = await signUp(editorEmail, "Nested editor");
  const outsider = await signUp("nested-outsider@example.test", "Nested outsider");
  const modelId = await makeModel(owner, "Nested branching example");
  await shareByInvitation(base, dataDir, { owner, recipient: editor, modelId, email: editorEmail, role: "edit" });
  const editorAssistant = await connect(await signInAssistant(editor), () => "accept");
  const ownerAssistant = await connect(await signInAssistant(owner), () => "accept");
  const outsiderAssistant = await connect(await signInAssistant(outsider), () => "accept");
  // No `from`: the branch starts from whichever copy the run targets.
  const branchScript = (name: string) => `import { defineScript, branches } from "@permitzip/bim-script";
    export default defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) { branches.create(ctx, { name: ${JSON.stringify(name)} }); } });`;
  const listScript = `import { defineScript, branches } from "@permitzip/bim-script";
    export default defineScript({ kind: "report", reads: {}, parameters: {}, run(ctx) { ctx.report("list", branches.list(ctx)); ctx.report("current", branches.current(ctx)); } });`;
  const sessions: AgentSession[] = [];
  try {
    const first = await call(editorAssistant, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, branch: "main", script: { source: branchScript("Editor first") } });
    const firstSaved = await call(editorAssistant, "bim_apply_output", (first.apply_with as { args: Body }).args);
    expect(firstSaved).toMatchObject({ status: "saved", branch_result: "started" });
    const firstId = (firstSaved.branch as { id: string }).id;
    // The reported sequence: the session was on the first branch when it made the second.
    const second = await call(editorAssistant, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, branch: firstId, script: { source: branchScript("Editor second") } });
    const secondSaved = await call(editorAssistant, "bim_apply_output", (second.apply_with as { args: Body }).args);
    expect(secondSaved).toMatchObject({ status: "saved", branch_result: "started" });
    const secondId = (secondSaved.branch as { id: string }).id;
    const expected = [
      { id: secondId, name: "Editor second", parentId: firstId },
      { id: firstId, name: "Editor first", parentId: null },
    ];

    for (const assistant of [editorAssistant, ownerAssistant]) {
      // branches.list on Main.
      const listed = await call(assistant, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, branch: "main", script: { source: listScript } });
      const list = (listed.report as { label: string; value: { id: string; name: string; parentId: string | null }[] }[]).find((r) => r.label === "list")?.value ?? [];
      expect(list.map(({ id, name, parentId }) => ({ id, name, parentId }))).toEqual(expected);
      // bim_model_summary on Main lists both; the branch argument finds the second by name and by id.
      const onMain = await call(assistant, "bim_model_summary", { project_id: HOSTED_PROJECT_ID, model_id: modelId });
      expect((onMain.branches as { id: string }[]).map((b) => b.id)).toEqual([secondId, firstId]);
      for (const target of ["Editor second", secondId]) {
        const summary = await call(assistant, "bim_model_summary", { project_id: HOSTED_PROJECT_ID, model_id: modelId, branch: target });
        expect(summary).toMatchObject({ modelId: `${modelId}~${secondId}`, current_branch: { id: secondId, name: "Editor second" } });
        const read = await call(assistant, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, branch: target, script: { source: listScript } });
        // A report from Main would also succeed. Check which copy the script actually ran on.
        expect(read).toMatchObject({ status: "reported" });
        expect(read.report).toContainEqual(expect.objectContaining({
          label: "current", value: expect.objectContaining({ id: secondId, name: "Editor second", parentId: firstId }),
        }));
      }
      // Making it again is refused by naming the branch the list shows, never a hidden one.
      const again = await call(assistant, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, branch: "main", script: { source: branchScript("Editor second") } });
      expect(again).toMatchObject({ status: "has_issues" });
      expect(String(again.message)).toContain(`"Editor second" (${secondId}) is already open`);
    }

    // Main as each person's editor connection lists it: both branches, the second under the first.
    for (const [cookie, email] of [[owner, ownerEmail], [editor, editorEmail]] as const) {
      const person = (await app!.db.userByEmail(email))!;
      const session = await openMain(cookie, modelId, person);
      sessions.push(session);
      const answer = await session.request({ type: "branch_list" });
      if (answer.type !== "branches") throw new Error(JSON.stringify(answer));
      expect(answer.branches.map((b) => ({ id: b.branchId, name: b.name, parentId: b.parentBranchId ?? null }))).toEqual(expected);
    }

    // Someone the model isn't shared with sees neither branch.
    for (const target of [undefined, "Editor second", secondId]) {
      const summary = await call(outsiderAssistant, "bim_model_summary", { project_id: HOSTED_PROJECT_ID, model_id: modelId, ...(target ? { branch: target } : {}) });
      expect(summary.modelId).toBeUndefined();
      expect(summary.branches).toBeUndefined();
      for (const { id, name } of expected) {
        expect(JSON.stringify(summary)).not.toContain(name);
        expect(JSON.stringify(summary)).not.toContain(id);
      }
    }
  } finally {
    for (const session of sessions) await session.close();
    await editorAssistant.close(); await ownerAssistant.close(); await outsiderAssistant.close();
  }
}, 180_000);

test("exact private copy exports wait for approval and live only under their own revocable copy access", async () => {
  const ownerEmail = "main-owner@example.test";
  const authorEmail = "copy-author@example.test";
  const reviewerEmail = "copy-reviewer@example.test";
  const owner = await signUp(ownerEmail, "Main owner");
  const author = await signUp(authorEmail, "Copy author");
  const reviewer = await signUp(reviewerEmail, "Copy reviewer");
  const baseId = await makeModel(owner, "Example Workshop");
  await shareByInvitation(base, dataDir, { owner, recipient: author, modelId: baseId, email: authorEmail, role: "view" });
  await shareByInvitation(base, dataDir, { owner, recipient: reviewer, modelId: baseId, email: reviewerEmail, role: "view" });
  const principal = (await app!.db.userByEmail(authorEmail))!;
  const reviewAccount = (await app!.db.userByEmail(reviewerEmail))!;
  const main = await openMain(author, baseId, principal);
  const client = await connect(await signInAssistant(author));
  const visitor = await connect(await signInAssistant(reviewer));
  try {
    async function copy(name: string) {
      const answer = await main.lineageRequest({ type: "lineage_create", name, role: "private_option" });
      if (answer.type !== "lineage_saved") throw new Error(JSON.stringify(answer));
      return answer.lineage.id;
    }
    const branchId = await copy("Exact copy");
    const siblingId = await copy("Sibling copy");
    const modelId = `${baseId}~${branchId}`;
    const sibling = `${baseId}~${siblingId}`;
    const source = KIT_EXAMPLE_SOURCES["export-3d-object"]!;
    const exportsRoot = path.join(dataDir, "assistant-files", "copy-exports");
    const copyFiles = `/models/${baseId}/files?branch=${branchId}`;
    const fetchFor = (pathOrUrl: string, cookie: string) => fetch(new URL(pathOrUrl, base), { headers: { cookie } });
    const mainBefore = await app!.models.head(baseId);
    const before = (await app!.models.headFor(baseId, modelId))!;
    const preview = (target: string, scriptSource = source) => call(client, "bim_run_script", {
      project_id: HOSTED_PROJECT_ID, model_id: target, script: { source: scriptSource, reads: { levels: true } },
    });
    const original = await call(client, "bim_run_script", {
      project_id: HOSTED_PROJECT_ID, model_id: baseId, branch: branchId, script: { source, reads: { levels: true } },
    });
    expect(original).toMatchObject({
      status: "previewed", export_manifest: { destination: { model_id: modelId }, status: "pending_approval" },
      apply_with: { args: { model_id: modelId } },
    });
    expect(original.exported_files).toBeUndefined();
    await expect(readdir(exportsRoot)).rejects.toMatchObject({ code: "ENOENT" });
    const args = (original.apply_with as { args: Body }).args;
    const asked = call(client, "bim_apply_output", args);
    void asked.catch(() => {});
    const approvalId = await waitingApproval(author);
    expect(await asked).toMatchObject({ status: "not_approved" });
    expect((await app!.models.headFor(baseId, modelId))?.revision).toBe(before.revision);
    await expect(readdir(exportsRoot)).rejects.toMatchObject({ code: "ENOENT" });
    const card = await (await fetchFor(`/approvals/${approvalId}`, author)).text();
    expect(card).toContain("Exact copy");
    expect(card).toContain(`?branch=${branchId}`);
    expect(card).toContain("AHU-1.glb");
    expect((await post(`/approvals/${approvalId}`, { decision: "approve" }, owner)).status).toBe(404);
    await approveOnPage(author, approvalId);

    const twin = await preview(sibling);
    expect(twin.changes).toEqual(original.changes);
    expect(await call(client, "bim_apply_output", (twin.apply_with as { args: Body }).args)).toMatchObject({ status: "not_approved" });
    expect(await call(client, "bim_apply_output", { ...args, model_id: baseId })).not.toMatchObject({ status: "saved" });
    await expect(readdir(exportsRoot)).rejects.toMatchObject({ code: "ENOENT" });

    const saved = await call(client, "bim_apply_output", args);
    expect(saved).toMatchObject({ status: "saved", revision: before.revision + 1 });
    type Row = { download_url: string; file_name: string; target: string; revision: number; sha256: string };
    const generated = saved.exported_files as Row[];
    expect(generated).toHaveLength(3);
    const glb = generated.find((row) => row.target === "glb")!;
    expect(glb.revision).toBe(before.revision + 1);
    expect(glb.download_url).toContain(`/models/${baseId}/files/copy/${branchId}/`);
    const exportResponse = await fetchFor(glb.download_url, author);
    expect(exportResponse.status).toBe(200);
    expect(exportResponse.headers.get("content-disposition")).toContain('filename="AHU-1.glb"');
    expect(exportResponse.headers.get("etag")).toBe(`"${glb.sha256}"`);
    const bytes = Buffer.from(await exportResponse.arrayBuffer());
    expect(bytes.subarray(0, 4).toString()).toBe("glTF");
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(glb.sha256);
    expect(await app!.db.files.of(baseId)).toEqual([]);
    expect(await app!.models.head(baseId)).toEqual(mainBefore);
    expect((await app!.models.headFor(baseId, sibling))?.revision).toBe(before.revision);
    expect((await fetchFor(glb.download_url, owner)).status).toBe(404);
    expect((await fetchFor(copyFiles, owner)).status).toBe(404);
    expect((await fetchFor(glb.download_url.replace(`/copy/${branchId}/`, `/copy/${siblingId}/`), author)).status).toBe(404);
    for (const scheme of ["light", "dark"] as const) {
      await app!.db.setColorScheme(principal.id, scheme);
      const html = await (await fetchFor(copyFiles, author)).text();
      expect(html).toContain(`data-mutiny-scheme="${scheme}"`);
      expect(html).toContain("Saved copy exports");
      expect(html).toContain("Exact copy");
      expect(html).toContain(new URL(glb.download_url).pathname);
    }
    expect((await (await fetchFor(`/models/${baseId}/files`, author)).text())).not.toContain(new URL(glb.download_url).pathname);
    expect(await call(client, "bim_apply_output", args)).not.toMatchObject({ status: "saved" });

    const sharePath = `/models/${baseId}/copy-access/${branchId}`;
    expect((await post(sharePath, { email: reviewerEmail, copy_access: "read" }, author)).status).toBe(303);
    expect((await fetchFor(glb.download_url, reviewer)).status).toBe(200);
    await app!.models.flush();
    const listedBefore = (await app!.db.accessTo(principal.id, baseId))?.model.updated_at;
    const readOnly = `import { defineScript } from "@permitzip/bim-script";
      export default defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) {
        ctx.export({ target: "glb", scope: { kind: "model" }, label: "Read-only copy", fileName: "${"r".repeat(103)}.glb" });
      } });`;
    const direct = await call(visitor, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, script: { source: readOnly, reads: {} } });
    expect(direct).toMatchObject({ status: "reported", exported_files: [expect.objectContaining({ revision: glb.revision })] });
    expect(direct.apply_with).toBeUndefined();
    const [download] = direct.exported_files as Row[];
    const readOnlyResponse = await fetchFor(download!.download_url, reviewer);
    expect(readOnlyResponse.status).toBe(200);
    expect(download!.file_name).toBe(`${"r".repeat(100)}.glb`);
    expect(readOnlyResponse.headers.get("content-disposition")).toContain(`filename="${download!.file_name}"`);
    const repeated = await call(visitor, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, script: { source: readOnly, reads: {} } });
    expect((repeated.exported_files as Row[])[0]?.download_url).toBe(download!.download_url);
    // The base id with the copy named as the branch exports the same copy, under the same copy access.
    const byBranch = await call(visitor, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: baseId, branch: branchId, script: { source: readOnly, reads: {} } });
    expect(byBranch.export_note).toBeUndefined();
    expect(byBranch).toMatchObject({ status: "reported", exported_files: [expect.objectContaining({ revision: glb.revision })] });
    expect((byBranch.exported_files as Row[])[0]?.download_url).toBe(download!.download_url);
    expect(await app!.db.files.of(baseId)).toEqual([]);
    expect((await app!.db.accessTo(principal.id, baseId))?.model.updated_at).toBe(listedBefore);
    expect((await app!.models.headFor(baseId, modelId))?.revision).toBe(glb.revision);
    const viewerPreview = await call(visitor, "bim_run_script", {
      project_id: HOSTED_PROJECT_ID, model_id: modelId,
      script: { source: LEVEL_SCRIPT("viewer-level", "Viewer cannot edit", 6000), reads: { levels: true } },
    });
    expect(viewerPreview.status).toBe("previewed");
    expect(await call(visitor, "bim_apply_output", (viewerPreview.apply_with as { args: Body }).args)).toMatchObject({ status: "not_approved" });
    expect((await post(sharePath, { email: reviewerEmail, copy_access: "edit" }, author)).status).toBe(303);
    const wall = `import { defineScript } from "@permitzip/bim-script";
      export default defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run(ctx) {
        ctx.edit({ type: "create_element", kind: "wall", elementId: "copy-review-wall", levelId: ctx.model.levels()[0].id, placement: { kind: "line", start: { x: 0, y: 12000 }, end: { x: 2000, y: 12000 } }, size: { thicknessMm: 150 } });
      } });`;
    const physical = await call(visitor, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, script: { source: wall, reads: { levels: true } } });
    expect(physical).toMatchObject({ status: "previewed", changes: { creates: 1 } });
    const held = await call(visitor, "bim_apply_output", (physical.apply_with as { args: Body }).args);
    expect(held).toMatchObject({ status: "not_approved" });
    const reviewPath = new URL(String(held.message).match(/https?:\/\/[^ ]+\/approvals\/[0-9a-f-]{36}/)?.[0] ?? "", base).pathname;
    const stillShared = await fetchFor(reviewPath, reviewer);
    expect(stillShared.status).toBe(200);
    expect(await stillShared.text()).toContain('data-testid="approval-plan"');
    expect((await fetchFor(reviewPath, owner)).status).toBe(404);
    expect((await post(reviewPath, { decision: "return", note: "Check the route on this copy only." }, reviewer)).status).toBe(200);
    expect(await call(visitor, "bim_apply_output", (physical.apply_with as { args: Body }).args)).toMatchObject({ status: "revision_requested", review_feedback: { model_id: modelId, note: "Check the route on this copy only." } });
    const later = await call(visitor, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, script: { source: wall.replace("copy-review-wall", "later-copy-wall"), reads: { levels: true } } });
    const wait = await call(visitor, "bim_apply_output", (later.apply_with as { args: Body }).args);
    const pendingReviewPath = new URL(String(wait.message).match(/https?:\/\/[^ ]+\/approvals\/[0-9a-f-]{36}/)?.[0] ?? "", base).pathname;
    expect(pendingReviewPath).not.toBe(reviewPath);
    expect((await post(sharePath, { recipient: reviewAccount.id, copy_access: "remove" }, author)).status).toBe(303);
    expect((await fetchFor(pendingReviewPath, reviewer)).status).toBe(404);
    expect((await post(pendingReviewPath, { decision: "return", note: "Lost copy grant" }, reviewer)).status).toBe(404);
    expect((await fetchFor(reviewPath, reviewer)).status).toBe(404);
    expect((await post(reviewPath, { decision: "approve" }, reviewer)).status).toBe(404);
    expect((await post(reviewPath, { decision: "return", note: "Lost copy grant" }, reviewer)).status).toBe(404);
    expect(await (await fetchFor("/api/hosted/approvals/waiting", reviewer)).json()).toEqual({ waiting: [] });
    expect(await (await fetchFor("/approvals", reviewer)).text()).not.toContain(reviewPath);
    expect((await fetchFor(download!.download_url, reviewer)).status).toBe(404);
    expect((await fetchFor(glb.download_url, reviewer)).status).toBe(404);
    expect((await fetchFor(copyFiles, reviewer)).status).toBe(404);
    expect((await fetchFor(`/models/${baseId}/files`, reviewer)).status).toBe(200);

    main.close();
    await visitor.close();
    await client.close();
    await app!.close();
    app = null;
    // Use a fresh loopback port to avoid reusing Node fetch's old keep-alive socket.
    // The stored artifact path itself must survive unchanged.
    port = 0;
    await start();
    const receiptPath = new URL(glb.download_url).pathname;
    const persisted = await fetchFor(receiptPath, author);
    expect(persisted.status).toBe(200);
    expect(Buffer.from(await persisted.arrayBuffer())).toEqual(bytes);
    expect((await app!.models.headFor(baseId, modelId))?.revision).toBe(glb.revision);
    expect((await fetchFor(receiptPath, reviewer)).status).toBe(404);
    expect(await app!.db.files.of(baseId)).toEqual([]);
  } finally { main.close(); await visitor.close(); await client.close(); }
}, 180_000);

test.each(["editor", "approvals page", "assistant"] as const)("the same level edit waits for one confirmation in the %s and changes only that level", async (surface) => {
  await app?.close();
  await start(10_000);
  const cookie = await signUp("sam@example.com", "Sam Example");
  const modelName = "Sample Warehouse";
  const modelId = await makeModel(cookie, modelName);
  const prompt = Promise.withResolvers<string>();
  const choice = Promise.withResolvers<"accept" | "decline">();
  const prompts: string[] = [];
  const client = await connect(await signInAssistant(cookie), surface === "assistant" ? (message) => {
    prompts.push(message);
    prompt.resolve(message);
    return choice.promise;
  } : undefined);

  try {
    const head = () => app?.models.head(modelId);
    const before = await head();
    if (!before) throw new Error("no model");
    const script = { source: LEVEL_SCRIPT("level-2", "Level 2", 4000), reads: { levels: true } };
    const preview = await call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, script });
    expect(preview).toMatchObject({ status: "previewed", changes: { creates: 1, edits: 0, deletes: 0 } });
    expect(await head()).toEqual(before);
    expect(prompts).toEqual([]);

    const applying = call(client, "bim_apply_output", (preview.apply_with as { args: Body }).args);
    void applying.catch(() => {});
    if (surface === "assistant") {
      expect(await Promise.race([prompt.promise, applying.then(() => { throw new Error("apply finished without asking the assistant's user"); })])).toContain(modelName);
      expect(await head()).toEqual(before);
      choice.resolve("accept");
    } else {
      const id = await waitingApproval(cookie);
      if (surface === "editor") await approveInEditor(cookie, modelId, modelName, id, async () => { expect(await head()).toEqual(before); });
      else {
        expect(await head()).toEqual(before);
        await approveOnPage(cookie, id);
      }
    }
    expect(await applying).toMatchObject({ status: "saved" });
    expect(prompts).toHaveLength(surface === "assistant" ? 1 : 0);
    const after = await head();
    if (!after) throw new Error("no saved model");
    expect(Number(after.revision)).toBe(Number(before.revision) + 1);
    expect(after.elements["level-2"]).toMatchObject({ id: "level-2", kind: "level", name: "Level 2", elevationMm: 4000 });
    const { "level-2": _created, ...others } = after.elements;
    expect({ ...after, revision: before.revision, elements: others }).toEqual(before);
  } finally {
    choice.resolve("decline");
    await client.close();
  }
}, 120_000);

test("the rooftop unit recipe through /mcp: reference, check, preview, then saved after the person approves", async () => {
  const cookie = await signUp("sam@example.com", "Sam Example");
  const access = await signInAssistant(cookie);
  const asked: string[] = [];
  const client = await connect(access, (message) => (asked.push(message), "accept"));
  const rtu = starterScriptItems().find((s) => s.key === "starter.rooftop_unit");
  if (!rtu) throw new Error("no rooftop unit starter");
  const script = { source: rtu.source, reads: rtu.manifest.reads };

  const reference = await call(client, "bim_script_reference", { search: "rooftop unit" });
  expect(JSON.stringify(reference.hits)).toContain("Rooftop unit");
  expect((await call(client, "bim_script_reference", {})).script_machine).toEqual({ ready: true });
  expect(await call(client, "bim_check_output", { script })).toMatchObject({ status: "ok", findings: [] });

  const preview = await call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, script });
  expect(preview).toMatchObject({ status: "previewed", kind: "part_types" });
  expect(asked).toEqual([]);
  const args = { ...(preview.apply_with as { args: Body }).args, save_as: { key: "sample.rooftop_unit", name: "Rooftop unit", version: "1.0.0" } };
  const saved = await call(client, "bim_save_part_type", args);
  expect(saved).toMatchObject({ status: "saved", script: { key: "sample.rooftop_unit", result: "saved" } });
  expect(asked).toHaveLength(1);
  expect(asked[0]).toContain("Test Assistant");
  await client.close();
}, 120_000);

test("a layout script: preview changes nothing, apply waits for the person on the approvals page; view-only never lands", async () => {
  const sam = await signUp("sam@example.com", "Sam Example");
  const modelId = await makeModel(sam, "Sample Warehouse");
  const levels = async () => Object.values((await app?.models.head(modelId))?.elements ?? {}).filter((e) => e.kind === "level").length;
  const client = await connect(await signInAssistant(sam));
  const script = { source: LEVEL_SCRIPT("level-2", "Level 2", 4000), reads: { levels: true } };

  const preview = await call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, script });
  expect(preview).toMatchObject({ status: "previewed", kind: "edits", changes: { creates: 1, edits: 0, deletes: 0 } });
  expect(await levels()).toBe(1);
  // The script is sent once: the preview names it by id and doesn't send its text back.
  expect(JSON.stringify(preview)).not.toContain("defineScript");
  expect((preview.apply_with as { args: Body }).args.script).toEqual({ id: preview.script_id });

  const applying = call(client, "bim_apply_output", (preview.apply_with as { args: Body }).args);
  const id = await waitingApproval(sam);
  expect(await (await fetch(`${base}/approvals/${id}`, { headers: { cookie: sam } })).text()).toContain("Sample Warehouse");
  // The list names the model, never its id.
  const listed = await (await fetch(`${base}/approvals`, { headers: { cookie: sam } })).text();
  expect(listed).toContain("1 new, 0 changed, 0 deleted, in “Sample Warehouse”");
  expect(listed).not.toContain(modelId);
  await post(`/approvals/${id}`, { decision: "approve" }, sam);
  expect(await applying).toMatchObject({ status: "saved" });
  // Approved while the assistant's call waited: once that call applied it, the page says so (not "applying it now" for good).
  const applied = await (await fetch(`${base}/approvals/${id}`, { headers: { cookie: sam } })).text();
  expect(applied).toContain("Approved and applied by your assistant.");
  expect(applied).toContain(">Applied<");
  expect(applied).not.toContain("applying it now");
  expect(await levels()).toBe(2);
  expect((await app?.models.head(modelId))?.elements["level-2"]).toMatchObject({ kind: "level", name: "Level 2" });
  await client.close();

  const pat = await signUp("pat@example.com", "Pat Example");
  await shareByInvitation(base, dataDir, { owner: sam, recipient: pat, modelId, email: "pat@example.com", role: "view" });
  const asked: string[] = [];
  const viewer = await connect(await signInAssistant(pat), (message) => (asked.push(message), "accept"));
  const theirs = { source: LEVEL_SCRIPT("level-3", "Level 3", 8000), reads: { levels: true } };
  const viewed = await call(viewer, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, script: theirs });
  expect(viewed).toMatchObject({ status: "previewed" });
  const refused = await call(viewer, "bim_apply_output", (viewed.apply_with as { args: Body }).args);
  expect(JSON.stringify(refused)).toContain("view-only");
  expect(asked).toEqual([]);
  expect(await levels()).toBe(2);
  await viewer.close();
}, 120_000);

test("an apply waiting for approval answers pending with the approvals link in time, then lands once approved and reads back saved", async () => {
  await app?.close();
  // The approvals page would keep the call far longer than an assistant waits: the tool answers pending first.
  await start(60_000, 400);
  const sam = await signUp("sam@example.com", "Sam Example");
  const modelId = await makeModel(sam, "Sample Warehouse");
  const before = (await app!.models.head(modelId))!;
  // The assistant shows an approval box but the person never answers there: it must not hold back the link.
  const access = await signInAssistant(sam);
  const client = await connect(access, () => new Promise<"accept">(() => {}));
  const script = { source: LEVEL_SCRIPT("level-later", "Level later", 4000), reads: { levels: true } };
  const preview = await call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, script });
  const args = (preview.apply_with as { args: Body }).args;

  // Every answer comes in time: pending while the script is checked again, then pending on the person's approval.
  const send = async () => {
    const started = Date.now();
    const answer = await call(client, "bim_apply_output", args);
    expect(Date.now() - started).toBeLessThan(20_000);
    return answer;
  };
  let pending = await send();
  const applyId = pending.apply_id;
  for (let i = 0; i < 50 && pending.waiting_for === "checking"; i++) pending = await send();
  expect(pending).toMatchObject({ status: "pending", waiting_for: "approval", apply_id: applyId });
  const id = String(pending.approval_url).match(new RegExp(`^${base}/approvals/([0-9a-f-]{36})$`))?.[1];
  expect(id).toBeDefined();
  expect(await app!.models.head(modelId)).toEqual(before);
  // Sent again before anyone approved: the same request, still pending, and still nothing saved.
  expect(await call(client, "bim_apply_output", args)).toMatchObject({ status: "pending", apply_id: pending.apply_id, approval_url: pending.approval_url });
  expect(await app!.models.head(modelId)).toEqual(before);

  const waiting = await connect(access);
  try {
    expect(await call(waiting, "bim_apply_output", args)).toMatchObject({
      status: "pending", apply_id: applyId, approval_url: pending.approval_url,
    });
  } finally {
    await waiting.close();
  }

  await post(`/approvals/${id}`, { decision: "approve" }, sam);
  let read: Body = {};
  for (let i = 0; i < 50; i++) {
    read = await call(client, "bim_apply_output", args);
    if (read.status !== "pending") break;
  }
  expect(read).toMatchObject({ status: "saved", revision: before.revision + 1, apply_id: pending.apply_id });
  expect((await app!.models.head(modelId))?.elements["level-later"]).toMatchObject({ kind: "level", name: "Level later" });
  // Read again: the one save, never a second.
  expect(await call(client, "bim_apply_output", args)).toMatchObject({ status: "saved", revision: before.revision + 1 });
  expect((await app!.models.head(modelId))?.revision).toBe(before.revision + 1);
  const page = await (await fetch(`${base}/approvals/${id}`, { headers: { cookie: sam } })).text();
  expect(page).toContain("Approved and applied by your assistant.");
  expect(page).not.toContain("applying it now");
  await client.close();

  // The transport may reconnect after receiving pending, with the same grant.
  // Read the original result rather than replaying the script on a newer head.
  const reconnected = await connect(access);
  try {
    expect(await call(reconnected, "bim_apply_output", args)).toMatchObject({
      status: "saved", revision: before.revision + 1, apply_id: applyId,
    });
    expect((await app!.models.head(modelId))?.revision).toBe(before.revision + 1);
  } finally {
    await reconnected.close();
  }

  // A second grant belonging to the same person cannot retrieve the receipt.
  const otherGrant = await connect(await signInAssistant(sam));
  try {
    let other = await call(otherGrant, "bim_apply_output", args);
    for (let i = 0; i < 50 && other.status === "pending"; i++) other = await call(otherGrant, "bim_apply_output", args);
    expect(other.status).not.toBe("pending");
    expect(other.apply_id).not.toBe(applyId);
    expect(other.status).not.toBe("saved");
  } finally {
    await otherGrant.close();
  }
}, 120_000);

/** A slow script check can answer pending before there is a page to open. */
async function waitForApplyApproval(client: Client, args: Body): Promise<Body> {
  let pending = await call(client, "bim_apply_output", args);
  for (let i = 0; i < 50 && pending.waiting_for === "checking"; i++) pending = await call(client, "bim_apply_output", args);
  expect(pending).toMatchObject({ status: "pending", waiting_for: "approval" });
  return pending;
}

test("a fresh transport replays saved creations and edits but checks a distinct branch preview", async () => {
  await app?.close();
  await start(60_000, 400);
  const owner = await signUp("owner@example.test", "Owner");
  const modelId = await makeModel(owner, "Branch reconnect");
  const access = await signInAssistant(owner);
  const client = await connect(access);
  const poller = await connect(access);
  const result = async (args: Body) => {
    let answer = await call(poller, "bim_apply_output", args);
    for (let i = 0; i < 50 && answer.status === "pending"; i++) answer = await call(poller, "bim_apply_output", args);
    return answer;
  };
  const previewArgs = async (branch: string, source: string) => {
    const preview = await call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, branch, script: { source } });
    expect(preview.status).toBe("previewed");
    return (preview.apply_with as { args: Body }).args;
  };
  const apply = async (args: Body) => {
    const pending = await waitForApplyApproval(client, args);
    const request = await waitingApproval(owner);
    await post(`/approvals/${request}`, { decision: "approve" }, owner);
    const saved = await result(args);
    expect(saved).toMatchObject({ status: "saved", apply_id: pending.apply_id });
    return { saved, args };
  };
  try {
    const create = `import { defineScript, branches } from "@permitzip/bim-script";
      export default defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) {
        branches.create(ctx, { name: "Review", from: "main" });
      } });`;
    const original = await previewArgs("main", create);
    const other = await previewArgs("main", create);
    expect(original.branch_creation_id).toEqual(expect.any(String));
    expect(other.branch_creation_id).toEqual(expect.any(String));
    expect(other.branch_creation_id).not.toBe(original.branch_creation_id);
    const created = await apply(original);
    expect(created.saved).toMatchObject({ action: "create", branch_result: "started" });
    const branch = (created.saved.branch as { id: string }).id;
    expect(await result(created.args)).toEqual(created.saved);
    // A second preview of identical source must check the live branch list.
    expect(await result(other)).toMatchObject({
      status: "refused", action: "create", nothing_changed: true, message: expect.stringContaining(`(${branch}) is already open`),
    });
    const summary = await call(client, "bim_model_summary", { project_id: HOSTED_PROJECT_ID, model_id: modelId, branch: "main" });
    expect(summary.branches).toEqual([expect.objectContaining({ id: branch, name: "Review" })]);
    const copy = `${modelId}~${branch}`;
    const revision = (await app!.models.headFor(modelId, copy))!.revision;
    const edit = await apply(await previewArgs(branch, LEVEL_SCRIPT("only-on-copy", "Copy level", 4000)));
    expect(await call(poller, "bim_apply_output", edit.args)).toEqual(edit.saved);
    const savedCopy = await app!.models.headFor(modelId, copy);
    expect(savedCopy?.revision).toBe(revision + 1);
    expect(savedCopy?.elements["only-on-copy"]).toMatchObject({ kind: "level", name: "Copy level" });
    expect((await app!.models.head(modelId))?.elements["only-on-copy"]).toBeUndefined();
  } finally {
    await client.close();
    await poller.close();
  }
}, 120_000);

test("a pending apply cannot land after its assistant grant is revoked, even with later page approval", async () => {
  await app?.close();
  await start(60_000, 400);
  const email = "sam@example.com";
  const sam = await signUp(email, "Sam Example");
  const modelId = await makeModel(sam, "Sample Warehouse");
  const before = await app!.models.head(modelId);
  const client = await connect(await signInAssistant(sam));
  try {
    const script = { source: LEVEL_SCRIPT("level-later", "Level later", 4000), reads: { levels: true } };
    const preview = await call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, script });
    const args = (preview.apply_with as { args: Body }).args;
    await waitForApplyApproval(client, args);
    const id = await waitingApproval(sam);
    const owner = (await app!.db.userByEmail(email))!;
    const [grant] = await app!.db.assistantGrantsOf(owner.id);
    expect((await post(`/connect/assistants/${grant!.id}/delete`, {}, sam)).status).toBe(200);
    expect(await app!.db.assistantGrantExists(grant!.id)).toBe(false);
    await post(`/approvals/${id}`, { decision: "approve" }, sam);
    for (let i = 0; i < 100 && (await app!.db.assistantApproval(id))?.state === "approved"; i++) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect((await app!.db.assistantApproval(id))?.state).toBe("failed");
    expect(await app!.models.head(modelId)).toEqual(before);
  } finally {
    await client.close();
  }
}, 120_000);

test("a deferred approval belongs to one exact selection preview and is marked applied only on its successful retry", async () => {
  const cookie = await signUp("sam@example.com", "Sam Example");
  const model_id = "selection-demo";
  const owner = await app?.db.userByEmail("sam@example.com");
  if (!owner || !app) throw new Error("no owner");
  // This fixture tests the assistant, not the hosted model publication journal.
  await app.models.create(model_id, "blank");
  await app.db.createModel({ id: model_id, ownerId: owner.id, name: "Sample Warehouse" });
  const client = await connect(await signInAssistant(cookie));
  const script = { source: LEVEL_SCRIPT("level-2", "Level 2", 4000), reads: { levels: true } };
  const head = await app?.models.head(model_id);
  if (!head) throw new Error("no model");
  const level = Object.values(head.elements).find((e) => e.kind === "level");
  if (!level) throw new Error("no level");
  const context = { version: 1, project_id: HOSTED_PROJECT_ID, model_id, branch_id: null, revision: head.revision, element_ids: [level.id] };
  const run = (kind: "plan" | "3d") => call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id, script, selection_context: { ...context, view: { kind } } });
  const waiting = async () => {
    const response = await fetch(`${base}/api/hosted/approvals/waiting`, { headers: { cookie } });
    const result = await response.json() as { waiting: Array<{ id: string }> };
    return result.waiting.map((item) => item.id);
  };
  try {
    const first = await run("plan");
    const other = await run("3d");
    expect(first).toMatchObject({ status: "previewed", nothing_changed: true });
    expect(other).toMatchObject({ status: "previewed", nothing_changed: true });
    const firstArgs = (first.apply_with as { args: Body }).args;
    const otherArgs = (other.apply_with as { args: Body }).args;
    expect(otherArgs.output_hash).not.toBe(firstArgs.output_hash);
    expect(await call(client, "bim_apply_output", firstArgs)).toMatchObject({ status: "not_approved" });
    const [id] = await waiting();
    expect(id).toBeDefined();
    expect(await (await fetch(`${base}/approvals/${id}`, { headers: { cookie } })).text()).toContain("Selection attached at Rev");
    await post(`/approvals/${id}`, { decision: "approve" }, cookie);
    expect(await call(client, "bim_apply_output", otherArgs)).toMatchObject({ status: "not_approved" });
    expect((await app?.models.head(model_id))?.revision).toBe(head.revision);
    const [otherId] = await waiting();
    expect(otherId).toBeDefined();
    expect(otherId).not.toBe(id);
    expect(await call(client, "bim_apply_output", firstArgs)).toMatchObject({ status: "saved" });
    expect(await (await fetch(`${base}/approvals/${id}`, { headers: { cookie } })).text()).toContain("Approved and applied by your assistant.");
    expect((await app?.models.head(model_id))?.revision).toBe(head.revision + 1);
  } finally { await client.close(); }
}, 120_000);

test("a reconnected assistant can discover and follow namespace pages or open the remaining topics (#1439)", async () => {
  const access = await signInAssistant(await signUp("reference@example.com", "Reference Reader"));
  const tool = "bim_script_reference";
  const args = { namespace: "routes", search: "route a drain", target_add_ons: [] };
  const first = await connect(access);
  const page = await call(first, tool, args).finally(() => first.close());
  expect(page.next_offset).toEqual(expect.any(Number));

  const fresh = await connect(access);
  try {
    const { tools } = await fresh.listTools();
    const schema = tools.find(t => t.name === tool)?.inputSchema;
    expect(schema?.properties?.offset).toMatchObject({ type: "integer", minimum: 0 });
    expect(schema?.required ?? []).not.toContain("offset");
    const next = await call(fresh, tool, { ...args, offset: page.next_offset });
    expect(next).toMatchObject({ namespace: args.namespace, search: args.search });
    const names = (next.recipes as { name: string }[]).map(r => r.name);
    expect(names).toContain("Grade a vent header back to its stack");

    // A cached schema still exposes topic, so both clients can reach the same recipes.
    expect(page.remaining_topics).toEqual(names);
    expect(page.read_more).toContain("topic");
    for (const topic of names) {
      expect(await call(fresh, tool, { topic, target_add_ons: args.target_add_ons })).toMatchObject({
        name: topic, kind: "recipe", example: expect.any(String),
      });
    }
  } finally { await fresh.close(); }
}, 120_000);

test("concurrent first calls after a restart keep both tool families through the next restart", async () => {
  const sam = await signUp("sam@example.com", "Sam Example");
  const access = await signInAssistant(sam);
  // Keep the MCP session across restarts without reusing a closed HTTP socket.
  const client = new Client({ name: "test-assistant", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", base), {
    requestInit: { headers: { authorization: `Bearer ${access}`, connection: "close" } },
  }));
  const tools = async () => {
    const names: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools({ cursor });
      names.push(...page.tools.map((tool) => tool.name));
      cursor = page.nextCursor;
    } while (cursor);
    return names;
  };
  const restart = async () => {
    await app?.close();
    await start();
    if (!app) throw new Error("no app");
    return app;
  };
  try {
    const expected = ["bim_list_view_annotations", "bim_schedule_read"];
    const initial = await tools();
    for (const name of expected) expect(initial).not.toContain(name);

    const { db, server } = await restart();
    // Hold the first SQLite read until both enable requests have arrived.
    const bothPosted = new Promise<void>((resolve) => {
      let posts = 0;
      server.on("request", (req) => {
        if (req.method === "POST" && req.url === "/mcp" && ++posts === 2) setImmediate(resolve);
      });
    });
    const read = db.assistantSession;
    const save = db.saveAssistantSession;
    const reads = jest.spyOn(db, "assistantSession").mockImplementationOnce(async (id) => {
      const row = await read(id);
      await bothPosted;
      return row;
    });
    // A slower first write must not overwrite the combined list.
    jest.spyOn(db, "saveAssistantSession").mockImplementationOnce(async (row) => {
      await new Promise<void>((resolve) => setImmediate(resolve));
      await save(row);
    });
    const replies = await Promise.all(["drafting", "model"].map((family) => call(client, "bim_enable_pack", { family })));
    for (const reply of replies) expect(reply.message).toContain("Turned on");
    expect(await tools()).toEqual(expect.arrayContaining(expected));
    expect(reads).toHaveBeenCalledTimes(1);
    await restart();
    expect(await tools()).toEqual(expect.arrayContaining(expected));
  } finally {
    await client.close();
  }
}, 30_000);

test("after a restart the assistant's session carries on, with its family on, and an approval still lands", async () => {
  const sam = await signUp("sam@example.com", "Sam Example");
  const modelId = await makeModel(sam, "Sample Warehouse");
  const client = await connect(await signInAssistant(sam));
  expect(await call(client, "bim_enable_pack", { family: EDIT_FAMILY })).toMatchObject({ message: expect.stringContaining("Turned on") });
  const waiting = await call(client, "bim_create_level", { project_id: HOSTED_PROJECT_ID, model_id: modelId, name: "Level 2", elevation_ft: 12 });
  expect(JSON.stringify(waiting)).toContain("awaiting_approval");
  const id = await waitingApproval(sam);

  await app?.close();
  await start();

  // The restart dropped the client's open connection; its next request (a new connection) finds the same session.
  const listed = await client.listTools().catch((err: unknown) => {
    if (!String(err).includes("fetch failed")) throw err;
    return client.listTools();
  });
  expect(listed.tools.map((t) => t.name)).toContain("bim_create_level");
  const page = await (await post(`/approvals/${id}`, { decision: "approve" }, sam)).text();
  expect(page).toContain("Approved and applied");
  expect(Object.values((await app?.models.head(modelId))?.elements ?? {}).filter((e) => e.kind === "level")).toHaveLength(2);
  await client.close();
}, 120_000);

test("a previewed script lands by its id after a restart, in a new session, and only for the person who sent it", async () => {
  const sam = await signUp("sam@example.com", "Sam Example");
  const modelId = await makeModel(sam, "Sample Warehouse");
  const access = await signInAssistant(sam);
  const client = await connect(access, () => "accept");
  const script = { source: LEVEL_SCRIPT("level-2", "Level 2", 4000), reads: { levels: true } };
  const checked = await call(client, "bim_check_output", { script });
  expect(checked).toMatchObject({ status: "ok" });
  const preview = await call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, script: { id: checked.script_id } });
  expect(preview).toMatchObject({ status: "previewed", script_id: checked.script_id });
  const args = (preview.apply_with as { args: Body }).args;
  expect(args.script).toEqual({ id: checked.script_id });
  await client.close().catch(() => undefined);

  await app?.close();
  await start();

  // Another person's assistant can't use the id, even on a model shared with them for editing.
  // The restart closed the connections this process keeps open to the app; the first request after it can pick one up and is sent again.
  const pat = await signUp("pat@example.com", "Pat Example").catch((err: unknown) => {
    if (!String(err).includes("fetch failed")) throw err;
    return signUp("pat@example.com", "Pat Example");
  });
  await shareByInvitation(base, dataDir, { owner: sam, recipient: pat, modelId, email: "pat@example.com", role: "edit" });
  const theirs = await connect(await signInAssistant(pat), () => "accept");
  expect(await call(theirs, "bim_apply_output", args)).toMatchObject({ status: "refused", message: expect.stringContaining("That preview has expired"), nothing_changed: true });
  await theirs.close();

  const again = await connect(access, () => "accept");
  expect(await call(again, "bim_apply_output", args)).toMatchObject({ status: "saved" });
  expect((await app?.models.head(modelId))?.elements["level-2"]).toMatchObject({ kind: "level", name: "Level 2" });
  await again.close();
}, 120_000);

test("an invited reviewer can read the shared change note but not its internal rationale, and unsharing ends the existing assistant's access", async () => {
  const authorEmail = "engineer@firm-a.example";
  const reviewerEmail = "coordinator@firm-b.example";
  const publicNote = "Moved the coordination datum above the beam.";
  const privateNote = "PILOT-INTERNAL-RATIONALE: Firm A is checking a field measurement.";
  const author = await signUp(authorEmail, "Firm A Engineer");
  const reviewer = await signUp(reviewerEmail, "Firm B Coordinator");
  const modelId = await makeModel(author, "Sample Coordination Building");
  const target = { project_id: HOSTED_PROJECT_ID, model_id: modelId };
  const authorAssistant = await connect(await signInAssistant(author), () => "accept");
  let reviewerAssistant: Client | undefined;
  try {
    const source = LEVEL_SCRIPT("coordination-datum", "Coordination datum", 4000)
      .replace("  run(ctx) {", "  run(ctx) {\n    ctx.note(" + JSON.stringify({ publicNote, privateNote }) + ");");
    const preview = await call(authorAssistant, "bim_run_script", { ...target, script: { source, reads: { levels: true } } });
    expect(preview).toMatchObject({ status: "previewed" });
    expect(JSON.stringify(preview)).not.toContain(privateNote);
    const applied = await call(authorAssistant, "bim_apply_output", (preview.apply_with as { args: Body }).args);
    expect(applied).toMatchObject({ status: "saved" });
    expect(JSON.stringify(applied)).not.toContain(privateNote);

    // Check what really landed, so a failed seed or dropped note cannot pass the privacy assertions.
    const head = await app?.models.head(modelId);
    const note = Object.values(head?.elements ?? {}).find((e) => e.kind === "determination" && e.determination.publicNote === publicNote);
    expect(note).toMatchObject({ kind: "determination", determination: { privateNote, publicNote } });

    reviewerAssistant = await connect(await signInAssistant(reviewer));
    expect(JSON.stringify(await call(reviewerAssistant, "bim_model_summary", target))).toContain("isn't in your account or shared with you");
    await shareByInvitation(base, dataDir, { owner: author, recipient: reviewer, modelId, email: reviewerEmail, role: "view" });

    const reads = { kinds: ["determination"] };
    const noteScript = (body: string) => [
      'import { defineScript } from "@permitzip/bim-script";',
      'export default defineScript({ kind: "layout", reads: { kinds: ["determination"] }, parameters: {},',
      '  run(ctx) {',
      body,
      '  }',
      '});',
    ].join("\n");
    const readSource = noteScript('ctx.report("notes", ctx.decisions.storybook({ key: "script.change_note", includePublicNotes: true, includePrivateNotes: true }).entries);');
    const summary = await call(reviewerAssistant, "bim_model_summary", target);
    expect(summary).toMatchObject({ provenance: { entries: [expect.objectContaining({ id: note?.id, hasPublicNote: true })] } });
    expect(JSON.stringify(summary)).not.toContain(privateNote);
    expect(JSON.stringify(summary.provenance)).not.toContain('"privateNote"');
    const viewed = await call(reviewerAssistant, "bim_run_script", { ...target, script: { source: readSource, reads } });
    expect(viewed).toMatchObject({ status: "reported", report: [
      { label: "notes", value: [expect.objectContaining({ id: note?.id, publicNote })] },
    ] });
    expect(JSON.stringify(viewed)).not.toContain(privateNote);
    expect(JSON.stringify(viewed.report)).not.toContain('"privateNote"');

    // A public decision with an internal-only note still counts as a decision.
    // Compare every public field, including titles and truncation metadata, after a warm read.
    const marker = "FIRM-A-ONLY-SECOND-MEASUREMENT";
    const decision = {
      subject: { kind: "model" }, key: "coordination.measurement", value: 4000, unit: "mm",
      reasoning: "Recorded against the datum.", decidedBy: "Engineer", privateNote: marker,
    };
    const saveSource = noteScript(`ctx.decisions.record(${JSON.stringify(decision)});`);
    const run = (client: Client, source: string) => call(client, "bim_run_script", { ...target, script: { source, reads } });
    const proposed = await run(authorAssistant, saveSource);
    expect(proposed).toMatchObject({ status: "previewed" });
    const saved = await call(authorAssistant, "bim_apply_output", (proposed.apply_with as { args: Body }).args);
    expect(saved).toMatchObject({ status: "saved" });
    expect(JSON.stringify([proposed, saved])).not.toContain(marker);
    const firstPage = (includePrivateNotes: boolean) => noteScript(
      `ctx.report("notes", ctx.decisions.storybook({ limit: 1, includePublicNotes: true, includePrivateNotes: ${includePrivateNotes} }));`,
    );
    const indexSource = firstPage(true);
    const ownerIndex = await run(authorAssistant, indexSource);
    expect(ownerIndex).toMatchObject({ status: "reported", report: [{ label: "notes", value: {
      entries: [expect.objectContaining({ key: decision.key, privateNote: marker, hasPublicNote: false })],
    } }] });
    const publicIndex = await run(authorAssistant, firstPage(false));
    const external = await run(reviewerAssistant, indexSource);
    expect(external).toMatchObject({ status: "reported", report: [{ label: "notes", value: {
      returned: 1, total: 2, more: 1, entries: [expect.objectContaining({ key: decision.key, hasPublicNote: false })],
    } }] });
    expect(external.report).toEqual(publicIndex.report);
    const updated = await call(reviewerAssistant, "bim_model_summary", target);
    expect(updated).toMatchObject({ provenance: { entries: expect.arrayContaining([expect.objectContaining({ key: decision.key })]) } });
    const routes = ["/api/projects/" + modelId + "/building-model", "/models/" + modelId + "/files"];
    const open = (path: string) => fetch(base + path, { headers: { cookie: reviewer }, redirect: "manual" });
    for (const path of routes) {
      const response = await open(path);
      expect(response.status).toBe(200);
      const visible = JSON.stringify([response.url, Array.from(response.headers.entries()), await response.text(), updated, external]);
      for (const hidden of [marker, "PILOT-INTERNAL-RATIONALE"]) expect(visible).not.toContain(hidden);
    }

    const reviewerId = (await app?.db.userByEmail(reviewerEmail))?.id;
    expect(reviewerId).toBeTruthy();
    const removed = await post("/models/" + modelId + "/share/" + reviewerId + "/delete", {}, author);
    expect(removed.status).toBe(200);
    expect(await removed.text()).toContain("They no longer have access.");
    const denied = await call(reviewerAssistant, "bim_model_summary", target);
    expect(JSON.stringify(denied)).toContain("isn't in your account or shared with you");
    expect(denied.provenance).toBeUndefined();
    const deniedRun = await call(reviewerAssistant, "bim_run_script", { ...target, script: { source: readSource, reads } });
    expect(JSON.stringify(deniedRun)).toContain("isn't in your account or shared with you");
    expect(deniedRun.report).toBeUndefined();
    for (const path of routes) {
      const response = await open(path);
      expect([403, 404]).toContain(response.status);
      const body = await response.text();
      for (const hidden of [marker, publicNote, "Sample Coordination Building"]) expect(body).not.toContain(hidden);
    }
    const revoked = await run(reviewerAssistant, indexSource);
    expect(JSON.stringify(revoked)).toContain("isn't in your account or shared with you");
    expect(revoked.report).toBeUndefined();
    // Sharing never removed the underlying note or the owner's ability to read the model.
    const authorSummary = await call(authorAssistant, "bim_model_summary", target);
    expect(authorSummary).toMatchObject({ provenance: { entries: expect.arrayContaining([expect.objectContaining({ id: note?.id, privateNote })]) } });
    const internal = await call(authorAssistant, "bim_run_script", { ...target, script: { source: readSource, reads } });
    expect(internal).toMatchObject({ status: "reported", report: [{ label: "notes", value: [expect.objectContaining({ id: note?.id, privateNote, publicNote })] }] });
    expect((await app?.models.head(modelId))?.elements[note?.id ?? ""]).toMatchObject({ determination: { privateNote } });
  } finally {
    await Promise.all([authorAssistant.close(), reviewerAssistant?.close()]);
  }
}, 120_000);

test("only the hosted owner's assistant can read internal notes on an admitted saved copy after restart", async () => {
  const ownerEmail = "scope-owner@example.test";
  const memberEmail = "scope-member@example.test";
  const owner = await signUp(ownerEmail, "Example owner");
  const member = await signUp(memberEmail, "Example team member");
  confirmAddress(dataDir, memberEmail);
  const modelId = await makeModel(owner, "Synthetic note model");
  const ownerRow = (await app!.db.userByEmail(ownerEmail))!;
  const memberRow = (await app!.db.userByEmail(memberEmail))!;
  seedTeamShare(path.join(dataDir, "accounts.sqlite"), { id: "review-team", name: "Named reviewers", ownerId: ownerRow.id, memberId: memberRow.id, modelId, role: "edit" });
  const ownerAssistant = await connect(await signInAssistant(owner), () => "accept");
  const memberAssistant = await connect(await signInAssistant(member));
  const privateNote = "EXAMPLE-NOTE-OWNER-SCOPE: Check this datum before release.";
  const publicNote = "Example change for review.";
  const open = (cookie: string, user: { id: string; display_name: string }) => AgentSession.open({
    url: `${base.replace(/^http/, "ws")}/sync`, token: "local", modelId,
    actor: { id: user.id, kind: "human", name: user.display_name }, timeoutMs: 4000,
    socketFactory: (url, handles) => {
      const ws = new WebSocket(url, { headers: { cookie } });
      ws.on("open", handles.onOpen);
      ws.on("message", (data) => handles.onMessage(data.toString()));
      ws.on("close", (_code, reason) => handles.onClose(reason.toString()));
      ws.on("error", (error) => handles.onClose(error.message));
      return ws;
    },
  });
  const reads = { kinds: ["determination"] };
  const readSource = `import { defineScript } from "@permitzip/bim-script";
    export default defineScript({ kind: "layout", reads: { kinds: ["determination"] }, parameters: {}, run(ctx) {
      ctx.report("notes", ctx.decisions.storybook({ key: "script.change_note", includePublicNotes: true, includePrivateNotes: true }).entries);
    } });`;
  const summary = (client: Client, target: string) => call(client, "bim_model_summary", { project_id: HOSTED_PROJECT_ID, model_id: target });
  const read = (client: Client, target: string) => call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: target, script: { source: readSource, reads } });
  try {
    const noteSource = LEVEL_SCRIPT("example-datum", "Example datum", 3500)
      .replace("  run(ctx) {", "  run(ctx) {\n    ctx.note(" + JSON.stringify({ publicNote, privateNote }) + ");");
    const preview = await call(ownerAssistant, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, script: { source: noteSource, reads: { levels: true } } });
    expect(await call(ownerAssistant, "bim_apply_output", (preview.apply_with as { args: Body }).args)).toMatchObject({ status: "saved" });
    expect((await app!.db.accessTo(memberRow.id, modelId))?.access).toBe("edit");
    expect(await summary(memberAssistant, modelId)).toMatchObject({ provenance: { entries: [expect.objectContaining({ hasPublicNote: true })] } });
    expect(JSON.stringify(await summary(memberAssistant, modelId))).not.toContain(privateNote);

    const ownerMain = await open(owner, ownerRow);
    const memberMain = await open(member, memberRow);
    let branchId: string;
    try {
      const named = await ownerMain.lineageRequest({ type: "lineage_create", name: "Owner review copy", role: "private_option" });
      if (named.type !== "lineage_saved") throw new Error(JSON.stringify(named));
      branchId = named.lineage.id;
      const memberOnly = await memberMain.lineageRequest({ type: "lineage_create", name: "Member review copy", role: "private_option" });
      if (memberOnly.type !== "lineage_saved") throw new Error(JSON.stringify(memberOnly));
      const forbidden = await summary(ownerAssistant, `${modelId}~${memberOnly.lineage.id}`);
      expect(forbidden.provenance).toBeUndefined();
      expect(JSON.stringify(forbidden)).not.toContain(privateNote);
    } finally { ownerMain.close(); memberMain.close(); }
    const copyId = `${modelId}~${branchId}`;
    const grantPath = `/models/${modelId}/copy-access/${branchId}`;
    expect((await post(grantPath, { email: memberEmail, copy_access: "edit" }, owner)).status).toBe(303);
    expect(await read(ownerAssistant, copyId)).toMatchObject({ status: "reported", report: [{ label: "notes", value: [expect.objectContaining({ privateNote, publicNote })] }] });
    expect(await summary(ownerAssistant, copyId)).toMatchObject({ provenance: { entries: [expect.objectContaining({ privateNote })] } });
    const masked = await read(memberAssistant, copyId);
    expect(masked).toMatchObject({ status: "reported", report: [{ label: "notes", value: [expect.objectContaining({ publicNote })] }] });
    expect(JSON.stringify(masked)).not.toContain(privateNote);
    const external = await call(ownerAssistant, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: copyId, script: { reads: {}, source: `import { defineScript } from "@permitzip/bim-script";
      export default defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) { ctx.export({ target: "ifc", scope: { kind: "model" }, label: "External copy", fileName: "external-copy.ifc" }); } });` } });
    expect(external).toMatchObject({ status: "reported", exported_files: [expect.objectContaining({ target: "ifc" })] });
    const [{ download_url }] = external.exported_files as [{ download_url: string }];
    const file = await fetch(download_url, { headers: { cookie: owner } });
    expect(file.status).toBe(200);
    expect(await file.text()).not.toContain(privateNote);

    expect((await post(grantPath, { recipient: memberRow.id, copy_access: "remove" }, owner)).status).toBe(303);
    const removed = await read(memberAssistant, copyId);
    expect(removed.report).toBeUndefined();
    expect(JSON.stringify(removed)).not.toContain(privateNote);
    await app!.close();
    await start();
    // Same signed-in assistant session and same saved scope across a server restart.
    await ownerAssistant.listTools().catch((err: unknown) => {
      if (!String(err).includes("fetch failed")) throw err;
      return ownerAssistant.listTools();
    });
    expect(await summary(ownerAssistant, copyId)).toMatchObject({ provenance: { entries: [expect.objectContaining({ privateNote })] } });
    const [grant] = await app!.db.assistantGrantsOf(ownerRow.id);
    expect(grant).toBeDefined();
    const ended = await post(`/connect/assistants/${grant!.id}/delete`, {}, owner);
    expect(ended.status).toBe(200);
    await expect(summary(ownerAssistant, copyId)).rejects.toThrow();
  } finally { await Promise.all([ownerAssistant.close(), memberAssistant.close()]); }
});

test.each([
  { name: "lands the original preview on its branch", advance: "none" },
  // #1401: a later edit that touches nothing the preview changes or reads leaves the approval good: it lands, rebased.
  { name: "lands the original preview, rebased, after its branch moves elsewhere", advance: "disjoint" },
  { name: "refuses the original preview after its branch changes what it changes", advance: "overlap" },
] as const)("a deferred script approval across restarts: $name", async ({ advance }) => {
  const sam = await signUp("sam@example.com", "Sam Example");
  const pat = await signUp("pat@example.com", "Pat Example");
  const modelId = await makeModel(sam, "Sample Warehouse");
  const access = await signInAssistant(sam);
  const owner = await app!.db.userByEmail("sam@example.com");
  if (!owner) throw new Error("no model owner");
  const host = await app!.models.host(modelId);
  const mainBefore = await host.main.sequencer.head();
  // A new model requires review until its owner explicitly opts out.
  expect(branchApprovalsOf(mainBefore.settings)).toBe("each_step");
  const branch = await host.registry.create({ baseModelId: modelId, name: "Option A", baseRevision: mainBefore.revision, createdBy: owner.id });
  const other = await host.registry.create({ baseModelId: modelId, name: "Option B", baseRevision: mainBefore.revision, createdBy: owner.id });
  const branchHead = (requested: string) => app!.models.headFor(modelId, requested);
  const branchBefore = await branchHead(branch.modelId);
  const otherBefore = await branchHead(other.modelId);
  if (!branchBefore || !otherBefore) throw new Error("no options");

  // A read of healthz also lets the local fetch pool drop the closed connection.
  const restart = async () => {
    await app!.close();
    await start();
    const health = () => fetch(base + "/healthz");
    const ready = await health().catch((err: unknown) => {
      if (!String(err).includes("fetch failed")) throw err;
      return health();
    });
    expect(ready.status).toBe(200);
    await ready.json();
  };

  const script = { source: LEVEL_SCRIPT("approved-level", "Approved Level", 4200), reads: { levels: true } };
  const client = await connect(access);
  let args: Body;
  try {
    const preview = await call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: branch.modelId, script });
    expect(preview).toMatchObject({
      status: "previewed", script_id: expect.any(String),
      changes: { creates: 1, edits: 0, deletes: 0 },
    });
    args = (preview.apply_with as { args: Body }).args;
    expect(args).toMatchObject({
      model_id: branch.modelId, base_revision: branchBefore.revision,
      script: { id: preview.script_id }, output_hash: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
    });
    // Let the call return, even though no person has approved yet.
    expect(await call(client, "bim_apply_output", args)).toMatchObject({
      status: "not_approved", nothing_changed: true,
      message: expect.stringContaining("send exactly the same request again"),
    });
    expect(await branchHead(branch.modelId)).toEqual(branchBefore);
  } finally {
    await client.close();
  }
  const id = await waitingApproval(sam);
  const approvalUrl = "/approvals/" + id;

  await restart();
  // A second signed-in person cannot see the owner's pending request.
  const notTheirs = await fetch(base + approvalUrl, { headers: { cookie: pat } });
  expect(notTheirs.status).toBe(404);
  await notTheirs.text();
  const pending = await fetch(base + approvalUrl, { headers: { cookie: sam } });
  expect(pending.status).toBe(200);
  expect(await pending.text()).toContain("Sample Warehouse");
  const approval = await post(approvalUrl, { decision: "approve" }, sam);
  expect(approval.status).toBe(200);
  expect(await approval.text()).toContain("Tell your assistant to send it again");
  expect(await branchHead(branch.modelId)).toEqual(branchBefore);

  await restart();
  if (advance !== "none") {
    // A separate human edit advances the same branch before the assistant retries: elsewhere, or the very level the preview makes.
    const reloaded = await app!.models.host(modelId);
    const served = await reloaded.open(branch.modelId);
    if (!served) throw new Error("no option after restart");
    const levelId = advance === "overlap" ? "approved-level" : "human-level";
    expect(await served.sequencer.submit({
      idempotencyKey: "human-adds-another-level", baseRevision: branchBefore.revision,
      actor: { id: owner.id, name: owner.display_name, kind: "human" },
      command: { type: "create_level", levelId, name: "Human Level", elevationMm: 8000 },
    })).toMatchObject({ status: "committed" });
  }
  const beforeRetry = await branchHead(branch.modelId);
  const retry = await connect(access);
  try {
    const result = await call(retry, "bim_apply_output", args);
    if (advance === "overlap") {
      expect(result).toMatchObject({ nothing_changed: true });
      expect(["stale_preview", "refused", "stopped"]).toContain(result.status);
      expect(beforeRetry?.elements["approved-level"]).toMatchObject({ name: "Human Level" });
      expect(await branchHead(branch.modelId)).toEqual(beforeRetry);
    } else if (advance === "disjoint") {
      expect(result).toMatchObject({ status: "saved", rebased_from_revision: branchBefore.revision });
      const landed = await branchHead(branch.modelId);
      expect(landed?.elements["human-level"]).toMatchObject({ name: "Human Level" });
      expect(landed?.elements["approved-level"]).toMatchObject({ kind: "level", name: "Approved Level", elevationMm: 4200 });
    } else {
      expect(result).toMatchObject({ status: "saved" });
      const landed = await branchHead(branch.modelId);
      expect(landed?.revision).toBe(branchBefore.revision + 1);
      expect(landed?.elements["approved-level"]).toMatchObject({ kind: "level", name: "Approved Level", elevationMm: 4200 });
      const finished = await fetch(base + approvalUrl, { headers: { cookie: sam } });
      expect(await finished.text()).toContain("Approved and sent again by your assistant.");
    }
  } finally {
    await retry.close();
  }
  expect(await app!.models.head(modelId)).toEqual(mainBefore);
  expect(await branchHead(other.modelId)).toEqual(otherBefore);
}, 120_000);

test("bim_run_script attaches inline MCP PNG image blocks for view, sheet and markup renders", async () => {
  const sam = await signUp("render-sam@example.com", "Render Sam");
  const modelId = await makeModel(sam, "Rendered Warehouse");
  const access = await signInAssistant(sam);
  const client = await connect(access);
  try {
    const source = `import { building, defineScript, documents, markups, units } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "view", "sheet", "viewport", "drawing_item"] },
  parameters: {},
  run(ctx) {
    const level = ctx.model.levels()[0]!.id;
    building.walls(ctx, {
      level,
      points: [
        { x: units.ft(0), y: units.ft(0) },
        { x: units.ft(20), y: units.ft(0) },
        { x: units.ft(20), y: units.ft(14) },
        { x: units.ft(0), y: units.ft(14) },
      ],
      closed: true,
      thickness: units.in(6),
      height: units.ft(10),
    });
    const plan = documents.planView(ctx, { name: "Level 1 Plan", level });
    const sheet = documents.sheet(ctx, { number: "A-101", name: "Floor Plan" });
    documents.place(ctx, sheet, plan, { x: units.mm(250), y: units.mm(250) });
    markups.callout(ctx, sheet, {
      at: { x: 250, y: 250 },
      text: "Verify clearance",
      color: "#dc2626",
    });
    documents.renderView(ctx, plan, { maxPx: 512 });
    markups.renderSheet(ctx, sheet, { maxPx: 512 });
  },
});`;
    const raw = await client.callTool({
      name: "bim_run_script",
      arguments: {
        project_id: HOSTED_PROJECT_ID,
        model_id: modelId,
        script: { source, reads: { levels: true, kinds: ["wall", "view", "sheet", "viewport", "drawing_item"] } },
      },
    });
    const content = (raw.content ?? []) as { type: string; text?: string; data?: string; mimeType?: string }[];
    const textPart = content.find((c) => c.type === "text");
    expect(textPart?.text).toBeTruthy();
    const parsed = JSON.parse(textPart!.text!) as {
      status?: string;
      render_note?: string;
      rendered_images?: { kind: string; width_px: number; height_px: number }[];
    };
    if (parsed.status !== "previewed") throw new Error(`Expected previewed: ${JSON.stringify(parsed)}`);
    expect(parsed.status).toBe("previewed");
    expect(parsed.render_note).toBeUndefined();
    expect(parsed.rendered_images).toHaveLength(2);
    expect(parsed.rendered_images?.map((im) => im.kind)).toEqual(["view", "sheet"]);
    for (const im of parsed.rendered_images ?? []) {
      expect(im.width_px).toBeGreaterThan(0);
      expect(im.height_px).toBeGreaterThan(0);
    }
    const imageParts = content.filter((c) => c.type === "image");
    expect(imageParts).toHaveLength(2);
    for (const img of imageParts) {
      expect(img.mimeType).toBe("image/png");
      expect(typeof img.data).toBe("string");
      const bytes = Buffer.from(img.data ?? "", "base64");
      // PNG magic header: 89 50 4E 47 0D 0A 1A 0A
      expect(bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
      expect(bytes.length).toBeGreaterThan(500);
    }
  } finally {
    await client.close();
  }
}, 60_000);

function openMain(author: string, baseId: string, principal: { id: string; display_name: string }) {
  return AgentSession.open({
    url: `${base.replace(/^http/, "ws")}/sync`, token: "local", modelId: baseId,
    actor: { id: principal.id, kind: "human", name: principal.display_name }, timeoutMs: 4000,
    socketFactory: (url, handles) => {
      const ws = new WebSocket(url, { headers: { cookie: author } });
      ws.on("open", handles.onOpen);
      ws.on("message", (data) => handles.onMessage(data.toString()));
      ws.on("close", (_code, reason) => handles.onClose(reason.toString()));
      ws.on("error", (error) => handles.onClose(error.message));
      return ws;
    },
  });
}

async function proposalFixture() {
  const email = "proposal-author@example.test";
  const author = await signUp(email, "Proposal author");
  const viewerEmail = "proposal-viewer@example.test";
  const viewer = await signUp(viewerEmail, "Proposal viewer");
  const baseId = await makeModel(author, "Workshop");
  await shareByInvitation(base, dataDir, { owner: author, recipient: viewer, modelId: baseId, email: viewerEmail, role: "view" });
  const principal = await app!.db.userByEmail(email);
  if (!principal) throw new Error("No signed-in owner");
  const main = await openMain(author, baseId, principal);
  const made = await main.request({ type: "branch_create", name: "Option A" }).finally(() => main.close());
  if (made.type !== "branch_saved") throw new Error("No branch");
  const branchId = made.branch.branchId;
  const modelId = made.branch.modelId;
  const branch = await openMain(author, modelId, principal);
  // The editor's own merge requests, as its Propose merge dialog and Checklist send them.
  const merges = async (request: Body, status = 200) => {
    const response = await fetch(base + "/api/hosted/merges", {
      method: "POST", headers: { cookie: author, origin: base, "x-merge-user": principal.id, "content-type": "application/json" },
      body: JSON.stringify({ projectId: baseId, request }),
    });
    expect(response.status).toBe(status);
    return await response.json() as Body;
  };
  const listed = async () => (await merges({ action: "list" })).proposals as Body[];
  const client = await connect(await signInAssistant(author));
  const viewerClient = await connect(await signInAssistant(viewer), () => "accept");
  return { author, principal, baseId, branchId, branch, modelId, merges, listed, client, viewerClient };
}

test("a hosted merge preview shows the editor's findings before submission and distinguishes a repaired branch", async () => {
  const { branchId, branch, modelId, merges, listed, client, viewerClient } = await proposalFixture();
  const run = (agent: Client, step: "checks" | "propose") => call(agent, "bim_run_script", {
    project_id: HOSTED_PROJECT_ID, model_id: modelId, script: { source: KIT_EXAMPLE_SOURCES["merge-proposal-checks"]! }, values: { step },
  });
  try {
    expect(await branch.edit({ type: "create_sheet", sheetId: "option-a-sheet", number: "A-102", name: "PLAN",
      fields: { client: "Sample Regional Transit Authority, Capital Programs and Facilities Design Division" } },
      { idempotencyKey: "option-a-sheet" })).toMatchObject({ status: "saved" });
    const comparison = await branch.mergeRequest({ type: "merge_preview" });
    if (comparison.type !== "merge_preview_result") throw new Error("No merge preview");
    const { branchName, baseRevision, branchHead, mainHead, parts } = comparison.preview;
    const preview = await run(client, "propose");
    expect(preview).toMatchObject({ status: "previewed", nothing_changed: true, approval: "ask_every_time",
      proposal: { branch_head: branchHead, target_head: mainHead, checks: expect.any(String),
        check_results: { revision: branchHead, scope: { model: "source", baseRevision, targetRevision: mainHead },
          complete: true, counts: { error: 1 }, top: [expect.objectContaining({ check: "sheet", rule: "title_block_overflow", sheet: "A-102" })] } } });
    const refused = await run(viewerClient, "propose");
    expect(refused).toMatchObject({ status: "has_issues", nothing_changed: true, message: expect.stringContaining("needs edit access") });
    expect(refused).not.toHaveProperty("proposal");
    expect(JSON.stringify(refused)).not.toContain("title_block_overflow");
    expect(await listed()).toEqual([]);

    // Submit from the editor and compare its findings with the previous script preview.
    const { id } = await merges({ action: "propose", body: { branchId, branchName, baseRevision, branchHead, mainHead, digests: parts.map(p => p.deltaDigest) } });
    const pull = (await merges({ action: "pullGet", id })).pull as Body;
    expect(pull.checks).toMatchObject((preview.proposal as { check_results: Body }).check_results);

    expect(await branch.edit({ type: "set_sheet_properties", sheetId: "option-a-sheet", fields: { client: "Sample" } },
      { idempotencyKey: "repair-sheet" })).toMatchObject({ status: "saved" });
    expect(await run(client, "checks")).toMatchObject({ status: "reported", report: [{ value: { proposals: [
      { id, sourceChanged: true, counts: { error: 1 }, checkedRevision: branchHead },
    ] } }] });
    expect(await run(client, "propose")).toMatchObject({ status: "previewed", nothing_changed: true,
      proposal: { refreshes: id, check_results: { revision: branchHead + 1, complete: true, total: 0, top: [] } } });
    expect((await merges({ action: "pullGet", id })).pull).toMatchObject({ branchHead });
  } finally { branch.close(); await Promise.all([client.close(), viewerClient.close()]); }
}, 180_000);

test("an approved script saves the editor's merge proposal for the person, and only after approval each time", async () => {
  const { author, principal, baseId, branchId, branch, modelId, merges, listed, client, viewerClient } = await proposalFixture();
  const script = (body: string) => ({ reads: {}, source: `import { defineScript, branches } from "@permitzip/bim-script";
    export default defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) { ${body} } });` });
  const run = (agent: Client, body: string, model_id = modelId) => call(agent, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id, script: script(body) });
  const propose = 'branches.proposeMerge(ctx, { summary: "Ready for review" });';
  const approve = async (args: Body) => {
    const waiting = await call(client, "bim_apply_output", args);
    expect(waiting).toMatchObject({ status: "not_approved" });
    await approveOnPage(author, String(waiting.message).match(/\/approvals\/([0-9a-f-]{36})/)![1]!);
    return call(client, "bim_apply_output", args);
  };
  try {
    expect(await branch.edit({ type: "create_level", levelId: "option-a-level", name: "Option A level", elevationMm: 3600 },
      { idempotencyKey: "option-a-level" })).toMatchObject({ status: "saved" });
    // Main's owner lets agent work on development branches land without a per-step approval.
    const rule = await call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: baseId, branch: "main", script: { source: APPROVALS_SCRIPT("none") } });
    expect(await approve((rule.apply_with as { args: Body }).args)).toMatchObject({ status: "saved" });
    const control = await call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId, script: { source: LEVEL_SCRIPT("rule-control", "Rule control", 7200) } });
    expect(control).toMatchObject({ status: "previewed", lands_without_approval: true });
    const mainBefore = await app!.models.head(baseId);
    const branchBefore = await app!.models.headFor(baseId, modelId);
    expect(await listed()).toEqual([]);
    // Other proposals may sit on branches this person can't review: no proposal read is not "none".
    const unread = await run(client, 'ctx.report("Current", branches.current(ctx));');
    expect(unread).toMatchObject({ status: "reported", report: [{ value: { id: branchId, name: "Option A" } }] });
    expect((unread.report as [{ value: Body }])[0].value).not.toHaveProperty("proposal");

    // The preview reads what the editor would propose and submits nothing, even under the branch rule.
    const preview = await run(client, propose);
    expect(preview).toMatchObject({
      status: "previewed", kind: "branch_action", branch_action: { action: "propose_merge", summary: "Ready for review" },
      approval: "ask_every_time", approval_reasons: ["Saving a proposal requires approval each time. This does not approve or apply the merge."],
      proposal: { branch: { id: branchId, name: "Option A" }, target: "Main", branch_head: branchBefore!.revision, target_head: mainBefore.revision,
        parts: [{ element_count: 1, delta_digest: expect.stringMatching(/^[0-9a-f]{64}$/) }], conflicts: [] },
      nothing_changed: true,
    });
    expect(preview).not.toHaveProperty("lands_without_approval");
    expect(preview.message).toContain("Nothing is submitted until the person approves it.");
    const args = (preview.apply_with as { args: Body }).args;
    expect(args).toMatchObject({ approval: "ask_every_time" });
    expect(await listed()).toEqual([]);
    expect(await app!.models.head(baseId)).toEqual(mainBefore);
    expect(await app!.models.headFor(baseId, modelId)).toEqual(branchBefore);

    // A viewer's assistant can't propose it, and nobody is asked.
    const refused = await run(viewerClient, propose);
    expect(refused).toMatchObject({ status: "has_issues", nothing_changed: true,
      message: "No proposal was made. Proposing “Option A” needs edit access to it and to Main. Ask the model's owner for access." });
    expect(refused.apply_with).toBeUndefined();
    expect(await listed()).toEqual([]);

    // The apply asks the person even though the branch rule allows unattended work; until then nothing is saved.
    const saved = await approve(args);
    expect(saved).toMatchObject({ status: "saved", kind: "branch_action", action: "propose_merge", branch_result: "proposed", refreshed: false,
      proposal_id: expect.any(String), message: expect.stringContaining("Nothing was approved or applied") });
    expect(saved.approved_by).not.toBe("branch_rule");
    const proposalId = saved.proposal_id as string;
    const proposals = await listed();
    expect(proposals).toEqual([expect.objectContaining({
      id: proposalId, branchId, branchName: "Option A", targetName: "Main", status: "open", proposedBy: principal.id,
      branchHead: branchBefore!.revision, mainHead: mainBefore.revision, parts: [expect.objectContaining({ elementCount: 1 })],
    })]);

    // The editor proposing the same heads finds the identical proposal: same id, refreshed.
    const previewed = await branch.mergeRequest({ type: "merge_preview" });
    if (previewed.type !== "merge_preview_result") throw new Error(JSON.stringify(previewed));
    const { branchName, baseRevision, branchHead, mainHead, parts } = previewed.preview;
    const pin = { branchId, branchName, baseRevision, branchHead, mainHead, digests: parts.map(p => p.deltaDigest) };
    expect(pin.digests).toEqual([(preview.proposal as { parts: { delta_digest: string }[] }).parts[0]!.delta_digest]);
    expect(await merges({ action: "propose", body: pin })).toEqual({ id: proposalId, refreshed: true });
    expect(await listed()).toEqual(proposals);

    // The assistant's proposal names the person, then the assistant acting for them.
    const agentAgain = await run(client, propose);
    expect(agentAgain).toMatchObject({ status: "previewed", proposal: { refreshes: proposalId } });
    const again = await approve((agentAgain.apply_with as { args: Body }).args);
    expect(again).toMatchObject({ status: "saved", branch_result: "proposed", proposal_id: proposalId, refreshed: true });
    expect(await listed()).toEqual(proposals);
    const pull = (await merges({ action: "pullGet", id: proposalId })).pull as Body;
    expect(pull).toMatchObject({ id: proposalId, author: { id: principal.id }, body: "Ready for review", status: "open",
      events: [{ kind: "opened", author: { id: principal.id }, agent: { name: "Test Assistant" }, body: "Ready for review" }] });

    // A script reads the waiting proposal on its branch.
    const read = await run(client, 'ctx.report("Current", branches.current(ctx)); ctx.report("List", branches.list(ctx));');
    const [current, list] = read.report as [{ value: Body }, { value: Body[] }];
    expect(current.value).toMatchObject({ id: branchId, proposal: { id: proposalId, state: "open", branchHead: branchBefore!.revision, mainHead: mainBefore.revision } });
    expect(list.value.find(b => b.id === branchId)).toMatchObject({ proposal: { id: proposalId, state: "open" } });
    const example = await call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId,
      script: { source: KIT_EXAMPLE_SOURCES["merge-proposal-checks"]! }, values: { step: "checks" } });
    expect(example).toMatchObject({ status: "reported", report: [{ label: "1 merge proposal", value: { proposals: [{ id: proposalId, branch: "Option A", branchHead: branchBefore!.revision, checkScope: { model: "source", baseRevision, targetRevision: mainHead }, summary: "Ready for review", checksComplete: expect.any(Boolean) }] } }] });
    const exampleProposal = await call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: modelId,
      script: { source: KIT_EXAMPLE_SOURCES["merge-proposal-checks"]! }, values: { step: "propose" } });
    expect(exampleProposal).toMatchObject({ status: "previewed", approval: "ask_every_time", proposal: { target: "Main", refreshes: proposalId } });

    // Nothing landed on Main or changed the branch.
    expect(await app!.models.head(baseId)).toEqual(mainBefore);
    expect(await app!.models.headFor(baseId, modelId)).toEqual(branchBefore);

    // Main moves after a preview: the person is asked about the proposal as it stands now, and nothing is saved until then.
    const late = await run(client, propose);
    expect(late).toMatchObject({ status: "previewed", proposal: { target_head: mainBefore.revision } });
    const onMain = await openMain(author, baseId, principal);
    expect(await onMain.edit({ type: "create_level", levelId: "main-later", name: "Main later", elevationMm: 9000 },
      { idempotencyKey: "main-later" }).finally(() => onMain.close())).toMatchObject({ status: "saved" });
    const asked = await call(client, "bim_apply_output", (late.apply_with as { args: Body }).args);
    expect(asked).toMatchObject({ status: "not_approved" });
    const page = await (await fetch(base + String(asked.message).match(/\/approvals\/[0-9a-f-]{36}/)![0], { headers: { cookie: author } })).text();
    expect(page).toContain(`at Rev ${branchBefore!.revision} into Main at Rev ${mainBefore.revision + 1}`);
    expect(await listed()).toEqual(proposals);

    // Commenting promotes the proposal into a full pull request. The same
    // script must refresh its comparison without replacing the discussion.
    const discussed = (await merges({ action: "pullComment", id: proposalId, version: pull.version, body: "Keep this thread" })).pull as Body;
    const refresh = await run(client, 'branches.proposeMerge(ctx, { summary: "Updated comparison" });');
    expect(refresh).toMatchObject({ status: "previewed", approval: "ask_every_time", nothing_changed: true,
      proposal: { refreshes: proposalId, pull_version: discussed.version, target_head: mainBefore.revision + 1 } });
    expect((await merges({ action: "pullGet", id: proposalId })).pull).toMatchObject({ mainHead: mainBefore.revision });
    const refreshed = await approve((refresh.apply_with as { args: Body }).args);
    expect(refreshed).toMatchObject({ status: "saved", refreshed: true });
    const updated = (await merges({ action: "pullGet", id: proposalId })).pull as Body;
    expect(updated).toMatchObject({ id: proposalId, status: "open", body: "Ready for review", mainHead: mainBefore.revision + 1,
      checks: { revision: branchBefore!.revision, scope: { model: "source", baseRevision, targetRevision: mainBefore.revision + 1 },
        words: expect.stringContaining("Rebase and refresh") },
      canMerge: false, threads: [{ comments: [{ body: "Keep this thread" }] }] });
    expect((updated.events as Body[]).at(-1)).toMatchObject({ kind: "refreshed", agent: { name: "Test Assistant" },
      author: { id: principal.id }, body: expect.stringContaining("Updated comparison") });
    expect((await app!.models.head(baseId)).revision).toBe(mainBefore.revision + 1);
    expect(await app!.models.headFor(baseId, modelId)).toEqual(branchBefore);
  } finally { branch.close(); await Promise.all([client.close(), viewerClient.close()]); }
}, 180_000);

test("hosted consent for a nested copy respects a parent's read grant withdrawn after checkout", async () => {
  const ownerEmail = "review-owner@example.test";
  const editorEmail = "review-editor@example.test";
  const owner = await signUp(ownerEmail, "Review owner");
  const editor = await signUp(editorEmail, "Review editor");
  const baseId = await makeModel(owner, "Workshop");
  await shareByInvitation(base, dataDir, { owner, recipient: editor, modelId: baseId, email: editorEmail, role: "edit" });
  const principal = (await app!.db.userByEmail(ownerEmail))!;
  const editorRow = (await app!.db.userByEmail(editorEmail))!;
  const main = await openMain(owner, baseId, principal);
  const copy = async (name: string, from?: string) => {
    const created = await main.lineageRequest({ type: "lineage_create", name, role: "private_option", ...(from ? { from } : {}) });
    if (created.type !== "lineage_saved") throw new Error(JSON.stringify(created));
    return created.lineage.id;
  };
  const prompts: string[] = [];
  const guest = await connect(await signInAssistant(editor), message => (prompts.push(message), "accept"));
  const control = await connect(await signInAssistant(owner));
  try {
    const parent = await copy("Restricted coordination");
    const child = await copy("Supply", parent);
    const childModel = baseId + "~" + child;
    const supply = await openMain(owner, childModel, principal);
    expect(await supply.edit({ type: "create_level", levelId: "supply-level", name: "Supply level", elevationMm: 3000 },
      { idempotencyKey: "supply-level" }).finally(() => supply.close())).toMatchObject({ status: "saved" });
    const parentModel = baseId + "~" + parent;
    const share = (id: string, data: Record<string, string>) => post("/models/" + baseId + "/copy-access/" + id, data, owner);
    expect((await share(parent, { email: editorEmail, copy_access: "read" })).status).toBe(303);
    expect((await share(child, { email: editorEmail, copy_access: "edit" })).status).toBe(303);
    const heads = () => Promise.all([app!.models.head(baseId), app!.models.headFor(baseId, parentModel), app!.models.headFor(baseId, childModel)]);
    const before = await heads();
    const run = (client: Client, model_id: string, body: string) => call(client, "bim_run_script", {
      project_id: HOSTED_PROJECT_ID, model_id,
      script: { reads: {}, source: `import { defineScript, branches } from "@permitzip/bim-script";
        export default defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) { ${body} } });` },
    });
    const propose = 'branches.proposeMerge(ctx, { summary: "Ready for review" });';
    const checkout = await run(guest, baseId, 'branches.checkout(ctx, { target: "Supply" });');
    expect(checkout).toMatchObject({ status: "previewed" });
    expect(await call(guest, "bim_apply_output", (checkout.apply_with as { args: Body }).args)).toMatchObject({ branch_result: "checked_out" });
    // Like the editor, proposing into the parent needs edit access to it. A visible parent is named.
    const visible = await run(guest, baseId, propose);
    expect(visible).toMatchObject({ status: "has_issues", nothing_changed: true,
      message: "No proposal was made. Proposing “Supply” needs edit access to it and to “Restricted coordination”. Ask the model's owner for access." });
    expect(visible.apply_with).toBeUndefined();
    expect((await share(parent, { recipient: editorRow.id, copy_access: "remove" })).status).toBe(303);
    prompts.length = 0;
    const read = await run(guest, baseId, 'ctx.report("Current", branches.current(ctx)); ctx.report("List", branches.list(ctx));');
    expect(read).toMatchObject({ status: "reported", report: [{ value: { id: child, name: "Supply" } }, { value: [] }] });
    expect(JSON.stringify(read)).not.toContain("Restricted coordination");
    const refused = await run(guest, baseId, propose);
    expect(refused).toMatchObject({ status: "has_issues", nothing_changed: true, message: expect.stringContaining("its parent") });
    for (const needle of ["Restricted coordination", parent, "to Main", "into Main"]) expect(JSON.stringify(refused)).not.toContain(needle);
    expect(refused.apply_with).toBeUndefined();
    expect(refused.proposal_id).toBeUndefined();
    expect(prompts).toEqual([]);
    expect(await run(control, childModel, propose)).toMatchObject({ status: "previewed", proposal: { target: "Restricted coordination" } });
    expect(await heads()).toEqual(before);
  } finally { main.close(); await Promise.all([guest.close(), control.close()]); }
}, 120_000);

test("CLI saves only to the approved copy or explicitly authorized Main", async () => {
  const email = "cli@example.test";
  const author = await signUp(email, "CLI owner");
  const baseId = await makeModel(author, "Workshop");
  const principal = await app?.db.userByEmail(email);
  if (!app || !principal) throw new Error("No signed-in owner");
  const main = await openMain(author, baseId, principal);
  const copy = await main.lineageRequest({ type: "lineage_create", name: "Review", role: "private_option" }).finally(() => main.close());
  if (copy.type !== "lineage_saved") throw new Error("No copy");
  const branch = copy.lineage.id;
  for (const onMain of [false, true]) {
    const target = onMain ? baseId : `${baseId}~${branch}`;
    const access = await signInAssistant(author, (onMain ? "cli:member:" : "cli:branch:") + target);
    const id = onMain ? "main-level" : "copy-level";
    const file = path.join(dataDir, "level.ts");
    await writeFile(file, LEVEL_SCRIPT(id, id, onMain ? 5000 : 4000));
    const flags = onMain ? ["--main"] : ["--branch", branch];
    const run = () => cli(access, "run", file, "--model", baseId, ...flags, "--apply");
    await expect(run()).rejects.toMatchObject({ code: 1, stdout: expect.stringContaining("not_approved") });
    expect((await app.models.headFor(baseId, target))?.elements[id]).toBeUndefined();
    await approveOnPage(author, await waitingApproval(author));
    expect(await run()).toMatchObject({ status: "saved" });
    expect((await app.models.headFor(baseId, target))?.elements[id]).toBeDefined();
    expect((await app.models.head(baseId))?.elements["copy-level"]).toBeUndefined();
  }
}, 120000);

async function cli(access: string | undefined, ...argv: string[]) {
  const { stdout } = await promisify(execFile)(process.execPath, [path.join(REPO_ROOT, "packages/bim-cli/bin/mutiny.mjs"), ...argv, "--json"], {
    env: { ...process.env, MUTINYBIM_SERVER: base, MUTINYBIM_TOKEN: access },
  });
  return JSON.parse(stdout);
}

test("a read grant exports Showcase IFC and a sheet from the selected model", async () => {
  const owner = await signUp("exports@example.test", "Exporter");
  const created = await post("/models", { name: "Sample", start: "sample" }, owner);
  const id = created.headers.get("location")?.match(/\/m\/([a-z0-9-]+)/)?.[1];
  if (!id) throw new Error("No sample model");
  const access = await signInAssistant(owner, "cli:read:" + id);
  await expect(cli(access, "info", "--model", "other")).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining(`only covers ${id}`) });
  const ifc = path.join(dataDir, "sample.ifc");
  const svg = path.join(dataDir, "sheet.svg");
  await cli(access, "export", "ifc", "--model", id, "--out", ifc);
  await cli(access, "render", "sheet", "A-103", "--server", base, "--model", id, "--out", svg);
  expect(await readFile(ifc, "utf8")).toContain("IFCWALL");
  expect(await readFile(svg, "utf8")).toContain("A-103");
}, 90000);

if (process.env.MUTINY_TEST_KEYCHAIN === "1") test("CLI keychain survives a process restart and logout revokes the grant", async () => {
  const { credential } = await import("../../../packages/bim-cli/src/login");
  const owner = await signUp("keychain@example.test", "Keychain");
  if (!app) throw new Error("No server");
  const registrations = await app.db.countAssistantClients();
  const approve = async (url: string) => {
    const allowed = await post("/oauth/authorize", { request: new URL(url).search.slice(1), decision: "allow" }, owner);
    await fetch(allowed.headers.get("location") ?? "");
  };
  try {
    const token = await credential(base, "login", "cli:read", approve);
    if (typeof token !== "string") throw new Error(token.message);
    expect(await cli(undefined, "auth", "status")).toMatchObject({ scope: "cli:read" });
    const other = await credential(base, "login", "cli:read", approve, async () => null);
    if (typeof other !== "string") throw new Error(other.message);
    expect(await app.db.countAssistantClients()).toBe(registrations);
    await cli(undefined, "auth", "logout");
    const account = (access: string) => fetch(base + "/cli/account", { headers: { authorization: "Bearer " + access } });
    expect((await account(token)).status).toBe(401);
    expect((await account(other)).status).toBe(200);
  } finally {
    await credential(base, "logout", "cli:read", () => {});
  }
}, 90000);

test("a native proposal PDF needs a verified empty Main registration through publication", async () => {
  await app?.close();
  let model = "";
  let registration: unknown = [];
  const probe = jest.fn(async () => Response.json(registration));
  const fetchImpl = async (input: string) => {
    const url = new URL(input);
    if (!url.pathname.endsWith("/web_ifc_references") || url.searchParams.get("model_id") !== "eq." + model) {
      throw new Error("Unexpected IFC read");
    }
    // A full model read also lists IFC surfaces. Only advance the race fixture
    // for the bounded registration probes made by the PDF publisher.
    if (url.searchParams.get("select") === "id" && url.searchParams.get("limit") === "1") return probe();
    if (url.searchParams.get("order") === "id") return Response.json([]);
    throw new Error("Unexpected IFC query");
  };
  const backend = { url: "https://example.test", secretKey: "test", fetchImpl };
  const db = webRest(backend), managed = managedFiles(backend);
  const ifc = ifcReferences(db, createUploads(db, { id: "test", managed }), managed);
  app = createApp(config(port), {
    editor: false, scripts, storage: context => ({ ...createLocalWebStorage(context), ifc }),
  });
  await app.listen();
  const owner = await signUp("owner@example.test", "Owner");
  model = await makeModel(owner, "Workshop");
  const principal = (await app.db.userByEmail("owner@example.test"))!;
  const main = await openMain(owner, model, principal);
  const made = await main.request({ type: "branch_create", name: "Sheet review" }).finally(() => main.close());
  if (made.type !== "branch_saved") throw new Error("No branch");
  const branch = made.branch.branchId;
  const client = await connect(await signInAssistant(owner), () => "accept");
  const run = (action: string, on = branch) => {
    const source = `import { defineScript, documents, units, branches } from "@permitzip/bim-script";
      export default defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run(ctx) { ${action} } });`;
    return call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: model, branch: on, script: { source } });
  };
  try {
    const preview = await run(`const view = documents.planView(ctx, { name: "Workshop", level: ctx.model.levels()[0].id });
      const sheet = documents.sheet(ctx, { number: "G-000", name: "Native plan" });
      documents.place(ctx, sheet, view, { x: units.mm(250), y: units.mm(250) });`);
    expect(preview.status).toBe("previewed");
    const saved = await call(client, "bim_apply_output", (preview.apply_with as { args: Body }).args);
    expect(saved.status).toBe("saved");
    const proof = 'documents.renderSheet(ctx, "G-000", { maxPx: 512 });';
    const pdf = 'documents.exportModel(ctx, { format: "pdf", scope: { sheet: "G-000" } });';
    expect(await run(proof)).toMatchObject({ status: "reported", rendered_images: [{ kind: "sheet" }] });
    const result = await run(pdf);
    expect(result).toMatchObject({ status: "reported", exported_files: [{
      target: "pdf", revision: saved.revision, metadata: { counts: { linkedPlans: 0, viewports: 1 } },
    }] });
    const [file] = result.exported_files as [{ download_url: string; sha256: string }];
    expect(file.download_url).toContain(`/models/${model}/files/copy/${branch}/`);
    const response = await fetch(file.download_url, { headers: { cookie: owner } });
    expect(response.status).toBe(200);
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(file.sha256);
    expect(await hostedFiles(owner, model)).toEqual([]);
    const other = await signUp("other@example.test", "Other");
    expect((await fetch(file.download_url, { headers: { cookie: other } })).status).toBe(404);

    const nested = await run('branches.create(ctx, { name: "Nested review", from: "Sheet review" });');
    expect(nested.status).toBe("previewed");
    const created = await call(client, "bim_apply_output", (nested.apply_with as { args: Body }).args);
    expect(created.status).toBe("saved");
    const child = (created.branch as { id: string }).id;
    expect(await run(pdf, child)).toMatchObject({ status: "reported", exported_files: [{
      target: "pdf", metadata: { counts: { linkedPlans: 0, viewports: 1 } },
    }] });

    registration = null;
    expect((await run(pdf)).exported_files).toBeUndefined();
    registration = [{ id: "unloaded-link" }];
    expect((await run(pdf)).exported_files).toBeUndefined();
    expect((await run(pdf, child)).exported_files).toBeUndefined();
    // A link appears after the cut and before the copy receipt is published.
    probe.mockResolvedValueOnce(Response.json([])).mockResolvedValueOnce(Response.json([]));
    const changed = await run(pdf);
    expect(changed.exported_files).toBeUndefined();
    expect(changed.export_note).toMatch(/source changed/);

    probe.mockImplementationOnce(async () => {
      await app!.db.deleteAssistantGrantsOf(principal.id);
      return Response.json([]);
    });
    const revoked = await run(pdf);
    expect(revoked.exported_files).toBeUndefined();
    expect(revoked.export_note).toMatch(/pin reads.linkedRevisions/);
    expect(await app.db.assistantGrantsOf(principal.id)).toEqual([]);
  } finally { await client.close(); }
}, 120000);

test("a pinned branch IFC report checks saved geometry and revalidates before publishing any output", async () => {
  await app?.close();
  const revision = "a".repeat(64);
  let stable = true;
  let withdrawDuringCut = false;
  const plans = jest.fn(async (_model: string, _request: unknown, allowed: () => Promise<boolean>, expected?: readonly string[]) => {
    if (!await allowed() || expected?.[0] !== revision) throw new Error("Access denied.");
    if (withdrawDuringCut) stable = false;
    return { skipped: [], backgrounds: [{ label: "Synthetic", plan: {
      id: "link", source: { file: "fixture.ifc", sha256: "abc" },
      level: { name: "Level 1", elevationMm: 0 }, cutHeightMm: 1200,
      bounds: { min: { x: 0, y: 0 }, max: { x: 3000, y: 3000 } },
      layers: [{ id: "wall", discipline: "architecture" as const, kind: "cut" as const, category: "wall", segments: [0, 1500, 3000, 1500] }],
      labels: [],
    } }] };
  });
  const verify = jest.fn(async () => stable);
  const surfaces = jest.fn(async (_model: string, allowed: () => Promise<boolean>, _points?: unknown, pins?: readonly string[] | "current") => {
    if (!await allowed()) throw new Error("Access denied.");
    return { sources: [{ modelId: "link", label: "Synthetic", revision, elements: [
      { kind: "beam" as const, ifcClass: "IfcBeam", globalId: "crossing", name: "Beam", box: [1300, -100, 50, 1700, 100, 500] as const },
    ] }], note: null, ...(pins ? { verify } : {}) };
  });
  app = createApp(config(port), {
    editor: false, scripts, storage: context => ({
      ...createLocalWebStorage(context),
      ifc: { registrationEmpty: async () => false, surfaces, plans, open: async () => null, reap: async () => {}, change: async () => null,
        isCurrentSource: async () => { throw new Error("Unexpected source download"); },
        panel: async () => { throw new Error("Unexpected panel read"); }, session: async () => [] },
    }),
  });
  await app.listen();
  const owner = await signUp("owner@example.com", "Owner");
  const model_id = await makeModel(owner, "Example");
  const client = await connect(await signInAssistant(owner), () => "accept");
  const run = (action: string, branch?: string, pins?: string[]) => {
    const reads = branch ? { all: true, linked: true, ...(pins ? { linkedRevisions: pins } : {}) } : {};
    const source = `import { defineScript, branches, checks, documents, routes, units } from "@permitzip/bim-script";
      export default defineScript({ kind: "layout", reads: ${JSON.stringify(reads)}, parameters: {}, run(ctx) { ${action} } });`;
    return call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id, ...(branch ? { branch } : {}), script: { source, reads } });
  };
  const save = async (preview: Body, review: "assistant" | "plan") => {
    expect(preview).toMatchObject({ status: "previewed" });
    const applying = call(client, "bim_apply_output", (preview.apply_with as { args: Body }).args);
    // A routed duct now has visual evidence and waits for the owner's page decision.
    if (review === "plan") {
      const id = await waitingApproval(owner);
      const page = await fetch(`${base}/approvals/${id}?view=after`, { headers: { cookie: owner } });
      expect(await page.text()).toContain('data-layer="after"');
      await approveOnPage(owner, id);
    }
    const saved = await applying;
    expect(saved).toMatchObject({ status: "saved" });
    return saved;
  };
  try {
    const made = await save(await run('branches.create(ctx, { name: "Coordination", from: "main" });'), "assistant");
    const branch = (made.branch as { id: string }).id;
    const duct = `routes.along(ctx, {
      id: "sample-duct", level: ctx.model.levels()[0].id, domain: "duct", size: routes.round(units.mm(150)),
      system: { id: "supply", kind: "supply_air", name: "Supply" }, height: units.mm(250),
      points: [{ x: units.mm(0), y: units.mm(0) }, { x: units.mm(3000), y: units.mm(0) }],
    });`;
    const sheet = `const plan = documents.planView(ctx, { name: "Branch plan", level: ctx.model.levels()[0].id });
      const sheet = documents.sheet(ctx, { number: "M-101", name: "Branch plan" });
      documents.place(ctx, sheet, plan, { x: units.mm(250), y: units.mm(250) });`;
    await save(await run(duct + sheet, branch), "plan");
    const report = 'ctx.report("hits", checks.clashes(ctx, { scope: "all", includeLinked: true }).flatMap(f => (f.linked ?? []).map(l => l.globalId)));';
    // The edit above read the proposal with reads.all: its preview, its apply and the approved save each rechecked Main's registration.
    expect(verify).toHaveBeenCalledTimes(3);
    verify.mockClear();
    // Without pins the proposal reads Main's registration as it stands, under the same recheck.
    expect(await run(report, branch)).toMatchObject({ status: "reported", report: [{ label: "hits", value: ["crossing"] }], linked_revisions: [revision] });
    expect(surfaces).toHaveBeenCalledWith(model_id, expect.any(Function), undefined, "current");
    expect(verify).toHaveBeenCalledTimes(1);
    verify.mockClear();
    const result = await run(report, branch, [revision]);
    expect(result).toMatchObject({ status: "reported", report: [{ label: "hits", value: ["crossing"] }], linked_revisions: [revision] });
    expect(surfaces).toHaveBeenCalledWith(model_id, expect.any(Function), undefined, [revision]);
    expect(verify).toHaveBeenCalledTimes(1);
    expect((await run(report, branch, ["e".repeat(64)])).message).toMatch(/Unable to verify/);
    // An edit reads the same pinned registration. Its preview names the revisions and the apply checks them again.
    const pinnedEdit = await run(duct.replace("sample-duct", "second"), branch, [revision]);
    expect(pinnedEdit).toMatchObject({ status: "previewed", linked_revisions: [revision], apply_with: { args: { linked_revisions: [revision] } } });
    verify.mockClear();
    await save(pinnedEdit, "plan");
    // After the apply's own run, and again once the person has approved.
    expect(verify).toHaveBeenCalledTimes(2);
    const proof = 'documents.renderSheet(ctx, "M-101", { maxPx: 512 });';
    const pdf = 'documents.exportModel(ctx, { format: "pdf", scope: { sheet: "M-101" } });';
    expect((await run(pdf, branch)).exported_files).toBeUndefined();
    expect(plans).not.toHaveBeenCalled();
    const sent = await run(proof + pdf, branch, [revision]);
    expect(sent).toMatchObject({ status: "reported", rendered_images: [{ kind: "sheet" }],
      exported_files: [{ target: "pdf", metadata: { counts: { linkedPlans: 1 } } }] });
    const [file] = sent.exported_files as [{ download_url: string; sha256: string }];
    expect(file.download_url).toContain(`/models/${model_id}/files/copy/${branch}/`);
    const response = await fetch(file.download_url, { headers: { cookie: owner } });
    expect(response.status).toBe(200);
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(file.sha256);
    expect(await hostedFiles(owner, model_id)).toEqual([]);
    const other = await signUp("other@example.com", "Other");
    expect((await fetch(file.download_url, { headers: { cookie: other } })).status).toBe(404);
    expect(plans).toHaveBeenCalledTimes(2);
    expect(plans).toHaveBeenCalledWith(model_id, expect.anything(), expect.any(Function), [revision]);
    const glb = 'documents.exportModel(ctx, { format: "glb", scope: "model" });';
    expect((await run(glb, branch, [revision])).message).toMatch(/Run other exports/);
    expect((await run(duct.replace("sample-duct", "third") + pdf, branch, [revision])).message).toMatch(/export after the edit is saved/);
    withdrawDuringCut = true;
    const withdrawn = await run(report + proof + pdf, branch, [revision]);
    expect(withdrawn.message).toMatch(/registration changed/);
    expect(withdrawn.exported_files).toBeUndefined();
    expect(withdrawn.rendered_images).toBeUndefined();
    expect(withdrawn.report).toBeUndefined();
    stable = false;
    const stale = await run(report, branch, [revision]);
    expect(stale.message).toMatch(/registration changed/);
    expect(stale.report).toBeUndefined();
  } finally { await client.close(); }
}, 120000);

test("a proposal and a proposal of a proposal read Main's linked IFC for edits, pinned or as registered, and a changed registration is named", async () => {
  await app?.close();
  const reference = (versionId: string): IfcReference => {
    const version = (id: string) => ({
      id, number: 1, bytes: 1, fragBytes: 2, fileId: "private", originalFileName: "private",
      createdAt: "now", suppliedBy: { name: "private", organization: null },
    });
    return {
      id: "architecture", label: "Synthetic architecture", currentVersionId: versionId, disciplines: ["architecture"], contributor: null,
      adjustment: { x: 0, y: 0, z: 0, rotationDeg: 0 }, adjustedAt: null, versions: [version("v1"), version("v2")],
    };
  };
  let refs = [reference("v1")];
  // The second issue of the synthetic file raises the wall.
  const read = jest.fn(async (version: string) => ({ skipped: 0, elements: [{
    globalId: "partition", ifcClass: "IFCWALL", name: "IFCWALL", kind: "wall" as const,
    box: [0, 1500, 0, 3000, 1650, version === "v1" ? 3000 : 3300] as const,
  }] }));
  app = createApp(config(port), {
    editor: false, scripts, storage: context => ({
      ...createLocalWebStorage(context),
      ifc: { registrationEmpty: async () => refs.length === 0, surfaces: hostedSurfaces(async () => refs, read), open: async () => null, reap: async () => {}, change: async () => null,
        plans: async () => { throw new Error("Unexpected plan read"); },
        isCurrentSource: async () => { throw new Error("Unexpected source download"); },
        panel: async () => { throw new Error("Unexpected panel read"); }, session: async () => [] },
    }),
  });
  await app.listen();
  const owner = await signUp("owner@example.com", "Owner");
  const model_id = await makeModel(owner, "Example");
  const client = await connect(await signInAssistant(owner), () => "accept");
  const run = (action: string, reads: Body, branch?: string, on = model_id) => {
    const source = `import { defineScript, branches } from "@permitzip/bim-script";
      export default defineScript({ kind: "layout", reads: ${JSON.stringify(reads)}, parameters: {}, run(ctx) { ${action} } });`;
    return call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id: on, ...(branch ? { branch } : {}), script: { source, reads } });
  };
  const apply = (preview: Body) => call(client, "bim_apply_output", (preview.apply_with as { args: Body }).args);
  const save = async (preview: Body) => {
    expect(preview).toMatchObject({ status: "previewed" });
    const saved = await apply(preview);
    expect(saved).toMatchObject({ status: "saved" });
    return saved;
  };
  // An edit only the linked wall can decide: a level at the top of the architect's wall.
  const levelAtWallTop = (id: string) => `const wall = ctx.model.linkedElements({ kind: "wall" })[0];
    if (!wall) throw new Error("No linked wall was read.");
    ctx.edit({ type: "create_level", levelId: "${id}", name: "Top of ${id}", elevationMm: wall.box[5] });
    ctx.label("Level at the linked wall top");`;
  const walls = 'ctx.report("tops", ctx.model.linkedElements({ kind: "wall" }).map(w => w.box[5]));';
  const levels = async (branch?: string) => {
    const result = await run('ctx.report("levels", ctx.model.levels().map(l => [l.id, l.elevationMm]));', { levels: true }, branch);
    return Object.fromEntries((result.report as [{ value: [string, number][] }])[0].value);
  };
  const mainRevisions = async () => {
    const result = await call(client, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id, script: { source: KIT_EXAMPLE_SOURCES["branch-ifc-revisions"] } });
    expect(result).toMatchObject({ status: "reported", report: [{ label: "linkedRevisions" }] });
    // Main reads its own registration unguarded, as before: nothing is bound to the preview.
    expect(result.linked_revisions).toBeUndefined();
    return (result.report as [{ value: string[] }])[0].value;
  };
  try {
    const pins = await mainRevisions();
    expect(pins).toEqual([expect.stringMatching(/^[a-f0-9]{64}$/)]);
    // Main: the same edit script lands as it always did, and carries no pinned revisions.
    const onMain = await run(levelAtWallTop("main-top"), { levels: true, linked: true });
    expect(onMain.linked_revisions).toBeUndefined();
    expect((onMain.apply_with as { args: Body }).args.linked_revisions).toBeUndefined();
    await save(onMain);
    expect((await run(walls, { linked: true, linkedRevisions: pins })).message).toMatch(/only on a working copy/);

    const direct = ((await save(await run('branches.create(ctx, { name: "Mechanical", from: "main" });', {}))).branch as { id: string }).id;
    const stacked = ((await save(await run('branches.create(ctx, { name: "Mechanical rooms", from: "Mechanical" });', {}))).branch as { id: string }).id;

    // A proposal made from Main: an edit reads the wall with no revisions copied by hand.
    const inherited = await run(levelAtWallTop("direct-top"), { levels: true, linked: true }, direct);
    expect(inherited).toMatchObject({ status: "previewed", linked_revisions: pins, apply_with: { args: { linked_revisions: pins } } });
    await save(inherited);
    await save(await run(levelAtWallTop("direct-pinned"), { levels: true, linked: true, linkedRevisions: pins }, direct));

    // A proposal made from that proposal reaches Main's registration through its line.
    for (const reads of [{ linked: true }, { linked: true, linkedRevisions: pins }]) {
      expect(await run(walls, reads, stacked)).toMatchObject({ status: "reported", report: [{ label: "tops", value: [3000] }], linked_revisions: pins });
    }
    await save(await run(levelAtWallTop("stacked-top"), { levels: true, linked: true }, stacked));
    await save(await run(levelAtWallTop("stacked-pinned"), { levels: true, linked: true, linkedRevisions: pins }, stacked));
    expect(await levels(stacked)).toMatchObject({ "stacked-top": 3000, "stacked-pinned": 3000 });
    expect(await levels(direct)).toMatchObject({ "direct-top": 3000, "direct-pinned": 3000 });
    expect(await levels(direct)).not.toHaveProperty("stacked-top");
    expect(Object.keys(await levels())).not.toEqual(expect.arrayContaining(["direct-top"]));

    // The architect issues a new file after two previews were shown and before they were approved.
    const waitingInherited = await run(levelAtWallTop("after-issue"), { levels: true, linked: true }, stacked);
    const waitingPinned = await run(levelAtWallTop("after-issue-pinned"), { levels: true, linked: true, linkedRevisions: pins }, direct);
    expect(waitingInherited).toMatchObject({ status: "previewed", linked_revisions: pins });
    expect(waitingPinned).toMatchObject({ status: "previewed", linked_revisions: pins });
    refs = [reference("v2")];
    const [current] = await mainRevisions();
    expect(current).not.toBe(pins[0]);
    const staleInherited = await apply(waitingInherited);
    expect(staleInherited).toMatchObject({ status: "stale_preview", code: "stale_linked_revisions", current_linked_revisions: [current], nothing_changed: true });
    expect(staleInherited.message).toContain(current);
    const stalePinned = await apply(waitingPinned);
    expect(stalePinned).toMatchObject({ status: "refused", code: "stale_linked_revisions", nothing_changed: true });
    expect(stalePinned.message).toContain(current);
    for (const branch of [direct, stacked]) {
      const stale = await run(walls, { linked: true, linkedRevisions: pins }, branch);
      expect(stale).toMatchObject({ status: "refused", code: "stale_linked_revisions" });
      expect(stale.message).toContain(current);
      expect(stale.report).toBeUndefined();
      expect(await levels(branch)).not.toHaveProperty("after-issue");
      expect(await levels(branch)).not.toHaveProperty("after-issue-pinned");
    }
    // Previewed again, both read the new file: the level follows the raised wall.
    await save(await run(levelAtWallTop("after-issue"), { levels: true, linked: true }, stacked));
    await save(await run(levelAtWallTop("after-issue-pinned"), { levels: true, linked: true, linkedRevisions: [current!] }, direct));
    expect(await levels(stacked)).toMatchObject({ "after-issue": 3300, "stacked-top": 3000 });
    expect(await levels(direct)).toMatchObject({ "after-issue-pinned": 3300 });

    // Another account that the model was never shared with reaches neither the copy nor Main's link.
    const stranger = await connect(await signInAssistant(await signUp("other@example.com", "Other")), () => "accept");
    try {
      const denied = await call(stranger, "bim_run_script", { project_id: HOSTED_PROJECT_ID, model_id, branch: stacked,
        script: { source: `import { defineScript } from "@permitzip/bim-script";
          export default defineScript({ kind: "layout", reads: { linked: true }, parameters: {}, run(ctx) { ${walls} } });`, reads: { linked: true } } });
      expect(denied.report).toBeUndefined();
      expect(JSON.stringify(denied)).not.toContain(current);
    } finally { await stranger.close(); }

    // A private working copy is not a proposal: the owner edits it, and it still reads no linked model.
    const principal = (await app.db.userByEmail("owner@example.com"))!;
    const main = await openMain(owner, model_id, principal);
    const made = await main.lineageRequest({ type: "lineage_create", name: "Private study", role: "private_option" }).finally(() => main.close());
    if (made.type !== "lineage_saved") throw new Error("No private copy");
    const privateCopy = `${model_id}~${made.lineage.id}`;
    const onPrivate = await run(walls, { linked: true }, undefined, privateCopy);
    expect(onPrivate).toMatchObject({ status: "reported", report: [{ label: "tops", value: [] }] });
    expect(onPrivate.linked_note).toMatch(/open proposal/);
    expect(onPrivate.linked_revisions).toBeUndefined();
    const pinnedOnPrivate = await run(walls, { linked: true, linkedRevisions: [current!] }, undefined, privateCopy);
    expect(pinnedOnPrivate.message).toMatch(/Unable to verify/);
    expect(pinnedOnPrivate.message).not.toContain(current);

    // Once the proposal in the middle is closed, the one made from it no longer reaches Main's link.
    await save(await run(`branches.close(ctx, { target: "${direct}", reason: "Superseded" });`, {}));
    const cut = await run(walls, { linked: true }, stacked);
    expect(cut).toMatchObject({ status: "reported", report: [{ label: "tops", value: [] }] });
    expect(cut.linked_note).toMatch(/unverified/);
    expect(cut.linked_revisions).toBeUndefined();
    const cutPinned = await run(walls, { linked: true, linkedRevisions: [current!] }, stacked);
    expect(cutPinned.message).toMatch(/Unable to verify/);
    expect(cutPinned.message).not.toContain(current);
  } finally { await client.close(); }
}, 180000);

test("model pull request scripts read a review and publish only an approved agent comment at that version", async () => {
  const email = "review-owner@example.test";
  const owner = await signUp(email, "Robin");
  const projectId = await makeModel(owner, "Workshop");
  const principal = await app!.db.userByEmail(email);
  if (!principal) throw new Error("No signed-in owner");
  const main = await openMain(owner, projectId, principal);
  const made = await main.request({ type: "branch_create", name: "Upper floor" }).finally(() => main.close());
  if (made.type !== "branch_saved") throw new Error("No branch");
  const branch = await openMain(owner, made.branch.modelId, principal);
  // Empty drafts support collaboration before any model edits.
  branch.close();
  const request = async (input: Body) => {
    const response = await fetch(base + "/api/hosted/merges", {
      method: "POST", headers: { cookie: owner, origin: base, "x-merge-user": principal.id, "content-type": "application/json" },
      body: JSON.stringify({ projectId, request: input }),
    });
    expect(response.status).toBe(200);
    return (await response.json() as { pull: { id: string; version: number; threads: { id: string }[] } }).pull;
  };
  const pull = await request({
    action: "pullCreate", branchId: made.branch.branchId, title: "Review level elevation", body: "Check Upper",
    draft: true, branchHead: 0, mainHead: 0, reviewerIds: [],
  });
  const read = () => request({ action: "pullGet", id: pull.id });
  const client = await connect(await signInAssistant(owner));
  const target = { project_id: HOSTED_PROJECT_ID, model_id: projectId };
  const source = (body: string) => `import { defineScript, pullRequests } from "@permitzip/bim-script";
    export default defineScript({ kind: "layout", reads: { pullRequests: "${pull.id}" }, parameters: {}, run(ctx) { ${body} } });`;
  const run = (agent: Client, body: string) => call(agent, "bim_run_script", { ...target, script: { source: source(body) } });
  try {
    const list = await call(client, "bim_run_script", { ...target, script: { source: KIT_EXAMPLE_SOURCES["model-pull-requests"] } });
    expect(list).toMatchObject({ status: "reported", report: [{ value: [{ id: pull.id, version: pull.version }] }] });
    const note = 'pullRequests.comment(ctx, { body: "Confirm the 4200 mm elevation." });';
    const checked = await call(client, "bim_check_output", { script: { source: source(note) } });
    expect(checked.status).toBe("ok");
    const preview = await run(client, note);
    expect(preview).toMatchObject({
      status: "previewed", nothing_changed: true, approval: "ask_every_time",
      branch_action: { action: "pull_comment", id: pull.id, version: pull.version, body: "Confirm the 4200 mm elevation." },
    });
    const args = (preview.apply_with as { args: Body }).args;
    expect(await read()).toEqual(pull);
    expect(await call(client, "bim_apply_output", args)).toMatchObject({ status: "not_approved" });
    expect(await read()).toEqual(pull);
    await approveOnPage(owner, await waitingApproval(owner));
    expect(await call(client, "bim_apply_output", args)).toMatchObject({ status: "saved", pull_id: pull.id, version: pull.version + 1 });
    expect(await call(client, "bim_apply_output", args)).not.toMatchObject({ status: "saved" });
  } finally { await client.close(); }

  const fresh = await connect(await signInAssistant(owner));
  try {
    const saved = await read();
    const report = await run(fresh, 'ctx.report("Threads", pullRequests.get(ctx)?.threads);');
    expect(report).toMatchObject({ status: "reported", report: [{ value: [{ comments: [{
      author: { id: principal.id }, agent: { name: "Test Assistant" }, body: "Confirm the 4200 mm elevation.",
    }] }] }] });
    const threadId = saved.threads[0]!.id;
    const reply = await run(fresh, `pullRequests.reply(ctx, { threadId: "${threadId}", body: "Could you confirm?" });`);
    expect(reply).toMatchObject({ status: "previewed", branch_action: { threadId, version: saved.version } });
    const finding = await run(fresh, 'pullRequests.finding(ctx, { anchor: { kind: "revision", id: "0", revision: 0 }, body: "Verify height." });');
    expect(finding).toMatchObject({ status: "previewed", branch_action: { anchor: { id: "0" }, purpose: "finding", body: "Verify height." } });
    const review = await run(fresh, 'pullRequests.requestReview(ctx, { body: "Check clearances." });');
    expect(JSON.stringify(review)).toContain("Choose a pull request ready for review.");
    expect(await read()).toEqual(saved);
    expect((await app!.models.head(projectId))?.revision).toBe(0);
    expect((await app!.models.headFor(projectId, made.branch.modelId))?.revision).toBe(0);
  } finally { await fresh.close(); }
}, 120_000);

test("a script lists which elements and fields conflict on a model pull request, and reading changes nothing", async () => {
  const email = "conflict-owner@example.test";
  const owner = await signUp(email, "Robin");
  const projectId = await makeModel(owner, "Workshop");
  const principal = await app!.db.userByEmail(email);
  if (!principal) throw new Error("No signed-in owner");
  const main = await openMain(owner, projectId, principal);
  let branch: Awaited<ReturnType<typeof openMain>> | undefined;
  const client = await connect(await signInAssistant(owner));
  try {
    // Main and the branch both rename the same level, differently.
    expect(await main.edit({ type: "create_level", levelId: "upper", name: "Upper floor", elevationMm: 4200 },
      { idempotencyKey: "conflict-upper" })).toMatchObject({ status: "saved" });
    const made = await main.request({ type: "branch_create", name: "Level names" });
    if (made.type !== "branch_saved") throw new Error("No branch");
    branch = await openMain(owner, made.branch.modelId, principal);
    expect(await branch.edit({ type: "update_level", levelId: "upper", name: "Mezzanine" },
      { idempotencyKey: "conflict-branch" })).toMatchObject({ status: "saved" });
    expect(await main.edit({ type: "update_level", levelId: "upper", name: "Level 2" },
      { idempotencyKey: "conflict-main" })).toMatchObject({ status: "saved" });
    const mainHead = (await app!.models.head(projectId)).revision;
    const branchHead = (await app!.models.headFor(projectId, made.branch.modelId))!.revision;
    const response = await fetch(base + "/api/hosted/merges", {
      method: "POST", headers: { cookie: owner, origin: base, "x-merge-user": principal.id, "content-type": "application/json" },
      body: JSON.stringify({ projectId, request: { action: "pullCreate", branchId: made.branch.branchId, title: "Rename the levels", body: "",
        draft: false, reviewerIds: [], branchHead, mainHead } }),
    });
    expect(response.status).toBe(200);
    const pull = (await response.json() as { pull: { id: string; version: number; blockers: string[] } }).pull;
    const blocker = "Resolve the merge conflicts on the branch: 1 element (upper).";
    expect(pull.blockers).toContain(blocker);

    const target = { project_id: HOSTED_PROJECT_ID, model_id: projectId };
    const source = `import { defineScript, pullRequests } from "@permitzip/bim-script";
      export default defineScript({ kind: "layout", reads: { pullRequests: "${pull.id}" }, parameters: {}, run(ctx) {
        ctx.report("Blockers", pullRequests.get(ctx)?.blockers);
        ctx.report("Conflicts", pullRequests.conflicts(ctx));
      } });`;
    expect((await call(client, "bim_check_output", { script: { source } })).status).toBe("ok");
    const read = await call(client, "bim_run_script", { ...target, script: { source } });
    expect(read).toMatchObject({ status: "reported", report: [
      { value: expect.arrayContaining([blocker]) },
      { value: [{
        elementId: "upper", elementKind: "level", elementName: "Mezzanine", kind: "both_modified",
        fields: [{ path: "name", base: "Upper floor", ours: "Level 2", theirs: "Mezzanine" }],
      }] },
    ] });
    expect(read.apply_with).toBeUndefined();

    // The shipped example's "conflicts" step, pointed at this request, gives the same list with what to settle.
    const example = await call(client, "bim_run_script", { ...target, values: { step: "conflicts" },
      script: { source: KIT_EXAMPLE_SOURCES["model-pull-requests"]!.replace("reads: { pullRequests: true }", `reads: { pullRequests: "${pull.id}" }`) } });
    expect(example).toMatchObject({ status: "reported", report: [{ value: {
      title: "Rename the levels", branchHead, targetHead: mainHead, blockers: expect.arrayContaining([blocker]), total: 1,
      conflicts: [{ id: "upper", element: "Mezzanine", kind: "both_modified", settle: expect.stringContaining("both changed Mezzanine"),
        fields: [{ path: "name", base: "Upper floor", ours: "Level 2", theirs: "Mezzanine" }] }],
    } }] });

    // Reading neither refreshed, approved nor merged anything.
    expect((await app!.models.head(projectId)).revision).toBe(mainHead);
    expect((await app!.models.headFor(projectId, made.branch.modelId))!.revision).toBe(branchHead);

    // Proposing the submitted pair again is refused before an approval is requested.
    const onBranch = { project_id: HOSTED_PROJECT_ID, model_id: made.branch.modelId };
    const propose = { source: `import { defineScript, branches } from "@permitzip/bim-script";
      export default defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) { branches.proposeMerge(ctx, { summary: "Again" }); } });` };
    const refusedWhileConflicting = await call(client, "bim_run_script", { ...onBranch, script: propose });
    expect(refusedWhileConflicting).toMatchObject({ status: "has_issues", nothing_changed: true });
    expect(refusedWhileConflicting.apply_with).toBeUndefined();
    expect(refusedWhileConflicting.message).toContain("already has the latest revisions");

    // Accepting the parent name leaves no differences to submit.
    expect(await branch.edit({ type: "update_level", levelId: "upper", name: "Level 2" },
      { idempotencyKey: "conflict-fix" })).toMatchObject({ status: "saved" });
    const afterFix = await call(client, "bim_run_script", { ...target, script: { source } });
    expect(afterFix).toMatchObject({ status: "reported", report: [
      { value: ["The author or owner must submit the latest revisions for approval."] }, { value: [] },
    ] });
    const empty = await call(client, "bim_run_script", { ...onBranch, script: propose });
    expect(empty).toMatchObject({ status: "has_issues", nothing_changed: true, message: expect.stringContaining("no changes to merge") });
    // An additional change allows a fresh comparison without submitting it.
    expect(await branch.edit({ type: "create_level", levelId: "roof", name: "Roof", elevationMm: 8000 },
      { idempotencyKey: "add-roof" })).toMatchObject({ status: "saved" });
    const fixedHead = (await app!.models.headFor(projectId, made.branch.modelId))!.revision;
    const ready = await call(client, "bim_run_script", { ...onBranch, script: propose });
    expect(ready).toMatchObject({ status: "previewed", approval: "ask_every_time", nothing_changed: true,
      proposal: { branch_head: fixedHead, refreshes: pull.id, pull_version: pull.version, conflicts: [] } });
    // Nothing a script did submitted, approved or merged: the stored request still describes the first revisions.
    const stored = await fetch(base + "/api/hosted/merges", {
      method: "POST", headers: { cookie: owner, origin: base, "x-merge-user": principal.id, "content-type": "application/json" },
      body: JSON.stringify({ projectId, request: { action: "pullGet", id: pull.id } }),
    });
    expect((await stored.json() as { pull: unknown }).pull).toMatchObject({ version: pull.version, branchHead, mainHead, outdated: true, canMerge: false });
    expect((await app!.models.head(projectId)).revision).toBe(mainHead);
    expect((await app!.models.headFor(projectId, made.branch.modelId))!.revision).toBe(fixedHead);
  } finally { main.close(); branch?.close(); await client.close(); }
}, 120_000);
