// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Native EnergyPlus loads are never filled in: the latent load and outdoor air
 * are read from EnergyPlus or stay unknown, the export carries the governing
 * ventilation result as each zone's design outdoor air, and a room-only result
 * is not written over a space's coil-side load record.
 *
 * Method: `ZoneHVAC:IdealLoadsAirSystem` reports its ideal cooling coil as
 * "Zone Ideal Loads Supply Air Sensible/Latent Cooling Rate": the load taken
 * from the room plus the load of bringing outdoor air to the room condition
 * (EnergyPlus Input Output Reference, ZoneHVAC:IdealLoadsAirSystem outputs).
 * The worked example below is a 31 m² Showcase office from an EnergyPlus
 * 26.1.0 design-day run: room sensible 669 W; coil sensible 822.5 W and coil
 * latent 1,372.4 W with 0.0214 m³/s of outdoor air at 50 % indoor humidity.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { executeCommand, registeredVentilationReader, type ElementId, type ModelState } from "@permitzip/bim-kernel";
import { convert, to } from "@permitzip/bim-units";
import {
  AnalyticalDesignDaySolver,
  IDEAL_LOADS_REPORT_VARIABLES,
  THERMAL_EPJSON_EXPORT_TARGET,
  buildThermalLoadWritebackCommands,
  compileModelToEpJson,
  idealLoadsSystemName,
  parseEnergyPlusSummaryOutput,
  planThermalLoadWriteback,
  readIdealLoadsDesignDayPeaks,
  resolveSpaceDesignOutdoorAir,
  sumThermalSpaceLoads,
  thermalLoadPointId,
  thermalWritebackRefusal,
  validateEpJsonDocument,
  type EpJsonCompileResult,
  type ThermalSolveResult,
  type ThermalSpaceLoadResult,
} from "../src";

type Objects = Record<string, Record<string, Record<string, unknown>> | undefined>;

let model: ModelState;
let compiled: EpJsonCompileResult;
let zones: readonly { readonly zoneName: string; readonly spaceId: ElementId }[];
let summerDay: string;
let winterDay: string;

beforeAll(() => {
  installFirstPartyAddOns();
  model = createShowcaseDemoModel("native-coil-loads");
  compiled = compileModelToEpJson(model);
  zones = [...compiled.zoneNameToSpaceId].map(([zoneName, spaceId]) => ({ zoneName, spaceId }));
  const days = [...compiled.designDayNameToConditionId];
  const seasonOf = (conditionId: string) => compiled.designConditions.find((c) => c.id === conditionId)?.season.toLowerCase();
  summerDay = days.find(([, id]) => seasonOf(id) !== "winter")![0];
  winterDay = days.find(([, id]) => seasonOf(id) === "winter")![0];
});

const SIZING_HEADER =
  ",,Calculated Design Load [W],User Design Load [W],User Design Load per Area [W/m2],Calculated Design Air Flow [m3/s],User Design Air Flow [m3/s],Design Day Name,Date/Time Of Peak {TIMESTAMP},Minimum Outdoor Air Flow Rate [m3/s],Heat Gain Rate from DOAS [W]";

/** `eplustbl.csv` sizing tables as EnergyPlus 26.1 writes them: the room's sensible load, its airflow and minimum outdoor air. */
function sizingCsv(rows: readonly { zoneName: string; coolW: number; heatW: number; flow: number; oa: number }[]): string {
  const table = (title: string, day: string, load: (r: (typeof rows)[number]) => number) => [
    title,
    "",
    SIZING_HEADER,
    ...rows.map((r) => `,${r.zoneName.toUpperCase()},${load(r).toFixed(2)},${(load(r) * 1.15).toFixed(2)},20.00,${r.flow.toFixed(3)},${(r.flow * 1.15).toFixed(3)},${day.toUpperCase()},7/21 13:45:00,${r.oa.toFixed(3)},0.00`),
    "",
  ];
  return ["Report: HVAC Sizing Summary", "", ...table("Zone Sensible Cooling", summerDay, (r) => r.coolW), ...table("Zone Sensible Heating", winterDay, (r) => r.heatW)].join("\n");
}

