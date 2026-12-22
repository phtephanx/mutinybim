// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Room supply airflow comes from the room's own load. The outdoor air's load is on the coil:
 * the air reaches the room already cooled or heated, so it must not raise the room's airflow.
 *
 * Worked by hand, two rooms with no outside walls at sea level, 23.9 °C and 50 % RH inside,
 * 35 °C outside in summer and −10 °C in winter:
 *
 *   Room air: psat(23.9 °C) = 2.967 kPa, W = 0.62195 × 1.4835 / (101.325 − 1.4835) = 0.00924 kg/kg,
 *   v = 0.28706 × 297.05 × (1 + 1.6078 × 0.00924) / 101.325 = 0.8541 m³ per kg of dry air: 1.171 kg/m³.
 *   Cooling divisor = 1.171 × 1006 × 11.1 = 13,076 W per m³/s.
 *
 *   Room A  10 people × 73 W + 1,000 W lights + 1,000 W equipment = 2,730 W → 0.2088 m³/s (442 cfm)
 *   Room B  600 W equipment                                       =   600 W → 0.0459 m³/s ( 97 cfm)
 *
 *   Outdoor air 0.100 and 0.040 m³/s. Vou = 0.140, Vps = 0.2547, Xs = 0.550,
 *   Zpz(B) = 0.040 / 0.0459 = 0.872, Ev = 1 + 0.550 − 0.872 = 0.678, Vot = 0.140 / 0.678 = 0.2065 m³/s (438 cfm).
 *
 * With the outdoor air's load left in, the rooms read 0.304 and 0.084 m³/s (645 and 178 cfm), Ev reads
 * 0.885 and Vot 0.158 m³/s (335 cfm): 23 % less outdoor air than the system needs.
 */
import {
  asElementId,
  asRevision,
  DEFAULT_SETTINGS,
  executeCommand,
  extractModelAnalyticalBoundaries,
  withUpgradePolicy,
  type Command,
  type ModelState,
} from "@permitzip/bim-kernel";
import { evaluateAnalyticalDesignDaySpaces } from "@permitzip/bim-pack-thermal";
import { convert } from "@permitzip/bim-units";
import { evaluateMultiZoneVentilation } from "../src/calc/ventilation/multi-zone";

const OUTDOOR_AIR: Readonly<Record<string, number>> = { "sp-a": 0.1, "sp-b": 0.04 };

