// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * A saved room load says how its airflow was sized, so an airflow saved while
 * room airflow could still count the outdoor air's load is told apart.
 */
import { asElementId, asRevision, channelValueIn, DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type LoadPointElement, type ModelState } from "@permitzip/bim-kernel";
import {
  AnalyticalDesignDaySolver,
  buildThermalLoadWritebackCommands,
  compileModelToEpJson,
  outOfDateAirflowMessage,
  planThermalLoadWriteback,
  savedAirflowBasis,
  savedAirflowIsOutOfDate,
  thermalLoadBag,
  THERMAL_WRITEBACK_CHANNELS,
  type EpJsonCompileOptions,
  type ThermalSolveResult,
} from "../src";

const ROOM = asElementId("sp-1");

function apply(model: ModelState, commands: readonly Command[]): ModelState {
  return commands.reduce((m, command) => {
    const result = withUpgradePolicy(() => true, () => executeCommand(m, command));
    if (!result.ok) throw new Error(result.error.message);
    return result.model;
  }, model);
}

function oneRoom(): ModelState {
  const L1 = asElementId("L1");
  return apply({ modelId: "load-record", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }, [
    { type: "create_level", levelId: L1, name: "Level 1", elevationMm: 0 },
    { type: "create_space", spaces: [{ spaceId: ROOM, levelId: L1, number: "101", name: "Office", ceilingHeightMm: 3000, outline: [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 6000 }, { x: 0, y: 6000 }] }] },
  ]);
}

const loadPoint = (model: ModelState): LoadPointElement => {
  const load = Object.values(model.elements).find((e): e is LoadPointElement => e.kind === "load_point");
  if (!load) throw new Error("no saved load");
  return load;
};

