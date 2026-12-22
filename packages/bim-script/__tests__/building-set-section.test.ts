/**
 * @jest-environment node
 *
 * `building.setSection`: re-section an existing column or beam in place. The
 * member is redrawn from the catalogue in the same edit and keeps its id,
 * mark, placement, phase and construction stage; an unknown section, a beam
 * section on a column or a section of the other material is refused in words
 * listing what the member can take, before anything is sent.
 *
 * Fails on the code before it: there was no kit function, and the only edit
 * that reached `struct.section` left the member drawn at its old size.
 */
import { measureElement, planGraphicsContext, planGraphicsOf, sectionProperties, DEFAULT_SETTINGS, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, executeCommand, WALLS_TOP_CONSTRAINT_FEATURE, withUpgradePolicy, type Beam, type Column, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { building, defineScript, runScript, sliceModel, units, type ScriptContext, type WideFlangeSpec } from "../src";

const IN = 25.4;
const r1 = (mm: number) => Math.round(mm * 10) / 10;
const empty = (): ModelState => ({ modelId: "script-set-section", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });

async function run(body: (ctx: ScriptContext) => void, start = empty()): Promise<ModelState> {
  const script = defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run: body });
  const out = await runScript(script, { slice: sliceModel(start, script.manifest.reads, [], [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, WALLS_TOP_CONSTRAINT_FEATURE]), values: {}, scriptHash: "sha256:set-section-test" });
  if (out.kind !== "edits") throw new Error(`expected edits, got ${out.kind}`);
  let model = start;
  withUpgradePolicy(
    () => true,
    () => {
      for (const cmd of out.batches) {
        const res = executeCommand(model, cmd);
        if (!res.ok) throw new Error(`${cmd.type} failed: ${res.error.code} — ${res.error.message}`);
        model = { ...res.model, revision: (model.revision + 1) as Revision };
      }
    },
  );
  return model;
}

async function refusal(body: (ctx: ScriptContext) => void, start: ModelState): Promise<string> {
  const script = defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run: body });
  try {
    const out = await runScript(script, { slice: sliceModel(start, script.manifest.reads, [], [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, WALLS_TOP_CONSTRAINT_FEATURE]), values: {}, scriptHash: "sha256:set-section-refusal" });
    return `no refusal: ${out.kind}`;
  } catch (e) {
    return (e as Error).message;
  }
}

const frame = () =>
  run((ctx) => {
    building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
    building.level(ctx, { id: "L2", name: "Level 2", elevation: units.ft(11) });
    building.createPhase(ctx, { id: "ph-precast", name: "Precast erection" });
    building.column(ctx, { id: "c1", level: "L1", at: { x: units.ft(0), y: units.ft(0) }, topLevel: "L2", section: "PC24X24", mark: "C1" });
    building.column(ctx, { id: "s1", level: "L1", at: { x: units.ft(30), y: units.ft(0) }, topLevel: "L2", section: "W10X33", mark: "S1" });
    building.beam(ctx, { id: "it1", level: "L2", from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(30), y: units.ft(0) }, section: "IT32/20", mark: "IT-1" });
    building.beam(ctx, { id: "dt1", level: "L2", from: { x: units.ft(6), y: units.ft(0) }, to: { x: units.ft(6), y: units.ft(60) }, section: "12DT30", width: units.ft(10), mark: "DT-1" });
    building.setPhases(ctx, ["c1", "it1"], { created: "ph-precast" });
  }).then((model) =>
    withUpgradePolicy(() => true, () => {
      // A construction stage, put on as the model's server would (the script slice here predates stages).
      let m = model;
      for (const cmd of [{ type: "add_construction_stage", stageId: "stage-erect", name: "Erect precast" }, { type: "set_construction_stage", stageId: "stage-erect", elementIds: ["c1"] }] as const) {
        const res = executeCommand(m, cmd);
        if (!res.ok) throw new Error(res.error.message);
        m = { ...res.model, revision: (m.revision + 1) as Revision };
      }
      return m;
    }),
  );