interface CoilStep {
  readonly coilSensibleW: number;
  readonly coilLatentW: number;
  readonly oaSensibleW: number;
  readonly oaLatentW: number;
  readonly oaM3PerS: number;
  readonly heatingW: number;
}

/** `eplusout.eso` for the given systems: a summer day of timesteps, then one winter timestep. */
function coilEso(systems: readonly { zoneName: string; summer: readonly CoilStep[]; winter: CoilStep }[], opts: { end?: boolean } = {}): string {
  const names = Object.values(IDEAL_LOADS_REPORT_VARIABLES);
  const pick = (s: CoilStep) => [s.coilSensibleW, s.coilLatentW, s.oaSensibleW, s.oaLatentW, s.oaM3PerS, s.heatingW];
  const lines = [
    "Program Version,EnergyPlus, Version 26.1.0-6f2e40d102, YMD=2026.01.01 00:00",
    "1,5,Environment Title[],Latitude[deg],Longitude[deg],Time Zone[],Elevation[m]",
    "2,8,Day of Simulation[],Month[],Day of Month[],DST Indicator[1=yes 0=no],Hour[],StartMinute[],EndMinute[],DayType",
  ];
  const code = (system: number, variable: number) => 100 + system * 10 + variable;
  systems.forEach((sys, s) => names.forEach((name, v) => {
    lines.push(`${code(s, v)},1,${idealLoadsSystemName(sys.zoneName).toUpperCase()},${name} [${name.includes("Volume Flow") ? "m3/s" : "W"}] !TimeStep`);
  }));
  lines.push("End of Data Dictionary");
  const stamp = (month: number, day: number, hour: number, type: string) => `2,1,${month},${day}, 0,${hour}, 0.00,15.00,${type}`;
  lines.push(`1,${summerDay.toUpperCase()},  37.54, -77.44,  -5.00,  49.99`);
  const steps = Math.max(...systems.map((s) => s.summer.length));
  for (let t = 0; t < steps; t++) {
    lines.push(stamp(7, 21, 13 + t, "SummerDesignDay"));
    systems.forEach((sys, s) => pick(sys.summer[t] ?? sys.summer[sys.summer.length - 1]!).forEach((value, v) => lines.push(`${code(s, v)},${value}`)));
  }
  lines.push(`1,${winterDay.toUpperCase()},  37.54, -77.44,  -5.00,  49.99`);
  lines.push(stamp(1, 21, 24, "WinterDesignDay"));
  systems.forEach((sys, s) => pick(sys.winter).forEach((value, v) => lines.push(`${code(s, v)},${value}`)));
  if (opts.end !== false) lines.push("End of Data", " Number of Records Written=          0");
  return lines.join("\n");
}

const WINTER_OFF: CoilStep = { coilSensibleW: 0, coilLatentW: 0, oaSensibleW: 0, oaLatentW: 0, oaM3PerS: 0.0214, heatingW: 1782 };
// The Showcase office: the hour of the largest coil total is not the hour of the largest sensible load.
const OFFICE_SUMMER: readonly CoilStep[] = [
  { coilSensibleW: 861.2, coilLatentW: 1240.6, oaSensibleW: 279.4, oaLatentW: 1101.3, oaM3PerS: 0.0214, heatingW: 0 },
  { coilSensibleW: 822.5, coilLatentW: 1372.4, oaSensibleW: 266.1, oaLatentW: 1233.0, oaM3PerS: 0.0214, heatingW: 0 },
  { coilSensibleW: 790.3, coilLatentW: 1350.9, oaSensibleW: 240.8, oaLatentW: 1211.5, oaM3PerS: 0.0214, heatingW: 0 },
];

function solveResult(spaces: readonly ThermalSpaceLoadResult[]): ThermalSolveResult {
  return {
    engine: "energyplus_native", engineVersion: "26.1.0", status: "succeeded", inputFingerprint: "sha256:test",
    watchedElementIds: [], spaces, totals: sumThermalSpaceLoads(spaces), warnings: [], diagnostics: [], durationMs: 1,
  };
}

