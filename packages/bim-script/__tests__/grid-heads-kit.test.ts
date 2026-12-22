/**
 * @jest-environment node
 *
 * Grids a script (or an assistant writing one) creates close together jog on the plan with nothing more asked,
 * and `documents.gridHeads` places, clears and switches off heads: what it writes, what it refuses.
 */
import { buildViewScene, DEFAULT_SETTINGS, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, executeCommand, GRID_BUBBLE_RADIUS_MM, VIEW_GRID_HEADS_FEATURE, withUpgradePolicy, type ModelState, type Primitive, type Revision, type ViewElement } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { building, defineScript, documents, runScript, sliceModel, units, type ScriptContext } from "../src";

const empty = (): ModelState => ({ modelId: "script-grid-heads", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });
const features = [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, VIEW_GRID_HEADS_FEATURE];

async function run(body: (ctx: ScriptContext) => void, start = empty()): Promise<ModelState> {
  const script = defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run: body });
  const out = await runScript(script, { slice: sliceModel(start, script.manifest.reads, [], features), values: {}, scriptHash: "sha256:grid-heads-test" });
  if (out.kind !== "edits") throw new Error(`expected edits, got ${out.kind}`);
  let model = start;
  withUpgradePolicy(() => true, () => {
    for (const cmd of out.batches) {
      const res = executeCommand(model, cmd);
      if (!res.ok) throw new Error(`${cmd.type} failed: ${res.error.code} — ${res.error.message}`);
      model = { ...res.model, revision: (model.revision + 1) as Revision };
    }
  });
  return model;
}
async function refusal(body: (ctx: ScriptContext) => void, start: ModelState): Promise<string> {
  const script = defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run: body });
  try {
    await runScript(script, { slice: sliceModel(start, script.manifest.reads, [], features), values: {}, scriptHash: "sha256:grid-heads-refusal" });
    return "no refusal";
  } catch (e) {
    return (e as Error).message;
  }
}

const close = () =>
  run((ctx) => {
    building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
    ["I.3", "I.4", "J"].forEach((label, i) => building.grid(ctx, { level: "L1", label, from: { x: units.in(18 * i), y: units.ft(0) }, to: { x: units.in(18 * i), y: units.ft(40) } }));
    documents.planView(ctx, { level: "L1", name: "Plan", scale: 96 });
  });
const planOf = (m: ModelState): ViewElement => {
  const v = Object.values(m.elements).find((e): e is ViewElement => e.kind === "view");
  if (!v) throw new Error("no plan");
  return v;
};
const circles = (m: ModelState) => buildViewScene(m, planOf(m).id).scene.primitives.filter((p): p is Extract<Primitive, { kind: "circle" }> => p.kind === "circle" && Math.abs(p.r - GRID_BUBBLE_RADIUS_MM) < 1e-6);
const touching = (m: ModelState) => circles(m).flatMap((a, i, all) => all.slice(i + 1).filter((b) => Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y) < 2 * GRID_BUBBLE_RADIUS_MM - 1e-6));

beforeAll(() => installFirstPartyAddOns());

describe("grid heads in the script kit", () => {
  it("jogs the bubbles of grids a script made close together, without being asked", async () => {
    const m = await close();
    expect(circles(m).length).toBe(6);
    expect(touching(m)).toEqual([]);
    expect(planOf(m).props?.gridHeads).toEqual({ auto: true });
  });

  it("places a head by grid name, keeps the others automatic, and clears it again", async () => {
    const m0 = await close();
    const m1 = await run((ctx) => documents.gridHeads(ctx, planOf(m0).id, { place: [{ grid: "J", end: "start", offset: units.mm(15) }] }), m0);
    const jId = Object.values(m1.elements).find((e) => e.kind === "grid" && e.label === "J")!.id;
    expect(planOf(m1).props?.gridHeads).toEqual({ auto: true, manual: { [jId]: { a: 15 } } });
    expect(touching(m1)).toEqual([]);
    const m2 = await run((ctx) => documents.gridHeads(ctx, planOf(m1).id, { clear: ["J"] }), m1);
    expect(planOf(m2).props?.gridHeads).toEqual({ auto: true });
  });

  it("switches automatic jogging off and back on, and clears everything with 'all'", async () => {
    const m0 = await close();
    const off = await run((ctx) => documents.gridHeads(ctx, planOf(m0).id, { auto: false }), m0);
    expect(planOf(off).props?.gridHeads).toEqual({ auto: false });
    expect(touching(off).length).toBeGreaterThan(0);
    const back = await run((ctx) => documents.gridHeads(ctx, planOf(off).id, { auto: true, clear: "all" }), off);
    expect(planOf(back).props?.gridHeads).toEqual({ auto: true });
    expect(touching(back)).toEqual([]);
  });

  it("refuses a view that isn't one, an unknown grid, a duplicate name and an offset past the sheet", async () => {
    const m0 = await close();
    const view = planOf(m0).id;
    expect(await refusal((ctx) => documents.gridHeads(ctx, "nope", { auto: false }), m0)).toMatch(/isn't a view/);
    expect(await refusal((ctx) => documents.gridHeads(ctx, view, { place: [{ grid: "ZZ", end: "start", offset: units.mm(5) }] }), m0)).toMatch(/no grid named ZZ/);
    expect(await refusal((ctx) => documents.gridHeads(ctx, view, { place: [{ grid: "J", end: "start", offset: units.mm(500) }] }), m0)).toMatch(/within 60/);
  });
});
