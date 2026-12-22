/**
 * @jest-environment node
 *
 * After a restart everyone reconnects at once, so several people can be the
 * first to reach a branch. Each used to get a copy of it with its own
 * sequencer: all their edits were answered "saved", at the same revisions,
 * but only the last copy's were in the saved model.
 */
import type { Actor, Command, ModelState } from "@permitzip/bim-kernel";
import { DEFAULT_SETTINGS } from "@permitzip/bim-kernel";
import { InMemoryBranchHost, NO_MODEL_ACCESS } from "../src";
import { InMemoryLineageCheckpointStore, LINEAGE_RIGHTS_WORDS } from "../src/lineages";
import { attach, settle } from "./support/b8-branch-host";
import { admit, BASE, editTerminal, expectLineage, gc, riley, startCopies } from "./support/w11-copies";

const sam: Actor = { id: "sam", name: "Sam", kind: "human" };
const blank: ModelState = { modelId: "m-opened-once", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const level = (id: string, elevationMm: number): Command => ({ type: "create_level", levelId: id, name: id, elevationMm });

test("people who reach a branch at the same moment share one copy, and every saved edit is in the saved model", async () => {
  const first = await InMemoryBranchHost.start(blank);
  const branch = await first.registry.create({ baseModelId: blank.modelId, baseRevision: 0, createdBy: sam.id, name: "Study" });
  const restarted = await InMemoryBranchHost.start(blank, {}, null, {}, await first.snapshot());
  expect(new Set(await Promise.all([1, 2, 3, 4].map(() => restarted.open(branch.modelId)))).size).toBe(1);

  const again = await InMemoryBranchHost.start(blank, {}, null, {}, await first.snapshot());
  const outcomes = await Promise.all(["north", "south", "east"].map(async (id, i) => {
    const { sequencer } = (await again.open(branch.modelId))!;
    return sequencer.submit({ idempotencyKey: `arrive-${id}`, baseRevision: 0, actor: { ...sam, id }, command: level(id, 3000 * (i + 1)) });
  }));
  expect(outcomes.map(outcome => outcome.status)).toEqual(["committed", "committed", "committed"]);
  const saved = (await again.snapshot()).copies[branch.modelId]!;
  expect(saved.map(changeset => changeset.revision)).toEqual([1, 2, 3]);
  expect(saved.map(changeset => changeset.idempotencyKey).sort()).toEqual(["arrive-east", "arrive-north", "arrive-south"]);
});

test("an unavailable checkpoint fails all arrivals together, keeps saved edits and allows a fresh attempt", async () => {
  const host = await InMemoryBranchHost.start(blank);
  const branch = await host.registry.create({ baseModelId: blank.modelId, baseRevision: 0, createdBy: sam.id, name: "Saved" });
  const copy = await host.open(branch.modelId);
  if (!copy) throw new Error("Missing branch");
  const edit = { idempotencyKey: "saved", baseRevision: 0, actor: sam, command: level("north", 3000) };
  expect(await copy.sequencer.submit(edit)).toMatchObject({ status: "committed" });
  const saved = await host.snapshot();
  const checkpoints = new InMemoryLineageCheckpointStore();
  const unavailable = new Error("checkpoint unavailable");
  const latest = jest.spyOn(checkpoints, "latest").mockRejectedValueOnce(unavailable);
  const restored = await InMemoryBranchHost.start(blank, {}, null, { checkpoints }, saved);

  const listen = jest.spyOn(restored.registry, "onChange");
  const arrivals = () => Array.from({ length: 8 }, () => restored.open(branch.modelId));
  const failed = await Promise.allSettled(arrivals());
  for (const result of failed) expect(result).toEqual({ status: "rejected", reason: unavailable });
  expect(latest).toHaveBeenCalledTimes(1);
  expect(listen).not.toHaveBeenCalled();
  expect((await restored.snapshot()).copies).toEqual(saved.copies);

  const retried = await Promise.all(arrivals());
  expect(new Set(retried).size).toBe(1);
  expect(latest).toHaveBeenCalledTimes(2);
  const opened = retried[0];
  if (!opened) throw new Error("Missing retry");
  expect(await opened.store.head()).toEqual(await copy.store.head());
  expect(await opened.sequencer.submit({ ...edit, idempotencyKey: "after-retry", command: level("south", 6000), baseRevision: 1 }))
    .toMatchObject({ status: "committed", revision: 2 });
  expect((await restored.snapshot()).copies[branch.modelId]?.map(c => c.idempotencyKey)).toEqual(["saved", "after-retry"]);
});

test("concurrent opens share one asynchronous registry lookup per branch and isolate each history", async () => {
  const host = await InMemoryBranchHost.start(blank);
  const create = (name: string) => host.registry.create({ baseModelId: blank.modelId, baseRevision: 0, createdBy: sam.id, name });
  const north = await create("North");
  const south = await create("South");
  const reads = jest.spyOn(host.registry, "get");
  const [a, b, c, d] = await Promise.all([north, south, north, south].map(ref => host.open(ref.modelId)));
  if (!a || !b) throw new Error("Missing branches");
  expect(a).toBe(c);
  expect(b).toBe(d);
  expect(a.hub).not.toBe(b.hub);
  expect(reads).toHaveBeenCalledTimes(2);
  const edit = { idempotencyKey: "same-key", baseRevision: 0, actor: sam };
  const results = await Promise.all([
    a.sequencer.submit({ ...edit, command: level("north", 3000) }),
    b.sequencer.submit({ ...edit, command: level("south", 3000) }),
  ]);
  for (const result of results) expect(result).toMatchObject({ status: "committed", revision: 1 });
  expect(Object.keys((await a.store.head()).elements)).toEqual(["north"]);
  expect(Object.keys((await b.store.head()).elements)).toEqual(["south"]);
  expect(await host.main.store.head()).toEqual(blank);
});

test("a shared hub never lends its first reader's rights to another connection", async () => {
  const env = await startCopies();
  const main = await admit(env, gc, BASE);
  const shop = expectLineage(await main.ask({ type: "lineage_create", role: "shop", name: "GC shop" }), "lineage_saved").lineage;
  const id = BASE + "~" + shop.id;
  env.copies.grant(BASE, shop.id, riley.id, "read");
  const [owner, reader] = await Promise.all([admit(env, gc, id), admit(env, riley, id)]);
  expect(owner.hub).toBe(reader.hub);
  expect(owner.principal.canWrite).toBe(true);
  expect(reader.principal.canWrite).toBe(false);
  expect(await editTerminal(reader, 419)).toMatchObject({ status: "rejected" });
  expect(await editTerminal(owner, 511)).toMatchObject({ status: "committed" });
  env.copies.revoke(BASE, shop.id, riley.id, "read");
  await expect(admit(env, riley, id)).rejects.toThrow(LINEAGE_RIGHTS_WORDS.noRead);
  expect((await admit(env, gc, id)).hub).toBe(owner.hub);
  env.members.set(BASE, gc.id, null);
  await expect(admit(env, gc, id)).rejects.toThrow(NO_MODEL_ACCESS);
});

test("a missing branch is checked again on a later attempt", async () => {
  const host = await InMemoryBranchHost.start(blank);
  const branch = await host.registry.create({ baseModelId: blank.modelId, baseRevision: 0, createdBy: sam.id, name: "Option" });
  const reads = jest.spyOn(host.registry, "get").mockResolvedValueOnce(null);
  expect(await Promise.all([host.open(branch.modelId), host.open(branch.modelId)])).toEqual([null, null]);
  expect(await host.open(branch.modelId)).not.toBeNull();
  expect(reads).toHaveBeenCalledTimes(2);
});

test("the first welcome reflects a closure during a shared checkpoint read", async () => {
  const host = await InMemoryBranchHost.start(blank);
  const { modelId } = await host.registry.create({ baseModelId: blank.modelId, baseRevision: 0, createdBy: sam.id, name: "Review" });
  const initial = await host.open(modelId);
  if (!initial) throw new Error("Missing branch");
  const saved = { idempotencyKey: "seed", baseRevision: 0, actor: sam, command: level("seed", 3000) };
  expect(await initial.sequencer.submit(saved)).toMatchObject({ status: "committed" });
  const checkpoints = new InMemoryLineageCheckpointStore();
  const restored = await InMemoryBranchHost.start(blank, {}, null, { checkpoints }, await host.snapshot());
  jest.spyOn(checkpoints, "latest").mockImplementationOnce(async () => {
    await restored.registry.close(modelId);
    return null;
  });
  const [a, b] = await Promise.all([restored.open(modelId), restored.open(modelId)]);
  if (!a || !b) throw new Error("Missing restored copy");
  const first = attach(a.hub, sam, "first", { modelId });
  const second = attach(b.hub, gc, "second", { modelId });
  await settle();
  expect(first.client.branch()?.state).toBe("closed");
  expect(second.client.branch()?.state).toBe("closed");
  expect(await a.sequencer.submit({ ...saved, idempotencyKey: "late", baseRevision: 1, command: level("late", 6000) }))
    .toMatchObject({ status: "rejected", error: { code: "forbidden" } });
  expect(await a.store.head()).toEqual(await initial.store.head());
});
