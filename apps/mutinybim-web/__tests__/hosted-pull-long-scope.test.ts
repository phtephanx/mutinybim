/** @jest-environment node */
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SCOPE_WORDS_MAX, modelCoverageContext, scopeSelects } from "@permitzip/bim-kernel";
import type { PullRequestAction, PullRequestResult } from "@permitzip/bim-sync";
import { readParts } from "../../../packages/bim-editor/src/contracts/bim/merge/model";
import { proposeSchema, takeResponsibilitySchema } from "../../../packages/bim-editor/src/contracts/bim/responsibilities/requests";
import { openDb } from "../src/db";
import { MergeRefusal, mergeRequest, previewRefusal, type MergeRecords } from "../src/hosted-merges";
import { ModelStore } from "../src/models";

// A branch spanning many long level names used to make the generated
// "Take responsibility" words longer than the stored contract allows, so
// Create pull request failed with a generic 503 on every retry.
async function inWorkshop(run: (ctx: Awaited<ReturnType<typeof setUp>>) => Promise<void>) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "hosted-pull-long-"));
  const db = openDb(path.join(dir, "records.sqlite"));
  const store = new ModelStore(dir, undefined, undefined, db);
  try {
    await run(await setUp(db, store));
  } finally {
    await store.flush();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

async function setUp(db: ReturnType<typeof openDb>, store: ModelStore) {
  const projectId = "m-pull-long-names";
  async function signIn(displayName: string) {
    const userId = randomUUID();
    const tokenHash = randomUUID();
    await db.createUser({ id: userId, displayName, email: displayName + "@example.test", passwordHash: null });
    await db.createSession(tokenHash, userId, new Date(Date.now() + 120_000), "password");
    return { userId, tokenHash };
  }
  const owner = await signIn("Robin");
  const reviewers = [await signIn("Casey"), await signIn("Taylor")];
  await db.createModel({ id: projectId, ownerId: owner.userId, name: "Workshop" });
  await store.create(projectId, "blank");
  for (const r of reviewers) await db.share({ modelId: projectId, userId: r.userId, invitedBy: owner.userId, role: "edit" });
  const host = await store.host(projectId);
  const book = (await store.mergesFor(projectId))!;
  const actor = { id: owner.userId, kind: "human" as const, name: "Robin" };
  const main = (await host.open(projectId))!;
  type Served = typeof main;
  const submit = async (served: Served, command: unknown) => {
    const outcome = await served.sequencer.submit({
      idempotencyKey: randomUUID(), actor, baseRevision: (await served.sequencer.head()).revision, command: command as never,
    });
    if (outcome.status !== "committed") throw new Error(JSON.stringify(outcome).slice(0, 300));
  };
  const branchFrom = async (name: string) => {
    const branch = await host.registry.create({ baseModelId: projectId, baseRevision: (await main.sequencer.head()).revision, createdBy: owner.userId, name });
    return { branch, served: (await host.open(branch.modelId))! };
  };
  const send = async (request: PullRequestAction): Promise<PullRequestResult> => {
    const parsed = mergeRequest.parse({ projectId, request });
    return await book.handle(owner, parsed.request) as PullRequestResult;
  };
  const create = async (branchId: string, served: Served) => send({
    action: "pullCreate", branchId, title: "Option A", body: "Facade study", draft: false,
    reviewerIds: reviewers.map(r => r.userId), branchHead: (await served.sequencer.head()).revision,
    mainHead: (await main.sequencer.head()).revision,
  });
  const records = () => (book as unknown as { read: () => MergeRecords }).read();
  return { main, submit, branchFrom, send, create, records };
}

test("a branch across many long level names opens, reopens and keeps its full suggested scope", async () => {
  await inWorkshop(async ({ main, submit, branchFrom, send, create, records }) => {
    const levels = Array.from({ length: 12 }, (_, i) => `North wing level ${i + 1}, east facade bay`);
    for (const [i, name] of levels.entries()) {
      await submit(main, { type: "create_level", levelId: `north-${i + 1}`, name, elevationMm: (i + 1) * 3500 });
    }
    const { branch, served } = await branchFrom("Option A");
    for (let i = 0; i < levels.length; i++) {
      await submit(served, { type: "create_elements", idPrefix: `wall-${i + 1}`, levelId: `north-${i + 1}`, kind: "wall",
        points: [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }] });
    }

    const opened = await create(branch.branchId, served);
    expect(opened.pull).toMatchObject({ status: "open", title: "Option A" });
    expect(opened.pull!.requestedReviewerIds).toHaveLength(2);

    // The stored part keeps every level in its scope; only the words summarize.
    const stored = records().reviews.find(r => r.preview.branchId === branch.branchId)!;
    const parts = readParts(stored.preview.parts as never, stored.id);
    expect(parts).toHaveLength(stored.preview.parts.length);
    const part = parts.find(p => p.suggestedScope?.levels)!;
    expect(part.suggestedScope!.levels).toEqual([...levels].sort());
    expect(part.suggestedScopeWords!.length).toBeLessThanOrEqual(SCOPE_WORDS_MAX);
    expect(part.suggestedScopeWords).toMatch(/^12 levels \(North wing level 1, east facade bay, .*, … and \d+ more\)$/);

    // "Take responsibility for this" sends the same scope and still covers every changed element.
    const take = takeResponsibilitySchema.parse({ discipline: part.discipline, scope: part.suggestedScope, scopeWords: part.suggestedScopeWords });
    expect(take.scope).toEqual(part.suggestedScope);
    const model = await served.sequencer.head();
    const ctx = modelCoverageContext(model);
    for (const id of part.elementIds) expect(scopeSelects(take.scope, model.elements[id]!, ctx)).toBe(true);

    // The pull request reopens from the list and by id.
    const list = await send({ action: "pullList" });
    expect(list.pulls.map(p => p.id)).toEqual([opened.pull!.id]);
    const again = await send({ action: "pullGet", id: opened.pull!.id });
    expect(again.pull).toMatchObject({ id: opened.pull!.id, status: "open" });
    expect(again.pull!.elementIds).toEqual(expect.arrayContaining(part.elementIds));
  });
}, 60_000);

test("a comparison the review can't store is refused with the field and what to do, never a 503", () => {
  const preview = {
    branchId: "b-1", branchName: "Option B", baseRevision: 1, branchHead: 2, mainHead: 1, conflicts: [],
    parts: [{ discipline: "architecture", responsibilityIds: [], elementIds: ["w-1"], deltaDigest: "a".repeat(64) }],
  };
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const words = proposeSchema.safeParse({ ...preview, parts: [{ ...preview.parts[0], suggestedScopeWords: "x".repeat(SCOPE_WORDS_MAX + 1) }] });
    expect(words.success).toBe(false);
    const refusal = previewRefusal(words.error!);
    expect(refusal).toBeInstanceOf(MergeRefusal);
    expect(refusal).toMatchObject({ status: 422, message: expect.stringContaining("(parts.suggestedScopeWords)") });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("merge preview"), { path: ["parts", "0", "suggestedScopeWords"], code: "too_big" });

    const many = proposeSchema.safeParse({ ...preview, conflicts: Array.from({ length: 5001 }, (_, i) => ({ elementId: `w-${i}`, words: "Both changed it." })) });
    expect(previewRefusal(many.error!)).toMatchObject({ status: 422, message: expect.stringMatching(/too large .*\(conflicts: more than 5000\)\. Split/) });
  } finally { warn.mockRestore(); }
});