describe("design outdoor air in the EnergyPlus export", () => {
  it("writes the governing ventilation result (Voz) as each zone's DesignSpecification:OutdoorAir", () => {
    const reader = registeredVentilationReader();
    expect(reader).not.toBeNull();
    const dsoa = (compiled.epJson as Objects)["DesignSpecification:OutdoorAir"]!;
    let governed = 0;
    for (const { zoneName, spaceId } of zones) {
      const result = reader!.space(model.elements, spaceId);
      const voz = result ? result.standards[result.governing.standard].voz : null;
      const written = dsoa[`DSOA_${zoneName}`]!;
      const recorded = compiled.designOutdoorAir.get(spaceId)!;
      if (voz !== null) {
        governed += 1;
        const m3PerS = Math.round(convert(to(voz, "cfm"), "cfm", "m3/s") * 1e6) / 1e6;
        expect(written).toEqual({ outdoor_air_method: "Flow/Zone", outdoor_air_flow_per_zone: m3PerS });
        expect(recorded).toMatchObject({ m3PerS, source: "ventilation_calc" });
        expect(recorded.standardLabel).toMatch(/\S/);
      } else {
        expect(recorded.source).not.toBe("ventilation_calc");
      }
    }
    // Every Showcase room has a governing ventilation rate.
    expect(governed).toBeGreaterThan(0);
    expect(validateEpJsonDocument(compiled.epJson).ok).toBe(true);
  });

  it("falls back to the space-use people and area rates where no ventilation result exists", () => {
    const loads = { totalOutdoorAirM3PerS: 0.0125, sources: { occupants: "space_use", lighting: "space_use", equipment: "space_use", infiltration: "ashrae_default", outdoorAir: "space_use" } } as const;
    expect(resolveSpaceDesignOutdoorAir({ elements: {} }, "no-such-space" as ElementId, loads)).toEqual({ m3PerS: 0.0125, source: "space_use" });
  });

  it("gives the analytical design-day solver the same outdoor air, space by space", async () => {
    const solved = await new AnalyticalDesignDaySolver().solve({ model });
    expect(solved.status).toBe("succeeded");
    expect(solved.totals.loadBasis).toBe("coil_with_ventilation");
    for (const space of solved.spaces) {
      expect(space.loadBasis).toBe("coil_with_ventilation");
      expect(space.outdoorAirM3PerS).toBeCloseTo(compiled.designOutdoorAir.get(space.spaceId)!.m3PerS, 5);
    }
  });
});

