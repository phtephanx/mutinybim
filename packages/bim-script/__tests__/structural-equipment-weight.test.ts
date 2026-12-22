/** @jest-environment node */
import { asElementId, asRevision, DEFAULT_SETTINGS, type ModelState, type PartInstance, type PartTypeElement } from "@permitzip/bim-kernel";
import { frameOf } from "@permitzip/bim-pack-structural";
import { defineScript, runScript, sliceModel, structural, units, type EquipmentWeightInput } from "../src";
import example from "../examples/structural-equipment-weight";

const lb = (value: number) => units.of("mass", value, "lb");
const fill = { netArea: units.of("area", 12, "ft2"), depth: units.in(3), density: units.of("density", 144, "lb/ft3") };
const study = { base: lb(800), curb: lb(100), accessories: lb(68), fill };

describe("structural.equipmentWeight", () => {
  it("uses net area, not gross footprint, and counts each mass once", () => {
    // 12 ft² × (3/12) ft × 144 lb/ft³ = 432 lb. At standard g, W = 1,400 lbf.
    const result = structural.equipmentWeight(study);
    expect(result).toMatchObject({ status: "weight_only", missing: [], base: lb(800), curb: lb(100), accessories: lb(68) });
    expect(units.in_(result.fillVolume!, "ft3")).toBeCloseTo(3);
    expect(units.in_(result.fillMass!, "lb")).toBeCloseTo(432);
    expect(units.in_(result.totalMass!, "lb")).toBeCloseTo(1400);
    expect(units.in_(result.gravityForce!, "lbf")).toBeCloseTo(1400);
    expect(result).not.toHaveProperty("reactions");
    expect(result).not.toHaveProperty("capacity");
  });

  it("supports mixed units and explicitly confirmed absent items", () => {
    const base = units.of("mass", 100, "kg");
    const masses = { base, curb: lb(0), accessories: lb(0) };
    const bare = structural.equipmentWeight({ ...masses, fill: "none" });
    expect(bare.totalMass).toEqual(base);
    expect(bare.fillMass).toEqual(lb(0));
    const metric = structural.equipmentWeight({ ...masses, fill: {
      netArea: units.of("area", 2, "m2"), depth: units.mm(100), density: units.of("density", 2300, "kg/m3"),
    } });
    expect(units.in_(metric.gravityForce!, "N")).toBeCloseTo(560 * 9.80665);
  });

  it.each(["base", "curb", "accessories", "fill"] as const)("holds for unknown %s", (name) => {
    expect(structural.equipmentWeight({ ...study, [name]: null })).toMatchObject({
      status: "hold", missing: [name], totalMass: null, gravityForce: null,
    });
  });

  it("preserves known volume but never defaults missing density or partial weights", () => {
    const partial = structural.equipmentWeight({ ...study, accessories: null, fill: { ...fill, density: null } });
    expect(partial).toMatchObject({ status: "hold", missing: ["accessories", "fill.density"], fillMass: null, gravityForce: null });
    expect(units.in_(partial.fillVolume!, "ft3")).toBeCloseTo(3);
    expect(structural.equipmentWeight({} as EquipmentWeightInput)).toMatchObject({
      status: "hold", missing: ["base", "curb", "accessories", "fill"], totalMass: null,
    });
    expect(structural.equipmentWeight({ ...study, fill: { ...fill, depth: null, netArea: null } })).toMatchObject({
      missing: ["fill.netArea", "fill.depth"], fillVolume: null, fillMass: null, totalMass: null,
    });
  });

  it("refuses forces for masses, negative adders and invalid fill geometry or density", () => {
    for (const invalid of [
      { base: units.of("force", 1, "lbf") }, { curb: lb(-1) }, { base: lb(0) },
      { accessories: { ...lb(1), value: Infinity } }, { fill: { ...fill, depth: units.mm(0) } },
      { fill: { ...fill, netArea: units.m(1) } }, { fill: { ...fill, density: lb(145) } },
    ]) expect(() => structural.equipmentWeight({ ...study, ...invalid })).toThrow();
  });
});

describe("modeled equipment mass", () => {
  const type: PartTypeElement = {
    kind: "part_type", id: asElementId("showcase:rtu-carrier-50fc06@1"), version: 1, authoredRev: {},
    definition: { familyName: "Synthetic RTU", typeName: "Base", category: "mechanical_equipment",
      typeParams: [], typeValues: { operating_weight: 556 }, instanceParams: [], connectors: [],
      geometry: [], symbol: [], tagFields: [], source: { kind: "builtin", libraryVersion: "test" } },
  };
  const model = (values: PartInstance["values"]): ModelState => {
    const part: PartInstance = {
      kind: "part", id: asElementId("rtu-1"), typeId: type.id, version: 1, authoredRev: {}, mark: "RTU-1",
      levelId: asElementId("roof"), position: { x: 0, y: 0 }, offsetMm: 0, rotationDeg: 0, values,
    };
    return { modelId: "roof", revision: asRevision(1), elements: { [type.id]: type, [part.id]: part }, settings: DEFAULT_SETTINGS, connections: [] };
  };

  it.each([
    [{}, 556], [{ operating_weight: 800 }, 800], [{ weight: 900 }, 900], [{ operating_weight: 0 }, null],
  ] as const)("uses the frame's effective operating mass for %j", async (values, expected) => {
    const m = model(values);
    const frame = frameOf(m);
    const output = await runScript(example, { slice: sliceModel(m, example.manifest.reads), values: {}, scriptHash: "sha256:equipment" });
    expect(output).toMatchObject({ kind: "edits", batches: [] });
    expect(output.report?.[0]?.value).toMatchObject({ status: "hold", gravityForce: null });
    if (expected === null) {
      expect(frame.equipment).toHaveLength(0);
      expect(output.report?.[1]?.value).toMatchObject({ status: "hold", missing: ["base"], totalLbf: null });
    } else {
      expect(frame.equipment[0]?.weight).toBeCloseTo(expected * 4.4482216152605);
      expect(output.report?.[1]?.value).toMatchObject({
        status: "weight_only", baseLb: expect.closeTo(expected), totalLbf: expect.closeTo(expected + 100 + 68 + 432),
      });
    }
  });

  it("withholds an instance value when the script cannot read its type", async () => {
    const read = defineScript({ kind: "check", reads: { kinds: ["part"] }, parameters: {}, run(ctx) {
      ctx.report("mass", structural.equipmentMass(ctx, "rtu-1"));
    } });
    // The slice normally hydrates part types automatically. Simulate a broken type reference.
    const m = model({ weight: 800 });
    const orphan = { ...m, elements: { "rtu-1": m.elements["rtu-1"]! } };
    const output = await runScript(read, { slice: sliceModel(orphan, read.manifest.reads), values: {}, scriptHash: "sha256:mass" });
    expect(output.report?.[0]?.value).toBeNull();
  });
});
