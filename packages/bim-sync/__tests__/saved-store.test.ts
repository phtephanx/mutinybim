/**
 * @jest-environment node
 *
 * A host that saves its own state (the single-machine hosted app's file)
 * starts the in-memory host with a save function. An edit is then decided in
 * memory and shown to others at once, but it is durable, and its author is
 * answered, only when the save that holds it has landed.
 *
 * Fails without the change: the in-memory host took no save function, so the
 * commit boundary was memory and the durable revision was always the head.
 */
import type { CommandRequest, ModelState } from "@permitzip/bim-kernel";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import { InMemoryBranchHost, PipelineBrokenError, SavedInMemoryCommitStore, Sequencer, type CommitOutcome, type InMemoryHostSnapshot } from "../src";
import { avery, settle } from "./support/b8-branch-host";

const cfm = (key: string, baseRevision: number, value: number, terminalId = "sd-1"): CommandRequest => ({
  idempotencyKey: key,
  baseRevision,
  actor: avery,
  command: { type: "set_terminal_cfm", terminalId, cfm: value },
});

/** A save the test lets through by hand. */
function heldSave() {
  let waiting: { readonly resolve: () => void; readonly reject: (err: Error) => void }[] = [];
  const state = { calls: 0 };
  return {
    state,
    save: (): Promise<void> => {
      state.calls += 1;
      return new Promise<void>((resolve, reject) => waiting.push({ resolve, reject }));
    },
    land: () => {
      const now = waiting;
      waiting = [];
      for (const w of now) w.resolve();
    },
    fail: (message: string) => {
      const now = waiting;
      waiting = [];
      for (const w of now) w.reject(new Error(message));
    },
  };
}

function answerOf(promise: Promise<CommitOutcome>): { outcome: CommitOutcome | null; error: unknown } {
  const seen: { outcome: CommitOutcome | null; error: unknown } = { outcome: null, error: null };
  promise.then(
    (outcome) => (seen.outcome = outcome),
    (err: unknown) => (seen.error = err),
  );
  return seen;
}

describe("SavedInMemoryCommitStore behind a sequencer", () => {
  it.each([true, false])("settled waits for an edit submitted before the barrier (grouped: %s)", async (grouped) => {
    const start = createDemoModel("site-1");
    const host = await InMemoryBranchHost.start(start, {}, null, {}, undefined, grouped ? { save: async () => {} } : null);
    const { sequencer } = host.main;
    expect(sequencer.groupCommit()).toBe(grouped);
    const gate = Promise.withResolvers<void>();
    const sent = sequencer.submit(cfm("barrier-edit", start.revision, 500), {
      recheck: async () => { await gate.promise; return null; },
    });
    // No event-loop turn between submit and settled. A grouped edit can
    // still be awaiting its prior-outcome read outside the decision queue.
    let returned = false;
    const barrier = sequencer.settled().then(() => { returned = true; });
    await settle();
    expect(returned).toBe(false);
    gate.resolve();
    await barrier;
    expect((await sequencer.head()).revision).toBe(start.revision + 1);
    expect((await sent).status).toBe("committed");
  });

  it("shows an edit at once and calls it durable only after the save lands", async () => {
    const held = heldSave();
    const start = createDemoModel("site-1");
    const sequencer = await Sequencer.start(new SavedInMemoryCommitStore(start, [], held.save));
    expect(sequencer.groupCommit()).toBe(true);
    const shown: number[] = [];
    const durable: number[] = [];
    sequencer.onCommit((cs) => shown.push(cs.revision));
    sequencer.onDurable((revision) => durable.push(revision));

    const first = answerOf(sequencer.submit(cfm("k-1", start.revision, 500)));
    await settle();
    expect(shown).toEqual([start.revision + 1]);
    expect((await sequencer.head()).revision).toBe(start.revision + 1);
    expect(sequencer.durableRevision(999)).toBe(start.revision);
    expect(first.outcome).toBeNull();
    expect(durable).toEqual([]);

    // Two more arrive while the save is out: they go in one more save, not two.
    const second = answerOf(sequencer.submit(cfm("k-2", start.revision + 1, 510)));
    const third = answerOf(sequencer.submit(cfm("k-3", start.revision + 2, 520)));
    await settle();
    expect(held.state.calls).toBe(1);

    held.land();
    await settle();
    expect(first.outcome).toMatchObject({ status: "committed", revision: start.revision + 1 });
    expect(sequencer.durableRevision(999)).toBe(start.revision + 1);
    expect(second.outcome).toBeNull();
    expect(held.state.calls).toBe(2);

    held.land();
    await settle();
    expect([second.outcome?.status, third.outcome?.status]).toEqual(["committed", "committed"]);
    expect(sequencer.durableRevision(999)).toBe(start.revision + 3);
    expect(durable).toEqual([start.revision + 1, start.revision + 3]);
  });

  it("answers a refusal without a save, and a repeated key with the first answer", async () => {
    const held = heldSave();
    const start = createDemoModel("site-1");
    const sequencer = await Sequencer.start(new SavedInMemoryCommitStore(start, [], held.save));
    const refused = await sequencer.submit(cfm("k-bad", start.revision, 500, "no-such-terminal"));
    expect(refused.status).toBe("rejected");
    expect(held.state.calls).toBe(0);
    expect((await sequencer.head()).revision).toBe(start.revision);

    const first = answerOf(sequencer.submit(cfm("k-1", start.revision, 500)));
    await settle();
    held.land();
    await settle();
    expect(first.outcome).toMatchObject({ status: "committed", revision: start.revision + 1 });
    expect(await sequencer.submit(cfm("k-1", start.revision, 500))).toMatchObject({ status: "committed", revision: start.revision + 1 });
    expect(held.state.calls).toBe(1);
    expect((await sequencer.head()).revision).toBe(start.revision + 1);
  });

  it("stops taking edits when a save fails, and never says saved", async () => {
    const held = heldSave();
    const start = createDemoModel("site-1");
    const sequencer = await Sequencer.start(new SavedInMemoryCommitStore(start, [], held.save));
    const logged = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      const first = answerOf(sequencer.submit(cfm("k-1", start.revision, 500)));
      await settle();
      held.fail("the disk is full");
      await settle();
      expect(first.outcome).toBeNull();
      expect(first.error).toBeInstanceOf(PipelineBrokenError);
      expect(sequencer.durableRevision(999)).toBe(start.revision);
      await expect(sequencer.submit(cfm("k-2", start.revision, 510))).rejects.toBeInstanceOf(PipelineBrokenError);
    } finally {
      logged.mockRestore();
    }
  });

  it("with group commit off, takes an edit back out when its save fails", async () => {
    const held = heldSave();
    const start = createDemoModel("site-1");
    const sequencer = await Sequencer.start(new SavedInMemoryCommitStore(start, [], held.save), { enabled: false });
    expect(sequencer.groupCommit()).toBe(false);
    const logged = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      const first = answerOf(sequencer.submit(cfm("k-1", start.revision, 500)));
      await settle();
      held.fail("the disk is full");
      await settle();
      expect(first.error).toBeInstanceOf(Error);
      expect((await sequencer.head()).revision).toBe(start.revision);
      expect(await sequencer.changesSince(start.revision)).toEqual([]);

      // The same key is decided again, and answered once its save lands.
      const again = answerOf(sequencer.submit(cfm("k-1", start.revision, 500)));
      await settle();
      expect(again.outcome).toBeNull();
      held.land();
      await settle();
      expect(again.outcome).toMatchObject({ status: "committed", revision: start.revision + 1 });
    } finally {
      logged.mockRestore();
    }
  });
});

