/** @jest-environment node */
import { spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { InMemoryBranchHost } from "@permitzip/bim-sync";
import type { Actor, Command } from "@permitzip/bim-kernel";
import { ModelStore } from "../src/models";

/**
 * A save is written in slices and from bytes kept from earlier saves. Neither
 * may cost an edit: whatever moment the process stops at, the file is one
 * whole save, and it holds every edit whose author was told "saved".
 * SAVE_CRASH_KILLS sets the number of kills for a longer drill.
 */
const KILLS = Number(process.env.SAVE_CRASH_KILLS ?? 4);
const modelId = "m-save-crash";
const sam: Actor = { id: "sam", name: "Sam", kind: "human" };
let dir: string;
let seq = 0;

beforeEach(async () => { dir = await mkdtemp(path.join(os.tmpdir(), "mutiny-save-crash-")); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

async function submit(host: InMemoryBranchHost, on: string, command: Command) {
  const { sequencer } = (await host.open(on)) ?? host.main;
  return sequencer.submit({ idempotencyKey: `seed-${(seq += 1)}-key`, baseRevision: (await sequencer.head()).revision, actor: sam, command });
}
const raise = (elevationMm: number): Command => ({ type: "update_level", levelId: "roof", elevationMm });

async function seed(store: ModelStore, revisions: number) {
  await store.create(modelId, "blank");
  const host = await store.host(modelId);
  expect((await submit(host, modelId, { type: "create_level", levelId: "roof", name: "Roof", elevationMm: 9000 })).status).toBe("committed");
  const branches = [];
  for (const name of ["Study A", "Study B"]) {
    const branch = await host.registry.create({ baseModelId: modelId, baseRevision: 1, createdBy: sam.id, name });
    branches.push(branch.modelId);
    for (let i = 1; i <= revisions; i += 1) expect((await submit(host, branch.modelId, raise(9000 + i))).status).toBe("committed");
  }
  return { host, branches };
}

/** Every line's revisions and edit keys, as a process starting now reads them. */
async function reopened() {
  const host = await new ModelStore(dir).host(modelId);
  const lines = new Map<string, { revision: number; keys: string[] }>();
  const snapshot = await host.snapshot();
  const read = async (on: string, history: typeof snapshot.main.history) => {
    const head = await ((await host.open(on)) ?? host.main).sequencer.head();
    const from = history[0]?.revision ?? 1;
    // No gap, no repeat, no edit out of order, and the head is the last of them.
    expect(history.map(changeset => changeset.revision)).toEqual(history.map((_, i) => from + i));
    expect(head.revision).toBe(history.at(-1)?.revision ?? head.revision);
    lines.set(on, { revision: head.revision, keys: history.map(changeset => changeset.idempotencyKey) });
  };
  await read(modelId, snapshot.main.history);
  for (const [on, history] of Object.entries(snapshot.copies)) await read(on, history);
  return lines;
}

test("killing the process at any moment leaves one whole save holding every edit that was called saved", async () => {
  const store = new ModelStore(dir);
  await seed(store, 40);
  await store.flush();
  const said = { saved: 0, confirmed: 0, sentAndLost: 0 };
  for (let run = 1; run <= KILLS; run += 1) {
    const child = spawn(process.execPath, ["--import", "tsx", path.join(__dirname, "support", "save-crash-child.ts"), dir, modelId, String(run)], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", errors = "";
    child.stderr.on("data", (data: Buffer) => { errors += data.toString(); });
    const exited = new Promise<NodeJS.Signals | null>(resolve => child.on("close", (_code, signal) => resolve(signal)));
    let armed = false;
    child.stdout.on("data", (data: Buffer) => {
      out += data.toString();
      if (armed || !out.includes("saved ")) return;
      armed = true;
      // A different moment of a different save each time.
      setTimeout(() => child.kill("SIGKILL"), 20 + Math.random() * 400);
    });
    const signal = await exited;
    if (signal !== "SIGKILL") throw new Error(`The child stopped by itself: ${errors}`);
    const lines = await reopened();
    const words = out.split("\n").slice(0, -1).map(line => line.split(" "));
    for (const [what, on, revision, key] of words) {
      if (what === "saved") {
        said.saved += 1;
        expect(lines.get(on!)!.keys[Number(revision) - (lines.get(on!)!.revision - lines.get(on!)!.keys.length) - 1]).toBe(key);
      }
      if (what === "confirmed") {
        said.confirmed += 1;
        expect(lines.get(on!)!.revision).toBeGreaterThanOrEqual(Number(revision));
      }
    }
    said.sentAndLost += words.filter(([what]) => what === "sent").length - words.filter(([what]) => what === "saved").length;
  }
  // The drill did kill with saves out, and there were answers to hold it to.
  expect(said.saved).toBeGreaterThan(KILLS);
  expect(said.confirmed).toBeGreaterThan(0);
  expect(said.sentAndLost).toBeGreaterThan(0);
  if (process.env.SAVE_CRASH_KILLS) console.info("save crash drill", { kills: KILLS, ...said });
}, 60_000 + KILLS * 30_000);

/** Every encoded changeset is followed by a pause. */
function slicedSaves() {
  let now = 0;
  return jest.spyOn(performance, "now").mockImplementation(() => (now += 50));
}

test("nobody hears saved before the sliced save that holds the edit is in the file, and quick edits keep their order", async () => {
  const store = new ModelStore(dir);
  const { host, branches } = await seed(store, 25);
  const clock = slicedSaves();
  try {
    const target = path.join(dir, `${modelId}.json`);
    const onDisk = async (on: string) => {
      const { host: saved } = JSON.parse(await readFile(target, "utf8")) as { host: Awaited<ReturnType<InMemoryBranchHost["snapshot"]>> };
      return on === modelId ? saved.main.history : saved.copies[on]!;
    };
    const lines = [modelId, ...branches];
    const sent: Promise<void>[] = [];
    for (let i = 0; i < 24; i += 1) {
      const on = lines[i % lines.length]!;
      sent.push(submit(host, on, raise(20_000 + i)).then(async outcome => {
        if (outcome.status !== "committed") throw new Error(JSON.stringify(outcome));
        // Read the moment the answer is given.
        expect((await onDisk(on)).map(changeset => changeset.revision)).toContain(outcome.revision);
        if (on === modelId) expect(await store.confirmSavedRevision(modelId, outcome.revision)).toBe((await host.main.sequencer.head()).revision === outcome.revision);
      }));
      // Some arrive together, some while a save is part way.
      if (i % 5 === 0) await new Promise(resume => setImmediate(resume));
    }
    await Promise.all(sent);
    for (const [, line] of await reopened()) expect(line.revision).toBeGreaterThan(8);
  } finally { clock.mockRestore(); await store.flush(); }
});

test("shutting down in the middle of a sliced save writes every edit already sent, and answers it", async () => {
  const store = new ModelStore(dir);
  const { host, branches } = await seed(store, 25);
  const clock = slicedSaves();
  try {
    const sent = [modelId, ...branches].flatMap((on, i) => [submit(host, on, raise(30_000 + i)), submit(host, on, raise(31_000 + i))]);
    await new Promise(resume => setImmediate(resume));
    const before = await reopened();
    expect(before.get(modelId)!.revision).toBe(1); // The save really was still out.
    store.beginShutdown();
    await store.flush();
    const after = await reopened();
    for (const outcome of await Promise.all(sent)) expect(outcome.status).toBe("committed");
    expect(after.get(modelId)!.revision).toBe(3);
    for (const branch of branches) expect(after.get(branch)!.revision).toBe(before.get(branch)!.revision + 2);
    expect((await readdir(dir)).filter(name => name.endsWith(".tmp"))).toEqual([]);
  } finally { clock.mockRestore(); }
});
