/**
 * @jest-environment node
 *
 * The single-machine host keeps each open model in memory and writes one file
 * for it. "Saved" has to mean "in that file": an edit's author is answered,
 * and a page is told a revision is durable, only once the file holding it has
 * been written.
 *
 * Fails without the change: the file was written 750 ms after an edit, so the
 * author was answered and a second page was told the edit was durable while a
 * fresh reader of the same folder still had the model without it.
 */
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Actor, Command } from "@permitzip/bim-kernel";
import { SyncClient, type CommitOutcome, type ServerMessage, type SyncHub } from "@permitzip/bim-sync";
import { ModelStore } from "../src/models";
import { openDb } from "../src/db";
import { mergeLogin } from "../src/hosted-merges";

const sam: Actor = { id: "sam", name: "Sam", kind: "human" };
const level = (id: string, elevationMm: number): Command => ({ type: "create_level", levelId: id, name: id, elevationMm });

let dir: string;
let seq = 0;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "mutiny-model-durability-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function settle(): Promise<void> {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
}

interface Page {
  readonly client: SyncClient;
  drain(): Promise<void>;
  readonly outcomes: CommitOutcome[];
  readonly messages: ServerMessage[];
}

/** A page on an in-process link to a hub, as the app's socket is after sign-in. */
function page(hub: SyncHub, modelId: string, actor: Actor = sam): Page {
  const requests: Promise<void>[] = [];
  const outcomes: CommitOutcome[] = [];
  const messages: ServerMessage[] = [];
  const id = `page-${(seq += 1)}`;
  const conn = {
    id,
    send: (data: string) => {
      messages.push(JSON.parse(data) as ServerMessage);
      client.receive(data);
    },
  };
  const client: SyncClient = new SyncClient(
    { send: (data) => void requests.push(hub.handle(conn, data)), close: () => hub.leave(conn) },
    actor,
    { onOutcome: (_req, outcome) => outcomes.push(outcome) },
    60_000,
    { clientSessionId: `${id}-session`, meter: null, modelId },
  );
  hub.join(conn, { actorId: actor.id, canWrite: true });
  client.opened();
  // Each handler finishes after delivering its reply. A fixed number of event
  // loop turns can elapse before the filesystem finishes even one rename.
  async function drain(): Promise<void> {
    while (requests.length) await Promise.all(requests.splice(0));
  }
  return { client, outcomes, messages, drain };
}

function welcomeOf(p: Page): Extract<ServerMessage, { type: "welcome" }> {
  const welcome = p.messages.find((m): m is Extract<ServerMessage, { type: "welcome" }> => m.type === "welcome");
  if (!welcome) throw new Error("the page was not welcomed");
  return welcome;
}

/** What a process starting now would read from the same folder. */
async function onDisk(modelId: string): Promise<number> {
  return (await new ModelStore(dir).head(modelId)).revision;
}

/** The app's file write (a temporary file, then a rename), held until `release` and failing while `failing` is set. */
function heldWriter() {
  let open = true;
  let waiting: (() => void)[] = [];
  const state = { writes: 0, failing: false };
  return {
    state,
    hold: () => (open = false),
    release: () => {
      open = true;
      for (const go of waiting) go();
      waiting = [];
    },
    write: async (target: string, data: readonly Buffer[]): Promise<void> => {
      if (!open) await new Promise<void>((resolve) => waiting.push(resolve));
      state.writes += 1;
      if (state.failing) throw new Error("the disk is full");
      await writeFile(`${target}.tmp`, data);
      await rename(`${target}.tmp`, target);
    },
  };
}

