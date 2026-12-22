/**
 * @jest-environment node
 *
 * Issue #318 — Phase 3 Site Plan & Deliverables (Civil Pack):
 * - Live Site Statistics & Zoning Compliance (FAR, impervious %, open-space vs.
 *   non-open-space verification, metes-and-bounds bearings/distances, setback
 *   encroachment & easement conflict lints, dynamic model updates)
 * - Parking & 2010 ADA Standards §208.2 Table + ITE Trip Generation (11th Ed.)
 * - Phased E&SC BMP takeoffs via kernel `construction_stage`, USDA soils,
 *   and inlet protection / perimeter control lints
 * - Site Landscaping compliance & live Plant Schedule
 * - Built-in kinematic vehicle swept-path solver (fire apparatus, SU-30, refuse
 *   truck, WB-50, WB-67, obstacle conflict detection, 2D plan primitives)
 * - Non-grading feature line roles excluded from TIN triangulation
 */
import {
  DEFAULT_SETTINGS,
  commandSchema,
  executeCommand,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type Revision,
} from "@permitzip/bim-kernel";
import { PackSet, runPackCalc, runPackLint } from "@permitzip/bim-pack";
import {
  CIVIL_CLASS,
  CIVIL_PACK,
  CREATE_FEATURE_LINE,
  DECIDUOUS_TREE_TYPE,
  EVERGREEN_TREE_TYPE,
  NON_GRADING_FEATURE_LINE_ROLES,
  SITE_EASEMENT_SCHEDULE,
  SITE_LAYOUT_CLASS,
  SITE_LAYOUT_PARAM,
  SITE_PARKING_BAY_SCHEDULE,
  SITE_PLANT_SCHEDULE,
  SHRUB_MASS_TYPE,
  evaluateEscPlan,
  evaluateLandscaping,
  evaluateSiteStatistics,
  evaluateSweptPath,
  requiredAdaStalls,
  sweptPathPrimitives,
} from "../src";

const FT = 304.8;
const pt = (xFt: number, yFt: number) => ({ x: Math.round(xFt * FT), y: Math.round(yFt * FT) });
const CIVIL_SET = PackSet.create([CIVIL_PACK]);

function runCmds(model: ModelState, cmds: readonly Command[]): ModelState {
  return withUpgradePolicy(
    () => true,
    () => {
      let m = model;
      for (const cmd of cmds) {
        const res = executeCommand(m, cmd);
        if (!res.ok) throw new Error(`Command ${cmd.type} failed: ${res.error.code} — ${res.error.message}`);
        m = res.model;
      }
      return m;
    },
  );
}

