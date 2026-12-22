// SPDX-License-Identifier: Apache-2.0

import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { withShowcaseFixture } from "../../bim-first-party/testing/showcase";
import {
  ORGANIZATION_PARTITION,
  asElementId,
  canonicalJson,
  elementsOfKind,
  executeCommand,
  withUpgradePolicy,
  type BimElement,
  type ElementId,
  type ModelState,
  type OperatingSchedule,
  type OrganizationElement,
  type PartInstance,
  type PartTypeDefinition,
  type PartTypeElement,
  type PerformanceCurve,
  type ScenarioOverlay,
  type ServiceLink,
  type Zone,
} from "@permitzip/bim-kernel";
import { buildCoolingCapacityTables, compileModelToEpJson, readEnergyCodeUnitData, validateEpJsonDocument } from "../src";
import { readHvacProductData } from "../src/epjson/hvac-product-data";
import { sectionEconomizer, sectionFanPosition, unitSections } from "../src/epjson/unit-sections";
import { partTypeWith, syntheticSpec } from "./synthetic-unit-table";
import {
  applyAnnualRunPeriodToEpJson,
  buildApplyScenarioCommands,
  compareScenarios,
  parseAnnualEnergyResults,
} from "../src/epjson/annual-and-scenarios";
import {
  compileHvacTopologyToEpJson,
  verifyEquipmentCutSheet,
  type HvacTopologyZoneInput,
} from "../src/epjson/hvac-topology";
import {
  BUILT_IN_WEATHER_STATIONS,
  createDefaultWeatherAssetResolver,
  parseEpwHeader,
  synthesizeClimateZoneEpw,
} from "../src/epjson/weather-catalog";

beforeAll(() => {
  installFirstPartyAddOns();
});
const freshShowcase = withShowcaseFixture();

// ---------------------------------------------------------------- test fixtures

function makePartType(
  id: string,
  partial: Pick<PartTypeDefinition, "familyName" | "typeName" | "category"> &
    Partial<Omit<PartTypeDefinition, "familyName" | "typeName" | "category">>,
): PartTypeElement {
  return {
    id: asElementId(id),
    kind: "part_type",
    version: 1,
    authoredRev: {},
    definition: {
      familyName: partial.familyName,
      typeName: partial.typeName,
      category: partial.category,
      typeParams: partial.typeParams ?? [],
      typeValues: partial.typeValues ?? {},
      instanceParams: partial.instanceParams ?? [],
      connectors: partial.connectors ?? [],
      geometry: partial.geometry ?? [],
      symbol: partial.symbol ?? [],
      tagFields: partial.tagFields ?? ["mark"],
      source: partial.source ?? { kind: "builtin", libraryVersion: "1.0" },
      ...(partial.typeMark ? { typeMark: partial.typeMark } : {}),
      ...(partial.sections ? { sections: partial.sections } : {}),
      ...(partial.sectionLinks ? { sectionLinks: partial.sectionLinks } : {}),
      ...(partial.curves ? { curves: partial.curves } : {}),
      ...(partial.scheduleKey ? { scheduleKey: partial.scheduleKey } : {}),
    },
  };
}

function makePart(
  id: string,
  typeId: string,
  levelId: ElementId,
  mark: string,
  position: { readonly x: number; readonly y: number },
  values: Readonly<Record<string, number | string | boolean>> = {},
): PartInstance {
  return {
    id: asElementId(id),
    kind: "part",
    version: 1,
    authoredRev: {},
    typeId: asElementId(typeId),
    levelId,
    position,
    offsetMm: 0,
    rotationDeg: 0,
    mark,
    values,
  };
}

function makeMechLink(id: string, sourceId: string, memberIds: readonly string[], description: string): ServiceLink {
  return {
    id: asElementId(id),
    kind: "service_link",
    version: 1,
    authoredRev: {},
    trade: "mechanical",
    adapter: "mechanical",
    role: "feeder",
    source: { elementId: asElementId(sourceId), port: "out", positions: [] },
    members: memberIds.map((m) => ({ elementId: asElementId(m), connector: "in" })),
    description,
  };
}

function makeOrgSchedule(id: string, schedule: OperatingSchedule): OrganizationElement {
  return {
    id: asElementId(id),
    kind: "organization",
    version: 1,
    authoredRev: {},
    partition: ORGANIZATION_PARTITION,
    entry: {
      type: "operating_schedule",
      schedule,
    },
  };
}

function makeOrgCurve(id: string, key: string, curve: PerformanceCurve): OrganizationElement {
  return {
    id: asElementId(id),
    kind: "organization",
    version: 1,
    authoredRev: {},
    partition: ORGANIZATION_PARTITION,
    entry: {
      type: "performance_curve",
      key,
      name: key,
      curve,
    },
  };
}

function makeZone(id: string, name: string, spaceIds: readonly ElementId[], servedBy?: string): Zone {
  return {
    id: asElementId(id),
    kind: "zone",
    version: 1,
    authoredRev: {},
    name,
    purpose: "thermal",
    spaceIds,
    bounds: { kind: "spaces", spaceIds },
    ...(servedBy ? { servedBy: asElementId(servedBy) } : {}),
  };
}

function withoutExistingHvac(model: ModelState): ModelState {
  const next: Record<string, BimElement> = {};
  for (const [id, el] of Object.entries(model.elements)) {
    if (el.kind === "part" || el.kind === "zone" || el.kind === "mep_system" || el.kind === "service_link") continue;
    next[id] = el;
  }
  return { ...model, elements: next };
}

function withAddedElements(model: ModelState, extras: readonly BimElement[]): ModelState {
  const nextElements: Record<string, BimElement> = { ...model.elements };
  for (const el of extras) nextElements[el.id] = el;
  return { ...model, elements: nextElements };
}

function zoneInputsFromShowcase(model: ModelState, maxZones = 3): {
  readonly zones: readonly HvacTopologyZoneInput[];
  readonly levelId: ElementId;
} {
  const compiled = compileModelToEpJson(model);
  const spaces = [...elementsOfKind(model.elements, "space")];
  const levelId = spaces.find((s) => s.levelId)?.levelId ?? asElementId("lvl-1");
  const zones: HvacTopologyZoneInput[] = [];
  for (const [spaceId, zoneName] of compiled.spaceToZoneName.entries()) {
    zones.push({ spaceId, zoneName });
    if (zones.length >= maxZones) break;
  }
  return { zones, levelId };
}

// ---------------------------------------------------------------- Track A2: HVAC topology & cut-sheet verification

