/**
 * @jest-environment node
 *
 * Issue #317 — Site Utilities Catalog, Hydraulics/Fire-Flow/Demand Calcs,
 * and Separation/Cover Lints (100% synthetic data):
 * - Catalog: 18 utility classes, 6 services, 6 pipe materials, parameter sets,
 *   11 schema-validated PartTypeDefinition appurtenance templates, PackSet validity.
 * - Calcs: ISO/IFC fire flow, water & sanitary demand (explicit + live model spaces),
 *   Hazen-Williams pressure hydraulics + thrust block / AWWA M41 restrained length,
 *   Ten States gravity sanitary hydraulics (min slope, partial-flow d/D, 2.0 fps).
 * - Checks & Lints: analyzeSiteUtilities, utilityQuantitySummary, resolveServiceHandoffs,
 *   WATER_SEWER_SEPARATION_RULE (8 ft H / 12 in V / sewer-over-water fail; 12 ft H / 24 in V pass),
 *   PIPE_INSUFFICIENT_COVER_RULE (2.5 ft fail; 4.0 ft pass),
 *   SANITARY_MIN_SLOPE_VELOCITY_RULE, and WATER_VELOCITY_PRESSURE_RULE.
 */
import {
  DEFAULT_SETTINGS,
  evaluateRunCoverDepth,
  HANDOFF_FROM_SYSTEM_KEY,
  HANDOFF_QUANTITY_PREFIX,
  HANDOFF_SYSTEM_KEY,
  HANDOFF_TARGET_ID_KEY,
  HANDOFF_TO_SYSTEM_KEY,
  asElementId,
  partTypeDefinitionSchema,
  type BimElement,
  type Level,
  type MepSystem,
  type ModelState,
  type PartInstance,
  type PipeMaterial,
  type RunSegment,
  type Space,
} from "@permitzip/bim-kernel";
import { PackSet, runPackLint, withPackSet } from "@permitzip/bim-pack";
import {
  END_INVERT_KEY,
  LINT_RULE_POINT,
  PIPE_MATERIAL_POINT,
  SERVICE_POINT,
  START_INVERT_KEY,
  isCalcUnit,
  resolveServiceHandoffs,
  type CalcContext,
} from "@permitzip/bim-pack/runtime";
import { qty } from "@permitzip/bim-units";
import { CIVIL_FIELD_PROVIDER } from "../src/fields";
import { CIVIL_STORM_SERVICE } from "../src/ids";
import { CIVIL_PACK } from "../src/pack";
import { CIVIL_SITE_DIAGNOSTICS_READ, CIVIL_SITE_UTILITIES_READ } from "../src/pack-reads";
import { gradingSurfaceQuery, gradingSurfaceRecord, type GradingSurface } from "../src/surfaces";
import {
  FIRE_FLOW_CALC,
  FIRE_FLOW_EXAMPLE,
  PRESSURE_HYDRAULICS_CALC,
  PRESSURE_HYDRAULICS_EXAMPLE,
  SANITARY_HYDRAULICS_CALC,
  SANITARY_HYDRAULICS_EXAMPLE,
  UTILITY_DEMAND_CALC,
  UTILITY_DEMAND_EXAMPLE,
  computeIsoFireFlow,
  computePressureHydraulics,
  computeSanitaryHydraulics,
  computeUtilityDemand,
  tenStatesMinSlopePct,
} from "../src/utility-calcs";
import {
  CIVIL_UTILITY_CLASSES,
  CIVIL_UTILITY_PIPE_MATERIALS,
  CIVIL_UTILITY_SERVICES,
  FDC_TYPE,
  FIRE_HYDRANT_TYPE,
  GATE_VALVE_TYPE,
  GREASE_INTERCEPTOR_TYPE,
  HAZEN_WILLIAMS_C_BY_MATERIAL,
  MANNING_N_BY_UTILITY_MATERIAL,
  PIV_TYPE,
  ROOF_LEADER_TIE_IN_TYPE,
  SANITARY_CLEANOUT_TYPE,
  SANITARY_MANHOLE_TYPE,
  TAPPING_SLEEVE_TYPE,
  THRUST_BLOCK_TYPE,
  UTILITY_CLASS,
  UTILITY_MATERIAL,
  UTILITY_PARAM,
  UTILITY_SERVICE,
  UTILITY_STRUCTURE_CLASSES,
  WATER_METER_VAULT_TYPE,
} from "../src/utility-catalog";
import {
  PIPE_INSUFFICIENT_COVER_RULE,
  SANITARY_MIN_SLOPE_VELOCITY_RULE,
  UTILITY_LINT_RULES,
  WATER_SEWER_SEPARATION_RULE,
  WATER_VELOCITY_PRESSURE_RULE,
  analyzeSiteUtilities,
  utilityQuantitySummary,
} from "../src/utility-checks";

const FT = 304.8;
const IN = 25.4;
const id = asElementId;
const base = { version: 1, authoredRev: {} };

const TEST_CALC_CTX: CalcContext = {
  code: null,
  criteria: {
    id: "test-criteria",
    version: "1.0.0",
    title: "Synthetic Site Utility Test Criteria",
    electrical: {
      branchVoltageDropPct: 3,
      feederVoltageDropPct: 2,
      combinedVoltageDropPct: 5,
      powerFactor: 0.9,
      ambientC: 30,
    },
  },
  model: null,
};

const CIVIL_UTILITY_TEST_SET = PackSet.create([CIVIL_PACK]);
const UTILITY_RULE_ID_SET = new Set(UTILITY_LINT_RULES.map((r) => r.id));

function runUtilityLint(model: ModelState) {
  return runPackLint(model, CIVIL_UTILITY_TEST_SET).filter((f) => UTILITY_RULE_ID_SET.has(f.rule));
}

function makeLevel(lid = "lvl-site", elevationMm = 0): Level {
  return { ...base, id: id(lid), kind: "level", name: "Site", elevationMm };
}

function makeSystem(sid: string, systemKind: string, name = sid, values?: Record<string, number | string | boolean>): MepSystem {
  return {
    ...base,
    id: id(sid),
    kind: "mep_system",
    name,
    systemKind,
    domain: "pipe",
    ...(values ? { values } : {}),
  };
}