function baseSiteModel(): ModelState {
  const initial: ModelState = {
    modelId: "site-plan-318-test",
    revision: 0 as Revision,
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
  return runCmds(initial, [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    { type: "create_element_type", typeId: "type-slab-test", name: "Test Slab", forKinds: ["slab"], values: {} },
    // 200' x 150' = 30,000 ft² commercial parcel
    {
      type: "create_zone",
      zoneId: "parcel-1",
      name: "Lot 1 Commercial Parcel",
      purpose: SITE_LAYOUT_CLASS.parcel,
      outline: { levelId: "L1", outline: [pt(0, 0), pt(200, 0), pt(200, 150), pt(0, 150)] },
    },
    {
      type: "set_element_values",
      elementIds: ["parcel-1"],
      values: {
        [SITE_LAYOUT_PARAM.parcelNumber]: "SYN-001",
        [SITE_LAYOUT_PARAM.zoningDistrict]: "C-2",
        [SITE_LAYOUT_PARAM.maxFar]: 0.5,
        [SITE_LAYOUT_PARAM.maxImperviousPct]: 75,
        [SITE_LAYOUT_PARAM.minOpenSpacePct]: 20,
        [SITE_LAYOUT_PARAM.iteLandUseCode]: "710",
        [SITE_LAYOUT_PARAM.parkingRatioPer1000Sf]: 3.0,
        [SITE_LAYOUT_PARAM.requiredLoadingSpaces]: 1,
        [SITE_LAYOUT_PARAM.soilSeries]: "Synthetic Silt Loam",
        [SITE_LAYOUT_PARAM.soilHsg]: "B",
        [SITE_LAYOUT_PARAM.soilKFactor]: 0.32,
        [SITE_LAYOUT_PARAM.waterTableDepthFt]: 6.0,
      },
    },
    // Setback envelope: 20' from all sides (20..180 x 20..130)
    {
      type: "create_zone",
      zoneId: "setback-1",
      name: "C-2 Setback Envelope",
      purpose: SITE_LAYOUT_CLASS.setback,
      outline: { levelId: "L1", outline: [pt(20, 20), pt(180, 20), pt(180, 130), pt(20, 130)] },
    },
    // Building slab 80' x 60' = 4,800 ft² inside setbacks (60..140 x 50..110)
    {
      type: "create_element",
      elementId: "slab-bldg",
      levelId: "L1",
      kind: "slab",
      typeId: "type-slab-test",
      placement: { kind: "area", outline: [pt(60, 50), pt(140, 50), pt(140, 110), pt(60, 110)] },
      size: { thicknessMm: 150 },
    },
    // 10' PUE along north boundary (0..200 x 140..150)
    {
      type: "create_zone",
      zoneId: "easm-pue",
      name: "10' North PUE",
      purpose: SITE_LAYOUT_CLASS.easement,
      outline: { levelId: "L1", outline: [pt(0, 140), pt(200, 140), pt(200, 150), pt(0, 150)] },
    },
    {
      type: "set_element_values",
      elementIds: ["easm-pue"],
      values: {
        [SITE_LAYOUT_PARAM.easementType]: "public_utility",
        [SITE_LAYOUT_PARAM.easementGrantee]: "City Utility Authority",
        [SITE_LAYOUT_PARAM.easementWidthFt]: 10,
        [SITE_LAYOUT_PARAM.instrumentRef]: "DB 100 / PG 10",
      },
    },
    // Parking bay: 20 stalls, 2 ADA (1 van), 1 loading (40..160 x 5..40 = 4,200 ft²)
    {
      type: "create_zone",
      zoneId: "park-1",
      name: "South Parking Bay",
      purpose: SITE_LAYOUT_CLASS.parkingBay,
      outline: { levelId: "L1", outline: [pt(40, 5), pt(160, 5), pt(160, 40), pt(40, 40)] },
    },
    {
      type: "set_element_values",
      elementIds: ["park-1"],
      values: {
        [SITE_LAYOUT_PARAM.stallType]: "mixed",
        [SITE_LAYOUT_PARAM.stallCount]: 20,
        [SITE_LAYOUT_PARAM.adaStallCount]: 2,
        [SITE_LAYOUT_PARAM.adaVanStallCount]: 1,
        [SITE_LAYOUT_PARAM.loadingSpaceCount]: 1,
      },
    },
    // Open space zone: 8,000 ft² = 26.7% of 30,000 ft² parcel (> 20% min)
    {
      type: "create_zone",
      zoneId: "open-1",
      name: "North Turf & Buffer",
      purpose: SITE_LAYOUT_CLASS.openSpace,
      outline: { levelId: "L1", outline: [pt(0, 110), pt(200, 110), pt(200, 150), pt(0, 150)] },
    },
    {
      type: "set_element_values",
      elementIds: ["open-1"],
      values: { [SITE_LAYOUT_PARAM.openSpaceType]: "landscape_buffer" },
    },
  ]);
}

describe("Phase 3 (#318) Site Plan & Deliverables — Civil Pack", () => {
  test("Live Site Statistics, Zoning Compliance, Metes-and-Bounds, 2010 ADA §208.2 & ITE Trips", () => {
    const m = baseSiteModel();
    const stats = evaluateSiteStatistics(m);

    expect(stats.parcelAreaSqFt).toBeCloseTo(30000, 0);
    expect(stats.buildingFootprintSqFt).toBeCloseTo(4800, 0);
    expect(stats.totalGfaSqFt).toBeCloseTo(4800, 0);
    expect(stats.providedFar).toBeCloseTo(0.16, 2);
    expect(stats.passFar).toBe(true);
    expect(stats.imperviousBreakdown.passImpervious).toBe(true);
    expect(stats.openSpace.openSpacePct).toBeGreaterThanOrEqual(20);
    expect(stats.openSpace.passOpenSpace).toBe(true);
    expect(stats.setbacks.passSetbacks).toBe(true);
    expect(stats.passEasements).toBe(true);
    expect(stats.parking.requiredTotal).toBe(15); // 4.8 * 3.0 = 14.4 -> ceil 15
    expect(stats.parking.providedTotal).toBe(20);
    expect(stats.parking.requiredAda).toBe(1);
    expect(stats.parking.requiredAdaVan).toBe(1);
    expect(stats.parking.passParking).toBe(true);
    expect(stats.parking.passAda).toBe(true);
    expect(stats.parking.passLoading).toBe(true);
    expect(stats.metesAndBounds).toHaveLength(4);
    expect(stats.metesAndBounds[0]!.distanceFt).toBeCloseTo(200, 1);
    expect(stats.metesAndBounds[0]!.bearing).toContain("90°00'00\"");
    expect(stats.iteTrips.code).toBe("710");
    expect(stats.iteTrips.weekdayAdt).toBeGreaterThan(40);
    expect(stats.overallPass).toBe(true);

    // 2010 ADA Standards §208.2 Table checks across tiers
    expect(requiredAdaStalls(20)).toEqual({ ada: 1, van: 1 });
    expect(requiredAdaStalls(50)).toEqual({ ada: 2, van: 1 });
    expect(requiredAdaStalls(100)).toEqual({ ada: 4, van: 1 });
    expect(requiredAdaStalls(300)).toEqual({ ada: 7, van: 2 });
    expect(requiredAdaStalls(600)).toEqual({ ada: 12, van: 2 });

    // Expanding building slab dynamically updates FAR and triggers setback/easement lint
    const expanded = runCmds(m, [
      {
        type: "create_element",
        elementId: "slab-addition",
        levelId: "L1",
        kind: "slab",
        typeId: "type-slab-test",
        placement: { kind: "area", outline: [pt(10, 120), pt(190, 120), pt(190, 145), pt(10, 145)] },
        size: { thicknessMm: 150 },
      },
    ]);
    const statsAfter = evaluateSiteStatistics(expanded);
    expect(statsAfter.totalGfaSqFt).toBeGreaterThan(stats.totalGfaSqFt);
    expect(statsAfter.providedFar).toBeGreaterThan(stats.providedFar);
    expect(statsAfter.setbacks.passSetbacks).toBe(false);
    expect(statsAfter.passEasements).toBe(false);

    const findings = runPackLint(expanded, CIVIL_SET);
    expect(findings.some((f) => f.rule === "civil.setback_encroachment")).toBe(true);
    expect(findings.some((f) => f.rule === "civil.easement_building_conflict")).toBe(true);

    // Registered calc execution
    const calcRes = runPackCalc(CIVIL_SET, { calc: "civil.site_statistics", inputs: {}, model: m });
    expect(calcRes.ok).toBe(true);
  });

  test("Phased E&SC BMP Takeoffs (construction_stage filtering), Soils Table & Inlet Protection Lint", () => {
    let m = baseSiteModel();
    m = runCmds(m, [
      { type: "add_construction_stage", stageId: "st-p1", name: "Phase 1 Clearing", order: 1 },
      { type: "add_construction_stage", stageId: "st-p2", name: "Phase 2 Stabilization", order: 2 },
      {
        type: "create_zone",
        zoneId: "lod-1",
        name: "Site LOD",
        purpose: SITE_LAYOUT_CLASS.escLod,
        outline: { levelId: "L1", outline: [pt(5, 5), pt(195, 5), pt(195, 145), pt(5, 145)] },
      },
      {
        type: "create_zone",
        zoneId: "stock-1",
        name: "Topsoil Mound",
        purpose: SITE_LAYOUT_CLASS.escStockpile,
        outline: { levelId: "L1", outline: [pt(150, 110), pt(180, 110), pt(180, 130), pt(150, 130)] },
      },
      { type: "set_element_values", elementIds: ["stock-1"], values: { [SITE_LAYOUT_PARAM.stockpileHeightFt]: 6 } },
      {
        type: "create_zone",
        zoneId: "seed-p2",
        name: "Permanent Turf",
        purpose: SITE_LAYOUT_CLASS.escSeedingZone,
        outline: { levelId: "L1", outline: [pt(10, 110), pt(140, 110), pt(140, 140), pt(10, 140)] },
      },
      { type: "set_element_values", elementIds: ["seed-p2"], values: { [SITE_LAYOUT_PARAM.seedingType]: "permanent_seeding" } },
      {
        type: CREATE_FEATURE_LINE,
        id: "fl-sf",
        name: "South Silt Fence",
        role: "silt_fence",
        stageId: "st-p1",
        closed: false,
        levelId: "L1",
        vertices: [
          { xMm: Math.round(5 * FT), yMm: Math.round(5 * FT), elevationMm: 0 },
          { xMm: Math.round(195 * FT), yMm: Math.round(5 * FT), elevationMm: 0 },
        ],
      } as unknown as Command,
      { type: "set_construction_stage", elementIds: ["lod-1", "stock-1"], stageId: "st-p1" },
      { type: "set_construction_stage", elementIds: ["seed-p2"], stageId: "st-p2" },
      {
        type: "save_part_types",
        types: [{
          typeId: "t-inlet",
          definition: {
            familyName: "Storm Inlet",
            typeName: "24x24 Grate",
            category: "generic",
            hosting: "floor",
            typeParams: [],
            typeValues: {},
            instanceParams: [],
            connectors: [],
            geometry: [{ kind: "box", center: [0, 0, 0], size: [600, 600, 600] }],
            symbol: [{ kind: "rect", center: [0, 0], size: [600, 600] }],
            tagFields: [],
            source: { kind: "builtin", libraryVersion: "test" },
          },
        }],
      },
      { type: "place_part", partId: "ci-unprot", typeId: "t-inlet", levelId: "L1", discipline: "civil", position: pt(50, 30), offsetMm: 0, rotationDeg: 0, mark: "CI-1" },
      { type: "set_element_class", elementIds: ["ci-unprot"], classId: CIVIL_CLASS.stormInlet },
    ]);

    const p1 = evaluateEscPlan(m, { stageId: "st-p1" });
    const p2 = evaluateEscPlan(m, { stageId: "st-p2" });
    expect(p1.siltFenceLf).toBeCloseTo(190, 0);
    expect(p1.stockpileVolumeCy).toBeGreaterThan(80);
    expect(p1.permanentSeedingAcres).toBe(0);
    expect(p2.siltFenceLf).toBe(0);
    expect(p2.permanentSeedingAcres).toBeGreaterThan(0.08);
    expect(p1.missingInletProtections).toHaveLength(1);
    expect(p1.soils.length).toBeGreaterThanOrEqual(1);

    const lintBefore = runPackLint(m, CIVIL_SET);
    expect(lintBefore.some((f) => f.rule === "civil.esc_inlet_protection_missing")).toBe(true);

    const withoutFence = runCmds(m, [{ type: "delete_elements", ids: ["fl-sf"], policy: "refuse" }]);
    expect(lintBefore.some((f) => f.rule === "civil.esc_perimeter_control_missing")).toBe(false);
    expect(runPackLint(withoutFence, CIVIL_SET)).toContainEqual(expect.objectContaining({ rule: "civil.esc_perimeter_control_missing", elementIds: ["lod-1"] }));

    // Protect the inlet -> lint clears!
    const protectedModel = runCmds(m, [
      { type: "place_part", partId: "ip-1", typeId: "t-inlet", levelId: "L1", discipline: "civil", position: pt(50, 30), offsetMm: 0, rotationDeg: 0, mark: "IP-1" },
      { type: "set_element_class", elementIds: ["ip-1"], classId: SITE_LAYOUT_CLASS.escInletProtection },
      { type: "set_construction_stage", elementIds: ["ip-1"], stageId: "st-p1" },
    ]);
    const p1Clean = evaluateEscPlan(protectedModel, { stageId: "st-p1" });
    expect(p1Clean.missingInletProtections).toHaveLength(0);
    expect(p1Clean.pass).toBe(true);

    const calcRes = runPackCalc(CIVIL_SET, { calc: "civil.esc_quantities", inputs: { stageId: "st-p1" }, model: protectedModel });
    expect(calcRes.ok).toBe(true);
  });

  test("Landscaping Compliance, Plant Schedule & Non-Grading Feature Line Role Filtering", () => {
    let m = baseSiteModel();
    m = runCmds(m, [
      {
        type: "create_zone",
        zoneId: "ls-int",
        name: "Parking Island",
        purpose: SITE_LAYOUT_CLASS.landscapeBed,
        outline: { levelId: "L1", outline: [pt(90, 5), pt(115, 5), pt(115, 25), pt(90, 25)] }, // 500 ft² > 10% of 4,200 ft² bay
      },
      { type: "set_element_values", elementIds: ["ls-int"], values: { [SITE_LAYOUT_PARAM.landscapeRole]: "interior_parking" } },
      {
        type: "save_part_types",
        types: [{
          typeId: "t-tree",
          definition: {
            familyName: "Tree",
            typeName: "Red Maple",
            category: "generic",
            hosting: "floor",
            typeParams: [],
            typeValues: {},
            instanceParams: [],
            connectors: [],
            geometry: [{ kind: "cylinder", center: [0, 0, 1500], radius: 1500, height: 3000, axis: "z" }],
            symbol: [{ kind: "circle", center: [0, 0], radius: 1500 }],
            tagFields: [],
            source: { kind: "builtin", libraryVersion: "test" },
          },
        }],
      },
      ...Array.from({ length: 11 }, (_, idx): Command[] => [
        { type: "place_part", partId: `tr-${idx}`, typeId: "t-tree", levelId: "L1", discipline: "civil", position: pt(20 + idx * 15, 120), offsetMm: 0, rotationDeg: 0, mark: `TR-${idx + 1}` },
        { type: "set_element_class", elementIds: [`tr-${idx}`], classId: SITE_LAYOUT_CLASS.plant },
        {
          type: "set_element_values",
          elementIds: [`tr-${idx}`],
          values: {
            [SITE_LAYOUT_PARAM.botanicalName]: "Acer rubrum",
            [SITE_LAYOUT_PARAM.commonName]: "Red Maple",
            [SITE_LAYOUT_PARAM.plantCategory]: "shade_tree",
            [SITE_LAYOUT_PARAM.plantCaliperIn]: 2.5,
            [SITE_LAYOUT_PARAM.plantQuantity]: 1,
            [SITE_LAYOUT_PARAM.landscapeRole]: idx < 2 ? "interior_parking" : "street_buffer",
          },
        },
      ]).flat(),
    ]);

    const withoutIsland = runCmds(m, [{ type: "delete_elements", ids: ["ls-int"], policy: "refuse" }]);
    const landscape = (site: ModelState) => runPackLint(site, CIVIL_SET).filter((f) => f.rule === "civil.landscape_compliance");
    expect(landscape(withoutIsland)).toMatchObject([{ elementIds: ["parcel-1"], message: expect.stringContaining("interior 0%") }]);
    expect(landscape(m)).toEqual([]);

    const ls = evaluateLandscaping(m);
    expect(ls.totalTrees).toBe(11);
    expect(ls.plantSchedule).toHaveLength(1);
    expect(ls.plantSchedule[0]!.quantity).toBe(11);
    expect(ls.interiorPct).toBeGreaterThanOrEqual(10);
    expect(ls.pass).toBe(true);

    const calcRes = runPackCalc(CIVIL_SET, { calc: "civil.landscape_compliance", inputs: {}, model: m });
    expect(calcRes.ok).toBe(true);

    // Non-grading roles are excluded from TIN triangulation
    expect(NON_GRADING_FEATURE_LINE_ROLES.has("silt_fence")).toBe(true);
    expect(NON_GRADING_FEATURE_LINE_ROLES.has("swept_path")).toBe(true);
    expect(NON_GRADING_FEATURE_LINE_ROLES.has("curb_top")).toBe(false);

    // Schedule definitions are wired
    expect(SITE_EASEMENT_SCHEDULE.columns.length).toBeGreaterThanOrEqual(5);
    expect(SITE_PARKING_BAY_SCHEDULE.columns.length).toBeGreaterThanOrEqual(5);
    expect(SITE_PLANT_SCHEDULE.columns.length).toBeGreaterThanOrEqual(5);
  });

  test("Kinematic Vehicle Swept-Path Solver (Fire Apparatus, WB-67, Conflict Detection & 2D Primitives)", () => {
    const m = baseSiteModel();

    // Clear straight path along west drive (x = 25', well clear of building at x = 60..140')
    const clearRes = evaluateSweptPath(m, {
      vehicle: "fire_apparatus",
      centerlineFt: [
        { xFt: 25, yFt: 5 },
        { xFt: 25, yFt: 80 },
        { xFt: 25, yFt: 135 },
      ],
    });
    expect(clearRes.pass).toBe(true);
    expect(clearRes.conflicts).toHaveLength(0);
    expect(clearRes.bodyEnvelopeMm.length).toBeGreaterThan(10);
    // Constant-width straight envelope: left & right boundaries stay parallel (zero needle tapering)
    const envXsFt = clearRes.bodyEnvelopeMm.map((p) => p.x / 304.8);
    expect(Math.max(...envXsFt) - Math.min(...envXsFt)).toBeCloseTo(clearRes.vehicle.widthFt, 1);
    const prims = sweptPathPrimitives(clearRes);
    expect(prims.length).toBeGreaterThanOrEqual(3);

    // Articulated WB-67 turning maneuver
    const wb67 = evaluateSweptPath(m, {
      vehicle: "wb_67",
      centerlineFt: [
        { xFt: 15, yFt: 10 },
        { xFt: 15, yFt: 70 },
        { xFt: 40, yFt: 120 },
      ],
    });
    expect(wb67.vehicle.trailer).toBeDefined();
    expect(wb67.bodyEnvelopeMm.length).toBeGreaterThan(10);

    // Path clipping directly through the building slab (60..140 x 50..110) must flag conflict!
    const conflictRes = evaluateSweptPath(m, {
      vehicle: "su_30",
      centerlineFt: [
        { xFt: 50, yFt: 80 },
        { xFt: 100, yFt: 80 },
      ],
    });
    const crossing = runCmds(m, [commandSchema.parse({
      type: CREATE_FEATURE_LINE, id: "drive", name: "SU-30", role: "swept_path", closed: false, levelId: "L1",
      vertices: [50, 100].map((x) => ({ xMm: x * FT, yMm: 80 * FT, elevationMm: 0 })),
    }) as Command]);
    expect(runPackLint(crossing, CIVIL_SET).find((f) => f.rule === "civil.swept_path_conflict")).toMatchObject({ elementIds: ["drive", "slab-bldg"] });
    expect(conflictRes.pass).toBe(false);
    expect(conflictRes.conflicts.some((c) => c.obstacleKind === "building")).toBe(true);

    // Registered calc run
    const calcRes = runPackCalc(CIVIL_SET, {
      calc: "civil.swept_path",
      inputs: { vehicle: "refuse_truck", centerlineFt: [{ xFt: 25, yFt: 10 }, { xFt: 25, yFt: 120 }] },
      model: m,
    });
    expect(calcRes.ok).toBe(true);
  });

  // Fails before the shrub type's own id was recognised: the counts looked for "civil-shrub", an id no part type is saved under.
  test("A plant placed from the Civil tab is counted by its standard part type, with no plant class set on it", () => {
    const m = runCmds(baseSiteModel(), [
      {
        type: "save_part_types",
        types: [
          { typeId: "civil-tree-deciduous", definition: DECIDUOUS_TREE_TYPE },
          { typeId: "civil-tree-evergreen", definition: EVERGREEN_TREE_TYPE },
          { typeId: "civil-shrub-mass", definition: SHRUB_MASS_TYPE },
        ],
      },
      { type: "place_part", partId: "tool-tree", typeId: "civil-tree-deciduous", levelId: "L1", discipline: "civil", position: pt(20, 120), offsetMm: 0, rotationDeg: 0 },
      { type: "place_part", partId: "tool-evergreen", typeId: "civil-tree-evergreen", levelId: "L1", discipline: "civil", position: pt(40, 120), offsetMm: 0, rotationDeg: 0 },
      { type: "place_part", partId: "tool-shrub", typeId: "civil-shrub-mass", levelId: "L1", discipline: "civil", position: pt(60, 120), offsetMm: 0, rotationDeg: 0 },
    ]);

    const ls = evaluateLandscaping(m);
    expect(ls.totalTrees).toBe(2);
    expect(ls.totalShrubs).toBe(1);
    expect(ls.plantSchedule.map((row) => row.category).sort()).toEqual(["evergreen_tree", "shade_tree", "shrub"]);
    expect(ls.plantSchedule.find((row) => row.category === "shrub")?.elementIds).toEqual(["tool-shrub"]);
  });
});
