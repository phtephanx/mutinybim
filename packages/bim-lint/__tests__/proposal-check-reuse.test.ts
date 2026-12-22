/**
 * @jest-environment node
 *
 * A host keeps work between proposal checks. These count the work (indexes
 * built, records moved, checks run) and hold every kept answer against one
 * made from nothing. Without the reuse each check indexes the whole model.
 */
import type { ModelState } from "@permitzip/bim-kernel";
import { ProposalCheckReuse, mergeProposalChecks, mergeProposalChecksAsync } from "../src";
import { FT, Model, RETURN, SUPPLY } from "./fixtures";

/** Main with `runs` ducts apart from each other, and branches that each cross one of them. */
function project(runs: number, branches: number) {
  const main = new Model();
  for (let i = 0; i < runs; i += 1) main.duct(`sa${i}`, SUPPLY, [[10, 10 + i * 40], [50, 10 + i * 40]], 9);
  const base = main.head;
  const forks = Array.from({ length: branches }, (_, b) => {
    const m = new Model(false);
    m.head = { ...base, modelId: `${base.modelId}~b${b}` };
    const changed = m.duct(`ra${b}`, RETURN, [[30, b * 40], [30, 30 + b * 40]], 9);
    return { model: m, changed };
  });
  return { main, forks };
}

const at = (mainHead: number) => ({ comparison: { baseRevision: 1, mainHead } });

describe("ProposalCheckReuse", () => {
  it("checks a branch once however often its target moves, and names the target as it is now", async () => {
    const { forks: [fork] } = project(4, 1);
    const reuse = new ProposalCheckReuse();
    for (const mainHead of [10, 11, 12]) {
      const kept = await mergeProposalChecksAsync(fork!.model.head, fork!.changed, { ...at(mainHead), reuse });
      expect(kept).toEqual(mergeProposalChecks(fork!.model.head, fork!.changed, at(mainHead)));
      expect(kept.scope?.targetRevision).toBe(mainHead);
      expect(kept.words).toContain(`target r${mainHead}`);
      expect(kept.checks.clash.error).toBe(1);
    }
    expect(reuse.work).toMatchObject({ checked: 1, reused: 2, indexed: 1, advanced: 0 });
  });

  it("indexes the model once for all its branches and moves only the records that differ", () => {
    const read = (runs: number) => {
      const { forks } = project(runs, 4);
      const reuse = new ProposalCheckReuse();
      for (const { model, changed } of [...forks, ...forks].reverse()) {
        expect(mergeProposalChecks(model.head, changed, { ...at(9), reuse })).toEqual(mergeProposalChecks(model.head, changed, at(9)));
      }
      return reuse.work;
    };
    const small = read(4);
    expect(small).toMatchObject({ checked: 4, reused: 4, indexed: 1, advanced: 3 });
    // The work between branches follows what they changed, not the size of the model.
    expect(read(16)).toEqual(small);
  });

  it("checks again when the branch or its changes differ", () => {
    const { forks: [fork] } = project(3, 1);
    const reuse = new ProposalCheckReuse();
    const first = mergeProposalChecks(fork!.model.head, fork!.changed, { reuse });
    expect(first.checks.clash.error).toBe(1);
    // A second crossing on the branch: the same reuse must report both.
    const more = [...fork!.changed, ...fork!.model.duct("ra-more", RETURN, [[40, 40], [40, 70]], 9)];
    const second = mergeProposalChecks(fork!.model.head, more, { reuse });
    expect(second.checks.clash.error).toBe(2);
    expect(second).toEqual(mergeProposalChecks(fork!.model.head, more));
    // Fewer changed ids on the same head is another question.
    expect(mergeProposalChecks(fork!.model.head, fork!.changed, { reuse }).checked).toBe(fork!.changed.length);
    expect(mergeProposalChecks(fork!.model.head, more, { reuse, maxClashIds: 1 }).complete).toBe(false);
    expect(reuse.work).toMatchObject({ checked: 4, reused: 0, indexed: 1 });
  });

  it("does not confuse an unlimited check with a truncated check when encoding limits", () => {
    const { forks: [fork] } = project(3, 1);
    const reuse = new ProposalCheckReuse();
    const model = fork!.model.head;
    const ids = Object.keys(model.elements);
    for (const maxClashIds of [Infinity, -Infinity, NaN]) {
      const cold = mergeProposalChecks(model, ids, { maxClashIds });
      expect(cold.complete).toBe(maxClashIds === Infinity);
      expect(mergeProposalChecks(model, ids, { maxClashIds, reuse })).toEqual(cold);
    }
  });

  it("gives the same answers as a new index after level, type, body and removal changes, in any order", () => {
    const m = new Model();
    m.placeRtu("rtu-1", { x: 20 * FT, y: 20 * FT });
    m.placeRtu("rtu-2", { x: 25 * FT, y: 20 * FT });
    m.duct("supply", SUPPLY, [[10, 10], [50, 10]], 9);
    m.duct("return", RETURN, [[30, 0], [30, 30]], 9);
    const states: { head: ModelState; changed: string[] }[] = [];
    const step = (changed: string[]) => states.push({ head: m.head, changed });
    step(m.ok({ type: "set_part_clearances", id: "rtu-1", scope: "type",
      zones: [{ id: "service", name: "Service access", purpose: "service_access", face: "front", depth: 4 * FT }] }));
    step(m.ok({ type: "update_level", levelId: "lvl-roof", elevationMm: 9.5 * FT }));
    step(m.ok({ type: "move_elements", ids: ["rtu-2"], delta: { x: 40 * FT, y: 0 } }));
    step(m.duct("extra", RETURN, [[45, 0], [45, 30]], 9));
    const reuse = new ProposalCheckReuse();
    const order = [3, 0, 2, 1, 3, 1, 0, 2].map(i => states[i]!);
    for (const { head, changed } of order) {
      expect(mergeProposalChecks(head, changed, { reuse, top: 50 })).toEqual(mergeProposalChecks(head, changed, { top: 50 }));
    }
    // Both directions between every pair of states, on an index that has seen all of them.
    for (const { head } of order) {
      const ids = Object.keys(head.elements);
      expect(mergeProposalChecks(head, ids, { reuse, top: 50 })).toEqual(mergeProposalChecks(head, ids, { top: 50 }));
    }
    expect(reuse.work.indexed).toBe(1);
  });

  it("indexes again when the model settings differ, and does not keep an answer from a check that failed", () => {
    const { forks: [a, b] } = project(3, 2);
    const reuse = new ProposalCheckReuse();
    mergeProposalChecks(a!.model.head, a!.changed, { reuse });
    const settings = { ...b!.model.head, settings: { ...b!.model.head.settings } };
    mergeProposalChecks(settings, b!.changed, { reuse });
    expect(reuse.work).toMatchObject({ indexed: 2, advanced: 0 });
    const failing = { ...settings, elements: new Proxy(settings.elements, {
      get: (target, key) => { if (key === b!.changed[0]) throw new Error("unreadable"); return Reflect.get(target, key); },
    }) };
    const before = reuse.work.checked;
    for (let i = 0; i < 2; i += 1) {
      let ran = true;
      try { ran = mergeProposalChecks(failing, ["lvl-1", ...b!.changed.slice(1)], { reuse }).checks.clash.ran; } catch { ran = false; }
      expect(ran).toBe(false);
    }
    expect(reuse.work.reused).toBe(0);
    expect(reuse.work.checked).toBeGreaterThanOrEqual(before);
    // An index interrupted by the failure is not read again.
    expect(mergeProposalChecks(b!.model.head, b!.changed, { reuse })).toEqual(mergeProposalChecks(b!.model.head, b!.changed));
  });
});