describe("what a design-day ideal-loads document asks EnergyPlus to report", () => {
  it("asks for the coil and outdoor-air rates and holds each room at the design humidity", () => {
    const doc = compiled.epJson as Objects;
    expect(compiled.coilLoadReport).toBe(true);
    expect(Object.values(doc["Output:Variable"]!).map((o) => o.variable_name)).toEqual(Object.values(IDEAL_LOADS_REPORT_VARIABLES));
    for (const o of Object.values(doc["Output:Variable"]!)) expect(o).toMatchObject({ key_value: "*", reporting_frequency: "Timestep" });
    expect(Object.keys(doc["ZoneControl:Humidistat"]!)).toHaveLength(zones.length);
    for (const ideal of Object.values(doc["ZoneHVAC:IdealLoadsAirSystem"]!)) {
      // A constant sensible heat ratio would report the latent rate as a fixed share of the sensible one.
      expect(ideal.dehumidification_control_type).toBe("Humidistat");
      expect(ideal).not.toHaveProperty("cooling_sensible_heat_ratio");
    }
    expect(doc["Schedule:Constant"]!.IndoorDesignRh_Dehumidify).toMatchObject({ hourly_value: 50 });
    expect(doc["Schedule:Constant"]!.IndoorDesignRh_Humidify).toMatchObject({ hourly_value: 0 });
  });

  it("takes the indoor design humidity from the run and refuses one that is not a fraction", () => {
    const drier = compileModelToEpJson(model, { indoorRelativeHumidity: 0.45 });
    expect((drier.epJson as Objects)["Schedule:Constant"]!.IndoorDesignRh_Dehumidify).toMatchObject({ hourly_value: 45 });
    expect(drier.digest).not.toBe(compiled.digest);
    const input = { model, project: { id: "office", name: "Office" }, scope: { kind: "model" }, timeStamp: "2026-01-01T00:00:00Z" } as const;
    const file = THERMAL_EPJSON_EXPORT_TARGET.write({ ...input, options: { indoorRelativeHumidity: 0.45 } });
    expect(new TextDecoder().decode(file.bytes)).toBe(drier.jsonText);
    for (const rh of [45, "0.45"]) {
      expect(() => THERMAL_EPJSON_EXPORT_TARGET.write({ ...input, options: { indoorRelativeHumidity: rh } })).toThrow(/fraction between 0 and 1/);
    }
    expect(() => compileModelToEpJson(model, { indoorRelativeHumidity: 50 })).toThrow(/fraction between 0 and 1/);
  });

  it.each([
    ["a real HVAC systems", { hvacMode: "auto" }, true],
    ["a weather-file period", { runWeatherFilePeriod: true }, false],
  ] as const)("asks %s run for no ideal-loads coil, and reads its space results as room loads", (_what, options, reportsRealCoils) => {
    const other = compileModelToEpJson(model, options);
    const doc = other.epJson as Objects;
    expect(other.coilLoadReport).toBe(false);
    // Real coils, fans and nodes report for themselves; the ideal-loads variables are not asked for.
    const requested = Object.values(doc["Output:Variable"] ?? {}).map((v) => v.variable_name);
    expect(requested.includes("Cooling Coil Total Cooling Rate")).toBe(reportsRealCoils);
    expect(requested.filter((name) => (Object.values(IDEAL_LOADS_REPORT_VARIABLES) as unknown[]).includes(name))).toEqual([]);
    // The only humidistats are of units whose own reheat coil is simulated.
    expect(Object.keys(doc["ZoneControl:Humidistat"] ?? {})).toEqual(reportsRealCoils ? ["Humidistat_Zone_218_sp-218"] : []);
    const parsed = parseEnergyPlusSummaryOutput(other, undefined, sizingCsv([{ zoneName: [...other.zoneNameToSpaceId.keys()][0]!, coolW: 900, heatW: 700, flow: 0.06, oa: 0.02 }]));
    expect(parsed.spaces[0]).toMatchObject({ loadBasis: "zone", coolingLatentW: null, coolingTotalW: null });
    expect(parsed.spaces[0]!.unavailable?.coolingLatentW).toMatch(/did not ask EnergyPlus for ideal-loads coil rates/);
  });
});

