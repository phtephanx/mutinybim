/**
 * @jest-environment node
 *
 * The hosted app end to end over HTTP and WebSocket: sign up, make a model,
 * keep strangers out, share it to view or edit, edit it through the model
 * server with an agent key (as the tool server does), find edits, branches
 * and saved versions after a restart, and get back in with a reset link.
 */
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rename, rm, rmdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { parseArgs, startCli } from "../../../packages/bim-mcp/src/cli";
import { AgentSession, agentActor, builtinWebSocketFactory } from "@permitzip/bim-sync";
import WebSocket from "ws";
import { createApp, type App, type AppOptions, type ModelReviewTarget } from "../src/app";
import { parseModelReviews, ReviewAccessDenied, ReviewContextChanged, type ModelReviewProvider } from "../src/model-reviews";
import type { Mail, Mailer } from "../src/mailer";
import { ModelStore, prepareStarterTemplates, starterModel } from "../src/models";
import { digest, randomToken } from "../src/secrets";
import { createThermalWorkerFetch, isLoopbackHostname } from "../src/thermal-fetch";
import type { WebConfig } from "../src/config";
import type { Fetch } from "../src/oauth";
import { shareByInvitation } from "../__fixtures__/invitation";
import { seedTeamShare } from "../__fixtures__/team-share";

let dataDir = "";
let app: App | null = null;
let base = "";

function config(port: number, extra: Partial<WebConfig> = {}): WebConfig {
  return { port, host: "127.0.0.1", origin: `http://127.0.0.1:${port}`, dataDir, modelLimit: 3, signupOpen: true, providers: [], quote: null, secure: false, ...extra };
}

async function start(extra: Partial<WebConfig> = {}, fetchImpl?: Fetch, more: AppOptions = {}): Promise<void> {
  const probe = createApp(config(0, extra), { editor: false, ...(fetchImpl ? { fetchImpl } : {}) });
  await new Promise<void>((resolve) => probe.server.listen(0, "127.0.0.1", resolve));
  const address = probe.server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  await probe.close();
  app = createApp(config(address.port, extra), { editor: false, ...(fetchImpl ? { fetchImpl } : {}), ...more });
  // Page bootstrap tests need the signed-in HTML without warming a client build.
  if (more.editor) await new Promise<void>(resolve => app!.server.listen(address.port, "127.0.0.1", resolve));
  else await app.listen();
  base = `http://127.0.0.1:${address.port}`;
}

async function post(pathname: string, form: Record<string, string>, cookie = ""): Promise<Response> {
  return fetch(`${base}${pathname}`, { method: "POST", redirect: "manual", headers: { origin: base, cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() });
}

function sessionCookie(response: Response): string {
  const raw = response.headers.get("set-cookie") ?? "";
  const match = raw.match(/mutinybim_session=[^;]+/);
  if (!match) throw new Error(`no session cookie in ${raw}`);
  return match[0];
}

async function signUp(email: string, name = "Sam Example"): Promise<string> {
  const response = await post("/signup", { name, email, password: "correct-horse" });
  expect(response.status).toBe(303);
  return sessionCookie(response);
}

async function makeModel(cookie: string, name: string): Promise<string> {
  const response = await post("/models", { name, start: "blank" }, cookie);
  expect(response.status).toBe(303);
  const id = response.headers.get("location")?.match(/\/m\/([a-z0-9-]+)/)?.[1];
  if (!id) throw new Error("no model id in the redirect");
  return id;
}

async function makeAgentKey(cookie: string): Promise<string> {
  const page = await (await post("/connect/keys", { label: "Test assistant" }, cookie)).text();
  const key = page.match(/data-testid="new-agent-key">(mbk_[A-Za-z0-9_-]+)<\/code>/)?.[1];
  if (!key) throw new Error("the connect page showed no new key");
  return key;
}

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mutinybim-web-test-"));
});

afterEach(async () => {
  await app?.close();
  app = null;
  await rm(dataDir, { recursive: true, force: true });
});

test("a hosted fork starts with only the reviewed design, no history, grants, or internal notes", async () => {
  await start({ modelLimit: 2 });
  const owner = await signUp("original-author@example.test", "Original author");
  const reviewer = await signUp("original-reviewer@example.test", "Original reviewer");
  const modelId = await makeModel(owner, "Original design");
  const forkPath = `/models/${modelId}/fork`;
  await shareByInvitation(base, dataDir, { owner, recipient: reviewer, modelId, email: "original-reviewer@example.test", role: "edit" });
  const key = await makeAgentKey(owner);
  const session = await AgentSession.open({
    modelId, token: "local", url: `${base.replace(/^http/, "ws")}/sync?key=${key}`,
    actor: agentActor("local-user", "fork", "Fork test"), socketFactory: builtinWebSocketFactory(),
  });
  async function form(scheme: "dark" | "light" = "light") {
    expect((await post("/settings/scheme", { scheme }, owner)).status).toBe(303);
    const response = await fetch(base + forkPath, { headers: { cookie: owner } });
    expect(response.status).toBe(200);
    const page = await response.text();
    expect(page).toContain('data-slot="card"');
    expect(page).toContain(`data-mutiny-scheme="${scheme}"`);
    expect(page).toContain("--mutiny-surface");
    expect(page).toContain("without internal notes, sharing grants");
    const creation_key = page.match(/name="creation_key" value="([^"]+)"/)?.[1];
    const source_revision = page.match(/name="source_revision" value="([^"]+)"/)?.[1];
    if (!creation_key || !source_revision) throw new Error("Missing fork form data");
    return { creation_key, source_revision, name: "Separate design" };
  }
  try {
    const stale = await form("dark");
    const privateNote = "SOURCE-INTERNAL-FORK-FIXTURE";
    expect(await session.edit({
      type: "record_determination", determinationId: "fork-note", subject: { kind: "model" }, key: "test.fork", value: true,
      reasoning: "Test basis.", publicNote: "Coordination confirmed.", privateNote, decidedBy: "Engineer", confidence: "high",
    }, { idempotencyKey: "create-fork-note" })).toMatchObject({ status: "saved" });
    expect((await post(forkPath, stale, owner)).status).toBe(409);
    expect((await fetch(base + forkPath, { headers: { cookie: reviewer } })).status).toBe(403);
    expect((await post(forkPath, await form(), reviewer)).status).toBe(403);
    expect(await session.request({ type: "branch_create", name: "Original-only option" })).toMatchObject({ type: "branch_saved" });
    expect(await session.request({ type: "version_save", name: "Original-only pin" })).toMatchObject({ type: "version_saved" });

    const exact = await form();
    const response = await post(forkPath, exact, owner);
    expect(response.status).toBe(303);
    const location = response.headers.get("location") ?? "";
    const forkId = location.match(/\/m\/([a-z0-9-]+)/)?.[1];
    if (!forkId) throw new Error("No fork model in the redirect");
    expect(forkId).not.toBe(modelId);
    const copy = await app!.models.head(forkId);
    expect(copy).toMatchObject({ modelId: forkId, revision: 0, elements: {
      "fork-note": { version: 0, authoredRev: {}, determination: { publicNote: "Coordination confirmed." } },
    } });
    expect(JSON.stringify(copy)).not.toContain(privateNote);
    expect(JSON.stringify(copy)).not.toContain(modelId);
    expect(await app!.db.sharesOf(forkId)).toEqual([]);
    expect(await app!.db.countModelsOf((await app!.db.userByEmail("original-author@example.test"))!.id)).toBe(2);
    expect((await fetch(`${base}/api/hosted/models/${forkId}/summary`, { headers: { cookie: reviewer } })).status).toBe(404);
    const forkHost = await app!.models.host(forkId);
    const snapshot = await forkHost.snapshot();
    expect(snapshot.main.history).toEqual([]);
    expect(snapshot.copies).toEqual({});
    expect(await forkHost.registry.versions(forkId)).toEqual([]);
    expect((await app!.models.head(modelId)).elements["fork-note"]).toMatchObject({ determination: { privateNote } });

    expect(await session.edit({ type: "create_level", levelId: "later-source-only", name: "Later source level", elevationMm: 3000 },
      { idempotencyKey: "edit-later-source-only" })).toMatchObject({ status: "saved" });
    expect((await post(forkPath, exact, owner)).headers.get("location")).toBe(location);
    expect((await app!.models.head(forkId)).elements["later-source-only"]).toBeUndefined();
    expect((await post(forkPath, await form(), owner)).status).toBe(409);
  } finally {
    session.close();
  }
}, 60_000);

function reviewsFor(modelId: string, cookie: string, userId: string, query = "") {
  return fetch(`${base}/api/hosted/models/${modelId}/reviews${query}`, {
    headers: { cookie, "X-Review-User": userId },
  });
}

test("hosted reviews reject incomplete, unbounded or identifying content", () => {
  const item = { title: "Entry", firm: "West Studio", summary: "Keep clear.", revision: 0 };
  expect(parseModelReviews([{ ...item, extra: "private" }])).toEqual([item]);
  expect(parseModelReviews([])).toEqual([]);
  for (const value of [null, {}, [null], Array(51).fill(item), [{ ...item, title: " " }],
    [{ ...item, summary: "a".repeat(2001) }], [{ ...item, firm: "a".repeat(161) }], [{ ...item, revision: -1 }],
    [{ ...item, revision: 0.5 }], [{ ...item, summary: "Name\nother" }],
    [{ ...item, firm: "\u034f" }], [{ ...item, title: "4791255959264f31b12f6ef647227fd9" }],
    [{ ...item, summary: "４7912559-5926-4f31-b12f-6ef647227fd9" }],
    [item, { ...item, title: "Entry 47912559-5926-4f31-b12f-6ef647227fd9" }]]) {
    expect(() => parseModelReviews(value)).toThrow();
  }
});

test("hosted reviews require an explicit firm choice and pin the read to that version", async () => {
  const choices = [{ key: "east", name: "East Studio" }, { key: "west", name: "West Studio" }];
  const reads: (string | undefined)[] = [];
  let version = "first";
  let selected: string | null = null;
  const reviews: ModelReviewProvider = async (_target, expected) => {
    reads.push(expected);
    if (expected !== version) throw new ReviewContextChanged();
    if (selected === "west") throw new ReviewAccessDenied();
    return [{ title: "Lobby", firm: "East Studio", summary: "Raise the soffit.", revision: 0 }];
  };
  reviews.context = async (_target, selection) => {
    if (selection) {
      if (selection.version !== version) throw new ReviewContextChanged();
      selected = selection.key;
      version += "-next";
    }
    return { version, selected, choices };
  };
  await start({}, undefined, { editor: true, reviews });
  const cookie = await signUp("review-member@example.test");
  const model = await makeModel(cookie, "Lobby");
  const user = (await app!.db.userByEmail("review-member@example.test"))!.id;
  const pick = (body: unknown, origin = base) => fetch(base + "/api/hosted/models/" + model + "/reviews", {
    method: "POST", headers: { cookie, origin, "content-type": "application/json", "x-review-user": user },
    body: JSON.stringify(body),
  });
  expect(await (await reviewsFor(model, cookie, user)).json()).toEqual({ context: { version, selected, choices }, reviews: [] });
  expect((await pick({ version, key: "east", userId: "other" })).status).toBe(400);
  expect((await pick({ version, key: "east" }, "https://another.example")).status).toBe(403);
  expect(reads).toEqual([]);
  const allowed = await pick({ version, key: "east" });
  expect(allowed.status).toBe(200);
  expect(await allowed.json()).toMatchObject({ context: { selected: "east" }, reviews: [{ title: "Lobby" }] });
  expect((await pick({ version: "first", key: "west" })).status).toBe(409);
  const denied = await pick({ version, key: "west" });
  expect(denied.status).toBe(403);
  expect(await denied.json()).toEqual({ context: { version, selected: "west", choices }, error: expect.any(String) });
  expect(reads).toEqual(["first-next", "first-next-next"]);
});

test("hosted reviews bind the signed-in session, model and live revision across the provider call", async () => {
  await start({}, undefined, { editor: true });
  const owner = await signUp("review-owner@example.test");
  const guest = await signUp("review-guest@example.test");
  const modelId = await makeModel(owner, "Front elevation");
  const ownerId = (await app!.db.userByEmail("review-owner@example.test"))!.id;
  const guestId = (await app!.db.userByEmail("review-guest@example.test"))!.id;
  const page = async () => (await fetch(`${base}/m/${modelId}`, { headers: { cookie: owner } })).text();
  expect(await page()).not.toContain("reviewsEnabled");
  expect((await reviewsFor(modelId, owner, ownerId)).status).toBe(404);
  await app!.close();
  app = null;

  const calls: ModelReviewTarget[] = [];
  const row = { title: "Canopy", firm: "East Studio", summary: "Raise the soffit.", revision: 0 };
  let during: (() => Promise<unknown>) | undefined;
  let reply = [row];
  await start({}, undefined, { editor: true, reviews: async target => {
    calls.push(target);
    await during?.();
    return reply;
  } });
  const bootstrap = await page();
  expect(bootstrap).toContain('"reviewsEnabled":true');
  expect(bootstrap).not.toContain(row.summary);
  expect((await reviewsFor(modelId, "", ownerId)).status).toBe(401);
  expect((await reviewsFor(modelId, guest, ownerId)).status).toBe(403);
  expect((await reviewsFor(modelId, guest, guestId)).status).toBe(404);
  expect((await reviewsFor(modelId, owner, "")).status).toBe(403);
  expect((await reviewsFor(modelId, owner, ownerId, "?branch=")).status).toBe(404);
  expect((await reviewsFor(modelId, owner, ownerId, "?branch=one&branch=two")).status).toBe(400);
  expect((await reviewsFor(modelId, owner, ownerId, "?userId=another")).status).toBe(400);
  expect(calls).toEqual([]);

  const first = await reviewsFor(modelId, owner, ownerId);
  expect(first.headers.get("cache-control")).toBe("no-store");
  expect(await first.json()).toEqual({ reviews: [row] });
  const [original] = await app!.db.sessionsOf(ownerId);
  expect(calls).toEqual([{ userId: ownerId, sessionId: original!.id, modelId, branch: null, revision: 0 }]);
  const second = sessionCookie(await post("/login", { email: "review-owner@example.test", password: "correct-horse" }));
  const alternate = (await app!.db.sessionsOf(ownerId)).find(session => session.id !== original!.id)!;
  const secondRead = await fetch(`${base}/api/hosted/models/${modelId}/reviews`, {
    headers: { cookie: second, "X-Review-User": ownerId, "X-Review-Session-Id": original!.id },
  });
  expect(await secondRead.json()).toEqual({ reviews: [row] });
  expect(calls[1]?.sessionId).toBe(alternate.id);
  expect((await reviewsFor(modelId, owner, ownerId)).status).toBe(200);
  expect(calls[2]?.sessionId).toBe(original!.id);
  const legacy = randomToken();
  await app!.db.createSession(digest(legacy), ownerId, new Date(Date.now() + 60_000), "password", { id: digest(legacy).slice(0, 12) });
  expect((await reviewsFor(modelId, "mutinybim_session=" + legacy, ownerId)).status).toBe(401);
  expect(calls).toHaveLength(3);
  expect((await app!.models.head(modelId)).revision).toBe(0);
  reply = [{ ...row, revision: 1 }];
  expect((await reviewsFor(modelId, owner, ownerId)).status).toBe(409);
  reply = [{ ...row, title: "" }];
  expect((await reviewsFor(modelId, owner, ownerId)).status).toBe(503);
  during = async () => { throw new ReviewAccessDenied("private detail"); };
  const denied = await reviewsFor(modelId, owner, ownerId);
  expect(denied.status).toBe(403);
  expect(await denied.text()).not.toContain("private detail");
  during = async () => { throw new Error("provider detail"); };
  const unavailable = await reviewsFor(modelId, owner, ownerId);
  expect(unavailable.status).toBe(503);
  expect(await unavailable.text()).not.toContain("provider detail");

  const key = await makeAgentKey(owner);
  during = () => agentEdit(key, modelId, "review-level");
  reply = [row];
  const stale = await reviewsFor(modelId, owner, ownerId);
  expect(stale.status).toBe(409);
  expect(await stale.text()).not.toContain(row.summary);
  expect((await app!.models.head(modelId)).revision).toBe(1);
  reply = [{ ...row, revision: 1 }];
  during = undefined;
  expect(await (await reviewsFor(modelId, owner, ownerId)).json()).toEqual({ reviews: reply });
  // Set up a real view grant without generating every starter preview on My models.
  expect(await app!.db.share({ modelId, userId: guestId, role: "view", invitedBy: ownerId })).toBe(true);
  expect((await reviewsFor(modelId, guest, guestId)).status).toBe(200);
  during = () => app!.db.unshare(modelId, guestId, ownerId);
  expect((await reviewsFor(modelId, guest, guestId)).status).toBe(404);
  during = () => app!.db.deleteSessionsOf(ownerId);
  expect((await reviewsFor(modelId, owner, ownerId)).status).toBe(401);
}, 60_000);