test("an edit's author is answered only once the file has the edit, and a second page is told no more than the file has", async () => {
  const store = new ModelStore(dir);
  await store.create("m-durable-1", "blank");
  const hub = await store.hubFor("m-durable-1", null);
  if (!hub) throw new Error("no hub");
  const a = page(hub, "m-durable-1");
  await settle();

  a.client.submit(level("level-2", 3000));
  await a.drain();
  expect(a.outcomes.map((o) => o.status)).toEqual(["committed"]);
  // The author has been told it is saved: a process starting now must have it.
  expect(await onDisk("m-durable-1")).toBe(1);

  const b = page(hub, "m-durable-1");
  await settle();
  const welcome = welcomeOf(b);
  expect(welcome.model.revision).toBe(1);
  expect(welcome.durableRevision).toBeLessThanOrEqual(await onDisk("m-durable-1"));
  await store.flush();
});

test("a new page for the same actor waits for disk; a different actor sees the edit as unsaved", async () => {
  const writer = heldWriter();
  const store = new ModelStore(dir, () => {}, writer.write);
  await store.create("m-durable-2", "blank");
  const hub = await store.hubFor("m-durable-2", null);
  if (!hub) throw new Error("no hub");
  const a = page(hub, "m-durable-2");
  await settle();

  writer.hold();
  a.client.submit(level("level-2", 3000));
  await settle();
  const sameActor = page(hub, "m-durable-2");
  const b = page(hub, "m-durable-2", { id: "lee", name: "Lee", kind: "human" });
  await settle();
  expect(sameActor.messages.some((m) => m.type === "welcome")).toBe(false);
  // The different actor sees the edit, but is told it is not on disk yet.
  expect(Object.keys(welcomeOf(b).model.elements)).toContain("level-2");
  expect(welcomeOf(b).model.revision).toBe(1);
  expect(welcomeOf(b).durableRevision).toBe(0);
  expect(a.outcomes).toEqual([]);
  expect(await onDisk("m-durable-2")).toBe(0);

  // Two more edits arrive during the write: they share the next one.
  a.client.submit(level("level-3", 6000));
  a.client.submit(level("level-4", 9000));
  await settle();
  expect(a.outcomes).toEqual([]);

  writer.release();
  await a.drain();
  expect(a.outcomes.map((o) => o.status)).toEqual(["committed", "committed", "committed"]);
  expect(await onDisk("m-durable-2")).toBe(3);
  expect(writer.state.writes).toBeLessThanOrEqual(2);
  await store.flush();
  await sameActor.drain();
  const welcome = welcomeOf(sameActor);
  expect(Object.keys(welcome.model.elements)).toContain("level-2");
  expect(welcome.durableRevision).toBeGreaterThanOrEqual(1);
  expect(welcome.durableRevision).toBeLessThanOrEqual(await onDisk("m-durable-2"));
});