it("lets other work in while the index of a large model is built, and answers the same", async () => {
  const { forks: [fork] } = project(400, 1);
  let turns = 0;
  let running = true;
  const count = () => { turns += 1; if (running) setImmediate(count); };
  const clock = jest.spyOn(performance, "now");
  let now = 0;
  // Every step takes longer than one slice, whatever machine this runs on.
  clock.mockImplementation(() => (now += 50));
  try {
    setImmediate(count);
    const checks = await mergeProposalChecksAsync(fork!.model.head, fork!.changed);
    running = false;
    expect(turns).toBeGreaterThan(Object.keys(fork!.model.head.elements).length / 64);
    expect(checks).toEqual(mergeProposalChecks(fork!.model.head, fork!.changed));
  } finally { running = false; clock.mockRestore(); }
});

it("keeps a few answers for each head, not one for every question asked", () => {
  const { forks: [fork] } = project(6, 1);
  const reuse = new ProposalCheckReuse();
  const ask = (n: number) => mergeProposalChecks(fork!.model.head, [`sa${n}-s0`, ...fork!.changed], { reuse });
  for (let round = 0; round < 2; round += 1) for (let n = 0; n < 6; n += 1) ask(n);
  expect(reuse.work).toMatchObject({ checked: 12, reused: 0, indexed: 1 });
  ask(5);
  ask(4);
  expect(reuse.work.reused).toBe(2);
  reuse.releaseIndex();
  expect(reuse.holdsIndex).toBe(false);
  expect(ask(0)).toEqual(mergeProposalChecks(fork!.model.head, ["sa0-s0", ...fork!.changed]));
  expect(reuse.work.indexed).toBe(2);
});