describe("@permitzip/bim-pack-thermal Track A2: real EnergyPlus 26.1.0 HVAC topology & cut-sheet verification", () => {
  it("compiles DOAS-to-VAV-AHU cascade + CHW/HW/CW PlantLoops + buffer tank + model-embedded schedules & curves", () => {
    const base = freshShowcase("hvac-cascade-test");
    const { zones, levelId } = zoneInputsFromShowcase(base, 2);
    expect(zones.length).toBe(2);

    const occSchedule: OperatingSchedule = {
      id: "HVAC_Office_Hours",
      name: "Office HVAC Availability",
      valueType: "on_off",
      rules: [
        {
          dayTypes: ["weekday"],
          periods: [
            { untilHour: 6, value: 0 },
            { untilHour: 19, value: 1 },
            { untilHour: 24, value: 0 },
          ],
        },
        {
          dayTypes: ["all_other_days"],
          periods: [{ untilHour: 24, value: 0 }],
        },
      ],
    };

    const customChillerEirFplr: PerformanceCurve = {
      kind: "quadratic",
      independentVar: "plr",
      dependentVar: "eir_plr_ratio",
      coefficients: [0.18, 0.34, 0.48],
      minX: 0.1,
      maxX: 1.0,
      minY: 0.15,
      maxY: 1.2,
    };

    const vfdFanPowerCurve: PerformanceCurve = {
      kind: "cubic",
      independentVar: "flow_fraction",
      dependentVar: "power_fraction",
      coefficients: [0.03, 0.1, -0.08, 0.95],
      minX: 0.2,
      maxX: 1.0,
      minY: 0.05,
      maxY: 1.05,
    };

    const doasType = makePartType("pt-doas", {
      familyName: "DOAS Energy Recovery Unit",
      typeName: "DOAS-100OA-ERV",
      category: "mechanical_equipment",
      scheduleKey: "HVAC_Office_Hours",
      sections: [
        {
          id: "erv",
          name: "Enthalpy Wheel ERV",
          role: "energy_recovery",
          order: 0,
          params: { sensible_effectiveness: 0.76, latent_effectiveness: 0.68, power_w: 180 },
        },
        {
          id: "dx_cool",
          name: "DX Cooling Coil",
          role: "dx_cooling_coil",
          order: 1,
          params: { cooling_cop: 3.6 },
        },
        {
          id: "fan",
          name: "Supply Fan",
          role: "supply_fan",
          order: 2,
          params: { fan_total_efficiency: 0.65, fan_pressure_rise_pa: 550 },
        },
      ],
    });

    const ahuType = makePartType("pt-vav-ahu", {
      familyName: "Chilled Water VAV AHU",
      typeName: "AHU-VAV-CHW-HW",
      category: "mechanical_equipment",
      scheduleKey: "HVAC_Office_Hours",
      sections: [
        { id: "chw_coil", name: "CHW Cooling Coil", role: "chw_coil", order: 0 },
        { id: "hw_coil", name: "HW Heating Coil", role: "hw_coil", order: 1 },
        {
          id: "vfd_fan",
          name: "Variable Speed Supply Fan",
          role: "supply_fan",
          order: 2,
          params: { variable_speed: true, fan_total_efficiency: 0.66, fan_pressure_rise_pa: 1050 },
          curves: { power_fraction: vfdFanPowerCurve },
        },
      ],
    });

    const vavType = makePartType("pt-vav-reheat", {
      familyName: "VAV Terminal Unit",
      typeName: "VAV-HW-Reheat",
      category: "air_terminal",
      sections: [{ id: "reheat", name: "HW Reheat Coil", role: "hw_coil", order: 0 }],
    });

    const chillerType = makePartType("pt-chiller", {
      familyName: "Water-Cooled Centrifugal Chiller",
      typeName: "CH-150T",
      category: "mechanical_equipment",
      curves: { chiller_eir_fplr: "chiller_eir_fplr_model" },
    });

    const boilerType = makePartType("pt-boiler", {
      familyName: "Condensing Hot Water Boiler",
      typeName: "BLR-1000MBH",
      category: "mechanical_equipment",
    });

    const towerType = makePartType("pt-tower", {
      familyName: "Induced Draft Cooling Tower",
      typeName: "CT-150T",
      category: "mechanical_equipment",
    });

    const tankType = makePartType("pt-chw-tank", {
      familyName: "Chilled Water Buffer Tank",
      typeName: "CHW-BUF-1000GAL",
      category: "mechanical_equipment",
      sections: [{ id: "tank", name: "Stratified Buffer Tank", role: "buffer_tank", order: 0, params: { tank_volume_m3: 4.2 } }],
    });

    const z0 = zones[0]!;
    const z1 = zones[1]!;

    const model = withAddedElements(withoutExistingHvac(base), [
      makeOrgSchedule("org-sched-hvac", occSchedule),
      makeOrgCurve("org-curve-chiller", "chiller_eir_fplr_model", customChillerEirFplr),
      doasType,
      ahuType,
      vavType,
      chillerType,
      boilerType,
      towerType,
      tankType,
      makePart("eq-doas-1", "pt-doas", levelId, "DOAS-1", { x: 0, y: 0 }),
      makePart("eq-ahu-1", "pt-vav-ahu", levelId, "AHU-1", { x: 2000, y: 0 }),
      makePart("eq-vav-1", "pt-vav-reheat", levelId, "VAV-1", { x: 1000, y: 1000 }, { space_id: z0.spaceId }),
      makePart("eq-vav-2", "pt-vav-reheat", levelId, "VAV-2", { x: 3000, y: 1000 }, { space_id: z1.spaceId }),
      makePart("eq-ch-1", "pt-chiller", levelId, "CH-1", { x: -2000, y: 0 }, { reference_cop: 6.1 }),
      makePart("eq-blr-1", "pt-boiler", levelId, "B-1", { x: -2000, y: 2000 }, { thermal_efficiency: 0.92 }),
      makePart("eq-ct-1", "pt-tower", levelId, "CT-1", { x: -4000, y: 0 }),
      makePart("eq-tank-1", "pt-chw-tank", levelId, "BT-1", { x: -2000, y: -2000 }),
      makeZone("zn-ahu-1", "AHU-1 Thermal Zone", [z0.spaceId, z1.spaceId], "eq-ahu-1"),
      makeMechLink("lnk-doas-ahu", "eq-doas-1", ["eq-ahu-1"], "DOAS-1 preconditions AHU-1"),
      makeMechLink("lnk-ahu-vav", "eq-ahu-1", ["eq-vav-1", "eq-vav-2"], "AHU-1 feeds VAV boxes"),
      makeMechLink("lnk-chw", "eq-ch-1", ["eq-ahu-1", "eq-tank-1"], "CHW plant loop"),
      makeMechLink("lnk-hw", "eq-blr-1", ["eq-ahu-1", "eq-vav-1", "eq-vav-2"], "HW plant loop"),
      makeMechLink("lnk-cw", "eq-ct-1", ["eq-ch-1"], "CW condenser loop"),
    ]);

    const resA = compileHvacTopologyToEpJson(model, zones);
    const resB = compileHvacTopologyToEpJson(model, zones);
    expect(canonicalJson(resA.objects)).toBe(canonicalJson(resB.objects));

    expect(resA.summary.mode).toBe("detailed");
    expect(resA.summary.idealLoadsFallbackZones).toEqual([]);
    expect(resA.summary.simulationControlOverrides).toEqual({
      do_zone_sizing_calculation: "Yes",
      do_system_sizing_calculation: "Yes",
      do_plant_sizing_calculation: "Yes",
    });

    // Two AirLoopHVAC loops: DOAS with ERV + VAV AHU cascaded from DOAS
    expect(Object.keys(resA.objects["AirLoopHVAC"] ?? {}).length).toBe(2);
    const doasSummary = resA.summary.airLoops.find((a) => a.kind === "doas");
    const ahuSummary = resA.summary.airLoops.find((a) => a.kind === "vav_ahu");
    expect(doasSummary?.hasEnergyRecovery).toBe(true);
    expect(ahuSummary?.cascadeFromAirLoop).toBe(doasSummary?.name);
    // A central air loop and outside ventilation are not evidence of an installed economizer.
    const controlTypes = (objects: typeof resA.objects) => Object.values(objects["Controller:OutdoorAir"] ?? {}).map((c) => c.economizer_control_type).sort();
    expect(controlTypes(resA.objects)).toEqual(["NoEconomizer", "NoEconomizer"]);
    const withRating = (economizer?: boolean) => withAddedElements(model, [{
      ...ahuType,
      definition: { ...ahuType.definition, typeValues: { ...ahuType.definition.typeValues, economizer_high_limit_f: 70, ...(economizer === undefined ? {} : { economizer }) } },
    }]);
    expect(controlTypes(compileHvacTopologyToEpJson(withRating(), zones).objects)).toEqual(["NoEconomizer", "NoEconomizer"]);
    const rated = compileHvacTopologyToEpJson(withRating(true), zones);
    expect(controlTypes(rated.objects)).toEqual(["DifferentialDryBulb", "NoEconomizer"]);
    expect(Object.values(rated.objects["Controller:OutdoorAir"] ?? {})).toContainEqual(expect.objectContaining({ economizer_maximum_limit_dry_bulb_temperature: 21.111 }));
    expect(ahuSummary?.coolingCoilType).toBe("Coil:Cooling:Water");
    expect(ahuSummary?.heatingCoilType).toBe("Coil:Heating:Water");
    expect(ahuSummary?.fanType).toBe("Fan:VariableVolume");

    // ERV, DX two-speed (on DOAS), CHW & HW coils, VAV Reheat terminals, and VFD fan coefficients
    expect(Object.keys(resA.objects["HeatExchanger:AirToAir:SensibleAndLatent"] ?? {}).length).toBe(1);
    expect(Object.keys(resA.objects["Coil:Cooling:DX:TwoSpeed"] ?? {}).length).toBe(1);
    expect(Object.keys(resA.objects["Coil:Cooling:Water"] ?? {}).length).toBe(1);
    expect(Object.keys(resA.objects["AirTerminal:SingleDuct:VAV:Reheat"] ?? {}).length).toBe(2);
    const vfdFan = Object.values(resA.objects["Fan:VariableVolume"] ?? {})[0];
    expect(vfdFan?.fan_power_coefficient_1).toBe(0.03);
    expect(vfdFan?.fan_power_coefficient_4).toBe(0.95);

    // Three PlantLoops: CHW (with Chiller + Stratified Buffer Tank), HW (Boiler), CW (CoolingTower)
    expect(Object.keys(resA.objects["PlantLoop"] ?? {}).sort()).toEqual([
      "CHW_PlantLoop",
      "CW_PlantLoop",
      "HW_PlantLoop",
    ]);
    expect(Object.keys(resA.objects["Chiller:Electric:EIR"] ?? {}).length).toBe(1);
    expect(Object.keys(resA.objects["ThermalStorage:ChilledWater:Stratified"] ?? {}).length).toBe(1);
    expect(Object.keys(resA.objects["Boiler:HotWater"] ?? {}).length).toBe(1);
    expect(Object.keys(resA.objects["CoolingTower:SingleSpeed"] ?? {}).length).toBe(1);
    expect(Object.keys(resA.objects["Pump:VariableSpeed"] ?? {}).length).toBe(3);

    // Model-embedded schedule & curve compiled and bound
    expect(resA.summary.compiledScheduleNames).toContain("HVAC_Office_Hours");
    expect(resA.objects["Schedule:Compact"]?.["HVAC_Office_Hours"]).toBeDefined();
    const chiller = Object.values(resA.objects["Chiller:Electric:EIR"] ?? {})[0];
    const eirCurveName = String(
      chiller?.electric_input_to_cooling_output_ratio_function_of_part_load_ratio_curve_name ?? "",
    );
    expect(resA.objects["Curve:Quadratic"]?.[eirCurveName]?.coefficient1_constant).toBe(0.18);

    // Multi-system zone inlet NodeList (DOAS + VAV Reheat)
    expect(resA.objects["NodeList"]?.[`${z0.zoneName}_InletNodeList`]).toBeDefined();
  });

  it("compiles ZoneHVAC FourPipeFanCoil + PTHP and warns on IdealLoads fallback for unserved zones", () => {
    const base = freshShowcase("hvac-zone-units-test");
    const { zones, levelId } = zoneInputsFromShowcase(base, 3);
    expect(zones.length).toBe(3);

    const fcuType = makePartType("pt-fcu", {
      familyName: "Four-Pipe Fan Coil Unit",
      typeName: "FCU-4P-600",
      category: "mechanical_equipment",
    });
    const pthpType = makePartType("pt-pthp", {
      familyName: "Packaged Terminal Heat Pump",
      typeName: "PTHP-12K",
      category: "mechanical_equipment",
    });

    const model = withAddedElements(withoutExistingHvac(base), [
      fcuType,
      pthpType,
      makePart("eq-fcu-1", "pt-fcu", levelId, "FCU-1", { x: 0, y: 0 }, { space_id: zones[0]!.spaceId }),
      makePart("eq-pthp-1", "pt-pthp", levelId, "PTHP-1", { x: 1000, y: 0 }, { space_id: zones[1]!.spaceId }),
    ]);

    const res = compileHvacTopologyToEpJson(model, zones);
    expect(res.summary.mode).toBe("hybrid");
    expect(res.summary.idealLoadsFallbackZones).toEqual([zones[2]!.zoneName]);
    expect(Object.keys(res.objects["ZoneHVAC:FourPipeFanCoil"] ?? {}).length).toBe(1);
    expect(Object.keys(res.objects["ZoneHVAC:PackagedTerminalHeatPump"] ?? {}).length).toBe(1);
    expect(Object.keys(res.objects["ZoneHVAC:IdealLoadsAirSystem"] ?? {}).length).toBe(1);
    // Synthesized CHW/HW loops for FCU coils + IdealLoads fallback warning
    expect(res.objects["PlantLoop"]?.["CHW_PlantLoop"]).toBeDefined();
    expect(res.objects["PlantLoop"]?.["HW_PlantLoop"]).toBeDefined();
    expect(res.warnings.some((w) => w.includes(zones[2]!.zoneName) && w.includes("IdealLoads"))).toBe(true);
  });

  it("maps each unit to the zone it serves, not the room it sits in, and reports a unit it can't map", () => {
    const base = freshShowcase("hvac-zone-mapping-test");
    const { zones, levelId } = zoneInputsFromShowcase(base, 2);
    const [living, bedroom] = [zones[0]!, zones[1]!];
    const supplyAir = [{ id: "sa", label: "Supply", domain: "duct" as const, systemKind: "supply_air", position: [0, 0, 0] as [number, number, number], direction: [0, 0, 1] as [number, number, number], shape: "round" as const, diameter: 254 }];

    const model = withAddedElements(withoutExistingHvac(base), [
      // A ducted split air handler whose name reads as a heat pump; it sits in the bedroom closet.
      makePartType("pt-ducted-split", { familyName: "Split system heat pump, ducted air handler", typeName: "2 ton", category: "mechanical_equipment", connectors: supplyAir }),
      makePartType("pt-diffuser", { familyName: "Supply diffuser", typeName: "10 in", category: "air_terminal" }),
      // A vertical packaged unit: no recognisable words, so its heating comes from its data.
      makePartType("pt-vpak", { familyName: "Vertical packaged unit", typeName: "VPAK 1.5 ton", category: "mechanical_equipment", typeValues: { heating_type: "heat_pump" } }),
      // A second ducted air handler with nothing connected to it.
      makePartType("pt-ahu", { familyName: "Air handler", typeName: "1 ton", category: "mechanical_equipment", connectors: supplyAir }),
      makePart("eq-ahu-1", "pt-ducted-split", levelId, "AHU-1", { x: 0, y: 0 }, { space_id: bedroom.spaceId }),
      makePart("eq-sd-1", "pt-diffuser", levelId, "SD-1", { x: 0, y: 0 }, { space_id: living.spaceId }),
      makePart("eq-sd-2", "pt-diffuser", levelId, "SD-2", { x: 0, y: 0 }, { space_id: living.spaceId }),
      makeMechLink("link-ahu-1", "eq-ahu-1", ["eq-sd-1", "eq-sd-2"], "AHU-1 supply"),
      makePart("eq-vpak-1", "pt-vpak", levelId, "VPAK-1", { x: 0, y: 0 }, { space_id: bedroom.spaceId }),
      makePart("eq-ahu-2", "pt-ahu", levelId, "AHU-2", { x: 0, y: 0 }),
    ]);

    const res = compileHvacTopologyToEpJson(model, zones);
    const byMark = Object.fromEntries(res.summary.equipment.map((e) => [e.equipmentMark, e]));
    expect(byMark["AHU-1"]).toMatchObject({ kind: "ahu", zoneNames: [living.zoneName], mappedBy: "served", systemObject: "AirLoopHVAC:UnitarySystem" });
    expect(byMark["VPAK-1"]).toMatchObject({ kind: "pthp", zoneNames: [bedroom.zoneName], mappedBy: "location" });
    expect(byMark["AHU-2"]).toMatchObject({ kind: "ahu", zoneNames: [] });
    expect(byMark["AHU-2"]?.unmapped).toContain("mechanical.connectDiffusers");
    expect(res.warnings.some((w) => w.startsWith("1 HVAC unit is not in the simulation (air handler AHU-2)"))).toBe(true);

    // The air handler is only in the living room; the bedroom gets the VPAK, not the air handler as well.
    const equip = res.summary.zoneEquipments;
    expect(equip.find((z) => z.zoneName === living.zoneName)).toMatchObject({ equipmentMark: "AHU-1" });
    expect(equip.find((z) => z.zoneName === bedroom.zoneName)).toMatchObject({ equipmentMark: "VPAK-1" });
    // The ducted split is an air loop, not a packaged terminal unit; only the VPAK is a PTHP.
    expect(Object.keys(res.objects["ZoneHVAC:PackagedTerminalHeatPump"] ?? {})).toEqual([`PTHP_VPAK-1_${bedroom.zoneName}`]);
    expect(Object.keys(res.objects["AirLoopHVAC"] ?? {})).toEqual(["AHU_AHU-1"]);
    expect(res.summary.idealLoadsFallbackZones).toEqual([]);
  });

  it("retains service evidence across level filters and discloses independently autosized zone units", () => {
    const base = freshShowcase("hvac-scoped-service");
    const { zones, levelId } = zoneInputsFromShowcase(base, 2);
    const [local, remote] = [zones[0]!, zones[1]!];
    const scope = { levelId };
    const withUnit = (family: string, links: readonly BimElement[], level = levelId) => withAddedElements(withoutExistingHvac(base), [
      makePartType("pt-test", { familyName: family, typeName: "Synthetic", category: "mechanical_equipment", typeValues: { heating_type: "electric_resistance" } }),
      makePart("eq-test", "pt-test", level, "UNIT-1", { x: 0, y: 0 }, { space_id: local.spaceId }),
      ...links,
    ]);
    const both = makeZone("z-both", "Both", [local.spaceId, remote.spaceId], "eq-test");
    const outside = makeZone("z-away", "Outside", [remote.spaceId], "eq-test");
    for (const family of ["Packaged terminal unit", "Fan coil", "Air handler"]) {
      const model = withUnit(family, [both]);
      const full = compileHvacTopologyToEpJson(model, zones);
      expect(full.summary.equipment).toHaveLength(1);
      expect(full.summary.equipment[0]).toMatchObject({ zoneNames: [local.zoneName, remote.zoneName].sort(), mappedBy: "served" });
      expect(full.warnings.some((w) => w.includes("independently autosized"))).toBe(family !== "Air handler");
      if (family === "Packaged terminal unit") {
        // Electric resistance heat: a PTAC with an electric coil in each zone, never a heat pump.
        expect(Object.keys(full.objects["ZoneHVAC:PackagedTerminalAirConditioner"] ?? {})).toHaveLength(2);
        expect(full.objects["ZoneHVAC:PackagedTerminalHeatPump"]).toBeUndefined();
        expect(full.summary.equipment[0]).toMatchObject({ kind: "ptac", heating: { type: "electric_resistance" } });
      }
      const partial = compileHvacTopologyToEpJson(model, [local], {}, scope);
      expect(partial.summary.equipment[0]).toMatchObject({ zoneNames: [local.zoneName], mappedBy: "served" });
      expect(partial.warnings.some((w) => w.includes("independently autosized"))).toBe(false);
      const omitted = compileHvacTopologyToEpJson(withUnit(family, [outside]), [local], {}, scope);
      expect(omitted.summary.equipment[0]).toMatchObject({ zoneNames: [], unmapped: expect.stringContaining("no thermal zone in this export") });
      expect(omitted.summary.idealLoadsFallbackZones).toEqual([local.zoneName]);
    }
    for (const target of [remote.spaceId, "missing-target"]) {
      const linked = withUnit("VPAK", [makeMechLink("link", "eq-test", [target], "Supply")]);
      expect(compileHvacTopologyToEpJson(linked, [local], {}, scope).summary.equipment[0]?.unmapped).toContain("no thermal zone in this export");
    }
    const offLevel = withUnit("Air handler", [], asElementId("another-level"));
    expect(compileHvacTopologyToEpJson(offLevel, [local], {}, scope).summary.equipment).toEqual([]);
  });

  it("reports a unit placed in a room an air handler already serves instead of dropping it", () => {
    const base = freshShowcase("hvac-zone-mapping-stacked");
    const { zones, levelId } = zoneInputsFromShowcase(base, 2);
    const [living] = [zones[0]!];
    const model = withAddedElements(withoutExistingHvac(base), [
      makePartType("pt-ahu", { familyName: "Air handler", typeName: "2 ton", category: "mechanical_equipment", typeValues: { heating_type: "gas" } }),
      // Its heating is not stated either; where it sits is reported first.
      makePartType("pt-vpak", { familyName: "Vertical packaged unit", typeName: "VPAK 1.5 ton", category: "mechanical_equipment" }),
      makePart("eq-ahu-1", "pt-ahu", levelId, "AHU-1", { x: 0, y: 0 }),
      makePart("eq-vpak-1", "pt-vpak", levelId, "VPAK-1", { x: 0, y: 0 }, { space_id: living.spaceId }),
      makeZone("zone-living", "Living", [living.spaceId], "eq-ahu-1"),
    ]);
    const res = compileHvacTopologyToEpJson(model, zones);
    const vpak = res.summary.equipment.find((e) => e.equipmentMark === "VPAK-1");
    expect(vpak).toMatchObject({ zoneNames: [] });
    expect(vpak?.unmapped).toContain("already serves");
    // Scoped to another level, the same unit is out of scope rather than unmapped.
    const scoped = compileHvacTopologyToEpJson(model, zones, {}, { levelId: "some-other-level" as ElementId });
    expect(scoped.summary.equipment.find((e) => e.equipmentMark === "VPAK-1")).toBeUndefined();
  });

  it("compiles a gas/electric RTU as one AirLoopHVAC:UnitarySystem (DX + Fuel + Fan:OnOff) and supports explicit ideal_loads mode", () => {
    const base = freshShowcase("hvac-rtu-test");
    const { zones, levelId } = zoneInputsFromShowcase(base, 2);

    const rtuType = makePartType("pt-rtu", {
      familyName: "Rooftop Unit Gas/Electric",
      typeName: "RTU-10T-Gas",
      category: "mechanical_equipment",
      sections: [
        { id: "dx", name: "DX Cooling", role: "dx_cooling_coil", order: 0 },
        { id: "furnace", name: "Gas Furnace", role: "furnace", order: 1, params: { burner_efficiency: 0.84 } },
        { id: "fan", name: "Supply Fan", role: "supply_fan", order: 2 },
      ],
    });

    // Only this RTU: the Showcase's own units are removed so the loop checked is this one.
    const model = withAddedElements(withoutExistingHvac(base), [
      rtuType,
      makePart("eq-rtu-1", "pt-rtu", levelId, "RTU-1", { x: 0, y: 0 }),
    ]);

    const detailed = compileHvacTopologyToEpJson(model, zones);
    expect(detailed.summary.airLoops.length).toBe(1);
    expect(detailed.summary.airLoops[0]).toMatchObject({
      equipmentId: "eq-rtu-1",
      coolingCoilType: "Coil:Cooling:DX:SingleSpeed",
      heatingCoilType: "Coil:Heating:Fuel",
      fanType: "Fan:OnOff",
      unitarySystemName: "RTU_RTU-1_UnitarySystem",
    });
    // Its furnace section's burner efficiency is carried; with no capacities in its data, the rest is autosized and says so.
    expect(Object.values(detailed.objects["Coil:Heating:Fuel"] ?? {})[0]).toMatchObject({ fuel_type: "NaturalGas", burner_efficiency: 0.84 });
    expect(detailed.summary.equipment[0]).toMatchObject({ kind: "rtu", heating: { type: "gas" }, sizing: { coolingCapacity: { source: "autosized" }, airflow: { source: "autosized" } } });

    const ideal = compileHvacTopologyToEpJson(model, zones, { mode: "ideal_loads" });
    expect(ideal.summary.mode).toBe("ideal_loads");
    expect(ideal.summary.airLoops).toEqual([]);
    expect(Object.keys(ideal.objects["ZoneHVAC:IdealLoadsAirSystem"] ?? {}).length).toBe(2);
    expect(ideal.summary.simulationControlOverrides.do_system_sizing_calculation).toBe("No");
  });

  it("merges the compiled HVAC topology into the compileModelToEpJson document (auto mode) and keeps every zone equipped", () => {
    const showcase = freshShowcase("hvac-merge-regression");
    const auto = compileModelToEpJson(showcase, { hvacMode: "auto" });
    expect(auto.hvacTopology?.airLoops.length ?? 0).toBeGreaterThanOrEqual(1);
    // Every air loop and plant loop in the summary is a real object in the document.
    for (const loop of auto.hvacTopology?.airLoops ?? []) {
      expect(Object.keys(auto.epJson["AirLoopHVAC"] ?? {})).toContain(loop.name);
    }
    for (const loop of auto.hvacTopology?.plantLoops ?? []) {
      expect(Object.keys(auto.epJson["PlantLoop"] ?? {})).toContain(loop.name);
    }
    const zoneNames = Object.keys(auto.epJson["Zone"] ?? {});
    const connected = new Set(Object.values(auto.epJson["ZoneHVAC:EquipmentConnections"] ?? {}).map((c) => (c as { zone_name: string }).zone_name));
    // A return plenum has no equipment: its air comes and goes on the unit's return path.
    const plenums = Object.values(auto.epJson["AirLoopHVAC:ReturnPlenum"] ?? {}).map((p) => (p as { zone_name: string }).zone_name);
    expect(zoneNames.filter((z) => !connected.has(z))).toEqual(plenums);
    expect(plenums).toEqual(["Zone_PL-1_sp-pl-1"]);
    expect(validateEpJsonDocument(auto.epJson).ok).toBe(true);
    expect(auto.jsonText).toContain("AirLoopHVAC");
  });

  it("verifies valid equipment cut-sheet curves and catches non-monotonic, negative, and missing curves", () => {
    const base = freshShowcase("cut-sheet-test");

    const goodFanCurve: PerformanceCurve = {
      kind: "cubic",
      independentVar: "flow_fraction",
      dependentVar: "power_fraction",
      coefficients: [0.04, 0.09, -0.07, 0.94],
      minX: 0.2,
      maxX: 1.0,
    };
    const goodChillerCapFt: PerformanceCurve = {
      kind: "biquadratic",
      independentVars: ["chw_c", "cw_c"],
      independentUnits: ["degC", "degC"],
      dependentVar: "cap_ratio",
      coefficients: [0.258, 0.039, -0.00022, 0.047, -0.00094, -0.00034],
      minX: 5,
      maxX: 10,
      minY: 24,
      maxY: 35,
    };

    const badPowerCurve: PerformanceCurve = {
      kind: "quadratic",
      independentVar: "plr",
      dependentVar: "power_fraction",
      // Peaks in the middle then drops & goes negative at PLR = 1.0
      coefficients: [0.2, 2.0, -2.5],
      minX: 0.1,
      maxX: 1.0,
    };

    const goodType = makePartType("pt-good-equip", {
      familyName: "Verified Chiller-AHU",
      typeName: "VER-1",
      category: "mechanical_equipment",
      curves: { cap_ft: "model_cap_ft" },
      sections: [
        {
          id: "fan",
          name: "VFD Supply Fan",
          role: "supply_fan",
          order: 0,
          curves: { power_fraction: goodFanCurve },
        },
      ],
    });

    const badType = makePartType("pt-bad-equip", {
      familyName: "Bad Curve Unit",
      typeName: "BAD-1",
      category: "mechanical_equipment",
      curves: { eir_fplr: "missing_org_key" },
      sections: [
        {
          id: "fan",
          name: "Broken Power Curve Fan",
          role: "supply_fan",
          order: 0,
          curves: { power_fraction: badPowerCurve },
        },
      ],
    });

    const model = withAddedElements(base, [
      makeOrgCurve("org-good-cap", "model_cap_ft", goodChillerCapFt),
      goodType,
      badType,
    ]);

    const okResult = verifyEquipmentCutSheet(model, "pt-good-equip", {
      power_fraction: [
        { label: "50pct_flow", input: 0.5, expectedValue: 0.185, tolerance: 0.02 },
        { label: "100pct_flow", input: 1.0, expectedValue: 1.0, tolerance: 0.01 },
      ],
    });
    expect(okResult.ok).toBe(true);
    expect(okResult.curvesEvaluated).toBe(2);
    expect(okResult.issues.filter((i) => i.severity === "error")).toEqual([]);

    const badResult = verifyEquipmentCutSheet(model, "pt-bad-equip");
    expect(badResult.ok).toBe(false);
    expect(badResult.issues.some((i) => i.code === "missing_curve_reference")).toBe(true);
    expect(badResult.issues.some((i) => i.code === "negative_physical_output")).toBe(true);
    expect(badResult.issues.some((i) => i.code === "non_monotonic_power_curve")).toBe(true);
  });
});