describe("an in-memory host started with a save function", () => {
  async function startSaved(model: ModelState = createDemoModel("site-1")) {
    const saved: InMemoryHostSnapshot[] = [];
    const held = heldSave();
    const started: { host: InMemoryBranchHost | null } = { host: null };
    const host = await InMemoryBranchHost.start(model, {}, null, {}, undefined, {
      save: async () => {
        // As a host writing a file does: read the snapshot, then wait for the write.
        if (started.host) saved.push(JSON.parse(JSON.stringify(await started.host.snapshot())) as InMemoryHostSnapshot);
        await held.save();
      },
    });
    started.host = host;
    return { host, saved, held, start: model };
  }

  it("saves a snapshot that holds the edit before its author is answered, on Main and on a copy", async () => {
    const { host, saved, held, start } = await startSaved();
    const onMain = answerOf(host.main.sequencer.submit(cfm("k-main", start.revision, 500)));
    await settle();
    expect(saved.map((s) => [s.main.head.revision, s.main.history.map((c) => c.revision)])).toEqual([[start.revision + 1, [start.revision + 1]]]);
    expect(onMain.outcome).toBeNull();
    held.land();
    await settle();
    expect(onMain.outcome).toMatchObject({ status: "committed" });

    const branch = await host.registry.create({ baseModelId: "site-1", name: "Option B", baseRevision: start.revision + 1, createdBy: avery.id });
    const copy = await host.open(branch.modelId);
    if (!copy) throw new Error("copy not served");
    expect(copy.sequencer.groupCommit()).toBe(true);
    const onCopy = answerOf(copy.sequencer.submit(cfm("k-copy", start.revision + 1, 420, "sd-2")));
    await settle();
    expect(saved.at(-1)?.copies[branch.modelId]?.map((c) => c.idempotencyKey)).toEqual(["k-copy"]);
    expect(onCopy.outcome).toBeNull();
    expect(copy.sequencer.durableRevision(999)).toBe(start.revision + 1);
    held.land();
    await settle();
    expect(onCopy.outcome).toMatchObject({ status: "committed" });

    // A host started again from the last save answers both keys as before, and edits nothing twice.
    const last = saved.at(-1);
    if (!last) throw new Error("nothing was saved");
    const again = await InMemoryBranchHost.start(start, {}, null, {}, last);
    expect(await again.main.sequencer.submit(cfm("k-main", start.revision, 500))).toMatchObject({ status: "committed", revision: start.revision + 1 });
    expect((await again.main.sequencer.head()).revision).toBe(start.revision + 1);
  });

  it("drain waits for the saves of Main and of every open copy", async () => {
    const { host, held, start } = await startSaved();
    const branch = await host.registry.create({ baseModelId: "site-1", name: "Option B", baseRevision: start.revision, createdBy: avery.id });
    const copy = await host.open(branch.modelId);
    if (!copy) throw new Error("copy not served");
    const onMain = answerOf(host.main.sequencer.submit(cfm("k-main", start.revision, 500)));
    const onCopy = answerOf(copy.sequencer.submit(cfm("k-copy", start.revision, 420, "sd-2")));
    let drained = false;
    const draining = host.drain().then(() => (drained = true));
    await settle();
    expect(drained).toBe(false);
    for (let i = 0; i < 10 && !drained; i++) {
      held.land();
      await settle();
    }
    await draining;
    expect([onMain.outcome?.status, onCopy.outcome?.status]).toEqual(["committed", "committed"]);
  });

  it("is unchanged without one: the commit boundary is memory", async () => {
    const start = createDemoModel("site-1");
    const host = await InMemoryBranchHost.start(start);
    expect(host.main.sequencer.groupCommit()).toBe(false);
    expect(await host.main.sequencer.submit(cfm("k-1", start.revision, 500))).toMatchObject({ status: "committed" });
    await host.drain();
  });
});
