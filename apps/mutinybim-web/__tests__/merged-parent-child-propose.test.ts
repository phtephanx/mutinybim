/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Command } from "@permitzip/bim-kernel";
import { SyncClient, type PullRequestAction, type PullRequestResult } from "@permitzip/bim-sync";
import { openDb } from "../src/db";
import { mergeLogin, mergeRequest, type AgentMergeLogin } from "../src/hosted-merges";
import { ModelStore } from "../src/models";

/**
 * Main ← P ← C. The owner merges P into Main while C is open. C then goes
 * where P went: its pull request targets Main, compared from C's own start on
 * P, so P's work is not C's to bring and nothing conflicts that C didn't
 * touch. A request opened into P before P merged is outdated, never landed on
 * Main as reviewed against P; refreshing it re-compares with Main. Main
 * changing the field C changed is listed as a conflict, and once settled on
 * the branch the request lands on Main. A sibling rebases onto Main and is
 * then proposed as a branch of Main.
 *
 * Before the fix: `HostedMerges.scope` required both C and its parent to be
 * open, so C had no pull request at all once P merged ("This merge isn't
 * available to you."), and `onto: "main"` was refused for C.
 */
test("a branch whose parent merged proposes into Main and rebases onto Main", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "merged-parent-propose-"));
  const db = openDb(path.join(dir, "records.sqlite"));
  const projectId = "m-merged-parent-propose";
  const store = new ModelStore(dir, undefined, undefined, db);
  const closers: (() => void)[] = [];
  try {
    const userId = randomUUID();
    const tokenHash = randomUUID();
    await db.createUser({ id: userId, displayName: "Robin", email: "robin@example.test", passwordHash: null });
    await db.createSession(tokenHash, userId, new Date(Date.now() + 120_000), "password");
    const owner = { userId, tokenHash };
    await db.createModel({ id: projectId, ownerId: userId, name: "Sample Hall" });
    await store.create(projectId, "blank");
    const host = await store.host(projectId);
    const book = (await store.mergesFor(projectId))!;
    const actor = { id: userId, kind: "human" as const, name: "Robin" };
    const edit = async (modelId: string, command: Command) => {
      const served = (await host.open(modelId))!;
      const outcome = await served.sequencer.submit({ idempotencyKey: randomUUID(), actor, baseRevision: (await served.sequencer.head()).revision, command });
      expect(outcome.status).toBe("committed");
      return (await served.sequencer.head()).revision;
    };
    const head = async (modelId: string) => (await host.open(modelId))!.sequencer.head();
    const send = async (request: PullRequestAction): Promise<PullRequestResult> => {
      const result = await book.handle(owner, mergeRequest.parse({ projectId, request }).request);
      if (!("pulls" in result)) throw new Error("Unexpected action result");
      return result;
    };
    /** The editor's session on a branch, signed in as the owner. */
    const session = async (modelId: string) => {
      const served = (await host.open(modelId))!;
      const pending: Promise<void>[] = [];
      const conn = { id: randomUUID(), send: (data: string) => client.receive(data) };
      const client: SyncClient = new SyncClient({
        send: data => { pending.push(mergeLogin.run(owner, () => served.hub.handle(conn, data))); },
        close: () => served.hub.leave(conn),
      }, actor, {}, 60_000, { clientSessionId: conn.id, meter: null, modelId });
      served.hub.join(conn, { actorId: actor.id, actorKind: actor.kind, canWrite: true });
      closers.push(() => client.dispose());
      client.opened();
      await Promise.all(pending);
      return client;
    };
    const open = async (branchId: string, modelId: string, title: string, targetModelId = projectId) => {
      const pull = (await send({ action: "pullCreate", branchId, title, body: "", draft: false, reviewerIds: [],
        branchHead: (await head(modelId)).revision, mainHead: (await head(targetModelId)).revision })).pull!;
      return pull;
    };
    const approveAndLand = async (pull: NonNullable<PullRequestResult["pull"]>, modelId: string) => {
      const approved = (await send({ action: "pullReview", id: pull.id, version: pull.version, decision: "approved" })).pull!;
      expect(approved.blockers).toEqual([]);
      expect(approved.canMerge).toBe(true);
      const client = await session(modelId);
      expect(await client.mergeRequest({ type: "merge_apply", proposalId: approved.proposalId })).toMatchObject({ type: "merge_apply_result", allLanded: true });
    };

    await edit(projectId, { type: "create_level", levelId: "upper", name: "Upper floor", elevationMm: 4200 });
    await edit(projectId, { type: "create_level", levelId: "roof", name: "Roof", elevationMm: 8400 });
    const fork = { baseModelId: projectId, createdBy: userId };
    const p = await host.registry.create({ ...fork, name: "Rooms", baseRevision: (await head(projectId)).revision });
    await edit(p.modelId, { type: "create_level", levelId: "mezz", name: "Mezzanine", elevationMm: 2100 });
    const c = await host.registry.createChild({ ...fork, parent: p, name: "Rooms and ceilings", baseRevision: (await head(p.modelId)).revision });
    const sibling = await host.registry.createChild({ ...fork, parent: p, name: "Ceiling heights", baseRevision: (await head(p.modelId)).revision });
    // C, before P merges: edits the level P created and one of Main's.
    await edit(c.modelId, { type: "update_level", levelId: "mezz", name: "Mezzanine (ceilings)" });
    await edit(c.modelId, { type: "update_level", levelId: "upper", name: "Upper floor (ceilings)" });
    await edit(sibling.modelId, { type: "update_level", levelId: "mezz", elevationMm: 2400 });
    // P after C started.
    await edit(p.modelId, { type: "update_level", levelId: "roof", elevationMm: 9000 });

    // A request of C into P, opened before P merges.
    const intoP = await open(c.branchId, c.modelId, "Ceilings into rooms", p.modelId);
    expect(intoP).toMatchObject({ targetId: p.branchId, targetName: "Rooms" });

    const approvedForP = (await send({ action: "pullReview", id: intoP.id, version: intoP.version, decision: "approved" })).pull!;
    expect(approvedForP.canMerge).toBe(true);
    const agent: AgentMergeLogin = { userId, actorId: `agent:${userId}:run`, actorName: "Assistant", mayComment: false, current: async () => true };
    const siblingPlanForP = await book.planForAgent(agent, sibling.branchId);
    const editorPreview = await (await session(sibling.modelId)).mergeRequest({ type: "merge_preview" });
    expect(editorPreview).toMatchObject({ type: "merge_preview_result", preview: { targetId: p.branchId } });
    // Equal revision numbers on P and Main cannot prove which target was reviewed.
    await edit(projectId, { type: "update_level", levelId: "upper", elevationMm: 4300 });

    // P merges into Main through its own pull request.
    await approveAndLand(await open(p.branchId, p.modelId, "Rooms"), p.modelId);
    expect(host.registry.stateOf(p.modelId)).toBe("merged");
    expect((await head(projectId)).elements.mezz).toMatchObject({ name: "Mezzanine" });

    // C now goes to Main. The request reviewed against P is outdated, never landed as it stood.
    const moved = (await send({ action: "pullGet", id: intoP.id })).pull!;
    expect(moved).toMatchObject({ targetId: null, targetName: "Main", outdated: true, canMerge: false });
    expect(moved.blockers).toContain("The branch or its parent changed. Refresh this pull request.");
    expect(await (await session(c.modelId)).mergeRequest({ type: "merge_apply", proposalId: moved.proposalId })).toMatchObject({ type: "merge_refused" });

    const comparedWithMain = (await send({ action: "pullTransition", id: moved.id, version: moved.version, event: "refresh" })).pull!;
    expect((await head(projectId)).revision).toBe(siblingPlanForP.pin.mainHead);
    await expect(book.proposeForAgent(agent, siblingPlanForP.pin)).rejects.toMatchObject({ status: 409 });
    expect(comparedWithMain.canMerge).toBe(false);
    expect(comparedWithMain.reviewers).toContainEqual(expect.objectContaining({ id: userId, state: "pending" }));

    // C after P merged, and Main changing the field C changed.
    await edit(c.modelId, { type: "create_level", levelId: "closet", name: "Ceiling closet", elevationMm: 3000 });
    await edit(projectId, { type: "update_level", levelId: "upper", name: "Level 2" });
    const refreshed = (await send({ action: "pullTransition", id: moved.id, version: comparedWithMain.version, event: "refresh" })).pull!;
    expect(refreshed).toMatchObject({ targetId: null, targetName: "Main", baseRevision: c.baseRevision, mainHead: (await head(projectId)).revision });
    expect(refreshed).not.toHaveProperty("outdated");
    expect(new Set(refreshed.elementIds)).toEqual(new Set(["mezz", "upper", "closet"]));
    expect(refreshed.blockers).toContain("Resolve the merge conflicts on the branch: 1 element (upper).");
    expect(refreshed.conflicts).toEqual([expect.objectContaining({
      elementId: "upper", kind: "both_modified", fields: [{ path: "name", base: "Upper floor", ours: "Level 2", theirs: "Upper floor (ceilings)" }],
    })]);

    // An assistant reads the same conflict (what pullRequests.conflicts(ctx) reports to a script).
    expect((await book.forAgent(agent, { action: "pullGet", id: refreshed.id, live: true })).pull).toMatchObject({
      targetName: "Main", conflicts: [expect.objectContaining({ elementId: "upper", fields: [expect.objectContaining({ path: "name" })] })],
    });
    // branches.proposeMerge's plan for a sibling of C, not yet rebased: into Main, from its own start on P.
    const plan = await book.planForAgent(agent, sibling.branchId);
    expect(plan).toMatchObject({ targetName: "Main", conflicts: [], pin: { baseRevision: sibling.baseRevision, mainHead: (await head(projectId)).revision } });
    expect(plan.parts.flatMap(part => part.elementIds)).toEqual(["mezz"]);

    // Settled on the branch, the request lands C's own work on Main, P's later change kept.
    await edit(c.modelId, { type: "update_level", levelId: "upper", name: "Level 2" });
    const ready = (await send({ action: "pullTransition", id: refreshed.id, version: refreshed.version, event: "refresh" })).pull!;
    expect(ready.conflicts ?? []).toEqual([]);
    expect(new Set(ready.elementIds)).toEqual(new Set(["mezz", "closet"]));
    await approveAndLand(ready, c.modelId);
    const main = await head(projectId);
    expect(main.elements.mezz).toMatchObject({ name: "Mezzanine (ceilings)", elevationMm: 2100 });
    expect(main.elements.closet).toMatchObject({ name: "Ceiling closet" });
    expect(main.elements.roof).toMatchObject({ elevationMm: 9000 });
    expect(main.elements.upper).toMatchObject({ name: "Level 2" });
    expect(host.registry.stateOf(c.modelId)).toBe("merged");
    const landed = (await send({ action: "pullGet", id: ready.id })).pull!;
    expect(landed).toMatchObject({ status: "merged", targetName: "Main" });

    // The sibling rebases onto Main (its parent merged there), then proposes as a branch of Main.
    const rebase = await (await session(sibling.modelId)).request({ type: "branch_rebase", onto: "main" });
    expect(rebase).toMatchObject({ type: "branch_rebase_result", status: "rebased", baseRevision: main.revision });
    const rebased = (await host.registry.get(sibling.modelId))!;
    expect(rebased.baseRevision).toBe(main.revision);
    expect((await head(sibling.modelId)).elements.mezz).toMatchObject({ name: "Mezzanine (ceilings)", elevationMm: 2400 });
    const siblingPull = await open(sibling.branchId, sibling.modelId, "Ceiling heights");
    expect(siblingPull).toMatchObject({ targetName: "Main", baseRevision: main.revision, elementIds: ["mezz"] });
    expect(siblingPull.conflicts ?? []).toEqual([]);

    // Multiple revisions on a parent can land in a single revision on Main.
    // The child's fork number then exceeds Main's head, despite the successful merge.
    const options = await host.registry.create({ ...fork, name: "Options", baseRevision: main.revision });
    for (const name of ["Roof A", "Roof B", "Roof C"]) {
      await edit(options.modelId, { type: "update_level", levelId: "roof", name });
    }
    const detail = await host.registry.createChild({ ...fork, parent: options, name: "Roof detail", baseRevision: (await head(options.modelId)).revision });
    await edit(detail.modelId, { type: "update_level", levelId: "roof", elevationMm: 9100 });
    await approveAndLand(await open(options.branchId, options.modelId, "Roof options"), options.modelId);
    expect((await head(projectId)).revision).toBeLessThan(detail.baseRevision);
    const roof = await open(detail.branchId, detail.modelId, "Roof detail");
    expect(roof).toMatchObject({ targetId: null, elementIds: ["roof"] });
    await approveAndLand(roof, detail.modelId);
    expect((await head(projectId)).elements.roof).toMatchObject({ name: "Roof C", elevationMm: 9100 });
    await store.flush();
  } finally {
    for (const close of closers) close();
    await store.flush();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 90_000);
