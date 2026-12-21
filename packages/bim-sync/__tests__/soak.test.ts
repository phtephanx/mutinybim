/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { DEFAULT_SETTINGS, type CommandRequest, type ModelState } from "@permitzip/bim-kernel";
import { InMemoryCommitStore, Sequencer, StaleLeaseError } from "../src";
import { checkOutcomeRevisions } from "../scripts/soak-workload";

test("committed receipts must match the hub log even when authors commit out of tick order", () => {
  const log = ["c-00000000", "c-00000002", "c-00000001"];
  const receipts = [
    { key: "c-00000000", revision: 1 },
    { key: "c-00000001", revision: 3 },
    { key: "c-00000002", revision: 2 },
  ];
  expect(checkOutcomeRevisions(log, receipts)).toEqual({ checked: 3, mismatches: 0, ok: true });
  // Same keys, counts and hub log, but one receipt claims another command's revision.
  receipts[1]!.revision = 2;
  expect(checkOutcomeRevisions(log, receipts)).toEqual({ checked: 3, mismatches: 1, ok: false });
});

test("intended-send latency exposes a two-second hub freeze across real WebSockets", async () => {
  const out = await mkdtemp(join(tmpdir(), "sync-soak-"));
  try {
    await promisify(execFile)(process.execPath, [
      "--import", "tsx", "packages/bim-sync/scripts/soak.ts",
      "--peers", "4", "--minutes", "0.2", "--seed", "1", "--freeze-ms", "2000", "--out", out,
    ], { cwd: resolve(__dirname, "../../.."), timeout: 105000 });
    const result = JSON.parse(await readFile(join(out, "soak.json"), "utf8"));
    const clean = { drops: 0, duplicates: 0, orderingViolations: 0, unexpected: 0 };
    // Twenty full ticks and four with half the peers absent.
    expect(result).toMatchObject({
      ok: true, converged: true, ticks: 24, hub: { revision: 24 }, machine: { peersPerProcess: [2, 2] },
      latencyMs: { command: { ...clean, n: 88 }, outcome: { ...clean, n: 24 }, presence: { ...clean, n: 248 } },
      outcomeRevisions: { checked: 24, mismatches: 0, ok: true },
      storm: { n: 2, missing: 0, duplicates: 0, mismatches: 0, recovered: 8 },
    });
    expect(result.slowConsumer.pauses).toBeGreaterThan(0);
    for (const timing of Object.values(result.latencyMs) as { p99: number; max: number }[]) {
      expect(timing.p99).toBeGreaterThan(1700);
      expect(timing.max).toBeGreaterThan(1800);
    }
    expect([...result.hub.keysByRevision].sort()).toEqual(Array.from({ length: 24 }, (_, i) => "c-" + String(i).padStart(8, "0")));
    expect(result.hub.memory.length).toBeGreaterThanOrEqual(2);
    const summary = await readFile(join(out, "soak.md"), "utf8");
    expect(summary).toContain("| presence | 248 |");
    expect(summary).toContain("Outcome revisions checked: 24. Mismatches: 0.");
  } finally {
    await rm(out, { recursive: true, force: true });
  }
}, 120000);

test("a paused write cannot commit once the store grants a newer lease generation", async () => {
  let pause!: () => void, resume!: () => void;
  const entered = new Promise<void>(resolve => { pause = resolve; });
  const released = new Promise<void>(resolve => { resume = resolve; });
  class GatedStore extends InMemoryCommitStore {
    override async transact(...args: Parameters<InMemoryCommitStore["transact"]>) {
      if (args[0] === 1) { pause(); await released; }
      return super.transact(...args);
    }
  }
  const store = new GatedStore({ modelId: "lease", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS });
  const first = await Sequencer.start(store);
  const request: CommandRequest = {
    idempotencyKey: "key-delayed-0001", baseRevision: 0, actor: { id: "review", kind: "human", name: "Review" },
    command: { type: "create_level", levelId: "l1", name: "Lease", elevationMm: 0 },
  };
  const delayed = first.submit(request);
  await entered;
  const second = await Sequencer.start(store);
  // An old writer cannot even claim a receipt for a commit made by the new owner.
  expect((await second.submit(request)).status).toBe("committed");
  resume();
  await expect(delayed).rejects.toBeInstanceOf(StaleLeaseError);
  expect((await second.submit(request)).status).toBe("committed");
  expect((await store.changesSince(0)).map(c => c.idempotencyKey)).toEqual([request.idempotencyKey]);
});