function makePipeSegment(
  sid: string,
  systemId: string,
  startFt: { readonly x: number; readonly y: number; readonly z: number },
  endFt: { readonly x: number; readonly y: number; readonly z: number },
  opts: {
    readonly diameterIn?: number;
    readonly material?: PipeMaterial;
    readonly materialId?: string;
    readonly flow?: number;
    readonly values?: Record<string, number | string | boolean>;
  } = {},
): RunSegment {
  const diamIn = opts.diameterIn ?? 8;
  return {
    ...base,
    id: id(sid),
    kind: "run_segment",
    domain: "pipe",
    systemId: id(systemId),
    levelId: id("lvl-site"),
    start: { x: startFt.x * FT, y: startFt.y * FT, z: startFt.z * FT },
    end: { x: endFt.x * FT, y: endFt.y * FT, z: endFt.z * FT },
    size: {
      shape: "pipe",
      nominalMm: diamIn * IN,
      material: opts.material ?? "pvc",
      ...(opts.materialId ? { materialId: opts.materialId } : {}),
    },
    links: {},
    branches: [],
    flow: opts.flow ?? 0,
    ...(opts.values ? { values: opts.values } : {}),
  };
}

function makeUtilityPart(
  pid: string,
  classId: string,
  xFt: number,
  yFt: number,
  values: Record<string, number | string | boolean> = {},
): PartInstance {
  return {
    ...base,
    id: id(pid),
    kind: "part",
    typeId: id("pt-util"),
    levelId: id("lvl-site"),
    classId,
    position: { x: xFt * FT, y: yFt * FT },
    offsetMm: 0,
    rotationDeg: 0,
    mark: pid.toUpperCase(),
    values,
  };
}

function makeFlatProposedTin(surfaceId = "gs-proposed", elevFt = 100): BimElement {
  const surface: GradingSurface = {
    id: surfaceId,
    name: "Proposed Site Grade",
    role: "proposed",
    linearUnit: "ft",
    sourceLinearUnit: "foot",
    points: [
      { id: "p0", easting: qty("length", -50, "ft"), northing: qty("length", -50, "ft"), elevation: qty("length", elevFt, "ft") },
      { id: "p1", easting: qty("length", 350, "ft"), northing: qty("length", -50, "ft"), elevation: qty("length", elevFt, "ft") },
      { id: "p2", easting: qty("length", 350, "ft"), northing: qty("length", 250, "ft"), elevation: qty("length", elevFt, "ft") },
      { id: "p3", easting: qty("length", -50, "ft"), northing: qty("length", 250, "ft"), elevation: qty("length", elevFt, "ft") },
    ],
    faces: [
      { a: 0, b: 1, c: 2 },
      { a: 0, b: 2, c: 3 },
    ],
  };
  return gradingSurfaceRecord(id(surfaceId), surface, { levelId: "lvl-site", levelName: "Site" });
}

