/**
 * @jest-environment node
 *
 * A model's stored files (#30): printed and issued sets get a row when the
 * tool families store them, the model's Files page lists them for everyone
 * who can open the model (view-only included) and nobody else, a download is
 * the stored bytes, sets stored before the table existed are listed once at
 * start, and deleting a model deletes its files.
 */
import { createHash, randomBytes } from "node:crypto";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { drawings } from "@permitzip/bim-mcp-packs";
import { toolFamily } from "@permitzip/bim-mcp";
import { shareByInvitation } from "../__fixtures__/invitation";
import { createApp, type App } from "../src/app";
import { HOSTED_PROJECT_ID } from "../src/assistant-tools";
import { AwsClient } from "aws4fetch";
import { createLocalWebStorage, type WebStorageContext } from "../src/web-storage";
import type { ObjectStore } from "@permitzip/bim-object-store";
import { scopedObjectStore } from "@permitzip/bim-object-store/scoped";
import { parseObjectKey } from "@permitzip/bim-object-store/object-key";
import { describeObjectStore } from "../../../packages/bim-object-store/__tests__/contract";
import { parseStorage, type WebConfig } from "../src/config";
import { openBucket } from "../src/s3-object-store";
import { openDb, type WebStore } from "../src/db";
import { createUploads } from "../src/uploads";
import { ifcReferences } from "../src/ifc-references";
import { managedFiles } from "../src/managed-files";
import { webRest, openSupabaseStore } from "../src/db-supabase";
import { createModelFileStore } from "../src/model-file-store";
import { memoryObjectStore } from "@permitzip/bim-object-store/memory";
import { ok, valueOrThrow } from "@permitzip/bim-object-store/result";
import { readAll } from "@permitzip/bim-object-store/streams";
import { diskFileUrl, diskObjectStore } from "@permitzip/bim-object-store/disk";
import { downloadName, fileGroups, fileKindHint, fileKindLabel, formatBytes, isBearerExport, modelExportKind, modelFileId, type ModelFile, type NewModelFile } from "../src/model-files";
import { migrateSqliteToSupabase } from "../src/migrate-sqlite";
import type { Fetch } from "../src/oauth";

let dataDir = "";
let app: App | null = null;
let base = "";
const REDIRECT = "https://assistant.example/oauth/callback";
const SETS_FAMILY = toolFamily("bim_print_set_pdf") ?? "";
const BUILDING = `projects/${HOSTED_PROJECT_ID}/building-model`;
/** A model file store's disk folder, linked as the app links it. */
const onDisk = (root: string) => ({ store: diskObjectStore(root), localFileUrl: (key: string) => valueOrThrow(diskFileUrl(root, key)) });

async function start(bucket?: ObjectStore, hosted?: Parameters<typeof createLocalWebStorage>[2]): Promise<App> {
  const config = (port: number): WebConfig => ({ port, host: "127.0.0.1", origin: `http://127.0.0.1:${port}`, dataDir, modelLimit: 5, signupOpen: true, providers: [], quote: null, secure: false });
  const storage = (context: WebStorageContext) => createLocalWebStorage(context, bucket, hosted);
  const probe = createApp(config(0), { editor: false, storage });
  await probe.listen();
  const port = (probe.server.address() as AddressInfo).port;
  await probe.close();
  app = createApp(config(port), { editor: false, approvalWaitMs: 4_000, storage });
  await app.listen();
  base = `http://127.0.0.1:${port}`;
  return app;
}

async function stop(): Promise<void> {
  await app?.close();
  app = null;
}