describe("building.setSection re-sections a member in place", () => {
  beforeAll(() => {
    installFirstPartyAddOns();
  });

  it("creates and re-sections a steel tube at its outside dimensions, rejecting incompatible shapes", async () => {
    const start = await run((ctx) => {
      building.column(ctx, { id: "h1", level: "L1", at: { x: units.ft(9), y: units.ft(3) }, topLevel: "L2", section: "hss 10×6×3/8" });
    }, await frame());
    expect(start.elements.h1).toMatchObject({ classId: "struct.column_steel", size: { x: 152.4, y: 254 }, values: { "struct.section": "HSS10X6X3/8" } });
    const changed = await run((ctx) => building.setSection(ctx, "h1", "HSS8X8X1/2"), start);
    expect(changed.elements.h1).toMatchObject({ size: { x: 203.2, y: 203.2 }, values: { "struct.section": "HSS8X8X1/2" } });
    for (const target of ["c1", "it1"]) expect(await refusal((ctx) => building.setSection(ctx, target, "HSS8X8X1/2"), start)).toMatch(/needs a steel column/);
    expect(await refusal((ctx) => building.setSection(ctx, "s1", "HSS6.625X0.280"), start)).toMatch(/needs a steel column/);
  });

  it("keeps a void in both member helpers, the turned column plan and the sloped beam takeoff", async () => {
    const at = (x: number, y: number) => ({ x: units.mm(x), y: units.mm(y) });
    const outline = [at(-100, -50), at(100, -50), at(100, 50), at(-100, 50)];
    const sectionHole = [at(-80, -30), at(80, -30), at(80, 30), at(-80, 30)];
    const model = await run((ctx) => {
      building.level(ctx, { id: "L1", name: "Ground", elevation: units.mm(0) });
      building.column(ctx, { level: "L1", id: "post", classId: "struct.column_steel", at: at(50000, 30000), rotationDeg: 32, height: units.mm(3000), outline, sectionHole });
      building.beam(ctx, { level: "L1", id: "tube", from: at(0, 0), to: at(6000, 0), startOffset: units.mm(3000), endOffset: units.mm(4000), outline, sectionHole });
    });
    const post = model.elements["post"]!;
    const ctx = planGraphicsContext(model, { levelId: "L1", scale: 48, discipline: "structure", detail: "medium", drawing: "view" });
    const cuts = planGraphicsOf(post, ctx)?.flatMap((g) => g.form === "polyline" && g.pen === "cut" ? [sectionProperties(g.points).areaMm2] : []);
    expect(cuts?.[0]).toBeCloseTo(20000, 5);
    expect(cuts?.[1]).toBeCloseTo(9600, 5);
    for (const [id, volume] of [["post", 0.0312], ["tube", 0.0624]] as const) {
      const quantities = measureElement(model.elements, model.elements[id]!)?.values;
      expect(quantities?.["qto.volume"]).toBeCloseTo(volume, 7);
      expect(quantities?.["qto.mass"]).toBeUndefined();
    }
  });

  it("redraws a precast column from the catalogue and keeps its id, placement, mark, phase and stage", async () => {
    const start = await frame();
    const before = start.elements["c1"] as Column;
    const model = await run((ctx) => building.setSection(ctx, "c1", "pc24x36"), start);
    const after = model.elements["c1"] as Column;
    expect(after.values?.["struct.section"]).toBe("PC24X36");
    expect(after.size).toEqual({ x: r1(24 * IN), y: r1(36 * IN) });
    expect({ ...after, size: before.size, values: before.values, version: before.version, authoredRev: before.authoredRev }).toEqual(before);
    expect(after.values?.["mark"]).toBe("C1");
    expect(after.phaseCreated).toBe("ph-precast");
    expect(before.constructionStageId).toBe("stage-erect");
    expect(after.constructionStageId).toBe("stage-erect");
  });

  it("re-sections a steel column and a beam in one call per section", async () => {
    const start = await frame();
    const model = await run((ctx) => {
      building.setSection(ctx, "s1", "W8X31");
      building.setSection(ctx, ["it1"], "IT42/24");
    }, start);
    expect((model.elements["s1"] as Column).size).toEqual({ x: 203.2, y: 203.2 });
    const it = model.elements["it1"] as Beam;
    expect({ name: it.sectionName, w: it.widthMm, d: it.depthMm, mark: it.values?.["mark"] }).toEqual({ name: "IT42/24", w: r1(36 * IN), d: r1(42 * IN), mark: "IT-1" });
  });

  it("keeps a double tee's flange width for another tee, takes a new one with width, and drops it for any other section", async () => {
    const start = await frame();
    const kept = await run((ctx) => building.setSection(ctx, "dt1", "12DT34"), start);
    expect({ w: (kept.elements["dt1"] as Beam).widthMm, d: (kept.elements["dt1"] as Beam).depthMm }).toEqual({ w: r1(120 * IN), d: r1(34 * IN) });
    const wider = await run((ctx) => building.setSection(ctx, "dt1", "12DT34", { width: units.ft(11) }), start);
    expect((wider.elements["dt1"] as Beam).widthMm).toBe(r1(132 * IN));
    const it = await run((ctx) => building.setSection(ctx, "dt1", "IT32/20"), start);
    expect((it.elements["dt1"] as Beam).values?.["struct.flange_width"]).toBeUndefined();
    expect((it.elements["dt1"] as Beam).widthMm).toBe(r1(32 * IN));
  });

  it("refuses in words, before sending anything", async () => {
    const start = await frame();
    expect(await refusal((ctx) => building.setSection(ctx, "c1", "PC99X99"), start)).toContain(`building.setSection: c1: "PC99X99" isn't a section in the Structural catalogue. A column takes a wide-flange steel section`);
    expect(await refusal((ctx) => building.setSection(ctx, "c1", "12DT30"), start)).toContain("is a precast beam section, not a column section");
    expect(await refusal((ctx) => building.setSection(ctx, "it1", "IT42/24", { width: units.ft(3) }), start)).toContain("IT42/24 isn't a double tee, so it takes no flange width");
    expect(await refusal((ctx) => building.setSection(ctx, "L1", "PC24X36"), start)).toContain("L1 is a level, not a column or beam");
    // The kernel's own words for steel on a precast column.
    expect(await refusal((ctx) => building.setSection(ctx, "c1", "W8X31"), start)).toContain("is a precast concrete column, and W8X31 is a steel section");
  });
});