function makeModel(modelId: string, list: readonly BimElement[]): ModelState {
  const elements: Record<string, BimElement> = {};
  for (const el of list) elements[el.id] = el;
  return {
    modelId,
    revision: 1 as ModelState["revision"],
    elements,
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}

describe("utility-catalog: classes, services, materials, parameters, and PartTypeDefinitions", () => {
  it("validates all 11 site utility PartTypeDefinition templates and PackSet registration", () => {
    const templates = [
      FIRE_HYDRANT_TYPE,
      GATE_VALVE_TYPE,
      PIV_TYPE,
      FDC_TYPE,
      TAPPING_SLEEVE_TYPE,
      WATER_METER_VAULT_TYPE,
      SANITARY_MANHOLE_TYPE,
      SANITARY_CLEANOUT_TYPE,
      GREASE_INTERCEPTOR_TYPE,
      THRUST_BLOCK_TYPE,
      ROOF_LEADER_TIE_IN_TYPE,
    ];
    expect(templates).toHaveLength(11);
    const families = new Set<string>();
    for (const t of templates) {
      const parsed = partTypeDefinitionSchema.parse(t);
      expect(parsed.familyName.length).toBeGreaterThan(0);
      expect(parsed.geometry.length).toBeGreaterThan(0);
      expect(parsed.symbol.length).toBeGreaterThan(0);
      families.add(parsed.familyName);
    }
    expect(families.size).toBe(11);

    expect(UTILITY_STRUCTURE_CLASSES).toHaveLength(11);
    expect(CIVIL_UTILITY_CLASSES).toHaveLength(18);
    expect(CIVIL_UTILITY_SERVICES).toHaveLength(6);
    expect(CIVIL_UTILITY_PIPE_MATERIALS).toHaveLength(6);
    expect(HAZEN_WILLIAMS_C_BY_MATERIAL[UTILITY_MATERIAL.dip]).toBe(140);
    expect(HAZEN_WILLIAMS_C_BY_MATERIAL[UTILITY_MATERIAL.pvcC900]).toBe(150);
    expect(MANNING_N_BY_UTILITY_MATERIAL[UTILITY_MATERIAL.pvcSdr35]).toBe(0.011);
    expect(MANNING_N_BY_UTILITY_MATERIAL[UTILITY_MATERIAL.dip]).toBe(0.013);

    // PackSet successfully indexes all utility classes, services, materials, parameters, rules, and calcs.
    expect(CIVIL_UTILITY_TEST_SET.items(SERVICE_POINT).some((s) => s.id === UTILITY_SERVICE.water)).toBe(true);
    expect(CIVIL_UTILITY_TEST_SET.items(PIPE_MATERIAL_POINT).some((m) => m.id === UTILITY_MATERIAL.pvcC900)).toBe(true);
    expect(CIVIL_UTILITY_TEST_SET.items(LINT_RULE_POINT).some((r) => r.id === WATER_SEWER_SEPARATION_RULE.id)).toBe(true);
  });
});

describe("utility-calcs: fire flow, water/sanitary demand, pressure hydraulics, sanitary hydraulics", () => {
  it("computes ISO / IFC Appendix B fire flow, sprinkler reduction, duration, and storage volume", () => {
    // 40,000 ft² Type IIB (C = 0.8): F_raw = 18 * 0.8 * 200 = 2880 -> rounds to 3000 gpm, 3 hr, 540,000 gal.
    const unsprinklered = computeIsoFireFlow({ areaFt2: 40000, constructionType: "IIB" });
    expect(unsprinklered.rawFireFlowGpm).toBeCloseTo(2880, 5);
    expect(unsprinklered.baseFireFlowGpm).toBe(3000);
    expect(unsprinklered.requiredFireFlowGpm).toBe(3000);
    expect(unsprinklered.requiredDurationHr).toBe(3);
    expect(unsprinklered.storageVolumeGal).toBe(540000);
    expect(unsprinklered.disclaimer.toLowerCase()).toContain("needs licensed review");

    // 50% sprinkler reduction on 3000 gpm -> 1500 gpm, 2 hr, 180,000 gal.
    const sprinklered = computeIsoFireFlow({
      areaFt2: 40000,
      constructionType: "IIB",
      sprinklerReductionPct: 50,
    });
    expect(sprinklered.requiredFireFlowGpm).toBe(1500);
    expect(sprinklered.requiredDurationHr).toBe(2);
    expect(sprinklered.storageVolumeGal).toBe(180000);

    // Small building hits 1,500 gpm floor unsprinklered and 1,000 gpm floor with sprinkler reduction.
    const small = computeIsoFireFlow({ areaFt2: 4000, constructionType: "IA" });
    expect(small.floorApplied).toBe(true);
    expect(small.requiredFireFlowGpm).toBe(1500);

    const smallSprinklered = computeIsoFireFlow({
      areaFt2: 4000,
      constructionType: "IA",
      sprinklerReductionPct: 50,
    });
    expect(smallSprinklered.requiredFireFlowGpm).toBe(1000);

    // Large Type VB building > 3500 gpm -> 4 hr duration.
    const largeWood = computeIsoFireFlow({ areaFt2: 40000, constructionType: "VB" });
    expect(largeWood.requiredFireFlowGpm).toBe(5500);
    expect(largeWood.requiredDurationHr).toBe(4);

    const calcRun = FIRE_FLOW_CALC.execute(FIRE_FLOW_EXAMPLE, TEST_CALC_CTX);
    expect(calcRun.ok).toBe(true);
    if (!calcRun.ok) return;
    for (const v of calcRun.output.values) {
      if (v.unit !== null) expect(isCalcUnit(v.unit)).toBe(true);
    }
    expect(calcRun.output.issues.some((i) => i.message.toLowerCase().includes("needs licensed review"))).toBe(true);
  });

  it("computes water & sanitary demand from explicit uses and auto-reads model space elements", () => {
    const explicit = computeUtilityDemand({
      uses: [
        { label: "Office", useType: "office", areaFt2: 20000 }, // 20 * 100 = 2000 gpd water, 1800 gpd san
        { label: "Warehouse", useType: "warehouse", areaFt2: 40000 }, // 40 * 25 = 1000 gpd water, 900 gpd san
        { label: "Cafe", useType: "restaurant", areaFt2: 2000, occupancyCount: 40 }, // 40 * 35 = 1400 gpd water, 1330 gpd san
      ],
      waterPeakDayFactor: 1.5,
      waterPeakHourFactor: 2.5,
    });
    expect(explicit.waterAvgGpd).toBeCloseTo(4400, 5);
    expect(explicit.sanitaryAvgGpd).toBeCloseTo(4030, 5);
    expect(explicit.waterPeakDayGpm).toBeCloseTo((4400 * 1.5) / 1440, 5);
    expect(explicit.waterPeakHourGpm).toBeCloseTo((4400 * 2.5) / 1440, 5);
    expect(explicit.sanitaryPeakingFactor).toBeGreaterThanOrEqual(1.5);
    expect(explicit.sanitaryPeakingFactor).toBeLessThanOrEqual(4.0);
    expect(explicit.sanitaryPeakGpm).toBeCloseTo((4030 * explicit.sanitaryPeakingFactor) / 1440, 5);
    expect(explicit.sanitaryPeakCfs).toBeCloseTo(explicit.sanitaryPeakGpm / 448.8311688, 5);

    // Auto-read synthetic Space elements from a model (100 ft x 100 ft = 10,000 ft² office + 100 ft x 50 ft = 5,000 ft² warehouse).
    const spOffice: Space = {
      ...base,
      id: id("sp-101"),
      kind: "space",
      number: "101",
      name: "Open Office",
      levelId: id("lvl-site"),
      bounds: {
        kind: "outline",
        outline: [
          { x: 0, y: 0 },
          { x: 100 * FT, y: 0 },
          { x: 100 * FT, y: 100 * FT },
          { x: 0, y: 100 * FT },
        ],
      },
      origin: { kind: "drawn" },
      values: {},
    };
    const spWarehouse: Space = {
      ...base,
      id: id("sp-102"),
      kind: "space",
      number: "102",
      name: "Storage Warehouse",
      levelId: id("lvl-site"),
      bounds: {
        kind: "outline",
        outline: [
          { x: 100 * FT, y: 0 },
          { x: 200 * FT, y: 0 },
          { x: 200 * FT, y: 50 * FT },
          { x: 100 * FT, y: 50 * FT },
        ],
      },
      origin: { kind: "drawn" },
      values: {},
    };
    const spaceModel = makeModel("c5v-util-spaces", [makeLevel(), spOffice, spWarehouse]);

    const fromModel = UTILITY_DEMAND_CALC.execute(
      { read_model_spaces: true },
      { ...TEST_CALC_CTX, model: spaceModel },
    );
    expect(fromModel.ok).toBe(true);
    if (!fromModel.ok) return;
    for (const v of fromModel.output.values) {
      if (v.unit !== null) expect(isCalcUnit(v.unit)).toBe(true);
    }
    const detail = fromModel.output.detail as { modelSpacesRead: number; waterAvgGpd: number };
    expect(detail.modelSpacesRead).toBe(2);
    // 10,000 ft² office (1000 gpd) + 5,000 ft² warehouse (125 gpd) = 1,125 gpd water.
    expect(detail.waterAvgGpd).toBeCloseTo(1125, 1);

    const exampleRun = UTILITY_DEMAND_CALC.execute(UTILITY_DEMAND_EXAMPLE, TEST_CALC_CTX);
    expect(exampleRun.ok).toBe(true);
  });

  it("computes Hazen-Williams head loss, residual pressure, thrust block bearing area, and AWWA M41 restrained length", () => {
    // 500 ft of 8" DIP (C = 140), Q = 750 gpm, inlet 65 psi, +10 ft uphill, 90-deg bend at 150 psi test.
    const res = computePressureHydraulics({
      lengthFt: 500,
      diameterIn: 8,
      flowGpm: 750,
      material: UTILITY_MATERIAL.dip,
      inletPressurePsi: 65,
      elevationChangeFt: 10,
      fitting: "bend_90",
      testPressurePsi: 150,
      soilBearingPsf: 2000,
    });
    const expectedPsi = (4.52 * 500 * Math.pow(750, 1.852)) / (Math.pow(140, 1.852) * Math.pow(8, 4.87));
    expect(res.headLossPsi).toBeCloseTo(expectedPsi, 5);
    expect(res.headLossFt).toBeCloseTo(expectedPsi / 0.433, 4);
    expect(res.frictionSlopePsiPer100Ft).toBeCloseTo((expectedPsi / 500) * 100, 5);
    expect(res.velocityFps).toBeCloseTo((750 / 448.8311688) / ((Math.PI * Math.pow(8 / 12, 2)) / 4), 4);
    expect(res.residualPressurePsi).toBeCloseTo(65 - expectedPsi - 4.33, 4);

    // 90-deg bend thrust: T = 2 * P * A * sin(45 deg) = sqrt(2) * 150 * (pi * 64 / 4).
    const expectedPa = 150 * ((Math.PI * 64) / 4);
    const expectedThrust = Math.SQRT2 * expectedPa;
    expect(res.thrust).not.toBeNull();
    expect(res.thrust?.thrustForceLbf).toBeCloseTo(expectedThrust, 2);
    expect(res.thrust?.bearingAreaFt2).toBeCloseTo((expectedThrust * 1.5) / 2000, 4);
    expect(res.thrust?.restrainedLengthFt).toBeGreaterThan(15);
    expect(res.thrust?.restrainedLengthFt).toBeLessThan(35);

    // Dead-end thrust = P * A.
    const deadEnd = computePressureHydraulics({
      lengthFt: 100,
      diameterIn: 8,
      flowGpm: 200,
      fitting: "dead_end",
      testPressurePsi: 150,
    });
    expect(deadEnd.thrust?.thrustForceLbf).toBeCloseTo(expectedPa, 2);
    expect(deadEnd.thrust?.restrainedLengthFt).toBeGreaterThan(res.thrust?.restrainedLengthFt ?? 0);

    const calcRun = PRESSURE_HYDRAULICS_CALC.execute(PRESSURE_HYDRAULICS_EXAMPLE, TEST_CALC_CTX);
    expect(calcRun.ok).toBe(true);
    if (!calcRun.ok) return;
    for (const v of calcRun.output.values) {
      if (v.unit !== null) expect(isCalcUnit(v.unit)).toBe(true);
    }
    expect(calcRun.output.issues.some((i) => i.message.toLowerCase().includes("needs licensed review"))).toBe(true);
  });

  it("computes Ten States sanitary minimum slopes, partial-flow depth ratio, and self-cleansing velocity", () => {
    expect(tenStatesMinSlopePct(4)).toBe(2.08);
    expect(tenStatesMinSlopePct(6, "lateral")).toBe(2.08);
    expect(tenStatesMinSlopePct(6, "main")).toBe(0.6);
    expect(tenStatesMinSlopePct(8)).toBe(0.4);
    expect(tenStatesMinSlopePct(10)).toBe(0.28);
    expect(tenStatesMinSlopePct(12)).toBe(0.22);
    expect(tenStatesMinSlopePct(15)).toBe(0.15);
    expect(tenStatesMinSlopePct(18)).toBe(0.12);
    expect(tenStatesMinSlopePct(24)).toBe(0.08);

    // Compliant 8" PVC SDR-35 at 0.50% slope carrying 120 gpm.
    const good = computeSanitaryHydraulics({
      diameterIn: 8,
      slopePct: 0.5,
      peakFlowGpm: 120,
      material: UTILITY_MATERIAL.pvcSdr35,
    });
    expect(good.meetsMinSlope).toBe(true);
    expect(good.meetsFullVelocity).toBe(true);
    expect(good.meetsDepthRatio).toBe(true);
    expect(good.maxDepthRatio).toBe(0.5);
    expect(good.depthRatio).toBeLessThan(0.5);
    expect(good.fullVelocityFps).toBeGreaterThan(2.0);

    // Non-compliant flat 8" DIP at 0.20% slope fails min slope and 2.0 fps self-cleansing velocity.
    const flat = computeSanitaryHydraulics({
      diameterIn: 8,
      slopePct: 0.2,
      peakFlowGpm: 120,
      material: UTILITY_MATERIAL.dip,
    });
    expect(flat.meetsMinSlope).toBe(false);
    expect(flat.meetsFullVelocity).toBe(false);
    expect(flat.warnings.length).toBeGreaterThanOrEqual(2);

    // 18" trunk allows d/D up to 0.75.
    const trunk18 = computeSanitaryHydraulics({
      diameterIn: 18,
      slopePct: 0.15,
      peakFlowCfs: 3.0,
      material: UTILITY_MATERIAL.pvcSdr35,
    });
    expect(trunk18.maxDepthRatio).toBe(0.75);
    expect(trunk18.meetsMinSlope).toBe(true);
    expect(trunk18.meetsDepthRatio).toBe(true);

    const calcRun = SANITARY_HYDRAULICS_CALC.execute(SANITARY_HYDRAULICS_EXAMPLE, TEST_CALC_CTX);
    expect(calcRun.ok).toBe(true);
    if (!calcRun.ok) return;
    for (const v of calcRun.output.values) {
      if (v.unit !== null) expect(isCalcUnit(v.unit)).toBe(true);
    }
  });
});

describe("utility-checks: analyzeSiteUtilities, quantities, handoffs, and all 4 lint rules", () => {
  it("flags water/sewer separation violations at 8 ft H, 12 in V, and sewer-above-water, and passes at 12 ft H / 24 in V", () => {
    const sysW = makeSystem("sys-w", UTILITY_SERVICE.water, "Site Water");
    const sysS = makeSystem("sys-s", UTILITY_SERVICE.sanitary, "Site Sanitary");
    const tin = makeFlatProposedTin("gs-prop", 100);

    // 1. Parallel at 8 ft center-to-center (< 10 ft horizontal separation) -> MUST FAIL.
    const wParBad = makePipeSegment("w-par", "sys-w", { x: 0, y: 0, z: 95 }, { x: 100, y: 0, z: 95 }, { diameterIn: 8, material: "cast_iron", materialId: UTILITY_MATERIAL.dip });
    const sParBad = makePipeSegment("s-par", "sys-s", { x: 0, y: 8, z: 92 }, { x: 100, y: 8, z: 91.5 }, { diameterIn: 8, material: "pvc", materialId: UTILITY_MATERIAL.pvcSdr35 });
    const parFailModel = makeModel("c5v-sep-par-fail", [makeLevel(), tin, sysW, sysS, wParBad, sParBad]);
    const parFailFindings = runUtilityLint(parFailModel).filter((f) => f.rule === WATER_SEWER_SEPARATION_RULE.id);
    expect(parFailFindings).toHaveLength(1);

    // 2. Parallel at 12 ft center-to-center (wall-to-wall ~11.33 ft > 10 ft) -> MUST PASS.
    const sParGood = makePipeSegment("s-par", "sys-s", { x: 0, y: 12, z: 92 }, { x: 100, y: 12, z: 91.5 }, { diameterIn: 8, material: "pvc", materialId: UTILITY_MATERIAL.pvcSdr35 });
    const parPassModel = makeModel("c5v-sep-par-pass", [makeLevel(), tin, sysW, sysS, wParBad, sParGood]);
    expect(runUtilityLint(parPassModel).filter((f) => f.rule === WATER_SEWER_SEPARATION_RULE.id)).toEqual([]);

    // 3. Crossing with 12 in. vertical clear space (< 18 in.) -> MUST FAIL.
    // Water 8" centerline at 95.0 ft (bottom at 94.667 ft); sewer 8" top at 93.667 ft -> centerline at 93.333 ft (12 in clear at midpoint).
    const wCross = makePipeSegment("w-x", "sys-w", { x: 0, y: 50, z: 95 }, { x: 100, y: 50, z: 95 }, { diameterIn: 8, material: "cast_iron", materialId: UTILITY_MATERIAL.dip });
    const sCross12 = makePipeSegment("s-x", "sys-s", { x: 50, y: 0, z: 95 - (8 + 12) / 12 + 0.25 }, { x: 50, y: 100, z: 95 - (8 + 12) / 12 - 0.25 }, { diameterIn: 8, material: "pvc", materialId: UTILITY_MATERIAL.pvcSdr35 });
    const crossFailModel = makeModel("c5v-sep-x-fail", [makeLevel(), tin, sysW, sysS, wCross, sCross12]);
    const crossFailAnalysis = analyzeSiteUtilities(crossFailModel);
    expect(crossFailAnalysis.crossings).toHaveLength(1);
    expect(crossFailAnalysis.crossings[0]?.compliant).toBe(false);
    expect(crossFailAnalysis.crossings[0]?.verticalClearanceIn).toBeCloseTo(12, 1);
    expect(runUtilityLint(crossFailModel).filter((f) => f.rule === WATER_SEWER_SEPARATION_RULE.id)).toHaveLength(1);

    // 4. Crossing with 24 in. vertical clear space, water ABOVE sewer -> MUST PASS.
    // At x = 50, y = 50 (midpoint of sewer), set sewer centerline so clear space = 24 in (center-to-center = 32 in = 2.667 ft).
    const sCross24 = makePipeSegment("s-x", "sys-s", { x: 50, y: 0, z: 95 - 32 / 12 + 0.25 }, { x: 50, y: 100, z: 95 - 32 / 12 - 0.25 }, { diameterIn: 8, material: "pvc", materialId: UTILITY_MATERIAL.pvcSdr35 });
    const crossPassModel = makeModel("c5v-sep-x-pass", [makeLevel(), tin, sysW, sysS, wCross, sCross24]);
    const crossPassAnalysis = analyzeSiteUtilities(crossPassModel);
    expect(crossPassAnalysis.crossings).toHaveLength(1);
    expect(crossPassAnalysis.crossings[0]?.compliant).toBe(true);
    expect(crossPassAnalysis.crossings[0]?.verticalClearanceIn).toBeCloseTo(24, 1);
    expect(runUtilityLint(crossPassModel).filter((f) => f.rule === WATER_SEWER_SEPARATION_RULE.id)).toEqual([]);

    // 5. Sewer crossing ABOVE water (even with 24 in. vertical clearance) -> MUST FAIL water-over-sewer rule.
    const wBelow = makePipeSegment("w-x", "sys-w", { x: 0, y: 50, z: 90 }, { x: 100, y: 50, z: 90 }, { diameterIn: 8, material: "cast_iron", materialId: UTILITY_MATERIAL.dip });
    const sAbove = makePipeSegment("s-x", "sys-s", { x: 50, y: 0, z: 93.25 }, { x: 50, y: 100, z: 92.75 }, { diameterIn: 8, material: "pvc", materialId: UTILITY_MATERIAL.pvcSdr35 });
    const sewerAboveModel = makeModel("c5v-sep-sewer-above", [makeLevel(), tin, sysW, sysS, wBelow, sAbove]);
    const sewerAboveAnalysis = analyzeSiteUtilities(sewerAboveModel);
    expect(sewerAboveAnalysis.crossings[0]?.sewerAboveWater).toBe(true);
    expect(sewerAboveAnalysis.crossings[0]?.compliant).toBe(false);
    expect(runUtilityLint(sewerAboveModel).filter((f) => f.rule === WATER_SEWER_SEPARATION_RULE.id)).toHaveLength(1);
  });

  it("flags PIPE_INSUFFICIENT_COVER_RULE at 2.5 ft and passes at 4.0 ft, plus sanitary slope/velocity and water velocity", () => {
    const tin = makeFlatProposedTin("gs-prop", 100);
    const sysW = makeSystem("sys-w", UTILITY_SERVICE.water, "Site Water");
    const sysS = makeSystem("sys-s", UTILITY_SERVICE.sanitary, "Site Sanitary");

    // Shallow 6" water pipe: crown at 97.5 ft (2.5 ft cover < 3.5 ft min), high flow 600 gpm (> 5 fps domestic limit).
    const shallowWater = makePipeSegment(
      "w-1",
      "sys-w",
      { x: 0, y: 10, z: 97.5 - 3 / 12 },
      { x: 100, y: 10, z: 97.5 - 3 / 12 },
      {
        diameterIn: 6,
        material: "cast_iron",
        materialId: UTILITY_MATERIAL.dip,
        values: { [UTILITY_PARAM.designFlowGpm]: 600 }, // 600 gpm in 6" -> 6.81 fps > 5.0 fps
      },
    );
    // Flat 8" sanitary pipe at 0.20% slope (< 0.40% min, full velocity < 2.0 fps) placed 25 ft away horizontally.
    const flatSanitary = makePipeSegment(
      "s-1",
      "sys-s",
      { x: 0, y: 35, z: 95 },
      { x: 100, y: 35, z: 94.8 },
      {
        diameterIn: 8,
        material: "cast_iron",
        materialId: UTILITY_MATERIAL.dip,
        values: { [START_INVERT_KEY]: 95.0 * FT, [END_INVERT_KEY]: 94.8 * FT },
      },
    );

    const defectiveModel = makeModel("c5v-cover-slope-fail", [makeLevel(), tin, sysW, sysS, shallowWater, flatSanitary]);
    const findings = runUtilityLint(defectiveModel);
    const ruleIds = new Set(findings.map((f) => f.rule));
    expect(ruleIds.has(PIPE_INSUFFICIENT_COVER_RULE.id)).toBe(true);
    expect(ruleIds.has(SANITARY_MIN_SLOPE_VELOCITY_RULE.id)).toBe(true);
    expect(ruleIds.has(WATER_VELOCITY_PRESSURE_RULE.id)).toBe(true);

    // Fix all three: lower water pipe to 4.0 ft cover (crown at 96.0 ft), lower flow to 250 gpm (2.84 fps), steepen sanitary to 0.50%.
    const deepWater = makePipeSegment(
      "w-1",
      "sys-w",
      { x: 0, y: 10, z: 96.0 - 3 / 12 },
      { x: 100, y: 10, z: 96.0 - 3 / 12 },
      {
        diameterIn: 6,
        material: "cast_iron",
        materialId: UTILITY_MATERIAL.dip,
        values: { [UTILITY_PARAM.designFlowGpm]: 250 },
      },
    );
    const slopedSanitary = makePipeSegment(
      "s-1",
      "sys-s",
      { x: 0, y: 35, z: 95 },
      { x: 100, y: 35, z: 94.5 },
      {
        diameterIn: 8,
        material: "pvc",
        materialId: UTILITY_MATERIAL.pvcSdr35,
        values: { [START_INVERT_KEY]: 95.0 * FT, [END_INVERT_KEY]: 94.5 * FT },
      },
    );
    const fixedModel = makeModel("c5v-cover-slope-pass", [makeLevel(), tin, sysW, sysS, deepWater, slopedSanitary]);
    expect(runUtilityLint(fixedModel)).toEqual([]);
  });

  it("reads cover along the whole pipe: a ditch between metre marks is shallow, and missing ground is not a pass", () => {
    // Flat ground at 100 ft, 10 ft on either side of a 100 ft water main, folded into a ditch 2 ft wide and 2 ft deep at
    // `ditchFt` (none when null). Faces whose middle is within `holeFt` are left out.
    const strip = (ditchFt: number | null, holeFt: readonly [number, number] | null, role: "existing" | "proposed" | "unassigned" = "proposed"): BimElement => {
      const profile: [number, number][] = [[-5, 100], ...(ditchFt === null ? [] : [[ditchFt - 1, 100], [ditchFt, 98], [ditchFt + 1, 100]] as [number, number][]),
        ...(holeFt === null ? [] : [[holeFt[0], 100], [holeFt[1], 100]] as [number, number][]), [105, 100]];
      const points = profile.flatMap(([x, z], i) => [-10, 10].map((y) => ({
        id: `p${i}${y < 0 ? "s" : "n"}`, easting: qty("length", x, "ft"), northing: qty("length", y, "ft"), elevation: qty("length", z, "ft"),
      })));
      const faces = profile.slice(1).flatMap(([x], i) => {
        const mid = (x + profile[i]![0]) / 2;
        if (holeFt !== null && mid > holeFt[0] && mid < holeFt[1]) return [];
        return [{ a: 2 * i, b: 2 * i + 2, c: 2 * i + 3 }, { a: 2 * i, b: 2 * i + 3, c: 2 * i + 1 }];
      });
      const surfaceId = "gs-" + role;
      return gradingSurfaceRecord(id(surfaceId), { id: surfaceId, name: "Strip", role, linearUnit: "ft", sourceLinearUnit: "foot", points, faces }, { levelId: "lvl-site", levelName: "Site" });
    };
    // Crown 4.5 ft down: 4.5 ft of cover on the flat (3.5 ft needed), 2.5 ft at the bottom of the ditch.
    const main = makePipeSegment("w-1", "sys-w", { x: 0, y: 0, z: 95.25 }, { x: 100, y: 0, z: 95.25 }, { diameterIn: 6, material: "cast_iron", materialId: UTILITY_MATERIAL.dip });
    const site = (tin: BimElement) => makeModel("c5v-cover-strip", [makeLevel(), tin, makeSystem("sys-w", UTILITY_SERVICE.water, "Site Water"), main]);
    const read = (model: ModelState) => (CIVIL_SITE_UTILITIES_READ.run(model, {}) as { pipes: Record<string, unknown>[] }).pipes[0];
    const status = (model: ModelState) => CIVIL_FIELD_PROVIDER.fields?.find((f) => f.path === "civil.utility_cover_status")?.read?.(main, { elements: model.elements } as never);
    const shallow = (model: ModelState) => runUtilityLint(model).filter((f) => f.rule === PIPE_INSUFFICIENT_COVER_RULE.id);

    const flat = site(strip(null, null));
    expect(read(flat)).toMatchObject({ min_cover_ft: 4.5, meets_min_cover: true, ground_missing_ft: 0 });
    expect(shallow(flat)).toEqual([]);

    const ditch = site(strip(41.3, null));
    expect(read(ditch)).toMatchObject({ min_cover_ft: 2.5, meets_min_cover: false, ground_missing_ft: 0 });
    expect(analyzeSiteUtilities(ditch).coverIssues[0]?.atMm.x).toBeCloseTo(41.3 * FT, 2);
    expect(shallow(ditch)).toHaveLength(1);
    expect(status(ditch)).toBe("Shallow (<3.5 ft)");

    const hole = site(strip(null, [40, 42.5]));
    expect(read(hole)).toMatchObject({ min_cover_ft: 4.5, meets_min_cover: null, ground_missing_ft: 2.5 });
    expect(status(hole)).toBe("Partial Surface");

    // A shortfall is a shortfall however much ground is missing elsewhere.
    expect(read(site(strip(41.3, [60, 90])))).toMatchObject({ min_cover_ft: 2.5, meets_min_cover: false, ground_missing_ft: 30 });

    // The storm pipe read sees the same ground.
    const storm = makePipeSegment("st-1", "sys-st", { x: 0, y: 0, z: 95.25 }, { x: 100, y: 0, z: 95.25 }, { diameterIn: 6 });
    const stormRead = (...terrain: BimElement[]) =>
      withPackSet(CIVIL_UTILITY_TEST_SET, () => (CIVIL_SITE_DIAGNOSTICS_READ.run(makeModel("c5v-cover-storm", [makeLevel(), ...terrain, makeSystem("sys-st", CIVIL_STORM_SERVICE, "Storm"), storm]), { minCoverFt: 3.5 }) as { cover_checks: Record<string, unknown>[] }).cover_checks[0]);
    expect(stormRead(strip(null, null))).toMatchObject({ min_cover_ft: 4.5, meets_min_cover: true, ground_missing_ft: 0 });
    expect(stormRead(strip(41.3, null))).toMatchObject({ min_cover_ft: 2.5, meets_min_cover: false, ground_missing_ft: 0 });
    expect(stormRead(strip(null, [40, 42.5]))).toMatchObject({ min_cover_ft: 4.5, meets_min_cover: null, ground_missing_ft: 2.5 });

    // Ground of a lower-priority role cannot fill a hole in the chosen survey.
    const measured = strip(null, [40, 42.5], "existing");
    const unassigned = strip(null, null, "unassigned");
    const gap = { min_cover_ft: 4.5, meets_min_cover: null, ground_missing_ft: 2.5 };
    expect(stormRead(measured, unassigned)).toMatchObject(gap);
    expect(stormRead(unassigned, measured)).toMatchObject(gap);
    expect(stormRead(unassigned)).toMatchObject({ meets_min_cover: true, ground_missing_ft: 0 });
  });

  it("passes a pipe with exactly the cover it needs where two faces meet in a low line", () => {
    // Two faces 1, 10 and 30 m across fall to a line that itself falls 1 %. The pipe crosses it with 1000 mm over its crown there.
    for (const size of [1000, 10_000, 30_000]) {
      const points = [[-size, 0, size], [0, -size, 0.01 * size], [size, 0, size], [0, size, -0.01 * size]] as const;
      const tin = gradingSurfaceRecord(id("gs-low"), {
        id: "gs-low", name: "Low line", role: "proposed", linearUnit: "m", sourceLinearUnit: "meter", faces: [{ a: 0, b: 1, c: 3 }, { a: 1, b: 2, c: 3 }],
        points: points.map(([x, y, z], i) => ({ id: `p${i}`, easting: qty("length", x / 1000, "m"), northing: qty("length", y / 1000, "m"), elevation: qty("length", z / 1000, "m") })),
      }, { levelId: "lvl-site", levelName: "Site" });
      const ground = gradingSurfaceQuery(tin)!;
      const a = { x: -400, y: 0 }, b = { x: 400, y: 0 };
      const profile = ground.profileAlong!(a, b);
      const main = makePipeSegment("w-low", "sys-w", { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { diameterIn: 8 });
      const meets = (z: number) => evaluateRunCoverDepth({ ...main, start: { ...a, z }, end: { ...b, z } }, () => null, { outerDiameterMm: 200, minCoverMm: 1000, surfaceProfile: profile }).meetsMinCover;
      expect(meets(-1100)).toBe(true);
      expect(meets(-1099.8)).toBe(false);
    }
  });

  it("still finds a shallow pipe drawn on the ground's outer edge, where unit conversion rounds the edge just short of it", () => {
    const at = (north: number, linearUnit: "ft" | "m", high: number, name: string): BimElement => {
      const size = linearUnit === "ft" ? 1 : 0.3048;
      const corners = [[0, 0], [100 * size, 0], [100 * size, north], [0, north]] as const;
      return gradingSurfaceRecord(id(name), {
        id: name, name, role: "proposed", linearUnit, sourceLinearUnit: linearUnit === "ft" ? "foot" : "meter", faces: [{ a: 0, b: 1, c: 2 }, { a: 0, b: 2, c: 3 }],
        points: corners.map(([x, y], i) => ({ id: `p${i}`, easting: qty("length", x, linearUnit), northing: qty("length", y, linearUnit), elevation: qty("length", high * size, linearUnit) })),
      }, { levelId: "lvl-site", levelName: "Site" });
    };
    // 33.3 ft and 101.85 m both come out of the surface a hair under the pipe's own coordinate.
    for (const [north, unit, yMm] of [[33.3, "ft", 33.3 * FT], [101.85, "m", 101_850]] as const) {
      const edge = at(north, unit, 100, "gs-edge");
      expect(gradingSurfaceQuery(edge)!.boundsMm().maxY).toBeLessThan(yMm);
      const main = makePipeSegment("w-1", "sys-w", { x: 0, y: yMm / FT, z: 97.5 }, { x: 100, y: yMm / FT, z: 97.5 }, { diameterIn: 8, material: "cast_iron", materialId: UTILITY_MATERIAL.dip });
      const model = (tins: BimElement[]) => makeModel("c5v-cover-edge", [makeLevel(), ...tins, makeSystem("sys-w", UTILITY_SERVICE.water, "Site Water"), { ...main, start: { ...main.start, y: yMm }, end: { ...main.end, y: yMm } }]);
      for (const tins of [[edge], [edge, at(north + 10, unit, 103, "gs-over")]]) {
        const [pipe] = analyzeSiteUtilities(model(tins)).pipes;
        expect(pipe).toMatchObject({ meetsMinCover: false, groundMissingFt: 0 });
        expect(pipe!.minCoverFt).toBeCloseTo(2.17, 2);
      }
    }
  });

  it("summarizes utility pipe/structure quantities and resolves building-to-site service handoffs", () => {
    const tin = makeFlatProposedTin("gs-prop", 100);
    const sysW = makeSystem("sys-w", UTILITY_SERVICE.water, "Site Water");
    const sysFw = makeSystem("sys-fw", UTILITY_SERVICE.fireWater, "Site Fire Water");
    const sysS = makeSystem("sys-s", UTILITY_SERVICE.sanitary, "Site Sanitary");
    const sysStorm = makeSystem("sys-st", CIVIL_STORM_SERVICE, "Site Storm");

    const w1 = makePipeSegment("w-1", "sys-w", { x: 0, y: 0, z: 95 }, { x: 120, y: 0, z: 95 }, { diameterIn: 8, material: "cast_iron", materialId: UTILITY_MATERIAL.dip });
    const w2 = makePipeSegment("w-2", "sys-w", { x: 120, y: 0, z: 95 }, { x: 200, y: 0, z: 95 }, { diameterIn: 8, material: "cast_iron", materialId: UTILITY_MATERIAL.dip });
    const fw1 = makePipeSegment("fw-1", "sys-fw", { x: 0, y: 15, z: 95 }, { x: 150, y: 15, z: 95 }, { diameterIn: 6, material: "pvc", materialId: UTILITY_MATERIAL.pvcC900 });
    const s1 = makePipeSegment("s-1", "sys-s", { x: 0, y: 40, z: 94 }, { x: 200, y: 40, z: 93 }, { diameterIn: 8, material: "pvc", materialId: UTILITY_MATERIAL.pvcSdr35 });
    const st1 = makePipeSegment("st-1", "sys-st", { x: 0, y: 65, z: 95 }, { x: 100, y: 65, z: 94 }, { diameterIn: 15, material: "pe", materialId: "civil.rcp" });

    // Structures
    const hyd1 = makeUtilityPart("FH-1", UTILITY_CLASS.fireHydrant, 150, 15);
    const gv1 = makeUtilityPart("GV-1", UTILITY_CLASS.gateValve, 60, 0);
    const gv2 = makeUtilityPart("GV-2", UTILITY_CLASS.gateValve, 120, 0);
    const vault = makeUtilityPart("WMV-1", UTILITY_CLASS.waterMeterVault, 200, 0, {
      [HANDOFF_SYSTEM_KEY]: UTILITY_SERVICE.water,
    });
    const mh = makeUtilityPart("SMH-1", UTILITY_CLASS.sanitaryManhole, 200, 40, {
      [HANDOFF_SYSTEM_KEY]: UTILITY_SERVICE.sanitary,
    });

    // Building-side plumbing handoff parts bridging into site utilities.
    const bldgWaterEntry = makeUtilityPart("BLDG-CW", "mep.pipe", 210, 0, {
      [HANDOFF_TARGET_ID_KEY]: "WMV-1",
      [HANDOFF_FROM_SYSTEM_KEY]: "domestic_cold_water",
      [HANDOFF_TO_SYSTEM_KEY]: UTILITY_SERVICE.water,
      [`${HANDOFF_QUANTITY_PREFIX}peak_gpm`]: 85,
    });
    const bldgSanExit = makeUtilityPart("BLDG-SAN", "mep.pipe", 210, 40, {
      [HANDOFF_TARGET_ID_KEY]: "SMH-1",
      [HANDOFF_FROM_SYSTEM_KEY]: "sanitary",
      [HANDOFF_TO_SYSTEM_KEY]: UTILITY_SERVICE.sanitary,
      [`${HANDOFF_QUANTITY_PREFIX}peak_gpm`]: 42,
    });

    const model = makeModel("c5v-util-qto-handoff", [
      makeLevel(),
      tin,
      sysW,
      sysFw,
      sysS,
      sysStorm,
      w1,
      w2,
      fw1,
      s1,
      st1,
      hyd1,
      gv1,
      gv2,
      vault,
      mh,
      bldgWaterEntry,
      bldgSanExit,
    ]);

    const analysis = analyzeSiteUtilities(model);
    expect(analysis.pipes).toHaveLength(5);
    expect(analysis.structures).toHaveLength(5);

    const qto = utilityQuantitySummary(analysis);
    expect(qto.totalPipeLengthFt).toBeCloseTo(650, 4);
    expect(qto.totalStructureCount).toBe(5);

    const waterDipRow = qto.pipes.find((r) => r.serviceKind === UTILITY_SERVICE.water && r.diameterIn === 8);
    expect(waterDipRow).toMatchObject({
      serviceKind: UTILITY_SERVICE.water,
      diameterIn: 8,
      materialId: UTILITY_MATERIAL.dip,
      segmentCount: 2,
    });
    expect(waterDipRow?.totalLengthFt).toBeCloseTo(200, 4);

    const gvRow = qto.structures.find((s) => s.classId === UTILITY_CLASS.gateValve);
    expect(gvRow).toEqual({
      classId: UTILITY_CLASS.gateValve,
      count: 2,
      elementIds: ["GV-1", "GV-2"],
    });

    // Cross-service building-to-site handoffs resolved by both kernel directly and analyzeSiteUtilities.
    const directHandoffs = resolveServiceHandoffs(model.elements);
    expect(directHandoffs).toHaveLength(2);
    expect(analysis.handoffs).toHaveLength(2);
    expect(analysis.handoffs.some((h) => h.fromSystemKind === "domestic_cold_water" && h.toSystemKind === UTILITY_SERVICE.water && h.toElementId === "WMV-1")).toBe(true);
    expect(analysis.handoffs.some((h) => h.fromSystemKind === "sanitary" && h.toSystemKind === UTILITY_SERVICE.sanitary && h.toElementId === "SMH-1")).toBe(true);
  });
});
