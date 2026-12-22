/**
 * SPDX-License-Identifier: Apache-2.0
 *
 * `mechanical.ductAcoustics` and `mechanical.roomCrosstalk` from a script:
 * measures in any unit, bands by frequency, and refusals in words. The method
 * and its published worked examples are tested in the Mechanical add-on.
 */
import { MECHANICAL_PACK } from "@permitzip/bim-pack-mechanical";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import { PackSet, bindModelPacks } from "@permitzip/bim-pack";
import { defineScript, mechanical, runScript, searchReference, sliceModel, units, type ScriptContext } from "../src";

const packs = PackSet.create([MECHANICAL_PACK]);
const ft2 = (v: number) => units.of("area", v, "ft2");

async function inScript<T>(body: (ctx: ScriptContext) => T): Promise<{ readonly value?: T; readonly error?: string }> {
  const model = createDemoModel();
  bindModelPacks(model.modelId, packs);
  let value: T | undefined;
  const script = defineScript({
    kind: "layout",
    reads: { levels: true, calc: ["mech.duct_acoustics", "mech.room_crosstalk"] },
    parameters: {},
    run(ctx) {
      value = body(ctx);
      ctx.report("done", true);
    },
  });
  try {
    await runScript(script, { slice: sliceModel(model, script.manifest.reads), values: {}, scriptHash: "duct-sound", packs });
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
  return value === undefined ? {} : { value };
}

const lined = (width: number) => [
  { kind: "duct" as const, clearWidth: units.in(width), clearHeight: units.in(width), length: units.ft(2), liner: units.in(1) },
  { kind: "elbow" as const, turnDimension: units.in(width), liner: units.in(1) },
  { kind: "duct" as const, clearWidth: units.in(width), clearHeight: units.in(width), length: units.ft(3), liner: units.in(1) },
];

describe("mechanical.ductAcoustics", () => {
  it("gives the same answer in metric, with the tables it came from", async () => {
    const r = await inScript((ctx) => [
      mechanical.ductAcoustics(ctx, { path: lined(12) }),
      mechanical.ductAcoustics(ctx, {
        path: [
          { kind: "duct", clearWidth: units.mm(304.8), clearHeight: units.mm(304.8), length: units.mm(609.6), liner: units.mm(25.4) },
          { kind: "elbow", turnDimension: units.mm(304.8), liner: units.mm(25.4) },
          { kind: "duct", clearWidth: units.mm(304.8), clearHeight: units.mm(304.8), length: units.mm(914.4), liner: units.mm(25.4) },
        ],
      }),
    ]);
    expect(r.error).toBeUndefined();
    const [imperial, metric] = r.value ?? [];
    expect(imperial?.path?.attenuationDb).toEqual([0.4, 3.6, 5.5, 11.7, 26.9, 29.1, 21.9, null]);
    expect(metric?.path?.attenuationDb).toEqual(imperial?.path?.attenuationDb);
    expect(imperial?.bandsHz).toEqual([63, 125, 250, 500, 1000, 2000, 4000, 8000]);
    expect(imperial?.citations.join("\n")).toMatch(/UFC 3-450-01 \(8 Dec 2022\): Table C-34/);
  });

  it("takes six absorption values as acoustics.takeoff gives them", async () => {
    const r = await inScript((ctx) =>
      mechanical.ductAcoustics(ctx, {
        sources: [{ name: "Fan", power: { 63: 60, 125: 60, 250: 60, 500: 60, 1000: 60, 2000: 60, 4000: 60, 8000: 60 }, source: "Test data" }],
        room: { distance: units.ft(6), surfaces: [{ name: "Ceiling", area: ft2(1000), absorption: [0.3, 0.3, 0.6, 0.8, 0.8, 0.8], source: "Test data" }] },
      }),
    );
    // 63 Hz as 0.7 of 125 Hz, 8000 Hz as 0.8 of 4000 Hz.
    expect(r.value?.room?.roomConstantFt2).toEqual([210, 300, 300, 600, 800, 800, 800, 640]);
    expect(r.value?.room?.nc).not.toBeNull();
    expect(r.value?.room?.dba).not.toBeNull();
  });

  it("withholds a band the maker left out", async () => {
    const r = await inScript((ctx) =>
      mechanical.ductAcoustics(ctx, {
        sources: [{ name: "Fan", power: { 125: 50, 250: 45, 500: 40, 1000: 38, 2000: 35, 4000: 30 }, source: "Test data" }],
        room: { distance: units.ft(6), roomConstantFt2: { 63: 300, 125: 300, 250: 300, 500: 300, 1000: 300, 2000: 300, 4000: 300, 8000: 300 } },
      }),
    );
    expect(r.value?.room?.levelDb[0]).toBeNull();
    expect(r.value?.room?.nc).toBeNull();
    expect(r.value?.issues.map((i) => i.message).join("\n")).toMatch(/no sound power given at 63 and 8000 Hz/);
  });

  it("does not pass a room target with a missing silencer band", async () => {
    const r = await inScript((ctx) => mechanical.ductAcoustics(ctx, {
      sources: [{
        name: "Fan", power: { 63: 0, 125: 0, 250: 0, 500: 0, 1000: 40, 2000: 0, 4000: 0, 8000: 0 }, source: "Test data",
        path: [{ kind: "data", label: "Silencer", source: "Test report", insertionLoss: { 63: 0, 125: 0, 250: 0, 500: 0, 2000: 0, 4000: 0, 8000: 0 } }],
      }],
      room: { distance: units.ft(5), roomConstantFt2: { 63: 300, 125: 300, 250: 300, 500: 300, 1000: 300, 2000: 300, 4000: 300, 8000: 300 } },
      target: { dba: 35, source: "Brief" },
    }));
    expect(r.error).toBeUndefined();
    expect(r.value?.sources[0]?.path.atLeastDb[4]).toBeNull();
    expect(r.value?.room?.dbaAtMost).toBeNull();
    expect(r.value?.room?.target?.verdict).toBe("not_proven");
  });

  it("says what to change when a band or a measure is wrong", async () => {
    const band = await inScript((ctx) => mechanical.ductAcoustics(ctx, { sources: [{ name: "Fan", power: { 100: 50 } as never, source: "Test data" }] }));
    expect(band.error).toMatch(/Fan power has 100; the octave bands are 63, 125/);
    const measure = await inScript((ctx) => mechanical.ductAcoustics(ctx, { path: [{ kind: "elbow", turnDimension: 12 as never }] }));
    expect(measure.error).toMatch(/turnDimension is a measure of length/);
    const both = await inScript((ctx) => mechanical.ductAcoustics(ctx, { path: lined(12), room: { distance: units.ft(6), roomConstantFt2: { 500: 300 } } }));
    expect(both.error).toMatch(/A room level needs sources with the manufacturer's sound power/);
  });
});

describe("mechanical.roomCrosstalk", () => {
  it("reports a level difference and keeps the STC and CAC as ratings of other things", async () => {
    const r = await inScript((ctx) =>
      mechanical.roomCrosstalk(ctx, {
        from: { name: "Office A", level: { 500: 60, 1000: 60, 2000: 60, 4000: 60 }, source: "Test level", opening: ft2(1) },
        path: [{ kind: "data", label: "Silencer", insertionLoss: { 500: 20, 1000: 25, 2000: 25, 4000: 20 }, source: "Test data" }],
        to: { name: "Office B", distance: units.ft(6), roomConstantFt2: { 500: 300, 1000: 300, 2000: 300, 4000: 300 } },
        partition: { area: ft2(100), transmissionLoss: { 500: 40, 1000: 45, 2000: 45, 4000: 45 }, source: "Test report", stc: 45 },
        ceiling: { cac: 35, source: "Test sheet" },
      }),
    );
    expect(r.error).toBeUndefined();
    expect(r.value?.speechDifferenceDb).toBeGreaterThan(30);
    expect(r.value?.levelDifferenceDb.slice(0, 3)).toEqual([null, null, null]);
    const words = r.value?.issues.map((i) => i.message).join("\n");
    expect(words).toMatch(/not an STC/);
    expect(words).toMatch(/CAC 35 \(Test sheet\) is recorded and not combined/);
    expect(Object.keys(r.value ?? {}).some((k) => /stc|cac/i.test(k))).toBe(false);
  });
});

describe("finding it", () => {
  it.each([
    ["duct noise calculation", "mechanical.ductAcoustics"],
    ["lined return elbow sound attenuation", "mechanical.ductAcoustics"],
    ["speech privacy crosstalk between offices through the plenum", "mechanical.roomCrosstalk"],
  ])("%s", (query, name) => {
    expect(JSON.stringify(searchReference(query)).includes(name)).toBe(true);
  });
});
