/** @jest-environment node */
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { seedTeamShare } from "../__fixtures__/team-share";
import { openDb } from "../src/db";
import { openSupabaseStore } from "../src/db-supabase";
import { ModelStore } from "../src/models";

test("only current editors of this model can be picked, and team grants never open private copies", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "model-reviewers-"));
  const file = path.join(dir, "accounts.sqlite");
  const db = openDb(file);
  const store = new ModelStore(dir, undefined, undefined, db);
  const modelId = "m-reviewers";
  const owner = { userId: randomUUID(), tokenHash: randomUUID() };
  const teamOwner = randomUUID();
  const member = randomUUID();
  const reader = randomUUID();
  try {
    for (const [id, displayName] of [[owner.userId, "Robin"], [teamOwner, "Casey"], [member, "Jules"], [reader, "Alex"]] as const) {
      await db.createUser({ id, displayName, email: displayName + "@example.test", passwordHash: null });
    }
    await db.createSession(owner.tokenHash, owner.userId, new Date(Date.now() + 120_000), "password");
    await db.createModel({ id: modelId, ownerId: owner.userId, name: "Library" });
    await store.create(modelId, "blank");
    await db.createModel({ id: "m-other-team", ownerId: owner.userId, name: "Other" });
    seedTeamShare(file, { modelId, id: "studio", name: "Studio", ownerId: teamOwner, memberId: member, role: "edit" });
    seedTeamShare(file, { modelId, id: "guest", name: "Guest", ownerId: owner.userId, memberId: reader, role: "view" });
    seedTeamShare(file, { modelId: "m-other-team", id: "other", name: "Other", ownerId: owner.userId, memberId: reader, role: "edit" });
    const book = (await store.mergesFor(modelId))!;
    const list = async () => {
      const result = await book.handle(owner, { action: "pullList" });
      if (!("pulls" in result)) throw new Error("Missing review list");
      return result.candidates;
    };
    const expected = [{ id: owner.userId, name: "Robin" }, { id: teamOwner, name: "Casey" }, { id: member, name: "Jules" }];
    expect(await list()).toEqual(expect.arrayContaining(expected));
    expect(await list()).toHaveLength(3);
    expect(await db.sharesOf(modelId)).toEqual([]);
    await db.share({ modelId, userId: member, invitedBy: owner.userId, role: "edit" });
    expect(await list()).toHaveLength(3);
    await db.unshare(modelId, member, owner.userId);
    expect(await list()).toHaveLength(3);

    const host = await store.host(modelId);
    const branch = await host.registry.create({ baseModelId: modelId, name: "Option", baseRevision: 0, createdBy: owner.userId });
    const privateCopy = await host.registry.createCopy({
      baseModelId: modelId, editScope: "named", lineage: {
        name: "Private", parent: { lineageId: "main", revision: 0 }, role: "private_option", state: "open",
        returnPolicy: "merge", createdBy: { provider: "host", kind: "person", subject: owner.userId },
        createdAt: new Date().toISOString(),
      },
    });
    const create = { action: "pullCreate" as const, title: "Study", draft: true, branchId: branch.branchId,
      body: "", mainHead: 0, branchHead: 0, reviewerIds: [member] };
    const draft = await book.handle(owner, create);
    if (!("pull" in draft) || !draft.pull) throw new Error("Missing draft");
    expect(draft.pull.requestedReviewerIds).toEqual([member]);
    const restricted = { ...create, branchId: privateCopy.lineage.id };
    await expect(book.handle(owner, restricted)).rejects.toMatchObject({ status: 400 });
    expect(await book.handle(owner, { ...restricted, reviewerIds: [] })).toMatchObject({ candidates: [expected[0]] });
    const sqlite = new DatabaseSync(file);
    try { sqlite.prepare("DELETE FROM team_members WHERE user_id = ?").run(member); }
    finally { sqlite.close(); }
    expect((await list()).some(c => c.id === member)).toBe(false);
    await expect(book.handle(owner, { action: "pullEdit", id: draft.pull.id, version: draft.pull.version, reviewerIds: [member] }))
      .rejects.toMatchObject({ status: 400 });
  } finally {
    await store.flush();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);

test("PostgREST reads editor grants only for this model, skips duplicates and requests only display names", async () => {
  const ids = [randomUUID(), randomUUID()].sort();
  const db = openSupabaseStore({
    url: "https://example.test", secretKey: "fixture",
    async fetchImpl(input) {
      const { pathname, searchParams } = new URL(input);
      if (pathname === "/rest/v1/model_share_sources") {
        expect(searchParams.get("model_id")).toBe("eq.m-reviewers");
        expect(searchParams.get("role")).toBe("eq.edit");
        expect(searchParams.get("select")).toBe("user_id");
        if (!searchParams.has("user_id")) return Response.json(Array(50).fill({ user_id: ids[0] }));
        expect(searchParams.get("user_id")).toBe("gt." + ids[0]);
        return Response.json([{ user_id: ids[1] }]);
      }
      expect(pathname).toBe("/rest/v1/users");
      expect(searchParams.get("select")).toBe("id,display_name");
      const id = ids.find(value => searchParams.get("id") === 'in.("' + value + '")');
      expect(id).toBeDefined();
      return Response.json([{ id, display_name: "Editor", email: "private@example.test" }]);
    },
  });
  try {
    expect(await db.modelEditors("m-reviewers")).toEqual(ids.map(id => ({ id, display_name: "Editor" })));
  } finally { await db.close(); }
});
