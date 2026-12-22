/** @jest-environment node */
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Command } from "@permitzip/bim-kernel";
import { LintEngine } from "@permitzip/bim-lint";
import type { PullRequestAction, PullRequestResult } from "@permitzip/bim-sync";
import { openDb } from "../src/db";
import { CHECK_INDEXES_KEPT, mergeRequest } from "../src/hosted-merges";
import { ModelStore } from "../src/models";

/**
 * An open pull request asks for its latest revisions every few seconds. Each
 * save on Main used to run the checks of every open one again over the whole
 * model, as did reading another pull request in between. The checks read only
 * the branch, so they run once for each branch head; what depends on Main
 * (conflicts, revisions, approval) is still read every time.
 */
test("open pull requests are checked once per branch head, while conflicts, revisions and access stay current", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "hosted-check-reuse-"));
  const db = openDb(path.join(dir, "records.sqlite"));
  const projectId = "m-check-reuse";
  const store = new ModelStore(dir, undefined, undefined, db);
  const signIn = async (displayName: string) => {
    const userId = randomUUID(), tokenHash = randomUUID();
    await db.createUser({ id: userId, displayName, email: `${displayName}@example.test`, passwordHash: null });
    await db.createSession(tokenHash, userId, new Date(Date.now() + 120_000), "password");
    return { userId, tokenHash };
  };
  try {
    const owner = await signIn("Robin"), editor = await signIn("Sasha"), stranger = await signIn("Taylor");
    await db.createModel({ id: projectId, ownerId: owner.userId, name: "Sample Hall" });
    await db.share({ modelId: projectId, userId: editor.userId, role: "edit", invitedBy: owner.userId });
    await store.create(projectId, "blank");
    const host = await store.host(projectId);
    const book = (await store.mergesFor(projectId))!;
    const edit = async (modelId: string, command: Command) => {
      const served = (await host.open(modelId))!;
      const outcome = await served.sequencer.submit({ idempotencyKey: randomUUID(), actor: { id: owner.userId, kind: "human", name: "Robin" },
        baseRevision: (await served.sequencer.head()).revision, command });
      expect(outcome).toMatchObject({ status: "committed" });
      return (await served.sequencer.head()).revision;
    };
    const send = async (request: PullRequestAction, login = owner): Promise<PullRequestResult> => {
      const result = await book.handle(login, mergeRequest.parse({ projectId, request }).request);
      if (!("pulls" in result)) throw new Error("Unexpected action result");
      return result;
    };
    const read = async (id: string, login = owner) => (await send({ action: "pullGet", id, live: true }, login)).pull!;

    for (const n of [0, 1, 2]) await edit(projectId, { type: "create_level", levelId: `storey-${n}`, name: `Storey ${n}`, elevationMm: 20_000 + n * 4000 });
    const forked = await edit(projectId, { type: "create_level", levelId: "storey-3", name: "Storey 3", elevationMm: 32_000 });
    const pulls: { id: string; modelId: string }[] = [];
    for (const n of [0, 1, 2]) {
      const branch = await host.registry.create({ baseModelId: projectId, baseRevision: forked, createdBy: owner.userId, name: `Study ${n}` });
      const branchHead = await edit(branch.modelId, { type: "update_level", levelId: `storey-${n}`, name: `Studio ${n}` });
      const pull = (await send({ action: "pullCreate", branchId: branch.branchId, title: `Study ${n}`, body: "", draft: false, reviewerIds: [], branchHead, mainHead: forked })).pull!;
      pulls.push({ id: pull.id, modelId: branch.modelId });
    }
    expect(book.checkWork.checked).toBe(3);

    // Three people keep a pull request open each while Main saves five times.
    for (let save = 1; save <= 5; save += 1) {
      const mainHead = await edit(projectId, { type: "update_level", levelId: "storey-3", elevationMm: 32_000 + save * 10 });
      for (const pull of pulls) {
        const row = await read(pull.id, save % 2 ? owner : editor);
        expect(row).toMatchObject({ mainHead, outdated: true, canMerge: false });
        expect(row.checks?.scope?.targetRevision).toBe(mainHead);
        expect(row.conflicts ?? []).toEqual([]);
      }
    }
    expect(book.checkWork).toMatchObject({ checked: 3, reused: 15 });

    // Main now changes what the first branch changed: the kept checks must not hide the conflict.
    await edit(projectId, { type: "update_level", levelId: "storey-0", name: "Ground" });
    const conflicting = await read(pulls[0]!.id);
    expect(conflicting.conflicts?.length).toBeGreaterThan(0);
    expect(conflicting.blockers.join(" ")).toMatch(/conflict/i);

    // An edit on one branch checks that branch again, and only that one.
    const branchHead = await edit(pulls[1]!.modelId, { type: "update_level", levelId: "storey-1", elevationMm: 24_500 });
    const checked = book.checkWork.checked;
    const latest = await read(pulls[1]!.id);
    expect(latest.branchHead).toBe(branchHead);
    expect(latest.checks?.revision).toBe(branchHead);
    await read(pulls[2]!.id);
    expect(book.checkWork.checked).toBe(checked + 1);

    // A save lands on Main, and another on the branch, while the checks of a new branch head are running:
    // the answer is for the heads that stand when it is given, conflicts included.
    await edit(pulls[2]!.modelId, { type: "update_level", levelId: "storey-2", elevationMm: 28_300 });
    const clock = jest.spyOn(performance, "now");
    let now = 0;
    clock.mockImplementation(() => (now += 50)); // Every step is long enough to pause after.
    try {
      const served = (await host.open(pulls[2]!.modelId))!;
      const before = (await served.sequencer.head()).revision;
      const reading = read(pulls[2]!.id).then(async row => ({ row, main: (await host.main.sequencer.head()).revision, branch: (await served.sequencer.head()).revision }));
      const running = book.checkWork.indexed + book.checkWork.advanced;
      while (book.checkWork.indexed + book.checkWork.advanced === running) await new Promise(resume => setImmediate(resume));
      const edits = [edit(projectId, { type: "update_level", levelId: "storey-2", name: "Library" }),
        edit(pulls[2]!.modelId, { type: "update_level", levelId: "storey-2", elevationMm: 28_400 })];
      const { row, main, branch } = await reading;
      expect(branch).toBeGreaterThan(before);
      expect(row).toMatchObject({ mainHead: main, branchHead: branch, checks: { revision: branch, scope: { targetRevision: main } } });
      await Promise.all(edits);
      expect(row.conflicts?.length).toBeGreaterThan(0);
    } finally { clock.mockRestore(); }

    // A failed read is retried even when the same comparison is still on screen.
    await edit(pulls[1]!.modelId, { type: "update_level", levelId: "storey-1", elevationMm: 24_550 });
    const clash = jest.spyOn(LintEngine.prototype, "check").mockImplementationOnce(() => { throw new Error("Interrupted"); });
    try {
      expect((await read(pulls[1]!.id)).checks?.checks?.clash.ran).toBe(false);
      expect((await read(pulls[1]!.id)).checks?.checks?.clash.ran).toBe(true);
    } finally { clash.mockRestore(); }

    // The assistant's grant can expire during the checks, even before the first
    // proposal exists. Neither the plan nor a save using the kept answer survives it.
    const study = await host.registry.create({ baseModelId: projectId, baseRevision: (await host.main.sequencer.head()).revision,
      createdBy: owner.userId, name: "Assistant study" });
    await edit(study.modelId, { type: "update_level", levelId: "storey-1", elevationMm: 24_600 });
    const agent = { userId: owner.userId, actorId: `agent:${owner.userId}:run`, actorName: "Assistant", mayComment: false, current: async () => true };
    const priorChecks = book.checkWork.checked;
    await expect(book.planForAgent({ ...agent, current: async () => book.checkWork.checked === priorChecks }, study.branchId))
      .rejects.toMatchObject({ status: 404 });
    const plan = await book.planForAgent(agent, study.branchId);
    const priorReuse = book.checkWork.reused;
    await expect(book.proposeForAgent({ ...agent, current: async () => book.checkWork.reused === priorReuse }, plan.pin))
      .rejects.toMatchObject({ status: 404 });
    expect((await book.waitingForAgent(agent)).some(p => p.branchId === study.branchId)).toBe(false);

    // Work kept for one reader never answers someone without access.
    await expect(read(pulls[1]!.id, stranger)).rejects.toThrow();
    await db.unshare(projectId, editor.userId, owner.userId);
    await expect(read(pulls[1]!.id, editor)).rejects.toThrow();
  } finally {
    await store.flush();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);