describe("reading a native run: nothing is filled in", () => {
  const office = () => zones[0]!;

  it("keeps the latent load unknown when the run holds sizing tables only, and reads the table's outdoor air", () => {
    const { zoneName, spaceId } = office();
    const parsed = parseEnergyPlusSummaryOutput(compiled, undefined, sizingCsv([{ zoneName, coolW: 669.14, heatW: 980.33, flow: 0.049, oa: 0.021 }]));
    expect(parsed.spaces).toHaveLength(1);
    const space = parsed.spaces[0]!;
    expect(space).toMatchObject({
      spaceId, loadBasis: "zone", coolingSensibleW: 669.14, coolingLatentW: null, coolingTotalW: null, heatingTotalW: 980.33,
      supplyAirflowM3PerS: 0.049, outdoorAirM3PerS: 0.021,
      peakCoolingConditionId: compiled.designDayNameToConditionId.get(summerDay),
      peakHeatingConditionId: compiled.designDayNameToConditionId.get(winterDay),
    });
    // The old fallback: 20 % of the sensible load, labelled as an EnergyPlus result.
    expect(space.coolingLatentW).not.toBe(Math.round(669.14 * 0.2 * 100) / 100);
    expect(space.unavailable?.coolingLatentW).toMatch(/returned no ideal-loads time series/);
    expect(space.unavailable?.coolingTotalW).toBe(space.unavailable?.coolingLatentW);
    expect(parsed.warnings.join(" ")).toMatch(/1 of 1 space\(s\) hold the room's own load only.*not written back/);
    expect(sumThermalSpaceLoads(parsed.spaces)).toMatchObject({ coolingSensibleW: 669.14, coolingLatentW: null, coolingTotalW: null, outdoorAirM3PerS: 0.021, loadBasis: "zone" });
  });

  it("reads the coil loads with outdoor air at the cooling peak when the run reports them", () => {
    const { zoneName, spaceId } = office();
    const csv = sizingCsv([{ zoneName, coolW: 669.14, heatW: 980.33, flow: 0.049, oa: 0.021 }]);
    const parsed = parseEnergyPlusSummaryOutput(compiled, undefined, csv, coilEso([{ zoneName, summer: OFFICE_SUMMER, winter: WINTER_OFF }]));
    expect(parsed.warnings).toHaveLength(1);
    expect(parsed.warnings[0]).toMatch(/Totals cover only the reported spaces/);
    const space = parsed.spaces[0]!;
    // Sensible, latent and outdoor air all come from the one timestep with the largest coil total (822.5 + 1372.4).
    expect(space).toMatchObject({
      spaceId, loadBasis: "coil_with_ventilation", coolingSensibleW: 822.5, coolingLatentW: 1372.4, coolingTotalW: 2194.9,
      heatingTotalW: 1782, outdoorAirM3PerS: 0.0214, supplyAirflowM3PerS: 0.049,
      components: { ventilationSensibleW: 266.1, ventilationLatentW: 1233 },
      peakCoolingConditionId: compiled.designDayNameToConditionId.get(summerDay),
      peakHeatingConditionId: compiled.designDayNameToConditionId.get(winterDay),
    });
    expect(space.unavailable).toBeUndefined();
    const missingAir = { ...space, outdoorAirM3PerS: null };
    expect(thermalWritebackRefusal(missingAir)).toMatch(/outdoor air/);
    expect(planThermalLoadWriteback(model, solveResult([missingAir])).commands).toEqual([]);
    expect(space).toMatchObject({ peakCoolingAt: "07/21 13:15", peakHeatingAt: "01/21 23:15" });
    // The latent load is solved, not a share of the sensible one, and the coil load is more than the room's.
    expect(space.coolingLatentW! / space.coolingSensibleW).toBeGreaterThan(1);
    expect(space.heatingTotalW).toBeGreaterThan(980.33);
  });

  it("refuses incomplete peaks, unexpected units and unknown design days without changing the saved load", () => {
    const { zoneName, spaceId } = office();
    const csv = sizingCsv([{ zoneName, coolW: 669.14, heatW: 980.33, flow: 0.049, oa: 0.021 }]);
    const source = coilEso([{ zoneName, summer: OFFICE_SUMMER, winter: WINTER_OFF }]);
    // Lose just the outdoor air in the true 13:15 peak. Neither zero nor a smaller complete timestep is a valid substitute.
    for (const broken of [
      source.replace("101,1372.4", "101,"),
      source.replace("103,1233\n104,0.0214", "103,1233\n104,"),
      source.replace("103,1233\n104,0.0214", "103,1233"),
      source.replace("103,1233\n104,0.0214", "103,1233\n104,0"),
      source.replace("[m3/s]", "[L/s]"),
      source.replace("[W]", "[kW]"),
      source.replace("!TimeStep", "!Hourly"),
      source.replace(summerDay.toUpperCase(), "UNRELATED DAY"),
    ]) {
      expect(broken).not.toBe(source);
      const parsed = parseEnergyPlusSummaryOutput(compiled, undefined, csv, broken);
      expect(parsed.spaces[0]).toMatchObject({ spaceId, loadBasis: "zone", coolingSensibleW: 669.14, coolingTotalW: null });
      expect(parsed.warnings.join(" ")).toMatch(/incomplete|zero outdoor air|expected \[|does not match/);
      expect(planThermalLoadWriteback(model, solveResult(parsed.spaces)).commands).toEqual([]);
    }
  });

  it("marks only the zones EnergyPlus reported coil rates for, and says the sums are mixed", () => {
    const [a, b] = [zones[0]!, zones[1]!];
    const csv = sizingCsv([
      { zoneName: a.zoneName, coolW: 669.14, heatW: 980.33, flow: 0.049, oa: 0.021 },
      { zoneName: b.zoneName, coolW: 506.6, heatW: 434.44, flow: 0.037, oa: 0.005 },
    ]);
    const parsed = parseEnergyPlusSummaryOutput(compiled, undefined, csv, coilEso([{ zoneName: a.zoneName, summer: OFFICE_SUMMER, winter: WINTER_OFF }]));
    const byId = new Map(parsed.spaces.map((s) => [s.spaceId, s]));
    expect(byId.get(a.spaceId)).toMatchObject({ loadBasis: "coil_with_ventilation", coolingLatentW: 1372.4 });
    expect(byId.get(b.spaceId)).toMatchObject({ loadBasis: "zone", coolingLatentW: null, coolingTotalW: null });
    expect(byId.get(b.spaceId)!.unavailable?.coolingLatentW).toMatch(/no ideal-loads coil rates for this zone/);
    expect(sumThermalSpaceLoads(parsed.spaces)).toMatchObject({ coolingLatentW: null, coolingTotalW: null, loadBasis: "mixed" });
  });

  it("reads nothing from a time series that is cut short", () => {
    const { zoneName } = office();
    const csv = sizingCsv([{ zoneName, coolW: 669.14, heatW: 980.33, flow: 0.049, oa: 0.021 }]);
    const parsed = parseEnergyPlusSummaryOutput(compiled, undefined, csv, coilEso([{ zoneName, summer: OFFICE_SUMMER, winter: WINTER_OFF }], { end: false }));
    expect(parsed.spaces[0]).toMatchObject({ loadBasis: "zone", coolingSensibleW: 669.14, coolingLatentW: null });
    expect(parsed.warnings.join(" ")).toMatch(/cut short/);
  });

  it("keeps a worker's structured result as it states it: a missing latent load stays unknown", () => {
    const [a, b] = [zones[0]!, zones[1]!];
    const parsed = parseEnergyPlusSummaryOutput(compiled, {
      spaces: [
        { spaceId: a.spaceId, coolingSensibleW: 1000, heatingTotalW: 800, supplyAirflowM3PerS: 0.08 },
        { spaceId: b.spaceId, coolingSensibleW: 1000, coolingLatentW: 310, heatingTotalW: 800, supplyAirflowM3PerS: 0.08, outdoorAirM3PerS: 0.02, loadBasis: "coil_with_ventilation" },
      ],
    });
    const byId = new Map(parsed.spaces.map((s) => [s.spaceId, s]));
    expect(byId.get(a.spaceId)).toMatchObject({ loadBasis: "zone", coolingLatentW: null, coolingTotalW: null, outdoorAirM3PerS: null });
    expect(byId.get(a.spaceId)!.unavailable).toMatchObject({ coolingLatentW: expect.any(String), outdoorAirM3PerS: expect.any(String) });
    expect(byId.get(b.spaceId)).toMatchObject({ loadBasis: "coil_with_ventilation", coolingLatentW: 310, coolingTotalW: 1310, outdoorAirM3PerS: 0.02 });
  });

  it("reads the EnergyPlus JSON sizing table without a latent load it does not hold", () => {
    const { zoneName } = office();
    const parsed = parseEnergyPlusSummaryOutput(compiled, {
      HVACSizingSummary: {
        ZoneSensibleCooling: { [zoneName]: { calculated_design_load_w: 900, calculated_design_air_flow_m3s: 0.07, minimum_outdoor_air_flow_rate_m3s: 0.02 } },
        ZoneSensibleHeating: { [zoneName]: { calculated_design_load_w: 700, calculated_design_air_flow_m3s: 0.03 } },
      },
    });
    expect(parsed.spaces[0]).toMatchObject({ loadBasis: "zone", coolingSensibleW: 900, coolingLatentW: null, coolingTotalW: null, outdoorAirM3PerS: 0.02 });
  });
});

describe("eplusout.eso reader", () => {
  it("finds each system's coincident cooling peak and its heating peak", () => {
    const { zoneName } = zones[0]!;
    const reading = readIdealLoadsDesignDayPeaks(coilEso([{ zoneName, summer: OFFICE_SUMMER, winter: WINTER_OFF }]));
    expect(reading.problems).toEqual([]);
    const peaks = reading.systems.get(idealLoadsSystemName(zoneName).toUpperCase())!;
    expect(peaks.cooling).toEqual({
      environment: summerDay.toUpperCase(), at: "07/21 13:15", coilSensibleW: 822.5, coilLatentW: 1372.4,
      outdoorAirSensibleW: 266.1, outdoorAirLatentW: 1233, outdoorAirM3PerS: 0.0214,
    });
    expect(peaks.heating).toEqual({ environment: winterDay.toUpperCase(), at: "01/21 23:15", coilHeatingW: 1782 });
  });

  it("says why a file without ideal-loads rates gives nothing", () => {
    expect(readIdealLoadsDesignDayPeaks("not an eso file").problems[0]).toMatch(/no data dictionary/);
    expect(readIdealLoadsDesignDayPeaks("1,5,Environment Title[]\nEnd of Data Dictionary\nEnd of Data").problems[0]).toMatch(/no ideal-loads coil rates/);
  });
});

describe("writeback of native loads", () => {
  const nativeSpaces = (withCoilRates: readonly string[]): readonly ThermalSpaceLoadResult[] => {
    const rows = zones.map(({ zoneName }, i) => ({ zoneName, coolW: 600 + 10 * i, heatW: 500 + 10 * i, flow: 0.05, oa: 0.02 }));
    const eso = coilEso(zones.filter((z) => withCoilRates.includes(z.zoneName)).map(({ zoneName }) => ({ zoneName, summer: OFFICE_SUMMER, winter: WINTER_OFF })));
    return parseEnergyPlusSummaryOutput(compiled, undefined, sizingCsv(rows), withCoilRates.length > 0 ? eso : undefined).spaces;
  };

  it("refuses a room-only result: nothing is written and each space says why", () => {
    const result = solveResult(nativeSpaces([]));
    const plan = planThermalLoadWriteback(model, result);
    expect(plan.commands).toEqual([]);
    expect(buildThermalLoadWritebackCommands(model, result)).toEqual([]);
    expect(plan.skipped.map((s) => s.spaceId).sort()).toEqual(zones.map((z) => z.spaceId).sort());
    for (const skip of plan.skipped) expect(skip.reason).toMatch(/no latent load and no outdoor-air load/);
  });

  it("leaves a saved coil-side record in place when a later native run is room-only", async () => {
    const analytical = await new AnalyticalDesignDaySolver().solve({ model });
    let saved = model;
    for (const cmd of buildThermalLoadWritebackCommands(model, analytical)) {
      const applied = executeCommand(saved, cmd);
      if (!applied.ok) throw new Error(applied.error.message);
      saved = applied.model;
    }
    const recordId = thermalLoadPointId(zones[0]!.spaceId);
    const before = saved.elements[recordId];
    expect(before).toMatchObject({ kind: "load_point", basis: "calc" });
    expect(planThermalLoadWriteback(saved, solveResult(nativeSpaces([]))).commands).toEqual([]);
    expect(saved.elements[recordId]).toBe(before);
  });

  it("writes coil-side spaces only, with the solved latent load, and skips the rest", () => {
    const coilZone = zones[0]!;
    const result = solveResult(nativeSpaces([coilZone.zoneName]));
    const plan = planThermalLoadWriteback(model, result);
    expect(plan.skipped).toHaveLength(zones.length - 1);
    expect(plan.skipped.map((s) => s.spaceId)).not.toContain(coilZone.spaceId);
    expect(plan.commands).toHaveLength(1);
    let saved = model;
    for (const cmd of plan.commands) {
      const applied = executeCommand(saved, cmd);
      if (!applied.ok) throw new Error(applied.error.message);
      saved = applied.model;
    }
    const written = Object.values(saved.elements).filter((e) => e.kind === "load_point" && e.source?.ref === "thermal:energyplus_native:sha256:test");
    expect(written.map((e) => e.id)).toEqual([thermalLoadPointId(coilZone.spaceId)]);
    const record = JSON.stringify(written[0]);
    expect(record).toContain("hvac.cooling_latent");
    expect(record).toContain("1372.4");
    expect(record).toContain("2194.9");
    expect(record).toContain("room + outdoor air");
    // Unchanged results write nothing the second time.
    expect(planThermalLoadWriteback(saved, result).commands).toEqual([]);
  });
});
