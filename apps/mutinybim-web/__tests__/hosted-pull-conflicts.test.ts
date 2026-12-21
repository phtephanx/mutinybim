/** @jest-environment node */
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Command } from "@permitzip/bim-kernel";
import { SyncClient, type PullRequestAction, type PullRequestResult } from "@permitzip/bim-sync";
import { scriptPullRequestSchema } from "@permitzip/bim-script";
import { openDb } from "../src/db";
import { mergeLogin, mergeRequest, type AgentMergeLogin } from "../src/hosted-merges";
import { ModelStore } from "../src/models";

/**
 * A pull request blocked by merge conflicts says which elements and fields
 * conflict. Before: its only word was "Resolve the merge conflicts on the
 * branch.", so a script author had to preview a merge into some other branch
 * to find the element. A pull request with nothing in conflict lists none.
 */
test("a conflicting pull request names the elements and fields, for its people and for a script, until the branch is fixed", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "hosted-conflicts-"));
  const db = openDb(path.join(dir, "records.sqlite"));
  const projectId = "m-pull-conflicts";
  const store = new ModelStore(dir, undefined, undefined, db);
  async function signIn(displayName: string) {
    const userId = randomUUID();
    const tokenHash = randomUUID();
    await db.createUser({ id: userId, displayName, email: displayName + "@example.test", passwordHash: null });
    await db.createSession(tokenHash, userId, new Date(Date.now() + 120_000), "password");
    return { userId, tokenHash };
  }
  let closeClient: (() => void) | undefined;
  try {
    const owner = await signIn("Robin");
    const stranger = await signIn("Taylor");
    await db.createModel({ id: projectId, ownerId: owner.userId, name: "Sample Hall" });
    await store.create(projectId, "blank");
    const host = await store.host(projectId);
    const book = (await store.mergesFor(projectId))!;
    const actor = { id: owner.userId, kind: "human" as const, name: "Robin" };
    const edit = async (modelId: string, command: Command) => {
      const served = (await host.open(modelId))!;
      const outcome = await served.sequencer.submit({
        idempotencyKey: randomUUID(), actor, baseRevision: (await served.sequencer.head()).revision, command,
      });
      expect(outcome.status).toBe("committed");
      return (await served.sequencer.head()).revision;
    };
    // Main has two levels; the branch starts there. Both sides then rename "upper", differently.
    await edit(projectId, { type: "create_level", levelId: "upper", name: "Upper floor", elevationMm: 4200 });
    const forked = await edit(projectId, { type: "create_level", levelId: "roof", name: "Roof", elevationMm: 8400 });
    const branch = await host.registry.create({ baseModelId: projectId, baseRevision: forked, createdBy: owner.userId, name: "Level names" });
    const served = (await host.open(branch.modelId))!;
    await edit(branch.modelId, { type: "update_level", levelId: "upper", name: "Mezzanine" });
    await edit(branch.modelId, { type: "update_level", levelId: "roof", elevationMm: 9000 });
    const mainHead = await edit(projectId, { type: "update_level", levelId: "upper", name: "Level 2" });
    const branchHead = (await served.sequencer.head()).revision;

    const pending: Promise<void>[] = [];
    const conn = { id: "test-session", send: (data: string) => client.receive(data) };
    const client: SyncClient = new SyncClient({
      send: data => { pending.push(mergeLogin.run(owner, () => served.hub.handle(conn, data))); },
      close: () => served.hub.leave(conn),
    }, actor, {}, 60_000, { clientSessionId: "conflict-client", meter: null, modelId: branch.modelId });
    served.hub.join(conn, { actorId: actor.id, actorKind: actor.kind, canWrite: true });
    closeClient = () => client.dispose();
    client.opened();
    await Promise.all(pending);

    const send = async (request: PullRequestAction, login = owner): Promise<PullRequestResult> => {
      const result = await book.handle(login, mergeRequest.parse({ projectId, request }).request);
      if (!("pulls" in result)) throw new Error("Unexpected action result");
      return result;
    };
    const created = (await send({ action: "pullCreate", branchId: branch.branchId, title: "Rename the levels", body: "",
      draft: false, reviewerIds: [], branchHead, mainHead })).pull!;
    const conflict = {
      elementId: "upper", elementKind: "level", elementName: "Mezzanine", kind: "both_modified",
      words: expect.stringContaining("Main and this branch both changed Mezzanine"),
      fields: [{ path: "name", base: "Upper floor", ours: "Level 2", theirs: "Mezzanine" }],
    };
    const blocker = "Resolve the merge conflicts on the branch: 1 element (upper).";
    expect(created.blockers).toContain(blocker);
    expect(created.conflicts).toEqual([conflict]);
    expect(created).not.toHaveProperty("conflictsCount");
    expect(created.canMerge).toBe(false);

    // The list names the element in the blocker and carries no per-field detail.
    const listed = (await send({ action: "pullList" })).pulls[0]!;
    expect(listed.blockers).toContain(blocker);
    expect(listed).not.toHaveProperty("conflicts");
    await expect(send({ action: "pullGet", id: created.id }, stranger)).rejects.toMatchObject({ status: 404 });

    // An assistant acting for the owner reads the same list, and a script's projection keeps it.
    const agent: AgentMergeLogin = { userId: owner.userId, actorId: "agent:" + owner.userId + ":run", actorName: "Assistant",
      mayComment: false, current: async () => true };
    const live = { action: "pullGet" as const, id: created.id, live: true };
    const read = (await book.forAgent(agent, live)).pull!;
    expect(read.conflicts).toEqual([conflict]);
    expect(scriptPullRequestSchema.parse(read).conflicts).toEqual([{ ...conflict, words: read.conflicts![0]!.words }]);
    await expect(book.forAgent({ ...agent, current: async () => false }, live)).rejects.toMatchObject({ status: 404 });
    // Reading never approves, refreshes or merges: the stored request is unchanged.
    expect((await send({ action: "pullGet", id: created.id })).pull).toMatchObject({ version: created.version, branchHead, mainHead, canMerge: false });
    expect(await client.mergeRequest({ type: "merge_apply", proposalId: created.proposalId })).toMatchObject({ type: "merge_refused" });
    expect((await store.head(projectId)).elements.upper).toMatchObject({ name: "Level 2" });

    // A second proposal is refused, saying who updates the request and where. Nothing is saved.
    const pin = { branchId: branch.branchId, branchName: "Level names", baseRevision: forked, branchHead, mainHead, digests: ["0".repeat(64)] };
    await expect(book.handle(owner, { action: "propose", body: pin })).rejects.toMatchObject({
      status: 409, pullId: created.id,
      message: expect.stringMatching(/pull request #1\..*author or the model owner.*Pull requests.*“Submit current revisions for review”/),
    });

    // The author fixes the conflict with an ordinary edit on the branch.
    const fixed = await edit(branch.modelId, { type: "update_level", levelId: "upper", name: "Level 2" });
    const latest = (await book.forAgent(agent, live)).pull!;
    expect(latest).toMatchObject({ submitted: { branchHead, mainHead }, branchHead: fixed, canMerge: false });
    expect(latest.blockers).toEqual(["The author or owner must submit the latest revisions for approval."]);
    expect(latest).not.toHaveProperty("conflicts");
    // The stored request still describes the submitted revisions, by id and words.
    const stored = (await send({ action: "pullGet", id: created.id })).pull!;
    expect(stored.conflicts).toEqual([{ elementId: "upper", words: expect.stringContaining("both changed") }]);

    // Control: once a person submits the latest revisions, nothing conflicts and the list is gone.
    const refreshed = (await send({ action: "pullTransition", id: created.id, version: created.version, event: "refresh" })).pull!;
    expect(refreshed.blockers.some(b => b.includes("conflict"))).toBe(false);
    expect(refreshed).not.toHaveProperty("conflicts");
    expect(refreshed.elementIds).toEqual(["roof"]);
    await store.flush();
  } finally {
    closeClient?.();
    await store.flush();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);
