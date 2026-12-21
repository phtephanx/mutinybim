/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pullRuleFor } from "@permitzip/bim-kernel";
import { SyncClient, type PullRequestAction } from "@permitzip/bim-sync";
import { openDb } from "../src/db";
import { mergeLogin, mergeRequest } from "../src/hosted-merges";
import { ModelStore } from "../src/models";

test("a protected branch receives a peer's changes only through a reviewed child and leaves Main untouched", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nested-review-"));
  const db = openDb(path.join(dir, "records.sqlite"));
  const store = new ModelStore(dir, undefined, undefined, db);
  const projectId = "m-nested-review";
  async function signIn(displayName: string) {
    const userId = randomUUID();
    const tokenHash = randomUUID();
    await db.createUser({ id: userId, displayName, email: displayName + "@example.test", passwordHash: null });
    await db.createSession(tokenHash, userId, new Date(Date.now() + 120_000), "password");
    return { userId, tokenHash };
  }
  let disconnect: (() => void) | undefined;
  try {
    const owner = await signIn("Bryn");
    const reviewer = await signIn("Cameron");
    await db.createModel({ id: projectId, ownerId: owner.userId, name: "Civic Center" });
    await db.share({ modelId: projectId, userId: reviewer.userId, role: "edit", invitedBy: owner.userId });
    await store.create(projectId, "blank");
    const host = await store.host(projectId);
    const book = (await store.mergesFor(projectId))!;
    const send = async (request: PullRequestAction, login = owner) => {
      const result = await book.handle(login, mergeRequest.parse({ projectId, request }).request);
      if (!("pulls" in result)) throw new Error("Missing pull request response");
      return result;
    };
    const fork = { baseModelId: projectId, createdBy: owner.userId, baseRevision: 0 };
    const parent = await host.registry.create({ ...fork, name: "Coordination" });
    const peer = await host.registry.create({ ...fork, name: "Levels" });
    const child = await host.registry.createChild({ ...fork, parent, name: "Review levels" });
    const actor = { id: owner.userId, kind: "human" as const, name: "Bryn" };
    const source = (await host.open(peer.modelId))!;
    const staging = (await host.open(child.modelId))!;
    const target = (await host.open(parent.modelId))!;
    const defaults = pullRuleFor(undefined, null);
    const protectedRule = { ...defaults, reviewerIds: [reviewer.userId], blockDirectEdits: true };
    await send({ action: "pullRules", rules: { version: 0, defaults, branches: { [parent.branchId]: protectedRule } } });
    const edit = await source.sequencer.submit({
      idempotencyKey: randomUUID(), baseRevision: 0, actor,
      command: { type: "create_level", levelId: "roof", name: "Roof", elevationMm: 6000 },
    });
    expect(edit.status).toBe("committed");

    const pending: Promise<void>[] = [];
    const conn = { id: "nested-review", send: (data: string) => client.receive(data) };
    const client: SyncClient = new SyncClient({
      send: data => { pending.push(mergeLogin.run(owner, () => staging.hub.handle(conn, data))); },
      close: () => staging.hub.leave(conn),
    }, actor, {}, 60_000, { modelId: child.modelId, clientSessionId: "review", meter: null });
    staging.hub.join(conn, { actorId: actor.id, actorKind: actor.kind, canWrite: true });
    disconnect = () => client.dispose();
    client.opened();
    await Promise.all(pending);
    expect(await client.request({ type: "branch_rebase", onto: "main" })).toMatchObject({ type: "request_refused" });
    const fromPeer = { type: "branch_merge_into" as const, source: peer.branchId, expect: { sourceHead: 1, targetHead: 0 } };
    expect(await client.request({ ...fromPeer, target: parent.branchId })).toMatchObject({ type: "request_refused", reason: expect.stringContaining("disabled") });
    expect(await client.request({ ...fromPeer, target: child.branchId, preview: true })).toMatchObject({ status: "preview" });
    expect(await client.request({ ...fromPeer, target: child.branchId })).toMatchObject({ status: "merged" });
    const { pull } = await send({
      action: "pullCreate", branchId: child.branchId, title: "Review roof level", body: "", draft: false,
      branchHead: 1, mainHead: 0, reviewerIds: [],
    });
    if (!pull) throw new Error("Missing pull request");
    expect(pull).toMatchObject({ targetId: parent.branchId, targetName: parent.name, canMerge: false });
    const approve = { action: "pullReview" as const, decision: "approved" as const, id: pull.id };
    const first = await send({ ...approve, version: pull.version });
    const apply = () => client.mergeRequest({ type: "merge_apply", proposalId: pull.proposalId });
    expect(await apply()).toMatchObject({ type: "merge_refused" });
    expect((await target.sequencer.head()).revision).toBe(0);
    await send({ ...approve, version: first.pull!.version }, reviewer);
    await db.unshare(projectId, reviewer.userId, owner.userId);
    // An unrelated edit cannot remove the requirement, even after this reviewer approved.
    await send({ action: "pullRules", rules: { version: 1, defaults: { ...defaults, requireResolved: true },
      branches: { [parent.branchId]: protectedRule } } });
    expect((await send({ action: "pullGet", id: pull.id })).pull?.blockers).toContain("A required reviewer cannot independently review these changes.");
    expect(await apply()).toMatchObject({ type: "merge_refused" });
    expect((await target.sequencer.head()).revision).toBe(0);
    await db.share({ modelId: projectId, userId: reviewer.userId, role: "edit", invitedBy: owner.userId });
    expect(await apply()).toMatchObject({ type: "merge_apply_result", allLanded: true });
    expect((await target.sequencer.head()).elements.roof).toBeDefined();
    expect((await host.main.sequencer.head()).revision).toBe(0);
    expect(host.registry.stateOf(child.modelId)).toBe("merged");
    expect(host.registry.stateOf(peer.modelId)).toBe("open");
    await host.registry.close(parent.modelId);
    const history = await send({ action: "pullGet", id: pull.id });
    expect(history.pull).toMatchObject({ status: "merged", targetId: parent.branchId, canMerge: false });
  } finally {
    disconnect?.();
    await store.flush();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);