function twoInteriorRooms(): ModelState {
  let model: ModelState = { modelId: "room-airflow", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const apply = (command: Command): void => {
    const result = withUpgradePolicy(() => true, () => executeCommand(model, command));
    if (!result.ok) throw new Error(result.error.message);
    model = result.model;
  };
  const L1 = asElementId("L1");
  const rect = (x: number, w: number) => [{ x, y: 0 }, { x: x + w, y: 0 }, { x: x + w, y: 10_000 }, { x, y: 10_000 }];
  apply({ type: "create_level", levelId: L1, name: "Level 1", elevationMm: 0 });
  apply({
    type: "set_site_location",
    location: { latitudeDeg: 37.5, longitudeDeg: -77.4, elevationMm: 0, timeZoneOffsetHours: -5, label: "Sea level" },
    designConditions: [
      { id: "summer", label: "Summer", season: "summer", basis: "cooling_dry_bulb", dryBulbC: 35, wetBulbC: 24.4, dailyRangeC: 11.1, month: 7, day: 21 },
      { id: "winter", label: "Winter", season: "winter", basis: "heating_dry_bulb", dryBulbC: -10, month: 1, day: 21 },
    ],
  });
  apply({
    type: "create_space",
    spaces: [
      { spaceId: asElementId("sp-a"), levelId: L1, number: "101", name: "Room A", ceilingHeightMm: 3000, outline: rect(0, 10_000) },
      { spaceId: asElementId("sp-b"), levelId: L1, number: "102", name: "Room B", ceilingHeightMm: 3000, outline: rect(20_000, 5_000) },
    ],
  });
  const withLoads = (id: string, occupants: number, lighting: number, plug: number) => {
    const el = model.elements[asElementId(id)];
    if (el?.kind !== "space") throw new Error(id);
    return { ...el, occupants, values: { "thermal.lighting_w_per_m2": lighting, "thermal.equipment_w_per_m2": plug } };
  };
  return { ...model, elements: { ...model.elements, "sp-a": withLoads("sp-a", 10, 10, 10), "sp-b": withLoads("sp-b", 0, 0, 12) } };
}

/** The two rooms with every outside surface taken off, so only people, lights and equipment load them. */
function solve(options: { readonly outdoorAir?: boolean; readonly supplyAirDeltaTC?: number } = {}) {
  const model = twoInteriorRooms();
  const extracted = extractModelAnalyticalBoundaries(model);
  const boundaries = { ...extracted, spaces: extracted.spaces.map((s) => ({ ...s, surfaces: [] })) };
  const { spaces } = evaluateAnalyticalDesignDaySpaces({
    model,
    boundaries,
    outdoorAirM3PerSForSpace: (id) => (options.outdoorAir === false ? 0 : OUTDOOR_AIR[id]),
    ...(options.supplyAirDeltaTC !== undefined ? { supplyAirDeltaTC: options.supplyAirDeltaTC } : {}),
  });
  const [a, b] = ["sp-a", "sp-b"].map((id) => spaces.find((s) => s.spaceId === id));
  if (!a || !b) throw new Error("both rooms should solve");
  return { a, b };
}

describe("room supply airflow", () => {
  it("is the room's own load over the supply air difference, with the outdoor air's load left on the coil", () => {
    const { a, b } = solve();
    expect(a.supplyAirflowM3PerS).toBeCloseTo(0.2088, 3);
    expect(b.supplyAirflowM3PerS).toBeCloseTo(0.0459, 3);
    // The coil still carries the outdoor air: 2,730 W in the room plus about 1,250 W of outdoor air.
    expect(a.components.ventilationSensibleW).toBeGreaterThan(1200);
    expect(a.coolingSensibleW).toBeCloseTo(2730 + a.components.ventilationSensibleW, 0);
  });

  it("says what set it and the supply air it assumes, and follows a warmer supply", () => {
    const { a } = solve();
    expect(a.airflowBasis).toMatchObject({ governedBy: "cooling", roomCoolingSensibleW: 2730, roomHeatingW: 0, coolingSupplyDeltaTC: 11.1 });
    expect(a.airflowBasis.coolingSupplyTempC).toBeCloseTo(12.8, 6);
    // 60 °F supply air into a 75 °F room is 15 °F, not 20 °F: a third more air for the same room load.
    const warm = solve({ supplyAirDeltaTC: (15 * 5) / 9 }).a;
    expect(warm.supplyAirflowM3PerS / a.supplyAirflowM3PerS).toBeCloseTo(11.1 / ((15 * 5) / 9), 4);
    expect(warm.coolingSensibleW).toBe(a.coolingSensibleW);
    expect(solve({ supplyAirDeltaTC: 33 }).a.airflowBasis.governedBy).toBe("ventilation");
  });

  it("does not change when outdoor air is added, until outdoor air is the larger airflow", () => {
    expect(solve().a.supplyAirflowM3PerS).toBeCloseTo(solve({ outdoorAir: false }).a.supplyAirflowM3PerS, 6);
  });

  it("leaves outdoor air out of the heating airflow: a room with no heat loss needs none", () => {
    // Heating only outdoor air to room temperature is coil work, so at a wide cooling difference the
    // ventilation minimum sets the airflow. The old rule read 0.188 m³/s of "heating" airflow here.
    const { a } = solve({ supplyAirDeltaTC: 33 });
    expect(a.supplyAirflowM3PerS).toBeCloseTo(0.1, 4);
  });

  it("gives the ASHRAE 62.1 check the airflow the zones really get", () => {
    const { a, b } = solve();
    const system = evaluateMultiZoneVentilation({
      systemLabel: "Unit",
      zones: [a, b].map((s) => ({
        zoneId: s.spaceId,
        name: s.spaceId,
        vozCfm: convert(OUTDOOR_AIR[s.spaceId] ?? 0, "m3/s", "cfm"),
        primaryAirflowVpzCfm: convert(s.supplyAirflowM3PerS, "m3/s", "cfm"),
      })),
    });
    expect(system.ev).toBeCloseTo(0.678, 2);
    expect(convert(system.votCfm ?? 0, "cfm", "m3/s")).toBeCloseTo(0.2065, 3);
  });
});