/** Made up, not a rolled shape: 2 x 10 x 0.6 + 11.8 x 0.4 = 16.72 in² of plate, about 56.9 lb/ft. */
const OWN: WideFlangeSpec = {
  name: "DW13X58", depth: units.in(13), flangeWidth: units.in(10), webThickness: units.in(0.4), flangeThickness: units.in(0.6),
  weight: units.of("line_load", 58, "plf"), source: "Made-up section, test data",
};

describe("a wide flange given with its own dimensions", () => {
  beforeAll(() => {
    installFirstPartyAddOns();
  });

  it("goes on a new column and beam, and on an existing one, and a catalogue section takes it off again", async () => {
    const start = await frame();
    const model = await run((ctx) => {
      building.column(ctx, { id: "o1", level: "L1", at: { x: units.ft(60), y: units.ft(0) }, topLevel: "L2", section: OWN, mark: "O1" });
      building.beam(ctx, { id: "ob1", level: "L2", from: { x: units.ft(60), y: units.ft(0) }, to: { x: units.ft(80), y: units.ft(0) }, section: OWN, mark: "OB1" });
      building.setSection(ctx, "s1", OWN);
    }, start);
    const [o1, ob1, s1] = ["o1", "ob1", "s1"].map((id) => model.elements[id]) as [Column, Beam, Column];
    expect([o1.classId, o1.material, o1.size]).toEqual(["struct.column_steel", "steel", { x: 254, y: 330.2 }]);
    expect([ob1.classId, ob1.sectionName, ob1.widthMm, ob1.depthMm]).toEqual(["struct.beam_steel", "DW13X58", 254, 330.2]);
    expect(s1.size).toEqual({ x: 254, y: 330.2 });
    for (const el of [o1, ob1, s1]) {
      expect(el.values?.["struct.section"]).toBe("DW13X58");
      expect(JSON.parse(String(el.values?.["struct.section_definition"]))).toMatchObject({ name: "DW13X58", depth: 330.2, source: "Made-up section, test data" });
    }
    const back = await run((ctx) => building.setSection(ctx, "s1", "W10X33"), model);
    expect((back.elements["s1"] as Column).values).toEqual({ "struct.section": "W10X33", mark: "S1" });
  });

  it.each(["metric", "imperial"] as const)("reports oversized sections in the project's %s units for creation and changes", async (unitSystem) => {
    const model = await frame();
    const start = { ...model, settings: { ...model.settings, unitSystem } };
    const oversized = { ...OWN, depth: units.ft(13) };
    const message = unitSystem === "metric" ? /mm deep and .*mm wide.*mm/ : /13'-0" deep and .*" wide.*"/;
    expect(await refusal((ctx) => building.setSection(ctx, "s1", oversized), start)).toMatch(message);
    expect(await refusal((ctx) => { building.column(ctx, { level: "L1", at: { x: units.ft(60), y: units.ft(0) }, section: oversized }); }, start)).toMatch(message);
  });

  it("is refused in words when it can't be the member's section", async () => {
    const start = await frame();
    const column = (section: WideFlangeSpec, more: object = {}) => (ctx: ScriptContext) => void building.column(ctx, { level: "L1", at: { x: units.ft(60), y: units.ft(0) }, topLevel: "L2", section, ...more });
    expect(await refusal(column({ ...OWN, weight: units.of("line_load", 58, "N/m") }), start)).toMatch(/building\.column: "DW13X58"'s dimensions make about 56\.9 lb\/ft/);
    expect(await refusal(column({ ...OWN, weight: units.in(58) }), start)).toContain(`"DW13X58"'s weight is a line load (units.of("line_load", …, "plf")); the value given is a length.`);
    const { weight: _weight, ...unweighed } = OWN;
    expect(await refusal(column(unweighed as WideFlangeSpec), start)).toContain(`"DW13X58" is missing its weight. Give the published value`);
    expect(await refusal(column({ ...OWN, name: "W10X33" }), start)).toContain("W10X33 is already in the Structural catalogue");
    expect(await refusal(column({ ...OWN, Ix: 1 } as WideFlangeSpec), start)).toMatch(/Ix/);
    expect(await refusal(column(OWN, { width: units.in(10) }), start)).toContain("DW13X58's own dimensions set its shape; leave width, depth and outline out.");
    expect(await refusal(column(OWN, { classId: "struct.column_precast" }), start)).toContain("needs class struct.column_steel");
    expect(await refusal(column(OWN, { values: { "struct.section_definition": "{}" } }), start)).toContain("give a section's own dimensions as section");
    expect(await refusal((ctx) => building.setSection(ctx, "c1", OWN), start)).toContain("c1 is a precast concrete column, and DW13X58 is a steel section");
    expect(await refusal((ctx) => building.setSection(ctx, "s1", "DW13X58"), start)).toContain("give its name with its own published dimensions, weight and source");
  });
});