test("hosted private options are editable by the creator without granting upward or wider access", async () => {
  await start();
  const designEmail = "base-owner@example.test";
  const branchEmail = "copy-author@example.test";
  const designOwner = await signUp(designEmail, "Design owner");
  const copyAuthor = await signUp(branchEmail, "Copy author");
  const baseId = await makeModel(designOwner, "Coordination options");
  await shareByInvitation(base, dataDir, { owner: designOwner, recipient: copyAuthor, modelId: baseId, email: branchEmail, role: "view" });
  const users = await Promise.all([app!.db.userByEmail(designEmail), app!.db.userByEmail(branchEmail)]);
  async function connect(which: 0 | 1, modelId: string) {
    const user = users[which]!;
    return AgentSession.open({
      url: `${base.replace(/^http/, "ws")}/sync`, token: "local", modelId,
      actor: { id: user.id, kind: "human", name: user.display_name }, timeoutMs: 4000,
      socketFactory: (url, handles) => {
        const ws = new WebSocket(url, { headers: { cookie: which === 0 ? designOwner : copyAuthor } });
        ws.on("open", handles.onOpen);
        ws.on("message", (data) => handles.onMessage(data.toString()));
        ws.on("close", (_code, reason) => handles.onClose(reason.toString()));
        ws.on("error", (error) => handles.onClose(error.message));
        return ws;
      },
    });
  }
  const mainOwner = await connect(0, baseId);
  const mainReader = await connect(1, baseId);
  let privateEditor: AgentSession | undefined;
  try {
    const ordinary = await mainOwner.request({ type: "branch_create", name: "Ordinary branch" });
    expect(ordinary.type).toBe("branch_saved");
    const made = await mainReader.lineageRequest({ type: "lineage_create", name: "Work in progress", role: "private_option" });
    expect(made).toMatchObject({ type: "lineage_saved", lineage: { role: "private_option", createdBy: { subject: users[1]?.id } } });
    if (made.type !== "lineage_saved") throw new Error("Missing private option");
    const branchId = made.lineage.id;
    const modelId = `${baseId}~${branchId}`;
    const ownerBranches = await mainOwner.request({ type: "branch_list" });
    expect(JSON.stringify(ownerBranches)).toContain("Ordinary branch");
    expect(JSON.stringify(ownerBranches)).not.toContain("Work in progress");
    const ownerCopies = await mainOwner.lineageRequest({ type: "lineage_list" });
    expect(JSON.stringify(ownerCopies)).not.toContain("Work in progress");
    expect(JSON.stringify(await mainReader.lineageRequest({ type: "lineage_list" }))).toContain("Work in progress");
    const compared = await mainOwner.lineageRequest({ type: "lineage_compare", a: made.lineage.parent!.lineageId, b: branchId });
    expect(compared).toMatchObject({ type: "request_refused" });
    await expect(connect(0, modelId)).rejects.toMatchObject({ code: "denied" });
    const info = `${base}/api/projects/${baseId}/building-model?branch=${branchId}`;
    expect((await fetch(info, { headers: { cookie: designOwner } })).status).toBe(404);
    expect((await fetch(info, { headers: { cookie: copyAuthor } })).status).toBe(200);
    expect((await fetch(`${base}/api/thermal/epjson?model=${modelId}`, { headers: { cookie: designOwner } })).status).toBe(404);
    expect(await app!.models.filesCanPublishFrom(modelId)).toBe(false);
    if (ordinary.type === "branch_saved") expect(await app!.models.filesCanPublishFrom(ordinary.branch.modelId)).toBe(true);

    const command = { type: "create_level", levelId: "work-in-progress", name: "Work in progress datum", elevationMm: 3000 } as const;
    expect(await mainReader.edit(command, { idempotencyKey: "denied-upward-edit" })).toMatchObject({ status: "refused" });
    privateEditor = await connect(1, modelId);
    const saved = await privateEditor.edit(command, { idempotencyKey: "allowed-private-copy-edit" });
    expect(saved).toMatchObject({ status: "saved" });
    expect(mainOwner.model().elements["work-in-progress"]).toBeUndefined();
    expect(privateEditor.model().elements["work-in-progress"]).toMatchObject({ name: "Work in progress datum" });
  } finally {
    privateEditor?.close();
    mainReader.close();
    mainOwner.close();
  }
}, 60_000);

test("private copy creators can grant, change and revoke named access without changing Main or a sibling", async () => {
  await start();
  const accounts = ["named-owner", "named-creator", "named-teammate", "named-outsider"];
  const emails = accounts.map((name) => name + "@example.test");
  const cookies: string[] = [];
  for (const [i, email] of emails.entries()) cookies.push(await signUp(email, accounts[i]));
  const [owner, creator, teammate, outsider] = cookies as [string, string, string, string];
  const baseId = await makeModel(owner, "Review drawings");
  await shareByInvitation(base, dataDir, { owner, recipient: creator, modelId: baseId, email: emails[1]!, role: "view" });
  await shareByInvitation(base, dataDir, { owner, recipient: teammate, modelId: baseId, email: emails[2]!, role: "view" });
  const people = await Promise.all(emails.map((email) => app!.db.userByEmail(email)));
  await app!.db.confirmEmail(people[3]!.id, emails[3]!);

  async function connect(which: 0 | 1 | 2 | 3, modelId: string) {
    const person = people[which]!;
    let ended!: (code: number) => void;
    const disconnected = new Promise<number>((resolve) => { ended = resolve; });
    const session = await AgentSession.open({
      url: `${base.replace(/^http/, "ws")}/sync`, token: "local", modelId,
      actor: { id: person.id, kind: "human", name: person.display_name }, timeoutMs: 4000,
      socketFactory: (url, handles) => {
        const ws = new WebSocket(url, { headers: { cookie: cookies[which] } });
        ws.on("open", handles.onOpen);
        ws.on("message", (data) => handles.onMessage(data.toString()));
        ws.on("close", (code, reason) => { ended(code); handles.onClose(reason.toString()); });
        ws.on("error", (error) => handles.onClose(error.message));
        return ws;
      },
    });
    return { session, disconnected };
  }

  const sessions: AgentSession[] = [];
  async function track(which: 0 | 1 | 2 | 3, modelId: string) {
    const connection = await connect(which, modelId);
    sessions.push(connection.session);
    return connection;
  }
  async function makeCopy(on: AgentSession, name: string) {
    const reply = await on.lineageRequest({ type: "lineage_create", name, role: "private_option" });
    if (reply.type !== "lineage_saved") throw new Error(JSON.stringify(reply));
    return reply.lineage.id;
  }

  const settings = `/models/${baseId}/copy-access`;
  const api = (branchId: string, cookie: string) => fetch(`${base}/api/projects/${baseId}/building-model?branch=${branchId}`, { headers: { cookie } });
  const connected = await track(1, baseId);
  try {
    const parentOwner = await track(0, baseId);
    const option = await parentOwner.session.lineageRequest({ type: "lineage_create", name: "Shared layout", role: "option" });
    if (option.type !== "lineage_saved") throw new Error(JSON.stringify(option));
    const visibleId = option.lineage.id;
    const visibleModel = `${baseId}~${visibleId}`;
    const one = await makeCopy(connected.session, "Team review WIP");
    const two = await makeCopy(connected.session, "Creator only WIP");
    const copyId = `${baseId}~${one}`;
    const action = `${settings}/${one}`;
    const saved = (copy_access: string, email = emails[2]!, cookie = creator) => post(action, { email, copy_access }, cookie);
    expect((await api(one, teammate)).status).toBe(404);
    expect((await api(visibleId, teammate)).status).toBe(200);
    expect((await api(visibleId, outsider)).status).toBe(404);
    const priorList = await (await track(2, baseId)).session.lineageRequest({ type: "lineage_list" });
    expect(priorList.type).toBe("lineages");
    expect(JSON.stringify(priorList)).toContain("Shared layout");
    expect(JSON.stringify(priorList)).not.toContain("Team review WIP");
    expect(JSON.stringify(priorList)).not.toContain("Creator only WIP");
    expect((await saved("edit", emails[2]!, owner)).status).toBe(404);
    expect((await saved("edit", emails[3]!)).status).toBe(400);
    expect((await saved("review")).status).toBe(400);
    expect((await saved("read")).status).toBe(303);
    expect((await api(one, teammate)).status).toBe(200);
    expect((await api(two, teammate)).status).toBe(404);
    expect((await api(one, outsider)).status).toBe(404);

    const creatorId = people[1]!.id;
    for (const scheme of ["light", "dark"] as const) {
      await app!.db.setColorScheme(creatorId, scheme);
      const page = await (await fetch(`${base}${settings}`, { headers: { cookie: creator } })).text();
      expect(page).toContain(`data-mutiny-scheme="${scheme}"`);
      expect(page).toContain("Team review WIP");
      expect(page).toContain(emails[2]);
      expect(page).toContain("Remove share");
    }
    const readerSettings = await (await fetch(`${base}${settings}`, { headers: { cookie: teammate } })).text();
    expect(readerSettings).not.toContain("Team review WIP");
    const before = await track(2, copyId);
    const command = { type: "create_level", levelId: "team-pin", name: "Team datum", elevationMm: 3000 } as const;
    expect(await before.session.edit(command, { idempotencyKey: "named-read-only" })).toMatchObject({ status: "refused" });

    expect((await saved("edit")).status).toBe(303);
    await expect(before.disconnected).resolves.toBe(4403);
    const writer = await track(2, copyId);
    const main = await track(2, baseId);
    expect(await main.session.edit(command, { idempotencyKey: "no-upward-edit" })).toMatchObject({ status: "refused" });
    const ordinary = await track(2, visibleModel);
    expect(await ordinary.session.edit(command, { idempotencyKey: "no-sibling-edit" })).toMatchObject({ status: "refused" });
    expect(await writer.session.edit(command, { idempotencyKey: "named-copy-edit" })).toMatchObject({ status: "saved" });
    expect(ordinary.session.model().elements["team-pin"]).toBeUndefined();
    expect(main.session.model().elements["team-pin"]).toBeUndefined();

    for (const session of sessions) session.close();
    await app!.close();
    app = null;
    const requested: ModelReviewTarget[] = [];
    let revoke: (() => Promise<Response>) | undefined;
    await start({}, undefined, { reviews: async target => {
      requested.push(target);
      await revoke?.();
      return [{ title: "Review", firm: "Studio", summary: "Copy only", revision: target.revision }];
    } });
    const restarted = await track(2, copyId);
    expect(restarted.session.model().elements["team-pin"]).toMatchObject({ name: "Team datum" });
    const stillMain = await track(2, baseId);
    const readCopy = () => reviewsFor(baseId, teammate, people[2]!.id, "?branch=" + one);
    expect((await reviewsFor(baseId, owner, people[0]!.id, "?branch=" + one)).status).toBe(404);
    expect((await reviewsFor(baseId, teammate, people[2]!.id, "?branch=" + two)).status).toBe(404);
    expect(requested).toEqual([]);
    expect((await readCopy()).status).toBe(200);
    expect(requested).toEqual([{ userId: people[2]!.id, sessionId: expect.any(String), modelId: baseId, branch: one, revision: restarted.session.model().revision }]);
    revoke = async () => {
      const result = await post(action, { copy_access: "remove", recipient: people[2]!.id }, creator);
      expect(result.status).toBe(303);
      return result;
    };
    const denied = await readCopy();
    expect(denied.status).toBe(404);
    expect(await denied.text()).not.toContain("Copy only");
    await expect(restarted.disconnected).resolves.toBe(4403);
    expect((await api(one, teammate)).status).toBe(404);
    await expect(connect(2, copyId)).rejects.toMatchObject({ code: "denied" });
    const list = await stillMain.session.lineageRequest({ type: "lineage_list" });
    expect(list.type).toBe("lineages");
    expect(JSON.stringify(list)).not.toContain("Team review WIP");
    expect(JSON.stringify(list)).toContain("Shared layout");
    expect((await api(visibleId, teammate)).status).toBe(200);
    const visibleAfterRevoke = await track(2, visibleModel);
    expect(visibleAfterRevoke.session.model().elements["team-pin"]).toBeUndefined();
    expect(await visibleAfterRevoke.session.edit(command, { idempotencyKey: "still-read-only" })).toMatchObject({ status: "refused" });
    expect(stillMain.session.model().elements["team-pin"]).toBeUndefined();
    const authorAgain = await track(1, copyId);
    expect(authorAgain.session.model().elements["team-pin"]).toMatchObject({ name: "Team datum" });
  } finally { for (const session of sessions) session.close(); }
}, 60_000);

test("only the hosted model owner manages stored check rules, while shared editors can still edit the model", async () => {
  await start();
  const ownerEmail = "rules-owner@example.test";
  const editorEmail = "rules-editor@example.test";
  const owner = await signUp(ownerEmail);
  const editor = await signUp(editorEmail);
  const modelId = await makeModel(owner, "Check settings");
  const manager = (await app!.db.userByEmail(ownerEmail))!;
  const member = (await app!.db.userByEmail(editorEmail))!;
  seedTeamShare(path.join(dataDir, "accounts.sqlite"), {
    id: "review", name: "Review", ownerId: manager.id, memberId: member.id, modelId, role: "edit",
  });

  for (const [user, cookie, canManage] of [[manager, owner, true], [member, editor, false]] as const) {
    let welcome: unknown;
    const session = await AgentSession.open({
      url: `${base.replace(/^http/, "ws")}/sync`, token: "local", modelId,
      actor: { id: user.id, kind: "human", name: user.display_name }, timeoutMs: 10_000,
      socketFactory: (url, handles) => {
        const ws = new WebSocket(url, { headers: { cookie } });
        ws.on("open", handles.onOpen);
        ws.on("message", (data) => {
          const message = JSON.parse(data.toString());
          if (message.type === "welcome") welcome = message;
          handles.onMessage(data.toString());
        });
        ws.on("close", (_code, reason) => handles.onClose(reason.toString()));
        ws.on("error", (error) => handles.onClose(error.message));
        return ws;
      },
    });
    try {
      expect(welcome).toMatchObject({ canWrite: true, canManage });
      const save = await session.edit({
        type: "save_catalog_entry", entry: { type: "lint_settings", name: "Project", rules: { "clash-soft": { severity: canManage ? "error" : "warning" } } },
      }, { idempotencyKey: canManage ? "owner-save-settings" : "editor-save-settings" });
      expect(save).toMatchObject(canManage ? { status: "saved" } : { status: "refused", code: "forbidden" });
      if (!canManage) {
        expect(session.model().elements["etype:lint:PROJECT"]).toMatchObject({ entry: { rules: { "clash-soft": { severity: "error" } } } });
        expect(await session.edit({ type: "create_level", levelId: "ordinary-edit", name: "Upper floor", elevationMm: 5000 }, { idempotencyKey: "editor-other-change" })).toMatchObject({ status: "saved" });
      }
    } finally { session.close(); }
  }
}, 60_000);

