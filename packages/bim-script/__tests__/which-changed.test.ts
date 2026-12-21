/**
 * @jest-environment node
 *
 * IDEA-45: when a result changes between snapshots, rerun it with each group
 * of added elements taken out (in memory) and name the group responsible.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { building, checks, defineScript, runScript, sliceModel, units, type ScriptContext, type ScriptOutput } from "../src";

installFirstPartyAddOns();

const { ft, in: inch } = units;
const EMPTY: ModelState = { modelId: "which-changed", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };

async function run(body: (ctx: ScriptContext) => void, partial = false): Promise<ScriptOutput> {
  const script = defineScript({ kind: "layout", reads: { levels: true, kinds: ["wall"] }, parameters: {}, run: body });
  const slice = sliceModel(EMPTY, script.manifest.reads, [], SERVER_FEATURES);
  return runScript(script, { slice: partial ? { ...slice, complete: undefined } : slice, values: {}, scriptHash: "which-changed" });
}

const wall = (ctx: ScriptContext, level: string, x: number): string[] => [
  building.walls(ctx, { level, points: [{ x: ft(x), y: ft(0) }, { x: ft(x), y: ft(10) }], thickness: inch(6), height: ft(10) }).element(1),
];

const reported = (out: ScriptOutput, label: string) => out.report?.find((r) => r.label === label)?.value;

describe("checks.whichChanged", () => {
  it("names the group whose removal changes the result and the one that gives the earlier result back", async () => {
    const out = await run((ctx) => {
      const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
      const count = (c: ScriptContext) => c.model.ofKind("wall").length;
      wall(ctx, level, 0);
      const before = count(ctx);
      const added = [...wall(ctx, level, 10), ...wall(ctx, level, 20)];
      const other = ctx.model.ofKind("wall").map((w) => w.id).filter((id) => !added.includes(id));
      const found = checks.whichChanged(ctx, { groups: { added, first: other }, result: count, before });
      ctx.report("found", { now: found.now, changedBy: found.changedBy, restoredBy: found.restoredBy, notAssessed: found.notAssessed, values: found.groups.map((g) => [g.group, g.value, g.changes, g.restores]), summary: found.summary });
      ctx.report("walls after", count(ctx));
    });
    expect(reported(out, "found")).toEqual({
      now: 3, changedBy: ["added", "first"], restoredBy: ["added"], notAssessed: [],
      values: [["added", 1, true, true], ["first", 2, true, false]],
      summary: "Taking out added gives the earlier result back. Taking out added, first changes the result.",
    });
    // Nothing was taken out of the script's model for good.
    expect(reported(out, "walls after")).toBe(3);
  });

  it("says when no group changes the result", async () => {
    const out = await run((ctx) => {
      const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
      const ids = wall(ctx, level, 0);
      const found = checks.whichChanged(ctx, { groups: { walls: ids }, result: () => "same" });
      ctx.report("summary", found.summary);
    });
    expect(reported(out, "summary")).toBe("No group that could be taken out changes the result.");
  });

  it("protects the first read and restores the working model when a later read throws", async () => {
    const out = await run((ctx) => {
      const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
      const groups = { walls: wall(ctx, level, 0) };
      let first = true;
      expect(() => checks.whichChanged(ctx, { groups, result: () => {
        if (first) { first = false; ctx.label("unexpected"); }
        return 1;
      } })).toThrow("ctx.label can't run inside checks.whichChanged");
      expect(() => checks.whichChanged(ctx, { groups, result: () => {
        if (!ctx.model.ofKind("wall").length) ctx.report("unexpected", 0);
        return 1;
      } })).toThrow("the model without group walls");
      expect(() => checks.whichChanged(ctx, { groups, result: () => 1, tolerance: Infinity })).toThrow("finite");
      expect(() => checks.whichChanged(ctx, { groups, result: () => Promise.resolve(1) })).toThrow("synchronously");
      ctx.report("walls after", ctx.model.ofKind("wall").length);
    });
    expect(reported(out, "walls after")).toBe(1);
  });

  it("protects the outer local trial on both baseline and hypothetical reads", async () => {
    const out = await run(ctx => {
      const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
      ctx.history.begin();
      const groups = { walls: wall(ctx, level, 0) };
      const result = checks.whichChanged(ctx, { groups, result(c) {
        for (const action of ["begin", "commit", "undo"] as const) {
          expect(() => c.history[action]()).toThrow(`ctx.history.${action} can't run inside checks.whichChanged`);
        }
        return c.model.ofKind("wall").length;
      } });
      ctx.history.commit();
      ctx.history.undo();
      ctx.report("counts", [result.now, result.groups[0]?.value, ctx.model.ofKind("wall").length]);
    });
    expect(reported(out, "counts")).toEqual([1, 0, 0]);
  });

  it("refuses an edit or report inside the result, and ids not in the model", async () => {
    await expect(run((ctx) => {
      const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
      checks.whichChanged(ctx, { groups: { walls: wall(ctx, level, 0) }, result: (c) => c.report("x", 1) });
    })).rejects.toThrow("ctx.report can't run inside checks.whichChanged's result: it only reads the current model.");
    await expect(run((ctx) => {
      building.level(ctx, { name: "Level 1", elevation: ft(0) });
      checks.whichChanged(ctx, { groups: { ghost: ["no-such-wall"] }, result: () => 1 });
    })).rejects.toThrow("checks.whichChanged: group ghost names no-such-wall, not in the script's model.");
  });
});

it("snapshots a reused result, its nested values, the prior reading and the named ids", async () => {
  const out = await run((ctx) => {
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const first = wall(ctx, level, 0);
    const reading = { counts: [1] };
    const added = [...wall(ctx, level, 10), ...wall(ctx, level, 20)];
    const found = checks.whichChanged(ctx, {
      groups: { added, first }, before: reading,
      result(c) {
        reading.counts[0] = c.model.ofKind("wall").length;
        return reading;
      },
    });
    added.length = 0;
    reading.counts[0] = 99;
    ctx.report("found", {
      now: found.now, without: found.groups.map(g => g.value), changedBy: found.changedBy,
      restoredBy: found.restoredBy, removedCount: found.groups[0]?.ids.length,
    });
  });
  expect(reported(out, "found")).toEqual({
    now: { counts: [3] }, without: [{ counts: [1] }, { counts: [2] }],
    changedBy: ["added", "first"], restoredBy: ["added"], removedCount: 2,
  });
});

it("rejects collections, cyclic and sparse data, and checks before and each trial too", async () => {
  await run((ctx) => {
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const groups = { walls: wall(ctx, level, 0) };
    const cyclic: unknown[] = [];
    cyclic.push(cyclic);
    for (const bad of [new Set(groups.walls), { nested: new Map() }, new Date(), cyclic, Array(2), NaN, () => 1]) {
      expect(() => checks.whichChanged(ctx, { groups, result: () => bad })).toThrow(/plain data/);
    }
    expect(() => checks.whichChanged(ctx, { groups, before: new Set(), result: (): unknown => 1 })).toThrow(/plain data/);
    expect(() => checks.whichChanged(ctx, { groups, result: c => c.model.ofKind("wall").length || new Set() })).toThrow(/plain data/);
    expect(() => checks.whichChanged(ctx, { groups: { missing: Array<string>(1) }, result: () => 1 })).toThrow(/not in the script/);
  });
});

it("lets clash helpers read a partial slice without consuming or queuing their usual warning", async () => {
  const out = await run((ctx) => {
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const groups = { walls: wall(ctx, level, 0) };
    checks.whichChanged(ctx, { groups, result: c => [checks.clashes(c).length, checks.doorClearance(c).length] });
    ctx.report("after comparison", true);
    checks.clashes(ctx);
    checks.clashes(ctx);
  }, true);
  expect(out.report?.map(r => r.label)).toEqual(["after comparison", "Clash check scope"]);
});

it("preserves stored rule disclosures for the first ordinary check", async () => {
  const out = await run((ctx) => {
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const groups = { walls: wall(ctx, level, 0) };
    checks.configureRules(ctx, { rules: { "labels-collide-on-sheet": { enabled: false, note: "Drawing standard" } } });
    const count = (c: ScriptContext) => checks.clashes(c, { ruleset: "documents", scope: "all" }).length;
    checks.whichChanged(ctx, { groups, result: count });
    ctx.report("after comparison", true);
    count(ctx);
    count(ctx);
  });
  expect(out.report?.map(r => r.label)).toEqual(["after comparison", "Rules the stored settings turned off"]);
});
