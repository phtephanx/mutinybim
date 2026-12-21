/** @jest-environment node */
import { asElementId, DEFAULT_SETTINGS, withUpgradePolicy, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { PackSet, runPackCalc, runPackLint, withPackSet } from "@permitzip/bim-pack";
import { qty } from "@permitzip/bim-units";
import {
  CIVIL_PACK, CREATE_FEATURE_LINE, CREATE_FEATURE_LINE_COMMAND, DESIGN_VEHICLES, FEATURE_LINE_KIND_ROW, evaluateSweptPath, evaluateSweptPathTerrain, evaluateTerrainLine, gradingSurfaceRecord,
  solveVehicleSweptPath, type DesignVehicleSpec, type TinFace,
} from "../src";

const set = PackSet.create([CIVIL_PACK]);
const su = DESIGN_VEHICLES.su_30;
const route = [{ x: 0, y: 0 }, { x: 600, y: 0 }];
const surfaceId = "drive";
const limits = { groundClearanceMm: 250, approachAngleDeg: 5, departureAngleDeg: 5, maxGradePct: 10, maxCrossSlopePct: 3 };

// Each strip is two real Civil TIN faces. Omit one strip to make an interior hole.
function tin(z: (x: number, y: number) => number, breaks: number[] = [], gap?: number, id = surfaceId) {
  const xs = [-45000, ...breaks, 10000];
  const points = xs.flatMap((x, i) => [-5000, 5000].map((y) => ({
    id: String(i) + "/" + y, easting: qty("length", x, "mm"), northing: qty("length", y, "mm"),
    elevation: qty("length", z(x, y), "mm"),
  })));
  const faces: TinFace[] = [];
  for (let i = 0; i < xs.length - 1; i++) {
    if (i === gap) continue;
    const a = 2 * i;
    faces.push({ a, b: a + 2, c: a + 3 }, { a, b: a + 3, c: a + 1 });
  }
  return gradingSurfaceRecord(asElementId(id), {
    id, name: id, role: "proposed", linearUnit: "mm", sourceLinearUnit: "mm", points, faces,
  });
}

function check(drive: BimElement, vehicle: DesignVehicleSpec = { ...su, ...limits }) {
  return withPackSet(set, () => evaluateSweptPathTerrain(solveVehicleSweptPath(route, vehicle), { drive }, { surfaceId }));
}

test("flat ground leaves the plan untouched and only evaluates configured limits", () => {
  const plan = solveVehicleSweptPath(route, su);
  const before = JSON.stringify(plan);
  const elements = { drive: tin(() => 450) };
  const result = withPackSet(set, () => evaluateSweptPathTerrain(plan, elements, { surfaceId, ...limits }));
  expect(result.conflicts).toEqual([]);
  expect(result.pass).toBe(true);
  expect(result.stations[0]?.tractor?.breakOverMarginMm).toBeCloseTo(250);
  expect(JSON.stringify(plan)).toEqual(before);
  expect(check(elements.drive, su).pass).toBe(false);
});

test.each([12, -12])("%i%% ramp exceeds 10%% at each station without an overhang strike", (pct) => {
  const result = check(tin(x => x * pct / 100));
  expect(result.conflicts.map(c => c.stationMm)).toEqual([0, 300, 600]);
  for (const c of result.conflicts) {
    expect(c).toMatchObject({ kind: "grade_exceeded", surfaceId });
    expect(c.marginMm).toBeCloseTo(-121.92); // 2% of 6096 mm
  }
  expect(result.stations[0]?.tractor?.gradePct).toBeCloseTo(pct);
  expect(check(tin(x => x * 0.1)).pass).toBe(true);
});

test("the WB-67 trailer high-centres where its tractor and SU-30 clear", () => {
  // Front axle at x=0. Kingpin x=-(21.5-1.5) ft, trailer axle 45.5 ft farther back.
  // Symmetric 4% crest at midspan rises 0.04 * 22.75 * 304.8 = 277.368 mm.
  // At x=0 both tractor axles are on one tangent. The SU-30 straddles the
  // very same peak earlier, with 250 - 0.04 * 3048 = 128.08 mm left.
  const peak = -(20 + 22.75) * 304.8;
  const drive = tin(x => -0.04 * Math.abs(x - peak), [peak]);
  const crossing = [{ x: peak + 3048, y: 0 }, { x: 0, y: 0 }];
  const driveOver = (vehicle: DesignVehicleSpec) => withPackSet(set, () =>
    evaluateSweptPathTerrain(solveVehicleSweptPath(crossing, vehicle), { drive }, { surfaceId, ...limits }));
  const wb = driveOver(DESIGN_VEHICLES.wb_67);
  expect(wb.conflicts.at(-1)).toMatchObject({ kind: "high_centred", body: "trailer", stationMm: 9982.2, surfaceId });
  expect(wb.conflicts.at(-1)?.marginMm).toBeCloseTo(-27.368, 5);
  expect(wb.stations.at(-1)?.tractor?.breakOverMarginMm).toBeCloseTo(250);
  const short = driveOver(su);
  expect(short.stations[0]?.tractor?.breakOverMarginMm).toBeCloseTo(128.08);
  expect(short.pass).toBe(true);
});

test("sharp sags at either end cross the corresponding overhang line", () => {
  const front = check(tin(x => Math.max(0, 0.2 * x), [0]));
  expect(front.conflicts[0]?.kind).toBe("front_overhang_strike");
  expect(front.conflicts[0]?.marginMm).toBeCloseTo(1219.2 * (Math.tan(Math.PI / 36) - 0.2));
  const rear = check(tin(x => Math.max(0, -0.2 * (x + 6096)), [-6096]));
  expect(rear.conflicts[0]?.kind).toBe("rear_overhang_strike");
});

test("cross slope uses wheel spacing and rotates with the vehicle", () => {
  const plan = solveVehicleSweptPath([{ x: 0, y: 3500 }, { x: 0, y: 3800 }], su);
  const drive = tin(x => 0.05 * x);
  const result = withPackSet(set, () => evaluateSweptPathTerrain(plan, { drive }, { surfaceId, ...limits }));
  expect(result.conflicts[0]?.kind).toBe("cross_slope_exceeded");
  expect(result.conflicts[0]?.marginMm).toBeCloseTo(-0.02 * 8 * 304.8 * 0.88);
  expect(result.stations[0]?.tractor?.crossSlopePct).toBeCloseTo(-5);
});

test("a missing interior sample stays off surface even with another TIN underneath", () => {
  const drive = tin(() => 100, [-3150, -2950], 1);
  const other = tin(() => 0, [], undefined, "other");
  const plan = solveVehicleSweptPath(route, su);
  const result = withPackSet(set, () => evaluateSweptPathTerrain(plan, { drive, other }, { surfaceId, ...limits }));
  expect(result.pass).toBe(false);
  expect(result.stations[0]?.evaluated).toBe(false);
  expect(result.conflicts[0]).toMatchObject({ kind: "off_surface", surfaceId, stationMm: 0, marginMm: null });
});

// At y=3900 both tracks are inside, but the left bumper corners are outside.
test.each([4000, 3900])("missing wheel or corner coverage at y=%i cannot clear", y => {
  const plan = solveVehicleSweptPath([{ x: 0, y }, { x: 300, y }], su);
  const result = withPackSet(set, () => evaluateSweptPathTerrain(plan, { drive: tin(() => 0) }, { surfaceId, ...limits }));
  expect(result.status).toBe("NOT_EVALUATED");
  expect(result.conflicts.map(c => c.kind)).toEqual(["off_surface", "off_surface"]);
});

test("a bump inside the front projection strikes even though the tip clears", () => {
  const drive = tin(x => x === 609.6 ? 120 : 0, [0, 609.6, 1219.2]);
  expect(check(drive).conflicts[0]?.kind).toBe("front_overhang_strike");
});

test("calc and lint use real selected ground, including after a surface-only edit", () => {
  const terrain = { surfaceId, maxGradePct: 10 };
  const start: ModelState = {
    modelId: "terrain", revision: 0 as ModelState["revision"], connections: [], settings: DEFAULT_SETTINGS,
    elements: { drive: tin(x => x * 0.12) },
  };
  const created = withPackSet(set, () => withUpgradePolicy(() => true, () => CREATE_FEATURE_LINE_COMMAND.execute(start, {
    type: CREATE_FEATURE_LINE,
    id: "path", name: "SU-30", role: "swept_path", closed: false, sweptPathTerrain: terrain,
    vertices: route.map(p => ({ xMm: p.x, yMm: p.y })),
  }, {})));
  if (!created.ok) throw new Error(created.error.message);
  const model = created.model;
  const path = model.elements.path!;
  const inputs = { vehicle: "su_30", centerlineFt: [{ xFt: 0, yFt: 0 }, { xFt: 2, yFt: 0 }] };
  const calc = (extra: object, m?: ModelState) => {
    const r = runPackCalc(set, { calc: "civil.swept_path", inputs: { ...inputs, ...extra }, ...(m ? { model: m } : {}) });
    if (!r.ok) throw new Error(r.reason);
    return r.run;
  };
  const plain = calc({}, model);
  expect(plain.detail).not.toHaveProperty("terrain");
  expect(plain.detail).toMatchObject({ pass: true });
  const fine = calc({ terrain, stepFt: 0.5 }, model);
  expect(fine.detail).toMatchObject({ terrain: { stations: [0, 152.4, 304.8, 457.2, 609.6].map(stationMm => ({ stationMm })) } });
  const ramp = calc({ terrain }, model);
  expect(ramp.detail).toMatchObject({ pass: false, terrain: { pass: false } });
  expect(ramp.issues.some(i => i.message.includes("grade_exceeded"))).toBe(true);
  expect(calc({ terrain }).values.find(v => v.key === "status")?.value).toBe("NOT_EVALUATED");
  const lint = (m: ModelState) => runPackLint(m, set, { ids: ["drive"] }).filter(f => f.rule === "civil.swept_path_terrain");
  for (const unitSystem of ["imperial", "metric"] as const) {
    const local = { ...model, settings: { ...model.settings, unitSystem } };
    const shown = unitSystem === "metric" ? /grade_exceeded at STA 0[+]000[.]\d{3} m .*margin .*121[.]9 mm/ :
      /grade_exceeded at STA 0[+]0\d[.]\d{2} ft .*margin .*4[.]8"/;
    expect(lint(local)[0]?.message).toMatch(shown);
    expect(calc({ terrain }, local).issues.find(i => i.message.includes("grade_exceeded"))?.message).toMatch(shown);
  }
  expect(lint({ ...model, elements: { path, drive: tin(() => 0) } })).toEqual([]);
  expect(runPackLint({ ...model, elements: { path } }, set).some(f => f.message.includes("off_surface"))).toBe(true);
});

test("terrain stations follow the centerline through a bend and include the short final interval", () => {
  const path = [{ x: 0, y: 0 }, { x: 900, y: 0 }, { x: 900, y: 1200.5 }];
  const drive = tin(() => 0);
  // The 762 mm samples straddle the turn. The 300 mm samples land on it and leave a 0.5 mm tail.
  for (const [stepMm, stations] of [
    [762, [0, 762, 1524, 2100.5]],
    [300, [0, 300, 600, 900, 1200, 1500, 1800, 2100, 2100.5]],
  ] as const) {
    const plan = solveVehicleSweptPath(path, su, { stepMm });
    expect(plan.totalLengthFt).toBe(6.9);
    const terrain = withPackSet(set, () => evaluateSweptPathTerrain(plan, { drive }, { surfaceId, ...limits }));
    expect(terrain.stations.map(s => s.stationMm)).toEqual(stations);
  }
});

test("a closed feature line includes the return leg in both plan and terrain checks", () => {
  const line = {
    id: "path", name: "SU-30", role: "swept_path" as const, closed: true,
    sweptPathTerrain: { surfaceId, maxGradePct: 10 },
    vertices: [{ xMm: 0, yMm: 0 }, { xMm: 900, yMm: 0 }, { xMm: 900, yMm: 1200 }],
  };
  const base: ModelState = {
    modelId: "loop", revision: 0 as ModelState["revision"], connections: [], settings: DEFAULT_SETTINGS,
    elements: { drive: tin(() => 0) },
  };
  const created = withPackSet(set, () => withUpgradePolicy(() => true, () => CREATE_FEATURE_LINE_COMMAND.execute(base, {
    type: CREATE_FEATURE_LINE, ...line,
  }, {})));
  if (!created.ok) throw new Error(created.error.message);
  const model = created.model;
  const inputs = { vehicle: "su_30" as const, featureLineId: line.id };
  // Three exact multiples of the 300 mm step. The closing segment is 1500 mm.
  expect(evaluateSweptPath(model, inputs).poses.at(-1)?.stationMm).toBe(3600);
  expect(withPackSet(set, () => evaluateTerrainLine(model, line))?.terrain.stations.at(-1)?.stationMm).toBe(3600);
  const result = runPackCalc(set, { calc: "civil.swept_path", model, inputs: { ...inputs, terrain: line.sweptPathTerrain } });
  if (!result.ok) throw new Error(result.reason);
  expect(result.run.values.find(v => v.key === "path_length_ft")?.value).toBeCloseTo(11.8, 1);
});

test("feature line axes follow surface edits, close loops and never export fallback elevations", () => {
  const vertices = [{ xMm: 0, yMm: 0 }, { xMm: 1000, yMm: 0 }, { xMm: 1000, yMm: 1000 }];
  const line = {
    kind: "civil.feature_line", id: "loop", name: "Loop", role: "swept_path", closed: true, version: 0, authoredRev: {},
    vertices: vertices.map(p => ({ ...p, relativeToSurfaceId: surfaceId, offsetMm: 20 })),
  } as unknown as BimElement;
  const path = FEATURE_LINE_KIND_ROW.shape!.polyline3d!;
  expect(path(line, {})).toBeNull();
  const points = (rise: number) => withPackSet(set, () => path(line, { drive: tin(x => x * rise) }));
  expect(points(0)).toEqual([{ x: 0, y: 0, z: 20 }, { x: 1000, y: 0, z: 20 }, { x: 1000, y: 1000, z: 20 }, { x: 0, y: 0, z: 20 }]);
  expect(points(-0.1)?.[1]?.z).toBeCloseTo(-80);
});
