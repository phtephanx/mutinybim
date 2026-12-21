/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import example from "../examples/conductor-path";
import { Building, referenceDistribution, TRANSFORMER } from "../../bim-kernel/__tests__/fixtures/electrical-building";
import { defineScript, routes, runScript, sliceModel, type ScriptContext } from "../src";

installFirstPartyAddOns();

async function exercise(assert: (ctx: ScriptContext) => void, partial = false) {
  const b = referenceDistribution();
  b.ok({
    type: "route_run", idPrefix: "bend", levelId: "lvl-1", domain: "conduit",
    system: { id: "power", kind: "power", name: "Power" },
    size: { shape: "conduit", tradeSizeMm: 25.4, conduitType: "emt" },
    fittings: { elbow_round: { family: "conduit.bend", params: { r_over_w: 10 } } },
    elevationMm: 2500, points: [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 2000 }],
  });
  b.ok({
    type: "route_run", idPrefix: "extra", levelId: "lvl-1", domain: "conduit",
    system: { id: "power", kind: "power", name: "Power" },
    size: { shape: "conduit", tradeSizeMm: 25.4, conduitType: "emt" },
    elevationMm: 2500, points: [{ x: 3000, y: 2000 }, { x: 3000, y: 4000 }],
  });
  b.ok({
    type: "route_run", idPrefix: "duct", levelId: "lvl-1", domain: "duct",
    system: { id: "air", kind: "supply_air", name: "Supply" },
    size: { shape: "round", diameter: 200 },
    elevationMm: 3500, points: [{ x: 0, y: 0 }, { x: 3000, y: 0 }],
  });
  return checkTrace(b, assert, partial);
}

function checkTrace(b: Building, assert: (ctx: ScriptContext) => void, partial = false) {
  const def = defineScript({
    kind: "route", reads: partial ? { kinds: ["wall"] } : { all: true }, parameters: {},
    run(ctx) { assert(ctx); ctx.report("checked", true); },
  });
  return runScript(def, { slice: sliceModel(b.head, def.manifest.reads), values: {}, scriptHash: "sha256:trace" });
}

test("measure tangents plus the true 254 mm quarter-circle, in either direction", async () => {
  await exercise(ctx => {
    const trace = routes.tracePath(ctx, ["bend-s1", "bend-s2"]);
    expect(trace.status).toBe("open");
    expect(trace.lengthMm).toBeCloseTo(5000 - 2 * 254 + 254 * Math.PI / 2, 5);
    expect(trace.pieces[0]?.pointsMm[1]).toEqual({ x: 2746, y: 0, z: 2500 });
    expect(trace.pieces[1]).toMatchObject({ id: "bend-f1", radiusMm: 254, turnDeg: 90 });
    expect(trace.pieces[2]?.pointsMm[0]).toEqual({ x: 3000, y: expect.closeTo(254, 8), z: 2500 });
    const reverse = routes.tracePath(ctx, ["bend-s2", "bend-s1"]);
    expect(reverse.pieces.flatMap(p => p.pointsMm)).toEqual(trace.pieces.flatMap(p => p.pointsMm).reverse());
  });
});

test("a missing assignment, repeated segment or partial span has no through length", async () => {
  await exercise(ctx => {
    for (const ids of [[], ["bend-s1"], ["bend-s1", "bend-s1"], ["missing"], ["bend-s1", "bend-s2", "extra-s1"]]) {
      expect(routes.tracePath(ctx, ids)).toMatchObject({ status: "broken", lengthMm: null, pieces: [] });
    }
  });
});

test("an omitted run cannot turn the bend into a sharp corner", async () => {
  await exercise(ctx => {
    expect(routes.tracePath(ctx, ["bend-s1", "bend-s2"])).toMatchObject({ status: "broken", lengthMm: null });
  }, true);
});

test("a straight duct reuses the geometry read and keeps both ends open", async () => {
  await exercise(ctx => {
    expect(routes.tracePath(ctx, ["duct-s1"])).toMatchObject({ status: "open", lengthMm: 3000, levelId: "lvl-1" });
  });
});

test("two ports of one terminal part do not reverse the first leg of a linked bend", async () => {
  const b = new Building();
  const port = TRANSFORMER.connectors[0]!;
  b.ok({
    type: "place_part", partId: "box", typeId: "box-1", levelId: "lvl-1", position: { x: 0, y: 0 }, mark: "Box", values: {},
    partType: { ...TRANSFORMER, connectors: [
      { ...port, id: "out", position: [0, 0, 300], direction: [1, 0, 0] },
      { ...port, id: "in", position: [3000, 2000, 300], direction: [0, -1, 0] },
    ] },
  });
  b.ok({
    type: "route_run", idPrefix: "bend", levelId: "lvl-1", domain: "conduit",
    system: { id: "power", kind: "power", name: "Power" },
    size: { shape: "conduit", tradeSizeMm: 25.4, conduitType: "emt" },
    fittings: { elbow_round: { family: "conduit.bend", params: { r_over_w: 10 } } },
    elevationMm: 300, points: [{ x: 3000, y: 0 }],
    from: { kind: "part", partId: "box", connectorId: "out" },
    to: { kind: "part", partId: "box", connectorId: "in" },
  });
  await checkTrace(b, ctx => {
    const forward = routes.tracePath(ctx, ["bend-s1", "bend-s2"]);
    const reverse = routes.tracePath(ctx, ["bend-s2", "bend-s1"]);
    for (const trace of [forward, reverse]) {
      expect(trace.status).toBe("linked");
      expect(trace.lengthMm).toBeCloseTo(5000 - 2 * 254 + 254 * Math.PI / 2, 5);
    }
    expect(reverse.pieces.flatMap(p => p.pointsMm)).toEqual(forward.pieces.flatMap(p => p.pointsMm).reverse());
  });
});

test("the published route example reports the open E-104 conduit bend without editing Showcase", async () => {
  expect(example.manifest.kind).toBe("route");
  const model = createShowcaseDemoModel("conductor-path");
  const out = await runScript(example, {
    slice: sliceModel(model, example.manifest.reads), values: {}, scriptHash: "sha256:conductor-path",
  });
  if (out.kind !== "edits") throw new Error("Expected a read-only report");
  expect(out.batches).toHaveLength(0);
  expect(out.report).toMatchObject([{
    label: "Way 1 centerline, excluding conductor tails",
    value: { status: "open", levelId: "L1", lengthMm: expect.any(Number), bends: [{ id: "db-1-r1c1-f1", turnDeg: expect.closeTo(45, 2) }] },
  }]);
}, 120_000);
