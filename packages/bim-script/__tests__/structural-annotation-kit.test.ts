/**
 * @jest-environment node
 *
 * `building.annotateBeam`, `building.annotateColumn` and `documents.structuralAnnotation`: what they write, what they
 * refuse, and that a value cleared with null is gone rather than zero.
 */
import { DEFAULT_SETTINGS, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, executeCommand, WALLS_TOP_CONSTRAINT_FEATURE, withUpgradePolicy, type Beam, type Column, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { building, defineScript, documents, runScript, sliceModel, units, type ScriptContext } from "../src";

const empty = (): ModelState => ({ modelId: "script-struct-annotation", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });
const features = [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, WALLS_TOP_CONSTRAINT_FEATURE];

async function run(body: (ctx: ScriptContext) => void, start = empty()): Promise<ModelState> {
  const script = defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run: body });
  const out = await runScript(script, { slice: sliceModel(start, script.manifest.reads, [], features), values: {}, scriptHash: "sha256:struct-annotation-test" });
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
    await runScript(script, { slice: sliceModel(start, script.manifest.reads, [], features), values: {}, scriptHash: "sha256:struct-annotation-refusal" });
    return "no refusal";
  } catch (e) {
    return (e as Error).message;
  }
}
const p = (x: number, y: number) => ({ x: units.ft(x), y: units.ft(y) });
const frame = () => run((ctx) => {
  building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
  building.beam(ctx, { id: "b1", level: "L1", from: p(0, 0), to: p(30, 0), section: "W18X35", mark: "G-1" });
  building.column(ctx, { id: "c1", level: "L1", at: p(0, 0), section: "W8X31", mark: "C-1", height: units.ft(12) });
});
const vals = (m: ModelState, id: string) => ((m.elements[id] as Beam | Column).values ?? {}) as Record<string, unknown>;

beforeAll(() => installFirstPartyAddOns());

describe("structural annotation in the script kit", () => {
  it("writes reactions in newtons from kips, the stud count, the grade note and the moment ends", async () => {
    const m0 = await frame();
    const m = await run((ctx) => building.annotateBeam(ctx, "b1", { reactionStart: 15, reactionEnd: 12.5, studs: 24, gradeNote: "65 KSI", startConnection: "moment", endConnection: "shear" }), m0);
    const v = vals(m, "b1");
    expect(v["struct.reaction_start"]).toBeCloseTo(15 * 4448.2216152605, 3);
    expect(v["struct.reaction_end"]).toBeCloseTo(12.5 * 4448.2216152605, 3);
    expect(v["struct.stud_count"]).toBe(24);
    expect(v["struct.grade_note"]).toBe("65 KSI");
    expect(v["struct.connection_start"]).toBe("moment");
    expect(v["struct.connection_end"]).toBe("shear");
  });

  it("clears a value with null, leaving it unknown rather than zero", async () => {
    const m0 = await run((ctx) => building.annotateBeam(ctx, "b1", { reactionStart: 15, studs: 24 }), await frame());
    const m = await run((ctx) => building.annotateBeam(ctx, "b1", { reactionStart: null, studs: null }), m0);
    expect(vals(m, "b1")["struct.reaction_start"]).toBeUndefined();
    expect(vals(m, "b1")["struct.stud_count"]).toBeUndefined();
  });

  it("refuses a column, a negative reaction, a zero stud count, an unknown option and an unknown connection", async () => {
    const m0 = await frame();
    expect(await refusal((ctx) => building.annotateBeam(ctx, "c1", { studs: 4 }), m0)).toMatch(/not a beam/);
    expect(await refusal((ctx) => building.annotateBeam(ctx, "b1", { reactionStart: -1 }), m0)).toMatch(/kips/);
    expect(await refusal((ctx) => building.annotateBeam(ctx, "b1", { studs: 0 }), m0)).toMatch(/whole number above zero/);
    expect(await refusal((ctx) => building.annotateBeam(ctx, "b1", { reaction: 5 } as never), m0)).toMatch(/reaction/);
    expect(await refusal((ctx) => building.annotateBeam(ctx, "b1", { startConnection: "pinned" } as never), m0)).not.toBe("no refusal");
  });

  it("writes the column's base plate, size, note and grade note", async () => {
    const m = await run((ctx) => building.annotateColumn(ctx, "c1", { basePlate: "BP1", basePlateSize: 'PL 14"X14"X1"', note: "SEE S-501", gradeNote: "65 KSI" }), await frame());
    const v = vals(m, "c1");
    expect(v["struct.base_plate"]).toBe("BP1");
    expect(v["struct.base_plate_size"]).toBe('PL 14"X14"X1"');
    expect(v["struct.base_note"]).toBe("SEE S-501");
    expect(v["struct.grade_note"]).toBe("65 KSI");
  });

  it("sets a view's compact notation and a reference TOS from a level and offset", async () => {
    const m = await run((ctx) => {
      const plan = documents.planView(ctx, { level: "L1", name: "Framing", scale: 96 });
      documents.structuralAnnotation(ctx, plan, { notation: "compact", references: [{ id: "tos-a", at: p(-6, 10), level: "L1", offset: units.in(-6), label: "Typical TOS" }] });
    }, await frame());
    const view = Object.values(m.elements).find((e) => e.kind === "view") as unknown as { props?: { structuralAnnotation?: { notation: string; references: { id: string; offsetMm?: number; levelId?: string }[] } } };
    expect(view.props?.structuralAnnotation?.notation).toBe("compact");
    expect(view.props?.structuralAnnotation?.references[0]).toMatchObject({ id: "tos-a", levelId: "L1" });
    expect(view.props?.structuralAnnotation?.references[0]?.offsetMm).toBeCloseTo(-152.4, 0);
  });

  it("refuses a reference with no datum, or on a level the model does not have", async () => {
    const m0 = await frame();
    const plan = async (spec: Parameters<typeof documents.structuralAnnotation>[2]) => refusal((ctx) => {
      const v = documents.planView(ctx, { level: "L1", name: "Framing", scale: 96 });
      documents.structuralAnnotation(ctx, v, spec);
    }, m0);
    expect(await plan({ references: [{ id: "r", at: p(0, 0) }] })).toMatch(/needs a level/);
    expect(await plan({ references: [{ id: "r", at: p(0, 0), level: "nope" }] })).toMatch(/isn't a level/);
    expect(await plan({})).toMatch(/give a notation/);
  });
  it("starts a new structural floor plan on the compact notation, and leaves other plans alone", async () => {
    const m = await run((ctx) => {
      documents.planView(ctx, { id: "v-struct", level: "L1", name: "Framing", scale: 96, discipline: "structure" });
      documents.planView(ctx, { id: "v-arch", level: "L1", name: "Plan", scale: 96, discipline: "architecture" });
    }, await frame());
    const props = (id: string) => (m.elements[id] as unknown as { props?: { structuralAnnotation?: { notation: string } } }).props;
    expect(props("v-struct")?.structuralAnnotation?.notation).toBe("compact");
    expect(props("v-arch")?.structuralAnnotation).toBeUndefined();
  });
});
