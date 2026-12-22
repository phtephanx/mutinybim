// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Coil-side results of a real-HVAC run come from EnergyPlus's own time series.
 * A value it did not report is null with the reason, never an estimate. The
 * series here are typed in; the runs of the real program are in
 * bim-mcp's energyplus-smoke test.
 */
import type { ElementId } from "@permitzip/bim-kernel";
import { convert } from "@permitzip/bim-units";
import { hvacReportSeries, readHvacSystemResults, type HvacReportSystem } from "../src";
import { syntheticShr, syntheticSpec, syntheticTotal, tablesOf } from "./synthetic-unit-table";

const C = (f: number) => convert(f, "degF", "degC");
const SYSTEM: HvacReportSystem = {
  equipmentId: "eq-1" as ElementId,
  equipmentMark: "RTU-1",
  airLoopName: "RTU_RTU-1",
  unitarySystemName: "US",
  zoneNames: ["Z1"],
  coolingCoilName: "COIL",
  fanName: "FAN",
  heatingCoilName: "HEAT",
  nodes: { outdoorAir: "OA", coilEntering: "ON" },
  condenserNode: "COND",
  coolingTables: tablesOf(syntheticSpec(true)),
  simulatedStages: [2],
  dehumidification: { setpointRhPct: 55, modes: ["subcooling", "hot_gas_reheat"] },
};

/** Four quarter-hour steps: part load, the peak in hot gas reheat, subcooling, then the coil off with its runtime left standing. */
const STEPS: Record<string, readonly number[]> = {
  "COIL|Cooling Coil Total Cooling Rate": [6000, 9000, 8000, 0],
  "COIL|Cooling Coil Sensible Cooling Rate": [4300, 4000, 5000, 0],
  "COIL|Cooling Coil Latent Cooling Rate": [1700, 5000, 3000, 0],
  "COIL|Cooling Coil Runtime Fraction": [0.4, 1, 0.8, 0.8],
  "COIL|Cooling Coil Electricity Rate": [1500, 4000, 3000, 3000],
  "COIL|SubcoolReheat Cooling Coil Operation Mode": [1, 3, 2, 2],
  "COIL|SubcoolReheat Cooling Coil Operation Mode Ratio": [0, 0.6, 0.5, 0.5],
  "COIL|SubcoolReheat Cooling Coil Recovered Heat Energy Rate": [0, 4200, 900, 900],
  "HEAT|Heating Coil Heating Rate": [0, 0, 0, 0],
  "FAN|Fan Electricity Rate": [700, 700, 700, 700],
  "ON|System Node Temperature": [C(80), C(80), C(80), C(80)],
  "ON|System Node Wetbulb Temperature": [C(67), C(67), C(67), C(67)],
  "ON|System Node Humidity Ratio": [0.0112, 0.0112, 0.0112, 0.0112],
  "ON|System Node Standard Density Volume Flow Rate": [0.9, 0.9, 0.9, 0.9],
  "OA|System Node Temperature": [C(95), C(95), C(95), C(95)],
  "OA|System Node Wetbulb Temperature": [C(75), C(75), C(75), C(75)],
  "OA|System Node Humidity Ratio": [0.0141, 0.0141, 0.0141, 0.0141],
  "OA|System Node Standard Density Volume Flow Rate": [0.118, 0.118, 0.118, 0.118],
  "COND|System Node Temperature": [C(95), C(95), C(95), C(95)],
  "Z1|Zone Cooling Setpoint Not Met Time": [0, 0.25, 0.25, 0],
  "Z1|Zone Heating Setpoint Not Met Time": [0, 0, 0, 0],
  "Z1|Zone Mean Air Temperature": [24, 24.6, 24.4, 24],
  "Z1|Zone Air Relative Humidity": [52, 57, 55, 71],
};

function eso(steps: Record<string, readonly number[]> = STEPS, end = true): string {
  const names = Object.keys(steps);
  return [
    "Program Version,EnergyPlus, Version 26.1.0",
    ...names.map((n, i) => `${100 + i},1,${n.split("|")[0]},${n.split("|")[1]} [] !TimeStep`),
    "End of Data Dictionary",
    "1,SUMMER,  37.54, -77.44,  -5.00,  49.99",
    ...[0, 1, 2, 3].flatMap((t) => [`2,1,7,21, 0,15,${t * 15}.00,${(t + 1) * 15}.00,SummerDesignDay`, ...names.flatMap((n, i) => (steps[n]![t] === undefined ? [] : [`${100 + i},${steps[n]![t]}`]))]),
    ...(end ? ["End of Data"] : []),
  ].join("\n");
}
const without = (key: string) => Object.fromEntries(Object.entries(STEPS).filter(([k]) => k !== key));
const read = (text: string | undefined, system = SYSTEM) => readHvacSystemResults([system], text)[0]!;