test("only the verified author can release reviewed determination wording, with authority history across restart", async () => {
  await start();
  const ownerEmail = "note-owner@example.test";
  const editorEmail = "note-editor@example.test";
  const owner = await signUp(ownerEmail, "Account owner");
  const editor = await signUp(editorEmail, "Different verified editor");
  const modelId = await makeModel(owner, "Review decisions");
  await shareByInvitation(base, dataDir, { owner, recipient: editor, modelId, email: editorEmail, role: "edit" });
  const author = (await app!.db.userByEmail(ownerEmail))!;
  const other = (await app!.db.userByEmail(editorEmail))!;
  const sessions: AgentSession[] = [];
  const wire: Record<"owner" | "editor", string[]> = { owner: [], editor: [] };
  async function connect(which: "owner" | "editor") {
    const [account, cookie] = which === "owner" ? [author, owner] : [other, editor];
    const session = await AgentSession.open({
      url: `${base.replace(/^http/, "ws")}/sync`, token: "local", modelId,
      actor: { id: account.id, kind: "human", name: account.display_name }, timeoutMs: 4000,
      socketFactory: (url, handles) => {
        const ws = new WebSocket(url, { headers: { cookie } });
        ws.on("open", handles.onOpen);
        ws.on("message", (data) => {
          const message = data.toString();
          wire[which].push(message);
          handles.onMessage(message);
        });
        ws.on("close", (_code, reason) => handles.onClose(reason.toString()));
        ws.on("error", (error) => handles.onClose(error.message));
        return ws;
      },
    });
    sessions.push(session);
    return session;
  }
  const note = (id: string, privateNote: string) => ({
    type: "record_determination", determinationId: id, subject: { kind: "model" }, key: id, title: id, value: true,
    reasoning: "Engineering review",
    // Neither account can get publishing authority by typing a name here.
    decidedBy: "Someone else's display name", confidence: "high", publicNote: "Earlier public summary.", privateNote,
  } as const);
  const old = note("predates-authorship", "Synthetic older internal detail");
  const active = note("author-verified-note", "Synthetic internal detail must stay private");
  const foreign = note("editor-verified-note", "Synthetic note authored by another account");
  const words = "Reviewed wording suitable for the model audience.";
  const pagePath = `/models/${modelId}/publish-notes`;
  const page = (cookie = owner) => fetch(base + pagePath, { headers: { cookie } });
  async function review(publicNote = words) {
    const html = await (await page()).text();
    const digest = html.match(/name="note_id" value="author-verified-note"[^>]*>[^]*?name="note_digest" value="([0-9a-f]{64})"/)?.[1];
    if (!digest) throw new Error("Missing eligible note and digest");
    const result = await post(pagePath, { note_id: active.determinationId, note_digest: digest, public_note: publicNote }, owner);
    expect(result.status).toBe(303);
    return result.headers.get("location")!;
  }
  const answer = (location: string, decision = "approve", cookie = owner) => post(location, { decision }, cookie);

  try {
    const ownConn = await connect("owner");
    const otherConn = await connect("editor");
    const { main } = await app!.models.host(modelId);
    expect(await main.sequencer.submit({
      idempotencyKey: "note-predates-authorship", baseRevision: 0, actor: { id: author.id, name: author.display_name, kind: "human" }, command: old,
    })).toMatchObject({ status: "committed" });
    expect(await ownConn.edit(active, { idempotencyKey: "first-verified-note" })).toMatchObject({ status: "saved" });
    expect(await otherConn.edit(foreign, { idempotencyKey: "other-verified-note" })).toMatchObject({ status: "saved" });
    const kept = await main.sequencer.changesSince(0);
    expect(kept.find((c) => c.idempotencyKey === "note-predates-authorship")?.privateNoteOrigin).toBeUndefined();
    expect(kept.find((c) => c.idempotencyKey === "first-verified-note")?.privateNoteOrigin).toMatchObject({ accountId: author.id, ids: [active.determinationId] });
    expect(kept.find((c) => c.idempotencyKey === "other-verified-note")?.privateNoteOrigin).toMatchObject({ accountId: other.id, ids: [foreign.determinationId] });

    expect((await page(editor)).status).toBe(404);
    for (const scheme of ["light", "dark"] as const) {
      await app!.db.setColorScheme(author.id, scheme);
      const response = await page();
      expect(response.headers.get("cache-control")).toContain("no-store");
      const form = await response.text();
      expect(form).toContain(`data-mutiny-scheme="${scheme}"`);
      expect(form).toContain(active.privateNote);
      expect(form).toContain(active.publicNote);
      expect(form).not.toContain(old.privateNote);
      expect(form).not.toContain(foreign.privateNote);
      expect(form).not.toContain("privateNoteOrigin");
    }
    await expect((await post(pagePath, { note_id: old.determinationId, note_digest: "0".repeat(64), public_note: words }, owner)).status).toBe(409);
    expect(await ownConn.edit({
      type: "publish_private_note", determinationId: active.determinationId, publicNote: words,
    }, { idempotencyKey: "refused-direct-note-publication" })).toMatchObject({ status: "refused", code: "forbidden" });

    const declined = await review();
    expect(await (await answer(declined, "decline")).text()).toContain("You declined it");
    const stale = await review();
    expect(await ownConn.edit({ type: "create_level", levelId: "fresh-review", name: "Review datum", elevationMm: 3000 }, { idempotencyKey: "advance-note-review" })).toMatchObject({ status: "saved" });
    expect(await (await answer(stale)).text()).toContain("Nothing changed");
    const approval = await review();
    const reviewPage = await (await fetch(base + approval, { headers: { cookie: owner } })).text();
    expect(reviewPage).toContain(words);
    expect(reviewPage).not.toContain(active.privateNote);
    const before = (await app!.models.head(modelId))!;
    expect(before.elements[active.determinationId]).toMatchObject({ determination: { privateNote: active.privateNote, publicNote: active.publicNote } });

    for (const session of sessions) session.close();
    await app!.close();
    app = null;
    await start();
    expect((await answer(approval, "approve", editor)).status).toBe(404);
    const approved = await post(approval, { decision: "approve", public_note: "A different draft supplied with approval." }, owner);
    expect(await approved.text()).toContain("Published the reviewed wording on Main");
    const after = await app!.models.head(modelId);
    expect(after.revision).toBe(before.revision + 1);
    expect(after.elements[active.determinationId]).toMatchObject({ determination: { publicNote: words, value: true, decidedBy: active.decidedBy } });
    expect(JSON.stringify(after.elements[active.determinationId])).not.toContain(active.privateNote);
    expect(after.elements[old.determinationId]).toMatchObject({ determination: { privateNote: old.privateNote } });
    expect(await (await answer(approval)).text()).toContain("Published the reviewed wording on Main");
    expect((await app!.models.head(modelId)).revision).toBe(after.revision);
    const shared = await connect("editor");
    expect(shared.model().elements[active.determinationId]).toMatchObject({ determination: { publicNote: words } });
    expect(JSON.stringify(shared.model())).not.toContain(old.privateNote);
    expect(JSON.stringify(shared.model())).not.toContain(foreign.privateNote);
    expect(wire.owner.join("\n")).toContain(active.privateNote);
    expect(wire.owner.join("\n")).not.toContain("privateNoteOrigin");
    expect(wire.editor.join("\n")).toContain(words);
    expect(wire.editor.join("\n")).not.toContain(active.privateNote);
    expect(wire.editor.join("\n")).not.toContain("privateNoteOrigin");
  } finally { for (const session of sessions) session.close(); }
}, 60_000);

test("sign up, make a model, and see it listed; signed-out visitors are sent to log in", async () => {
  await start();
  const cookie = await signUp("sam@example.com");
  const id = await makeModel(cookie, "Sample Warehouse");
  const list = await (await fetch(`${base}/models`, { headers: { cookie } })).text();
  expect(list).toContain("Sample Warehouse");
  expect(list).toContain(`/m/${id}`);
  const anon = await fetch(`${base}/m/${id}`, { redirect: "manual" });
  expect(anon.status).toBe(303);
  expect(anon.headers.get("location")).toBe(`/login?return_to=${encodeURIComponent(`/m/${id}`)}`);
});

test("wrong password, duplicate email and cross-site posts are refused in words", async () => {
  await start();
  await signUp("sam@example.com");
  const wrong = await post("/login", { email: "sam@example.com", password: "not-the-one" });
  expect(wrong.status).toBe(401);
  expect(await wrong.text()).toMatch(/don(&#x27;|&#39;|’|')t match an account/);
  const dup = await post("/signup", { name: "Again", email: "SAM@example.com", password: "correct-horse" });
  expect(dup.status).toBe(409);
  const cross = await fetch(`${base}/models`, { method: "POST", headers: { origin: "https://elsewhere.example", "content-type": "application/x-www-form-urlencoded" }, body: "name=x" });
  expect(cross.status).toBe(403);
});

test("a lost create reply reopens the original model from the signed-in form after restart at quota", async () => {
  await start({ modelLimit: 1 });
  const cookie = await signUp("creator@example.com");
  const page = await (await fetch(`${base}/models`, { headers: { cookie } })).text();
  const key = page.match(/name="creation_key" value="([^"]+)"/)?.[1];
  if (!key || !app) throw new Error("Missing model creation form");
  const form = { name: "East plant", start: "blank", creation_key: key };
  const lost = new AbortController();
  const finish = app.db.finishCreation.bind(app.db);
  let id = "";
  jest.spyOn(app.db, "finishCreation").mockImplementationOnce(async (...args) => {
    const receipt = await finish(...args);
    id = receipt.model_id;
    lost.abort();
    return receipt;
  });
  await expect(fetch(`${base}/models`, { method: "POST", body: new URLSearchParams(form),
    headers: { cookie, origin: base }, signal: lost.signal, redirect: "manual" })).rejects.toMatchObject({ name: "AbortError" });
  expect(id).toMatch(/^m-/);
  await app.close();
  app = null;
  await start({ modelLimit: 1 });
  const replay = await post("/models", form, cookie);
  expect(replay.status).toBe(303);
  expect(replay.headers.get("location")).toBe(`/m/${id}?view=plan`);
  const summary = await fetch(`${base}/api/hosted/models/${id}/summary`, { headers: { cookie } });
  expect(await summary.json()).toMatchObject({ byKind: { level: 1 } });
  expect((await post("/models", { ...form, name: "Different" }, cookie)).status).toBe(409);
  const full = await post("/models", { name: "East plant", start: "blank" }, cookie);
  expect(full.status).toBe(409);
  expect(await full.text()).toContain("up to 1 model.");
});

test("someone else's model is not found, in the list, the editor or its summary", async () => {
  await start();
  const owner = await signUp("owner@example.com");
  const id = await makeModel(owner, "Owners model");
  const other = await signUp("other@example.com");
  expect((await fetch(`${base}/m/${id}`, { headers: { cookie: other } })).status).toBe(404);
  expect((await fetch(`${base}/api/hosted/models/${id}/summary`, { headers: { cookie: other } })).status).toBe(404);
  expect(await (await fetch(`${base}/models`, { headers: { cookie: other } })).text()).not.toContain("Owners model");
  expect((await post(`/models/${id}/share`, { email: "other@example.com", role: "edit" }, other)).status).toBe(404);
});

test("the model limit is enforced with a reason", async () => {
  await start();
  const cookie = await signUp("sam@example.com");
  for (const name of ["One", "Two", "Three"]) await makeModel(cookie, name);
  const over = await post("/models", { name: "Four", start: "blank" }, cookie);
  expect(over.status).toBe(409);
  expect(await over.text()).toContain("up to 3 models");
});

test("the OS-local assistant gets the exact saved revision only after the agent-key authority writes it", async () => {
  await start();
  const cookie = await signUp("receipt@example.test");
  const id = await makeModel(cookie, "Synthetic receipt model");
  const key = await makeAgentKey(cookie);
  const target = path.join(dataDir, "models", `${id}.json`);
  const options = parseArgs(["--http", "--port", "0", "--model-server", `${base.replace(/^http/, "ws")}/sync?key=${key}`, "--model", id]);
  if ("error" in options) throw new Error(options.error);
  const local = await startCli(options, path.resolve(__dirname, "../../.."));
  const client = new Client({ name: "synthetic-receipt", version: "1" }, { capabilities: { elicitation: {} } });
  const prompt = Promise.withResolvers<string>();
  const choice = Promise.withResolvers<void>();
  client.setRequestHandler(ElicitRequestSchema, async (request) => {
    prompt.resolve(String(request.params.message));
    await choice.promise;
    return { action: "accept", content: { approve: true } };
  });
  async function call(name: string, args: Record<string, unknown>) {
    const result = await client.callTool({ name, arguments: args });
    const first = (result as { content?: { text?: string }[] }).content?.[0]?.text;
    if (!first) throw new Error("local tool gave no result");
    return JSON.parse(first) as Record<string, unknown>;
  }
  let revision = -1;
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(local.url!)));
    const before = await app!.models.head(id);
    const diskBefore = await readFile(target, "utf8");
    const source = `import { defineScript } from "@permitzip/bim-script";
      export default defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run(ctx) {
        ctx.edit({ type: "create_level", levelId: "confirmed-local-level", name: "Confirmed local level", elevationMm: 3300 });
      } });`;
    const preview = await call("bim_run_script", { model_id: id, script: { source, reads: { levels: true } } });
    expect(preview).toMatchObject({ status: "previewed", apply_with: { args: { base_revision: before.revision } } });
    expect(preview).not.toHaveProperty("save_receipt");
    const inFlight = call("bim_apply_output", (preview.apply_with as { args: Record<string, unknown> }).args);
    void inFlight.catch(() => {});
    expect(await Promise.race([prompt.promise, inFlight.then(() => { throw new Error("saved without asking"); })])).toContain("Approve?");
    expect(await app!.models.head(id)).toEqual(before);
    expect(await readFile(target, "utf8")).toBe(diskBefore);
    choice.resolve();
    const saved = await inFlight;
    revision = before.revision + 1;
    expect(saved).toMatchObject({ status: "saved", revision, save_receipt: { kind: "confirmed_model_save", model_id: id, committed_revision: revision, basis: "authority_snapshot" } });
    expect(JSON.stringify(saved)).not.toContain(key);
    expect(JSON.stringify(saved)).not.toContain(dataDir);
    const diskAfter = await readFile(target, "utf8");
    expect(JSON.parse(diskAfter)).toMatchObject({ host: { main: { head: { revision, elements: { "confirmed-local-level": { name: "Confirmed local level" } } } } } });
    expect(await app!.models.confirmSavedRevision(id, before.revision)).toBe(false);
    expect(await readFile(target, "utf8")).toBe(diskAfter);
  } finally { choice.resolve(); await client.close(); await local.close(); }
  await app!.close();
  await start();
  expect(await app!.models.head(id)).toMatchObject({ revision, elements: { "confirmed-local-level": { name: "Confirmed local level" } } });
}, 120_000);

test("an in-memory change never produces an agent-key saved receipt when the actual snapshot cannot be replaced", async () => {
  await start();
  const cookie = await signUp("receipt-failure@example.test");
  const id = await makeModel(cookie, "Synthetic snapshot fault");
  const key = await makeAgentKey(cookie);
  const session = await AgentSession.open({ url: `${base.replace(/^http/, "ws")}/sync?key=${key}`, token: "local", modelId: id, actor: agentActor("local-user", "disk-failure", "Synthetic assistant"), timeoutMs: 350 });
  const target = path.join(dataDir, "models", `${id}.json`);
  const parked = `${target}.test-copy`;
  const revision = session.revision();
  await rename(target, parked);
  try {
    await mkdir(target);
    const result = await session.edit({ type: "create_level", levelId: "not-confirmed", name: "Unconfirmed level", elevationMm: 4300 }, { idempotencyKey: "synthetic-failure" });
    expect(result).toMatchObject({ status: "not_saved_yet", message: expect.stringContaining("has not confirmed") });
    expect(result).not.toHaveProperty("savedSnapshot");
    expect((await app!.models.head(id)).revision).toBe(revision + 1);
    expect(JSON.parse(await readFile(parked, "utf8"))).toMatchObject({ revision });
  } finally {
    session.close();
    await rmdir(target);
    await rename(parked, target);
  }
});

