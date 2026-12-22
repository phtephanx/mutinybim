// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Unit selection: the air states come from ASHRAE Fundamentals Ch. 1 relations,
 * the coil load closes on the room, outdoor air, plenum and fan heat, and the
 * verdict compares it with the published table at the coil's real entering
 * air. Needs licensed review: a licensed engineer has not reviewed this method.
 *
 * Reference points, published for sea level (14.696 psia):
 * - 80 °F db / 67 °F wb, the AHRI indoor rating condition: humidity ratio
 *   0.0112 lb/lb (EnergyPlus's DX coil holds 0.0111847), enthalpy 31.5 Btu/lb.
 * - 75 °F db / 50 % RH, the usual room condition: 62.6 °F wb, 0.0092 lb/lb, 28.1 Btu/lb.
 * - 95 °F db / 75 °F wb, the AHRI outdoor rating condition: 0.0141 lb/lb, 38.4 Btu/lb.
 */
import { CalcRegistry } from "@permitzip/bim-calc";
import { asRevision, DEFAULT_SETTINGS, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { buildCoolingCapacityTables } from "@permitzip/bim-pack-thermal";
import { convert } from "@permitzip/bim-units";
import { partTypeWith, syntheticShr, syntheticSpec, syntheticTotal, tablesOf } from "../../bim-pack-thermal/__tests__/synthetic-unit-table";
import { enthalpyBtuPerLbFromSI, psychrometricState, selectUnit, UNIT_SELECTION_CALCS, type SelectionCheck, type UnitSelectionCooling, type UnitSelectionInput, type UnitSelectionResult } from "../src/calc/psychrometrics";

const C = (f: number): number => convert(f, "degF", "degC");
const SEA_LEVEL = 101_325;
const plain = tablesOf(syntheticSpec());
const reheat = tablesOf(syntheticSpec(true));

const BASE: UnitSelectionCooling = {
  outdoorDryBulbC: C(95),
  outdoorWetBulbC: C(75),
  roomDryBulbC: C(75),
  roomRelativeHumidity: 0.5,
  outdoorAirCfm: 200,
  roomSensibleBtuh: 32_000,
  roomLatentBtuh: 5_000,
  fanW: 700,
  fanPosition: "blow_through",
};
const select = (over: Partial<UnitSelectionCooling> = {}, rest: Partial<UnitSelectionInput> = {}): UnitSelectionResult =>
  selectUnit({ tables: plain, barometricPressurePa: SEA_LEVEL, cooling: { ...BASE, ...over }, ...rest });
const check = (r: UnitSelectionResult, id: SelectionCheck["id"]): SelectionCheck => r.checks.find((c) => c.id === id)!;
const state = (r: UnitSelectionResult, point: string) => r.states.find((s) => s.point === point)!;
const enthalpy = (r: UnitSelectionResult, point: string): number => enthalpyBtuPerLbFromSI(C(state(r, point).dryBulbF), state(r, point).humidityRatio);

describe("published reference points", () => {
  it.each([
    [80, { wetBulbC: C(67) }, 67, 0.0112, 31.5],
    [75, { relativeHumidity: 0.5 }, 62.6, 0.0092, 28.1],
    [95, { wetBulbC: C(75) }, 75, 0.0141, 38.4],
  ])("%s °F", (db, second, wb, w, h) => {
    const s = psychrometricState({ dryBulbC: C(db), ...second, barometricPressurePa: SEA_LEVEL });
    expect(Math.abs(convert(s.wetBulbC, "degC", "degF") - wb)).toBeLessThan(0.1);
    expect(Math.abs(s.humidityRatioKgPerKg - w)).toBeLessThan(0.00006);
    expect(Math.abs(enthalpyBtuPerLbFromSI(s.dryBulbC, s.humidityRatioKgPerKg) - h)).toBeLessThan(0.15);
  });
});

describe("the air path", () => {
  it("mixes, heats and cools the air by the usual hand formulas", () => {
    const r = select({ plenumSensibleBtuh: 3_000 });
    // Return: 3,000 Btu/h into 1,800 cfm is 3,000 / (1.08 × 1,800) = 1.5 °F.
    expect(Math.abs(state(r, "return").dryBulbF - 76.5)).toBeLessThan(0.1);
    // Mixed: (1,800 × 76.5 + 200 × 95) / 2,000 = 78.4 °F.
    expect(Math.abs(state(r, "mixed").dryBulbF - 78.4)).toBeLessThan(0.1);
    // Fan ahead of the coil: 700 W × 3.412 / (1.08 × 2,000) = 1.1 °F.
    expect(Math.abs(state(r, "coil_entering").dryBulbF - 79.5)).toBeLessThan(0.1);
    // Supply: 75 − 32,000 / (1.08 × 2,000) = 60.2 °F.
    expect(Math.abs(state(r, "supply").dryBulbF - 60.2)).toBeLessThan(0.3);
    // Coil total by enthalpy: 4.5 × cfm × Δh, within 1 %.
    const dh = enthalpy(r, "coil_entering") - enthalpy(r, "coil_leaving");
    expect(Math.abs(check(r, "cooling_total").requiredBtuh / (4.5 * 2000 * dh) - 1)).toBeLessThan(0.01);
  });

  it("closes: the coil takes out the room, outdoor air, plenum and fan heat", () => {
    const r = select({ plenumSensibleBtuh: 3_000 });
    const fan = convert(700, "W", "Btu/h");
    // Outdoor air by enthalpy against the room, plus everything put into the air.
    const oa = 4.5 * 200 * (enthalpy(r, "outdoor") - enthalpy(r, "room"));
    expect(Math.abs(check(r, "cooling_total").requiredBtuh / (32_000 + 5_000 + 3_000 + fan + oa) - 1)).toBeLessThan(0.01);
  });

  it("puts a draw-through fan's heat after the coil, for the same total", () => {
    const blow = select();
    const draw = select({ fanPosition: "draw_through" });
    expect(state(draw, "coil_entering").dryBulbF).toBeCloseTo(state(draw, "mixed").dryBulbF, 9);
    expect(state(draw, "supply").dryBulbF - state(draw, "coil_leaving").dryBulbF).toBeCloseTo(state(blow, "coil_entering").dryBulbF - state(blow, "mixed").dryBulbF, 1);
    expect(Math.abs(check(draw, "cooling_total").requiredBtuh / check(blow, "cooling_total").requiredBtuh - 1)).toBeLessThan(0.002);
  });
});

describe("the verdict", () => {
  it("compares with the table at the coil's entering air, not the rating point", () => {
    const r = select();
    const on = state(r, "coil_entering");
    const total = syntheticTotal(2, on.wetBulbF, 95);
    expect(Math.abs(check(r, "cooling_total").availableBtuh! / total - 1)).toBeLessThan(1e-9);
    expect(Math.abs(check(r, "cooling_sensible").availableBtuh! / (total * syntheticShr(on.wetBulbF, on.dryBulbF)) - 1)).toBeLessThan(0.01);
    expect(total).toBeLessThan(60_000);
    expect(r.stages.map((s) => s.stage)).toEqual([1, 2]);
  });

  it.each(["blow_through", "draw_through"] as const)("uses the stated %s fan watts once at the selected stage", (fanPosition) => {
    const at = (watts: number) => select({ fanPosition, stageFanWatts: [{ stage: 1, watts }] });
    const a = at(0);
    const b = at(200);
    expect(b.stages[0]!.availableTotalBtuh).toBeGreaterThan(0);
    expect(b.stages[0]!.requiredTotalBtuh! - a.stages[0]!.requiredTotalBtuh!).toBeCloseTo(convert(200, "W", "Btu/h"), 0);
    expect(b.stages[1]).toEqual(select({ fanPosition }).stages[1]);
    expect(() => at(-1)).toThrow(/fan power/i);
  });

  it("requires one unambiguous fan duty per published lower stage", () => {
    for (const ids of [[1, 1], [2], [3]]) {
      expect(() => select({ stageFanWatts: ids.map((stage) => ({ stage, watts: 50 })) })).toThrow(/stage fan power/i);
    }
  });

  it("uses a pressure-specific table only inside its documented range, including both boundaries", () => {
    const tablePressure = { source: plain.source, minPa: 96_000, maxPa: 97_000 };
    const at = (barometricPressurePa: number) => select({}, { tablePressure, barometricPressurePa }).stages[1]!;
    for (const p of [96_000, 97_000]) expect(at(p).availableTotalBtuh).toBeGreaterThan(0);
    for (const p of [95_999, 97_001, SEA_LEVEL]) expect(at(p).availableTotalBtuh).toBeNull();
    expect(() => select({}, { tablePressure: { ...tablePressure, source: "Other unit" } })).toThrow(/source/);
    expect(() => select({}, { tablePressure: { ...tablePressure, minPa: SEA_LEVEL } })).toThrow(/range/);
  });

  it("does not infer a project fan curve from the full-flow input or the rating fan deduction", () => {
    const ratedFan = convert(450, "W", "Btu/h");
    const spec = syntheticSpec();
    const net = tablesOf({ ...spec, basis: "net", stages: spec.stages.map((stage) => ({
      ...stage, indoorFanW: 450, rows: stage.rows.map((r) => ({ ...r, totalBtuh: r.totalBtuh - ratedFan, sensibleBtuh: r.sensibleBtuh - ratedFan })),
    })) });
    const gross = select({ fanW: 900 });
    const result = select({ fanW: 900 }, { tables: net });
    expect(result.stages[0]).toMatchObject({ requiredTotalBtuh: null, availableTotalBtuh: null, reason: expect.stringContaining("fan heat") });
    expect(check(result, "cooling_total").availableBtuh).toBeCloseTo(check(gross, "cooling_total").availableBtuh!, 4);
    expect(check(result, "cooling_total").requiredBtuh).toBeCloseTo(check(gross, "cooling_total").requiredBtuh, 4);
  });

  it("fails a short unit with the shortfall", () => {
    const r = select({ roomSensibleBtuh: 52_000 });
    const c = check(r, "cooling_sensible");
    expect(r.verdict).toBe("fail");
    expect(c.status).toBe("fail");
    expect(c.marginBtuh).toBeCloseTo(c.availableBtuh! - c.requiredBtuh, 6);
    expect(r.summary).toContain(`sensible cooling is short by ${Math.round(-c.marginBtuh!).toLocaleString("en-US")} Btu/h`);
    expect(r.balance.roomRelativeHumidityPct).toBeNull();
  });

  it("is not verified, never a pass, when the table doesn't cover the condition", () => {
    const r = select({ outdoorDryBulbC: C(112), outdoorWetBulbC: C(75) });
    expect(r.verdict).toBe("not_verified");
    expect(check(r, "cooling_total")).toMatchObject({ status: "not_verified", availableBtuh: null, marginBtuh: null });
    expect(r.summary).toContain("outdoor temperature 112 °F is outside the published 75 to 105 °F");
  });

  it.each([
    [300_000, 55_000, /moisture/],
    [100_000, 78_000, /saturation/],
  ] as const)("withholds a pass for impossible full-load leaving air at %d Btu/h", (totalBtuh, sensibleBtuh, reason) => {
    const spec = syntheticSpec();
    const tables = tablesOf({ ...spec, stages: spec.stages.map(stage => ({
      ...stage, rows: stage.rows.map(row => ({ ...row, totalBtuh, sensibleBtuh })),
    })) });
    const r = select({}, { tables });
    expect(r.verdict).toBe("not_verified");
    expect(r.summary).toMatch(reason);
    expect(r.fullLoadLeaving).toBeNull();
    expect(check(r, "cooling_total").availableBtuh).toBeNull();
  });

  it("reports the humidity the room settles at, and accepts it only up to the stated limit", () => {
    const wet = select({ roomLatentBtuh: 12_000 });
    expect(check(wet, "cooling_latent").status).toBe("fail");
    const settles = wet.balance.roomRelativeHumidityPct!;
    expect(settles).toBeGreaterThan(52);
    expect(select({ roomLatentBtuh: 12_000, maxRoomRelativeHumidity: settles / 100 + 0.01 }).verdict).toBe("pass");
    expect(select({ roomLatentBtuh: 12_000, maxRoomRelativeHumidity: settles / 100 - 0.01 }).verdict).toBe("fail");
    // At that humidity the moisture the coil takes out in its running time is the moisture coming in.
    const there = select({ roomLatentBtuh: 12_000, roomRelativeHumidity: settles / 100 });
    expect(Math.abs(check(there, "cooling_latent").marginBtuh!)).toBeLessThan(5);
  });

  it("checks heating with the outdoor air in it, and gives the rise", () => {
    const heating = { outdoorDryBulbC: C(15), roomDryBulbC: C(70), roomLossBtuh: 30_000, capacityBtuh: 51_200, outdoorAirCfm: 200, airflowCfm: 2000 };
    const r = select({}, { heating });
    // 30,000 + 1.08 × 200 × 55 = 41,900 Btu/h; rise 51,200 / (1.08 × 2,000) = 23.7 °F.
    expect(Math.abs(check(r, "heating").requiredBtuh / 41_900 - 1)).toBeLessThan(0.01);
    expect(Math.abs(r.heating!.riseF - 23.7)).toBeLessThan(0.3);
    expect(r.heating!.mixedDryBulbF).toBeCloseTo(64.5, 6);
    expect(check(select({}, { heating: { ...heating, capacityBtuh: 40_000 } }), "heating").status).toBe("fail");
  });

  it("refuses inputs that can't be right", () => {
    expect(() => select({ outdoorAirCfm: 2_500 })).toThrow(/outdoor air \(2500 cfm\) is more than the supply airflow/);
    expect(() => select({ outdoorWetBulbC: C(99) })).toThrow(/wet bulb is above dry bulb/);
    expect(() => select({ roomRelativeHumidity: 50 })).toThrow(/fraction/);
    expect(() => select({ humiditySetpoint: 55 })).toThrow(/humidity setpoint is a fraction/);
  });

  it("warns above about 1,000 ft, where the published table needs a correction", () => {
    const high = select({}, { barometricPressurePa: 84_000 });
    expect(high.issues.join()).toMatch(/altitude correction/);
    expect(high.verdict).toBe("not_verified");
    expect(high.fullLoadLeaving).toBeNull();
  });
});

describe("subcooling and hot gas reheat", () => {
  const wet = { roomSensibleBtuh: 16_000, roomLatentBtuh: 9_000 };
  const dry = (over: Partial<UnitSelectionCooling>) => select({ ...wet, ...over }, { tables: reheat });

  it("leaves a unit without a reheat coil alone", () => {
    expect(select(wet).dehumidification).toBeNull();
  });

  it("runs the modes just long enough to hold the thermostat and the humidity setpoint", () => {
    const without = select(wet).balance.roomRelativeHumidityPct!;
    const r = dry({ humiditySetpoint: 0.55 });
    const d = r.dehumidification!;
    expect(without).toBeGreaterThan(55);
    expect(d).toMatchObject({ setpointPct: 55, called: true, holdsBoth: true, roomDrift: { driftF: 0 } });
    expect(r.balance.roomRelativeHumidityPct).toBeCloseTo(55, 6);
    // The mix over the hour meets both loads with the room at 55 %.
    const there = select({ ...wet, roomRelativeHumidity: 0.55 });
    const sum = (k: "sensibleBtuh" | "latentBtuh") => d.modes.reduce((t, m) => t + m.runShare! * m[k]!, 0);
    expect(Math.abs(sum("sensibleBtuh") - check(there, "cooling_sensible").requiredBtuh)).toBeLessThan(1);
    expect(Math.abs(sum("latentBtuh") - check(there, "cooling_latent").requiredBtuh)).toBeLessThan(1);
    expect(d.modes.reduce((t, m) => t + m.runShare!, 0)).toBeLessThanOrEqual(1);
  });

  it("compares the actual hourly mode mix at the accepted condition without approving a negative design margin", () => {
    const r = dry({ humiditySetpoint: 0.55, maxRoomRelativeHumidity: 0.6 });
    const modes = r.dehumidification!.modes;
    const moisture = check(r, "cooling_latent");
    expect(moisture).toMatchObject({ status: "pass", label: "Latent at 55% RH", note: expect.stringContaining("Design moisture shortfall") });
    expect(moisture.availableBtuh).toBeCloseTo(modes.reduce((q, m) => q + m.runShare! * m.latentBtuh!, 0), 5);
    expect(moisture.requiredBtuh).toBeCloseTo(check(select({ ...wet, roomRelativeHumidity: 0.55 }), "cooling_latent").requiredBtuh, 5);
    expect(moisture.marginBtuh).toBeGreaterThanOrEqual(0);
    expect(r.balance.runtimeFraction).toBeCloseTo(modes.reduce((n, m) => n + m.runShare!, 0), 8);
    const missed = dry({ roomSensibleBtuh: 34_000, roomLatentBtuh: 11_500, humiditySetpoint: 0.5, maxRoomRelativeHumidity: 0.6 });
    expect(missed.dehumidification?.holdsBoth).toBe(false);
    expect(missed.verdict).toBe("fail");
  });

  it("withholds a humidity verdict when reheat performance is missing at the requested condition", () => {
    const spec = syntheticSpec(true);
    const partial = tablesOf({ ...spec, stages: spec.stages.map((stage) => ({
      ...stage, hotGasReheat: { rows: stage.hotGasReheat!.rows.filter((row) => row.ewbF <= 62) },
    })) });
    const r = select({ ...wet, humiditySetpoint: 0.55, maxRoomRelativeHumidity: 0.8 }, { tables: partial });
    expect(r.verdict).toBe("not_verified");
    expect(r.balance.roomRelativeHumidityPct).toBeNull();
    expect(check(r, "cooling_latent")).toMatchObject({ status: "not_verified", availableBtuh: null });
  });

  it("takes the setpoint as an input: the modes stay off where normal cooling already holds it", () => {
    const loose = dry({ humiditySetpoint: 0.7 }).dehumidification!;
    expect(loose).toMatchObject({ called: false, holdsBoth: true });
    expect(loose.modes.map((m) => m.runShare! > 0)).toEqual([true, false, false]);
    // Without a setpoint of its own it is the highest accepted humidity.
    expect(dry({ maxRoomRelativeHumidity: 0.6 }).dehumidification!.setpointPct).toBe(60);
  });

  it("gives the air leaving each mode: hot gas reheat dries it without cooling it much", () => {
    const [cool, sub, hot] = dry({ humiditySetpoint: 0.55 }).dehumidification!.modes;
    expect(cool!.leaving!.dryBulbF).toBeLessThan(sub!.leaving!.dryBulbF);
    expect(sub!.leaving!.dryBulbF).toBeLessThan(hot!.leaving!.dryBulbF);
    expect(hot!.latentBtuh!).toBeGreaterThan(cool!.latentBtuh!);
    const entering = state(select({ ...wet, roomRelativeHumidity: 0.55 }), "coil_entering");
    // Sensible heat back out of the leaving air: Δt = q / (1.08 × cfm).
    expect(Math.abs(entering.dryBulbF - hot!.leaving!.dryBulbF - hot!.sensibleBtuh! / (1.08 * 2000))).toBeLessThan(0.1);
  });

  it("when the hour is too short, says where the humidity settles or how far the room drifts", () => {
    const tight = { roomSensibleBtuh: 34_000, roomLatentBtuh: 11_500, humiditySetpoint: 0.5 };
    const r = dry(tight);
    const d = r.dehumidification!;
    expect(d).toMatchObject({ called: true, holdsBoth: false });
    expect(r.balance.roomRelativeHumidityPct!).toBeGreaterThan(50);
    expect(r.balance.roomRelativeHumidityPct!).toBeLessThan(select({ ...wet, ...tight }).balance.roomRelativeHumidityPct!);
    expect(d.roomDrift!.driftF).toBeGreaterThan(0);
    // At the drifted temperature the unit does hold both.
    const drifted = dry({ ...tight, roomDryBulbC: C(75 + d.roomDrift!.driftF + 0.02) });
    expect(drifted.dehumidification!.holdsBoth).toBe(true);
    expect(d.note).toMatch(/Thermostat first, the room settles at [\d.]+% RH\. Humidistat first, the room drifts [\d.]+ °F warmer/);
    // A room that loses heat as it warms drifts less.
    expect(dry({ ...tight, roomUaBtuhPerF: 800 }).dehumidification!.roomDrift!.driftF).toBeLessThan(d.roomDrift!.driftF);
  });

  it("does not turn a unit that is short on sensible into a pass", () => {
    const r = dry({ roomSensibleBtuh: 52_000, humiditySetpoint: 0.55, maxRoomRelativeHumidity: 0.6 });
    expect(r.verdict).toBe("fail");
    expect(r.dehumidification).toMatchObject({ holdsBoth: false, roomDrift: null });
  });
});

describe("mech.unit_selection", () => {
  const registry = new CalcRegistry();
  for (const calc of UNIT_SELECTION_CALCS) registry.register(calc);
  const built = buildCoolingCapacityTables(syntheticSpec(true));
  const type = { id: "type-rtu", kind: "part_type", definition: { familyName: "Rooftop unit", typeName: "Synthetic RTU", category: "mechanical_equipment", geometry: { kind: "empty" }, connectors: [], ...partTypeWith(built.curves, built.stageAirflowCfm, reheat.source) } } as unknown as BimElement;
  const model: ModelState = { modelId: "unit-selection", revision: asRevision(0), elements: { [type.id]: type }, connections: [], settings: DEFAULT_SETTINGS };
  const args = { unit: "type-rtu", outdoor_db_f: 95, outdoor_wb_f: 75, room_db_f: 75, room_rh_pct: 50, max_room_rh_pct: 60, humidity_setpoint_pct: 55, outdoor_air_cfm: 200, room_sensible_btuh: 16_000, room_latent_btuh: 9_000, fan_w: 700, fan_position: "blow_through" };
  const run = (inputs: Record<string, unknown>) => {
    const got = registry.run({ calc: "mech.unit_selection", inputs, model });
    if (!got.ok) throw new Error(got.reason);
    return got.run;
  };

  it("carries stage power and pressure evidence through the registered calculation", () => {
    const got = run({ ...args, barometric_pressure_pa: 97_000, stage_fan_w: [{ stage: 1, watts: 125 }],
      table_pressure: { source: reheat.source, minPa: 96_000, maxPa: 97_000 } });
    expect(got.steps.map(s => s.detail)).toContain("125 W");
    expect(got.steps.some(s => s.detail.includes("97000 Pa") && s.detail.includes(reheat.source))).toBe(true);
    expect(got.detail).toMatchObject({ stages: [ { availableTotalBtuh: expect.any(Number) }, { availableTotalBtuh: expect.any(Number) } ] });
  });

  it("reads the unit's own tables and gives the same answer as the function", () => {
    const got = run(args);
    const values = Object.fromEntries(got.values.map((v) => [v.key, v.value]));
    const direct = select({ roomSensibleBtuh: 16_000, roomLatentBtuh: 9_000, maxRoomRelativeHumidity: 0.6, humiditySetpoint: 0.55 }, { tables: reheat });
    expect(values).toMatchObject({ verdict: "pass", cooling_total_required_btuh: Math.round(check(direct, "cooling_total").requiredBtuh), room_rh_pct: 55, room_drift_f: 0 });
    expect(Number(values.hot_gas_reheat_run_share) + Number(values.subcooling_run_share)).toBeGreaterThan(0);
    expect(got.steps.at(-1)!.detail).toMatch(/Needs licensed review/);
  });

  it("says what is missing instead of guessing", () => {
    expect(run({ ...args, unit: "RTU-9" }).issues[0]!.message).toBe('No unit or part type "RTU-9" in the model.');
    const failed = run({ ...args, room_sensible_btuh: 60_000 });
    expect(failed.issues[0]).toMatchObject({ severity: "error", elementIds: ["type-rtu"] });
  });
});