test("a write that fails is tried again; the author is answered when it lands, not before", async () => {
  const writer = heldWriter();
  const store = new ModelStore(dir, () => {}, writer.write);
  await store.create("m-durable-3", "blank");
  const hub = await store.hubFor("m-durable-3", null);
  if (!hub) throw new Error("no hub");
  const a = page(hub, "m-durable-3");
  await settle();

  const logged = jest.spyOn(console, "error").mockImplementation(() => {});
  try {
    writer.state.failing = true;
    a.client.submit(level("level-2", 3000));
    for (let i = 0; i < 200 && writer.state.writes === 0; i++) await settle();
    await settle();
    expect(writer.state.writes).toBe(1);
    expect(a.outcomes).toEqual([]);
    expect(await onDisk("m-durable-3")).toBe(0);
    expect(logged).toHaveBeenCalledWith(expect.stringContaining("saving a model failed"), expect.objectContaining({ modelId: "m-durable-3" }));

    writer.state.failing = false;
    for (let i = 0; i < 2000 && a.outcomes.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
    expect(a.outcomes.map((o) => o.status)).toEqual(["committed"]);
    expect(await onDisk("m-durable-3")).toBe(1);
  } finally {
    logged.mockRestore();
  }
  await store.flush();
});

test("an edit on a branch is answered only once the file has it", async () => {
  const writer = heldWriter();
  const store = new ModelStore(dir, () => {}, writer.write);
  await store.create("m-durable-4", "blank");
  const host = await store.host("m-durable-4");
  const branch = await host.registry.create({ baseModelId: "m-durable-4", name: "Option B", baseRevision: 0, createdBy: sam.id });
  const hub = await store.hubFor("m-durable-4", branch.modelId);
  if (!hub) throw new Error("no hub for the branch");
  const a = page(hub, branch.modelId);
  await settle();

  writer.hold();
  a.client.submit(level("level-b", 3000));
  await settle();
  expect(a.outcomes).toEqual([]);

  writer.release();
  await a.drain();
  expect(a.outcomes.map((o) => o.status)).toEqual(["committed"]);

  const again = await new ModelStore(dir).host("m-durable-4");
  const reopened = await again.open(branch.modelId);
  expect(Object.keys((await reopened?.sequencer.head())?.elements ?? {})).toContain("level-b");
  await store.flush();
});

test("a deleted model's file is not written again by a page that is still connected", async () => {
  const store = new ModelStore(dir);
  await store.create("m-durable-5", "blank");
  const hub = await store.hubFor("m-durable-5", null);
  if (!hub) throw new Error("no hub");
  const a = page(hub, "m-durable-5");
  await settle();
  await store.remove("m-durable-5");

  const logged = jest.spyOn(console, "error").mockImplementation(() => {});
  try {
    a.client.submit(level("level-2", 3000));
    await a.drain();
    expect(a.outcomes).toEqual([]);
    await expect(new ModelStore(dir).head("m-durable-5")).rejects.toThrow();
  } finally {
    // A deleted file never comes back. Stop this page retrying its unsaved
    // edit while later durability tests run in the same worker.
    a.client.dispose();
    logged.mockRestore();
  }
});

test("browser saves and confirmSavedRevision share one write queue without colliding on disk", async () => {
  const writer = heldWriter();
  let inFlight = 0;
  let maxInFlight = 0;
  const serializedCheckWriter = async (target: string, data: readonly Buffer[]): Promise<void> => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      await writer.write(target, data);
    } finally {
      inFlight -= 1;
    }
  };

  const store = new ModelStore(dir, () => {}, serializedCheckWriter);
  await store.create("m-durable-queue", "blank");
  const hub = await store.hubFor("m-durable-queue", null);
  if (!hub) throw new Error("no hub");
  const a = page(hub, "m-durable-queue");
  await settle();

  const logged = jest.spyOn(console, "error").mockImplementation(() => {});
  try {
    writer.hold();
    a.client.submit(level("level-browser", 3000));
    await settle();

    // Concurrent agent commit + confirmSavedRevision arrive while the browser edit write is still held on disk.
    const host = await store.host("m-durable-queue");
    const agentCommitPromise = host.main.sequencer.submit({
      idempotencyKey: "agent-queue-1",
      baseRevision: 1,
      actor: { id: "agent", name: "Agent", kind: "agent" },
      command: level("level-agent", 6000),
    });
    const confirmedPromise = store.confirmSavedRevision("m-durable-queue", 2);
    await settle();

    writer.release();
    const [agentCommit, confirmed] = await Promise.all([agentCommitPromise, confirmedPromise]);
    await a.drain();

    expect(agentCommit.status).toBe("committed");
    expect(confirmed).toBe(true);
    expect(a.outcomes.map((o) => o.status)).toEqual(["committed"]);
    expect(maxInFlight).toBe(1);
    expect(logged).not.toHaveBeenCalled();

    const reopened = await new ModelStore(dir).head("m-durable-queue");
    expect(reopened.revision).toBe(2);
    expect(Object.keys(reopened.elements)).toEqual(expect.arrayContaining(["level-browser", "level-agent"]));
  } finally {
    logged.mockRestore();
    await store.flush();
  }
});