test("an agent key edits the model through the model server, the edit is saved, and survives a restart", async () => {
  await start();
  const cookie = await signUp("sam@example.com");
  const id = await makeModel(cookie, "Agent target");
  const key = await makeAgentKey(cookie);
  const syncUrl = `${base.replace(/^http/, "ws")}/sync?key=${key}`;

  const session = await AgentSession.open({ url: syncUrl, token: "local", modelId: id, actor: agentActor("local-user", "run-1", "Test assistant"), socketFactory: builtinWebSocketFactory() });
  const result = await session.edit({ type: "create_level", levelId: "level-2", name: "Level 2", elevationMm: 4000 }, { idempotencyKey: "add-level-2" });
  expect(result).toMatchObject({ status: "saved" });
  session.close();

  const summary = await (await fetch(`${base}/api/hosted/models/${id}/summary`, { headers: { cookie } })).json();
  expect(summary).toMatchObject({ byKind: { level: 2 } });

  await app?.close();
  app = null;
  const saved: unknown = JSON.parse(await readFile(path.join(dataDir, "models", `${id}.json`), "utf8"));
  expect(JSON.stringify(saved)).toContain("Level 2");

  await start();
  const again = await (await fetch(`${base}/api/hosted/models/${id}/summary`, { headers: { cookie } })).json();
  expect(again).toMatchObject({ byKind: { level: 2 } });
});

test("a model connection without a session or with a bad key is refused", async () => {
  await start();
  const cookie = await signUp("sam@example.com");
  const id = await makeModel(cookie, "Locked");
  await expect(
    AgentSession.open({ url: `${base.replace(/^http/, "ws")}/sync?key=mbk_not-a-real-key`, token: "local", modelId: id, actor: agentActor("x", "run-1", "Stranger"), socketFactory: builtinWebSocketFactory(), timeoutMs: 3000 }),
  ).rejects.toThrow();
});

test("Log in with a provider: registers itself, signs in through UserInfo, and makes the account", async () => {
  const issuer = "https://id.example.test";
  const calls: string[] = [];
  const fetchImpl: Fetch = async (input, init) => {
    calls.push(`${init?.method ?? "GET"} ${input}`);
    if (input === `${issuer}/.well-known/oauth-authorization-server`) {
      return Response.json({ authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, registration_endpoint: `${issuer}/register`, userinfo_endpoint: `${issuer}/userinfo` });
    }
    if (input === `${issuer}/register`) return Response.json({ client_id: "client-123" }, { status: 201 });
    if (input === `${issuer}/token`) {
      const body = new URLSearchParams(String(init?.body));
      expect(body.get("client_id")).toBe("client-123");
      expect(body.get("code")).toBe("code-abc");
      expect(body.get("code_verifier")).toBeTruthy();
      return Response.json({ access_token: "provider-token", token_type: "bearer" });
    }
    if (input === `${issuer}/userinfo`) {
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer provider-token");
      return Response.json({ sub: "person-1", email: "pat@example.com", name: "Pat Example", email_verified: true });
    }
    return new Response("not here", { status: 404 });
  };
  await start({ providers: [{ id: "example", label: "Log in with Example", issuer }] }, fetchImpl);

  const login = await (await fetch(`${base}/login`)).text();
  expect(login).toContain("Log in with Example");

  const begin = await fetch(`${base}/auth/example/start?return_to=%2Fmodels`, { redirect: "manual" });
  expect(begin.status).toBe(303);
  const authorize = new URL(begin.headers.get("location") ?? "");
  expect(authorize.origin + authorize.pathname).toBe(`${issuer}/authorize`);
  expect(authorize.searchParams.get("client_id")).toBe("client-123");
  expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
  expect(authorize.searchParams.get("redirect_uri")).toBe(`${base}/auth/example/callback`);

  const oauthBindCookie = (res: Response): string => {
    const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie") ?? ""];
    for (const h of list) {
      const m = h.match(/mutinybim_oauth_bind=[^;]+/);
      if (m) return m[0];
    }
    return "";
  };
  const back = await fetch(`${base}/auth/example/callback?code=code-abc&state=${authorize.searchParams.get("state")}`, {
    redirect: "manual",
    headers: { cookie: oauthBindCookie(begin) },
  });
  expect(back.status).toBe(303);
  expect(back.headers.get("location")).toBe("/models");
  const cookie = sessionCookie(back);
  expect(await (await fetch(`${base}/models`, { headers: { cookie } })).text()).toContain("Pat Example");
  expect((await app?.db.userByIdentity("example", "person-1"))?.email_confirmed_at).toEqual(expect.any(String));

  const replay = await fetch(`${base}/auth/example/callback?code=code-abc&state=${authorize.searchParams.get("state")}`, {
    redirect: "manual",
    headers: { cookie: oauthBindCookie(begin) },
  });
  expect(replay.status).toBe(400);
  expect(calls.filter((c) => c.endsWith("/register"))).toHaveLength(1);
});

test("OIDC confirms only the linked identity's current email on sign-in or explicit linking", async () => {
  const issuer = "https://accounts.example.test";
  let userInfo: Record<string, unknown> = {};
  await start({ providers: [{ id: "org", label: "Log in with Org", issuer, clientId: "test-client" }] }, async (input) => {
    if (input === issuer + "/.well-known/oauth-authorization-server") {
      return Response.json({ authorization_endpoint: issuer + "/authorize", token_endpoint: issuer + "/token", userinfo_endpoint: issuer + "/userinfo" });
    }
    if (input === issuer + "/token") return Response.json({ access_token: "test-token" });
    if (input === issuer + "/userinfo") return Response.json(userInfo);
    throw new Error(`Unexpected provider request: ${input}`);
  });

  async function signIn(claims: Record<string, unknown>, linkCookie = ""): Promise<Response> {
    userInfo = claims;
    const options = { redirect: "manual" as const, headers: { cookie: linkCookie } };
    const begin = await fetch(`${base}/auth/org/start${linkCookie ? "?link=1" : ""}`, options);
    expect(begin.status).toBe(303);
    const state = new URL(begin.headers.get("location") ?? "").searchParams.get("state");
    const setCookies = typeof begin.headers.getSetCookie === "function" ? begin.headers.getSetCookie() : [begin.headers.get("set-cookie") ?? ""];
    const bind = setCookies.map((h) => h.match(/mutinybim_oauth_bind=[^;]+/)?.[0] ?? "").find(Boolean) ?? "";
    return fetch(`${base}/auth/org/callback?code=ok&state=${state}`, {
      redirect: "manual",
      headers: { cookie: [linkCookie, bind].filter(Boolean).join("; ") },
    });
  }
  const confirmation = async (email: string) => (await app?.db.userByEmail(email))?.email_confirmed_at;

  const bea = { sub: "bea", email: "Bea@Example.com" };
  for (const claim of [
    {}, { email_verified: false }, { email_verified: "true" }, { email_verified: 1 },
    { email: "other@example.com", email_verified: true }, { email: null, email_verified: true },
  ]) {
    expect((await signIn({ ...bea, ...claim })).status).toBe(303);
    expect(await confirmation(bea.email)).toBeNull();
  }
  expect((await signIn({ ...bea, email_verified: true })).status).toBe(303);
  const confirmedAt = await confirmation(bea.email);
  expect(confirmedAt).toEqual(expect.any(String));
  for (const claim of [{}, { email_verified: false }, { email_verified: true }]) {
    expect((await signIn({ ...bea, ...claim })).status).toBe(303);
    expect(await confirmation(bea.email)).toBe(confirmedAt);
  }

  const jules = { sub: "jules", email: "jules@example.com", email_verified: true };
  const julesCookie = await signUp(jules.email);
  expect((await signIn(jules)).status).toBe(409);
  expect(await confirmation(jules.email)).toBeNull();
  expect(await app?.db.userByIdentity("org", jules.sub)).toBeNull();
  expect((await signIn({ ...jules, sub: bea.sub }, julesCookie)).status).toBe(409);
  expect(await confirmation(jules.email)).toBeNull();
  expect((await signIn({ ...jules, email: "other@example.com" }, julesCookie)).status).toBe(303);
  expect(await confirmation(jules.email)).toBeNull();
  expect((await signIn(jules, julesCookie)).status).toBe(303);
  expect(await confirmation(jules.email)).toEqual(expect.any(String));
});

async function agentEdit(key: string, modelId: string, levelId: string): Promise<unknown> {
  const session = await AgentSession.open({ url: `${base.replace(/^http/, "ws")}/sync?key=${key}`, token: "local", modelId, actor: agentActor("local-user", `run-${levelId}`, "Test assistant"), socketFactory: builtinWebSocketFactory() });
  try {
    return await session.edit({ type: "create_level", levelId, name: levelId, elevationMm: 4000 }, { idempotencyKey: `add-${levelId}` });
  } finally {
    session.close();
  }
}

test("sharing: view only can look but not edit, edit can edit, only the owner shares, and removing takes it away", async () => {
  await start();
  const owner = await signUp("owner@example.com", "Olive Owner");
  const id = await makeModel(owner, "Shared warehouse");
  const guest = await signUp("guest@example.com", "Gus Guest");
  const guestKey = await makeAgentKey(guest);

  await shareByInvitation(base, dataDir, { owner, recipient: guest, modelId: id, email: "GUEST@example.com", role: "view" });
  const list = await (await fetch(`${base}/models`, { headers: { cookie: guest } })).text();
  expect(list).toContain("Shared with you");
  expect(list).toContain("Shared warehouse");
  expect(list).toContain("View only");
  expect((await fetch(`${base}/api/hosted/models/${id}/summary`, { headers: { cookie: guest } })).status).toBe(200);
  expect(await agentEdit(guestKey, id, "level-view")).not.toMatchObject({ status: "saved" });
  expect((await post(`/models/${id}/rename`, { name: "Mine now" }, guest)).status).toBe(403);
  expect((await post(`/models/${id}/share`, { email: "guest@example.com", role: "edit" }, guest)).status).toBe(403);
  expect((await post(`/models/${id}/delete`, {}, guest)).status).toBe(403);

  const guestId = (await app?.db.userByEmail("guest@example.com"))?.id;
  expect((await post(`/models/${id}/share/${guestId}/role`, { role: "edit" }, guest)).status).toBe(403);
  const grantId = (await app?.db.sharesOf(id))?.find((share) => share.user_id === guestId)?.grant_id;
  if (!grantId) throw new Error("missing guest share");
  expect((await post(`/models/${id}/share/${guestId}/role`, { role: "edit", grant_id: grantId }, owner)).status).toBe(200);
  expect(await agentEdit(guestKey, id, "level-edit")).toMatchObject({ status: "saved" });

  const sharePage = await (await fetch(`${base}/models/${id}/share`, { headers: { cookie: owner } })).text();
  expect(sharePage).toContain("Gus Guest");
  expect((await post(`/models/${id}/share/${guestId}/delete`, {}, owner)).status).toBe(200);
  expect((await fetch(`${base}/m/${id}`, { headers: { cookie: guest } })).status).toBe(404);
  expect(await (await fetch(`${base}/models`, { headers: { cookie: guest } })).text()).not.toContain("Shared warehouse");
});

test("East plant team edit survives personal unsharing, while the original handover offer ends", async () => {
  await start({ modelLimit: 1 });
  const alex = await signUp("alex@example.test", "Alex");
  const bea = await signUp("bea@example.test", "Bea");
  const id = await makeModel(alex, "East plant room");
  const alexId = (await app?.db.userByEmail("alex@example.test"))?.id;
  const beaId = (await app?.db.userByEmail("bea@example.test"))?.id;
  if (!alexId || !beaId || !app) throw new Error("Missing fixture accounts");
  seedTeamShare(path.join(dataDir, "accounts.sqlite"), {
    id: "hvac", name: "Mechanical", ownerId: alexId, memberId: beaId, modelId: id, role: "edit",
  });
  const share = `/models/${id}/share`;
  const offer = `/models/${id}/transfer`;
  const terms = { recipient: beaId, retained: "none" };
  const list = await (await fetch(base + "/models", { headers: { cookie: bea } })).text();
  expect(list.match(/East plant room/g)).toHaveLength(1);
  expect(list).toContain("Can edit");
  expect(list).toContain("via Mechanical");
  expect((await fetch(base + share, { headers: { cookie: bea } })).status).toBe(403);
  expect(await app.db.sharesOf(id)).toEqual([]);
  const directPage = await (await fetch(base + share, { headers: { cookie: alex } })).text();
  expect(directPage).toContain("No personal shares yet.");
  expect(directPage).not.toContain("Transfer ownership");
  expect((await post(offer, terms, alex)).status).toBe(409);
  // Being a team editor takes none of Bea's one personal model slot.
  const own = await makeModel(bea, "Bea's first model");
  expect((await post(`/models/${own}/delete`, {}, bea)).status).toBe(303);
  const key = await makeAgentKey(bea);
  const session = await AgentSession.open({ url: `${base.replace(/^http/, "ws")}/sync?key=${key}`, token: "local",
    modelId: id, actor: agentActor("local-user", "team-edit", "Bea"), socketFactory: builtinWebSocketFactory() });
  try {
    await shareByInvitation(base, dataDir, { owner: alex, recipient: bea, modelId: id, email: "bea@example.test", role: "view" });
    expect((await post(offer, terms, alex)).status).toBe(303);
    const [first] = await app.db.transfers.inbox(beaId);
    if (!first) throw new Error("Missing direct-share offer");
    const removed = await post(`${share}/${beaId}/delete`, {}, alex);
    expect(await removed.text()).toContain("They can still edit it.");
    expect(await session.edit({ type: "create_level", levelId: "mezz", name: "Mezzanine", elevationMm: 4000 },
      { idempotencyKey: "existing-team-editor" })).toMatchObject({ status: "saved" });
    await shareByInvitation(base, dataDir, { owner: alex, recipient: bea, modelId: id, email: "bea@example.test", role: "view" });
    expect((await post(`/transfers/${first.id}/accept`, {}, bea)).status).toBe(409);
  } finally { session.close(); }
  expect((await post(offer, terms, alex)).status).toBe(303);
  const [second] = await app.db.transfers.inbox(beaId);
  if (!second) throw new Error("Missing replacement offer");
  expect((await post(`/transfers/${second.id}/accept`, {}, bea)).status).toBe(303);
  expect(await app.db.accessTo(alexId, id)).toMatchObject({ access: "edit" });
  expect(await app.db.sharesOf(id)).toEqual([]);
  expect(await app.db.sharedWith(beaId)).toEqual([]);
  expect((await fetch(base + share, { headers: { cookie: alex } })).status).toBe(403);
  expect((await fetch(base + share, { headers: { cookie: bea } })).status).toBe(200);
}, 30_000);

