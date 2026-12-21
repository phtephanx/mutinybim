/** @jest-environment node */
import { builtinCalcRegistry } from "@permitzip/bim-calc";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";

installFirstPartyAddOns();
const registry = builtinCalcRegistry();
const room = {
  space: "Station 0 day room", basis: "Synthetic ERV-1, design A", indoor_c: 20, outdoor_c: -10,
  surfaces: [{ assembly: "A", net_area_m2: 20, u_w_m2k: 0.5 }],
  air_capacity_j_m3k: 1200, infiltration_m3_s: 0.01, outdoor_air_m3_s: 0.05, erv_effectiveness: 0.8, defrost_bypass_fraction: 0.25,
};
const duty = { heating_w: 1380, cop: 3, fan_w: 90, basis: "Selection A" };
const load = "mech.space_heating_load";
const demand = "mech.heat_pump_electrical";

function value(calc: string, inputs: unknown, key: string, unit = "W") {
  const result = registry.run({ calc, inputs });
  if (!result.ok) throw new Error(result.reason);
  const item = result.run.values.find((v) => v.key === key);
  expect(item?.unit).toBe(unit);
  expect(item?.cite.length).toBeGreaterThan(0);
  return item?.value;
}

it("balances the exposed wall, infiltration and ERV bypass before adding fan power once", () => {
  // 20 × 0.5 × 30 = 300 W. Leakage 0.01 × 1200 × 30 = 360 W.
  // Outdoor air 1800 W with 0.8 × 0.75 recovery leaves 720 W.
  expect(value(load, room, "envelope_w")).toBeCloseTo(300);
  expect(value(load, room, "infiltration_w")).toBeCloseTo(360);
  expect(value(load, room, "recovered_w")).toBeCloseTo(1080);
  expect(value(load, room, "ventilation_w")).toBeCloseTo(720);
  const heat = value(load, room, "heating_w");
  expect(heat).toBeCloseTo(1380);
  expect(value(demand, { ...duty, heating_w: heat }, "electrical_kw", "kW")).toBeCloseTo(0.55);
});

it("never recovers infiltration, and full bypass leaves the whole ventilation load", () => {
  expect(value(load, { ...room, erv_effectiveness: 1, defrost_bypass_fraction: 0 }, "heating_w")).toBeCloseTo(660);
  expect(value(load, { ...room, defrost_bypass_fraction: 1 }, "heating_w")).toBeCloseTo(2460);
  expect(value(load, { ...room, surfaces: [...room.surfaces, { assembly: "B", net_area_m2: 5, u_w_m2k: 2 }] }, "heating_w")).toBeCloseTo(1680);
});

it("reports zero heating on warm days and retains independently stated fan power", () => {
  expect(value(load, { ...room, outdoor_c: 25 }, "heating_w")).toBe(0);
  expect(value(demand, { ...duty, heating_w: 0 }, "electrical_kw", "kW")).toBeCloseTo(0.09);
});

it.each([{ surfaces: [] }, { basis: " " }, { infiltration_m3_s: -1 }, { erv_effectiveness: 1.1 }, { defrost_bypass_fraction: undefined }, { outdoor_air_m3_s: 1e308 }])("refuses ambiguous heating data %j", (change) => {
  expect(registry.run({ calc: load, inputs: { ...room, ...change } }).ok).toBe(false);
});
it.each([{ cop: 0 }, { cop: 1e-320 }, { fan_w: -1 }, { basis: "" }, { heating_w: undefined }])("refuses ambiguous electrical data %j", (change) => {
  expect(registry.run({ calc: demand, inputs: { ...duty, ...change } }).ok).toBe(false);
});
