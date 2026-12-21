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
import { DEFAULT_SETTINGS, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, executeCommand, WALLS_TOP_CONSTRAINT_FEATURE, withUpgradePolicy, type Beam, type Column, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { building, defineScript, runScript, sliceModel, units, type ScriptContext } from "../src";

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