test("removing the recipient's share explains how to recover an ended offer", async () => {
  await start();
  const alex = await signUp("alex@example.com", "Alex");
  const bea = await signUp("bea@example.com", "Bea");
  const cam = await signUp("cam@example.com", "Cam");
  const id = await makeModel(alex, "East plant room");
  const share = `/models/${id}/share`;
  const beaId = (await app?.db.userByEmail("bea@example.com"))?.id;
  if (!beaId) throw new Error("Missing recipient");
  for (const [recipient, email] of [[bea, "bea@example.com"], [cam, "cam@example.com"]] as const) {
    await shareByInvitation(base, dataDir, { owner: alex, recipient, modelId: id, email, role: "view" });
  }
  expect((await post(`/models/${id}/transfer`, { recipient: beaId, retained: "view" }, alex)).status).toBe(303);
  const offer = (await app?.db.transfers.inbox(beaId))?.[0];
  if (!offer) throw new Error("Missing offer");
  const page = await (await fetch(base + share, { headers: { cookie: alex } })).text();
  expect(page).toMatch(/with Bea\? [^"]*ends their ownership offer/);
  expect(page).not.toMatch(/with Cam\? [^"]*ends their ownership offer/);

  expect((await post(`${share}/${beaId}/delete`, {}, alex)).status).toBe(200);
  await shareByInvitation(base, dataDir, { owner: alex, recipient: bea, modelId: id, email: "bea@example.com", role: "view" });
  const stale = await post(`/transfers/${offer.id}/accept`, {}, bea);
  expect(stale.status).toBe(409);
  const notice = await stale.text();
  expect(notice).toContain("Ownership offer ended");
  expect(notice).toContain("ask the model owner to send a new offer");
  expect(notice).toMatch(/href="\/models"[^>]*>My models</);
});

test("a direct viewer accepts a handover and recovers the same receipt after restart and model deletion", async () => {
  await start({ modelLimit: 1 });
  const alex = await signUp("alex@example.com", "Alex");
  const bea = await signUp("bea@example.com", "Bea");
  const id = await makeModel(alex, "Plant room");
  const full = await makeModel(bea, "Current job");
  const beaId = (await app?.db.userByEmail("bea@example.com"))?.id;
  if (!beaId) throw new Error("Missing recipient");
  await shareByInvitation(base, dataDir, { owner: alex, recipient: bea, modelId: id, email: "bea@example.com", role: "view" });
  expect((await post(`/models/${id}/transfer`, { recipient: beaId, retained: "view" }, alex)).status).toBe(303);
  const inbox = await (await fetch(base + "/models", { headers: { cookie: bea } })).text();
  const action = inbox.match(/action="(\/transfers\/[a-f0-9-]+\/accept)"/)?.[1];
  if (!action) throw new Error("Transfer offer missing from My models");
  expect(inbox).toContain("Alex");
  expect(inbox).toContain("Your model slots are full. Free one to accept this offer.");
  expect(inbox).not.toContain("1 models");
  expect((await post(action, {}, bea)).status).toBe(409);
  expect((await post(`/models/${full}/delete`, {}, bea)).status).toBe(303);
  const refreshed = await (await fetch(base + "/models", { headers: { cookie: bea } })).text();
  expect(refreshed).toContain("Accepting uses one of your model slots.");
  expect(refreshed).toContain(action);
  const first = await post(action, {}, bea);
  expect(first.status).toBe(303);
  const receipt = first.headers.get("location");
  expect(receipt).toMatch(/\/receipt$/);
  const firstReceipt = await (await fetch(base + receipt, { headers: { cookie: bea } })).text();
  expect(firstReceipt).toContain("Ownership transfer accepted");
  expect(firstReceipt).toContain("Plant room");
  expect((await fetch(`${base}/api/hosted/models/${id}/summary`, { headers: { cookie: alex } })).status).toBe(200);
  expect((await post(`/models/${id}/rename`, { name: "Next job" }, bea)).status).toBe(303);
  expect((await post(`/models/${id}/delete`, {}, bea)).status).toBe(303);
  await app?.close();
  app = null;
  await start({ modelLimit: 1 });
  expect((await post(action, {}, bea)).headers.get("location")).toBe(receipt);
  expect(await (await fetch(base + receipt, { headers: { cookie: bea } })).text()).toBe(firstReceipt);
  expect((await fetch(base + receipt, { headers: { cookie: alex } })).status).toBe(404);
  expect((await fetch(`${base}/api/hosted/models/${id}/summary`, { headers: { cookie: bea } })).status).toBe(404);
});

test("both open model connections reconnect with their new rights after a handover", async () => {
  await start();
  const owner = await signUp("owner@example.test");
  const viewer = await signUp("viewer@example.test");
  const id = await makeModel(owner, "East plant");
  const viewerId = (await app?.db.userByEmail("viewer@example.test"))?.id;
  if (!viewerId) throw new Error("Missing test viewer");
  await shareByInvitation(base, dataDir, { owner, recipient: viewer, modelId: id, email: "viewer@example.test", role: "view" });
  const senderKey = await makeAgentKey(owner);
  const recipientKey = await makeAgentKey(viewer);
  async function openEditor(key: string, person: string) {
    let notify!: (reason: string) => void;
    const closed = new Promise<string>((resolve) => { notify = resolve; });
    const connect = builtinWebSocketFactory();
    const session = await AgentSession.open({
      modelId: id, token: "local", url: `${base.replace(/^http/, "ws")}/sync?key=${key}`, actor: agentActor("local-user", "run", person),
      socketFactory: (url, handlers) => connect(url, { ...handlers, onClose(reason) { handlers.onClose(reason); notify(reason); } }),
    });
    return { session, closed };
  }
  const sender = await openEditor(senderKey, "sender");
  const recipient = await openEditor(recipientKey, "recipient");
  try {
    expect((await post(`/models/${id}/transfer`, { recipient: viewerId, retained: "view" }, owner)).status).toBe(303);
    const offer = (await app?.db.transfers.inbox(viewerId))?.[0];
    if (!offer) throw new Error("Missing ownership offer");
    expect((await post(`/transfers/${offer.id}/accept`, {}, viewer)).status).toBe(303);
    expect(await Promise.all([sender.closed, recipient.closed])).toEqual([expect.stringContaining("access"), expect.stringContaining("access")]);
    await expect(sender.session.edit({ type: "create_level", levelId: "stale", name: "Stale edit", elevationMm: 4000 },
      { idempotencyKey: "stale" })).rejects.toMatchObject({ code: "closed" });
    expect(await agentEdit(senderKey, id, "after-as-viewer")).toMatchObject({ status: "refused" });
    expect(await agentEdit(recipientKey, id, "after-as-owner")).toMatchObject({ status: "saved" });
  } finally {
    sender.session.close();
    recipient.session.close();
  }
});

test("hosted sharing omits internal note text from editor state, live changes and revision history", async () => {
  await start();
  const ownerEmail = "notes-owner@example.test";
  const guestEmail = "notes-guest@example.test";
  const owner = await signUp(ownerEmail, "Project author");
  const guest = await signUp(guestEmail, "External editor");
  const modelId = await makeModel(owner, "Notes audience test");
  await shareByInvitation(base, dataDir, { owner, recipient: guest, modelId, email: guestEmail, role: "edit" });
  async function editor(cookie: string, email: string) {
    const user = (await app?.db.userByEmail(email))!;
    const frames: string[] = [];
    const session = await AgentSession.open({
      url: `${base.replace(/^http/, "ws")}/sync`, token: "local", modelId,
      actor: { id: user.id, kind: "human", name: user.display_name }, timeoutMs: 4000,
      socketFactory: (url, handles) => {
        const ws = new WebSocket(url, { headers: { cookie } });
        ws.on("open", handles.onOpen);
        ws.on("message", (data) => {
          const raw = data.toString();
          frames.push(raw);
          handles.onMessage(raw);
        });
        ws.on("close", (_code, reason) => handles.onClose(reason.toString()));
        ws.on("error", (error) => handles.onClose(error.message));
        return ws;
      },
    });
    return { session, frames };
  }
  const privateBefore = "INTERNAL-BOUNDARY-FIXTURE-BEFORE";
  const privateAfter = "INTERNAL-BOUNDARY-FIXTURE-AFTER";
  const ownerEditor = await editor(owner, ownerEmail);
  let guestEditor: Awaited<ReturnType<typeof editor>> | undefined;
  const saveNote = async (id: string, privateNote: string) => {
    const saved = await ownerEditor.session.edit({
      type: "record_determination", determinationId: id, subject: { kind: "model" },
      key: id, reasoning: "Checked the coordination set.", publicNote: "Coordination confirmed.",
      privateNote, value: true, decidedBy: "Project author", confidence: "high",
    }, { idempotencyKey: "save-note-" + id });
    expect(saved).toMatchObject({ status: "saved" });
    if (saved.status !== "saved") throw new Error("No saved note");
    return saved.revision;
  };
  try {
    const pinned = await saveNote("note-before", privateBefore);
    guestEditor = await editor(guest, guestEmail);
    expect(guestEditor.session.model().elements["note-before"]).toMatchObject({ determination: { publicNote: "Coordination confirmed." } });
    expect(JSON.stringify(guestEditor.session.model())).not.toContain(privateBefore);
    const now = await saveNote("note-after", privateAfter);
    const revision = await guestEditor.session.request({ type: "state_at", revision: pinned, ids: ["note-before"] });
    expect(revision).toMatchObject({ type: "state_at_result", revision: pinned, elements: {
      "note-before": { determination: { publicNote: "Coordination confirmed." } },
    } });
    const current = await guestEditor.session.request({ type: "state_at", revision: now, ids: ["note-after"] });
    expect(current).toMatchObject({ type: "state_at_result", revision: now, elements: {
      "note-after": { determination: { publicNote: "Coordination confirmed." } },
    } });
    const raw = guestEditor.frames.join("\n");
    expect(raw).toContain('"type":"changeset"');
    expect(raw).not.toContain("privateNote");
    expect(raw).not.toContain(privateBefore);
    expect(raw).not.toContain(privateAfter);
    expect(ownerEditor.frames.join("\n")).toContain(privateAfter);
    expect((await app?.models.head(modelId))?.elements["note-before"]).toMatchObject({ determination: { privateNote: privateBefore } });
    expect((await app?.models.head(modelId))?.elements["note-after"]).toMatchObject({ determination: { privateNote: privateAfter } });
  } finally {
    guestEditor?.session.close();
    ownerEditor.session.close();
  }
}, 60_000);

test("branches, their edits and saved versions are on disk and come back after a restart", async () => {
  const dir = path.join(dataDir, "models");
  const store = new ModelStore(dir);
  await store.create("m-branches-test", "blank");
  const host = await store.host("m-branches-test");
  const actor = { id: "sam", name: "Sam", kind: "human" as const };
  const head = await host.main.sequencer.head();
  await host.registry.saveVersion({ modelId: "m-branches-test", revision: head.revision, name: "Before options", savedBy: "sam" });
  const branch = await host.registry.create({ baseModelId: "m-branches-test", name: "Option B", baseRevision: head.revision, createdBy: "sam" });
  const served = await host.open(branch.modelId);
  if (!served) throw new Error("branch not served");
  const outcome = await served.sequencer.submit({ idempotencyKey: "b-1", baseRevision: head.revision, actor, command: { type: "create_level", levelId: "level-b", name: "Level B", elevationMm: 3000 } });
  expect(outcome.status).toBe("committed");
  await store.flush();

  const again = new ModelStore(dir);
  const reopened = await again.host("m-branches-test");
  expect((await reopened.registry.versions("m-branches-test")).map((v) => v.name)).toEqual(["Before options"]);
  expect((await reopened.registry.list("m-branches-test")).map((b) => b.name)).toEqual(["Option B"]);
  const branchAgain = await reopened.open(branch.modelId);
  expect(Object.keys((await branchAgain?.sequencer.head())?.elements ?? {})).toContain("level-b");
  expect(Object.keys((await reopened.main.sequencer.head()).elements)).not.toContain("level-b");
});

test("password recovery: a reset link works once, signs out everywhere, and changing a password needs the old one", async () => {
  await start();
  const first = await signUp("sam@example.com");
  const user = await app?.db.userByEmail("sam@example.com");
  if (!user || !app) throw new Error("no account");

  const wrong = await post("/settings/password", { current: "not-it", password: "new-password-1" }, first);
  expect(wrong.status).toBe(401);

  const token = randomToken();
  await app.db.createPasswordReset(digest(token), user.id, new Date(Date.now() + 3_600_000));
  expect((await fetch(`${base}/reset/${token}`)).status).toBe(200);
  const done = await post(`/reset/${token}`, { password: "new-password-2" });
  expect(done.status).toBe(303);
  expect(done.headers.get("location")).toBe("/models?reset=1");
  expect((await fetch(`${base}/models`, { headers: { cookie: first }, redirect: "manual" })).status).toBe(303);
  expect((await post(`/reset/${token}`, { password: "new-password-3" })).status).toBe(410);
  expect((await post("/login", { email: "sam@example.com", password: "new-password-2" })).status).toBe(303);

  const forgot = await (await fetch(`${base}/forgot`)).text();
  expect(forgot).toContain("npm run web:reset-password");
});

test("two uses of one reset link at once: exactly one password is saved, and only its session survives", async () => {
  await start();
  const earlier = await signUp("sam@example.com");
  const user = await app?.db.userByEmail("sam@example.com");
  if (!user || !app) throw new Error("no account");
  const token = randomToken();
  await app.db.createPasswordReset(digest(token), user.id, new Date(Date.now() + 3_600_000));
  const signedIn = async (cookie: string) => (await fetch(`${base}/models`, { headers: { cookie }, redirect: "manual" })).status === 200;

  const attempts = await Promise.all(["password-from-a", "password-from-b"].map(async (password) => ({ password, response: await post(`/reset/${token}`, { password }) })));
  expect(attempts.map((a) => a.response.status).sort()).toEqual([303, 410]);
  const won = attempts.find((a) => a.response.status === 303);
  const lost = attempts.find((a) => a.response.status === 410);
  if (!won || !lost) throw new Error("expected one winner and one refusal");
  expect(lost.response.headers.get("set-cookie")).toBeNull();
  expect(await signedIn(sessionCookie(won.response))).toBe(true);
  expect(await signedIn(earlier)).toBe(false);
  expect((await post("/login", { email: "sam@example.com", password: won.password })).status).toBe(303);
  expect((await post("/login", { email: "sam@example.com", password: lost.password })).status).toBe(401);
  expect(await app.db.userByPasswordReset(digest(token))).toBeNull();
});

test("redeeming a reset link refuses an expired or used link and then changes nothing", async () => {
  await start();
  const cookie = await signUp("sam@example.com");
  const user = await app?.db.userByEmail("sam@example.com");
  if (!user || !app) throw new Error("no account");
  const before = user.password_hash;
  const stale = randomToken();
  await app.db.createPasswordReset(digest(stale), user.id, new Date(Date.now() - 1_000));
  expect(await app.db.redeemPasswordReset(digest(stale), "scrypt$not-used")).toBeNull();
  expect((await app.db.userById(user.id))?.password_hash).toBe(before);
  expect((await fetch(`${base}/models`, { headers: { cookie }, redirect: "manual" })).status).toBe(200);

  const live = randomToken();
  await app.db.createPasswordReset(digest(live), user.id, new Date(Date.now() + 3_600_000));
  expect((await app.db.redeemPasswordReset(digest(live), "scrypt$first"))?.id).toBe(user.id);
  expect(await app.db.redeemPasswordReset(digest(live), "scrypt$second")).toBeNull();
  expect((await app.db.userById(user.id))?.password_hash).toBe("scrypt$first");
  expect((await fetch(`${base}/models`, { headers: { cookie }, redirect: "manual" })).status).toBe(303);
});

/** Records the mail under test, ignoring signup confirmation mail. */
function recordingMailer(): Mailer & { readonly sent: Mail[] } {
  const sent: Mail[] = [];
  return {
    sent,
    async send(mail) {
      if (mail.purpose === "reset") sent.push(mail);
    },
  };
}

function resetToken(mail: Mail | undefined): string {
  const token = mail?.text.match(new RegExp(`^${base.replace(/\./g, "\\.")}/reset/([A-Za-z0-9_-]{20,80})$`, "m"))?.[1];
  if (!token) throw new Error("the email held no reset link for this server");
  return token;
}

async function forgot(email: string): Promise<{ status: number; body: string; cookie: string | null }> {
  const response = await post("/forgot", { email });
  const body = await response.text();
  await app?.settled();
  return { status: response.status, body, cookie: response.headers.get("set-cookie") };
}

async function signedIn(cookie: string): Promise<boolean> {
  const response = await fetch(`${base}/models`, { headers: { cookie }, redirect: "manual" });
  return response.status === 200;
}

function resetRows(): { token_hash: string; created_at: string; expires_at: string }[] {
  const sqlite = new DatabaseSync(path.join(dataDir, "accounts.sqlite"), { readOnly: true });
  try {
    return sqlite.prepare("SELECT token_hash, created_at, expires_at FROM password_resets").all() as { token_hash: string; created_at: string; expires_at: string }[];
  } finally {
    sqlite.close();
  }
}

/** Freezes the clock the app reads (Date only; timers and I/O run normally). */
function freezeClock(): (minutes: number) => void {
  const start = Date.now();
  jest.useFakeTimers({ now: start, doNotFake: ["hrtime", "nextTick", "performance", "queueMicrotask", "setImmediate", "clearImmediate", "setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
  return (minutes) => jest.setSystemTime(start + minutes * 60_000);
}

test("Forgot password with mail on: one reply for an unknown and a known address, and only the account gets a link that works once", async () => {
  const mailer = recordingMailer();
  const logs = [jest.spyOn(console, "log"), jest.spyOn(console, "error")];
  await start({}, undefined, { mailer });
  const page = await (await fetch(`${base}/forgot`)).text();
  expect(page).toContain("Send reset link");
  expect(page).not.toContain("This server sends no email");

  // Before the account exists.
  const before = await forgot(" Bea@Example.com ");
  expect(mailer.sent).toHaveLength(0);

  const first = await signUp("bea@example.com", "Bea Example");
  const second = sessionCookie(await post("/login", { email: "bea@example.com", password: "correct-horse" }));
  expect(await signedIn(first)).toBe(true);
  expect(await signedIn(second)).toBe(true);

  // After: the same status and the same page, and now one email.
  const after = await forgot("bea@example.com");
  expect(before.status).toBe(200);
  expect(after.status).toBe(before.status);
  expect(after.body).toBe(before.body);
  expect(after.body).toContain("If an account uses bea@example.com, we sent a password reset link.");
  expect([before.cookie, after.cookie]).toEqual([null, null]);
  expect(mailer.sent).toEqual([{ to: "bea@example.com", purpose: "reset", subject: "Reset your MutinyBIM password", text: expect.stringContaining("within 1 hour") }]);
  const token = resetToken(mailer.sent[0]);

  // The existing one-hour, digest-only link: the database holds no copy of the token.
  const rows = resetRows();
  expect(rows).toHaveLength(1);
  expect(rows[0]?.token_hash).toBe(digest(token));
  expect(JSON.stringify(rows)).not.toContain(token);
  expect(Date.parse(rows[0]?.expires_at ?? "") - Date.parse(rows[0]?.created_at ?? "")).toBeGreaterThanOrEqual(3_599_000);
  expect(Date.parse(rows[0]?.expires_at ?? "") - Date.parse(rows[0]?.created_at ?? "")).toBeLessThanOrEqual(3_601_000);

  const open = await fetch(`${base}/reset/${token}`);
  expect(open.status).toBe(200);
  expect(open.headers.get("referrer-policy")).toBe("strict-origin");
  expect(await open.text()).toContain("For bea@example.com.");
  const done = await post(`/reset/${token}`, { password: "new-password-2" });
  expect(done.status).toBe(303);
  expect(done.headers.get("location")).toBe("/models?reset=1");
  expect(await signedIn(sessionCookie(done))).toBe(true);

  // Spent, and every older session is signed out.
  expect(await signedIn(first)).toBe(false);
  expect(await signedIn(second)).toBe(false);
  expect((await fetch(`${base}/reset/${token}`)).status).toBe(410);
  expect((await post(`/reset/${token}`, { password: "new-password-3" })).status).toBe(410);
  expect(resetRows()).toHaveLength(0);
  expect((await post("/login", { email: "bea@example.com", password: "correct-horse" })).status).toBe(401);
  expect((await post("/login", { email: "bea@example.com", password: "new-password-2" })).status).toBe(303);

  const logged = logs.flatMap((spy) => spy.mock.calls).map((call) => JSON.stringify(call)).join("\n");
  expect(logged).not.toContain(token);
  expect(logged).not.toContain("/reset/");
});

test("an emailed reset link stops working after an hour, and a new request sends a fresh one", async () => {
  const mailer = recordingMailer();
  await start({}, undefined, { mailer });
  const cookie = await signUp("sam@example.com");
  const at = freezeClock();

  await forgot("sam@example.com");
  const stale = resetToken(mailer.sent[0]);
  at(59);
  expect((await fetch(`${base}/reset/${stale}`)).status).toBe(200);
  at(61);
  expect((await fetch(`${base}/reset/${stale}`)).status).toBe(410);
  expect((await post(`/reset/${stale}`, { password: "new-password-2" })).status).toBe(410);
  expect((await post("/login", { email: "sam@example.com", password: "correct-horse" })).status).toBe(303);
  expect(await signedIn(cookie)).toBe(true);

  await forgot("sam@example.com");
  expect(mailer.sent).toHaveLength(2);
  const fresh = resetToken(mailer.sent[1]);
  expect((await post(`/reset/${fresh}`, { password: "new-password-2" })).status).toBe(303);
  expect(await signedIn(cookie)).toBe(false);
});

test("reset emails to one address stop at three an hour; replies never change and the last link keeps working", async () => {
  const mailer = recordingMailer();
  await start({}, undefined, { mailer });
  await signUp("sam@example.com");
  await signUp("pat@example.com", "Pat Example");
  const at = freezeClock();

  const replies = [];
  for (let i = 0; i < 5; i += 1) replies.push(await forgot("sam@example.com"));
  expect(new Set(replies.map((r) => `${r.status} ${r.body}`)).size).toBe(1);
  expect(replies[0]?.status).toBe(200);
  expect(mailer.sent.map((m) => m.to)).toEqual(["sam@example.com", "sam@example.com", "sam@example.com"]);

  // Each email replaced the one before; the skipped requests made no new link.
  const tokens = mailer.sent.map(resetToken);
  expect((await fetch(`${base}/reset/${tokens[0]}`)).status).toBe(410);
  expect((await fetch(`${base}/reset/${tokens[1]}`)).status).toBe(410);
  expect((await fetch(`${base}/reset/${tokens[2]}`)).status).toBe(200);

  // Another address has its own limit.
  await forgot("pat@example.com");
  expect(mailer.sent.at(-1)?.to).toBe("pat@example.com");

  // The next hour allows another email.
  at(61);
  await forgot("sam@example.com");
  expect(mailer.sent.filter((m) => m.to === "sam@example.com")).toHaveLength(4);
});

test("a failed send preserves the previous reset link, gives the same reply, and logs no link", async () => {
  const attempts: Mail[] = [];
  const failing: Mailer = {
    async send(mail) {
      if (mail.purpose !== "reset") return;
      attempts.push(mail);
      throw Object.assign(new Error(`relay refused: ${mail.text}`), { code: "EENVELOPE" });
    },
  };
  const errors = jest.spyOn(console, "error");
  await start({}, undefined, { mailer: failing });
  const unknown = await forgot("sam@example.com");
  await signUp("sam@example.com");
  const user = await app?.db.userByEmail("sam@example.com");
  if (!app || !user) throw new Error("no account");
  const previous = randomToken();
  await app.db.createPasswordReset(digest(previous), user.id, new Date(Date.now() + 3_600_000));
  const known = await forgot("sam@example.com");
  expect(known.status).toBe(unknown.status);
  expect(known.body).toBe(unknown.body);
  expect(attempts).toHaveLength(1);
  expect((await fetch(`${base}/reset/${previous}`)).status).toBe(200);
  expect((await fetch(`${base}/reset/${resetToken(attempts[0])}`)).status).toBe(410);
  const logged = JSON.stringify(errors.mock.calls);
  expect(logged).toContain("EENVELOPE");
  expect(logged).not.toContain(resetToken(attempts[0]));
});

test("late SMTP replies preserve the newest delivered link and cannot revive a spent reset", async () => {
  await start();
  await signUp("sam@example.com");
  const db = app?.db;
  const user = await db?.userByEmail("sam@example.com");
  if (!db?.resetMail || !user) throw new Error("no local reset store");
  const expires = new Date(Date.now() + 3_600_000);
  const first = digest(randomToken());
  const second = digest(randomToken());
  await db.resetMail.stage(first, user.id, expires);
  await db.resetMail.stage(second, user.id, expires);
  db.resetMail.delivered(second);
  db.resetMail.delivered(first);
  expect(await db.userByPasswordReset(first)).toBeNull();
  expect((await db.userByPasswordReset(second))?.id).toBe(user.id);

  const pending = digest(randomToken());
  await db.resetMail.stage(pending, user.id, expires);
  expect((await db.redeemPasswordReset(second, "scrypt$recovered"))?.id).toBe(user.id);
  db.resetMail.delivered(pending);
  expect(await db.userByPasswordReset(pending)).toBeNull();
});

test("with mail off, Forgot password explains the two ways back and the operator's link still works", async () => {
  await start({}, undefined, { mailer: null });
  const cookie = await signUp("sam@example.com");
  const page = await (await fetch(`${base}/forgot`)).text();
  expect(page).toContain("This server sends no email");
  expect(page).toContain("npm run web:reset-password");
  expect(page).not.toContain("Send reset link");
  const posted = await post("/forgot", { email: "sam@example.com" });
  expect(await posted.text()).not.toContain("we sent a password reset link");
  expect(resetRows()).toHaveLength(0);

  // The real operator command, against this server's data folder.
  const root = path.resolve(__dirname, "../../..");
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("MUTINYBIM_")));
  const { stdout } = await promisify(execFile)(process.execPath, ["--import", "tsx", "apps/mutinybim-web/src/admin.ts", "reset-password", "Sam@Example.com"], {
    cwd: root,
    env: { ...env, TSX_TSCONFIG_PATH: "apps/mutinybim-web/tsconfig.runtime.json", MUTINYBIM_WEB_DATA: dataDir, MUTINYBIM_WEB_ORIGIN: base },
  });
  expect(stdout).toContain("works once, for 1 hour");
  const token = stdout.match(new RegExp(`${base.replace(/\./g, "\\.")}/reset/([A-Za-z0-9_-]{20,80})`))?.[1];
  if (!token) throw new Error(`the operator command printed no link: ${stdout}`);
  expect(resetRows().map((r) => r.token_hash)).toEqual([digest(token)]);
  const done = await post(`/reset/${token}`, { password: "new-password-2" });
  expect(done.status).toBe(303);
  expect(await signedIn(cookie)).toBe(false);
  expect((await post(`/reset/${token}`, { password: "new-password-3" })).status).toBe(410);
}, 60_000);

test("the theme choice is kept in the account and drawn on every page", async () => {
  await start();
  const cookie = await signUp("sam@example.com");
  expect(await (await fetch(`${base}/models`, { headers: { cookie } })).text()).toContain('data-mutiny-scheme="system"');
  expect((await post("/settings/scheme", { scheme: "dark" }, cookie)).status).toBe(303);
  const page = await (await fetch(`${base}/settings`, { headers: { cookie } })).text();
  expect(page).toContain('data-mutiny-scheme="dark"');
  expect(page).toContain("--mutiny-surface");
  const json = await fetch(`${base}/settings/scheme`, { method: "POST", headers: { origin: base, cookie, "content-type": "application/json" }, body: JSON.stringify({ scheme: "light" }) });
  expect(json.status).toBe(204);
  expect((await app?.db.userByEmail("sam@example.com"))?.color_scheme).toBe("light");
});

test("sign-up shows the terms and privacy agreement, and the pages answer", async () => {
  await start();
  const form = await (await fetch(`${base}/signup`)).text();
  expect(form).toContain('name="agree"');
  expect(form).toContain('href="/terms"');
  expect(form).toContain('href="/privacy"');
  for (const pathname of ["/terms", "/privacy"]) {
    const response = await fetch(`${base}${pathname}`);
    expect(response.status).toBe(200);
    expect((await response.text()).toLowerCase()).toContain(pathname.slice(1));
  }
  const refused = await post("/signup", { name: "Sam", email: "sam@example.com", password: "correct-horse", agree: "0" });
  expect(refused.status).toBe(400);
});

test("with no quote setting there is no quote button, page or wording anywhere", async () => {
  await start();
  const cookie = await signUp("sam@example.com");
  const id = await makeModel(cookie, "Plain");
  for (const pathname of ["/", "/login", "/signup", "/forgot"]) expect((await (await fetch(`${base}${pathname}`)).text()).toLowerCase()).not.toContain("quote");
  for (const pathname of ["/models", "/settings", "/connect", `/models/${id}/share`]) expect((await (await fetch(`${base}${pathname}`, { headers: { cookie } })).text()).toLowerCase()).not.toContain("quote");
  const hidden = await fetch(`${base}/quote`, { headers: { cookie } });
  expect(hidden.status).toBe(404);
  expect((await hidden.text()).toLowerCase()).not.toContain("quote");
});

test("the quote button appears only when the deployment sets it", async () => {
  await start({ quote: { label: "Get an engineering quote", provider: "Example Engineering", url: "https://www.example.com/quote" } });
  const cookie = await signUp("sam@example.com");
  expect(await (await fetch(`${base}/models`, { headers: { cookie } })).text()).toContain("Get an engineering quote");
  expect((await fetch(`${base}/quote`, { headers: { cookie } })).status).toBe(200);
});

describe("models made from the sample starter", () => {
  // These tests use the built sample. Build its template once, as the server
  // does before it listens, instead of inside whichever test runs first.
  beforeAll(() => { prepareStarterTemplates(); });

  test("starterModel('...', 'sample') seeds the multi-discipline showcase with views and sheets", () => {
    const sample = starterModel("m-sample-showcase", "sample");
    expect(sample.modelId).toBe("m-sample-showcase");
    const els = Object.values(sample.elements);
    expect(els.some((e) => e.kind === "wall")).toBe(true);
    expect(els.some((e) => e.kind === "view" && e.viewType === "three_d")).toBe(true);
    expect(els.some((e) => e.kind === "sheet" && e.number === "A-101")).toBe(true);
    expect(els.some((e) => e.kind === "sheet" && e.number === "S-101")).toBe(true);
    expect(els.some((e) => e.kind === "sheet" && e.number === "E-101")).toBe(true);
  });

  test("authenticated /api/thermal/* routes enforce access and serve envelope, epJSON 26.1, and design-day loads", async () => {
    await start();
    const ownerCookie = await signUp("owner@example.com", "Owner");
    const strangerCookie = await signUp("stranger@example.com", "Stranger");

    const created = await post("/models", { name: "Thermal Showcase", start: "sample" }, ownerCookie);
    expect(created.status).toBe(303);
    const id = created.headers.get("location")?.match(/\/m\/([a-z0-9-]+)/)?.[1];
    expect(id).toBeTruthy();

    // Signed-out caller gets 401; stranger without share gets 404
    expect((await fetch(`${base}/api/thermal/run?model=${id}`, { method: "POST", headers: { origin: base } })).status).toBe(401);
    expect((await fetch(`${base}/api/thermal/envelope?model=${id}`, { headers: { cookie: strangerCookie } })).status).toBe(404);

    // Envelope summary returns ASHRAE 90.1 assemblies & space internal loads
    const envResp = await fetch(`${base}/api/thermal/envelope?model=${id}`, { headers: { cookie: ownerCookie } });
    expect(envResp.status).toBe(200);
    const env = (await envResp.json()) as { assemblies: unknown[]; spaceAssumptions: unknown[]; simulationBasis: { epJsonVersion: string } };
    expect(env.assemblies.length).toBeGreaterThan(0);
    expect(env.spaceAssumptions.length).toBeGreaterThan(0);
    expect(env.simulationBasis.epJsonVersion).toMatch(/^26\.1/);

    // epJSON 26.1 download includes digest header
    const epResp = await fetch(`${base}/api/thermal/epjson?model=${id}`, { headers: { cookie: ownerCookie } });
    expect(epResp.status).toBe(200);
    expect(epResp.headers.get("x-energyplus-digest")).toMatch(/^sha256:[0-9a-f]{64}$/);
    const epDoc = (await epResp.json()) as Record<string, unknown>;
    expect(epDoc.Version).toBeDefined();

    // Design-day run returns per-space loads
    const runResp = await fetch(`${base}/api/thermal/run?model=${id}`, { method: "POST", headers: { origin: base, cookie: ownerCookie } });
    expect(runResp.status).toBe(200);
    const runBody = (await runResp.json()) as { ok: boolean; mode: string; result: { spaces: unknown[] }; counts: { zones: number } };
    expect(runBody.ok).toBe(true);
    expect(runBody.counts.zones).toBeGreaterThan(0);
    expect(runBody.result.spaces.length).toBeGreaterThan(0);
  });
});

test("createThermalWorkerFetch refuses cleartext http:// credentials to non-loopback hosts and allows loopback dev", async () => {
  expect(isLoopbackHostname("127.0.0.1")).toBe(true);
  expect(isLoopbackHostname("localhost")).toBe(true);
  expect(isLoopbackHostname("thermal.example.com")).toBe(false);

  const secureFetch = createThermalWorkerFetch();
  await expect(
    secureFetch("http://thermal.example.com/v1/run", {
      method: "POST",
      headers: { authorization: "Bearer secret-token" },
      body: "{}",
    }),
  ).rejects.toThrow(/cleartext http:\/\//i);

  await expect(secureFetch("ftp://thermal.example.com/v1/run")).rejects.toThrow(/must use https:\/\//i);
});

test("hosted reviews open only the selected card at the active sign-in, firm and revision", async () => {
  const row = { title: "Stair", firm: "East Studio", summary: "Check the landing.", revision: 0 };
  const cards = [{ ...row, detailKey: "first" }, { ...row, detailKey: "second" }];
  const sheet = { name: "Stair plan", width: 1000, height: 600 };
  const mark = { shape: "rect" as const, x1: 240, y1: 100, x2: 760, y2: 300 };
  const chosen = { detailKey: "second", revision: 0, version: "active" };
  let comparison: import("../src/model-reviews").ReviewDetail["comparison"];
  let version = chosen.version;
  let during: (() => Promise<unknown>) | undefined;
  const calls: string[] = [];
  const reviews: ModelReviewProvider = async () => cards;
  reviews.context = async () => ({ version, selected: "east", choices: [{ key: "east", name: "East Studio" }] });
  await start({}, undefined, { editor: true, reviews });
  const cookie = await signUp("detail-reader@example.test");
  const model = await makeModel(cookie, "Stair");
  const user = (await app!.db.userByEmail("detail-reader@example.test"))!.id;
  const read = (body: unknown = chosen, query = "") => fetch(base + "/api/hosted/models/" + model + "/reviews/detail" + query, {
    method: "POST", headers: { cookie, origin: base, "content-type": "application/json", "x-review-user": user },
    body: JSON.stringify(body),
  });
  expect((await read()).status).toBe(404);
  expect(await (await reviewsFor(model, cookie, user)).json()).toMatchObject({ reviews: [row, row] });
  expect(await (await reviewsFor(model, cookie, user)).text()).not.toContain("detailKey");
  reviews.detail = async (target, contextVersion, detailKey) => {
    calls.push(detailKey);
    expect(target).toMatchObject({ userId: user, modelId: model, branch: null, revision: 0 });
    expect(contextVersion).toEqual(chosen.version);
    await during?.();
    return { detailKey, revision: target.revision, sheet: { ...sheet, url: "discard" }, markups: [{ ...mark, extra: "discard" }], ...(comparison && { comparison }) };
  };
  expect(await (await reviewsFor(model, cookie, user)).json()).toMatchObject({ reviews: cards });
  expect((await read({ ...chosen, userId: user })).status).toBe(400);
  expect((await read(chosen, "?branch=missing")).status).toBe(404);
  for (const stale of [{ version: "old" }, { revision: 1 }, { detailKey: "absent" }]) {
    expect((await read({ ...chosen, ...stale })).status).toBe(409);
  }
  expect(calls).toEqual([]);
  const result = await read();
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ context: expect.anything(), reviews: [cards[1]], detail: { detailKey: "second", revision: 0, sheet, markups: [mark] } });
  expect(calls).toEqual(["second"]);
  comparison = { title: "Equipment option", summary: "Selected proposed geometry", changes: [{ id: "new-part", label: "New unit",
    rationale: "Check access", after: { kind: "part", typeId: "private-type-must-not-leak", levelId: "level-1",
      position: { x: 1, y: 2 }, offsetMm: 0, rotationDeg: 0, mark: "Unit", values: {},
      partition: { level: "Level 1", zone: "Z1", discipline: "mechanical" } } }] };
  const hiddenCatalog = await read();
  expect(hiddenCatalog.status).toBe(409);
  expect(await hiddenCatalog.text()).not.toMatch(/private-type-must-not-leak|new-part|Equipment option/);
  comparison = undefined;
  expect((await read()).status).toBe(200);

  during = async () => { throw new ReviewAccessDenied("provider detail"); };
  const denied = await read();
  expect(denied.status).toBe(403);
  expect(await denied.text()).not.toMatch(/provider detail|Stair plan/);
  during = async () => { version = "changed"; };
  expect((await read()).status).toBe(409);
  version = chosen.version;
  const key = await makeAgentKey(cookie);
  during = () => agentEdit(key, model, "detail-level");
  const advanced = await read();
  expect(advanced.status).toBe(409);
  expect(await advanced.text()).not.toContain(sheet.name);
}, 60_000);

test("hosted reviews preserve both watch receivers and abort their streams on shutdown", async () => {
  const card = { title: "Roof", firm: "East Studio", summary: "Check the parapet.", revision: 0, detailKey: "roof" };
  const listKey = "T".repeat(43);
  const reviews: ModelReviewProvider = async () => [card];
  reviews.context = async () => ({ selected: "east", version: "active", choices: [{ key: "east", name: card.firm }] });
  reviews.detail = async () => { throw new Error("Unexpected sheet read"); };
  const aborted = jest.fn();
  const stream = (key: string, signal: AbortSignal) => {
    signal.addEventListener("abort", () => aborted(key), { once: true });
    return new Response(new ReadableStream<Uint8Array>({ start(c) { c.enqueue(Uint8Array.of(1)); } }),
      { headers: { "content-type": "application/octet-stream" } });
  };
  reviews.watch = async function (this: ModelReviewProvider, _target, _version, key, signal) {
    if (this !== reviews) throw new Error("Missing review provider");
    return stream(key, signal);
  };
  reviews.listWatch = {
    read: async () => ({ listKey, reviews: [card] }),
    async watch(_target, _version, key, signal) {
      if (this !== reviews.listWatch) throw new Error("Missing list provider");
      return stream(key, signal);
    },
  };
  await start({}, undefined, { editor: true, reviews });
  const cookie = await signUp("watch-reader@example.test");
  const modelId = await makeModel(cookie, "Roof");
  const userId = (await app!.db.userByEmail("watch-reader@example.test"))!.id;
  for (const key of [{ listKey }, { detailKey: card.detailKey }]) {
    const response = await fetch(base + "/api/hosted/models/" + modelId + "/reviews/watch", {
      method: "POST", headers: { cookie, origin: base, "content-type": "application/json", "x-review-user": userId },
      body: JSON.stringify({ ...key, version: "active", revision: 0 }),
    });
    expect(response.status).toBe(200);
    expect(await response.body!.getReader().read()).toEqual({ done: false, value: Uint8Array.of(1) });
  }
  expect(aborted).not.toHaveBeenCalled();
  await app!.close();
  expect(aborted).toHaveBeenCalledWith(listKey);
  expect(aborted).toHaveBeenCalledWith(card.detailKey);
}, 60_000);

test("hosted reviews require a live list reference and recheck the active firm after reading", async () => {
  const card = { title: "Roof", firm: "East Studio", summary: "Check the parapet.", revision: 0 };
  const listKey = "T".repeat(43);
  let version = "active", changed = false;
  const choices = [{ key: "east", name: "East Studio" }];
  const reviews: ModelReviewProvider = async () => { throw new Error("Unexpected summary fallback"); };
  reviews.listWatch = {
    read: async () => {
      if (changed) version = "new";
      return { listKey, reviews: [card] };
    },
    watch: async () => { throw new Error("Unexpected subscription"); },
  };
  await start({}, undefined, { editor: true, reviews });
  const cookie = await signUp("list-reader@example.test");
  const model = await makeModel(cookie, "Roof");
  const user = (await app!.db.userByEmail("list-reader@example.test"))!.id;
  expect((await reviewsFor(model, cookie, user)).status).toBe(503);
  reviews.context = async () => ({ choices, version, selected: "east" });
  reviews.watch = reviews.listWatch.watch;
  reviews.detail = async () => { throw new Error("Unexpected sheet read"); };
  const bootstrap = await reviewsFor(model, cookie, user);
  expect(await bootstrap.json()).toEqual({ reviews: [], listKey, revision: 0, watch: true, context: { version, selected: "east", choices } });
  const read = (key = listKey) => fetch(base + "/api/hosted/models/" + model + "/reviews/list", {
    method: "POST", headers: { cookie, origin: base, "content-type": "application/json", "x-review-user": user },
    body: JSON.stringify({ listKey: key, version: "active", revision: 0 }),
  });
  expect((await read("bad")).status).toBe(400);
  expect((await read("U".repeat(43))).status).toBe(409);
  expect(await (await read()).json()).toMatchObject({ reviews: [card], revision: 0, listKey });
  changed = true;
  const stale = await read();
  expect(stale.status).toBe(409);
  expect(await stale.text()).not.toContain(card.summary);
});

test("hosted reviews authorize an exact alternative only on an explicitly enabled live sheet", async () => {
  const chosen = { detailKey: "landing", revision: 0, version: "east" };
  const sheet = { name: "Stair plan", width: 800, height: 600 };
  const mark = { shape: "line" as const, x1: 240, y1: 100, x2: 760, y2: 100 };
  const proposal = { summary: "Raise the landing.", markups: [mark] };
  const confirmation = "K".repeat(43);
  const read = { ...chosen, method: "read" };
  const preview = { ...chosen, method: "preview", proposal };
  const submit = { ...chosen, method: "submit", proposal, confirmation };
  let version = chosen.version;
  let during: (() => Promise<unknown>) | undefined;
  const calls: unknown[] = [];
  let firm = "East Studio";
  const reviews: ModelReviewProvider = async () => [{ title: "Landing", firm, summary: "Check this.", revision: 0, detailKey: chosen.detailKey }];
  reviews.context = async () => ({ version, selected: "east", choices: [{ key: "east", name: "East Studio" }] });
  reviews.detail = async () => {
    await during?.();
    return { ...chosen, sheet, markups: [mark] };
  };
  await start({}, undefined, { editor: true, reviews });
  const cookie = await signUp("response@example.test");
  const modelId = await makeModel(cookie, "Stair");
  const userId = (await app!.db.userByEmail("response@example.test"))!.id;
  const [session] = await app!.db.sessionsOf(userId);
  const target = { userId, sessionId: session!.id, modelId, revision: 0, branch: null };
  const url = base + "/api/hosted/models/" + modelId + "/reviews/";
  const headers = { cookie, origin: base, "content-type": "application/json", "x-review-user": userId, "x-review-session-id": "spoof" };
  const send = (body: unknown, path = "alternative", extra = {}) => fetch(url + path, {
    method: "POST", headers: { ...headers, ...extra }, body: JSON.stringify(body),
  });
  expect((await send(read)).status).toBe(404);
  reviews.alternative = async (subject, input) => {
    calls.push([subject, input]);
    if (input.method === "preview") return { proposal, confirmation, secret: "omit" };
    return { alternative: input.method === "submit" ? proposal : null, secret: "omit" };
  };
  expect((await send(read)).status).toBe(404);
  expect(await (await send(chosen, "detail")).json()).not.toHaveProperty("alternatives");
  reviews.watch = async () => { throw new Error("Unexpected subscription"); };
  firm = "West Studio";
  expect((await send(submit)).status).toBe(409);
  expect(await (await send(chosen, "detail")).json()).not.toHaveProperty("alternatives");
  firm = "East Studio";
  expect(await (await send(chosen, "detail")).json()).toMatchObject({ alternatives: true });
  expect(await (await reviewsFor(modelId, cookie, userId)).json()).not.toHaveProperty("alternatives");
  expect((await fetch(url + "alternative", { headers })).status).toBe(405);
  expect((await send(read, "alternative", { origin: "https://other.test" })).status).toBe(403);
  expect((await send(read, "alternative", { "x-review-user": "other" })).status).toBe(403);
  expect((await send(read, "alternative?branch=other")).status).toBe(404);
  for (const stale of [{ version: "old" }, { revision: 1 }, { detailKey: "absent" }]) {
    expect((await send({ ...submit, ...stale })).status).toBe(409);
  }
  for (const invalid of [
    { ...read, userId }, { ...read, proposal }, { ...preview, confirmation }, { ...submit, confirmation: "bad" },
    { ...submit, proposal: { ...proposal, summary: "test\u202e" } }, { ...preview, proposal: { ...proposal, id: "hidden" } },
    ...[[], Array(33).fill(mark), [{ ...mark, x2: 801 }], [{ ...mark, shape: "rect" }], [{ ...mark, token: "bad" }]]
      .map(markups => ({ ...submit, proposal: { ...proposal, markups } })),
  ]) expect((await send(invalid)).status).toBe(400);
  during = async () => { version = "changed"; };
  expect((await send(submit)).status).toBe(409);
  during = undefined;
  version = chosen.version;
  expect(calls).toEqual([]);
  expect(await (await send(read)).json()).toEqual({ alternative: null });
  expect(await (await send(preview)).json()).toEqual({ proposal, confirmation });
  const saved = await send(submit);
  expect(saved.headers.get("cache-control")).toBe("no-store");
  expect(await saved.json()).toEqual({ alternative: proposal });
  expect(calls).toEqual([read, preview, submit].map(input => [target, input]));
  reviews.alternative = async () => ({ alternative: { ...proposal, summary: "Changed" } });
  expect((await send(submit)).status).toBe(409);
  reviews.alternative = async () => ({ alternative: null });
  expect((await send(submit)).status).toBe(503);
  reviews.alternative = async () => { throw new ReviewAccessDenied("private"); };
  const denied = await send(read);
  expect(denied.status).toBe(403);
  expect(await denied.text()).not.toContain("private");
  reviews.alternative = async () => { version = "changed"; return { alternative: proposal }; };
  const stale = await send(read);
  expect(stale.status).toBe(409);
  expect(await stale.text()).not.toContain(proposal.summary);
  version = chosen.version;
  during = () => post("/logout", {}, cookie);
  expect((await send(submit)).status).toBe(401);
  expect(version).toBe(chosen.version);
}, 60_000);

test("hosted reviews can recheck access before committing a deferred alternative", async () => {
  const sheet = { name: "Floor plan", width: 800, height: 600 };
  const mark = { shape: "line" as const, x1: 100, y1: 100, x2: 500, y2: 100 };
  const proposal = { summary: "Move the landing.", markups: [mark] };
  const chosen = { detailKey: "landing", revision: 0, version: "east" };
  const firm = "East Studio";
  const reviews: ModelReviewProvider = async () => [{ title: "Landing", firm, summary: "Check this.", revision: 0, detailKey: chosen.detailKey }];
  reviews.context = async () => ({ version: chosen.version, selected: "east", choices: [{ key: "east", name: firm }] });
  reviews.detail = async () => ({ ...chosen, sheet, markups: [mark] });
  reviews.watch = async () => { throw new Error("Unexpected subscription"); };
  let beforeCommit: () => Promise<unknown> = async () => {};
  const checks: boolean[] = [];
  let writes = 0;
  reviews.alternative = async (_target, _input, current) => {
    checks.push(await current());
    await beforeCommit();
    const allowed = await current();
    checks.push(allowed);
    if (!allowed) throw new ReviewAccessDenied();
    writes++;
    return { alternative: proposal };
  };
  await start({}, undefined, { editor: true, reviews });
  const owner = await signUp("owner@example.test");
  const viewer = await signUp("viewer@example.test");
  const modelId = await makeModel(owner, "Landing");
  const ownerId = (await app!.db.userByEmail("owner@example.test"))!.id;
  const viewerId = (await app!.db.userByEmail("viewer@example.test"))!.id;
  const share = () => app!.db.share({ modelId, userId: viewerId, role: "view", invitedBy: ownerId });
  const submit = (cookie: string, userId: string) => fetch(base + "/api/hosted/models/" + modelId + "/reviews/alternative", {
    method: "POST", headers: { cookie, origin: base, "content-type": "application/json", "x-review-user": userId },
    body: JSON.stringify({ ...chosen, method: "submit", proposal, confirmation: "K".repeat(43) }),
  });
  expect(await share()).toBe(true);
  expect((await submit(viewer, viewerId)).status).toBe(200);
  beforeCommit = () => app!.db.unshare(modelId, viewerId, ownerId);
  expect((await submit(viewer, viewerId)).status).toBe(403);
  expect(await share()).toBe(true);
  beforeCommit = () => post("/logout", {}, viewer);
  expect((await submit(viewer, viewerId)).status).toBe(403);
  const key = await makeAgentKey(owner);
  beforeCommit = () => agentEdit(key, modelId, "new-level");
  expect((await submit(owner, ownerId)).status).toBe(403);
  expect((await app!.models.head(modelId)).revision).toBe(1);
  expect(checks).toEqual([true, true, true, false, true, false, true, false]);
  expect(writes).toBe(1);
}, 60_000);

test("hosted reviews publish the exact recorded choice independently of recipient access", async () => {
  const choice = { key: "R".repeat(43), project: "Civic hall", title: "Stair", revision: 0, summary: "Raise the landing." };
  const detail = {
    detailKey: choice.key, revision: 0, sheet: { name: "Stair", width: 800, height: 600 },
    markups: [{ shape: "rect" as const, x1: 10, y1: 20, x2: 500, y2: 300 }],
  };
  const audience = [{ name: "West Studio", invited: true }];
  const confirmation = "P".repeat(43);
  const list = { method: "list", version: "east" };
  const preview = { ...list, method: "preview", key: choice.key, revision: 0 };
  const publish = { ...preview, method: "publish", confirmation };
  const calls: unknown[] = [];
  let reads = 0;
  let recipient = false;
  let selected: string | null = null;
  let version = list.version;
  let displayedFirm = "Atelier du Carré";
  const reviews: ModelReviewProvider = async () => {
    reads++;
    if (!recipient) throw new ReviewAccessDenied();
    return [];
  };
  reviews.context = async (_target, selection) => {
    if (selection) selected = selection.key;
    return { version, selected, choices: [{ key: "east", name: displayedFirm }] };
  };
  await start({}, undefined, { editor: true, reviews });
  const owner = await signUp("review-author@example.test");
  const viewer = await signUp("review-publisher@example.test");
  const modelId = await makeModel(owner, "Civic hall");
  const ownerId = (await app!.db.userByEmail("review-author@example.test"))!.id;
  const userId = (await app!.db.userByEmail("review-publisher@example.test"))!.id;
  const url = base + "/api/hosted/models/" + modelId + "/reviews";
  const headers = { cookie: viewer, origin: base, "content-type": "application/json", "x-review-user": userId };
  const firm = encodeURIComponent(displayedFirm);
  const send = (body: unknown, path = "/publication", extra = {}) => fetch(url + path, {
    method: "POST", headers: { ...headers, "x-review-firm": firm, ...extra }, body: JSON.stringify(body),
  });
  expect((await send(list)).status).toBe(404);
  let beforeCommit: () => Promise<unknown> = async () => {};
  let writes = 0;
  reviews.publication = async (target, input, current) => {
    calls.push([target, input]);
    if (input.method === "list") return { choices: [{ ...choice, privateNote: "omit" }] };
    if (input.method === "preview") return { choice, detail, confirmation, audience, privateNote: "omit" };
    await beforeCommit();
    if (!await current()) throw new ReviewAccessDenied();
    writes++;
    return { published: true, privateNote: "omit" };
  };
  expect((await send(list)).status).toBe(404);
  expect(await app!.db.share({ modelId, userId, role: "view", invitedBy: ownerId })).toBe(true);
  expect((await send(list)).status).toBe(409);
  expect(await (await reviewsFor(modelId, viewer, userId)).json()).not.toHaveProperty("publication");
  const chosen = await send({ key: "east", version }, "");
  expect(chosen.status).toBe(403);
  expect(await chosen.json()).toMatchObject({ publication: true, context: { selected: "east" } });
  recipient = true;
  expect(await (await reviewsFor(modelId, viewer, userId)).json()).toMatchObject({ publication: true, reviews: [] });
  recipient = false;
  expect((await fetch(url + "/publication", { headers })).status).toBe(405);
  expect((await send(list, "/publication", { cookie: "" })).status).toBe(401);
  expect((await send(list, "/publication", { "x-review-user": ownerId })).status).toBe(403);
  expect((await send(list, "/publication", { origin: "https://other.test" })).status).toBe(403);
  expect((await send(list, "/publication?branch=other")).status).toBe(404);
  for (const invalid of [{ ...list, userId }, { ...preview, key: "bad" }, { ...publish, confirmation: "bad" },
    { ...publish, audience }, { ...preview, confirmation }, { ...publish, method: "submit" }]) {
    expect((await send(invalid)).status).toBe(400);
  }
  expect((await send({ ...publish, version: "other" })).status).toBe(409);
  expect((await send({ ...preview, revision: 1 })).status).toBe(409);
  expect((await fetch(url + "/publication", { method: "POST", headers, body: JSON.stringify(list) })).status).toBe(409);
  displayedFirm = "Renamed Studio";
  for (const request of [list, preview, publish]) expect((await send(request)).status).toBe(409);
  displayedFirm = decodeURIComponent(firm);
  expect(calls).toEqual([]);
  expect(await (await send(list)).json()).toEqual({ choices: [choice] });
  expect(await (await send(preview)).json()).toEqual({ choice, detail, audience, confirmation });
  const saved = await send(publish);
  expect(saved.headers.get("cache-control")).toBe("no-store");
  expect(await saved.json()).toEqual({ published: true });
  const [session] = await app!.db.sessionsOf(userId);
  const target = { userId, sessionId: session!.id, modelId, revision: 0, branch: null };
  expect(calls).toEqual([list, preview, publish].map(input => [target, input]));
  expect(reads).toBe(2);
  beforeCommit = () => app!.db.unshare(modelId, userId, ownerId);
  expect((await send(publish)).status).toBe(403);
  expect(calls).toHaveLength(4);
  expect(writes).toBe(1);
  expect(await app!.db.share({ modelId, userId, role: "view", invitedBy: ownerId })).toBe(true);
  reviews.publication = async () => ({ choices: [{ ...choice, revision: 1 }] });
  expect((await send(list)).status).toBe(409);
  const comparison: import("../src/model-reviews").ReviewDetail["comparison"] = {
    title: "Equipment option", summary: "Selected proposed geometry", changes: [{ id: "new-part", label: "New unit",
      rationale: "Check access", after: { kind: "part", typeId: "private-type-must-not-leak", levelId: "level-1",
        position: { x: 1, y: 2 }, offsetMm: 0, rotationDeg: 0, mark: "Unit", values: {},
        partition: { level: "Level 1", zone: "Z1", discipline: "mechanical" } } }],
  };
  reviews.publication = async () => ({ choice, detail: { ...detail, comparison }, audience, confirmation });
  const withheld = await send(preview);
  expect(withheld.status).toBe(409);
  const withheldBody = await withheld.text();
  expect(withheldBody).not.toMatch(/private-type-must-not-leak|new-part|Equipment option/);
  expect(withheldBody).not.toContain(confirmation);
  reviews.publication = async () => ({ choice, detail: { ...detail, revision: 1 }, audience, confirmation });
  expect((await send(preview)).status).toBe(409);
  reviews.publication = async () => ({ choice, detail, audience: [...audience, { name: " WEST  studio ", invited: false }], confirmation });
  expect((await send(preview)).status).toBe(503);
  reviews.publication = async () => ({ choices: [{ ...choice, project: userId }] });
  expect((await send(list)).status).toBe(503);
  reviews.publication = async () => ({ choice, detail: { ...detail, comparison: {
    title: "Hidden catalog option", summary: "Must remain unavailable.", changes: [{ id: "private-part", label: "Unit",
      rationale: "Review access", after: { kind: "part", typeId: "private-type", levelId: "private-level",
        position: { x: 1, y: 2 }, offsetMm: 0, rotationDeg: 0, mark: "Unit", values: {} } }],
  } }, audience, confirmation });
  const privateContext = await send({ ...preview, previewComparison: true });
  expect(privateContext.status).toBe(409);
  expect(await privateContext.text()).not.toMatch(/private-part|private-type|private-level|Hidden catalog/);
  reviews.publication = async () => { version = "changed"; return { choices: [choice] }; };
  const stale = await send(list);
  expect(stale.status).toBe(409);
  expect(await stale.text()).not.toContain(choice.summary);
}, 60_000);

test("part preview requires the signed-in editor and gives the sealed runner an empty model", async () => {
  const run = jest.fn(async () => ({
    ok: false as const, code: "script_error" as const, ms: 1, message: "Provide a length",
    manifest: { kind: "part" as const, parameters: { length: { type: "number" as const, label: "Length" } }, reads: {}, presets: [] },
  }));
  await start({}, undefined, { scripts: { sealed: true, where: "test", availability: async () => ({ ok: true }), run } });
  const cookie = await signUp("part-designer@example.test");
  const user = (await app!.db.userByEmail("part-designer@example.test"))!.id;
  const source = "export default defineScript({ kind: 'part', run() {} })";
  const send = (body: unknown, headers: Record<string, string> = {}) => fetch(base + "/api/part-preview", {
    method: "POST", headers: { cookie, origin: base, "content-type": "application/json", "x-part-user": user, ...headers },
    body: JSON.stringify(body), redirect: "manual",
  });
  expect((await send({ source }, { cookie: "" })).status).toBe(401);
  expect((await send({ source }, { origin: "https://foreign.example" })).status).toBe(403);
  expect((await send({ source }, { "x-part-user": "different" })).status).toBe(403);
  expect((await send({ source }, { "content-type": "text/plain" })).status).toBe(415);
  expect((await send({ source, slice: { modelId: "other" } })).status).toBe(400);
  expect((await send({ source: "import fs from 'node:fs'" })).status).toBe(400);
  expect(run).not.toHaveBeenCalled();
  const response = await send({ source });
  expect(response.status).toBe(422);
  expect(await response.json()).toMatchObject({ error: "Provide a length", parameters: { length: { label: "Length" } } });
  expect(run).toHaveBeenCalledWith(user, expect.objectContaining({
    source, scriptHash: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
    slice: expect.objectContaining({ revision: 0, elements: {}, connections: [], features: [], selection: [], reads: {} }),
  }));
});

test("part preview refuses an unsealed script host even for its signed-in user", async () => {
  const run = jest.fn();
  await start({}, undefined, { scripts: { where: "test", availability: async () => ({ ok: true }), run } });
  const cookie = await signUp("local-part@example.test");
  const user = (await app!.db.userByEmail("local-part@example.test"))!.id;
  const response = await fetch(base + "/api/part-preview", {
    method: "POST", headers: { cookie, origin: base, "content-type": "application/json", "x-part-user": user },
    body: JSON.stringify({ source: "export default defineScript({})" }),
  });
  expect(response.status).toBe(503);
  expect(run).not.toHaveBeenCalled();
});

test("private merge review follows current source grants, requires the browser account and never trusts a landing report", async () => {
  await start();
  const owner = await signUp("lead@example.test", "Lead");
  const author = await signUp("editor@example.test", "Editor");
  const projectId = await makeModel(owner, "Private review");
  await shareByInvitation(base, dataDir, { owner, recipient: author, modelId: projectId, email: "editor@example.test", role: "edit" });
  const lead = (await app!.db.userByEmail("lead@example.test"))!;
  const editor = (await app!.db.userByEmail("editor@example.test"))!;
  const person = { id: editor.id, kind: "human" as const, name: editor.display_name };
  const address = base.replace(/^http/, "ws") + "/sync";
  const sessions: AgentSession[] = [];
  async function connect(modelId: string) {
    const session = await AgentSession.open({
      modelId, actor: person, url: address, token: "local",
      socketFactory: (url, handles) => {
        const ws = new WebSocket(url, { headers: { cookie: author, origin: base } });
        ws.on("open", handles.onOpen);
        ws.on("message", data => handles.onMessage(data.toString()));
        ws.on("close", (_code, reason) => handles.onClose(reason.toString()));
        ws.on("error", error => handles.onClose(error.message));
        return ws;
      },
    });
    sessions.push(session);
    return session;
  }
  function call(cookie: string, request: unknown, userId = cookie === owner ? lead.id : editor.id) {
    return fetch(base + "/api/hosted/merges", {
      method: "POST", headers: { cookie, origin: base, "content-type": "application/json", "x-merge-user": userId },
      body: JSON.stringify({ projectId, request }),
    });
  }
  try {
    const main = await connect(projectId);
    const source = await main.lineageRequest({ type: "lineage_create", name: "Private study", role: "private_option" });
    if (source.type !== "lineage_saved") throw new Error("Missing private copy");
    const branchId = source.lineage.id;
    const modelId = `${projectId}~${branchId}`;
    const branch = await connect(modelId);
    expect(await branch.edit({ type: "create_level", levelId: "study", name: "Study", elevationMm: 3600 },
      { idempotencyKey: "new-study" })).toMatchObject({ status: "saved" });
    const result = await branch.mergeRequest({ type: "merge_preview" });
    if (result.type !== "merge_preview_result") throw new Error(JSON.stringify(result));
    const { branchName, baseRevision, branchHead, mainHead, parts } = result.preview;
    const digests = parts.map(part => part.deltaDigest);
    const body = { branchId, branchName, baseRevision, branchHead, mainHead, digests };
    expect((await call(author, { action: "propose", body: { ...body, digests: ["0".repeat(64)] } })).status).toBe(409);
    const response = await call(author, { action: "propose", body });
    expect(response.status).toBe(200);
    const { id: proposalId } = await response.json() as { id: string };
    const decision = { action: "decide", proposalId, input: { responsibilityId: null, decision: "approved", branchHead, deltaDigest: digests[0] } };
    expect((await call(owner, { action: "list" })).status).toBe(200);
    expect(await (await call(owner, { action: "list" })).json()).toMatchObject({ proposals: [] });
    expect((await call(owner, decision)).status).toBe(404);
    expect((await call(author, decision, lead.id)).status).toBe(403);
    expect((await call(author, { action: "record", proposalId, input: { allLanded: true, digests } })).status).toBe(409);
    const grant = { copyId: branchId, creatorId: editor.id, userId: lead.id };
    expect(await app!.models.changeCopyShare(projectId, { ...grant, capability: "read" })).toBe(true);
    expect((await call(owner, decision)).status).toBe(200);
    const key = await makeAgentKey(author);
    const agent = await AgentSession.open({
      url: address + "?key=" + key, token: "local", modelId, actor: agentActor("local-user", "check", "Test agent"),
      socketFactory: builtinWebSocketFactory(),
    });
    sessions.push(agent);
    const apply = { type: "merge_apply" as const, proposalId };
    expect(await agent.mergeRequest(apply)).toMatchObject({ type: "merge_refused" });
    expect(await app!.models.changeCopyShare(projectId, { ...grant, capability: null })).toBe(true);
    expect(await branch.mergeRequest(apply)).toMatchObject({ type: "merge_apply_result", landed: [], allLanded: false });
    expect(await (await call(owner, { action: "list" })).json()).toMatchObject({ proposals: [] });
    expect((await app!.models.head(projectId)).revision).toBe(0);
  } finally {
    sessions.forEach(session => session.close());
  }
}, 60_000);