function post(pathname: string, form: Record<string, string>, cookie = ""): Promise<Response> {
  return fetch(`${base}${pathname}`, { method: "POST", redirect: "manual", headers: { origin: base, cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() });
}

function get(pathname: string, cookie = ""): Promise<Response> {
  return fetch(`${base}${pathname}`, { redirect: "manual", headers: { cookie } });
}

async function signUp(email: string, name: string): Promise<string> {
  const response = await post("/signup", { name, email, password: "correct-horse" });
  expect(response.status).toBe(303);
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

function rows(sql: string, ...params: string[]): Record<string, unknown>[] {
  const db = new DatabaseSync(path.join(dataDir, "accounts.sqlite"));
  try {
    return db.prepare(sql).all(...params) as Record<string, unknown>[];
  } finally { db.close(); }
}

function write(sql: string, ...params: string[]): void {
  const db = new DatabaseSync(path.join(dataDir, "accounts.sqlite"));
  try {
    db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;");
    db.prepare(sql).run(...params);
  } finally { db.close(); }
}

function userId(email: string): string {
  const id = rows("SELECT id FROM users WHERE email = ?", email)[0]?.id;
  if (typeof id !== "string") throw new Error(`no account for ${email}`);
  return id;
}

/** The sign-in an assistant does (register, the person allows, the code for tokens), then its connection to one family. */
async function connectAssistant(cookie: string, family: string): Promise<Client> {
  const registered = (await (await fetch(`${base}/oauth/register`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: "Test Assistant", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"] }) })).json()) as { client_id: string };
  const verifier = randomBytes(32).toString("base64url");
  const resource = `${base}/mcp`;
  const params = new URLSearchParams({ response_type: "code", client_id: registered.client_id, redirect_uri: REDIRECT,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", state: "s-1", scope: "models", resource });
  const allowed = await post("/oauth/authorize", { request: params.toString(), decision: "allow" }, cookie);
  const code = new URL(allowed.headers.get("location") ?? "").searchParams.get("code") ?? "";
  const tokens = (await (await fetch(`${base}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: registered.client_id, code_verifier: verifier, resource }).toString() })).json()) as { access_token: string };
  const client = new Client({ name: "test-assistant", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`/packs/${family}/mcp`, base), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  return client;
}

function answerOf(result: unknown): Record<string, unknown> {
  const content = (result as { content?: { text?: string }[] }).content ?? [];
  return JSON.parse(content.map((c) => c.text ?? "").join("\n")) as Record<string, unknown>;
}

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const pdf = (words: string) => Buffer.from(`%PDF-1.7\n% ${words}\n%%EOF\n`);
const setsDir = (personId: string) => path.join(dataDir, "assistant-files", personId, "sets");

/** A printed set as the tool families store it: the PDF, then the record that names it. */
async function storePrint(personId: string, modelId: string, print: { stamp: string; revision: number; bytes: Buffer; folder?: string }): Promise<string> {
  const stem = `${BUILDING}/sets/${print.folder ?? modelId}/prints/${print.stamp.replace(/[:.]/g, "-")}-rev${print.revision}-${sha(print.bytes).slice(0, 12)}`;
  await mkdir(path.dirname(path.join(setsDir(personId), stem)), { recursive: true });
  await writeFile(path.join(setsDir(personId), `${stem}.pdf`), print.bytes);
  await writeFile(path.join(setsDir(personId), `${stem}.json`), JSON.stringify({ kind: "set_print", modelId, modelRevision: print.revision, pdfFile: `${stem}.pdf`,
    pdfSha256: sha(print.bytes), sheets: [], printedBy: personId, printedByName: "Test Assistant", printedAt: print.stamp }));
  return `${personId}/sets/${stem}.pdf`;
}

/** An issued set as the tool families store it: its own folder, then the summary under the model's sets folder. */
async function storeIssue(personId: string, modelId: string, issue: { issueId: string; name: string; stamp: string; revision: number; bytes: Buffer }): Promise<string> {
  const pdfFile = `${BUILDING}/issues/${issue.issueId}/set.pdf`;
  await mkdir(path.join(setsDir(personId), BUILDING, "issues", issue.issueId), { recursive: true });
  await writeFile(path.join(setsDir(personId), pdfFile), issue.bytes);
  await writeFile(path.join(setsDir(personId), BUILDING, "issues", issue.issueId, "manifest.json"), "{}");
  await mkdir(path.join(setsDir(personId), BUILDING, "sets", modelId, "issues"), { recursive: true });
  await writeFile(path.join(setsDir(personId), BUILDING, "sets", modelId, "issues", `${issue.issueId}.json`), JSON.stringify({ issueId: issue.issueId, name: issue.name,
    modelRevision: issue.revision, issuedAt: issue.stamp, issuedBy: personId, issuedByName: "Test Assistant", pdfFile, sheets: [] }));
  return `${personId}/sets/${pdfFile}`;
}

const exists = (file: string) => stat(file).then(() => true, () => false);

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mutinybim-web-files-"));
});

afterEach(async () => {
  await stop();
  await rm(dataDir, { recursive: true, force: true });
});

test("a reader gets the exact active IFC upload and a stale panel cannot select another version", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const versionId = "00000000-0000-4000-8000-000000000002";
  const fileId = "00000000-0000-4000-8000-000000000003";
  const newer = "00000000-0000-4000-8000-000000000004";
  const otherFile = "00000000-0000-4000-8000-000000000005";
  const bytes = await readFile(new URL("../../../scripts/bim/studio.ifc", import.meta.url), "utf8");
  const name = "L'entrée (A).ifc";
  const version = { id: versionId, fileId, number: 1, bytes: bytes.length, fragBytes: 8, originalFileName: name,
    createdAt: "2026-01-01", suppliedBy: { name: "Test", organization: null } };
  const reference = { id, label: "Entry", disciplines: ["architecture"], contributor: null, currentVersionId: versionId,
    adjustment: { x: 2, y: 0, z: 0, rotationDeg: 90 }, adjustedAt: null,
    versions: [{ ...version, id: newer, fileId: otherFile, number: 2 }, version] };
  let modelId = "";
  let linked = true;
  let onRead: (() => Promise<void>) | undefined;
  const fetchImpl: Fetch = async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/rpc/web_upload_usage")) return Response.json({ quota: 1000, used: bytes.length, reserved: 0, categories: { ifc: bytes.length } });
    if (url.pathname.endsWith("/uploads/" + fileId + "/0")) {
      await onRead?.();
      return new Response(bytes);
    }
    if (url.searchParams.get("model_id") !== "eq." + modelId) return Response.json([]);
    if (url.pathname.endsWith("/web_ifc_references")) return Response.json(linked ? [{ revision: 2, data: reference }] : []);
    if (url.pathname.endsWith("/storage_uploads") && url.searchParams.get("committed") === "is.true" && url.searchParams.get("id") === "eq." + fileId) {
      return Response.json([{ id: fileId, model_id: modelId, size_bytes: bytes.length, name, category: "ifc", committed: true, storage_backend_id: "test" }]);
    }
    return Response.json([]);
  };
  const config = { url: "https://example.test", secretKey: "test", fetchImpl };
  const db = webRest(config), managed = managedFiles(config);
  const uploads = createUploads(db, { id: "test", managed });
  await start(undefined, { uploads, ifc: ifcReferences(db, uploads, managed) });
  const owner = await signUp("owner@example.com", "Owner");
  const viewer = await signUp("reader@example.com", "Reader");
  const stranger = await signUp("other@example.com", "Other");
  modelId = await makeModel(owner, "Demo");
  await shareByInvitation(base, dataDir, { owner, recipient: viewer, modelId, email: "reader@example.com", role: "view" });
  const root = `/api/models/${modelId}/uploads`;
  const panel = await (await get(root + "/ifc", viewer)).json();
  expect(panel.canEdit).toBe(false);
  const session = await (await get(root + "/ifc?session", viewer)).json();
  expect(session[0].url).toBe(root + "/ifc/" + versionId);
  expect(session[0].sourceIfcDownloadPath).toBeUndefined();
  const plan = (cookie: string, extra = {}) => fetch(base + root + "/ifc?plan", {
    method: "POST", headers: { cookie, origin: base, "content-type": "application/json" },
    body: JSON.stringify({ kind: "plan", level: "Level 1", cutHeightMm: 1200, ...extra }),
  });
  expect((await plan(stranger)).status).toBe(404);
  expect((await plan(viewer, { fileId: otherFile })).status).toBe(409);
  expect((await (await plan(viewer, { excludeReferenceIds: [id] })).json()).backgrounds).toEqual([]);
  const cut = await plan(viewer);
  expect(cut.status).toBe(200);
  expect(cut.headers.get("cache-control")).toContain("no-store");
  const background = (await cut.json()).backgrounds[0].plan;
  expect(background.id).toBe(id);
  // Studio IFC wall spans x=-2134..-2007 and y=5182..7315 mm. Rotate once and translate +2 m.
  expect(background.bounds).toEqual({ min: { x: -5315, y: -2134 }, max: { x: -3182, y: -2007 } });
  expect(background.layers[0].segments.length).toBeGreaterThan(0);
  const url = panel.references[0].sourceIfcDownloadPath;
  expect(url).toBe(`${root}/${fileId}?download&referenceId=${id}&versionId=${versionId}`);
  expect((await get(url)).status).toBe(401);
  expect((await get(url, stranger)).status).toBe(404);
  const file = await get(url, viewer);
  expect(file.headers.get("content-disposition")).toBe("attachment; filename*=UTF-8''L%27entr%C3%A9e%20%28A%29.ifc");
  expect(file.headers.get("cache-control")).toContain("no-store");
  expect(Buffer.from(await file.arrayBuffer())).toEqual(Buffer.from(bytes));
  expect((await get(url + "&versionId=" + newer, viewer)).status).toBe(404);
  // Switch while the storage provider is opening the file.
  onRead = async () => { reference.currentVersionId = newer; };
  expect((await get(url, viewer)).status).toBe(404);
  onRead = undefined;
  expect((await get(url, viewer)).status).toBe(404);
  expect((await get(url.replace(versionId, newer), viewer)).status).toBe(404);
  reference.currentVersionId = versionId;
  linked = false;
  expect((await get(url, viewer)).status).toBe(404);
  expect(await (await get(root + "/" + fileId + "?download", viewer)).text()).toBe(bytes);

  // Revoking either the viewer's share or the owner's session during storage I/O withholds the response.
  linked = true;
  onRead = async () => {
    const removed = await post(`/models/${modelId}/share/${userId("reader@example.com")}/delete`, {}, owner);
    expect(removed.status).toBe(200);
  };
  expect((await plan(viewer)).status).toBe(409);
  expect((await get(url, viewer)).status).toBe(404);
  onRead = async () => { expect((await post("/logout", {}, owner)).status).toBe(303); };
  expect((await get(url, owner)).status).toBe(404);
}, 120_000);

async function checkSetDownloads(bucket?: ObjectStore) {
  await start(bucket);
  const owner = await signUp("owner@example.com", "Olive Owner");
  const viewer = await signUp("viewer@example.com", "Vic Viewer");
  const stranger = await signUp("stranger@example.com", "Sid Stranger");
  const teammate = await signUp("teammate@example.com", "Tess Teammate");
  const modelId = await makeModel(owner, "Creative Studio", "sample");
  await shareByInvitation(base, dataDir, { owner, recipient: viewer, modelId, email: "viewer@example.com", role: "view" });

  const empty = await (await get(`/models/${modelId}/files`, owner)).text();
  expect(empty).toContain("No files yet");
  // The page says where it is and leads back: My models, the model, then Files.
  const trail = /<nav[^>]*data-testid="files-trail"[^>]*>([\s\S]*?)<\/nav>/.exec(empty)?.[1] ?? "";
  expect(trail).toContain('href="/models"');
  expect(trail).toContain(`href="/m/${modelId}?view=plan"`);
  expect(trail).toMatch(/aria-current="page"[^>]*>\s*Files\s*</);

  const assistant = await connectAssistant(owner, SETS_FAMILY);
  const printed = answerOf(await assistant.callTool({ name: "bim_print_set_pdf", arguments: { project_id: HOSTED_PROJECT_ID, model_id: modelId, sheets: ["M-501"] } }));
  expect(printed).toMatchObject({ status: "printed", sheets: [expect.objectContaining({ number: "M-501" })] });
  const issue = () => assistant.callTool({ name: "bim_issue_set", arguments: {
    project_id: HOSTED_PROJECT_ID, model_id: modelId, name: "Issued for permit", expected_revision: printed.revision, sheets: ["M-501"],
  } }).then(answerOf);
  const [first, second] = await Promise.all([issue(), issue()]).finally(() => assistant.close());
  const [issued, retry] = first.status === "issued" ? [first, second] : [second, first];
  expect(issued).toMatchObject({ status: "issued", filed: { status: "not_filed", reason: expect.stringContaining("Files page") } });
  expect(retry).toMatchObject({ status: "already_issued", pdf_sha256: issued.pdf_sha256, manifest_url: issued.manifest_url });

  // The links the tools hand back are this app's own, not paths on the server's disk.
  expect(printed.download_url).toMatch(new RegExp(`^${base}/files/f-[0-9a-f]{32}$`));
  expect(issued.download_url).toMatch(new RegExp(`^${base}/files/f-[0-9a-f]{32}$`));
  if (bucket) {
    const record = new URL(String(issued.manifest_url)).pathname;
    expect(await (await get(record, viewer)).json()).toMatchObject({ issueId: issued.issue_id, pdfSha256: issued.pdf_sha256 });
    expect((await get(record, stranger)).status).toBe(404);
  } else {
    expect(issued.manifest_url).toMatch(/^file:\/\/.*\/manifest\.json$/);
    expect(JSON.parse(await readFile(fileURLToPath(String(issued.manifest_url)), "utf8"))).toEqual(expect.any(Object));
  }

  const saved = rows("SELECT kind, name, revision, sha256, size_bytes, content_type, created_by FROM model_files WHERE model_id = ? ORDER BY kind", modelId);
  expect(saved).toEqual([
    { kind: "issued_set", name: "Issued for permit", revision: issued.revision, sha256: issued.pdf_sha256, size_bytes: expect.any(Number), content_type: "application/pdf", created_by: userId("owner@example.com") },
    { kind: "printed_set", name: "Printed set", revision: printed.revision, sha256: printed.sha256, size_bytes: printed.bytes, content_type: "application/pdf", created_by: userId("owner@example.com") },
  ]);

  // A team the model is shared with to view: its member has no share of their own. The stranger's team has no grant.
  const at = "2026-11-30T00:00:00.000Z";
  write("INSERT INTO teams (id, name, owner_id, created_at) VALUES ('t-site', 'Site crew', ?, ?), ('t-other', 'Other crew', ?, ?)", userId("owner@example.com"), at, userId("stranger@example.com"), at);
  write("INSERT INTO team_members (team_id, user_id, role, created_at) VALUES ('t-site', ?, 'member', ?)", userId("teammate@example.com"), at);
  write("INSERT INTO team_shares (model_id, team_id, role, created_at) VALUES (?, 't-site', 'view', ?)", modelId, at);
  expect(rows("SELECT 1 AS own FROM model_shares WHERE user_id = ?", userId("teammate@example.com"))).toEqual([]);

  for (const [who, cookie] of [["the owner", owner], ["a view-only person", viewer], ["a view-only team member", teammate]] as const) {
    const page = await get(`/models/${modelId}/files`, cookie);
    expect([who, page.status]).toEqual([who, 200]);
    const html = await page.text();
    expect(html).toContain("Issued for permit");
    expect(html).toContain("Printed set");
    expect(html).toContain("from Olive Owner’s assistant (Test Assistant)");
    // Issued sets come first under their own heading, then check prints; each names its sheets from its own record.
    const text = html.replace(/<!-- -->/g, "").replace(/\s+/g, " ");
    expect(text.indexOf("Issued sets")).toBeGreaterThan(-1);
    expect(text.indexOf("Printed sets")).toBeGreaterThan(text.indexOf("Issued sets"));
    expect(text.match(/data-testid="model-file-sheets"/g)).toHaveLength(2);
    expect(text).toMatch(/1 sheet: M-501/);
    expect(text).toMatch(/M-501<\/span> [A-Z]/);
    // The kind label says what it means when pointed at, and doesn't share the Download button's colour.
    expect(text).toContain("Later edits never change it.");
    expect(text).toContain("Check prints of the saved model, for review. They are not issued.");
    expect(text).toContain("for review. It has not been issued.");
    const issuedLabel = /<span[^>]*title="Issued set:[^"]*"[^>]*>/.exec(text)?.[0] ?? "";
    expect(issuedLabel).toContain("border-(--mutiny-border)");
    expect(issuedLabel).not.toContain("bg-(--mutiny-accent)");
    expect(html.match(/href="\/files\/f-[0-9a-f]{32}"/g)).toHaveLength(2);
    const download = await get(new URL(String(printed.download_url)).pathname, cookie);
    expect([who, download.status]).toEqual([who, 200]);
    expect(download.headers.get("content-type")).toBe("application/pdf");
    expect(download.headers.get("content-disposition")).toBe(`attachment; filename="Creative-Studio-Printed-set-rev${String(printed.revision)}.pdf"`);
    expect(download.headers.get("x-content-type-options")).toBe("nosniff");
    const bytes = new Uint8Array(await download.arrayBuffer());
    expect(bytes.byteLength).toBe(printed.bytes);
    expect(sha(bytes)).toBe(printed.sha256);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
  }
  const issuedDownload = await get(new URL(String(issued.download_url)).pathname, viewer);
  expect(sha(new Uint8Array(await issuedDownload.arrayBuffer()))).toBe(issued.pdf_sha256);

  // Someone the model isn't shared with gets the same answer as for a file that never existed.
  expect((await get(`/models/${modelId}/files`, stranger)).status).toBe(404);
  const refused = await get(new URL(String(printed.download_url)).pathname, stranger);
  const unknown = await get(`/files/${modelFileId("nobody/sets/nothing.pdf")}`, stranger);
  expect([refused.status, unknown.status]).toEqual([404, 404]);
  expect((await refused.text()).replace(/\s+/g, " ")).toContain("That file isn&#x27;t here.");
  expect(await unknown.text()).not.toContain("%PDF-");
  const signedOut = await get(new URL(String(printed.download_url)).pathname);
  expect(signedOut.status).toBe(303);
  expect(signedOut.headers.get("location")).toMatch(/^\/login\?return_to=%2Ffiles%2Ff-/);

  // My models links to the page for the owner and for the person it is shared with.
  expect(await (await get("/models", owner)).text()).toContain(`href="/models/${modelId}/files"`);
  expect(await (await get("/models", viewer)).text()).toContain(`href="/models/${modelId}/files"`);
  expect(await (await get("/models", teammate)).text()).toContain(`href="/models/${modelId}/files"`);
  return { owner, stranger, file: new URL(String(issued.download_url)).pathname, digest: issued.pdf_sha256 };
}

/** The manifest can outlive a failed history write. Retry the same issue on another clock. */
async function checkIssueRecovery(store: ObjectStore) {
  const capturedAt = "2026-11-30T10:00:00.000Z";
  let interrupted = false;
  let manifestKey = "";
  let truncateManifest = false;
  const running = await start({
    ...store,
    async getBytes(key, options) {
      const result = await store.getBytes(key, options);
      if (truncateManifest && key === manifestKey && result.ok && result.value) return ok(result.value.slice(0, 12));
      return result;
    },
    async put(key, body, options) {
      if (!interrupted && key.endsWith("/manifest.json") && body instanceof Uint8Array) {
        manifestKey = key;
        // Model a capture on another writer's clock without changing the clock used for bucket signing.
        body = Buffer.from(JSON.stringify({ ...JSON.parse(new TextDecoder().decode(body)), capturedAt }));
      }
      if (!interrupted && key.includes(`${BUILDING}/sets/`) && key.includes("/issues/") && key.endsWith(".json")) {
        interrupted = true;
        throw new Error("interrupted before history");
      }
      return store.put(key, body, options);
    },
  });
  const owner = await signUp("owner@example.com", "Olive Owner");
  const modelId = await makeModel(owner, "Studio", "sample");
  const assistant = await connectAssistant(owner, SETS_FAMILY);
  const args = { project_id: HOSTED_PROJECT_ID, model_id: modelId, sheets: ["M-501"] };
  const rowsForIssue = () => rows("SELECT created_at, sha256 FROM model_files WHERE model_id = ? AND kind = 'issued_set'", modelId);
  const issueAndRetry = async () => {
    const printed = answerOf(await assistant.callTool({ name: "bim_print_set_pdf", arguments: args }));
    const issue = () => assistant.callTool({ name: "bim_issue_set", arguments: { ...args, name: "Permit", expected_revision: printed.revision } });
    expect((await issue()).isError).toBe(true);
    expect(interrupted).toBe(true);
    expect(rowsForIssue()).toEqual([]);
    const firstManifest = valueOrThrow(await store.getBytes(manifestKey));
    if (!firstManifest) throw new Error("missing manifest");
    truncateManifest = true;
    expect(await issue()).toMatchObject({ isError: true, content: [{ text: "Cannot confirm the saved manifest for this issue." }] });
    expect(rowsForIssue()).toEqual([]);
    truncateManifest = false;
    const issued = answerOf(await issue());
    expect(issued.status).toBe("issued");
    const retry = answerOf(await issue());
    expect(retry).toMatchObject({ status: "already_issued", issue_id: issued.issue_id, pdf_sha256: issued.pdf_sha256, download_url: issued.download_url });
    expect(valueOrThrow(await store.getBytes(manifestKey))).toEqual(firstManifest);
    expect(JSON.parse(new TextDecoder().decode(firstManifest))).toMatchObject({ capturedAt, issueId: issued.issue_id, pdfSha256: issued.pdf_sha256 });
    const files = createModelFileStore({ store, files: running.db.files, origin: base }).setFilesFor(userId("owner@example.com"))({} as never, HOSTED_PROJECT_ID);
    const history = await drawings.drawingSetHistory({ files, projectId: HOSTED_PROJECT_ID, modelId });
    expect(history.issues).toEqual([expect.objectContaining({ issueId: issued.issue_id, issuedAt: capturedAt, downloadUrl: issued.download_url })]);
    expect(rowsForIssue()).toEqual([{ created_at: capturedAt, sha256: issued.pdf_sha256 }]);
    return issued;
  };
  const issued = await issueAndRetry().finally(() => assistant.close());
  await stop();
  await start(store);
  const reopened = await get(new URL(String(issued.download_url)).pathname, owner);
  expect(sha(new Uint8Array(await reopened.arrayBuffer()))).toBe(issued.pdf_sha256);
  expect(rowsForIssue()).toEqual([{ created_at: capturedAt, sha256: issued.pdf_sha256 }]);
}

test("an interrupted issue retains its original capture on disk", async () => {
  await checkIssueRecovery(diskObjectStore(path.join(dataDir, "assistant-files")));
}, 120_000);

test("simultaneous calls issue one set on disk and only model readers can download it", async () => {
  await checkSetDownloads();
}, 120_000);

test("sets stored before the table existed are listed once at start, for the model each belongs to", async () => {
  await start();
  const owner = await signUp("owner@example.com", "Olive Owner");
  const first = await makeModel(owner, "East plant");
  const second = await makeModel(owner, "West plant");
  const person = userId("owner@example.com");
  await stop();

  const older = await storePrint(person, first, { stamp: "2026-11-20T09:00:00.000Z", revision: 3, bytes: pdf("first print") });
  await storePrint(person, first, { stamp: "2026-11-21T09:00:00.000Z", revision: 4, bytes: pdf("second print") });
  // A branch's sets folder (`<model>~<branch>` with the separator replaced) belongs to its model.
  await storePrint(person, `${first}~b-1`, { stamp: "2026-11-22T09:00:00.000Z", revision: 5, bytes: pdf("branch print"), folder: `${first}_b-1` });
  const issue = await storeIssue(person, second, { issueId: "11111111-2222-4333-8444-555555555555", name: "Issued for bid", stamp: "2026-11-23T09:00:00.000Z", revision: 7, bytes: pdf("the issue") });
  // Left out: a set of a model that is gone, a record whose PDF is missing, and a record that points outside the sets folders.
  await storePrint(person, "m-00000000000000000000", { stamp: "2026-11-24T09:00:00.000Z", revision: 1, bytes: pdf("orphan") });
  const lost = await storePrint(person, first, { stamp: "2026-11-25T09:00:00.000Z", revision: 6, bytes: pdf("lost") });
  await rm(path.join(dataDir, "assistant-files", lost));
  await writeFile(path.join(setsDir(person), BUILDING, "sets", first, "prints", "escape.json"), JSON.stringify({ kind: "set_print", modelId: first, modelRevision: 1,
    pdfFile: "../../../../accounts.sqlite", pdfSha256: "x", sheets: [], printedBy: person, printedAt: "2026-11-26T09:00:00.000Z" }));

  const running = await start();
  await running.settled();
  expect(rows("SELECT model_id, kind, name, revision, created_at FROM model_files ORDER BY created_at")).toEqual([
    { model_id: first, kind: "printed_set", name: "Printed set", revision: 3, created_at: "2026-11-20T09:00:00.000Z" },
    { model_id: first, kind: "printed_set", name: "Printed set", revision: 4, created_at: "2026-11-21T09:00:00.000Z" },
    { model_id: first, kind: "printed_set", name: "Printed set", revision: 5, created_at: "2026-11-22T09:00:00.000Z" },
    { model_id: second, kind: "issued_set", name: "Issued for bid", revision: 7, created_at: "2026-11-23T09:00:00.000Z" },
  ]);
  const listed = await (await get(`/models/${first}/files`, owner)).text();
  expect(listed).toContain("3 files. Issued sets first, each list newest first.");
  expect(listed.indexOf("Model Rev 5")).toBeLessThan(listed.indexOf("Model Rev 3"));
  const download = await get(`/files/${modelFileId(older)}`, owner);
  expect(Buffer.from(await download.arrayBuffer()).equals(pdf("first print"))).toBe(true);
  expect(Buffer.from(await (await get(`/files/${modelFileId(issue)}`, owner)).arrayBuffer()).equals(pdf("the issue"))).toBe(true);

  // Done once: a later start doesn't read the folders again, and listing the same sets twice saves nothing new.
  await stop();
  await storePrint(person, first, { stamp: "2026-11-27T09:00:00.000Z", revision: 8, bytes: pdf("written by hand later") });
  const again = await start();
  await again.settled();
  expect(rows("SELECT count(*) AS n FROM model_files")).toEqual([{ n: 4 }]);
  await rm(path.join(dataDir, "assistant-files", ".model-files-backfilled-v1"));
  const store = createModelFileStore({ ...onDisk(path.join(dataDir, "assistant-files")), files: again.db.files, origin: base });
  expect(await store.backfill()).toEqual({ found: 8, saved: 1, failed: 0 });
  expect(await store.backfill()).toBe("done_before");
});

test("deleting a model deletes its files' rows and contents and leaves another model's alone", async () => {
  await start();
  const owner = await signUp("owner@example.com", "Olive Owner");
  const doomed = await makeModel(owner, "East plant");
  const kept = await makeModel(owner, "West plant");
  const person = userId("owner@example.com");
  await stop();
  const print = await storePrint(person, doomed, { stamp: "2026-11-20T09:00:00.000Z", revision: 3, bytes: pdf("doomed print") });
  await storePrint(person, `${doomed}~b-1`, { stamp: "2026-11-20T10:00:00.000Z", revision: 4, bytes: pdf("doomed branch print"), folder: `${doomed}_b-1` });
  const issue = await storeIssue(person, doomed, { issueId: "11111111-2222-4333-8444-555555555555", name: "Issued for bid", stamp: "2026-11-21T09:00:00.000Z", revision: 5, bytes: pdf("doomed issue") });
  const keptPrint = await storePrint(person, kept, { stamp: "2026-11-22T09:00:00.000Z", revision: 2, bytes: pdf("kept print") });
  const keptIssue = await storeIssue(person, kept, { issueId: "99999999-2222-4333-8444-555555555555", name: "Issued for permit", stamp: "2026-11-23T09:00:00.000Z", revision: 2, bytes: pdf("kept issue") });
  const running = await start();
  await running.settled();
  expect(rows("SELECT count(*) AS n FROM model_files")).toEqual([{ n: 5 }]);

  expect((await post(`/models/${doomed}/delete`, {}, owner)).status).toBe(303);
  expect(rows("SELECT model_id FROM model_files ORDER BY created_at")).toEqual([{ model_id: kept }, { model_id: kept }]);
  const files = path.join(dataDir, "assistant-files");
  expect(await exists(path.join(files, print))).toBe(false);
  expect(await exists(path.join(files, issue))).toBe(false);
  expect(await exists(path.dirname(path.join(files, issue)))).toBe(false);
  expect((await readdir(path.join(setsDir(person), BUILDING, "sets"))).sort()).toEqual([kept]);
  expect((await readdir(path.join(setsDir(person), BUILDING, "issues"))).sort()).toEqual(["99999999-2222-4333-8444-555555555555"]);
  expect((await get(`/files/${modelFileId(print)}`, owner)).status).toBe(404);
  expect((await get(`/files/${modelFileId(keptPrint)}`, owner)).status).toBe(200);
  expect((await get(`/files/${modelFileId(keptIssue)}`, owner)).status).toBe(200);

  // A file the disk refuses to read is a 503 that says to try again, not a crash or a missing file.
  const unreadable = path.join(files, keptIssue);
  // Windows chmod changes the read-only attribute, and root can read mode 000.
  // Inject the same open failure only where a mode change cannot deny the read.
  const fs = jest.requireActual<typeof import("node:fs/promises")>("node:fs/promises");
  const openFile = fs.open;
  const denied = process.platform === "win32" || process.getuid?.() === 0
    ? jest.spyOn(fs, "open").mockImplementation(async (file, flags, mode) => {
        if (file === unreadable) throw Object.assign(new Error("Permission denied"), { code: "EACCES" });
        return openFile(file, flags, mode);
      })
    : null;
  if (!denied) await chmod(unreadable, 0o000);
  try {
    const refused = await get(`/files/${modelFileId(keptIssue)}`, owner);
    expect(refused.status).toBe(503);
    expect(await refused.text()).toContain("answering right now. Try the download again in a minute.");
  } finally {
    if (denied) denied.mockRestore();
    else await chmod(unreadable, 0o644);
  }

  // A listed file whose contents went missing says so instead of failing.
  await rm(path.join(files, keptPrint));
  const gone = await get(`/files/${modelFileId(keptPrint)}`, owner);
  expect(gone.status).toBe(404);
  expect(await gone.text()).toContain("no longer stored on this server");
});

describe("the hosted set store", () => {
  async function store(): Promise<{ db: WebStore; sets: ReturnType<ReturnType<ReturnType<typeof createModelFileStore>["setFilesFor"]>>; files: ReturnType<typeof createModelFileStore> }> {
    const db = openDb(path.join(dataDir, "accounts.sqlite"));
    await db.createUser({ id: "alex", email: "alex@example.test", displayName: "Alex", passwordHash: null });
    await db.createModel({ id: "m-plantroom", ownerId: "alex", name: "Plant room" });
    const files = createModelFileStore({ ...onDisk(path.join(dataDir, "assistant-files")), files: db.files, origin: "https://app.example.test" });
    return { db, files, sets: files.setFilesFor("alex")({} as never, HOSTED_PROJECT_ID) };
  }

  test("records a set when its record lands, once, and links its PDF to the app", async () => {
    const { db, sets, files } = await store();
    try {
      const stem = `${BUILDING}/sets/m-plantroom/prints/2026-11-30T10-00-00-000Z-rev2-abc`;
      const bytes = pdf("a print");
      const stored = await sets.put(`${stem}.pdf`, bytes, "application/pdf");
      const id = modelFileId(`alex/sets/${stem}.pdf`);
      expect(stored).toEqual({ existed: false, downloadUrl: `https://app.example.test/files/${id}`, expiresInSeconds: 86_400 });
      // Nothing is listed until the record that names the PDF is stored, as the tools read a print.
      expect(await db.files.of("m-plantroom")).toEqual([]);
      const record = new TextEncoder().encode(JSON.stringify({ kind: "set_print", modelId: "m-plantroom", modelRevision: 2, pdfFile: `${stem}.pdf`, pdfSha256: sha(bytes),
        sheets: [], printedBy: "alex", printedAt: "2026-11-30T10:00:00.000Z" }));
      expect((await sets.put(`${stem}.json`, record, "application/json")).downloadUrl).toMatch(/^file:\/\//);
      expect(await db.files.of("m-plantroom")).toEqual([{ id, model_id: "m-plantroom", created_by: "alex", created_by_name: "Alex", kind: "printed_set", name: "Printed set",
        content_type: "application/pdf", size_bytes: bytes.byteLength, sha256: sha(bytes), revision: 2, created_at: "2026-11-30T10:00:00.000Z", storage_key: `alex/sets/${stem}.pdf` }]);
      // A retried tool call stores the same paths again and changes nothing.
      expect((await sets.put(`${stem}.pdf`, bytes, "application/pdf")).existed).toBe(true);
      await sets.put(`${stem}.json`, record, "application/json");
      expect(await db.files.of("m-plantroom")).toHaveLength(1);
      expect(await sets.link(`${stem}.pdf`)).toEqual({ downloadUrl: `https://app.example.test/files/${id}`, expiresInSeconds: 86_400 });
      expect((await sets.link(`${stem}.json`)).downloadUrl).toMatch(/^file:\/\//);
      expect(await sets.list(`${BUILDING}/sets/m-plantroom/prints`, 10)).toHaveLength(2);
      expect(new TextDecoder().decode((await sets.read(`${stem}.pdf`)) ?? new Uint8Array())).toContain("a print");
      expect(await sets.fileInProject({ storagePath: `${stem}.pdf`, name: "x", sizeBytes: 1, sha256: "x", userId: "alex" })).toMatchObject({ status: "not_filed" });
      const opened = valueOrThrow(await files.open({ storage_key: `alex/sets/${stem}.pdf` }));
      expect(opened?.info.sizeBytes).toBe(bytes.byteLength);
      expect(opened ? Buffer.from(await readAll(opened.body)).equals(Buffer.from(bytes)) : false).toBe(true);
      expect(await files.open({ storage_key: "../accounts.sqlite" })).toEqual(ok(null));
      expect(await files.open({ storage_key: "alex/sets/nothing.pdf" })).toEqual(ok(null));
    } finally { await db.close(); }
  });

  test("a retry after a failed index uses the published summary, not the attempted replacement", async () => {
    const { db, sets } = await store();
    try {
      const issueId = "11111111-2222-4333-8444-555555555555";
      const pdfFile = `${BUILDING}/issues/${issueId}/set.pdf`;
      const record = `${BUILDING}/sets/m-plantroom/issues/${issueId}.json`;
      const issuedAt = "2026-11-30T10:00:00.000Z";
      const bytes = pdf("one issue");
      const summary = (at: string) => Buffer.from(JSON.stringify({
        issueId, name: "Permit", modelRevision: 2, issuedAt: at, issuedBy: "alex", pdfFile, sheets: [],
      }));
      await sets.put(pdfFile, bytes, "application/pdf");
      jest.spyOn(db.files, "record").mockRejectedValueOnce(new Error("interrupted index"));
      await expect(sets.put(record, summary(issuedAt), "application/json")).rejects.toThrow("interrupted index");
      expect(await db.files.of("m-plantroom")).toEqual([]);
      expect((await sets.put(record, summary("2026-11-30T10:00:02.000Z"), "application/json")).existed).toBe(true);
      expect(await sets.read(record)).toEqual(new Uint8Array(summary(issuedAt)));
      expect(await db.files.of("m-plantroom")).toEqual([expect.objectContaining({ created_at: issuedAt, sha256: sha(bytes) })]);
    } finally { await db.close(); }
  });

  test("runs on any object store: records, reads, backfills and removes without a disk folder", async () => {
    const db = openDb(path.join(dataDir, "accounts.sqlite"));
    try {
      await db.createUser({ id: "alex", email: "alex@example.test", displayName: "Alex", passwordHash: null });
      await db.createModel({ id: "m-plantroom", ownerId: "alex", name: "Plant room" });
      const objects = memoryObjectStore();
      const files = createModelFileStore({ store: objects, localFileUrl: (key) => `memory:${key}`, files: db.files, origin: "https://app.example.test" });
      // SAFETY: the hosted set store never reads the tool call's context; the other tests here pass it the same way.
      const sets = files.setFilesFor("alex")({} as never, HOSTED_PROJECT_ID);
      const stem = `${BUILDING}/sets/m-plantroom/prints/2026-11-30T10-00-00-000Z-rev2-abc`;
      const bytes = pdf("a print in memory");
      await sets.put(`${stem}.pdf`, bytes, "application/pdf");
      await sets.put(`${stem}.json`, new TextEncoder().encode(JSON.stringify({ kind: "set_print", modelId: "m-plantroom", modelRevision: 2, pdfFile: `${stem}.pdf`,
        pdfSha256: sha(bytes), sheets: [{ number: "M-101", title: "Plant room" }], printedBy: "alex", printedByName: "Alex's assistant", printedAt: "2026-11-30T10:00:00.000Z" })), "application/json");
      const [row] = await db.files.of("m-plantroom");
      expect(row).toMatchObject({ kind: "printed_set", storage_key: `alex/sets/${stem}.pdf`, sha256: sha(bytes) });
      if (!row) throw new Error("no row");
      expect((await files.describe([row])).get(row.id)).toEqual({ sheets: [{ number: "M-101", title: "Plant room", revision: null }], madeWith: "Alex's assistant" });
      const opened = valueOrThrow(await files.open(row));
      expect(opened ? sha(await readAll(opened.body)) : null).toBe(sha(bytes));
      expect(await files.backfill()).toEqual({ found: 1, saved: 0, failed: 0 });
      expect(await files.backfill()).toBe("done_before");
      await files.removeStored("m-plantroom", [row]);
      expect(await files.open(row)).toEqual(ok(null));
      expect(await objects.list(`alex/sets/${BUILDING}/sets`)).toEqual(ok({ objects: [], folders: [] }));
    } finally { await db.close(); }
  });

  test("the store keeps a row once, without a maker when the account is gone, never for a missing model, and drops it with its model", async () => {
    const { db } = await store();
    try {
      const file: NewModelFile = { modelId: "m-plantroom", createdBy: "nobody", kind: "issued_set", name: "Issued for permit", contentType: "application/pdf", sizeBytes: 12, sha256: "abc",
        revision: 4, createdAt: "2026-11-30T10:00:00.000Z", storageKey: "nobody/sets/x.pdf" };
      expect(await db.files.record(file)).toBe("saved");
      expect(await db.files.record({ ...file, name: "Changed" })).toBe("exists");
      expect(await db.files.record({ ...file, modelId: "m-missing", storageKey: "nobody/sets/y.pdf" })).toBe("no_model");
      expect(await db.files.byId(modelFileId("nobody/sets/x.pdf"))).toMatchObject({ name: "Issued for permit", created_by: null, created_by_name: null });
      expect(await db.files.byId(modelFileId("nobody/sets/y.pdf"))).toBeNull();
      await db.deleteModel("m-plantroom", "alex");
      expect(await db.files.byId(modelFileId("nobody/sets/x.pdf"))).toBeNull();
    } finally { await db.close(); }
  });
});

test("the Supabase store records and lists files through RPCs", async () => {
  const seen: { path: string; body: unknown }[] = [];
  const row = { id: "f-1", model_id: "plant", created_by: "alex", created_by_name: "Alex", kind: "issued_set", name: "Issued for permit", content_type: "application/pdf",
    size_bytes: 2048, sha256: "abc", revision: 4, created_at: "2026-11-30T10:00:00+00:00", storage_key: "alex/sets/x.pdf" };
  const store = openSupabaseStore({ url: "https://example-project.supabase.co", secretKey: "test-secret", fetchImpl: async (input, init) => {
    const url = new URL(String(input));
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null;
    seen.push({ path: url.pathname, body });
    if (url.pathname === "/rest/v1/rpc/web_record_model_file") return Response.json(body?.p_model === "plant" ? "saved" : "no_model");
    if (url.pathname === "/rest/v1/rpc/web_model_files") return Response.json(body?.p_model === "plant" || body?.p_id === "f-1" ? [row] : []);
    return Response.json([]);
  } });
  const file: NewModelFile = { modelId: "plant", createdBy: "alex", kind: "issued_set", name: "Issued for permit", contentType: "application/pdf", sizeBytes: 2048, sha256: "abc",
    revision: 4, createdAt: "2026-11-30T10:00:00.000Z", storageKey: "alex/sets/x.pdf" };
  expect(await store.files.record(file)).toBe("saved");
  expect(await store.files.record({ ...file, modelId: "gone" })).toBe("no_model");
  expect(await store.files.of("plant")).toEqual([row]);
  expect(await store.files.byId("f-1")).toEqual(row);
  expect(await store.files.byId("f-2")).toBeNull();
  expect(seen[0]).toEqual({ path: "/rest/v1/rpc/web_record_model_file", body: { p_id: modelFileId("alex/sets/x.pdf"), p_model: "plant", p_created_by: "alex", p_kind: "issued_set",
    p_name: "Issued for permit", p_content_type: "application/pdf", p_size_bytes: 2048, p_sha256: "abc", p_revision: 4, p_created_at: "2026-11-30T10:00:00.000Z", p_storage_key: "alex/sets/x.pdf" } });
  expect(seen.slice(2).map((s) => s.body)).toEqual([{ p_model: "plant", p_id: null }, { p_model: null, p_id: "f-1" }, { p_model: null, p_id: "f-2" }]);
});

test("the copier carries file rows to Postgres with the maker's remapped account", async () => {
  const sqlitePath = path.join(dataDir, "accounts.sqlite");
  const sqlite = openDb(sqlitePath);
  await sqlite.createUser({ id: "local-ada", email: "ada@example.com", displayName: "Ada", passwordHash: null });
  await sqlite.confirmEmail("local-ada", "ada@example.com");
  await sqlite.createModel({ id: "mdl-1", ownerId: "local-ada", name: "Studio" });
  await sqlite.files.record({ modelId: "mdl-1", createdBy: "local-ada", kind: "printed_set", name: "Printed set", contentType: "application/pdf", sizeBytes: 9, sha256: "abc",
    revision: 1, createdAt: "2026-11-30T10:00:00.000Z", storageKey: "local-ada/sets/x.pdf" });
  await sqlite.close();
  const posted: { path: string; body: unknown }[] = [];
  const fetchImpl: Fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/rest/v1/users" && (init?.method ?? "GET") === "GET") return Response.json([{ id: "pg-ada", email: "ada@example.com", password_hash: null, email_confirmed_at: "2026-11-01T00:00:00.000Z" }]);
    posted.push({ path: url.pathname, body: init?.body ? JSON.parse(String(init.body)) : null });
    return new Response(null, { status: 204 });
  };
  const summary = await migrateSqliteToSupabase({ sqlitePath, supabaseUrl: "https://example-project.supabase.co", secretKey: "test-secret", fetchImpl });
  expect(summary.tables.model_files).toBe(1);
  // The contents stay under the folder of the account that made them, so the key is copied as it is.
  expect(posted.find((p) => p.path === "/rest/v1/model_files")?.body).toEqual([
    { id: modelFileId("local-ada/sets/x.pdf"), model_id: "mdl-1", created_by: "pg-ada", kind: "printed_set", name: "Printed set", content_type: "application/pdf", size_bytes: 9,
      sha256: "abc", revision: 1, created_at: "2026-11-30T10:00:00.000Z", storage_key: "local-ada/sets/x.pdf" },
  ]);
});

test("a download's name, a size and a kind read plainly", () => {
  expect(downloadName("Sample Warehouse", { name: "Issued for permit", revision: 12, content_type: "application/pdf" })).toBe("Sample-Warehouse-Issued-for-permit-rev12.pdf");
  expect(downloadName("Café \"A\"\r\nx: y/../z", { name: "Set; rm -rf", revision: null, content_type: "application/pdf" })).toBe("Cafe-Ax-y..z-Set-rm--rf.pdf");
  expect(downloadName("“”", { name: "…", revision: null, content_type: "text/plain" })).toBe("file");
  expect([formatBytes(512), formatBytes(2048), formatBytes(350 * 1024), formatBytes(5.5 * 1024 * 1024), formatBytes(64 * 1024 * 1024)]).toEqual(["512 B", "2.0 KB", "350 KB", "5.5 MB", "64 MB"]);
  expect([fileKindLabel("printed_set"), fileKindLabel("issued_set"), fileKindLabel("printed_sheet")]).toEqual(["Printed set", "Issued set", "printed sheet"]);
  expect(fileKindHint({ kind: "issued_set", revision: 12 })).toBe("Issued set: drawn from a capture of the model at Rev 12 and kept as issued. Later edits never change it.");
  expect(fileKindHint({ kind: "printed_set", revision: null })).toBe("Printed set: a check print of the saved model, for review. It has not been issued.");
  expect(fileKindHint({ kind: "printed_sheet" as ModelFile["kind"], revision: 3 })).toBe("printed sheet");
  // Issued sets lead, a kind from a later release gets its own group, and a kind with no file gets none.
  const of = (id: string, kind: string) => ({ id, kind }) as unknown as ModelFile;
  const groups = fileGroups([of("a", "printed_set"), of("b", "printed_sheet"), of("c", "issued_set"), of("d", "printed_set")]);
  expect(groups.map((g) => [g.title, g.files.map((f) => f.id)])).toEqual([["Issued sets", ["c"]], ["Printed sets", ["a", "d"]], ["Printed sheet", ["b"]]]);
  expect(fileGroups([of("a", "printed_set")]).map((g) => g.title)).toEqual(["Printed sets"]);
  expect(downloadName("Sample Warehouse", { name: "RTU-1.glb", revision: 4, content_type: "model/gltf-binary" })).toBe("Sample-Warehouse-RTU-1-rev4.glb");
  expect(downloadName("Sample Warehouse", { name: "RTU-1.obj", revision: 4, content_type: "model/obj" })).toBe("Sample-Warehouse-RTU-1-rev4.obj");
  expect([fileKindLabel("export_3d"), fileKindLabel("export_ifc")]).toEqual(["3D export", "IFC export"]);
  expect(fileGroups([of("a", "export_3d"), of("b", "issued_set")]).map((g) => g.title)).toEqual(["Issued sets", "3D exports"]);
  // A script's renders: their own kind and group, saved as PNG or ZIP, and never released to a model token.
  expect([modelExportKind("still"), modelExportKind("flythrough"), modelExportKind("glb"), modelExportKind("ifc")]).toEqual(["export_render", "export_render", "export_3d", "export_ifc"]);
  expect(fileKindLabel("export_render")).toBe("Render");
  expect(fileKindHint({ kind: "export_render", revision: 7 })).toBe("Render: a path-traced still (PNG) or flythrough frames (ZIP of PNG) made from the saved model at Rev 7.");
  expect(fileGroups([of("a", "export_render"), of("b", "export_3d")]).map((g) => g.title)).toEqual(["3D exports", "Renders"]);
  expect(downloadName("Sample Pavilion", { name: "entry.png", revision: 5, content_type: "image/png" })).toBe("Sample-Pavilion-entry-rev5.png");
  expect(downloadName("Sample Pavilion", { name: "approach.zip", revision: 5, content_type: "application/zip" })).toBe("Sample-Pavilion-approach-rev5.zip");
  expect([isBearerExport("export_render", "image/png"), isBearerExport("export_render", "application/zip"), isBearerExport("export_3d", "model/gltf-binary")]).toEqual([false, false, true]);
});

test("the base model file store refuses private-copy exports and drawing PDFs before writing bytes", async () => {
  const running = await start();
  const cookie = await signUp("copy-file-author@example.com", "Copy file author");
  const modelId = await makeModel(cookie, "Approved documents");
  const person = userId("copy-file-author@example.com");
  const root = path.join(dataDir, "copy-file-store");
  const sources: string[] = [];
  const store = createModelFileStore({ ...onDisk(root), files: running.db.files, origin: base, canPublishFrom: async (source) => {
    sources.push(source);
    return source === modelId;
  } });
  const copy = `${modelId}~private_wip`;
  const pdfPath = `${BUILDING}/sets/${modelId}_private_wip/prints/drawing.pdf`;
  const files = store.setFilesFor(person)({} as never, HOSTED_PROJECT_ID);
  const bytes = pdf("not for the shared Files page");
  await expect(files.put(pdfPath, bytes, "application/pdf")).rejects.toThrow("not published to Main");
  await expect(store.saveExport({
    personId: person, modelId: copy, target: "obj", label: "Private model", fileName: "draft.obj",
    mime: "model/obj", bytes, sha256: sha(bytes), revision: 1,
  })).rejects.toThrow("not published to Main");
  // Only the drawing PDF reaches the Main-publication policy. A script export never tries that path for a copy.
  expect(sources).toEqual([copy]);
  expect(rows("SELECT count(*) AS n FROM model_files")).toEqual([{ n: 0 }]);
  await expect(stat(root)).rejects.toMatchObject({ code: "ENOENT" });
});

test("sheet exports have their own review grouping, authenticated PDF link and original bytes", async () => {
  await start();
  const owner = await signUp("print@example.com", "Alex");
  const other = await signUp("elsewhere@example.com", "Dee");
  const modelId = await makeModel(owner, "Plan print");
  const db = openDb(path.join(dataDir, "accounts.sqlite"));
  const store = createModelFileStore({ ...onDisk(path.join(dataDir, "assistant-files")), files: db.files, origin: base });
  const bytes = Buffer.from("%PDF-1.7\nreview fixture\n");
  const saved = await store.saveExport({
    personId: userId("print@example.com"), modelId, target: "pdf",
    label: "M-101", fileName: "M-101.pdf", mime: "application/pdf", bytes, sha256: sha(bytes), revision: 2,
  });
  await db.close();
  const pathName = new URL(saved.downloadUrl).pathname;
  expect((await get(pathName, other)).status).toBe(404);
  const page = await (await get(`/models/${modelId}/files`, owner)).text();
  expect(page).toContain("Sheet PDFs");
  const file = await get(pathName, owner);
  expect(file.headers.get("content-type")).toBe("application/pdf");
  expect(file.headers.get("content-disposition")).toContain(".pdf");
  expect(Buffer.from(await file.arrayBuffer())).toEqual(bytes);
});

test("3D exports saved via saveExport appear in model files and download exact bytes", async () => {
  await start();
  const cookie = await signUp("exporter@example.com", "Alex");
  const modelId = await makeModel(cookie, "Export Shop", "sample");
  const userId = String(rows("SELECT id FROM users WHERE email = ?", "exporter@example.com")[0]?.id ?? "");
  const db = openDb(path.join(dataDir, "accounts.sqlite"));
  const store = createModelFileStore({ ...onDisk(path.join(dataDir, "assistant-files")), files: db.files, origin: base });
  const glbBytes = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 12, 0, 0, 0]);
  const sha256 = createHash("sha256").update(glbBytes).digest("hex");
  const saved = await store.saveExport({
    personId: userId,
    modelId,
    target: "glb",
    label: "RTU-1 (GLB)",
    fileName: "RTU-1.glb",
    mime: "model/gltf-binary",
    bytes: glbBytes,
    sha256,
    revision: 2,
  });
  await db.close();

  expect(saved.downloadUrl).toBe(`${base}/files/${saved.fileId}`);
  const listPage = await get(`/models/${modelId}/files`, cookie);
  expect(listPage.status).toBe(200);
  const pageHtml = await listPage.text();
  expect(pageHtml).toContain("3D exports");
  expect(pageHtml).toContain("RTU-1 (GLB)");

  const dl = await get(`/files/${saved.fileId}`, cookie);
  expect(dl.status).toBe(200);
  expect(dl.headers.get("content-type")).toBe("model/gltf-binary");
  expect(dl.headers.get("content-disposition")).toContain(".glb");
  expect(new Uint8Array(await dl.arrayBuffer())).toEqual(glbBytes);
});

test("withdrawing a live-model share denies an existing issued PDF link without changing the saved bytes", async () => {
  const running = await start();
  const ownerEmail = "engineer@firm-a.example";
  const reviewerEmail = "coordinator@firm-b.example";
  const owner = await signUp(ownerEmail, "Firm A Engineer");
  const reviewer = await signUp(reviewerEmail, "Firm B Coordinator");
  const modelId = await makeModel(owner, "Sample Coordination Building");
  const bytes = pdf("approved coordination sheet");
  const person = userId(ownerEmail);
  const store = createModelFileStore({ ...onDisk(path.join(dataDir, "assistant-files")), files: running.db.files, origin: base });
  const sets = store.setFilesFor(person)({} as never, HOSTED_PROJECT_ID);
  const issueId = "11111111-2222-4333-8444-555555555555";
  const pdfFile = `${BUILDING}/issues/${issueId}/set.pdf`;
  // Use the same write path as the issuing tool. The test above covers rendering the PDF.
  const { downloadUrl } = await sets.put(pdfFile, bytes, "application/pdf");
  await sets.put(`${BUILDING}/sets/${modelId}/issues/${issueId}.json`, Buffer.from(JSON.stringify({
    issueId, name: "Approved coordination sheet", modelRevision: 12,
    issuedAt: "2026-11-23T09:00:00.000Z", issuedBy: person, issuedByName: "Firm A Engineer", pdfFile, sheets: [],
  })), "application/json");
  const file = new URL(downloadUrl).pathname;
  expect((await get(file, reviewer)).status).toBe(404);

  await shareByInvitation(base, dataDir, { owner, recipient: reviewer, modelId, email: reviewerEmail, role: "view" });
  const visible = await get(file, reviewer);
  expect(visible.status).toBe(200);
  expect(visible.headers.get("cache-control")).toBe("private, no-store");
  expect(sha(new Uint8Array(await visible.arrayBuffer()))).toBe(sha(bytes));

  const removed = await post("/models/" + modelId + "/share/" + userId(reviewerEmail) + "/delete", {}, owner);
  expect(removed.status).toBe(200);
  expect((await get("/models/" + modelId + "/files", reviewer)).status).toBe(404);
  const denied = await get(file, reviewer);
  expect(denied.status).toBe(404);
  expect(await denied.text()).not.toContain("%PDF-");
  const retained = await get(file, owner);
  expect(retained.status).toBe(200);
  expect(sha(new Uint8Array(await retained.arrayBuffer()))).toBe(sha(bytes));
});

test.each([
  { suffix: "", revoke: "share" },
  { suffix: "/manifest", revoke: "share" },
  { suffix: "", revoke: "session" },
  { suffix: "/manifest", revoke: "session" },
  { suffix: "", revoke: "signing" },
  { suffix: "", revoke: "listing" },
])("rechecks access to remote issued file$suffix after revocation ($revoke)", async ({ suffix, revoke }) => {
  const bucket: ObjectStore = memoryObjectStore();
  const running = await start(bucket);
  const ownerEmail = "owner@example.test";
  const reviewerEmail = "reviewer@example.test";
  const owner = await signUp(ownerEmail, "Olive Owner");
  const reviewer = await signUp(reviewerEmail, "Rae Reviewer");
  const modelId = await makeModel(owner, "Studio");
  const files = createModelFileStore({ store: bucket, files: running.db.files, origin: base });
  const sets = files.setFilesFor(userId(ownerEmail))({} as never, HOSTED_PROJECT_ID);
  const issueId = "11111111-2222-4333-8444-555555555555";
  const folder = `${BUILDING}/issues/${issueId}`;
  const pdfFile = folder + "/set.pdf";
  const { downloadUrl } = await sets.put(pdfFile, pdf("studio"), "application/pdf");
  await sets.put(folder + "/manifest.json", Buffer.from(JSON.stringify({ issueId })), "application/json");
  await sets.put(`${BUILDING}/sets/${modelId}/issues/${issueId}.json`, Buffer.from(JSON.stringify({
    issueId, name: "Studio issue", modelRevision: 0, issuedAt: "2026-11-23T09:00:00Z", pdfFile,
  })), "application/json");
  const file = new URL(downloadUrl).pathname + suffix;
  await shareByInvitation(base, dataDir, { owner, recipient: reviewer, modelId, email: reviewerEmail, role: "view" });
  const before = await get(file, reviewer);
  expect(before.status).toBe(200);
  const bytes = new Uint8Array(await before.arrayBuffer());

  const logout = async () => { expect((await post("/logout", {}, reviewer)).status).toBe(303); };
  if (revoke === "signing") {
    const signed = "https://example.invalid/synthetic";
    bucket.signReadUrl = async () => { await logout(); return ok(signed); };
    const denied = await get(file, reviewer);
    expect(denied.status).toBe(404);
    expect(denied.headers.get("location")).toBeNull();
    bucket.signReadUrl = async () => ok(signed);
    expect((await get(file, owner)).headers.get("location")).toBe(signed);
    return;
  }
  if (revoke === "listing") {
    const page = `/models/${modelId}/files`;
    expect((await get(page, reviewer)).status).toBe(200);
    const read = bucket.getBytes.bind(bucket);
    jest.spyOn(bucket, "getBytes").mockImplementationOnce(async (key, options) => {
      const record = await read(key, options);
      await logout();
      return record;
    });
    const denied = await get(page, reviewer);
    expect(denied.status).toBe(404);
    expect(await denied.text()).not.toContain("Studio issue");
    expect(await (await get(page, owner)).text()).toContain("Studio issue");
    return;
  }

  const open = bucket.get.bind(bucket);
  const cancelled = jest.fn();
  jest.spyOn(bucket, "get").mockImplementationOnce(async (key) => {
    const stored = await open(key);
    if (!stored.ok || !stored.value) throw new Error("Missing stored fixture");
    const body = stored.value.body;
    const cancel = body.cancel.bind(body);
    jest.spyOn(body, "cancel").mockImplementation(async () => { cancelled(); await cancel(); });
    if (revoke === "session") await logout();
    else {
      const removed = await post(`/models/${modelId}/share/${userId(reviewerEmail)}/delete`, {}, owner);
      expect(removed.status).toBe(200);
    }
    return stored;
  });
  expect((await get(file, reviewer)).status).toBe(404);
  expect(cancelled).toHaveBeenCalledTimes(1);
  expect(new Uint8Array(await (await get(file, owner)).arrayBuffer())).toEqual(bytes);
});

const endpoint = process.env.MUTINYBIM_TEST_S3_ENDPOINT;
if (endpoint) describe("private S3 bucket", () => {
  const settings = valueOrThrow(parseStorage({
    MUTINYBIM_WEB_STORAGE: "s3", MUTINYBIM_WEB_STORAGE_ENDPOINT: endpoint, MUTINYBIM_WEB_STORAGE_PATH_STYLE: "1",
    MUTINYBIM_WEB_STORAGE_BUCKET: `test-${randomBytes(6).toString("hex")}`,
    MUTINYBIM_WEB_STORAGE_ACCESS_KEY_ID: process.env.MUTINYBIM_TEST_S3_KEY,
    MUTINYBIM_WEB_STORAGE_SECRET_ACCESS_KEY: process.env.MUTINYBIM_TEST_S3_SECRET,
  }));
  if (!settings) throw new Error("Expected bucket storage");
  let store: ObjectStore;
  beforeAll(async () => {
    const { bucket, accessKeyId, secretAccessKey, region } = settings;
    const aws = new AwsClient({ accessKeyId, secretAccessKey, region, service: "s3" });
    expect((await aws.fetch(`${endpoint}/${bucket}`, { method: "PUT" })).ok).toBe(true);
    store = valueOrThrow(await openBucket(settings));
  });
  describeObjectStore("S3", () => scopedObjectStore(store, valueOrThrow(parseObjectKey(randomBytes(8).toString("hex")))));

  test("a direct upload cannot overspend, overwrite or escape into assistant files", async () => {
    const files = valueOrThrow(await openBucket(settings, "uploads"));
    const key = randomBytes(16).toString("hex");
    const { url, headers } = valueOrThrow(await files.signPutUrl!(key, 4, 60));
    const put = (body: string) => fetch(url, { headers, method: "PUT", body });
    expect((await put("12345")).ok).toBe(false);
    expect((await put("1234")).ok).toBe(true);
    expect([409, 412]).toContain((await put("5678")).status);
    expect(valueOrThrow(await store.head(key))).toBeNull();
    const slice = valueOrThrow(await files.getRange!(key, { start: 1, end: 2, total: 4 }));
    expect(await new Response(slice?.body).text()).toBe("23");
    valueOrThrow(await files.delete(key));
  });

  test("an interrupted issue retains its original capture in a bucket", () => checkIssueRecovery(store), 120_000);

  test("two simultaneous calls publish one set and only authorized readers get its bytes or signed link", async () => {
    // Force different calls to win the PDF and manifest writes on the real bucket.
    const manifest = Promise.withResolvers<void>();
    const { owner, stranger, file, digest } = await checkSetDownloads({
      ...store,
      async put(key, body, options) {
        const result = await store.put(key, body, options);
        if (key.endsWith("/manifest.json")) manifest.resolve();
        if (result.ok && !result.value.existed && key.includes("/issues/") && key.endsWith(".pdf")) await manifest.promise;
        return result;
      },
    });
    await stop();
    await start(valueOrThrow(await openBucket({ ...settings, downloads: "signed" })));
    expect((await get(file, stranger)).status).toBe(404);
    const redirect = await get(file, owner);
    expect(redirect.status).toBe(302);
    const url = new URL(redirect.headers.get("location") ?? "");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
    const signed = await fetch(url);
    expect(signed.headers.get("content-disposition")).toMatch(/^attachment/);
    expect(sha(new Uint8Array(await signed.arrayBuffer()))).toBe(digest);
  }, 120_000);
});
