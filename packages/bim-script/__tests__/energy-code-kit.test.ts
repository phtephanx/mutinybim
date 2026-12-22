/**
 * SPDX-License-Identifier: Apache-2.0
 *
 * `PartBuilder.energyCodeData` and `mechanical.energyCodeCheck` from a script:
 * what the builder stores, what it refuses, and the report's tables on a sheet.
 * The limits and the method are tested in the Thermal and Mechanical add-ons.
 */
import { MECHANICAL_PACK } from "@permitzip/bim-pack-mechanical";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import { PackSet, bindModelPacks } from "@permitzip/bim-pack";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { building, defineScript, documents, equipment, mechanical, parts, runScript, searchReference, sliceModel, units, type EnergyCodeData, type EnergyCodeGiven, type HvacRatings, type ProvisionSetInput, type ScriptContext } from "../src";

const packs = PackSet.create([MECHANICAL_PACK]);

async function inScript<T>(body: (ctx: ScriptContext) => T): Promise<{ readonly value?: T; readonly error?: string }> {
  const model = createDemoModel();
  bindModelPacks(model.modelId, packs);
  let value: T | undefined;
  const script = defineScript({
    kind: "layout",
    reads: { all: true, calc: ["mech.energy_code_check"] },
    parameters: {},
    run(ctx) {
      value = body(ctx);
      ctx.report("done", true);
    },
  });
  try {
    await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], Object.values(PROTOCOL_FEATURES)), values: {}, scriptHash: "energy-code", packs });
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
  return value === undefined ? {} : { value };
}

const RATINGS: HvacRatings = { heating: "gas", coolingBtuh: 60_000, airflowCfm: 2_000, outdoorAirCfm: 190, seer2: 14, eer: 11.5 };
const CODE: EnergyCodeData = { equipmentClass: "packaged_air_conditioner", zoning: "single_zone", economizer: "none" };
const unit = (ratings: HvacRatings = RATINGS, code: EnergyCodeData = CODE) => {
  const p = parts.part("Packaged rooftop unit", { type: "Synthetic", category: "mechanical_equipment" });
  p.box({ length: units.in(84), width: units.in(48), height: units.in(42) });
  return p.hvacRatings(ratings).energyCodeData(code).build();
};
function place(ctx: ScriptContext, code?: EnergyCodeData): void {
  ctx.edit({ type: "save_part_types", label: "Unit", types: [{ typeId: "test.energy-code", definition: unit(RATINGS, code) }] });
  const level = building.level(ctx, { name: "Test roof", elevation: units.ft(40) });
  equipment.place(ctx, { level, type: "test.energy-code", at: { x: units.ft(500), y: units.ft(500) }, mark: "RTU-X" });
}

describe("PartBuilder.energyCodeData", () => {
  it("stores each value under the name the check reads, and nothing it wasn't given", () => {
    const def = unit(RATINGS, { ...CODE, energyRecoveryRatioPct: 0, exceptions: ["economizer:heat_recovery", "off_hours:continuous"] });
    expect(def.typeValues).toMatchObject({ equipment_class: "packaged_air_conditioner", economizer: "none", energy_code_exceptions: "economizer:heat_recovery off_hours:continuous" });
    expect(Object.keys(def.typeValues ?? {})).not.toContain("demand_control_ventilation");
    expect(def.typeParams.map((p) => p.name)).toEqual(expect.arrayContaining(Object.keys(def.typeValues ?? {})));
  });

  it.each<[string, Record<string, unknown>, RegExp]>([
    ["an unknown key", { econimizer: "air" }, /econimizer/],
    ["a choice it doesn't know", { economizer: "yes" }, /none, air, water/],
    ["a negative number", { fanMotorHp: -1 }, /fan_motor|horsepower|fanMotorHp/i],
    ["an exception that isn't written group:name", { exceptions: ["small unit"] }, /group:name/],
  ])("refuses %s", (_, bad, words) => {
    expect(() => unit(RATINGS, bad as EnergyCodeData)).toThrow(words);
  });
});

describe("mechanical.energyCodeCheck", () => {
  it("reports a placed unit, and what an added option or a smaller size changes", async () => {
    const r = await inScript((ctx) => {
      place(ctx);
      const at = (given?: EnergyCodeGiven) => mechanical.energyCodeCheck(ctx, { units: ["RTU-X"], code: "iecc_2021", climateZone: "4A", ...(given ? { given: { "RTU-X": given } } : {}) });
      return [at(), at({ economizer: "air" }), at({ coolingBtuh: 53_900 })];
    });
    expect(r.error).toBeUndefined();
    const economizer = (r.value ?? []).map((x) => x.units[0]?.checks.find((c) => c.id === "economizer"));
    expect(economizer.map((c) => [c?.requirement, c?.provided])).toEqual([["required", "no"], ["required", "yes"], ["not_required", "no"]]);
    const [report] = r.value ?? [];
    expect(report).toMatchObject({ ok: true, code: { id: "iecc_2021", chosen: "named" }, climateZone: "4A", occupancy: "all_other", occupancyAssumed: true });
    expect(report?.openItems).toContainEqual(expect.objectContaining({ unit: "RTU-X", provision: "economizer", section: "C403.5" }));
  });

  it("keeps the building row open in both script results and sheet data when reviewing a type", async () => {
    const r = await inScript((ctx) => {
      place(ctx);
      return mechanical.energyCodeCheck(ctx, { units: ["test.energy-code"], code: "iecc_2021", climateZone: "4A" });
    });
    expect(r.error).toBeUndefined();
    expect(r.value?.openItems).toContainEqual(expect.objectContaining({ unit: "ALL UNITS", provision: "building_economizer", provided: "unknown" }));
    expect(r.value?.tables?.openItems.rows).toContainEqual(expect.objectContaining({ unit: "ALL UNITS", status: "UNKNOWN" }));
  });

  it("gives tables that go straight to a sheet", async () => {
    const r = await inScript((ctx) => {
      place(ctx);
      const { tables } = mechanical.energyCodeCheck(ctx, { units: ["RTU-X"], code: "iecc_2021", climateZone: "4A" });
      if (!tables) throw new Error("no tables");
      return Object.values(tables).map((t) => documents.printedSize(ctx, documents.staticTable(ctx, t)).widthMm);
    });
    expect(r.error).toBeUndefined();
    // Each fits a 36 in. wide sheet beside its title block.
    for (const width of r.value ?? [Number.POSITIVE_INFINITY]) expect(width).toBeLessThan(740);
  });

  it("says why it can't run instead of returning a verdict", async () => {
    const r = await inScript((ctx) => mechanical.energyCodeCheck(ctx, { code: "iecc_2021", units: ["RTU-404"] }));
    expect(r.value).toMatchObject({ ok: false, units: [], tables: null });
    expect(r.value?.issues[0]?.message).toContain("RTU-404");
    const typo = await inScript((ctx) => mechanical.energyCodeCheck(ctx, { units: [], given: { "RTU-X": { tonnage: 5 } as never } }));
    expect(typo.error).toMatch(/tonnage/);
  });
});