// ---------------------------------------------------------------- Track B1: Weather catalog, annual runs & scenarios

describe("@permitzip/bim-pack-thermal Track B1: offline 8,760-hr EPW catalog, annual parser & live scenario engine", () => {
  it("synthesizes deterministic 8,760-hour EPW files for all 8 ASHRAE starter climate zones and parses EPW headers", async () => {
    expect(BUILT_IN_WEATHER_STATIONS.map((s) => s.climateZone)).toEqual([
      "1A",
      "2A",
      "3B",
      "3C",
      "4A",
      "4C",
      "5A",
      "6A",
    ]);

    const nyA = synthesizeClimateZoneEpw("4A");
    const nyB = synthesizeClimateZoneEpw("tmyx:4A:new_york");
    expect(nyA.digest).toBe(nyB.digest);
    expect(nyA.digest.startsWith("sha256:")).toBe(true);

    const parsed = parseEpwHeader(nyA.epwText);
    expect(parsed.valid).toBe(true);
    expect(parsed.errors).toEqual([]);
    expect(parsed.city).toBe("New York");
    expect(parsed.wmoStation).toBe("725030");
    expect(parsed.dataRowCount).toBe(8760);
    expect(parsed.groundTemperaturesC?.length).toBe(12);

    // Check hourly data row structure & physical invariants (dewPoint <= dryBulb, RH in [1,100], solar peak vs night)
    const lines = nyA.epwText.trim().split("\n");
    expect(lines.length).toBe(8 + 8760);
    const janMidnight = lines[8]!.split(",");
    const julyNoon = lines[8 + 200 * 24 + 12]!.split(",");
    expect(janMidnight.length).toBe(35);
    expect(julyNoon.length).toBe(35);
    expect(Number(janMidnight[7])).toBeLessThanOrEqual(Number(janMidnight[6])); // dp <= db
    expect(Number(janMidnight[13])).toBe(0); // midnight GHI = 0
    expect(Number(julyNoon[13])).toBeGreaterThan(400); // July midday GHI > 400 Wh/m²
    expect(Number(julyNoon[6])).toBeGreaterThan(Number(janMidnight[6])); // summer warmer than winter

    // Resolver supports ref, climate zone, WMO id, city, custom overrides, and returns null for unknown
    const resolver = createDefaultWeatherAssetResolver({
      "custom:site": nyA.epwText,
    });
    const available = await resolver.listAvailable!();
    expect(available.length).toBe(9);
    expect((await resolver.resolve("6A"))?.stationMeta?.city).toBe("Minneapolis");
    expect((await resolver.resolve("722020"))?.stationMeta?.city).toBe("Miami");
    expect((await resolver.resolve("custom:site"))?.digest).toBe(nyA.digest);
    expect(await resolver.resolve("nonexistent:station")).toBeNull();
  });

  it("applies annual RunPeriod, Site:Location, SummaryReports, and monthly Output:Meter without mutating base epJSON", () => {
    const model = freshShowcase("annual-runperiod-test");
    const compiled = compileModelToEpJson(model);
    const beforeSnapshot = canonicalJson(compiled.epJson);
    const weather = synthesizeClimateZoneEpw("5A");

    const annual = applyAnnualRunPeriodToEpJson(compiled.epJson, { weather });

    // Input epJSON stays strictly immutable
    expect(canonicalJson(compiled.epJson)).toBe(beforeSnapshot);
    expect(annual.locationApplied).toBe(true);
    expect(annual.epwDigest).toBe(weather.digest);
    expect(annual.epJsonDigest.startsWith("sha256:")).toBe(true);

    const doc = annual.epJson as Record<string, Record<string, Record<string, unknown>>>;
    expect(doc.RunPeriod?.Annual).toMatchObject({
      begin_month: 1,
      begin_day_of_month: 1,
      end_month: 12,
      end_day_of_month: 31,
    });
    expect(doc.SimulationControl?.["SimulationControl 1"]?.run_simulation_for_weather_file_run_periods).toBe("Yes");
    expect(doc["Site:Location"]?.["Chicago, IL"]?.latitude).toBeCloseTo(41.98, 2);
    expect(Object.keys(doc["Output:Meter"] ?? {}).length).toBeGreaterThanOrEqual(8);

    const check = validateEpJsonDocument(annual.epJson);
    expect(check.ok).toBe(true);
    expect(check.errors).toEqual([]);
  });

  it("parses EnergyPlus annual tabular CSV + meter CSV and structured JSON into AnnualEnergyReport", () => {
    const tabularCsv = [
      "REPORT:,Annual Building Utility Performance Summary",
      "Site and Source Energy",
      ",Metric,Total Energy [GJ],Energy Per Total Building Area [MJ/m2]",
      ",Total Site Energy,360.00,360.00",
      "End Uses",
      ",End Use,Electricity [GJ],Natural Gas [GJ],Water [m3]",
      ",Heating,0.00,108.00,0.00",
      ",Cooling,72.00,0.00,0.00",
      ",Interior Lighting,54.00,0.00,0.00",
      ",Interior Equipment,72.00,0.00,0.00",
      ",Fans,36.00,0.00,0.00",
      ",Pumps,18.00,0.00,0.00",
      ",Total End Uses,252.00,108.00,0.00",
      "Comfort and Setpoint Not Met Summary",
      ",Metric,Facility [Hours]",
      ",Time Setpoint Not Met During Occupied Heating,12.5",
      ",Time Setpoint Not Met During Occupied Cooling,8.0",
    ].join("\n");

    const meterCsv = [
      "Date/Time,Electricity:Facility [J](Monthly),NaturalGas:Facility [J](Monthly)",
      "January,21600000000,72000000000",
      "February,18000000000,54000000000",
      "March,18000000000,36000000000",
      "April,18000000000,18000000000",
      "May,21600000000,0",
      "June,25200000000,0",
      "July,28800000000,0",
      "August,28800000000,0",
      "September,21600000000,0",
      "October,18000000000,18000000000",
      "November,18000000000,36000000000",
      "December,21600000000,72000000000",
    ].join("\n");

    const report = parseAnnualEnergyResults({ tabularCsv, meterCsv }, 1000, {
      electricityRateUsdPerKwh: 0.15,
      gasRateUsdPerTherm: 1.465,
    });

    expect(report.source).toBe("energyplus_csv");
    expect(report.totalSiteKwh).toBeCloseTo(100_000, 0); // 360 GJ = 100,000 kWh
    expect(report.siteEuiKwhPerM2Yr).toBeCloseTo(100, 0);
    expect(report.siteEuiKbtuPerFt2Yr).toBeCloseTo(31.7, 1);
    expect(report.unmetHeatingHours).toBe(12.5);
    expect(report.unmetCoolingHours).toBe(8.0);
    expect(report.endUses.heatingKwh).toBeCloseTo(30_000, 0);
    expect(report.endUses.coolingKwh).toBeCloseTo(20_000, 0);
    expect(report.endUses.lightingKwh).toBeCloseTo(15_000, 0);
    expect(report.endUses.electricityTotalKwh).toBeCloseTo(70_000, 0);
    expect(report.endUses.fuelTotalKwh).toBeCloseTo(30_000, 0);
    expect(report.monthlyKwh.length).toBe(12);
    expect(report.monthlyKwh[0]).toBeCloseTo(26_000, 0); // 6,000 elec + 20,000 gas
    expect(report.estimatedAnnualEnergyCostUsd).toBeGreaterThan(10_000);

    // Structured JSON parsing
    const fromJson = parseAnnualEnergyResults(
      {
        totalSiteKwh: 50_000,
        unmetHeatingHours: 2,
        unmetCoolingHours: 1,
        peakDemandKw: 42.5,
        endUses: { heatingKwh: 15_000, coolingKwh: 15_000, lightingKwh: 10_000, equipmentKwh: 10_000 },
      },
      500,
    );
    expect(fromJson.source).toBe("energyplus_json");
    expect(fromJson.peakDemandKw).toBe(42.5);
    expect(fromJson.siteEuiKwhPerM2Yr).toBeCloseTo(100, 1);
  });

  it("compares live ScenarioOverlay options purely and emits undoable batch_edits commands that apply cleanly", () => {
    const model = freshShowcase("scenario-compare-test");
    const baseSnapshot = canonicalJson(model.elements);

    const highPerfOverlay: ScenarioOverlay = {
      scenario: {
        id: "opt-high-perf-envelope",
        label: "High-Performance Glazing + LED Retrofit",
        kind: "alternative",
      },
      selectors: [
        {
          where: { kind: "opening" },
          values: {
            "architecture.thermal_transmittance": 1.35,
            "architecture.shgc": 0.24,
          },
        },
        {
          where: { kind: "space" },
          values: {
            "mechanical.lighting_w_per_m2": 5.0,
          },
        },
      ],
    };

    const comparison = compareScenarios(model, [highPerfOverlay], {
      scenarioCapexUsd: { "opt-high-perf-envelope": 25_000 },
    });

    // Pure: base model was never mutated
    expect(canonicalJson(model.elements)).toBe(baseSnapshot);

    expect(comparison.scenarios.length).toBe(1);
    const opt = comparison.scenarios[0]!;
    expect(opt.changedElementIds.length).toBeGreaterThan(0);
    expect(opt.envelopeUaWPerK).toBeLessThan(comparison.baseline.envelopeUaWPerK);
    expect(opt.peakCoolingW).toBeLessThan(comparison.baseline.peakCoolingW);
    expect(opt.annualEnergy.siteEuiKbtuPerFt2Yr).toBeLessThan(comparison.baseline.annualEnergy.siteEuiKbtuPerFt2Yr);
    expect(opt.annualEnergyCostSavingsUsd).toBeGreaterThan(0);
    expect(opt.incrementalCapexUsd).toBe(25_000);
    expect(opt.simplePaybackYears).not.toBeNull();
    expect(comparison.rankedByEui[0]).toBe("opt-high-perf-envelope");

    // Precomputed worker AnnualEnergyReport override path
    const workerOverride = parseAnnualEnergyResults({ totalSiteKwh: 12_000, peakDemandKw: 14 }, comparison.baseline.conditionedAreaM2);
    const withWorker = compareScenarios(model, [highPerfOverlay], {
      annualReportsByScenarioId: { "opt-high-perf-envelope": workerOverride },
    });
    expect(withWorker.scenarios[0]?.annualEnergy.totalSiteKwh).toBe(12_000);
    expect(withWorker.scenarios[0]?.annualEnergy.source).toBe("energyplus_json");

    // Build & execute undoable batch_edits commands directly onto the live model
    const cmds = buildApplyScenarioCommands(model, highPerfOverlay);
    expect(cmds.length).toBe(1);
    expect(cmds[0]?.type).toBe("batch_edits");

    const applied = withUpgradePolicy(() => true, () => executeCommand(model, cmds[0]!));
    expect(applied.ok).toBe(true);
    if (applied.ok) {
      // Re-running buildApplyScenarioCommands on the updated model emits zero commands (idempotent)
      const second = buildApplyScenarioCommands(applied.model, highPerfOverlay);
      expect(second).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------- HVAC as a mechanical engineer models it

type EpObjects = Readonly<Record<string, Readonly<Record<string, Record<string, unknown>>>>>;
const one = (objects: EpObjects, type: string): [string, Record<string, unknown>] => {
  const entries = Object.entries(objects[type] ?? {});
  expect(entries).toHaveLength(1);
  return entries[0]!;
};
const str = (o: Record<string, unknown> | undefined, key: string): string => String(o?.[key] ?? "");
const BTUH = 0.29307107;
const CFM = 0.00047194745;

/**
 * Walks an air loop from its supply inlet to its zones and back: every
 * component's inlet is the node before it, the unitary system's fan and coils
 * chain inside it, the splitter feeds exactly the terminals, each terminal is
 * its zone's inlet, and the mixer takes exactly the zones' return nodes.
 */
function expectConnectedAirLoop(objects: EpObjects, loopName: string): { terminals: Record<string, unknown>[]; zones: string[] } {
  const loop = objects["AirLoopHVAC"]?.[loopName];
  expect(loop).toBeDefined();
  const branchName = (objects["BranchList"]?.[str(loop, "branch_list_name")]?.branches as { branch_name: string }[])[0]!.branch_name;
  const comps = objects["Branch"]?.[branchName]?.components as Record<string, string>[];
  expect(comps[0]!.component_inlet_node_name).toBe(str(loop, "supply_side_inlet_node_name"));
  for (let i = 1; i < comps.length; i++) expect(comps[i]!.component_inlet_node_name).toBe(comps[i - 1]!.component_outlet_node_name);
  expect(comps[comps.length - 1]!.component_outlet_node_name).toBe(str(loop, "supply_side_outlet_node_names"));

  const usComp = comps.find((c) => c.component_object_type === "AirLoopHVAC:UnitarySystem");
  if (usComp) {
    const us = objects["AirLoopHVAC:UnitarySystem"]![usComp.component_name!]!;
    expect(str(us, "air_inlet_node_name")).toBe(usComp.component_inlet_node_name);
    expect(str(us, "air_outlet_node_name")).toBe(usComp.component_outlet_node_name);
    // Cooling coil, heating coil, supplemental heat; the fan is before them, or after the main heater when draw-through.
    const fan = objects[str(us, "supply_fan_object_type")]?.[str(us, "supply_fan_name")];
    const drawThrough = us.fan_placement === "DrawThrough";
    const chain = [
      ...(drawThrough ? [] : [fan]),
      objects[str(us, "cooling_coil_object_type")]?.[str(us, "cooling_coil_name")],
      ...(us.heating_coil_name ? [objects[str(us, "heating_coil_object_type")]?.[str(us, "heating_coil_name")]] : []),
      ...(drawThrough ? [fan] : []),
      ...(us.supplemental_heating_coil_name ? [objects[str(us, "supplemental_heating_coil_object_type")]?.[str(us, "supplemental_heating_coil_name")]] : []),
    ];
    for (const c of chain) expect(c).toBeDefined();
    // Coil:Cooling:DX names its air nodes for the evaporator.
    const node = (c: (typeof chain)[number], side: "inlet" | "outlet") => str(c, `air_${side}_node_name`) || str(c, `evaporator_${side}_node_name`);
    expect(node(chain[0], "inlet")).toBe(str(us, "air_inlet_node_name"));
    for (let i = 1; i < chain.length; i++) expect(node(chain[i], "inlet")).toBe(node(chain[i - 1], "outlet"));
    expect(node(chain[chain.length - 1], "outlet")).toBe(str(us, "air_outlet_node_name"));
  }

  const demandIn = str(loop, "demand_side_inlet_node_names");
  const splitter = Object.values(objects["AirLoopHVAC:ZoneSplitter"] ?? {}).find((s) => s.inlet_node_name === demandIn);
  const mixer = Object.values(objects["AirLoopHVAC:ZoneMixer"] ?? {}).find((m) => m.outlet_node_name === str(loop, "demand_side_outlet_node_name"));
  expect(splitter).toBeDefined();
  expect(mixer).toBeDefined();
  const termIns = (splitter!.nodes as { outlet_node_name: string }[]).map((n) => n.outlet_node_name);
  const terminals = termIns.map((inNode) => {
    const found = Object.values(objects["AirTerminal:SingleDuct:ConstantVolume:NoReheat"] ?? {}).filter((t) => t.air_inlet_node_name === inNode);
    expect(found).toHaveLength(1);
    return found[0]!;
  });
  const conns = Object.values(objects["ZoneHVAC:EquipmentConnections"] ?? {});
  const zones = terminals.map((t) => {
    const conn = conns.find((c) => c.zone_air_inlet_node_or_nodelist_name === t.air_outlet_node_name);
    expect(conn).toBeDefined();
    const adu = Object.entries(objects["ZoneHVAC:AirDistributionUnit"] ?? {}).find(([, a]) => a.air_distribution_unit_outlet_node_name === t.air_outlet_node_name);
    expect(adu).toBeDefined();
    const list = objects["ZoneHVAC:EquipmentList"]?.[str(conn, "zone_conditioning_equipment_list_name")]?.equipment as { zone_equipment_name: string }[];
    expect(list.map((e) => e.zone_equipment_name)).toContain(adu![0]);
    return str(conn, "zone_name");
  });
  const returns = zones.map((z) => str(conns.find((c) => c.zone_name === z), "zone_return_air_node_or_nodelist_name"));
  expect((mixer!.nodes as { inlet_node_name: string }[]).map((n) => n.inlet_node_name).sort()).toEqual(returns.sort());
  return { terminals, zones };
}

describe("@permitzip/bim-pack-thermal HVAC systems from product data", () => {
  const supplyAir = [{ id: "sa", label: "Supply", domain: "duct" as const, systemKind: "supply_air", position: [0, 0, 0] as [number, number, number], direction: [0, 0, 1] as [number, number, number], shape: "round" as const, diameter: 254 }];
  const neck = [{ ...supplyAir[0]!, id: "neck", flowDirection: "in" as const }];

  it("models a ducted split heat pump serving two rooms as ONE air loop: one UnitarySystem, one fan, a terminal per zone, hard-sized from its ratings", () => {
    const base = freshShowcase("hvac-unitary-split");
    const { zones: found, levelId } = zoneInputsFromShowcase(base, 2);
    const [living, bedroom] = [{ ...found[0]!, floorAreaM2: 30 }, { ...found[1]!, floorAreaM2: 20 }];
    const model = withAddedElements(withoutExistingHvac(base), [
      makePartType("pt-split", {
        familyName: "Air handler, ducted split heat pump",
        typeName: "2 ton",
        category: "mechanical_equipment",
        connectors: supplyAir,
        typeValues: { heating_type: "heat_pump", cooling_capacity_btuh: 24000, heating_capacity_btuh: 23600, supplemental_heat_kw: 5, supply_airflow_cfm: 800, seer2: 15.2, hspf2: 7.8 },
      }),
      makePartType("pt-diffuser", { familyName: "Supply diffuser", typeName: "10 in", category: "air_terminal", connectors: neck }),
      makePart("eq-ahu-1", "pt-split", levelId, "AHU-1", { x: 0, y: 0 }, { space_id: bedroom.spaceId }),
      makePart("eq-sd-1", "pt-diffuser", levelId, "SD-1", { x: 0, y: 0 }, { space_id: living.spaceId, airflow: 600 }),
      makePart("eq-sd-2", "pt-diffuser", levelId, "SD-2", { x: 0, y: 0 }, { space_id: bedroom.spaceId, airflow: 200 }),
      makeMechLink("link-ahu-1", "eq-ahu-1", ["eq-sd-1", "eq-sd-2"], "AHU-1 supply"),
    ]);
    const res = compileHvacTopologyToEpJson(model, [living, bedroom]);
    const objects = res.objects as EpObjects;

    // One loop, one unitary system, one fan; no packaged terminal unit and no per-zone copy.
    const [loopName] = one(objects, "AirLoopHVAC");
    const [, us] = one(objects, "AirLoopHVAC:UnitarySystem");
    one(objects, "Fan:OnOff");
    expect(objects["ZoneHVAC:PackagedTerminalHeatPump"]).toBeUndefined();
    const { terminals, zones } = expectConnectedAirLoop(objects, loopName);
    expect(zones.sort()).toEqual([living.zoneName, bedroom.zoneName].sort());

    // Coils match the equipment: DX cooling, DX heat pump heating, electric supplemental heat.
    expect(us).toMatchObject({
      control_type: "Load",
      controlling_zone_or_thermostat_location: living.zoneName,
      cooling_coil_object_type: "Coil:Cooling:DX:SingleSpeed",
      heating_coil_object_type: "Coil:Heating:DX:SingleSpeed",
      supplemental_heating_coil_object_type: "Coil:Heating:Electric",
      cooling_supply_air_flow_rate: Math.round(800 * CFM * 1e5) / 1e5,
    });
    // Hard-sized: 24,000 Btu/h net plus the fan's heat is the gross DX rating; the airflow and 5 kW are as rated.
    const [, cool] = one(objects, "Coil:Cooling:DX:SingleSpeed");
    const gross = Number(cool.gross_rated_total_cooling_capacity);
    expect(gross).toBeGreaterThan(24000 * BTUH);
    expect(gross).toBeLessThan(24000 * BTUH * 1.1);
    expect(cool.rated_air_flow_rate).toBeCloseTo(800 * CFM, 4);
    expect(Number(cool.gross_rated_cooling_cop)).toBeGreaterThan(3.5);
    const [, heat] = one(objects, "Coil:Heating:DX:SingleSpeed");
    expect(Number(heat.gross_rated_heating_capacity)).toBeLessThan(23600 * BTUH);
    expect(Object.values(objects["Coil:Heating:Electric"] ?? {}).map((c) => c.nominal_capacity)).toEqual([5000]);
    // Each terminal carries its room's diffuser airflow.
    expect(terminals.map((t) => Math.round(Number(t.maximum_air_flow_rate) / CFM)).sort((a, b) => a - b)).toEqual([200, 600]);

    const row = res.summary.equipment.find((e) => e.equipmentMark === "AHU-1");
    expect(row).toMatchObject({
      kind: "ahu",
      systemObject: "AirLoopHVAC:UnitarySystem",
      airLoopName: loopName,
      controlZone: living.zoneName,
      controlZoneBasis: "largest_floor_area",
      heating: { type: "heat_pump", from: "heating_type parameter" },
      sizing: {
        coolingCapacity: { source: "product_data" },
        heatingCapacity: { source: "product_data" },
        airflow: { source: "product_data" },
        coolingEfficiency: { source: "product_data", detail: expect.stringContaining("SEER2 15.2") },
        heatingEfficiency: { source: "product_data", detail: expect.stringContaining("HSPF2 7.8") },
      },
      outdoorAir: expect.stringMatching(/^not modelled/),
    });
    expect(row?.terminals?.map((t) => t.airflow.source)).toEqual(["design_data", "design_data"]);
  });

  it("checks DX inputs before emitting either kind of unit, including when coil airflow would autosize", () => {
    const base = freshShowcase("hvac-dx-rating-checks");
    const { zones, levelId } = zoneInputsFromShowcase(base, 1);
    const z = zones[0]!;
    const compile = (familyName: string, values: Record<string, number>) => {
      const model = withAddedElements(withoutExistingHvac(base), [
        makePartType("pt-dx", { familyName, typeName: "Rated DX", category: "mechanical_equipment", typeValues: {
          heating_type: "electric_resistance", cooling_capacity_btuh: 24000, supply_airflow_cfm: 800, ...values,
        } }),
        makePart("eq-dx", "pt-dx", levelId, "DX-1", { x: 0, y: 0 }),
        makeZone("z-dx", "Served", [z.spaceId], "eq-dx"),
      ]);
      return compileHvacTopologyToEpJson(model, zones);
    };
    for (const family of ["Air handler", "Packaged terminal unit"]) {
      // Applying the quadratic to SEER2 60 would write a negative COP.
      const invalid = compile(family, { seer2: 60 });
      expect(invalid.summary.equipment[0]?.unmapped).toContain("invalid cooling COP");
      expect(invalid.objects["Coil:Cooling:DX:SingleSpeed"]).toBeUndefined();
      expect(invalid.summary.idealLoadsFallbackZones).toEqual([z.zoneName]);
      const excess = compile(family, { supply_airflow_cfm: 350, outdoor_cfm: 400 });
      expect(excess.summary.equipment[0]?.unmapped).toContain("outdoor air (400 cfm) exceeds the supply airflow (350 cfm)");
      expect(excess.objects["OutdoorAir:Mixer"]).toBeUndefined();
      const valid = compile(family, { outdoor_cfm: 800, seer2: 15.2 });
      expect(valid.summary.equipment[0]?.zoneNames).toEqual([z.zoneName]);
      expect(Object.keys(valid.objects["OutdoorAir:Mixer"] ?? {})).toHaveLength(1);
    }
    // 600 cfm at 24,000 Btu/h is 300 cfm/ton net, but only 289 after adding 274 W of fan heat.
    expect(compile("Air handler", { supply_airflow_cfm: 600 }).summary.equipment[0]?.sizing?.airflow).toMatchObject({
      source: "autosized", detail: expect.stringContaining("289 cfm/ton at gross cooling capacity"),
    });
  });

  it("keeps outdoor air for a shared PTAC without applying its full rating in each zone", () => {
    const base = freshShowcase("hvac-shared-ptac-oa");
    const { zones, levelId } = zoneInputsFromShowcase(base, 2);
    const model = withAddedElements(withoutExistingHvac(base), [
      makePartType("pt-ptac", {
        familyName: "Packaged terminal unit", typeName: "DX", category: "mechanical_equipment",
        typeValues: { heating_type: "electric_resistance", supply_airflow_cfm: 350, outdoor_cfm: 80 },
      }),
      makePart("eq-ptac", "pt-ptac", levelId, "PTAC-1", { x: 0, y: 0 }),
      makeZone("z-both", "Both", zones.map((z) => z.spaceId), "eq-ptac"),
    ]);
    const res = compileHvacTopologyToEpJson(model, zones);
    const units = Object.values(res.objects["ZoneHVAC:PackagedTerminalAirConditioner"] ?? {});
    expect(units).toHaveLength(2);
    expect(Object.keys(res.objects["OutdoorAir:Mixer"] ?? {})).toHaveLength(2);
    for (const unit of units) expect(unit).toMatchObject({ cooling_outdoor_air_flow_rate: "Autosize", heating_outdoor_air_flow_rate: "Autosize" });
    expect(res.summary.equipment[0]?.outdoorAir).toContain("linked to 2 zones");
  });

  it("refuses a ducted unit or a packaged terminal unit whose heating is unknown, and says how to set it", () => {
    const base = freshShowcase("hvac-heating-unknown");
    const { zones, levelId } = zoneInputsFromShowcase(base, 2);
    const model = withAddedElements(withoutExistingHvac(base), [
      makePartType("pt-ahu", { familyName: "Air handler", typeName: "2 ton", category: "mechanical_equipment", connectors: supplyAir }),
      makePartType("pt-vpak", { familyName: "Vertical packaged unit", typeName: "VPAK", category: "mechanical_equipment" }),
      makePart("eq-ahu-1", "pt-ahu", levelId, "AHU-1", { x: 0, y: 0 }),
      makeZone("zone-0", "Zone 0", [zones[0]!.spaceId], "eq-ahu-1"),
      makePart("eq-vpak-1", "pt-vpak", levelId, "VPAK-1", { x: 0, y: 0 }, { space_id: zones[1]!.spaceId }),
    ]);
    const res = compileHvacTopologyToEpJson(model, zones);
    for (const mark of ["AHU-1", "VPAK-1"]) {
      const row = res.summary.equipment.find((e) => e.equipmentMark === mark);
      expect(row?.zoneNames).toEqual([]);
      expect(row?.unmapped).toMatch(/^heating type unknown: .*heating_type.*PartBuilder\.hvacRatings/);
    }
    expect(res.objects["AirLoopHVAC"]).toBeUndefined();
    expect(res.objects["ZoneHVAC:PackagedTerminalHeatPump"]).toBeUndefined();
    expect(res.objects["ZoneHVAC:PackagedTerminalAirConditioner"]).toBeUndefined();
    // The old blanket heat-pump proxy is gone.
    expect(res.warnings.some((w) => /represented as a heat pump/.test(w))).toBe(false);
  });

  it("models a packaged terminal unit by its stated heating: PTAC with an electric, gas or hot-water coil; PTHP only for a heat pump", () => {
    const base = freshShowcase("hvac-ptac-pthp");
    const { zones, levelId } = zoneInputsFromShowcase(base, 3);
    const model = withAddedElements(withoutExistingHvac(base), [
      makePartType("pt-ptac", { familyName: "Packaged terminal air conditioner", typeName: "12k", category: "mechanical_equipment", typeValues: { heating_type: "electric_resistance", cooling_capacity_btuh: 11800, heating_capacity_btuh: 11942, supply_airflow_cfm: 350, eer: 11.4 } }),
      makePartType("pt-ptac-gas", { familyName: "Packaged terminal unit", typeName: "gas", category: "mechanical_equipment", typeValues: { heating_type: "gas", heating_capacity_btuh: 20000, afue: 80 } }),
      makePartType("pt-vpak", { familyName: "Vertical packaged unit", typeName: "VPAK", category: "mechanical_equipment", typeValues: { heating_type: "heat_pump", cooling_capacity_btuh: 18000, heating_capacity_btuh: 16400, supplemental_heat_kw: 5, supply_airflow_cfm: 600, eer: 11, cop47: 3.3 } }),
      makePart("eq-ptac-1", "pt-ptac", levelId, "PTAC-1", { x: 0, y: 0 }, { space_id: zones[0]!.spaceId }),
      makePart("eq-ptac-2", "pt-ptac-gas", levelId, "PTAC-2", { x: 0, y: 0 }, { space_id: zones[1]!.spaceId }),
      makePart("eq-vpak-1", "pt-vpak", levelId, "VPAK-1", { x: 0, y: 0 }, { space_id: zones[2]!.spaceId }),
    ]);
    const res = compileHvacTopologyToEpJson(model, zones);
    const objects = res.objects as EpObjects;
    const ptacs = objects["ZoneHVAC:PackagedTerminalAirConditioner"] ?? {};
    expect(Object.keys(ptacs).sort()).toEqual([`PTAC_PTAC-1_${zones[0]!.zoneName}`, `PTAC_PTAC-2_${zones[1]!.zoneName}`].sort());
    expect(Object.keys(objects["ZoneHVAC:PackagedTerminalHeatPump"] ?? {})).toEqual([`PTHP_VPAK-1_${zones[2]!.zoneName}`]);

    const elec = ptacs[`PTAC_PTAC-1_${zones[0]!.zoneName}`]!;
    expect(elec.heating_coil_object_type).toBe("Coil:Heating:Electric");
    expect(objects["Coil:Heating:Electric"]?.[str(elec, "heating_coil_name")]?.nominal_capacity).toBeCloseTo(3500, 0);
    const gas = ptacs[`PTAC_PTAC-2_${zones[1]!.zoneName}`]!;
    expect(gas.heating_coil_object_type).toBe("Coil:Heating:Fuel");
    expect(objects["Coil:Heating:Fuel"]?.[str(gas, "heating_coil_name")]).toMatchObject({ fuel_type: "NaturalGas", burner_efficiency: 0.8 });

    // Each unit's coils and fan chain from its zone exhaust node to its zone inlet node, draw-through.
    for (const [type, units] of [["ZoneHVAC:PackagedTerminalAirConditioner", ptacs], ["ZoneHVAC:PackagedTerminalHeatPump", objects["ZoneHVAC:PackagedTerminalHeatPump"] ?? {}]] as const) {
      for (const [, u] of Object.entries(units)) {
        const chain = [
          objects[str(u, "cooling_coil_object_type")]?.[str(u, "cooling_coil_name")],
          objects[str(u, "heating_coil_object_type")]?.[str(u, "heating_coil_name")],
          objects[str(u, "supply_air_fan_object_type")]?.[str(u, "supply_air_fan_name")],
          ...(u.supplemental_heating_coil_name ? [objects[str(u, "supplemental_heating_coil_object_type")]?.[str(u, "supplemental_heating_coil_name")]] : []),
        ];
        expect(str(chain[0], "air_inlet_node_name")).toBe(str(u, "air_inlet_node_name"));
        for (let i = 1; i < chain.length; i++) expect(str(chain[i], "air_inlet_node_name")).toBe(str(chain[i - 1], "air_outlet_node_name"));
        expect(str(chain[chain.length - 1], "air_outlet_node_name")).toBe(str(u, "air_outlet_node_name"));
        const conn = Object.values(objects["ZoneHVAC:EquipmentConnections"] ?? {}).find((c) => c.zone_air_inlet_node_or_nodelist_name === u.air_outlet_node_name);
        expect(conn?.zone_air_exhaust_node_or_nodelist_name).toBe(u.air_inlet_node_name);
        expect(type.startsWith("ZoneHVAC:PackagedTerminal")).toBe(true);
      }
    }

    const byMark = Object.fromEntries(res.summary.equipment.map((e) => [e.equipmentMark, e]));
    expect(byMark["PTAC-1"]).toMatchObject({ kind: "ptac", systemObject: "ZoneHVAC:PackagedTerminalAirConditioner", heating: { type: "electric_resistance" }, sizing: { coolingCapacity: { source: "product_data" }, airflow: { source: "product_data" }, coolingEfficiency: { source: "product_data" } } });
    expect(byMark["PTAC-2"]).toMatchObject({ kind: "ptac", heating: { type: "gas" }, sizing: { coolingCapacity: { source: "autosized" }, airflow: { source: "autosized" } } });
    expect(byMark["VPAK-1"]).toMatchObject({ kind: "pthp", systemObject: "ZoneHVAC:PackagedTerminalHeatPump", heating: { type: "heat_pump" }, sizing: { heatingEfficiency: { source: "product_data", detail: expect.stringContaining("COP47 3.3") } } });
  });

  it("gives a shared RTU's outdoor air to its own Controller:OutdoorAir, with a feeding ERV as its heat exchanger", () => {
    const base = freshShowcase("hvac-unitary-erv");
    const { zones: found, levelId } = zoneInputsFromShowcase(base, 2);
    const zones = found.map((z, i) => ({ ...z, floorAreaM2: 10 + i }));
    const oa = [{ ...supplyAir[0]!, id: "oa", label: "Outdoor air", systemKind: "outdoor_air", flowDirection: "in" as const }];
    const model = withAddedElements(withoutExistingHvac(base), [
      makePartType("pt-rtu", { familyName: "Rooftop unit", typeName: "5 ton gas/electric", category: "mechanical_equipment", connectors: [...supplyAir, ...oa], typeValues: { heating_type: "gas", cooling_capacity_btuh: 60000, supply_airflow_cfm: 2000, outdoor_cfm: 400, heating_mbh: 54, input_mbh: 67, eer2: 11 } }),
      makePartType("pt-erv", { familyName: "Energy recovery ventilator", typeName: "400 cfm", category: "mechanical_equipment", connectors: [{ ...supplyAir[0]!, id: "out", label: "Supply", systemKind: "outdoor_air", flowDirection: "out" as const }], typeValues: { sensible_effectiveness: 0.7, latent_effectiveness: 0.6 } }),
      makePart("eq-rtu-1", "pt-rtu", levelId, "RTU-1", { x: 0, y: 0 }),
      makePart("eq-erv-1", "pt-erv", levelId, "ERV-1", { x: 0, y: 0 }),
      makeMechLink("link-erv", "eq-erv-1", ["eq-rtu-1"], "ERV-1 to RTU-1 outdoor air"),
      makeZone("zone-rtu", "RTU-1 zones", zones.map((z) => z.spaceId), "eq-rtu-1"),
    ]);
    const res = compileHvacTopologyToEpJson(model, zones);
    const objects = res.objects as EpObjects;
    const [loopName] = one(objects, "AirLoopHVAC");
    expectConnectedAirLoop(objects, loopName);
    const [, ctl] = one(objects, "Controller:OutdoorAir");
    expect(ctl.minimum_outdoor_air_flow_rate).toBeCloseTo(400 * CFM, 4);
    expect(ctl.minimum_outdoor_air_schedule_name).toBe("AlwaysOn");
    const [, hx] = one(objects, "HeatExchanger:AirToAir:SensibleAndLatent");
    expect(hx).toMatchObject({ sensible_effectiveness_at_100_heating_air_flow: 0.7, latent_effectiveness_at_100_heating_air_flow: 0.6 });
    // The ERV is folded into the RTU's outdoor-air system, not a second air loop.
    expect(res.summary.airLoops).toMatchObject([{ equipmentId: "eq-rtu-1", hasEnergyRecovery: true }]);
    const row = res.summary.equipment.find((e) => e.equipmentMark === "RTU-1");
    expect(row).toMatchObject({ kind: "rtu", heating: { type: "gas" }, outdoorAir: expect.stringContaining("HeatExchanger:AirToAir:SensibleAndLatent from ERV-1") });
    expect(res.summary.equipment.find((e) => e.equipmentMark === "ERV-1")?.zoneNames.length).toBeGreaterThan(0);
    const [, fuel] = one(objects, "Coil:Heating:Fuel");
    expect(fuel).toMatchObject({ nominal_capacity: expect.closeTo(54000 * BTUH, 0), burner_efficiency: expect.closeTo(54 / 67, 3) });
  });

  describe("legacy economizer declarations on units without sections", () => {
    const declared = (typeValues: PartTypeDefinition["typeValues"], description?: string) => {
      const { definition } = makePartType("pt-legacy", { familyName: "Rooftop unit", typeName: "5 ton", category: "mechanical_equipment", typeValues });
      return readHvacProductData({ def: { ...definition, description }, sections: [], values: {} }).economizer?.value;
    };

    it("accepts installed equipment in descriptions, custom fields and explicit flags", () => {
      expect(declared({}, "Gas heat, factory economizer")).toBe(true);
      expect(declared({ oem_features: "Factory-installed air-side economiser" })).toBe(true);
      expect(declared({ custom_package: "Economizer included" })).toBe(true);
      expect(declared({ sequence_of_operation: "Occupied 68F/74F w/ economizer, CO2 DCV & night setback" })).toBe(true);
      expect(declared({ economizer: true })).toBe(true);
    });

    it("reads the energy-code values: an air economizer runs, a water one or a claimed exception doesn't", () => {
      expect(declared({ economizer: "air" })).toBe(true);
      expect(declared({ economizer: "water" })).toBe(false);
      expect(declared({ economizer: "water" }, "Unit with economizer")).toBe(false);
      expect(declared({ economizer: "none" })).toBe(false);
      expect(declared({ economizer: "none" }, "Unit with economizer")).toBe(false);
      expect(declared({ energy_code_exceptions: "economizer:heat_recovery" })).toBeUndefined();
    });

    it("reads the same effective economizer in the study and simulation for each instance", () => {
      const { definition } = makePartType("pt-choice", {
        familyName: "Rooftop unit", typeName: "5 ton", category: "mechanical_equipment",
        instanceParams: [{ name: "economizer", label: "Economizer", kind: "choice", choices: ["air", "water", "none"], default: "water" }],
      });
      const def = { ...definition, description: "Unit with economizer" };
      const cases: [Record<string, string>, string][] = [
        [{}, "water"], [{ economizer: "none" }, "none"], [{ economizer: "water" }, "water"], [{ economizer: "air" }, "air"],
      ];
      for (const [values, expected] of cases) {
        const input = { def, sections: [], values };
        expect(readEnergyCodeUnitData(input).economizer?.value).toBe(expected);
        expect(readHvacProductData(input).economizer?.value).toBe(expected === "air");
      }
      expect(readHvacProductData({ def: definition, values: { economizer: "air" }, sections: [] }).economizer?.value).toBe(true);
    });

    it("rejects commercial, optional, unrelated and negative text including conflicting fields", () => {
      for (const text of [
        "Economizer price $400", "Economizer available as an option", "Optional factory economizer", "Economizer, optional",
        "Economizer access clearance", "Water-side economizer", "Check economizer trim",
      ]) expect([text, declared({ custom_package: text })]).toEqual([text, undefined]);
      expect(declared({ price: "Factory economizer" })).toBeUndefined();
      for (const text of [
        "No economizer", "Unit without economizer", "Economizer not installed", "Economizer bypass", "Bypassed factory economizer",
        "Economizer disabled", "Gas heat, economizer, not installed", "Gas heat, no economizer",
      ]) expect([text, declared({ custom_package: text })]).toEqual([text, false]);
      expect(declared({ economizer: false }, "Unit with economizer")).toBe(false);
      expect(declared({ controls: "Economizer disabled" }, "Unit with economizer")).toBe(false);
    });

    it("keeps an installation qualifier after a comma with the right accessory", () => {
      for (const text of ["Economizer, not fitted", "R-454B, economiser, not selected, controls", "Economizer, not supplied"]) {
        expect([text, declared({}, text)]).toEqual([text, false]);
      }
      for (const text of ["Economizer, by others", "Economizer, available as an option", "Economizer, future option",
        "Economizer, N/A", "Economizer, optional factory kit", "Economizer, $700"]) {
        expect([text, declared({ package: text })]).toEqual([text, undefined]);
      }
      expect(declared({}, "Cooling only, economizer, no heat")).toBe(true);
      expect(declared({}, "Factory economizer, optional hail guards")).toBe(true);
      expect(declared({ economizer: true }, "Economizer, by others")).toBe(true);
    });

    it("reads an economizer in a list of features, whatever the list says about the other features", () => {
      for (const text of [
        "Medium staged gas heat, R-454B, economizer and controls. Require a project selection for humidity control.",
        "Two-stage unit; economizer, hail guards", "Cooling only, no gas heat, economizer, no powered outlet",
      ]) expect([text, declared({}, text)]).toEqual([text, true]);
    });
  });

  describe("a packaged unit whose part shows its sections", () => {
    const oa = [{ ...supplyAir[0]!, id: "oa", label: "Outdoor air", systemKind: "outdoor_air", flowDirection: "in" as const }];
    const flowLinks = (ids: readonly string[]): PartTypeDefinition["sectionLinks"] =>
      ids.slice(1).map((id, i) => ({ id: `l${i}`, from: { kind: "section" as const, sectionId: ids[i]! }, to: { kind: "section" as const, sectionId: id }, kind: "flow" as const }));
    /** The unit's sections in airflow order. Their names say nothing about what they do. */
    const compiled = (order: readonly string[], heating: Record<string, number | string | boolean>, damper: Readonly<Record<string, string | number | boolean>> = {}, description?: string) => {
      const base = freshShowcase("hvac-unitary-sections");
      const { zones, levelId } = zoneInputsFromShowcase(base, 2);
      const sections = order.map((role, i) => ({ id: `s_${role}`, name: `Section ${i + 1}`, role, order: i, ...(role === "damper" ? { params: { ...damper } } : {}) }));
      const type = makePartType("pt-rtu", {
        familyName: "Rooftop unit", typeName: "5 ton", category: "mechanical_equipment", connectors: [...supplyAir, ...oa], sections, sectionLinks: flowLinks(sections.map((x) => x.id)),
        typeValues: { cooling_capacity_btuh: 60000, supply_airflow_cfm: 2000, outdoor_cfm: 400, eer2: 11, ...heating, ...(description ? { description } : {}) },
      });
      const model = withAddedElements(withoutExistingHvac(base), [type, makePart("eq-rtu-1", "pt-rtu", levelId, "RTU-1", { x: 0, y: 0 }), makeZone("zone-rtu", "RTU-1 zones", zones.map((z) => z.spaceId), "eq-rtu-1")]);
      return compileHvacTopologyToEpJson(model, zones);
    };
    const unit = (order: readonly string[], heating: Record<string, number | string | boolean>, damperControl?: string, description?: string): EpObjects =>
      compiled(order, heating, damperControl ? { control: damperControl } : {}, description).objects as EpObjects;
    const blowThrough = ["intake", "damper", "mixing_box", "filter", "fan", "cooling_coil", "heating_coil"];
    const drawThrough = ["intake", "damper", "mixing_box", "filter", "cooling_coil", "heating_coil", "fan"];

    it.each([
      ["gas", { heating_type: "gas", heating_mbh: 54, input_mbh: 67 }],
      ["electric", { heating_type: "electric_resistance", heating_kw: 15 }],
      ["heat pump", { heating_type: "heat_pump", heating_capacity_btuh: 54000, supplemental_heat_kw: 10 }],
      ["cooling only", { heating_type: "none" }],
    ])("puts the fan where the sections show it: %s", (_name, heating) => {
      for (const [order, placement] of [[blowThrough, "BlowThrough"], [drawThrough, "DrawThrough"]] as const) {
        const objects = unit(order, heating);
        const [loopName] = one(objects, "AirLoopHVAC");
        expect(one(objects, "AirLoopHVAC:UnitarySystem")[1].fan_placement).toBe(placement);
        expectConnectedAirLoop(objects, loopName);
      }
    });

    it("uses a declared economizer with a modulating damper and corrects mixed air for fan heat", () => {
      const heating = { heating_type: "gas", heating_mbh: 54, input_mbh: 67 };
      for (const order of [blowThrough, drawThrough]) {
        const objects = unit(order, heating, "modulating", "Rooftop unit with economizer");
        expect(one(objects, "Controller:OutdoorAir")[1].economizer_control_type).toBe("DifferentialDryBulb");
        const [, fan] = one(objects, "Fan:OnOff");
        expect(one(objects, "SetpointManager:MixedAir")[1]).toMatchObject({ fan_inlet_node_name: fan.air_inlet_node_name, fan_outlet_node_name: fan.air_outlet_node_name });
      }
    });

    it("closes the economizer above the unit's stated high limit, and says so when none is stated", () => {
      const heating = { heating_type: "gas", heating_mbh: 54, input_mbh: 67 };
      const run = (limits: Record<string, number>, part: Record<string, number> = {}) => {
        const { objects, summary, warnings } = compiled(blowThrough, { ...heating, ...part }, { control: "modulating", economizer: true, ...limits });
        const noLimit = warnings.filter((w) => /no economizer high limit is stated/.test(w));
        return { controller: one(objects as EpObjects, "Controller:OutdoorAir")[1], noLimit, says: summary.equipment.find((e) => e.equipmentMark === "RTU-1")?.outdoorAir };
      };
      for (const invalid of [true, "unverified", 0, -1, 101]) {
        const rejected = compiled(blowThrough, { ...heating, economizer_high_limit_f: 72 }, { economizer: true, economizer_high_limit_f: invalid });
        expect(one(rejected.objects as EpObjects, "Controller:OutdoorAir")[1].economizer_control_type).toBe("NoEconomizer");
        expect(rejected.warnings.join(" ")).toContain("invalid economizer_high_limit_f");
      }
      expect(run({ economizer_high_limit_btu_lb: 61 }).controller.economizer_control_type).toBe("NoEconomizer");
      const dryBulb = run({ economizer_high_limit_f: 70 });
      expect(dryBulb.controller).toMatchObject({ economizer_control_type: "DifferentialDryBulb", economizer_maximum_limit_dry_bulb_temperature: 21.111 });
      expect(dryBulb.controller).not.toHaveProperty("economizer_maximum_limit_enthalpy");
      expect(dryBulb.says).toContain("closed to minimum above 70 °F outdoors");
      const both = run({ economizer_high_limit_f: 75, economizer_high_limit_btu_lb: 28 });
      expect(both.controller).toMatchObject({ economizer_control_type: "DifferentialDryBulb", economizer_maximum_limit_dry_bulb_temperature: 23.889 });
      // 28 Btu/lb is 47 kJ/kg: the two scales start from different zeros.
      expect(both.controller.economizer_maximum_limit_enthalpy as number).toBeCloseTo(47_264, -2);
      expect(run({ economizer_high_limit_btu_lb: 28 }).controller).toMatchObject({ economizer_control_type: "DifferentialDryBulb" });
      // The damper section wins over the part type.
      expect(run({ economizer_high_limit_f: 65 }, { economizer_high_limit_f: 75 }).controller.economizer_maximum_limit_dry_bulb_temperature).toBeCloseTo(18.333, 3);
      expect(run({}, { economizer_high_limit_f: 75 }).controller.economizer_maximum_limit_dry_bulb_temperature).toBeCloseTo(23.889, 3);
      expect([dryBulb, both].flatMap((r) => r.noLimit)).toEqual([]);

      const none = run({});
      expect(none.controller.economizer_control_type).toBe("DifferentialDryBulb");
      expect(none.noLimit).toEqual([expect.stringMatching(/^RTU-1: .*no humidity limit/)]);
      expect(compiled(blowThrough, heating, { control: "fixed" }).warnings.join(" ")).not.toMatch(/economizer high limit/);
    });

    it("respects a fixed outdoor damper fed directly by the air connector without an intake section", () => {
      const layout = unitSections({
        connectors: oa,
        sections: [
          { id: "oa-damper", name: "1", role: "damper", params: { control: "fixed" } },
          { id: "economizer", name: "2", role: "economizer" },
        ],
        sectionLinks: [{ id: "1", from: { kind: "connector", connectorId: "oa" }, to: { kind: "section", sectionId: "oa-damper" } }],
      });
      expect(layout.outdoorDamper?.id).toBe("oa-damper");
      expect(sectionEconomizer(layout)).toBe(false);
    });

    it("isolates the return fan and its damper from the supply stream through a shared recovery section", () => {
      const section = (sectionId: string) => ({ kind: "section" as const, sectionId });
      const layout = unitSections({
        sections: [
          { id: "intake", name: "1", role: "intake" },
          { id: "wheel", name: "2", role: "heat_recovery" },
          { id: "returnFan", name: "3", role: "fan" },
          { id: "relief", name: "4", role: "damper", params: { control: "fixed" } },
          { id: "oa", name: "5", role: "damper", params: { control: "modulating", economizer: true } },
          { id: "mix", name: "6", role: "mixing_box" },
          { id: "coil", name: "7", role: "dx_coil" },
          { id: "supply", name: "8", role: "fan" },
        ],
        sectionLinks: [
          { id: "1", from: section("intake"), to: section("wheel"), stream: "a" },
          { id: "2", from: { kind: "connector", connectorId: "return" }, to: section("returnFan"), kind: "return", stream: "b" },
          { id: "3", from: section("returnFan"), to: section("wheel"), stream: "b" },
          { id: "4", from: section("wheel"), to: section("relief"), stream: "b" },
          { id: "5", from: section("wheel"), to: section("oa"), stream: "a" },
          { id: "6", from: section("oa"), to: section("mix"), stream: "a" },
        ],
      });
      expect(layout.outdoorDamper?.id).toBe("oa");
      expect(sectionEconomizer(layout)).toBe(true);
      expect(layout.fan?.id).toBe("supply");
      expect(sectionFanPosition(layout)).toBe("draw_through");
    });

    it("keeps ventilation separate from free cooling unless the part actually indicates an economizer", () => {
      const heating = { heating_type: "none" };
      for (const description of [undefined, "Demand-controlled ventilation", "No economizer", "Economizer optional"]) {
        const [, controller] = one(unit(blowThrough, heating, "modulating", description), "Controller:OutdoorAir");
        expect(controller).toMatchObject({ economizer_control_type: "NoEconomizer", maximum_outdoor_air_flow_rate: controller.minimum_outdoor_air_flow_rate });
        expect(controller.minimum_outdoor_air_flow_rate).toBeCloseTo(0.18878, 4); // 400 cfm
      }
      const order = ["intake", "damper", "economizer", "mixing_box", "fan", "cooling_coil"];
      const [, controller] = one(unit(order, heating, "modulating"), "Controller:OutdoorAir");
      expect(controller.economizer_control_type).toBe("DifferentialDryBulb");
      expect(controller.maximum_outdoor_air_flow_rate).toBeCloseTo(0.94389, 4); // Up to 2,000 cfm
      expect(one(unit(order, heating, "fixed"), "Controller:OutdoorAir")[1].economizer_control_type).toBe("NoEconomizer");
    });

    it("names a unit whose damper modulates without saying whether it is an economizer, and only that one", () => {
      const warned = (over: Record<string, string | boolean>, damper: string, description?: string): readonly string[] =>
        compiled(blowThrough, { heating_type: "none", ...over }, { control: damper }, description).warnings.filter((w) => /no free cooling/.test(w));
      expect(warned({}, "modulating")).toEqual([expect.stringMatching(/^RTU-1: .*no free cooling.*"s_damper"/)]);
      expect(warned({}, "modulating", "Economizer optional")).toHaveLength(1);
      for (const quiet of [warned({ economizer: true }, "modulating"), warned({ economizer: false }, "modulating"), warned({}, "modulating", "Rooftop unit with economizer"), warned({}, "modulating", "No economizer"), warned({}, "fixed")]) expect(quiet).toEqual([]);
      const control = (economizer: boolean) => one(unit(blowThrough, { heating_type: "none", economizer }, "modulating", "Rooftop unit with economizer"), "Controller:OutdoorAir")[1].economizer_control_type;
      expect([control(true), control(false)]).toEqual(["DifferentialDryBulb", "NoEconomizer"]);
    });

    it("follows the damper over the description, and the description when the damper doesn't say", () => {
      const heating = { heating_type: "gas", heating_mbh: 54, input_mbh: 67 };
      const control = (damper?: string): unknown => one(unit(blowThrough, heating, damper, "Rooftop unit with economizer"), "Controller:OutdoorAir")[1].economizer_control_type;
      expect(control("fixed")).toBe("NoEconomizer");
      expect(control()).toBe("DifferentialDryBulb");
    });
  });

  describe("published cooling capacity tables", () => {
    const setup = (id: string, opts: { reheat?: boolean; over?: Record<string, unknown>; values?: Record<string, number>; indoorRelativeHumidity?: number } = {}) => {
      const base = freshShowcase(id);
      const { zones: found, levelId } = zoneInputsFromShowcase(base, 2);
      const zones = found.map((z, i) => ({ ...z, floorAreaM2: 40 + i }));
      const built = buildCoolingCapacityTables(syntheticSpec(opts.reheat));
      const { typeValues, ...tables } = partTypeWith(built.curves, built.stageAirflowCfm);
      const type = makePartType("pt-rtu", { familyName: "Rooftop unit", typeName: "Two-stage", category: "mechanical_equipment", connectors: supplyAir, typeValues: { heating_type: "electric_resistance", cooling_capacity_btuh: 59000, heating_capacity_btuh: 51200, supply_airflow_cfm: 2000, outdoor_cfm: 250, eer2: 11, ...typeValues, ...opts.over } }) as Extract<BimElement, { kind: "part_type" }>;
      const model = withAddedElements(withoutExistingHvac(base), [
        { ...type, definition: { ...type.definition, curves: tables.curves } },
        makePart("eq-rtu-1", "pt-rtu", levelId, "RTU-1", { x: 0, y: 0 }, opts.values),
        makeZone("zone-rtu", "RTU-1 zones", zones.map((z) => z.spaceId), "eq-rtu-1"),
      ]);
      const res = compileHvacTopologyToEpJson(model, zones, {}, opts.indoorRelativeHumidity === undefined ? {} : { indoorRelativeHumidity: opts.indoorRelativeHumidity });
      return { res, objects: res.objects as EpObjects, row: res.summary.equipment.find((e) => e.equipmentMark === "RTU-1")! };
    };

    it("compiles a two-stage unit as one Coil:Cooling:DX speed per stage, at gross capacity", () => {
      const { res, objects, row } = setup("hvac-tables-two-stage");
      const speeds = Object.values(objects["Coil:Cooling:DX:CurveFit:Speed"]!);
      expect(speeds).toHaveLength(2);
      // Fractions of the top stage: 36,000 / 60,000 Btu/h and 1,400 / 2,000 cfm; the top stage's ratio is the table's 0.72.
      expect(speeds.map((s) => Number(s.gross_total_cooling_capacity_fraction)).sort()).toEqual([expect.closeTo(0.6, 4), 1]);
      expect(speeds.map((s) => Number(s.evaporator_air_flow_rate_fraction)).sort()).toEqual([expect.closeTo(0.7, 4), 1]);
      const [, mode] = one(objects, "Coil:Cooling:DX:CurveFit:OperatingMode");
      expect(mode.rated_gross_total_cooling_capacity).toBeCloseTo(60_000 * BTUH, 0);
      expect(row.coolingTable!.stages.map((s) => [s.stage, s.mode, s.residual.totalMaxPct])).toEqual([[1, "cooling", 0], [2, "cooling", 0]]);
      expect(row.coolingTable!.dehumidification).toBeUndefined();
      expect(objects["ZoneControl:Humidistat"]).toBeUndefined();
      expectConnectedAirLoop(objects, one(objects, "AirLoopHVAC")[0]);
      expect(res.reportSystems[0]).toMatchObject({ equipmentMark: "RTU-1", simulatedStages: [1, 2] });
    });

    it("adds subcooling and hot gas reheat as the coil's two alternative modes, with a humidistat at the unit's setpoint", () => {
      const { objects, row } = setup("hvac-tables-reheat", { reheat: true, values: { dehumidification_setpoint_rh_pct: 55 } });
      const [, perf] = one(objects, "Coil:Cooling:DX:CurveFit:Performance");
      const modes = Object.keys(objects["Coil:Cooling:DX:CurveFit:OperatingMode"]!);
      expect(modes).toHaveLength(3);
      expect(modes).toEqual(expect.arrayContaining([perf.base_operating_mode, perf.alternative_operating_mode_1, perf.alternative_operating_mode_2]));
      // One stage each: EnergyPlus 26.1 does not converge a staged reheat coil.
      expect(Object.keys(objects["Coil:Cooling:DX:CurveFit:Speed"]!)).toHaveLength(3);
      const [, stat] = one(objects, "ZoneControl:Humidistat");
      const schedule = Object.values(objects).flatMap((group) => Object.entries(group ?? {})).find(([name]) => name === stat.dehumidifying_relative_humidity_setpoint_schedule_name)![1];
      expect(JSON.stringify(schedule)).toContain("55");
      expect(row.coolingTable!.dehumidification).toMatchObject({ simulated: true, modes: ["subcooling", "hot_gas_reheat"], setpointRhPct: 55, setpointFrom: "dehumidification_setpoint_rh_pct" });
      expect(row.coolingTable!.dehumidification!.limits.length).toBeGreaterThan(2);
    });

    it("never assumes a humidity setpoint: none stated leaves the modes out with a warning, the run's own is used", () => {
      const none = setup("hvac-tables-no-rh", { reheat: true });
      expect(none.row.coolingTable!.dehumidification).toMatchObject({ simulated: false, setpointRhPct: null });
      expect(none.objects["ZoneControl:Humidistat"]).toBeUndefined();
      expect(none.res.warnings.join(" ")).toMatch(/no humidity setpoint is stated/);
      expect(setup("hvac-tables-run-rh", { reheat: true, indoorRelativeHumidity: 0.6 }).row.coolingTable!.dehumidification).toMatchObject({ simulated: true, setpointRhPct: 60 });
    });

    it("leaves the unit out when its table can't be used, instead of falling back to the single rating", () => {
      const { row, objects } = setup("hvac-tables-damaged", { over: { cooling_stage_2_airflow_cfm: 0 } });
      expect(row.unmapped).toMatch(/its cooling capacity table can't be used/);
      expect(objects["Coil:Cooling:DX"]).toBeUndefined();
    });

    it("says when a unit's kind can't run from its tables", () => {
      const base = freshShowcase("hvac-tables-ptac");
      const { zones, levelId } = zoneInputsFromShowcase(base, 1);
      const built = buildCoolingCapacityTables(syntheticSpec());
      const { typeValues, curves } = partTypeWith(built.curves, built.stageAirflowCfm);
      const type = makePartType("pt-ptac", { familyName: "PTAC", typeName: "PTAC", category: "mechanical_equipment", typeValues: { heating_type: "electric_resistance", cooling_capacity_btuh: 9000, ...typeValues } }) as Extract<BimElement, { kind: "part_type" }>;
      const res = compileHvacTopologyToEpJson(withAddedElements(withoutExistingHvac(base), [{ ...type, definition: { ...type.definition, curves } }, makePart("eq-ptac", "pt-ptac", levelId, "PTAC-1", { x: 0, y: 0 }, { space_id: zones[0]!.spaceId })]), zones);
      expect(res.warnings.join(" ")).toMatch(/PTAC-1: the published cooling capacity tables are not in this simulation/);
    });
  });
});
