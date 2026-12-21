/**
 * @jest-environment node
 *
 * `building.setWallTop` / `building.setWallBase` move the top or base of walls
 * that already exist, taking the same `top` and `base` `building.walls` takes.
 * Partition walls stopped 10 in under Level 2, whose slab is 8 in thick, leave
 * a 2 in slot of daylight; raising them to 8 in under the level (or to the
 * structure above) closes it, and nothing else about each wall changes. Fails
 * on the previous kit: it had no such function, so a script had to copy each
 * wall's whole placement into a raw `set_element_placement`.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, asRevision, executeCommand, withUpgradePolicy, type BimElement, type Command, type ModelState } from "@permitzip/bim-kernel";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { building, defineScript, runScript, sliceModel, units, type ScriptContext, type ScriptOutput } from "../src";

installFirstPartyAddOns();

const features = new Set<string>(SERVER_FEATURES);
const withFeatures = <T>(fn: () => T): T => withUpgradePolicy((f) => features.has(f), fn);
const IN = 25.4;
const L2_MM = 12 * 12 * IN; // 3657.6
const SLAB_MM = 8 * IN; // 203.2

function apply(model: ModelState, command: Command): ModelState {
  const done = withFeatures(() => executeCommand(model, command));
  if (!done.ok) throw new Error(done.error.message);
  return done.model;
}

/** Level 1 and Level 2 (12 ft), an 8 in slab on Level 2 over the room, two partitions 10 in under Level 2 (one with a door), a set-height wall, a curved wall and a slab on Level 1. */
function fixture(): ModelState {
  let m: ModelState = { modelId: "wall-set-top", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  m = apply(m, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  m = apply(m, { type: "create_level", levelId: "L2", name: "Level 2", elevationMm: L2_MM });
  const outline = [{ x: -1000, y: -1000 }, { x: 9000, y: -1000 }, { x: 9000, y: 9000 }, { x: -1000, y: 9000 }];
  m = apply(m, { type: "create_element", elementId: "slab-l2", kind: "slab", levelId: "L2", size: { thicknessMm: SLAB_MM }, placement: { kind: "area", outline } } as Command);
  m = apply(m, { type: "create_element", elementId: "slab-l1", kind: "slab", levelId: "L1", size: { thicknessMm: 150 }, placement: { kind: "area", outline } } as Command);
  for (const [id, y] of [["p-1", 0], ["p-2", 3000]] as const) {
    m = apply(m, { type: "create_element", elementId: id, kind: "wall", levelId: "L1", size: { thicknessMm: 123.8 }, values: { "material.id": "architecture.gypsum_partition" }, topLevelId: "L2", topOffsetMm: -10 * IN, placement: { kind: "line", start: { x: 0, y }, end: { x: 6000, y } } } as Command);
  }
  m = apply(m, { type: "create_hosted", elementId: "d-1", kind: "opening", openingType: "door", hostId: "p-1", s: 2000, side: 1, size: { widthMm: 914.4, heightMm: 2133.6 } } as Command);
  m = apply(m, { type: "create_element", elementId: "w-set", kind: "wall", levelId: "L1", size: { thicknessMm: 150, heightMm: 2400 }, placement: { kind: "line", start: { x: 0, y: 6000 }, end: { x: 6000, y: 6000 } } } as Command);
  m = apply(m, { type: "create_element", elementId: "w-arc", kind: "wall", levelId: "L1", size: { thicknessMm: 150, heightMm: 2400 }, placement: { kind: "line", start: { x: 0, y: 8000 }, end: { x: 6000, y: 8000 } } } as Command);
  m = apply(m, { type: "set_element_placement", elementId: "w-arc", placement: { kind: "path", levelId: "L1", start: { x: 0, y: 8000 }, segments: [{ kind: "arc", to: { x: 6000, y: 8000 }, bulge: 0.2 }], offsetMm: 0, lateral: "center" } } as Command);
  return m;
}

async function run(model: ModelState, body: (ctx: ScriptContext) => void): Promise<{ output: ScriptOutput; after: ModelState }> {
  const script = defineScript({ kind: "layout", reads: { levels: true, kinds: ["wall", "slab", "opening"] }, parameters: {}, run: body });
  const slice = sliceModel(model, script.manifest.reads, [], SERVER_FEATURES);
  const output = (await withFeatures(() => runScript(script, { slice, values: {}, scriptHash: "sha256:wall-set-top" }))) as ScriptOutput;
  if (output.kind !== "edits") throw new Error(`expected edits, got ${output.kind}`);
  let after = model;
  for (const batch of output.batches) after = apply(after, batch);
  return { output, after };
}

const wall = (m: ModelState, id: string) => {
  const el = m.elements[id];
  if (el?.kind !== "wall") throw new Error(`${id} isn't a wall`);
  return el;
};

/** A wall's record less what a top or base change may change. */
function rest(el: BimElement): Record<string, unknown> {
  const { placement, height: _h, bodyProfile: _b, version: _v, authoredRev: _a, schemaVersion: _s, ...others } = el as unknown as Record<string, unknown>;
  const { topLevelId: _tl, topOffsetMm: _to, topSurface: _ts, baseSurface: _bs, startOffsetMm: _so, endOffsetMm: _eo, ...line } = placement as Record<string, unknown>;
  return { ...others, line };
}

const commandsOf = (output: ScriptOutput) => (output.kind === "edits" ? output.batches.flatMap((b) => b.commands) : []);

describe("building.setWallTop", () => {
  it("raises partitions 10 in under Level 2 to the slab's underside, 8 in under it, and changes nothing else", async () => {
    const before = fixture();
    expect(wall(before, "p-1").height).toBeCloseTo(L2_MM - 10 * IN, 0);
    const { output, after } = await run(before, (ctx) => building.setWallTop(ctx, ["p-1", "p-2", "p-1"], { level: "Level 2", offset: units.in(-8) }));
    // One set_element_placement per wall (the repeated id once), in the script's one result: one undo step.
    expect(commandsOf(output).map((c) => [c.type, (c as { elementId?: string }).elementId])).toEqual([["set_element_placement", "p-1"], ["set_element_placement", "p-2"]]);
    for (const id of ["p-1", "p-2"]) {
      const w = wall(after, id);
      expect(w.height).toBeCloseTo(L2_MM - SLAB_MM, 0);
      expect(w.placement).toMatchObject({ kind: "line", topLevelId: "L2", topOffsetMm: -SLAB_MM, startOffsetMm: 0, endOffsetMm: 0 });
      expect(rest(w)).toEqual(rest(wall(before, id)));
    }
    expect(after.elements["d-1"]).toEqual(before.elements["d-1"]);
    expect(after.elements["w-set"]).toBe(before.elements["w-set"]);
  });

  it("runs the tops to the structure above, which follows the slab", async () => {
    const before = fixture();
    const { after } = await run(before, (ctx) => building.setWallTop(ctx, "p-2", "structure above"));
    const w = wall(after, "p-2");
    expect(w.placement).toMatchObject({ topSurface: { to: "structure" } });
    expect((w.placement as { topLevelId?: string }).topLevelId).toBeUndefined();
    expect((w.placement as { topOffsetMm?: number }).topOffsetMm).toBeUndefined();
    expect(w.height).toBeCloseTo(L2_MM - SLAB_MM, 0);
    expect(rest(w)).toEqual(rest(wall(before, "p-2")));
    // A thicker slab lowers the bound top with it.
    const thicker = apply(after, { type: "set_element_thickness", elementIds: ["slab-l2"], thicknessMm: 300 });
    expect(wall(thicker, "p-2").height).toBeCloseTo(L2_MM - 300, 0);
  });

  it("names one slab, ceiling or roof and an offset, as building.walls does", async () => {
    const { after } = await run(fixture(), (ctx) => building.setWallTop(ctx, ["w-set"], { to: "structure above", elementId: "slab-l2", offset: units.in(-1) }));
    const w = wall(after, "w-set");
    expect(w.placement).toMatchObject({ topSurface: { to: "structure", elementId: "slab-l2", offsetMm: -IN } });
    expect(w.height).toBeCloseTo(L2_MM - SLAB_MM - IN, 0);
  });

  it("builds the same placement building.walls would draw with that top", async () => {
    const before = fixture();
    const { after } = await run(before, (ctx) => {
      building.setWallTop(ctx, "p-1", { to: "structure above", offset: units.in(-1) });
    });
    const drawn = (await run(before, (ctx) => void building.wall(ctx, { id: "drawn", level: "L1", from: { x: units.mm(0), y: units.mm(0) }, to: { x: units.mm(6000), y: units.mm(0) }, top: { to: "structure above", offset: units.in(-1) } }))).output;
    const create = commandsOf(drawn)[0] as { topSurface?: unknown };
    expect((wall(after, "p-1").placement as { topSurface?: unknown }).topSurface).toEqual(create.topSurface);
  });

  it("refuses in words, before anything is staged: not a wall, not there, a curved wall, and a top that isn't one", async () => {
    const m = fixture();
    await expect(run(m, (ctx) => building.setWallTop(ctx, ["p-1", "slab-l2"], "structure above"))).rejects.toThrow(`"slab-l2" is a slab, not a wall; building.setWallTop changes walls only.`);
    await expect(run(m, (ctx) => building.setWallTop(ctx, ["p-1", "d-1"], "structure above"))).rejects.toThrow(`"d-1" is an opening, not a wall`);
    await expect(run(m, (ctx) => building.setWallTop(ctx, "nope", "structure above"))).rejects.toThrow(`"nope" isn't in the script's model. Check the id, and include "wall" in reads.kinds.`);
    await expect(run(m, (ctx) => building.setWallTop(ctx, "w-arc", "structure above"))).rejects.toThrow(`"w-arc" is drawn along a curved path, not a straight line; building.setWallTop changes straight walls only.`);
    await expect(run(m, (ctx) => building.setWallTop(ctx, [], "structure above"))).rejects.toThrow("building.setWallTop needs at least one wall id.");
    await expect(run(m, (ctx) => building.setWallTop(ctx, "p-1", "slab" as never))).rejects.toThrow(`A wall's top is "structure above", "ceiling", "roof", { level, offset } or { to, elementId, offset }; "slab" isn't one.`);
    await expect(run(m, (ctx) => building.setWallTop(ctx, "p-1", { to: "floor" } as never))).rejects.toThrow(`A wall's top runs to "structure above", "ceiling" or "roof"; "floor" isn't one.`);
    await expect(run(m, (ctx) => building.setWallTop(ctx, "p-1", { level: "L2", to: "roof" } as never))).rejects.toThrow(`A top up to a level takes level, offset; "to" isn't one of them.`);
    await expect(run(m, (ctx) => building.setWallTop(ctx, "p-1", { level: "L2", offset: -203 } as never))).rejects.toThrow("A top offset is a length (units.in(-2), units.mm(150)); -203 isn't one.");
    await expect(run(m, (ctx) => building.setWallTop(ctx, "p-1", { level: "Level 9" }))).rejects.toThrow(`The top level "Level 9" isn't a level here.`);
  });

  it("passes on the kernel's refusals: a top under the base, a surface that isn't there", async () => {
    await expect(run(fixture(), (ctx) => building.setWallTop(ctx, "p-1", { level: "L1", offset: units.mm(-10) }))).rejects.toThrow("Level 1 isn't above Level 1");
    await expect(run(fixture(), (ctx) => building.setWallTop(ctx, "p-1", "ceiling"))).rejects.toThrow("There is no ceiling over Wall p-1 at its start, so its top can't run to a ceiling.");
  });
});

describe("building.setWallBase", () => {
  it("stands walls on the slab below, keeping their tops", async () => {
    const before = fixture();
    const { after } = await run(before, (ctx) => building.setWallBase(ctx, ["p-1"], "slab below"));
    const w = wall(after, "p-1");
    expect(w.placement).toMatchObject({ baseSurface: { to: "floor" }, topLevelId: "L2", topOffsetMm: -10 * IN });
    expect(w.height).toBeCloseTo(L2_MM - 10 * IN, 0);
    expect(rest(w)).toEqual(rest(wall(before, "p-1")));
  });

  it("raises a tied wall's base (its top stays) and a set-height wall's (its top goes up with it)", async () => {
    const before = fixture();
    const { after } = await run(before, (ctx) => building.setWallBase(ctx, ["p-2", "w-set"], { offset: units.in(4) }));
    const tied = wall(after, "p-2");
    expect(tied.placement).toMatchObject({ startOffsetMm: 4 * IN, endOffsetMm: 4 * IN, topLevelId: "L2", topOffsetMm: -10 * IN });
    expect(tied.height).toBeCloseTo(L2_MM - 14 * IN, 0);
    const set = wall(after, "w-set");
    expect(set.placement).toMatchObject({ startOffsetMm: 4 * IN, endOffsetMm: 4 * IN });
    expect(set.height).toBe(2400);
    // Back onto the level from the slab below: the surface base goes.
    const back = await run(apply(before, { type: "set_element_placement", elementId: "p-1", placement: { ...(wall(before, "p-1").placement as object), baseSurface: { to: "floor" } } } as Command), (ctx) => building.setWallBase(ctx, "p-1", { offset: units.mm(0) }));
    expect((wall(back.after, "p-1").placement as { baseSurface?: unknown }).baseSurface).toBeUndefined();
  });

  it("refuses a base that isn't one, in words", async () => {
    const m = fixture();
    await expect(run(m, (ctx) => building.setWallBase(ctx, "p-1", "floor" as never))).rejects.toThrow(`A wall's base is { offset }, "slab below" or { to: "slab below", offset }; "floor" isn't one.`);
    await expect(run(m, (ctx) => building.setWallBase(ctx, "p-1", { to: "slab above" } as never))).rejects.toThrow(`A wall's base stands on "slab below"; "slab above" isn't one.`);
    await expect(run(m, (ctx) => building.setWallBase(ctx, "slab-l1", "slab below"))).rejects.toThrow(`"slab-l1" is a slab, not a wall; building.setWallBase changes walls only.`);
  });
});
