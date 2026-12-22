/**
 * @jest-environment node
 *
 * A page that doesn't read what a stored part type needs
 * (`partTypeProtocolFeatures`: formulas with inverse trigonometry, bodies and
 * joints, positions that set values) is told so
 * in words, and isn't sent the model as if it could read it: not in the
 * welcome, not in a wider area, not in catch-up. A page that reads it gets
 * the model as stored. Fails before: the hub sent the part type to every
 * page, and an older one took it by type and went live.
 */
import { DEFAULT_SETTINGS, exampleFloorDrain, exampleFoldingLeaves, planCommit, withUpgradePolicy, type Actor, type Command, type ModelState, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { POINT_READS_DELAY_MS } from "../src/point-reads-idle";
import { BranchService, InMemoryBranchRegistry, storeHistory } from "../src/branches";
import { DurableLog, GroupCommitMemoryStore, InMemoryCommitStore, Sequencer, SyncClient, SyncHub } from "../src";

const avery: Actor = { id: "user-avery", name: "Avery", kind: "human" };

function pause() {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  return { gate, release };
}

class GatedLog extends DurableLog {
  gate: Promise<void> | null = null;
  override wait(): Promise<void> {
    return this.gate ?? super.wait();
  }

  hold(): () => void {
    const { gate, release } = pause();
    this.gate = gate;
    return () => {
      this.gate = null;
      release();
    };
  }
}

// The idle point index also calls store.head() after each save. Delay only
// the welcome snapshot so a background read cannot consume this gate.
function holdNextSnapshot(sequencer: Sequencer, gate: Promise<void>) {
  const read = sequencer.headSnapshot.bind(sequencer);
  return jest.spyOn(sequencer, "headSnapshot").mockImplementationOnce(async () => {
    await gate;
    return read();
  });
}

function createLevel(sequencer: Sequencer, baseRevision: ModelState["revision"], id: string) {
  return sequencer.submit({ idempotencyKey: id, baseRevision, actor: avery, command: { type: "create_level", levelId: id, name: id, elevationMm: 3000 * baseRevision } });
}

async function settle(): Promise<void> {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
}

/** A page; `oldPage` drops the protocol from its hello (a page from before the feature). */
function attach(hub: SyncHub, id: string, oldPage: boolean) {
  const received: Array<{ readonly type?: string; readonly reason?: string; readonly model?: ModelState }> = [];
  const conn = {
    id,
    send: (data: string) => {
      received.push(JSON.parse(data));
      client.receive(data);
    },
  };
  const toServer = (data: string) => {
    const msg: unknown = JSON.parse(data);
    if (!oldPage || typeof msg !== "object" || msg === null || !("type" in msg) || msg.type !== "hello") return data;
    const { protocol: _dropped, ...rest } = Object.fromEntries(Object.entries(msg));
    return JSON.stringify(rest);
  };
  const client: SyncClient = new SyncClient({ send: (data) => void hub.handle(conn, toServer(data)), close: () => hub.leave(conn) }, avery, {}, 60_000, { clientSessionId: `${id}-session`, meter: null });
  hub.join(conn, { actorId: avery.id, canWrite: true });
  client.opened();
  return { client, received, conn };
}

/** A model with one part type placed. */
export function modelWith(partType: PartTypeDefinition, modelId: string): ModelState {
  let model: ModelState = { modelId, revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  let seq = 0;
  const send = (command: Command): void => {
    seq += 1;
    const d = planCommit(model, [], { idempotencyKey: `${modelId}-${seq}-key`, baseRevision: model.revision, actor: { id: "agent:test", name: "Agent", kind: "agent" }, command });
    if (!d.ok) throw new Error(d.error.message);
    model = d.model;
  };
  send({ type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
  withUpgradePolicy(() => true, () => send({ type: "place_part", partId: "p-1", typeId: "the-type", partType, levelId: "lvl-1", position: { x: 0, y: 0 }, mark: "P-1" }));
  return model;
}

const drain = exampleFloorDrain();
const trig: PartTypeDefinition = { ...drain, instanceParams: [...drain.instanceParams, { name: "theta", label: "Theta", kind: "angle", formula: "asin(0.5)" }] };

async function historicalRead(def: PartTypeDefinition): Promise<void> {
  const start = modelWith(def, "history-type");
  const store = new InMemoryCommitStore(start);
  const sequencer = await Sequencer.start(store);
  const branches = new BranchService({ modelId: start.modelId, registry: new InMemoryBranchRegistry(), history: storeHistory(store) });
  const hub = new SyncHub(sequencer, { branches });
  expect(await sequencer.submit({ idempotencyKey: "replace-type", baseRevision: start.revision, actor: avery, command: { type: "save_part_types", types: [{ typeId: "the-type", definition: drain }] } })).toMatchObject({ status: "committed" });
  const messages: Array<{ type: string; reason?: string }> = [];
  const conn = { id: "history", send: (data: string) => messages.push(JSON.parse(data)) };
  hub.join(conn, { actorId: avery.id, canWrite: false });
  await hub.handle(conn, JSON.stringify({ type: "hello", actor: avery, lastRevision: -1, protocol: { version: 1, features: ["history:revision_reads"] } }));
  await hub.handle(conn, JSON.stringify({ type: "state_at", requestId: "old", ids: ["the-type"], revision: start.revision }));
  await hub.handle(conn, JSON.stringify({ type: "state_at", requestId: "now", ids: ["the-type"], revision: "head" }));
  expect(messages.map((m) => m.type)).toEqual(["welcome", "request_refused", "state_at_result"]);
  expect(messages[1]?.reason).toMatch(/can't read/);
}
describe("a part type an older page can't read", () => {
  it("only welcomes a page that can read the full connector list", async () => {
    const dense: PartTypeDefinition = {
      ...drain,
      connectors: Array.from({ length: 25 }, (_, i) => ({ ...drain.connectors[0]!, id: "port" + i })),
    };
    const hub = new SyncHub(await Sequencer.start(new InMemoryCommitStore(modelWith(dense, "older-page-ports"))));
    const old = attach(hub, "old", true);
    const current = attach(hub, "current", false);
    await settle();
    expect(old.received.map((m) => m.type)).toEqual(["denied"]);
    const part = current.received.find((m) => m.type === "welcome")?.model?.elements["the-type"];
    expect(part?.kind === "part_type" && part.definition.connectors).toHaveLength(25);
  });

  it("refuses a historical inverse-trig record and keeps the readable session", () => historicalRead(trig));

  it("welcomes a literal catalog value named formula", async () => {
    const def = { ...drain, typeParams: [...drain.typeParams, { name: "formula", label: "Catalog entry", kind: "text" as const }], typeValues: { ...drain.typeValues, formula: "asin(0.5)" } };
    const hub = new SyncHub(await Sequencer.start(new InMemoryCommitStore(modelWith(def, "literal-text"))));
    const old = attach(hub, "old", true);
    await settle();
    expect(old.received.map((m) => m.type)).toEqual(["welcome"]);
  });
  it("an older page is told in words and sent no model; a current page gets it as stored", async () => {
    const hub = new SyncHub(await Sequencer.start(new InMemoryCommitStore(modelWith(trig, "older-page-trig"))));
    const old = attach(hub, "old", true);
    const current = attach(hub, "current", false);
    await settle();
    expect(old.received.map((m) => m.type)).toEqual(["denied"]);
    expect(old.received[0]?.reason).toMatch(/this version of the app can't read/);
    expect(current.received.find((m) => m.type === "welcome")?.model?.elements["the-type"]).toBeDefined();
  });

  it("refuses a historical schema 3 record and keeps the readable session", () => historicalRead(exampleFoldingLeaves()));
  it("a part that moves (bodies and joints) is one too", async () => {
    const hub = new SyncHub(await Sequencer.start(new InMemoryCommitStore(modelWith(exampleFoldingLeaves(), "older-page-mechanism"))));
    const old = attach(hub, "old", true);
    await settle();
    expect(old.received.map((m) => m.type)).toEqual(["denied"]);
  });

  it("positions that set values are one too, on a part that doesn't move", async () => {
    const opens: PartTypeDefinition = { ...drain, instanceParams: [{ name: "open_q", label: "Open", kind: "number", min: 0, max: 1, default: 0 }], positions: [{ id: "shut", name: "Shut", role: "closed", envelopes: [], values: { open_q: 0 } }] };
    const hub = new SyncHub(await Sequencer.start(new InMemoryCommitStore(modelWith(opens, "older-page-positions"))));
    const old = attach(hub, "old", true);
    await settle();
    expect(old.received.map((m) => m.type)).toEqual(["denied"]);
  });

  it("catch-up and undo never carry a part type it can't read: a fresh copy when the head is readable, denied when it isn't", async () => {
    // Revision 2 stores the trig type; revision 3 replaces it with a plain one, so its before-image is the trig type.
    const sequencer = await Sequencer.start(new InMemoryCommitStore(modelWith(trig, "older-page-history")));
    const hub = new SyncHub(sequencer);
    const submit = (key: string, command: Command) => sequencer.submit({ idempotencyKey: key, baseRevision: 0 as ModelState["revision"], actor: avery, command });
    expect(await submit("history-plain-key", { type: "save_part_types", types: [{ typeId: "the-type", definition: drain }] })).toMatchObject({ status: "committed" });
    const old = attach(hub, "old", true);
    await settle();
    expect(old.received.map((m) => m.type)).toEqual(["welcome"]);
    const readsTrig = (): boolean => old.received.some((m) => JSON.stringify(m).includes("asin("));
    // Catch-up from revision 2 would send revision 3, whose before-image it can't read: it gets a fresh copy instead.
    await hub.handle(old.conn, JSON.stringify({ type: "sync", fromRevision: 2 }));
    await settle();
    expect(readsTrig()).toBe(false);
    expect(old.received.filter((m) => m.type === "welcome")).toHaveLength(2);
    // Undoing revision 3 puts the trig type back: the page is told in words, not sent it.
    expect(await submit("history-undo-key", { type: "undo", revision: 3 })).toMatchObject({ status: "committed" });
    await settle();
    expect(readsTrig()).toBe(false);
    expect(old.received.at(-1)).toMatchObject({ type: "denied", reason: expect.stringMatching(/this version of the app can't read/) });
  });

  it("a batch command that carries a part type it can't read is never sent to it, though the records it leaves are readable (Astra r3 new 3)", async () => {
    // One revision saves the trig type and then a plain one in its place: the record and its before-image are readable,
    // the command's first step isn't. (Committed where every peer reads trig; the page opens afterwards.)
    const start = modelWith(drain, "older-page-batch");
    const batch: Command = { type: "batch_edits", commands: [{ type: "save_part_types", types: [{ typeId: "the-type", definition: trig }] }, { type: "save_part_types", types: [{ typeId: "the-type", definition: drain }] }] };
    const d = withUpgradePolicy(() => true, () => planCommit(start, [], { idempotencyKey: "batch-trig-key", baseRevision: start.revision, actor: avery, command: batch }));
    if (!d.ok) throw new Error(d.error.message);
    expect(JSON.stringify(d.changeset.elements)).not.toContain("asin(");
    expect(JSON.stringify(d.changeset.command)).toContain("asin(");
    const hub = new SyncHub(await Sequencer.start(new InMemoryCommitStore(d.model, [d.changeset])));
    // A page that opens at the readable head and catches up across it gets a fresh copy instead.
    const late = attach(hub, "late", true);
    await settle();
    expect(late.received.map((m) => m.type)).toEqual(["welcome"]);
    await hub.handle(late.conn, JSON.stringify({ type: "sync", fromRevision: 2 }));
    await settle();
    expect(late.received.some((m) => JSON.stringify(m).includes("asin("))).toBe(false);
    expect(late.received.map((m) => m.type)).toEqual(["welcome", "welcome"]);
  });

  it("recovery never shows a page its own held, not yet durable, change: it waits for it (Astra r3 new 10)", async () => {
    const log = new GatedLog(modelWith(trig, "older-page-held"));
    const sequencer = await Sequencer.start(new GroupCommitMemoryStore(log));
    const hub = new SyncHub(sequencer);
    // Revision 3 replaces the trig type with a plain one: durable.
    await sequencer.submit({ idempotencyKey: "held-plain-key", baseRevision: 0 as ModelState["revision"], actor: avery, command: { type: "save_part_types", types: [{ typeId: "the-type", definition: drain }] } });
    const old = attach(hub, "old", true);
    await settle();
    expect(old.received.map((m) => m.type)).toEqual(["welcome"]);
    // The page's own new level is revision 4, held until it is durable.
    const flush = log.hold();
    const level = sequencer.submit({ idempotencyKey: "held-level-key", baseRevision: 3 as ModelState["revision"], actor: avery, command: { type: "create_level", levelId: "lvl-2", name: "Level 2", elevationMm: 3000 } });
    await settle();
    // Catching up across revision 3's unreadable before-image needs a fresh copy: not of revision 4 while it is held.
    await hub.handle(old.conn, JSON.stringify({ type: "sync", fromRevision: 2 }));
    await settle();
    const welcomes = () => old.received.filter((m): m is { type: "welcome"; model: ModelState; durableRevision: number } => m.type === "welcome");
    expect(welcomes().every((w) => w.model.revision <= w.durableRevision)).toBe(true);
    expect(welcomes().some((w) => w.model.elements["lvl-2"])).toBe(false);
    // Once it is durable, the page gets its fresh copy with its level in it.
    flush();
    await level;
    await settle();
    expect(welcomes().at(-1)?.model.elements["lvl-2"]).toBeDefined();
    expect(welcomes().every((w) => w.model.revision <= w.durableRevision)).toBe(true);
    expect(old.received.some((m) => JSON.stringify(m).includes("asin("))).toBe(false);
  });

  it("a drained queue that ends at a readable durable head recovers there instead of refusing the page (Astra r3 new 10)", async () => {
    const log = new GatedLog(modelWith(drain, "older-page-drain"));
    const sequencer = await Sequencer.start(new GroupCommitMemoryStore(log));
    const hub = new SyncHub(sequencer);
    // Revision 3 saves the trig type and revision 4 a plain one, with no page open.
    const save = (key: string, definition: PartTypeDefinition, base: number) => sequencer.submit({ idempotencyKey: key, baseRevision: base as ModelState["revision"], actor: avery, command: { type: "save_part_types", types: [{ typeId: "the-type", definition }] } });
    await save("drain-trig-key", trig, 2);
    await save("drain-plain-key", drain, 3);
    const old = attach(hub, "old", true);
    await settle();
    expect(old.received.map((m) => m.type)).toEqual(["welcome"]);
    // Two undos behind one flush: revision 5 puts the trig type back, revision 6 the plain one.
    const flush = log.hold();
    const first = sequencer.submit({ idempotencyKey: "drain-undo-1-key", baseRevision: 4 as ModelState["revision"], actor: avery, command: { type: "undo", revision: 4 } });
    await settle();
    const second = sequencer.submit({ idempotencyKey: "drain-undo-2-key", baseRevision: 5 as ModelState["revision"], actor: avery, command: { type: "undo", revision: 3 } });
    await settle();
    flush();
    await first;
    await second;
    await settle();
    expect(old.received.some((m) => JSON.stringify(m).includes("asin("))).toBe(false);
    expect(old.received.map((m) => m.type)).not.toContain("denied");
    expect(old.received.at(-1)).toMatchObject({ type: "welcome" });
  });

  it("defers a recovery welcome when a new own edit is held during its head read", async () => {
    const log = new GatedLog(modelWith(trig, "recovery-head-race"));
    const store = new GroupCommitMemoryStore(log);
    const sequencer = await Sequencer.start(store, { windowMs: 0 });
    const hub = new SyncHub(sequencer);
    await sequencer.submit({ idempotencyKey: "race-plain", baseRevision: 2 as ModelState["revision"], actor: avery, command: { type: "save_part_types", types: [{ typeId: "the-type", definition: drain }] } });
    const old = attach(hub, "old", true);
    await settle();
    const welcomes = () => old.received.filter((m) => m.type === "welcome");
    expect(welcomes().map((w) => w.model?.revision)).toEqual([3]);

    const flushFirst = log.hold();
    const first = createLevel(sequencer, (await store.head()).revision, "lvl-first");
    await settle();
    await hub.handle(old.conn, JSON.stringify({ type: "sync", fromRevision: 2 }));

    const { gate: readGate, release: readHead } = pause();
    const pendingRead = holdNextSnapshot(sequencer, readGate);
    flushFirst();
    await first;
    expect(pendingRead).toHaveBeenCalled();

    const flushSecond = log.hold();
    const second = createLevel(sequencer, (await store.head()).revision, "lvl-second");
    await settle();
    expect((await store.head()).revision).toBe(5);
    expect(store.durableRevision()).toBe(4);
    readHead();
    await settle();
    const beforeFlush = welcomes();
    flushSecond();
    await second;
    await settle();

    expect(beforeFlush.map((w) => w.model?.revision)).toEqual([3]);
    expect(welcomes().map((w) => w.model?.revision)).toEqual([3, 5]);
    expect(welcomes().at(-1)?.model?.elements["lvl-second"]).toBeDefined();
  });

  it("defers a recovery welcome when another person's edit is held during its head read", async () => {
    const log = new GatedLog(modelWith(trig, "recovery-foreign-race"));
    const store = new GroupCommitMemoryStore(log);
    const sequencer = await Sequencer.start(store, { windowMs: 0 });
    const hub = new SyncHub(sequencer);
    await sequencer.submit({ idempotencyKey: "foreign-plain", baseRevision: 2 as ModelState["revision"], actor: avery, command: { type: "save_part_types", types: [{ typeId: "the-type", definition: drain }] } });
    const old = attach(hub, "old", true);
    await settle();
    const welcomes = () => old.received.filter((m) => m.type === "welcome");
    expect(welcomes().map((w) => w.model?.revision)).toEqual([3]);

    const flushOwn = log.hold();
    const own = createLevel(sequencer, (await store.head()).revision, "lvl-own");
    await settle();
    await hub.handle(old.conn, JSON.stringify({ type: "sync", fromRevision: 2 }));

    const { gate: readGate, release: readHead } = pause();
    const pendingRead = holdNextSnapshot(sequencer, readGate);
    flushOwn();
    await own;
    expect(pendingRead).toHaveBeenCalled();

    // Bea is not this page's person, so the own-edit barrier does not hold her edit back.
    const flushForeign = log.hold();
    const foreign = sequencer.submit({ idempotencyKey: "lvl-foreign", baseRevision: (await store.head()).revision, actor: { id: "user-bea", name: "Bea", kind: "human" },
      command: { type: "create_level", levelId: "lvl-foreign", name: "lvl-foreign", elevationMm: 6000 } });
    await settle();
    expect((await store.head()).revision).toBe(5);
    expect(store.durableRevision()).toBe(4);
    readHead();
    await settle();
    const beforeFlush = welcomes();
    flushForeign();
    await foreign;
    await settle();

    expect(beforeFlush.map((w) => w.model?.revision)).toEqual([3]);
    expect(welcomes().map((w) => w.model?.revision)).toEqual([3, 5]);
    expect(welcomes().at(-1)).toMatchObject({ durableRevision: 5 });
    expect(welcomes().at(-1)?.model?.elements["lvl-foreign"]).toBeDefined();
  });

  it("a fresh copy that runs out of stale reads on a quiet model is retried, not stranded until the next edit", async () => {
    const sequencer = await Sequencer.start(new InMemoryCommitStore(modelWith(trig, "stranded-recovery")));
    const hub = new SyncHub(sequencer);
    await sequencer.submit({ idempotencyKey: "stranded-plain", baseRevision: 0 as ModelState["revision"], actor: avery, command: { type: "save_part_types", types: [{ typeId: "the-type", definition: drain }] } });
    const old = attach(hub, "old", true);
    await settle();
    const welcomes = () => old.received.filter((m) => m.type === "welcome").map((w) => w.model?.revision);
    expect(welcomes()).toEqual([3]);

    // A head read that lags behind what the hub has already seen saved, four times running: the read limit.
    const stale = await sequencer.headSnapshot();
    expect(await createLevel(sequencer, 3 as ModelState["revision"], "lvl-saved")).toMatchObject({ status: "committed" });
    await settle();
    const reads = jest.spyOn(sequencer, "headSnapshot");
    for (let i = 0; i < 4; i++) reads.mockResolvedValueOnce(stale);
    try {
      // Catch-up across revision 3 needs a fresh copy; every read comes back stale, so the page is told "unavailable".
      await hub.handle(old.conn, JSON.stringify({ type: "sync", fromRevision: 2 }));
      // handle awaits the whole first attempt. Don't let the scheduled retry overtake this check.
      expect(old.received.at(-1)?.type).toBe("unavailable");
      // Nobody edits again. The fresh copy still arrives.
      for (let i = 0; i < 200 && welcomes().length < 2; i++) await new Promise((r) => setTimeout(r, 25));
      expect(welcomes()).toEqual([3, 4]);
      expect(old.received.filter((m) => m.type === "welcome").at(-1)?.model?.elements["lvl-saved"]).toBeDefined();
    } finally {
      reads.mockRestore();
      hub.leave(old.conn);
    }
  });

  it("a model with nothing new opens on an older page as before", async () => {
    const hub = new SyncHub(await Sequencer.start(new InMemoryCommitStore(modelWith(drain, "older-page-plain"))));
    const old = attach(hub, "old", true);
    await settle();
    expect(old.received.map((m) => m.type)).toContain("welcome");
  });

  it("refreshes a recovery snapshot captured before a newer revision was delivered", async () => {
    const log = new GatedLog(modelWith(trig, "stale-recovery-head"));
    const store = new GroupCommitMemoryStore(log);
    const sequencer = await Sequencer.start(store, { windowMs: 0 });
    const hub = new SyncHub(sequencer);
    await sequencer.submit({ idempotencyKey: "plain-head", baseRevision: (await store.head()).revision, actor: avery, command: { type: "save_part_types", types: [{ typeId: "the-type", definition: drain }] } });
    const old = attach(hub, "old", true);
    await settle();

    const flush = log.hold();
    const first = createLevel(sequencer, (await store.head()).revision, "first-level");
    await settle();
    await hub.handle(old.conn, JSON.stringify({ type: "sync", fromRevision: 2 }));

    const { gate, release: returnHead } = pause();
    const read = sequencer.headSnapshot.bind(sequencer);
    const pending = jest.spyOn(sequencer, "headSnapshot").mockImplementationOnce(async () => {
      const captured = await read();
      expect(captured.model.revision).toBe(4);
      await gate;
      return captured;
    });
    flush();
    await first;
    expect(pending).toHaveBeenCalled();
    await createLevel(sequencer, (await store.head()).revision, "second-level");
    returnHead();
    await settle();

    const welcomes = old.received.filter((message) => message.type === "welcome");
    expect(welcomes.map((message) => message.model?.revision)).toEqual([3, 5]);
    expect(welcomes.at(-1)?.model?.elements["second-level"]).toBeDefined();
  });

  it("welcomes a new store epoch after its revision resets from 3 to 2", async () => {
    const initial = modelWith(drain, "reset-welcome");
    const store = new InMemoryCommitStore(initial);
    const sequencer = await Sequencer.start(store);
    let epoch = "original";
    const snapshots = Object.assign(store, {
      headSnapshot: () => {
        const capturedEpoch = epoch;
        return store.head().then((model) => ({ model, epoch: capturedEpoch }));
      },
    });
    const hub = new SyncHub(sequencer);
    await createLevel(sequencer, initial.revision, "original-level");
    const first = attach(hub, "first", false);
    await settle();
    expect(first.received.at(-1)?.model?.revision).toBe(3);

    const oldHead = await snapshots.headSnapshot();
    const { gate, release: returnHead } = pause();
    const head = jest.spyOn(snapshots, "headSnapshot").mockImplementationOnce(async () => {
      await gate;
      return oldHead;
    });
    const delayed = attach(hub, "delayed", false);
    await settle();
    expect(head).toHaveBeenCalledTimes(1);

    epoch = "replacement";
    let reads = 0;
    head.mockImplementation(async () => {
      if (++reads > 4) throw new Error("welcome read kept retrying after reset");
      return { model: initial, epoch };
    });
    const second = attach(hub, "second", false);
    await settle();
    returnHead();
    await settle();
    expect(second.received).toEqual([expect.objectContaining({ type: "welcome", model: expect.objectContaining({ revision: 2 }) })]);
    expect(delayed.received).toEqual(second.received);
    expect(reads).toBe(2);
    for (const page of [first, delayed, second]) page.client.dispose();
  });

  it("bounds welcome retries for a stale snapshot in the same epoch", async () => {
    const initial = modelWith(drain, "stale-welcome");
    const store = new InMemoryCommitStore(initial);
    const sequencer = await Sequencer.start(store);
    const hub = new SyncHub(sequencer);
    jest.useFakeTimers({ doNotFake: ["setImmediate", "nextTick", "queueMicrotask"] });
    try {
      await createLevel(sequencer, initial.revision, "new-level");
      const reads = jest.spyOn(sequencer, "headSnapshot");
      for (let i = 0; i < 4; i++) reads.mockResolvedValueOnce({ model: initial });
      const page = attach(hub, "stale", false);
      try {
        // Reproduce the idle index read during the wait before the welcome retry.
        await jest.advanceTimersByTimeAsync(POINT_READS_DELAY_MS);
        expect(page.received.map(({ type }) => type)).toEqual(["unavailable"]);
        expect(reads).toHaveBeenCalledTimes(4);

        // The fifth snapshot belongs to the later recovery attempt.
        await jest.advanceTimersByTimeAsync(1_000);
        expect(reads).toHaveBeenCalledTimes(5);
        expect(page.received.map(({ type }) => type)).toEqual(["unavailable", "welcome"]);
        expect(page.received.at(-1)?.model?.elements["new-level"]).toBeDefined();
      } finally {
        page.client.dispose();
        reads.mockRestore();
      }
    } finally {
      jest.useRealTimers();
    }
  });

  it("keeps the current model's held edit out of head and explicit history reads until durable", async () => {
    const initial = modelWith(drain, "state-at-durability");
    const log = new GatedLog(initial);
    const store = new GroupCommitMemoryStore(log);
    const sequencer = await Sequencer.start(store, { windowMs: 0 });
    const branches = new BranchService({ modelId: initial.modelId, registry: new InMemoryBranchRegistry(), history: storeHistory(store) });
    const hub = new SyncHub(sequencer, { branches });
    const messages: unknown[] = [];
    const conn = { id: "history-page", send: (data: string) => messages.push(JSON.parse(data)) };
    hub.join(conn, { actorId: avery.id, canWrite: true });
    await hub.handle(conn, JSON.stringify({ type: "hello", actor: avery, lastRevision: -1 }));
    const read = (requestId: string, revision: "head" | number) =>
      hub.handle(conn, JSON.stringify({ type: "state_at", requestId, ids: ["held-level"], revision }));
    const flush = log.hold();
    const edit = createLevel(sequencer, initial.revision, "held-level");
    try {
      await settle();
      expect((await store.head()).revision).toBe(3);
      expect(store.durableRevision()).toBe(2);
      await read("before-flush", "head");
      await read("requested-held-revision", 3);
    } finally {
      flush();
      await edit;
    }
    await read("after-flush", "head");
    expect(messages).toContainEqual(expect.objectContaining({ type: "state_at_result", requestId: "before-flush", revision: 2, elements: { "held-level": null } }));
    expect(messages).toContainEqual(expect.objectContaining({ type: "request_refused", requestId: "requested-held-revision", reason: expect.stringMatching(/saved/) }));
    expect(messages).toContainEqual(expect.objectContaining({ type: "state_at_result", requestId: "after-flush", revision: 3, elements: { "held-level": expect.objectContaining({ kind: "level" }) } }));
  });

  it("holds a history read that names this copy, and reads another copy past this copy's held edit", async () => {
    const initial = modelWith(drain, "state-at-copies");
    const log = new GatedLog(initial);
    const store = new GroupCommitMemoryStore(log);
    const sequencer = await Sequencer.start(store, { windowMs: 0 });
    const registry = new InMemoryBranchRegistry();
    const other = await registry.create({ baseModelId: initial.modelId, name: "Other copy", baseRevision: initial.revision, createdBy: avery.id });
    // Another copy, at revision 5: its revisions are not this hub's to hold back.
    const otherStore = new InMemoryCommitStore({ ...modelWith(drain, other.modelId), revision: 5 as ModelState["revision"] });
    const branches = new BranchService({
      modelId: initial.modelId,
      registry,
      history: storeHistory(store),
      historyOfBranch: async (branchId) => (branchId === other.branchId ? { history: storeHistory(otherStore), branch: other } : null),
    });
    const hub = new SyncHub(sequencer, { branches });
    const messages: unknown[] = [];
    const conn = { id: "copies-page", send: (data: string) => messages.push(JSON.parse(data)) };
    hub.join(conn, { actorId: avery.id, canWrite: true });
    await hub.handle(conn, JSON.stringify({ type: "hello", actor: avery, lastRevision: -1 }));
    const read = (requestId: string, revision: "head" | number, model: "main" | { readonly branchId: string }) =>
      hub.handle(conn, JSON.stringify({ type: "state_at", requestId, ids: ["held-level", "p-1"], revision, model }));
    const flush = log.hold();
    const edit = createLevel(sequencer, initial.revision, "held-level");
    try {
      await settle();
      expect((await store.head()).revision).toBe(3);
      expect(store.durableRevision()).toBe(2);
      // On Main, "main" names this copy.
      await read("main-head", "head", "main");
      await read("main-held-revision", 3, "main");
      await read("other-head", "head", { branchId: other.branchId });
      await read("other-at-5", 5, { branchId: other.branchId });
    } finally {
      flush();
      await edit;
    }
    expect(messages).toContainEqual(expect.objectContaining({ type: "state_at_result", requestId: "main-head", revision: 2, elements: expect.objectContaining({ "held-level": null }) }));
    expect(messages).toContainEqual(expect.objectContaining({ type: "request_refused", requestId: "main-held-revision", reason: expect.stringMatching(/saved/) }));
    expect(messages).toContainEqual(expect.objectContaining({ type: "state_at_result", requestId: "other-head", revision: 5, elements: expect.objectContaining({ "p-1": expect.objectContaining({ kind: "part" }) }) }));
    expect(messages).toContainEqual(expect.objectContaining({ type: "state_at_result", requestId: "other-at-5", revision: 5 }));
  });

  it("does not catch up across an own edit held while history was being read", async () => {
    const log = new GatedLog(modelWith(drain, "catch-up-durability"));
    const store = new GroupCommitMemoryStore(log);
    const sequencer = await Sequencer.start(store, { windowMs: 0 });
    const hub = new SyncHub(sequencer);
    const page = attach(hub, "page", false);
    await settle();
    const { gate, release: returnHistory } = pause();
    const changes = store.changesSince.bind(store);
    jest.spyOn(store, "changesSince").mockImplementationOnce(async (from) => {
      await gate;
      return changes(from);
    });
    const catchUp = hub.handle(page.conn, JSON.stringify({ type: "sync", fromRevision: 2 }));

    const flush = log.hold();
    const edit = createLevel(sequencer, (await store.head()).revision, "held-level");
    await settle();
    expect((await store.head()).revision).toBe(3);
    expect(store.durableRevision()).toBe(2);
    returnHistory();
    await catchUp;
    const beforeFlush = page.received.map((message) => message.type);
    flush();
    await edit;
    await settle();

    expect(beforeFlush).toEqual(["welcome"]);
    expect(page.received.map((message) => message.type)).toEqual(["welcome", "changeset"]);
  });
});