test("the first saved parent revision already includes the review receipt and branch closure, even after a failed write", async () => {
  const db = openDb(path.join(dir, "reviews.sqlite"));
  const modelId = "m-merge-review";
  const login = { userId: sam.id, tokenHash: "test-review-session" };
  const writer = heldWriter();
  const snapshots: unknown[] = [];
  const store = new ModelStore(dir, () => {}, async (target, data) => {
    await writer.write(target, data);
    snapshots.push(JSON.parse(Buffer.concat(data).toString()) as unknown);
  }, db);
  try {
    await db.createUser({ id: sam.id, displayName: sam.name, email: "sam@example.test", passwordHash: null });
    await db.createSession(login.tokenHash, sam.id, new Date(Date.now() + 60_000), "password");
    await db.createModel({ id: modelId, ownerId: sam.id, name: "Review" });
    await store.create(modelId, "blank");
    const host = await store.host(modelId);
    const ref = await host.registry.create({ baseModelId: modelId, baseRevision: 0, createdBy: sam.id, name: "Study" });
    const hub = await store.hubFor(modelId, ref.modelId);
    const book = await store.mergesFor(modelId);
    if (!hub || !book) throw new Error("Review missing");
    const branch = page(hub, ref.modelId);
    await branch.drain();
    branch.client.submit(level("level-study", 3000));
    await branch.drain();
    const result = await mergeLogin.run(login, () => branch.client.mergeRequest({ type: "merge_preview" }));
    if (result.type !== "merge_preview_result") throw new Error(JSON.stringify(result));
    const { branchId, branchName, branchHead, mainHead, baseRevision, parts } = result.preview;
    const digests = parts.map(p => p.deltaDigest);
    const proposed = await book.handle(login, { action: "propose", body: { branchId, branchName, branchHead, mainHead, baseRevision, digests } });
    if (!("id" in proposed) || typeof proposed.id !== "string") throw new Error("No proposal");
    const proposalId = proposed.id;
    const input = { branchHead, deltaDigest: digests[0]!, responsibilityId: null, decision: "approved" as const };
    const decision = await book.handle(login, { action: "decide", proposalId, input });
    expect(await book.handle(login, { action: "decide", proposalId, input })).toEqual(decision);

    // An admitted merge queued behind another operation must check the
    // session again at its turn, before it may mutate the parent.
    const gate = Promise.withResolvers<void>();
    const blocked = host.main.sequencer.serialize(() => gate.promise);
    const first = mergeLogin.run(login, () => branch.client.mergeRequest({ type: "merge_apply", proposalId }));
    await settle();
    await db.deleteSession(login.tokenHash);
    gate.resolve();
    await blocked;
    expect(await first).toMatchObject({ type: "merge_apply_result", allLanded: false, landed: [] });
    expect(await onDisk(modelId)).toBe(0);
    await db.createSession(login.tokenHash, sam.id, new Date(Date.now() + 60_000), "password");
    snapshots.length = 0;
    writer.state.failing = true;
    const before = writer.state.writes;
    const applied = mergeLogin.run(login, () => branch.client.mergeRequest({ type: "merge_apply", proposalId }));
    await settle();
    expect(writer.state.writes).toBeGreaterThan(before);
    expect(await onDisk(modelId)).toBe(0);
    writer.state.failing = false;
    expect(await applied).toMatchObject({ type: "merge_apply_result", allLanded: true });
    expect(snapshots[0]).toMatchObject({
      host: { main: { head: { revision: 1 } }, registry: { branches: [{ branchId, state: "merged" }] } },
      mergeRecords: { reviews: [{ id: proposalId, receipts: [{ allLanded: true, landed: [{ revision: 1, deltaDigest: digests[0] }] }] }] },
    });
    const restarted = new ModelStore(dir, undefined, undefined, db);
    expect(await (await restarted.mergesFor(modelId))!.handle(login, { action: "record", proposalId, input: { allLanded: true, digests } }))
      .toMatchObject({ status: "merged" });
    await restarted.flush();
  } finally {
    writer.state.failing = false;
    await store.flush();
    await db.close();
  }
}, 30_000);
