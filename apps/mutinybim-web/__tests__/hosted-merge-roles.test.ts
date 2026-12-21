/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pullRuleFor, type PullRule } from "@permitzip/bim-kernel";
import { AgentSession, type PullRequestAction, type PullRequestResult } from "@permitzip/bim-sync";
import WebSocket from "ws";
import { createApp } from "../src/app";
import { digest, randomToken } from "../src/secrets";

test.each(["owner", "admin"])("a destination can allow a signed-in %s to land a peer's reviewed changes", async role => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "merge-roles-"));
  const config = {
    port: 0, host: "127.0.0.1", origin: "http://127.0.0.1:0", dataDir: dir, modelLimit: 2,
    signupOpen: false, providers: [], quote: null, secure: false, scripts: { mode: "off" as const },
  };
  const app = createApp(config, { editor: false, linkKeys: null, mailer: null });
  const projectId = "m-merge-roles";
  async function signIn(displayName: string) {
    const id = randomUUID();
    const token = randomToken();
    await app.db.createUser({ id, displayName, email: displayName + "@example.test", passwordHash: null });
    await app.db.createSession(digest(token), id, new Date(Date.now() + 120_000), "password");
    return { id, cookie: "mutinybim_session=" + token };
  }
  type User = Awaited<ReturnType<typeof signIn>>;
  async function post(user: User, request: unknown, status = 200) {
    const origin = config.origin;
    const response = await fetch(origin + "/api/hosted/merges", {
      method: "POST", headers: { cookie: user.cookie, origin, "content-type": "application/json", "x-merge-user": user.id },
      body: JSON.stringify({ projectId, request }),
    });
    const body = await response.json();
    expect(response.status).toBe(status);
    return body;
  }
  async function send(user: User, request: PullRequestAction): Promise<PullRequestResult> {
    return post(user, request);
  }
  try {
    await app.listen();
    const address = app.server.address();
    if (!address || typeof address === "string") throw new Error("Missing test HTTP port");
    config.origin = "http://127.0.0.1:" + address.port;
    const owner = await signIn("owner");
    const author = await signIn("author");
    const admin = await signIn("admin");
    const reviewer = await signIn("reviewer");
    const merger = role === "owner" ? owner : admin;
    await app.db.createModel({ id: projectId, ownerId: owner.id, name: "Sample" });
    const share = (user: User, access: "edit" | "view") =>
      app.db.share({ modelId: projectId, userId: user.id, role: access, invitedBy: owner.id });
    await share(author, "edit");
    await share(admin, "edit");
    await share(reviewer, "edit");
    await app.models.create(projectId, "blank");
    const host = await app.models.host(projectId);
    const fork = { baseModelId: projectId, baseRevision: 0, createdBy: author.id, name: "Level" };
    const parent = role === "admin" ? await host.registry.create({ ...fork, name: "Coordination" }) : null;
    const target = parent ? (await host.open(parent.modelId))! : host.main;
    const branch = parent ? await host.registry.createChild({ ...fork, parent }) : await host.registry.create(fork);
    const source = (await host.open(branch.modelId))!;
    const edit = await source.sequencer.submit({
      idempotencyKey: randomUUID(), baseRevision: 0, actor: { id: author.id, kind: "human", name: "author" },
      command: { type: "create_level", levelId: "roof", name: "Roof", elevationMm: 5000 },
    });
    expect(edit.status).toBe("committed");
    const created = (await send(author, { action: "pullCreate", branchId: branch.branchId, title: "Roof level",
      body: "", draft: false, reviewerIds: [], branchHead: 1, mainHead: 0 })).pull!;
    const { id, proposalId, branchId, targetId, branchHead, mainHead } = created;
    expect(targetId).toBe(parent?.branchId ?? null);
    const read = async (user: User) => (await send(user, { action: "pullGet", id })).pull!;
    const pin = (version: number) => ({ action: "landReview", id, proposalId, branchId, targetId, branchHead, mainHead, version });
    const plain = pullRuleFor(undefined, null);
    const grant = role === "owner" ? { allowOwnerMerge: true } : { mergeAdminIds: [admin.id] };
    const protect = (version: number, rule: PullRule) => ({ action: "pullRules" as const,
      rules: { version, defaults: plain, branches: { [targetId ?? "main"]: rule } } });
    const rule = { ...plain, ...grant, reviewerIds: [reviewer.id], requireChecks: true, blockDirectEdits: true };
    await post(merger, pin(created.version), 404);
    await post(admin, protect(0, rule), 403);
    await post(owner, protect(0, { ...rule, mergeAdminIds: [randomUUID()] }), 400);
    await post(owner, protect(0, { ...plain, mergeAdminIds: [owner.id] }), 400);
    await send(owner, protect(0, rule));
    const approve = (user: User, version: number) => send(user, { action: "pullReview", id, version, decision: "approved" });
    const checked = (await approve(reviewer, created.version)).pull!;
    expect((await read(merger)).canMerge).toBe(false);
    await post(merger, pin(checked.version), 409);
    const approved = (await approve(owner, checked.version)).pull!;
    const land = pin(approved.version);
    expect(await read(merger)).toMatchObject({ canMerge: true, blockers: [] });
    expect((await read(author)).canMerge).toBe(true);
    const detail = await send(reviewer, { action: "pullGet", id });
    expect(detail.rules).toBeUndefined();
    expect(detail.pull?.canMerge).toBe(false);
    expect(detail.pull?.mergePolicy).toEqual({ allowOwnerMerge: role === "owner", hasMergeAdmins: role === "admin" });
    await post(reviewer, land, 404);
    await post(role === "owner" ? admin : owner, land, 404);
    await post(merger, pin(checked.version), 409);
    await post(merger, { ...land, mainHead: 1 }, 409);
    await share(reviewer, "view");
    expect((await read(merger)).canMerge).toBe(false);
    await post(merger, land, 409);
    await share(reviewer, "edit");

    // The delegated action must pin the reviewed revisions, even from an open source tab.
    const session = await AgentSession.open({
      modelId: branch.modelId, actor: { id: merger.id, name: role, kind: "human" },
      url: config.origin.replace(/^http/, "ws") + "/sync", token: "local",
      socketFactory: (url, handles) => {
        const ws = new WebSocket(url, { headers: { cookie: merger.cookie, origin: config.origin } });
        ws.on("open", handles.onOpen);
        ws.on("message", data => handles.onMessage(data.toString()));
        ws.on("close", (_code, reason) => handles.onClose(reason.toString()));
        ws.on("error", error => handles.onClose(error.message));
        return ws;
      },
    });
    try {
      expect(await session.mergeRequest({ type: "merge_apply", proposalId })).toMatchObject({ type: "merge_refused" });
    } finally { session.close(); }

    // A stale tab confers no rights. A grant on the default cannot override a named destination.
    await send(owner, { action: "pullRules", rules: { version: 1, defaults: rule, branches: { [targetId ?? "main"]: plain } } });
    expect((await read(merger)).canMerge).toBe(false);
    await post(merger, land, 404);
    await send(owner, protect(2, rule));
    if (role === "admin") {
      await share(admin, "view");
      await post(admin, land, 404);
      await share(admin, "edit");
    }
    await share(author, "view");
    expect((await read(merger)).canMerge).toBe(false);
    await post(merger, land, 404);
    await share(author, "edit");
    expect((await target.sequencer.head()).revision).toBe(0);
    expect(host.registry.stateOf(branch.modelId)).toBe("open");

    const actors: string[] = [];
    const stop = target.sequencer.onCommit(change => actors.push(change.actor.id));
    try {
      expect(await post(merger, land)).toMatchObject({ viewerId: merger.id, allLanded: true });
    } finally { stop(); }
    expect(actors).toEqual([merger.id]);
    expect((await target.sequencer.head()).elements.roof).toBeDefined();
    if (parent) expect((await host.main.sequencer.head()).revision).toBe(0);
    expect(host.registry.stateOf(branch.modelId)).toBe("merged");
    const history = await read(author);
    expect(history).toMatchObject({ id, proposalId, status: "merged", author: { id: author.id }, canMerge: false });
    expect(history.events.at(-1)).toMatchObject({ kind: "merged", author: { id: merger.id } });
    await post(merger, land, 404);
    expect((await target.sequencer.head()).revision).toBe(1);
    const saved = JSON.parse(await readFile(path.join(dir, "models", projectId + ".json"), "utf8"));
    expect(saved.mergeRecords.reviews).toMatchObject([{
      proposedBy: author.id, receipts: [{ proposalId, proposedBy: author.id, mergedBy: merger.id, allLanded: true }],
    }]);
  } finally {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);
