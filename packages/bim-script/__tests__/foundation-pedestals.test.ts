/**
 * @jest-environment node
 *
 * building.pedestal: a script puts a concrete foundation pedestal or pier on a footing. It is a component in the
 * "pedestal" category of class struct.pedestal with a stated positive height (`struct.pedestal_height_mm`), a
 * rectangular or round plan, and a bottom at its level plus `baseOffset`. Invalid sizes are refused in words.
 *
 * Fails on main: the kit had no pedestal.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, executeCommand, withUpgradePolicy, type BimElement, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { building, defineScript, KIT_ENTRIES, KIT_EXAMPLES, runScript, searchReference, sliceModel, units } from "../src";

const IN = 25.4;

async function apply(model: ModelState, run: (ctx: Parameters<typeof building.pedestal>[0]) => void): Promise<ModelState> {
  const script = defineScript({ kind: "layout", reads: { levels: true, kinds: ["column", "component"] }, parameters: {}, run });
  const out = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE]), values: {}, scriptHash: "sha256:foundation-pedestals" });
  if (out.kind !== "edits") throw new Error(`Expected edits, got ${out.kind}`);
  return withUpgradePolicy(
    () => true,
    () => {
      let m = model;
      for (const batch of out.batches) {
        const result = executeCommand(m, batch);
        if (!result.ok) throw new Error(result.error.message);
        m = { ...result.model, revision: (m.revision + 1) as Revision };
      }
      return m;
    },
  );
}

const empty = (): ModelState => ({ modelId: "pedestals", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });
const of = (m: ModelState, id: string): Extract<BimElement, { kind: "component" }> => {
  const e = m.elements[id];
  if (e?.kind !== "component") throw new Error(`${id} is not a component`);
  return e;
};

describe("building.pedestal", () => {
  beforeAll(() => installFirstPartyAddOns());

  it("puts a rectangular and a round pedestal with their height, size and bottom offset", async () => {
    let sq = "";
    let rd = "";
    const m = await apply(empty(), (ctx) => {
      const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
      sq = building.pedestal(ctx, { level, at: { x: units.ft(5), y: units.ft(5) }, width: units.in(24), depth: units.in(20), height: units.in(30), baseOffset: units.in(-30), rotationDeg: 90, mark: "PD1" });
      rd = building.pedestal(ctx, { level, at: { x: units.ft(15), y: units.ft(5) }, width: units.in(24), shape: "round", height: units.in(30), mark: "PD2" });
    });
    expect(of(m, sq)).toMatchObject({ category: "pedestal", classId: "struct.pedestal", values: { mark: "PD1" }, rotationDeg: 90 });
    expect(of(m, sq).size.x).toBeCloseTo(24 * IN, 6);
    expect(of(m, sq).size.y).toBeCloseTo(20 * IN, 6);
    expect(of(m, sq).values?.["struct.pedestal_height_mm"]).toBeCloseTo(30 * IN, 6);
    expect(of(m, sq).values?.["struct.pedestal_shape"]).toBeUndefined();
    expect(of(m, sq).placement?.kind === "point" ? of(m, sq).placement : null).toMatchObject({ offsetMm: expect.closeTo(-30 * IN, 6) });
    expect(of(m, rd).values?.["struct.pedestal_shape"]).toBe("round");
    expect(of(m, rd).size.y).toBeCloseTo(24 * IN, 6);
  });

  it("refuses a zero or negative height, width or depth, a bad shape, and a round pedestal with another depth", async () => {
    await apply(empty(), (ctx) => {
      const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
      const spec = { level, at: { x: units.ft(0), y: units.ft(0) }, width: units.in(24), height: units.in(30) };
      expect(() => building.pedestal(ctx, { ...spec, height: units.in(0) })).toThrow(/height must be more than zero/);
      expect(() => building.pedestal(ctx, { ...spec, height: units.in(-3) })).toThrow(/height must be more than zero/);
      expect(() => building.pedestal(ctx, { ...spec, width: units.in(0) })).toThrow(/width must be more than zero/);
      expect(() => building.pedestal(ctx, { ...spec, depth: units.in(0) })).toThrow(/depth must be more than zero/);
      expect(() => building.pedestal(ctx, { ...spec, shape: "hex" as never })).toThrow(/rectangular" or "round/);
      expect(() => building.pedestal(ctx, { ...spec, shape: "round", depth: units.in(18) })).toThrow(/diameter/);
    });
  });

  it("is in the reference with a worked example, and the example is listed", () => {
    expect(KIT_ENTRIES.some((e) => e.name === "building.pedestal")).toBe(true);
    expect(searchReference("concrete pier foundation pedestal").some((r) => JSON.stringify(r).includes("building.pedestal"))).toBe(true);
    expect(KIT_EXAMPLES.some((e) => e.name === "foundation-pedestals")).toBe(true);
  });
});
