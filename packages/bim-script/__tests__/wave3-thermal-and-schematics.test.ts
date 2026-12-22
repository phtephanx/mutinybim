// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * End-to-end script tests for Wave 3 Track C:
 * - `thermal.compileEpJson({ hvacMode: "auto", annual: { weatherRef: "4A" } })`
 * - `thermal.runEnergyPlus({ hvacMode, annual })`
 * - `thermal.verifyEquipmentCutSheet`
 * - `thermal.listWeatherStations`
 * - `thermal.compareScenarios` & `thermal.applyScenario`
 * - `thermal.upsertSchedule`, `thermal.upsertCurve`, `thermal.listPerformanceData`
 * - `mechanical.linkSystems` & `mechanical.createSchematicView`
 * - `createShowcaseDemoModel` Wave 3 schedule/curve/composable equipment/schematic view integration
 * - `bim_script_reference` & `kitDeclarations()` coverage
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import {
  DEFAULT_SETTINGS,
  DEFAULT_SITE,
  DIAGRAM_OPEN_KINDS_FEATURE,
  DIAGRAM_SCHEMATIC_HINTS_FEATURE,
  ELEMENTS_CORE_FEATURE,
  LINKS_DESIGN_FEATURE,
  MODEL_PERFORMANCE_DATA_FEATURE,
  PARTS_SCHEMATIC_FEATURE,
  PARTS_SECTIONS_FEATURE,
  SITE_ID,
  VIEW_SCHEMATIC_DETAIL_FEATURE,
  asElementId,
  asRevision,
  evaluateDiagram,
  executeCommand,
  organizationOf,
  validateModel,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type OperatingSchedule,
  type PartTypeDefinition,
  type PerformanceCurve,
  type ScenarioOverlay,
  type SiteElement,
} from "@permitzip/bim-kernel";
import { registerEpJsonExportTarget } from "@permitzip/bim-pack-thermal";
import {
  allKitRecipes,
  defineScript,
  kitDeclarations,
  mechanical,
  runScript,
  searchReference,
  sliceModel,
  thermal,
  type ApplyScenarioResult,
  type CompileEpJsonResult,
  type CreateMechanicalSchematicViewResult,
  type CutSheetVerificationResult,
  type LinkMechanicalSystemsResult,
  type PerformanceDataSummary,
  type ScenarioComparisonReport,
} from "../src";

const WAVE3_SCRIPT_FEATURES = [
  MODEL_PERFORMANCE_DATA_FEATURE,
  ELEMENTS_CORE_FEATURE,
  LINKS_DESIGN_FEATURE,
  PARTS_SECTIONS_FEATURE,
  PARTS_SCHEMATIC_FEATURE,
  DIAGRAM_SCHEMATIC_HINTS_FEATURE,
  DIAGRAM_OPEN_KINDS_FEATURE,
  VIEW_SCHEMATIC_DETAIL_FEATURE,
] as const;

beforeAll(() => {
  installFirstPartyAddOns();
  registerEpJsonExportTarget();
});

function applyCommands(initial: ModelState, commands: readonly Command[]): ModelState {
  let model = initial;
  for (const cmd of commands) {
    const res = withUpgradePolicy(() => true, () => executeCommand(model, cmd));
    if (!res.ok) throw new Error(`${cmd.type} failed: ${res.error.code} — ${res.error.message}`);
    model = { ...res.model, revision: asRevision(model.revision + 1) };
  }
  return model;
}

const SAMPLE_OFFICE_SCHEDULE: OperatingSchedule = {
  id: "occ_wave3_office",
  name: "Wave 3 Office Occupancy",
  valueType: "fraction",
  minValue: 0,
  maxValue: 1,
  rules: [
    {
      dayTypes: ["weekday", "summer_design_day", "winter_design_day"],
      periods: [
        { untilHour: 7, value: 0 },
        { untilHour: 18, value: 1 },
        { untilHour: 24, value: 0 },
      ],
    },
    {
      dayTypes: ["all_other_days"],
      periods: [{ untilHour: 24, value: 0 }],
    },
  ],
};