describe("saved room airflow", () => {
  it("is saved with the room's own loads and the supply air it assumes, and reads back current", async () => {
    const model = oneRoom();
    const solved = await new AnalyticalDesignDaySolver().solve({ model, supplyAirDeltaTC: 8, supplyAirHeatingDeltaTC: 15 });
    const saved = loadPoint(apply(model, buildThermalLoadWritebackCommands(model, solved)));
    const basis = savedAirflowBasis(saved);
    expect(basis).toMatchObject({ coolingSupplyDeltaTC: 8, heatingSupplyDeltaTC: 15 });
    // The saved coil load holds the outdoor air; the room's own load does not.
    expect(basis?.roomCoolingSensibleW).toBeGreaterThan(0);
    expect(basis?.roomCoolingSensibleW).toBeLessThan(solved.spaces[0]?.coolingSensibleW ?? 0);
    expect(savedAirflowIsOutOfDate(saved)).toBe(false);
  });

  it("is not described by channels a reference result left behind when EnergyPlus writes over it, and the second save is no change", async () => {
    const model = oneRoom();
    const solved = await new AnalyticalDesignDaySolver().solve({ model });
    const first = apply(model, buildThermalLoadWritebackCommands(model, solved));
    const native: ThermalSolveResult = { ...solved, engine: "energyplus_native", spaces: solved.spaces.map(({ airflowBasis: _, ...s }) => ({ ...s, supplyAirflowM3PerS: 0.5 })) };
    const second = apply(first, buildThermalLoadWritebackCommands(first, native));
    expect(channelValueIn(loadPoint(second).values, THERMAL_WRITEBACK_CHANNELS.supplyAirflow)).toBe(0.5);
    expect(savedAirflowBasis(loadPoint(second))).toBeNull();
    expect(savedAirflowIsOutOfDate(loadPoint(second))).toBe(false);
    expect(buildThermalLoadWritebackCommands(second, native)).toEqual([]);
  });

  it("holds a load over 1 MW whole", () => {
    const bag = thermalLoadBag({ coolingSensibleW: 1_500_000, coolingLatentW: 0, coolingTotalW: 1_500_000, heatingTotalW: 0, supplyAirflowM3PerS: 100 });
    expect(channelValueIn(bag, THERMAL_WRITEBACK_CHANNELS.coolingTotal)).toBe(1_500_000);
  });

  it("keeps a large room load and treats a missing or zero supply difference as unresolved", () => {
    const basis = { roomCoolingSensibleW: 1_500_000, roomHeatingW: 1_230_000, coolingSupplyDeltaTC: 11.1, heatingSupplyDeltaTC: 18.9 };
    const loads = { coolingSensibleW: 1_500_000, coolingLatentW: 0, coolingTotalW: 1_500_000, heatingTotalW: 1_230_000, supplyAirflowM3PerS: 120 };
    const saved = { basis: "calc" as const, source: { kind: "calc" as const, ref: "thermal-loads:summer" } };
    expect(savedAirflowBasis({ ...saved, values: thermalLoadBag({ ...loads, airflowBasis: basis }) })).toEqual(basis);
    expect(savedAirflowIsOutOfDate({ ...saved, values: thermalLoadBag({ ...loads, airflowBasis: { ...basis, coolingSupplyDeltaTC: 0 } }) })).toBe(true);
  });

  it("updates one existing panel record without touching a different load with the expected ID", async () => {
    const model = oneRoom();
    const solved = await new AnalyticalDesignDaySolver().solve({ model });
    const saved = apply(model, buildThermalLoadWritebackCommands(model, solved, { idPrefix: "lp-thermal-" }));
    const old = loadPoint(saved);
    const manual: LoadPointElement = { ...old, id: asElementId("lp:thermal:sp-1"), source: { kind: "calc", ref: "equipment:test" } };
    const panel: LoadPointElement = { ...old, source: { kind: "calc", ref: "thermal-loads:summer" } };
    const mixed = { ...saved, elements: { ...saved.elements, [manual.id]: manual, [panel.id]: panel } };
    const plan = planThermalLoadWriteback(mixed, solved);
    expect(plan.commands).toMatchObject([{ type: "edit_load_point", loadId: panel.id }]);
    const updated = apply(mixed, plan.commands);
    expect(updated.elements[manual.id]).toEqual(manual);
    expect(buildThermalLoadWritebackCommands(updated, solved)).toEqual([]);
    const duplicate = { ...mixed, elements: { ...mixed.elements, [manual.id]: { ...old, id: manual.id } } };
    expect(planThermalLoadWriteback(duplicate, solved)).toMatchObject({ commands: [], skipped: [{ spaceId: ROOM, reason: expect.stringContaining("multiple calculated") }] });
  });

  it("refuses conflicting results for one room before creating or editing its record", async () => {
    const model = oneRoom();
    const solved = await new AnalyticalDesignDaySolver().solve({ model });
    const saved = apply(model, buildThermalLoadWritebackCommands(model, solved));
    const repeated = { ...solved, spaces: [...solved.spaces, ...solved.spaces.map((space) => ({ ...space, coolingTotalW: 12_345 }))] };
    for (const target of [model, saved]) {
      expect(planThermalLoadWriteback(target, repeated)).toMatchObject({
        commands: [], skipped: [{ spaceId: ROOM, reason: expect.stringContaining("more than once") }],
      });
    }
  });

  it("does not overwrite a different room or save an unavailable airflow as zero", async () => {
    const model = oneRoom();
    const solved = await new AnalyticalDesignDaySolver().solve({ model });
    const old = loadPoint(apply(model, buildThermalLoadWritebackCommands(model, solved)));
    const other: LoadPointElement = { ...old, anchor: { kind: "space", id: asElementId("other") } };
    const mixed = { ...model, elements: { ...model.elements, [old.id]: other } };
    expect(buildThermalLoadWritebackCommands(mixed, solved)).toMatchObject([{ type: "create_load", loads: [{ id: old.id + ":2" }] }]);
    const invalid = { ...solved, spaces: solved.spaces.map((s) => ({ ...s, supplyAirflowM3PerS: NaN })) };
    expect(planThermalLoadWriteback(model, invalid)).toMatchObject({ commands: [], skipped: [{ spaceId: ROOM }] });
  });

  it("is out of date when the calculation or the loads panel saved it without them", () => {
    const record = (ref: string, basis: "calc" | "lump" = "calc") => ({ basis, source: { kind: "calc" as const, ref }, values: { cfm: 400 } });
    for (const ref of ["thermal:ashrae_design_day_reference:1a2b", "thermal:ashrae_design_day_reference:script", "thermal:ashrae-design-day:v1", "thermal-loads:summer"]) {
      expect(savedAirflowIsOutOfDate(record(ref))).toBe(true);
    }
    // EnergyPlus sizes a zone's airflow from the zone alone, and a person's own figure is theirs.
    expect(savedAirflowIsOutOfDate(record("thermal:energyplus_native:1a2b"))).toBe(false);
    expect(savedAirflowIsOutOfDate(record("thermal-loads:summer", "lump"))).toBe(false);
    expect(outOfDateAirflowMessage(1, 3)).toMatch(/^1 of 3 room airflows is out of date: .* Run the design-day loads again and save them\.$/);
  });
});

describe("the supply air difference in the EnergyPlus model", () => {
  const sizing = (options: EpJsonCompileOptions) => Object.values(compileModelToEpJson(oneRoom(), options).epJson["Sizing:Zone"] ?? {})[0] as Record<string, unknown>;

  it("sizes the zone airflow with the difference given, and keeps the fixed supply air without one", () => {
    expect(sizing({})).toMatchObject({ zone_cooling_design_supply_air_temperature_input_method: "SupplyAirTemperature", zone_heating_design_supply_air_temperature_input_method: "SupplyAirTemperature" });
    expect(sizing({ supplyAirDeltaTC: 8, supplyAirHeatingDeltaTC: 15 })).toMatchObject({
      zone_cooling_design_supply_air_temperature_input_method: "TemperatureDifference",
      zone_cooling_design_supply_air_temperature_difference: 8,
      zone_heating_design_supply_air_temperature_input_method: "TemperatureDifference",
      zone_heating_design_supply_air_temperature_difference: 15,
    });
  });
});