describe("coil-side results of a real-HVAC run", () => {
  it("asks for every series it reads", () => {
    expect(new Set(hvacReportSeries(SYSTEM).map(([k, v]) => `${k}|${v}`))).toEqual(new Set(Object.keys(STEPS)));
  });

  it("compares the peak coil load with the published capacity at the same entering and outdoor air", () => {
    const { cooling, zones, unavailable } = read(eso());
    expect(cooling).toMatchObject({ designDay: "SUMMER", at: "07/21 14:30", coilTotalW: 9000, coilSensibleW: 4000, coilLatentW: 5000, stage: 2, stageFraction: 1, runtimeFraction: 1, fanW: 700, compressorW: 4000 });
    // The coil ran 60 % of the hour in hot gas reheat (1.04 less 0.7 of the cooling total) and 40 % in normal cooling.
    const coolingW = convert(syntheticTotal(2, 67, 95), "Btu/h", "W");
    const publishedW = coolingW * (0.4 + 0.6 * 0.34);
    const sensibleW = coolingW * (syntheticShr(67, 80) - 0.6 * 0.7);
    // Only the returned watts are rounded. The lookup uses the original temperatures.
    expect(cooling!.available!.grossTotalW).toBeCloseTo(publishedW, 1);
    expect(cooling!.available!.grossSensibleW).toBeCloseTo(sensibleW, 1);
    expect(cooling!.loadFraction).toBeCloseTo(9000 / publishedW, 3);
    expect(cooling!.states.outdoorAir!.airflowM3PerS).toBe(0.118);
    expect(zones).toEqual([{ zoneName: "Z1", coolingUnmetHours: 0.5, heatingUnmetHours: 0, dryBulbC: 24.6, relativeHumidityPct: 57, maxRelativeHumidityPct: 57 }]);
    expect(unavailable).toEqual([{ field: "heating", reason: "The heating coil never ran on the simulated design days." }]);
  });

  it("splits compressor hours by mode, leaving out the runtime EnergyPlus keeps after the coil stops", () => {
    // Normal 0.1 + 0.25 × 0.4 + 0.2 × 0.5; hot gas reheat 0.25 × 0.6; subcooling 0.2 × 0.5.
    expect(read(eso()).dehumidification).toEqual({ setpointRhPct: 55, hours: { cooling: 0.3, subcooling: 0.1, hot_gas_reheat: 0.15 }, atPeak: { mode: "hot_gas_reheat", share: 0.6 }, peakReheatW: 4200 });
  });

  it("holds null, with the reason, for what EnergyPlus did not report", () => {
    const latent = read(eso(without("COIL|Cooling Coil Latent Cooling Rate")));
    expect(latent.cooling).toBeNull();
    expect(latent.unavailable).toContainEqual({ field: "cooling.latentW", reason: "EnergyPlus did not report Cooling Coil Latent Cooling Rate for COIL." });
    const unmet = read(eso({ ...STEPS, "Z1|Zone Cooling Setpoint Not Met Time": [0, 0.25, 0.25] }));
    expect(unmet.zones[0]!.coolingUnmetHours).toBeNull();
    expect(unmet.unavailable.map((u) => u.reason).join()).toMatch(/Not Met Time for Z1 is missing or repeated at some timesteps/);
  });

  it("does not guess a capacity when the reheat coil's mode is missing", () => {
    const got = read(eso(without("COIL|SubcoolReheat Cooling Coil Operation Mode")));
    expect(got).toMatchObject({ dehumidification: null, cooling: { coilTotalW: 9000, available: null, loadFraction: null } });
    expect(got.unavailable.map((u) => u.reason).join()).toMatch(/did not report the reheat coil's mode/);
  });

  it("reads nothing from a file cut short, or none", () => {
    for (const [text, reason] of [[eso(STEPS, false), /cut short/], [undefined, /returned no time series/]] as const) {
      const got = read(text);
      expect(got).toMatchObject({ cooling: null, heating: null, dehumidification: null });
      expect(got.unavailable[0]).toMatchObject({ field: "all", reason: expect.stringMatching(reason) });
    }
  });

  it("checks the raw EnergyPlus temperatures before rounding for display", () => {
    const edge = read(eso({ ...STEPS, "COND|System Node Temperature": Array(4).fill(C(105)) }));
    expect(edge.cooling?.available?.stage).toBe(2);
    const past = read(eso({ ...STEPS, "ON|System Node Wetbulb Temperature": Array(4).fill(C(72.001)) }));
    expect(past.cooling).toMatchObject({ available: null, loadFraction: null });
  });

  it("does not substitute other data for missing condenser readings or reheat curves", () => {
    const missing = read(eso(without("COND|System Node Temperature")));
    expect(missing.cooling).toMatchObject({ outdoorDryBulbC: null, available: null, loadFraction: null });
    const noReheat = read(eso(), { ...SYSTEM, coolingTables: tablesOf(syntheticSpec()) });
    expect(noReheat.cooling).toMatchObject({ available: null, loadFraction: null });
    expect(noReheat.unavailable.map(u => u.reason).join()).toMatch(/reheat/);
  });

  it("gives no available capacity without a table, or outside it", () => {
    const { coolingTables: _none, ...bare } = SYSTEM;
    const got = read(eso(), bare);
    expect(got.cooling).toMatchObject({ coilTotalW: 9000, available: null, loadFraction: null });
    expect(got.unavailable.map((u) => u.reason).join()).toMatch(/no published capacity table/);
    const hot = read(eso({ ...STEPS, "COND|System Node Temperature": [C(115), C(115), C(115), C(115)] }));
    expect(hot.cooling).toMatchObject({ available: null, loadFraction: null });
    expect(hot.unavailable.map((u) => u.reason).join()).toMatch(/outside the published 75 to 105 °F/);
  });

  it("reads the heat a return plenum adds, from the rooms' air to the air leaving it", () => {
    const withPlenum: HvacReportSystem = {
      ...SYSTEM,
      zoneNames: ["Z1", "Z2"],
      returnPlenums: [{ plenumSpaceId: "sp-p" as ElementId, zoneName: "ZP", airLoopName: "RTU_RTU-1", outletNode: "POUT", rooms: [{ spaceId: "s1" as ElementId, zoneName: "Z1", returnNode: "R1" }, { spaceId: "s2" as ElementId, zoneName: "Z2", returnNode: "R2" }] }],
    };
    const flat = (v: number): readonly number[] => [v, v, v, v];
    const plenum = {
      "Z2|Zone Cooling Setpoint Not Met Time": flat(0), "Z2|Zone Heating Setpoint Not Met Time": flat(0), "Z2|Zone Mean Air Temperature": flat(23.6), "Z2|Zone Air Relative Humidity": flat(50),
      "ZP|Zone Mean Air Temperature": flat(26.3),
      "POUT|System Node Temperature": flat(26.2), "POUT|System Node Humidity Ratio": flat(0.01), "POUT|System Node Mass Flow Rate": flat(1),
      "R1|System Node Mass Flow Rate": flat(0.75), "R2|System Node Mass Flow Rate": flat(0.25),
    };
    expect(new Set(hvacReportSeries(withPlenum).map(([k, v]) => `${k}|${v}`))).toEqual(new Set(Object.keys({ ...STEPS, ...plenum })));
    // Rooms at the coil's peak: 0.75 × 24.6 + 0.25 × 23.6 = 24.35 °C. Moist air at 0.01 kg/kg: 1006 + 1860 × 0.01 J/kg·K, so 1 kg/s × 1024.6 × 1.85 K.
    const got = read(eso({ ...STEPS, ...plenum }), withPlenum);
    expect(got.returnPlenums).toEqual([{ spaceId: "sp-p", zoneName: "ZP", roomZoneNames: ["Z1", "Z2"], airDryBulbC: 26.3, roomsDryBulbC: 24.35, leavingDryBulbC: 26.2, heatPickupW: expect.closeTo(1895.5, 0) }]);

    // The compiled plenum has only room returns and one outlet. A missing,
    // reversed or unbalanced flow must not become a heat gain or a credit.
    for (const [inlet, outlet, humidity] of [[0.25, 0, 0.01], [0.25, 2, 0.01], [-0.25, 0.5, 0.01], [0.25, 1, -0.01]] as const) {
      const invalid = read(eso({ ...STEPS, ...plenum,
        "R2|System Node Mass Flow Rate": flat(inlet), "POUT|System Node Mass Flow Rate": flat(outlet), "POUT|System Node Humidity Ratio": flat(humidity),
      }), withPlenum);
      expect(invalid.returnPlenums[0]?.heatPickupW).toBeNull();
      expect(invalid.unavailable.some((u) => u.field === "returnPlenums.ZP.heatPickupW")).toBe(true);
    }
    const cooler = read(eso({ ...STEPS, ...plenum, "POUT|System Node Temperature": flat(23.35) }), withPlenum);
    expect(cooler.returnPlenums[0]?.heatPickupW).toBeCloseTo(-1024.6, 1);

    const { "R2|System Node Mass Flow Rate": _gone, ...missing } = plenum;
    const unknown = read(eso({ ...STEPS, ...missing }), withPlenum);
    expect(unknown.returnPlenums[0]).toMatchObject({ roomsDryBulbC: null, heatPickupW: null, leavingDryBulbC: 26.2 });
    expect(unknown.unavailable.map((u) => u.reason).join()).toMatch(/did not report System Node Mass Flow Rate for R2/);
  });
});