const SAMPLE_CHILLER_CURVE: PerformanceCurve = {
  kind: "quadratic",
  independentVar: "part_load_ratio",
  dependentVar: "eir_fplr",
  coefficients: [0.16, 0.34, 0.5],
  minX: 0.1,
  maxX: 1.0,
  minY: 0.15,
  maxY: 1.2,
};

function modularChillerType(): PartTypeDefinition {
  return {
    familyName: "Air-Cooled Chiller",
    typeName: "Modular 50-Ton Chiller",
    category: "mechanical_equipment",
    typeParams: [
      { name: "cooling_tons", label: "Cooling capacity", kind: "number", unit: "tons" },
      { name: "flow_gpm", label: "Chilled-water flow", kind: "number", unit: "gpm" },
    ],
    typeValues: { cooling_tons: 50, flow_gpm: 120 },
    instanceParams: [],
    connectors: [
      { id: "chw_out", label: "CWS", domain: "pipe", systemKind: "chilled_water_supply", position: [800, 0, 400], direction: [1, 0, 0], shape: "round", diameter: 76.2, flowDirection: "out" },
      { id: "chw_in", label: "CWR", domain: "pipe", systemKind: "chilled_water_return", position: [-800, 0, 400], direction: [-1, 0, 0], shape: "round", diameter: 76.2, flowDirection: "in" },
    ],
    geometry: [{ kind: "box", center: [0, 0, 600], size: [1600, 900, 1200] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [1600, 900] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1" },
    scheduleKey: "occ_wave3_office",
    curves: { eir_fplr: "chiller_eir_fplr_wave3" },
    sections: [
      { id: "evap", name: "Evaporator", role: "evaporator", order: 0, connectorIds: ["chw_in", "chw_out"] },
      { id: "comp", name: "Compressor", role: "compressor", order: 1, curves: { eir_fplr: "chiller_eir_fplr_wave3" } },
      {
        id: "cond",
        name: "Condenser Fan Bank",
        role: "condenser",
        order: 2,
        curves: {
          fan_power_fplr: {
            kind: "cubic",
            independentVar: "flow_fraction",
            dependentVar: "power_fraction",
            coefficients: [0.04, 0.16, 0.1, 0.7],
            minX: 0.2,
            maxX: 1.0,
          },
        },
      },
    ],
    sectionLinks: [
      { id: "c1", from: { kind: "connector", connectorId: "chw_in" }, to: { kind: "section", sectionId: "evap" }, kind: "return" },
      { id: "c2", from: { kind: "section", sectionId: "evap" }, to: { kind: "connector", connectorId: "chw_out" }, kind: "flow" },
      { id: "c3", from: { kind: "section", sectionId: "evap" }, to: { kind: "section", sectionId: "comp" }, kind: "thermal_coupling" },
      { id: "c4", from: { kind: "section", sectionId: "comp" }, to: { kind: "section", sectionId: "cond" }, kind: "thermal_coupling" },
    ],
    schematic: { mode: "auto" },
  };
}

function modularAhuType(): PartTypeDefinition {
  return {
    familyName: "Modular Air Handling Unit",
    typeName: "CHW VAV AHU-4000",
    category: "mechanical_equipment",
    typeParams: [
      { name: "supply_cfm", label: "Supply airflow", kind: "number", unit: "cfm" },
      { name: "cooling_tons", label: "Cooling capacity", kind: "number", unit: "tons" },
    ],
    typeValues: { supply_cfm: 4000, cooling_tons: 15 },
    instanceParams: [],
    connectors: [
      { id: "sa_out", label: "SA", domain: "duct", systemKind: "supply_air", position: [1000, 0, 500], direction: [1, 0, 0], shape: "rect", width: 500, height: 350, flowDirection: "out" },
      { id: "ra_in", label: "RA", domain: "duct", systemKind: "return_air", position: [-1000, 0, 500], direction: [-1, 0, 0], shape: "rect", width: 500, height: 350, flowDirection: "in" },
      { id: "chw_in", label: "CWS", domain: "pipe", systemKind: "chilled_water_supply", position: [0, 500, 300], direction: [0, 1, 0], shape: "round", diameter: 50.8, flowDirection: "in" },
      { id: "chw_out", label: "CWR", domain: "pipe", systemKind: "chilled_water_return", position: [200, 500, 300], direction: [0, 1, 0], shape: "round", diameter: 50.8, flowDirection: "out" },
    ],
    geometry: [{ kind: "box", center: [0, 0, 600], size: [2000, 1000, 1200] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [2000, 1000] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1" },
    scheduleKey: "occ_wave3_office",
    sections: [
      { id: "intake", name: "Mixing Box", role: "mixing_box", order: 0, connectorIds: ["ra_in"] },
      { id: "filter", name: "MERV-13 Filter", role: "filter", order: 1, params: { merv: 13 } },
      { id: "cc", name: "CHW Cooling Coil", role: "cooling_coil", order: 2, connectorIds: ["chw_in", "chw_out"] },
      { id: "sf", name: "Supply Fan", role: "fan", order: 3, connectorIds: ["sa_out"] },
    ],
    sectionLinks: [
      { id: "a1", from: { kind: "connector", connectorId: "ra_in" }, to: { kind: "section", sectionId: "intake" }, kind: "return" },
      { id: "a2", from: { kind: "section", sectionId: "intake" }, to: { kind: "section", sectionId: "filter" }, kind: "flow" },
      { id: "a3", from: { kind: "section", sectionId: "filter" }, to: { kind: "section", sectionId: "cc" }, kind: "flow" },
      { id: "a4", from: { kind: "section", sectionId: "cc" }, to: { kind: "section", sectionId: "sf" }, kind: "flow" },
      { id: "a5", from: { kind: "section", sectionId: "sf" }, to: { kind: "connector", connectorId: "sa_out" }, kind: "flow" },
    ],
    schematic: { mode: "auto" },
  };
}

function bmsControllerType(): PartTypeDefinition {
  return {
    familyName: "BMS Controller",
    typeName: "DDC Plant Controller",
    category: "mechanical_equipment",
    typeParams: [],
    typeValues: {},
    instanceParams: [],
    connectors: [],
    geometry: [{ kind: "box", center: [0, 0, 1500], size: [400, 200, 500] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [400, 200] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1" },
    sections: [{ id: "ddc", name: "BAS Plant Controller", role: "controls", order: 0 }],
    schematic: { mode: "auto" },
  };
}

function buildWave3TestModel(): ModelState {
  const site: SiteElement = {
    ...DEFAULT_SITE,
    id: asElementId(SITE_ID),
    version: 1,
    authoredRev: {},
    trueNorthDeg: 15,
    location: {
      latitudeDeg: 40.78,
      longitudeDeg: -73.88,
      elevationMm: 11_000,
      timeZoneOffsetHours: -5,
      label: "wave3-test-site",
    },
    climate: {
      climateZone: "4A",
      stationId: "725030",
      stationName: "New York, NY",
    },
  };

  const base: ModelState = {
    modelId: "wave3-office",
    revision: asRevision(0),
    elements: { [site.id]: site },
    connections: [],
    settings: DEFAULT_SETTINGS,
  };

  return applyCommands(base, [
    { type: "create_level", levelId: asElementId("L1"), name: "Level 1", elevationMm: 0 },
    { type: "create_level", levelId: asElementId("L2"), name: "Level 2", elevationMm: 3600 },
    {
      type: "create_elements",
      idPrefix: "w",
      levelId: asElementId("L1"),
      kind: "wall",
      points: [
        { x: 0, y: 0 },
        { x: 10_000, y: 0 },
        { x: 10_000, y: 6_000 },
        { x: 0, y: 6_000 },
      ],
      closed: true,
      size: { thicknessMm: 250, heightMm: 3600 },
    },
    {
      type: "place_space_in_walls",
      spaceId: asElementId("sp-101"),
      levelId: asElementId("L1"),
      seed: { x: 5_000, y: 3_000 },
      number: "101",
      name: "Open Office",
    },
    {
      type: "create_hosted",
      elementId: asElementId("win-101"),
      kind: "opening",
      openingType: "window",
      hostId: asElementId("w-1"),
      s: 5_000,
      side: 1,
      size: { widthMm: 3600, heightMm: 1800 },
      values: { "architecture.thermal_transmittance": 2.8, "architecture.shgc": 0.52 },
    },
    {
      type: "save_part_types",
      types: [
        { typeId: "test:modular-chiller@1", definition: modularChillerType() },
        { typeId: "test:modular-ahu@1", definition: modularAhuType() },
        { typeId: "test:bms-controller@1", definition: bmsControllerType() },
      ],
    },
    {
      type: "place_part",
      partId: asElementId("ch-1"),
      typeId: asElementId("test:modular-chiller@1"),
      levelId: asElementId("L1"),
      position: { x: 12_000, y: 3_000 },
      mark: "CH-1",
    },
    {
      type: "place_part",
      partId: asElementId("ahu-1"),
      typeId: asElementId("test:modular-ahu@1"),
      levelId: asElementId("L1"),
      position: { x: 8_000, y: 3_000 },
      mark: "AHU-1",
    },
    {
      type: "place_part",
      partId: asElementId("bms-1"),
      typeId: asElementId("test:bms-controller@1"),
      levelId: asElementId("L1"),
      position: { x: 9_000, y: 5_000 },
      mark: "BAS-1",
    },
    {
      type: "create_zone",
      zoneId: asElementId("z-1"),
      name: "Office Thermal Zone",
      purpose: "thermal",
      spaceIds: [asElementId("sp-101")],
      servedBy: asElementId("ahu-1"),
    },
  ]);
}

describe("Wave 3 Track C unified @permitzip/bim-script thermal & mechanical API", () => {
  it("lists all 8 offline ASHRAE climate-zone EPW starter weather stations", () => {
    const stations = thermal.listWeatherStations();
    expect(stations).toHaveLength(8);
    expect(stations.map((s) => s.climateZone)).toEqual(["1A", "2A", "3B", "3C", "4A", "4C", "5A", "6A"]);
    const ny = stations.find((s) => s.climateZone === "4A");
    expect(ny).toMatchObject({
      ref: "tmyx:4A:new_york",
      city: "New York",
      region: "NY",
      wmoStation: "725030",
    });
    expect(typeof ny?.latitudeDeg).toBe("number");
    expect(typeof ny?.longitudeDeg).toBe("number");
  });

  it("manages schedules/curves, compiles detailed HVAC + annual 8,760-hr EPW, verifies cut-sheet curves, and queues native runs", async () => {
    const model = buildWave3TestModel();
    let perfData: PerformanceDataSummary | undefined;
    let compiled: CompileEpJsonResult | undefined;
    let cutSheetOk: CutSheetVerificationResult | undefined;
    let cutSheetFail: CutSheetVerificationResult | undefined;

    const script = defineScript({
      kind: "route",
      reads: { all: true },
      parameters: {},
      run(ctx) {
        const sRes = thermal.upsertSchedule(ctx, SAMPLE_OFFICE_SCHEDULE);
        expect(sRes).toEqual({ key: "occ_wave3_office", name: "Wave 3 Office Occupancy" });

        const cRes = thermal.upsertCurve(ctx, "chiller_eir_fplr_wave3", SAMPLE_CHILLER_CURVE, "Wave 3 Chiller EIR-f(PLR)");
        expect(cRes).toEqual({ key: "chiller_eir_fplr_wave3", name: "Wave 3 Chiller EIR-f(PLR)", kind: "quadratic" });

        perfData = thermal.listPerformanceData(ctx);

        compiled = thermal.compileEpJson(ctx, {
          hvacMode: "auto",
          annual: { weatherRef: "4A" },
        });

        cutSheetOk = thermal.verifyEquipmentCutSheet(ctx, "test:modular-chiller@1", {
          "curves.eir_fplr": [
            { label: "plr_50pct", input: 0.5, expectedValue: 0.455, tolerance: 0.01 },
            { label: "rated_100pct", input: 1.0, expectedValue: 1.0, tolerance: 0.01 },
          ],
        });

        cutSheetFail = thermal.verifyEquipmentCutSheet(ctx, "test:modular-chiller@1", {
          "curves.eir_fplr": [{ label: "impossible_point", input: 0.5, expectedValue: 0.99, tolerance: 0.01 }],
        });

        const req = thermal.runEnergyPlus(ctx, {
          label: "Annual detailed HVAC run",
          hvacMode: "auto",
          annual: true,
        });
        expect(req.options?.hvacMode).toBe("auto");
        expect(req.options?.annual).toBe(true);
        expect(req.options?.designDayOnly).toBe(false);
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(model, script.manifest.reads, [], WAVE3_SCRIPT_FEATURES),
      values: {},
      scriptHash: "wave3-thermal-compile-cutsheet",
    });

    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") return;

    // Schedules & curves visible immediately in-script and persisted cleanly when applied
    expect(perfData?.schedules.map((s) => s.key)).toContain("occ_wave3_office");
    expect(perfData?.curves.map((c) => c.key)).toContain("chiller_eir_fplr_wave3");
    const afterModel = applyCommands(model, out.batches);
    expect(validateModel(afterModel)).toEqual([]);
    const org = organizationOf(afterModel);
    expect(org.operatingScheduleByKey.has("occ_wave3_office")).toBe(true);
    expect(org.performanceCurveByKey.has("chiller_eir_fplr_wave3")).toBe(true);

    // Annual + HVAC topology summary exposed on CompileEpJsonSummary
    expect(compiled?.summary.valid).toBe(true);
    expect(compiled?.summary.hvacTopology).toBeDefined();
    expect(compiled?.summary.hvacTopology?.airLoops.length).toBeGreaterThanOrEqual(1);
    expect(compiled?.summary.annualRunPeriod).toBeDefined();
    expect(compiled?.summary.annualRunPeriod?.beginMonth).toBe(1);
    expect(compiled?.summary.annualRunPeriod?.endMonth).toBe(12);
    expect(compiled?.summary.annualRunPeriod?.epwDigest).toMatch(/^sha256:/);
    expect(compiled?.epJson?.RunPeriod).toBeDefined();
    expect(compiled?.epJson?.["Output:Meter"]).toBeDefined();

    // Cut-sheet verification passes on matching points and fails loudly on mismatch
    expect(cutSheetOk?.ok).toBe(true);
    expect(cutSheetOk?.curvesEvaluated).toBeGreaterThanOrEqual(2);
    expect(cutSheetFail?.ok).toBe(false);
    expect(cutSheetFail?.issues.some((i) => i.code === "cut_sheet_mismatch")).toBe(true);

    // Native EnergyPlus run request queued with Wave 3 options
    expect(out.analyses).toHaveLength(1);
    expect(out.analyses?.[0]?.options).toMatchObject({ hvacMode: "auto", annual: true, designDayOnly: false });
  });

  it("sets, clears and refuses rooms' own hours for people, lights and equipment", async () => {
    const model = createShowcaseDemoModel();
    const script = defineScript({
      kind: "layout",
      reads: { all: true },
      parameters: {},
      run(ctx) {
        ctx.label("Room hours");
        ctx.note({ publicNote: "Room hours for the cooling load." });
        expect(() => thermal.roomGainSchedule(ctx, { rooms: ["sp-104"], schedule: "night_shift" })).toThrow('"night_shift" isn\'t an operating schedule');
        expect(() => thermal.roomGainSchedule(ctx, { rooms: ["rtu-1"], schedule: "always_on" })).toThrow('"rtu-1" isn\'t a room');
        thermal.roomGainSchedule(ctx, { rooms: ["sp-104"], schedule: "always_on" });
        thermal.roomGainSchedule(ctx, { rooms: ["sp-218"], schedule: null });
      },
    });
    const out = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], WAVE3_SCRIPT_FEATURES), values: {}, scriptHash: "room-gain-hours" });
    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") return;
    const after = applyCommands(model, out.batches);
    const hours = (id: string) => { const el = after.elements[asElementId(id)]; return el?.kind === "space" ? el.values?.["mechanical.gain_schedule"] : "not a room"; };
    expect([hours("sp-104"), hours("sp-218")]).toEqual(["always_on", undefined]);
  });

  it("compares pure-model ScenarioOverlay alternatives synchronously and applies the winner undoably via ctx.edit", async () => {
    const model = buildWave3TestModel();
    const glazingUpgrade: ScenarioOverlay = {
      scenario: { id: "triple-low-e", label: "Triple Low-E Glazing", kind: "alternative" },
      selectors: [
        {
          where: { kind: "opening" },
          values: { "architecture.thermal_transmittance": 1.2, "architecture.shgc": 0.22 },
        },
      ],
    };
    const lpdReduction: ScenarioOverlay = {
      scenario: { id: "led-lpd-retrofit", label: "High-Efficacy LED LPD", kind: "alternative" },
      selectors: [
        {
          where: { kind: "space" },
          values: { "mechanical.lighting_w_per_m2": 4.2 },
        },
      ],
    };

    let comparison: ScenarioComparisonReport | undefined;
    let applied: ApplyScenarioResult | undefined;

    const script = defineScript({
      kind: "route",
      reads: { all: true },
      parameters: {},
      run(ctx) {
        comparison = thermal.compareScenarios(ctx, [glazingUpgrade, lpdReduction], {
          scenarioCapexUsd: { "triple-low-e": 6500, "led-lpd-retrofit": 2500 },
        });
        // Working model must remain unmutated after compareScenarios
        const winBefore = ctx.model.get("win-101");
        expect(winBefore?.kind === "opening" ? winBefore.values?.["architecture.shgc"] : undefined).toBe(0.52);

        applied = thermal.applyScenario(ctx, glazingUpgrade);
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(model, script.manifest.reads, [], WAVE3_SCRIPT_FEATURES),
      values: {},
      scriptHash: "wave3-scenarios",
    });

    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") return;

    expect(comparison).toBeDefined();
    expect(comparison?.scenarios).toHaveLength(2);
    expect(comparison?.rankedByEui).toHaveLength(3);
    const glassRow = comparison?.scenarios.find((s) => s.id === "triple-low-e");
    expect(glassRow?.siteEuiDeltaKbtuPerFt2Yr).toBeLessThan(0);
    expect(glassRow?.annualEnergyCostSavingsUsd).toBeGreaterThan(0);
    expect(glassRow?.simplePaybackYears).not.toBeNull();

    expect(applied).toEqual({
      scenarioId: "triple-low-e",
      label: "Triple Low-E Glazing",
      appliedSteps: 1,
    });
    expect(out.steps).toBe(1);

    const updated = applyCommands(model, out.batches);
    expect(validateModel(updated)).toEqual([]);
    const winAfter = updated.elements["win-101"];
    expect(winAfter?.kind === "opening" ? winAfter.values?.["architecture.thermal_transmittance"] : undefined).toBe(1.2);
    expect(winAfter?.kind === "opening" ? winAfter.values?.["architecture.shgc"] : undefined).toBe(0.22);
  });

  it("links mechanical equipment via mechanical.linkSystems and creates live schematic views via mechanical.createSchematicView", async () => {
    const model = buildWave3TestModel();
    let chwLink: LinkMechanicalSystemsResult | undefined;
    let bmsLink: LinkMechanicalSystemsResult | undefined;
    let hvacView: CreateMechanicalSchematicViewResult | undefined;
    let hydronicView: CreateMechanicalSchematicViewResult | undefined;

    const script = defineScript({
      kind: "route",
      reads: { all: true },
      parameters: {},
      run(ctx) {
        chwLink = mechanical.linkSystems(ctx, {
          id: "mlink-chw-primary",
          sourceId: "ch-1",
          sourcePort: "chw_out",
          members: [{ elementId: "ahu-1", connector: "chw_in" }],
          description: "Primary CHW supply CH-1 to AHU-1 coil",
          design: { kind: "flow", service: "chilled_water_supply", flowGpm: 120, pipeSize: '3" CWS', label: "CWS" },
        });
        bmsLink = mechanical.linkSystems(ctx, {
          id: "mlink-bms-interlock",
          sourceId: "bms-1",
          sourcePort: "control_out",
          members: [
            { elementId: "ch-1", connector: "ctrl_in" },
            { elementId: "ahu-1", connector: "ctrl_in" },
          ],
          description: "BMS CHW reset and enable interlock",
          design: { kind: "control", label: "BACnet MS/TP" },
        });
        hvacView = mechanical.createSchematicView(ctx, {
          id: "view-hvac-sys",
          kind: "hvac_system_schematic",
          name: "Integrated HVAC System Schematic",
          showInternalSections: true,
          showControls: true,
        });
        hydronicView = mechanical.createSchematicView(ctx, {
          id: "view-hydronic",
          kind: "hydronic_schematic",
          name: "Chilled Water Hydronic Schematic",
          showInternalSections: true,
          showControls: true,
          systemScope: "CH-1",
        });
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(model, script.manifest.reads, [], WAVE3_SCRIPT_FEATURES),
      values: {},
      scriptHash: "wave3-mech-links-schematics",
    });

    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") return;
    expect(chwLink).toMatchObject({ linkId: "mlink-chw-primary", adapter: "mechanical", sourceId: "ch-1", sourcePort: "chw_out" });
    expect(bmsLink?.members).toHaveLength(2);
    expect(hvacView).toEqual({ viewId: "view-hvac-sys", name: "Integrated HVAC System Schematic", kind: "hvac_system_schematic" });
    expect(hydronicView).toEqual({ viewId: "view-hydronic", name: "Chilled Water Hydronic Schematic", kind: "hydronic_schematic" });

    const updated = applyCommands(model, out.batches);
    expect(validateModel(updated)).toEqual([]);

    const hv = updated.elements["view-hvac-sys"];
    const hy = updated.elements["view-hydronic"];
    expect(hv?.kind).toBe("view");
    expect(hy?.kind).toBe("view");
    if (hv?.kind === "view" && hy?.kind === "view") {
      expect(hv.props?.diagram).toEqual({
        kind: "hvac_system_schematic",
        hints: { showInternalSections: true, showControls: true },
      });
      expect(hy.props?.diagram).toEqual({
        kind: "hydronic_schematic",
        hints: { showInternalSections: true, showControls: true, systemScope: "CH-1" },
      });
      const hvacEval = evaluateDiagram(updated.elements, hv, "imperial");
      const hydronicEval = evaluateDiagram(updated.elements, hy, "imperial");
      expect(hvacEval).not.toBeNull();
      expect(hydronicEval).not.toBeNull();
      expect(hvacEval?.items.length ?? 0).toBeGreaterThan(10);
      expect(hydronicEval?.items.length ?? 0).toBeGreaterThan(5);
    }
  });

  it("seeds Wave 3 schedule, performance curve, composable modular equipment, logical link, and live HVAC System Schematic in createShowcaseDemoModel", async () => {
    const showcase = createShowcaseDemoModel("wave3-showcase-check");
    expect(validateModel(showcase)).toEqual([]);

    const org = organizationOf(showcase);
    expect(org.operatingScheduleByKey.has("occ_showcase_office")).toBe(true);
    expect(org.performanceCurveByKey.has("chiller_eir_fplr_showcase")).toBe(true);

    const rtuType = showcase.elements["showcase:rtu-design-6t@1"];
    expect(rtuType?.kind).toBe("part_type");
    if (rtuType?.kind === "part_type") {
      expect(rtuType.definition.sections?.length).toBeGreaterThanOrEqual(6);
      expect(rtuType.definition.sectionLinks?.length).toBeGreaterThanOrEqual(6);
      expect(rtuType.definition.scheduleKey).toBe("occ_showcase_office");
    }

    const link = showcase.elements["mlink-ch1-chw-loop"];
    expect(link?.kind).toBe("service_link");
    if (link?.kind === "service_link") {
      expect(link.adapter).toBe("mechanical");
      expect(link.source.elementId).toBe("dc-ch-1");
      expect(link.members.map((m) => m.elementId)).toEqual(["dc-crah-1", "dc-crah-2"]);
    }

    const view = showcase.elements["view-diag-hvac-system"];
    expect(view?.kind).toBe("view");
    if (view?.kind === "view") {
      expect(view.props?.diagram?.kind).toBe("hvac_system_schematic");
      expect(view.props?.diagram?.hints?.showInternalSections).toBe(true);
      expect(view.props?.diagram?.hints?.showControls).toBe(true);
      const evaluated = evaluateDiagram(showcase.elements, view, "imperial");
      expect(evaluated).not.toBeNull();
      expect(evaluated?.items.length ?? 0).toBeGreaterThan(20);
    }

    // Verify Showcase equipment cut-sheet curves via thermal.verifyEquipmentCutSheet in-script
    let rtuCheck: CutSheetVerificationResult | undefined;
    let chillerCheck: CutSheetVerificationResult | undefined;
    const verifyScript = defineScript({
      kind: "route",
      reads: { all: true },
      parameters: {},
      run(ctx) {
        rtuCheck = thermal.verifyEquipmentCutSheet(ctx, "showcase:rtu-design-6t@1");
        chillerCheck = thermal.verifyEquipmentCutSheet(ctx, "showcase:dc-chiller-air@1");
        ctx.report("Cut-sheet check", { rtuOk: rtuCheck.ok, chillerOk: chillerCheck.ok });
      },
    });
    await runScript(verifyScript, {
      slice: sliceModel(showcase, verifyScript.manifest.reads),
      values: {},
      scriptHash: "wave3-showcase-cutsheet",
    });
    expect(rtuCheck?.ok).toBe(true);
    expect(chillerCheck?.ok).toBe(true);
  });

  it("documents every new Wave 3 helper and worked recipe in reference search and kitDeclarations()", () => {
    const dts = kitDeclarations();
    for (const fn of [
      "verifyEquipmentCutSheet",
      "listWeatherStations",
      "compareScenarios",
      "applyScenario",
      "upsertSchedule",
      "upsertCurve",
      "listPerformanceData",
      "linkSystems",
      "createSchematicView",
    ]) {
      expect(dts).toContain(fn);
    }

    expect(searchReference("thermal.compareScenarios").some((h) => h.kind === "function" && h.name === "thermal.compareScenarios")).toBe(true);
    expect(searchReference("mechanical.linkSystems").some((h) => h.kind === "function" && h.name === "mechanical.linkSystems")).toBe(true);
    expect(searchReference("mechanical.createSchematicView").some((h) => h.kind === "function" && h.name === "mechanical.createSchematicView")).toBe(true);

    const recipes = allKitRecipes();
    expect(recipes.some((r) => r.uses.includes("mechanical.createSchematicView") && r.uses.includes("thermal.verifyEquipmentCutSheet"))).toBe(true);
    expect(recipes.some((r) => r.uses.includes("thermal.compareScenarios") && r.uses.includes("thermal.applyScenario"))).toBe(true);
  });
});