it("takes an economizer stated for the energy model and for the code check, and refuses two answers", () => {
  const unit = () => parts.part("RTU", { type: "Shared data", category: "mechanical_equipment" }).box({ length: units.in(60), width: units.in(40), height: units.in(40) });
  const ratings = { heating: "gas", economizer: true, economizerHighLimitF: 65 } as const;
  const same = { economizer: "air", economizerHighLimitF: 65, economizerHighLimit: "fixed_dry_bulb" } as const;
  for (const made of [unit().hvacRatings(ratings).energyCodeData(same), unit().energyCodeData(same).hvacRatings(ratings)]) {
    const def = made.build();
    expect(def.typeValues).toMatchObject({ economizer: "air", economizer_high_limit_f: 65 });
    expect(def.typeParams.filter((p) => p.name === "economizer")).toHaveLength(1);
  }
  expect(unit().hvacRatings({ heating: "gas", economizer: false }).energyCodeData({ economizer: "water" }).build().typeValues.economizer).toBe("water");
  expect(() => unit().hvacRatings(ratings).energyCodeData({ economizer: "none" })).toThrow(/economizer is .*none.* here and true/);
  expect(() => unit().hvacRatings(ratings).energyCodeData({ economizerHighLimitF: 75 })).toThrow(/Give it once/);
});

describe("codes as data", () => {
  const LIMIT = { change: "parameter", name: "economizer_from", value: 70_000, unit: "Btu/h", reason: "Test City raises the limit (made up)" } as const;
  const CITY: ProvisionSetInput = { schema: 1, id: "test-city", label: "Test City (made up)", base: "iecc_2021", changes: [LIMIT] };

  it("has no default edition: with no code recorded or named it says what to record", async () => {
    const r = await inScript((ctx) => { place(ctx); return mechanical.energyCodeCheck(ctx, { units: ["RTU-X"], climateZone: "4A" }); });
    expect(r.value).toMatchObject({ ok: false, code: null, units: [], issues: [{ severity: "error", message: expect.stringContaining("code_of_record.energy") }] });
  });

  it("reads a code, saves an amendment to it, and checks under it in the same script", async () => {
    const r = await inScript((ctx) => {
      place(ctx);
      const base = mechanical.energyCode(ctx, "iecc_2021");
      const id = mechanical.saveEnergyCode(ctx, CITY);
      const report = mechanical.energyCodeCheck(ctx, { units: ["RTU-X"], code: id, climateZone: "4A" });
      return { base, codes: mechanical.energyCode(ctx, id).codes, report };
    });
    expect(r.error).toBeUndefined();
    expect(r.value?.base.code?.parameters).toContainEqual(expect.objectContaining({ name: "economizer_from", value: 54_000, unit: "Btu/h" }));
    expect(r.value?.base.vocabulary).toContainEqual(expect.objectContaining({ name: "unit.cooling_capacity_btuh", unit: "Btu/h" }));
    expect(r.value?.codes).toEqual(["iecc_2021", "test-city"]);
    expect(r.value?.report).toMatchObject({ ok: true, code: { id: "test-city", amendments: ["Test City raises the limit (made up)"] } });
    expect(r.value?.report.units[0]?.checks.find((c) => c.id === "economizer")).toMatchObject({ requirement: "not_required", amendments: ["Test City raises the limit (made up)"] });
  });

  it("refuses a code that can't run, and saves nothing", async () => {
    const bad = (code: unknown) => inScript((ctx) => mechanical.saveEnergyCode(ctx, code as ProvisionSetInput));
    expect((await bad({ ...CITY, base: "iecc_1999" })).error).toMatch(/based on iecc_1999, which isn't here/);
    expect((await bad({ ...CITY, changes: [{ ...LIMIT, unit: "cfm" }] })).error).toMatch(/economizer/);
    expect((await bad({ ...CITY, changes: [{ change: "parameter", name: "economizer_from", value: 1 }] })).error).toMatch(/reason/);
    expect((await bad({ ...CITY, id: "iecc_2021" })).error).toMatch(/an add-on supplies|circle/);
  });
});

it("is found by the words a designer uses", () => {
  for (const query of ["does this rooftop unit need an economizer", "comcheck mechanical", "HVAC energy code", "demand control ventilation required"]) {
    expect([query, searchReference(query, 5).map((h) => h.name)]).toEqual([query, expect.arrayContaining(["mechanical.energyCodeCheck"])]);
  }
});
