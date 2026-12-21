/** @jest-environment node */
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import type { ScriptReads } from "@permitzip/bim-library";
import { serverProtocol } from "@permitzip/bim-sync";
import { building, checkScriptOutput, defineScript, runScript, sliceModel, units, type PassageBottleneckEvidence, type PassageSection, type ScriptDefinition } from "../src";

const FEATURES = serverProtocol().features;
const READS: ScriptReads = { levels: true, kinds: ["space", "wall", "opening"] };
const point = (x: number, y: number) => ({ x: units.mm(x), y: units.mm(y) });
const narrow = { kind: "door_opening", opening: "narrow" } as const;
const section = { kind: "space_section", space: "corridor", from: point(1800, 0), to: point(1800, 1200) } as const;

function execute(model: ModelState, script: ScriptDefinition) {
  return runScript(script, { slice: sliceModel(model, script.manifest.reads, [], FEATURES), values: {}, scriptHash: "sample" });
}

async function fixture(): Promise<Readonly<ModelState>> {
  const head: ModelState = { modelId: "passage-sample", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const setup = defineScript({
    kind: "layout",
    reads: { levels: true },
    parameters: {},
    run(ctx) {
      building.level(ctx, { id: "L1", name: "Ground", elevation: units.mm(0) });
      building.level(ctx, { id: "L2", name: "Upper", elevation: units.mm(4000) });
      const rect = [point(0, 0), point(6000, 0), point(6000, 1200), point(0, 1200)];
      building.space(ctx, { id: "corridor", level: "L1", number: "1", name: "Passage", outline: rect });
      building.space(ctx, { id: "notch", level: "L1", number: "2", name: "Notched", outline: [point(0, 1600), point(5000, 1600), point(5000, 2600), point(2500, 2600), point(2500, 4300), point(0, 4300)] });
      building.space(ctx, { id: "untouched", level: "L1", number: "3", name: "Not drawn" });
      const away = (x: number, width: number) => [point(x, 20000), point(x + width, 20000), point(x + width, 26000), point(x, 26000)];
      building.space(ctx, { id: "moved", level: "L1", number: "5", name: "Passage away from the origin", outline: away(10000, 914.4) });
      building.space(ctx, { id: "tighter", level: "L1", number: "6", name: "One micrometre narrower", outline: away(30000, 914.399) });
      building.space(ctx, { id: "upper", level: "L2", number: "4", name: "Upper passage", outline: rect });
      const wall = building.wall(ctx, { level: "L1", from: point(0, 0), to: point(6000, 0), thickness: units.mm(150), height: units.mm(3000) });
      building.door(ctx, { id: "narrow", wall, along: units.mm(700), width: units.in(36) });
      building.door(ctx, { id: "wide", wall, along: units.mm(2500), width: units.mm(1100) });
      building.door(ctx, { id: "tie", wall, along: units.mm(4200), width: units.mm(914.4) });
      building.window(ctx, { id: "window", wall, along: units.mm(5400), width: units.mm(700) });
    },
  });
  let model: ModelState | undefined;
  const checked = checkScriptOutput(head, await execute(head, setup), { features: FEATURES, pictures: false, onAfterEdits(after) { model = after; } });
  if (!checked.ok || !model) throw new Error("The passage fixture didn't build.");
  return model;
}

async function compare(model: ModelState, sections: readonly PassageSection[], reads = READS, level = "L1"): Promise<PassageBottleneckEvidence> {
  const script = defineScript({
    kind: "layout",
    reads,
    parameters: {},
    run(ctx) { ctx.report("widths", building.passageBottleneckEvidence(ctx, { level, sections })); },
  });
  const out = await execute(model, script);
  expect(out.kind).toBe("edits");
  if (out.kind === "edits") expect(out.batches).toEqual([]);
  expect(out.report?.[0]?.value).toBeDefined();
  return out.report?.[0]?.value as PassageBottleneckEvidence;
}

describe("selected passage width evidence", () => {
  let model: ModelState;
  beforeAll(async () => { model = await fixture(); });

  it("keeps the A-103 print room dimensions tied to the seeded space and door", async () => {
    const seed = createShowcaseDemoModel();
    const evidence = await compare(seed, [
      { kind: "space_section", space: "sp-105", from: point(14326, 7400), to: point(17069, 7400) },
      { kind: "door_opening", opening: "d-106" },
    ]);
    expect(evidence).toMatchObject({
      status: "measured", limitingWidth: units.mm(914), limitingSectionIndexes: [1],
      sections: [{ modeledWidth: units.mm(2743) }, { hostId: "w-l1-print-s" }],
    });
    expect(JSON.stringify(seed.elements["a103-passage-widths"])).toContain("914 mm");
  });

  it("measures modeled widths with source ids and keeps each limiting selection in order", async () => {
    const door = model.elements.narrow;
    if (door?.kind !== "opening") throw new Error("No authored door.");
    const before = JSON.stringify(model);
    const result = await compare(model, [section, { kind: "door_opening", opening: "wide" }, narrow, { kind: "door_opening", opening: "tie" }]);
    expect(result).toMatchObject({
      status: "measured", scope: "selected_modeled_widths_only", level: "L1",
      limitingWidth: units.mm(914.4), limitingSectionIndexes: [2, 3],
      sections: [
        { modeledWidth: units.mm(1200), sourceId: "corridor", kind: "space_section" },
        { modeledWidth: units.mm(1100), sourceId: "wide" },
        { modeledWidth: units.mm(914.4), sourceId: "narrow", hostId: door.hostId, sectionIndex: 2 },
        { modeledWidth: units.mm(914.4), sourceId: "tie", hostId: door.hostId },
      ],
    });
    expect(JSON.stringify(model)).toBe(before);
  });

  it("accepts a straight cross-section in either direction on either axis", async () => {
    const evidence = await compare(model, [
      { ...section, from: section.to, to: section.from },
      { ...section, from: point(6000, 600), to: point(0, 600) },
    ]);
    expect(evidence).toMatchObject({ status: "measured", limitingSectionIndexes: [0], sections: [{ modeledWidth: units.mm(1200) }, { modeledWidth: units.mm(6000) }] });
  });

  it("ties a corridor away from the origin with a door of the same width, in either order", async () => {
    // Subtracting these coordinates gives 914.3999999999996, not 914.4.
    expect(10914.4 - 10000).not.toBe(914.4);
    const moved = { kind: "space_section", space: "moved", from: point(10000, 23000), to: point(10914.4, 23000) } as const;
    for (const sections of [[moved, narrow], [narrow, moved]]) {
      expect(await compare(model, sections)).toMatchObject({
        status: "measured", limitingWidth: units.mm(914.4), limitingSectionIndexes: [0, 1],
        sections: [{ modeledWidth: units.mm(914.4) }, { modeledWidth: units.mm(914.4) }],
      });
    }
  });

  it("accepts endpoints copied from an outline saved between whole micrometres, but not a micrometre off it", async () => {
    const corridor = model.elements.corridor;
    if (corridor?.kind !== "space" || corridor.bounds.kind !== "outline") throw new Error("No drawn corridor.");
    // Centring a 1200 mm room in a 3000.001 mm region leaves edges like these.
    const [low, high] = [900.0005, 2100.0005];
    const outline = [{ x: 0, y: low }, { x: 6000, y: low }, { x: 6000, y: high }, { x: 0, y: high }];
    const centred: ModelState = { ...model, elements: { ...model.elements, corridor: { ...corridor, bounds: { ...corridor.bounds, outline } } } };
    const across = { kind: "space_section", space: "corridor", from: point(1800, low), to: point(1800, high) } as const;
    expect(await compare(centred, [across, narrow])).toMatchObject({
      status: "measured", limitingSectionIndexes: [1], sections: [{ modeledWidth: units.mm(1200) }, { modeledWidth: units.mm(914.4) }],
    });
    for (const off of [{ ...across, from: point(1800, low + 0.001) }, { ...across, to: point(1800, high - 0.001) }, { ...across, from: point(0, low), to: point(0, high) }]) {
      expect(await compare(centred, [off])).toMatchObject({ status: "not_checked" });
    }
    for (const off of [{ ...section, from: point(1800, 0.001) }, { ...section, to: point(1800, 1199.999) }]) {
      expect(await compare(model, [off])).toMatchObject({ status: "not_checked" });
    }
  });

  it("still reports a corridor one micrometre narrower as the only limit", async () => {
    const tighter = { kind: "space_section", space: "tighter", from: point(30000, 23000), to: point(30914.399, 23000) } as const;
    expect(await compare(model, [narrow, tighter])).toMatchObject({ status: "measured", limitingWidth: units.mm(914.399), limitingSectionIndexes: [1] });
    expect(await compare(model, [tighter, narrow])).toMatchObject({ status: "measured", limitingWidth: units.mm(914.399), limitingSectionIndexes: [0] });
  });

  it.each([
    ["diagonal", { ...section, to: point(1750, 1200) }, "square across"],
    ["on edge", { ...section, from: point(0, 0), to: point(0, 1200) }, "square across"],
    ["short", { ...section, to: point(1800, 1000) }, "square across"],
    ["near side", { ...section, to: point(1800, 1199.99) }, "square across"],
    ["wrong dimensions", { ...section, to: { x: units.mm(1800), y: units.acFt(90) } }, "finite lengths"],
    ["notched outline", { ...section, space: "notch" }, "not a supported"],
    ["undrawn", { ...section, space: "untouched" }, "drawn space outline"],
    ["different storey", { ...section, space: "upper" }, "not on the selected level"],
    ["missing space", { ...section, space: "missing" }, "native space"],
    ["window", { kind: "door_opening", opening: "window" }, "native door"],
  ] satisfies readonly (readonly [string, PassageSection, string])[])("does not claim a bottleneck with %s", async (_label, unsupported, reason) => {
    const result = await compare(model, [narrow, unsupported]);
    expect(result).toMatchObject({ status: "not_checked", sections: [{ status: "measured" }, { status: "not_checked", reason: expect.stringContaining(reason) }] });
    expect(result).not.toHaveProperty("limitingWidth");
  });

  it("works for exact ids alone and never invents missing host geometry in a partial slice", async () => {
    const door = model.elements.narrow;
    if (door?.kind !== "opening") throw new Error("No authored door.");
    const scoped = await compare(model, [narrow, section], { ids: ["L1", "narrow", door.hostId, "corridor"] });
    expect(scoped.status).toBe("measured");
    const omitted = await compare(model, [narrow, section], { ids: ["L1", "narrow", "corridor"] });
    expect(omitted).toMatchObject({ status: "not_checked", sections: [{ status: "not_checked", reason: expect.stringContaining("host wall") }, { status: "measured" }] });
    const differentLevel = await compare(model, [narrow], READS, "L2");
    expect(differentLevel).toMatchObject({ status: "not_checked", sections: [{ status: "not_checked", reason: expect.stringContaining("selected level") }] });
    expect(await compare(model, [narrow], READS, "Ground")).toMatchObject({ status: "not_checked", sections: [], reason: expect.stringContaining("exact id") });
  });

  it("does not trust an opening whose authored cut falls past the host", async () => {
    const door = model.elements.narrow;
    if (door?.kind !== "opening") throw new Error("No authored door.");
    const shifted = { ...model, elements: { ...model.elements, narrow: { ...door, offset: 5900 } } };
    expect(await compare(shifted, [narrow])).toMatchObject({ status: "not_checked", sections: [{ status: "not_checked", reason: expect.stringContaining("within the host line") }] });
  });

  it("bounds the selected comparison before reading any geometry", async () => {
    for (const sections of [[], Array.from({ length: 33 }, () => narrow)]) {
      expect(await compare(model, sections)).toMatchObject({ status: "not_checked", sections: [], reason: expect.stringContaining("1 to 32") });
    }
  });
});
