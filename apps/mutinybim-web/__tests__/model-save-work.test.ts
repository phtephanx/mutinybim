/** @jest-environment node */
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { Actor, Command } from "@permitzip/bim-kernel";
import type { InMemoryBranchHost } from "@permitzip/bim-sync";
import { BYTES_KEPT, KeptBytes, ModelFileBytes, writeParts } from "../src/model-file-bytes";
import { ModelStore } from "../src/models";

/**
 * What one save costs. Every save used to turn the history of Main and of
 * every branch into JSON again, and an edit made through an assistant wrote
 * the whole file twice, so each save cost more with every branch and revision.
 */
const sam: Actor = { id: "sam", name: "Sam \u201cé\u201d", kind: "human" };
const modelId = "m-save-work";
let dir: string;
let seq = 0;

beforeEach(async () => { dir = await mkdtemp(path.join(os.tmpdir(), "mutiny-save-work-")); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

async function edit(host: InMemoryBranchHost, on: string, command: Command): Promise<number> {
  const { sequencer } = (await host.open(on)) ?? host.main;
  const outcome = await sequencer.submit({ idempotencyKey: `save-work-${(seq += 1)}`, baseRevision: (await sequencer.head()).revision, actor: sam, command });
  expect(outcome).toMatchObject({ status: "committed" });
  return (await sequencer.head()).revision;
}
const raise = (elevationMm: number): Command => ({ type: "update_level", levelId: "roof", elevationMm });

/** Every encoded changeset is followed by a pause. */
function sliced() {
  let now = 0;
  return jest.spyOn(performance, "now").mockImplementation(() => (now += 50));
}

async function project(store: ModelStore, branches: number, revisions: number) {
  await store.create(modelId, "blank");
  const host = await store.host(modelId);
  const forked = await edit(host, modelId, { type: "create_level", levelId: "roof", name: "Roof \u2714 \"upper\"", elevationMm: 9000 });
  for (let b = 0; b < branches; b += 1) {
    const ref = await host.registry.create({ baseModelId: modelId, baseRevision: forked, createdBy: sam.id, name: `Study ${b}` });
    for (let r = 1; r <= revisions; r += 1) await edit(host, ref.modelId, raise(9000 + r));
  }
  return host;
}

test("the file is byte for byte what JSON.stringify writes, and reopens", async () => {
  const store = new ModelStore(dir);
  const host = await project(store, 3, 4);
  const snapshot = await host.snapshot();
  const rest = { mergeRecords: { sequence: 2, reviews: [] }, privateCopyShares: undefined };
  const bytes = new ModelFileBytes();
  for (let i = 0; i < 2; i += 1) {
    expect(Buffer.concat(await bytes.encode("a \"format\"", snapshot, rest)).toString()).toBe(JSON.stringify({ format: "a \"format\"", host: snapshot, ...rest }));
  }
  await store.flush();
  expect(await readFile(path.join(dir, `${modelId}.json`), "utf8")).toBe(JSON.stringify({ format: "mutinybim-web/model@2", host: snapshot }));
  const reopened = await new ModelStore(dir).host(modelId);
  expect(await reopened.snapshot()).toEqual(snapshot);
});

test("all models together keep at most one limit, and what is not kept is still saved whole", async () => {
  expect(BYTES_KEPT).toBeLessThanOrEqual(256 * 1024 * 1024);
  const host = await project(new ModelStore(dir), 2, 6);
  const snapshot = await host.snapshot();
  const whole = JSON.stringify({ format: "f", host: snapshot });
  const text = async (bytes: ModelFileBytes) => Buffer.concat(await bytes.encode("f", snapshot, {})).toString();
  // One model larger than the limit keeps what fits.
  const small = new KeptBytes(2000);
  const large = new ModelFileBytes(small);
  for (let i = 0; i < 3; i += 1) {
    expect(await text(large)).toBe(whole);
    expect(large.keptBytes).toBeGreaterThan(0);
    expect(small.total).toBeLessThanOrEqual(2000);
  }
  // Room for three and a half: only the three saved last keep theirs, and the first saves correctly again.
  const one = new ModelFileBytes(new KeptBytes());
  await text(one);
  const shared = new KeptBytes(Math.floor(one.keptBytes * 3.5));
  const models = Array.from({ length: 12 }, () => new ModelFileBytes(shared));
  for (const model of models) {
    expect(await text(model)).toBe(whole);
    expect(shared.total).toBeLessThanOrEqual(shared.limit);
  }
  expect(models.map(model => model.keptBytes > 0)).toEqual(models.map((_, i) => i >= 9));
  expect(await text(models[0]!)).toBe(whole);
  expect(models.map(model => model.keptBytes > 0)).toEqual(models.map((_, i) => i === 0 || i >= 10));
  // Several at once, each letting go of the others' while they are being written.
  const clock = sliced();
  try { expect(await Promise.all(models.map(text))).toEqual(models.map(() => whole)); } finally { clock.mockRestore(); }
  expect(shared.total).toBeLessThanOrEqual(shared.limit);
  for (const model of models) model.release();
  expect(shared.total).toBe(0);
});

test("the shared limit counts the backing stores retained by small records", async () => {
  const host = await project(new ModelStore(dir), 2, 6);
  const snapshot = await host.snapshot();
  const shared = new KeptBytes();
  const bytes = new ModelFileBytes(shared);
  const first = new Set(await bytes.encode("f", snapshot, {}));
  const second = await bytes.encode("f", snapshot, {});
  // A buffer reused by identity is cached. Omit the shared comma separator.
  const retained = second.filter(part => part.length > 1 && first.has(part));
  const stores = new Set(retained.map(part => part.buffer));
  expect(shared.total).toBeGreaterThan(0);
  expect([...stores].reduce((sum, store) => sum + store.byteLength, 0)).toBe(shared.total);
  bytes.release();
  expect(shared.total).toBe(0);
});

test("records that left the history are not kept", async () => {
  const host = await project(new ModelStore(dir), 2, 6);
  const snapshot = await host.snapshot();
  const shared = new KeptBytes();
  const bytes = new ModelFileBytes(shared);
  await bytes.encode("f", snapshot, {});
  const all = shared.total;
  const fewer = { ...snapshot, copies: {} };
  expect(Buffer.concat(await bytes.encode("f", fewer, {})).toString()).toBe(JSON.stringify({ format: "f", host: fewer }));
  expect(shared.total).toBeLessThan(all / 2);
});

test("a save after the kept bytes are dropped, also half way through one, writes the same file and loses no edit", async () => {
  const store = new ModelStore(dir);
  const host = await project(store, 2, 5);
  const copies = (await host.registry.list(modelId)).map(branch => branch.modelId);
  const target = path.join(dir, `${modelId}.json`);
  const { bytes } = (await (store as unknown as { open: Map<string, Promise<{ bytes: ModelFileBytes }>> }).open.get(modelId))!;
  const exact = async () => expect(await readFile(target, "utf8")).toBe(JSON.stringify({ format: "mutinybim-web/model@2", host: await host.snapshot() }));
  for (const [i, on] of [modelId, ...copies].entries()) {
    expect(bytes.keptBytes).toBeGreaterThan(0);
    bytes.release();
    await edit(host, on, raise(9600 + i));
    await store.flush();
    await exact();
  }
  const clock = sliced();
  try {
    const encode = jest.spyOn(bytes, "encode");
    const saving = [modelId, ...copies].map((on, i) => edit(host, on, raise(9700 + i)));
    let drops = 0;
    // Dropped again and again while the save is part way, as when other models need the room.
    const answered = Promise.all(saving).then(() => true);
    while (!await Promise.race([answered, new Promise<false>(resume => setImmediate(() => resume(false)))])) {
      bytes.release();
      if (encode.mock.calls.length > 0) drops += 1;
    }
    expect(drops).toBeGreaterThan(1);
  } finally { clock.mockRestore(); }
  await store.flush();
  await exact();
  const reopened = await new ModelStore(dir).host(modelId);
  expect(await reopened.snapshot()).toEqual(await host.snapshot());
});

test("a save after another process has written the file writes all of this model again", async () => {
  const store = new ModelStore(dir);
  const host = await project(store, 2, 3);
  await store.flush();
  const target = path.join(dir, `${modelId}.json`);
  const [branch] = await host.registry.list(modelId);
  // In place, and as a new file under the same name; half a file, and nothing at all.
  const others = [
    `require("fs").truncateSync(process.argv[1], 200)`,
    `const fs = require("fs"); fs.writeFileSync(process.argv[1] + ".other", "{}"); fs.renameSync(process.argv[1] + ".other", process.argv[1])`,
    `require("fs").unlinkSync(process.argv[1])`,
  ];
  for (const [i, other] of others.entries()) {
    for (const on of [modelId, branch!.modelId]) {
      await promisify(execFile)(process.execPath, ["-e", other, target]);
      const revision = await edit(host, on, raise(9800 + i));
      await store.flush();
      expect(await readFile(target, "utf8")).toBe(JSON.stringify({ format: "mutinybim-web/model@2", host: await host.snapshot() }));
      if (on === modelId) expect(await store.confirmSavedRevision(modelId, revision)).toBe(true);
    }
  }
  const reopened = await new ModelStore(dir).host(modelId);
  expect(await reopened.snapshot()).toEqual(await host.snapshot());
});

test("a write the system takes only part of is finished, in order", async () => {
  const parts = Array.from({ length: 2500 }, (_, i) => Buffer.from(`${i};`));
  const out: Buffer[] = [];
  const take = (data: Buffer, most: number) => { out.push(Buffer.from(data.subarray(0, most))); return { bytesWritten: Math.min(most, data.length) }; };
  const handle = {
    writev: async (group: readonly Buffer[]) => take(Buffer.concat(group), 700),
    write: async (data: Buffer, at: number, length: number) => take(data.subarray(at, at + length), 333),
  } as unknown as Parameters<typeof writeParts>[0];
  await writeParts(handle, parts);
  expect(Buffer.concat(out).equals(Buffer.concat(parts))).toBe(true);
  const full = { ...handle, write: async () => ({ bytesWritten: 0 }) } as unknown as Parameters<typeof writeParts>[0];
  await expect(writeParts(full, parts)).rejects.toThrow("in full");
});

test("a save encodes what changed, whatever the number of branches and revisions", async () => {
  const encodedPerSave = async (branches: number, revisions: number) => {
    const at = await mkdtemp(path.join(dir, "size-"));
    const encoded = jest.spyOn(JSON, "stringify");
    const changesets = () => encoded.mock.calls.filter(([value]) => typeof value === "object" && value !== null && "revision" in value).length;
    try {
      const store = new ModelStore(at);
      const host = await project(store, branches, revisions);
      const before = changesets();
      for (let i = 1; i <= 5; i += 1) await edit(host, modelId, raise(9500 + i));
      const saved = changesets() - before;
      await store.flush();
      return saved / 5;
    } finally { encoded.mockRestore(); }
  };
  const small = await encodedPerSave(1, 2);
  expect(small).toBeLessThanOrEqual(3);
  expect(await encodedPerSave(6, 8)).toBe(small);
});

test("confirming a saved revision does not write the file a second time, unless the file is not the one that was written", async () => {
  const target = path.join(dir, `${modelId}.json`);
  const store = new ModelStore(dir);
  const host = await project(store, 1, 1);
  const revision = await edit(host, modelId, raise(9900));
  const written = await readFile(target, "utf8");
  // Confirmations bypass the injected writer. Check the real atomic rename instead.
  const before = await stat(target, { bigint: true });
  expect(await store.confirmSavedRevision(modelId, revision)).toBe(true);
  const after = await stat(target, { bigint: true });
  expect([after.ino, after.ctimeNs]).toEqual([before.ino, before.ctimeNs]);
  expect(await readFile(target, "utf8")).toBe(written);
  // Another revision is not vouched for, and the file is left as it is.
  expect(await store.confirmSavedRevision(modelId, revision - 1)).toBe(false);
  expect(await readFile(target, "utf8")).toBe(written);
  // The file changed under us: the receipt is given only after this revision is really there.
  await writeFile(target, "{}");
  expect(await store.confirmSavedRevision(modelId, revision)).toBe(true);
  expect(await readFile(target, "utf8")).toBe(written);
  await rm(target);
  expect(await store.confirmSavedRevision(modelId, revision)).toBe(true);
  expect(await readFile(target, "utf8")).toBe(written);
  await store.flush();
});

test("a replacement before the writer returns cannot be mistaken for the file it wrote", async () => {
  const store = new ModelStore(dir, () => {}, async (target, data) => {
    await writeFile(target, data);
    await writeFile(`${target}.other`, "{}");
    await rename(`${target}.other`, target);
  });
  const host = await project(store, 0, 0);
  const revision = (await host.main.sequencer.head()).revision;
  expect(await store.confirmSavedRevision(modelId, revision)).toBe(true);
  expect(await new ModelStore(dir).head(modelId)).toEqual(await host.main.sequencer.head());
  await store.flush();
});

test("a delayed confirmation cannot bring back an archived model or overwrite its replacement", async () => {
  const store = new ModelStore(dir);
  const host = await project(store, 0, 0);
  const entered = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  jest.spyOn(host.main.sequencer, "settled").mockImplementationOnce(() => {
    entered.resolve();
    return gate.promise;
  });
  const pending = store.confirmSavedRevision(modelId, (await host.main.sequencer.head()).revision);
  await entered.promise;
  const removal = store.remove(modelId);
  await expect(store.host(modelId)).rejects.toThrow("no longer available");
  await removal;
  await store.create(modelId, "blank");
  await store.host(modelId);
  gate.resolve();
  expect(await pending).toBe(false);
  expect((await new ModelStore(dir).head(modelId)).revision).toBe(0);
  await store.flush();
});