test("only a few models keep their clash index, whatever the number of models open", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "hosted-check-memory-"));
  const db = openDb(path.join(dir, "records.sqlite"));
  const store = new ModelStore(dir, undefined, undefined, db);
  try {
    const userId = randomUUID(), tokenHash = randomUUID();
    await db.createUser({ id: userId, displayName: "Robin", email: "robin@example.test", passwordHash: null });
    await db.createSession(tokenHash, userId, new Date(Date.now() + 120_000), "password");
    const books = [];
    for (let n = 0; n < CHECK_INDEXES_KEPT + 2; n += 1) {
      const projectId = `m-check-memory-${n}`;
      await db.createModel({ id: projectId, ownerId: userId, name: `Hall ${n}` });
      await store.create(projectId, "blank");
      const host = await store.host(projectId);
      const branch = await host.registry.create({ baseModelId: projectId, baseRevision: 0, createdBy: userId, name: "Study" });
      const { sequencer } = (await host.open(branch.modelId))!;
      const outcome = await sequencer.submit({ idempotencyKey: randomUUID(), actor: { id: userId, kind: "human", name: "Robin" }, baseRevision: 0,
        command: { type: "create_level", levelId: "roof", name: "Roof", elevationMm: 9000 } });
      expect(outcome.status).toBe("committed");
      const book = (await store.mergesFor(projectId))!;
      const request: PullRequestAction = { action: "pullCreate", branchId: branch.branchId, title: "Roof", body: "", draft: false, reviewerIds: [], branchHead: 1, mainHead: 0 };
      await book.handle({ userId, tokenHash }, mergeRequest.parse({ projectId, request }).request);
      books.push(book);
    }
    expect(books.map(book => book.holdsCheckIndex)).toEqual(books.map((_, n) => n >= books.length - CHECK_INDEXES_KEPT));
  } finally {
    await store.flush();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);
