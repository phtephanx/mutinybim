// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Which EnergyPlus object stands for each section of a packaged unit, and the
 * air each section leaves in each mode. The unit is made up and the series are
 * typed in; runs of the real program are in bim-mcp's energyplus-smoke test.
 */
import { analysisResultOf, analysisResultStatus, asElementId, executeCommand, withUpgradePolicy, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { buildCoolingCapacityTables, compileModelToEpJson, hvacReportSeries, readUnitAirStates, thermalResultWatch, unitAirPath, unitAirStatesCommands, unitSimulationMap, UNIT_AIR_ANALYSIS, type EpJsonObjects, type HvacReportSystem, type ThermalSolveResult, type UnitAirPathSpec } from "../src";
import { partTypeWith, syntheticSpec } from "./synthetic-unit-table";

const core = { version: 1, authoredRev: {} };
const outline = [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 7000 }, { x: 0, y: 7000 }];
const FULL: UnitAirPathSpec = { fan: "blow_through", economizer: true, relief: "barometric", filterMerv: 13, reheat: "hot_gas", heat: "electric", smokeDetectors: ["supply", "return"] };

function modelWith(spec: UnitAirPathSpec, typeValues: Record<string, unknown> = {}, sections = true): ModelState {
  const built = buildCoolingCapacityTables(syntheticSpec(true));
  const table = partTypeWith(built.curves, built.stageAirflowCfm);
  const definition = {
    familyName: "Packaged rooftop unit", typeName: "Made up", category: "mechanical_equipment", geometry: [], symbol: [], tagFields: [],
    connectors: [["sa", "Supply", "supply_air"], ["ra", "Return", "return_air"]].map(([id, label, systemKind]) => ({ id, label, domain: "duct", systemKind, shape: "round", diameter: 300, position: [0, 0, 0], direction: "+z" })),
    ...table,
    typeValues: { ...table.typeValues, heating_type: "electric_resistance", heating_capacity_btuh: 51200, outdoor_cfm: 250, eer2: 11, dehumidification_setpoint_rh_pct: 55, ...typeValues },
    ...(sections ? unitAirPath(spec) : {}),
  };
  const elements = [
    { ...core, id: "L1", kind: "level", name: "L1", elevationMm: 0, buildingStory: true },
    { ...core, id: "A", kind: "space", number: "A", name: "Room", levelId: "L1", bounds: { kind: "outline", outline }, origin: { kind: "drawn" }, ceilingHeightMm: 2700, values: {} },
    { ...core, id: "pt", kind: "part_type", definition },
    { ...core, id: "rtu", kind: "part", typeId: "pt", levelId: "L1", mark: "RTU-1", values: {}, position: { x: 1000, y: 1000 }, rotation: 0 },
  ];
  return { modelId: "unit", revision: 1, connections: [], settings: {}, elements: Object.fromEntries(elements.map((e) => [asElementId(e.id), e as unknown as BimElement])) } as unknown as ModelState;
}
const compile = (spec: UnitAirPathSpec, typeValues?: Record<string, unknown>, sections?: boolean) => {
  const compiled = compileModelToEpJson(modelWith(spec, typeValues, sections), { hvacMode: "auto" });
  const system = compiled.hvacReport[0];
  if (!system) throw new Error(JSON.stringify([compiled.hvacTopology?.equipment, compiled.warnings]));
  return { system, objects: compiled.epJson as EpJsonObjects, definition: unitAirPath(spec) };
};
const nodeOf = (system: HvacReportSystem, id: string) => system.sections!.points.find((p) => p.sectionId === id);

describe("the EnergyPlus object behind each section", () => {
  it("lists the objects of the exported unit, each at its section", () => {
    const { system, objects } = compile(FULL);
    const { parts, notSimulated, mismatches, modes } = system.sections!;
    for (const p of parts) expect(objects[p.objectType]?.[p.objectName]).toBeDefined();
    const at = (id: string | null) => parts.filter((p) => p.sectionId === id).map((p) => p.objectType).sort();
    expect(at("oa_hood")).toEqual(["OutdoorAir:NodeList"]);
    expect(at("oa_damper")).toEqual(["Controller:OutdoorAir"]);
    expect(at("mixing_box")).toEqual(["OutdoorAir:Mixer"]);
    expect(at("supply_fan")).toEqual(["Fan:OnOff"]);
    expect(at("cooling_coil")).toEqual(["Coil:Cooling:DX"]);
    expect(at("reheat_coil")).toEqual(["Coil:Cooling:DX:CurveFit:OperatingMode", "Coil:Cooling:DX:CurveFit:OperatingMode"]);
    expect(at("heating_section")).toEqual(["Coil:Heating:Electric"]);
    expect(at(null)).toEqual(["AirLoopHVAC", "AirLoopHVAC:OutdoorAirSystem", "AirLoopHVAC:UnitarySystem", "AvailabilityManager:Scheduled", "SetpointManager:MixedAir", "SetpointManager:SingleZone:Cooling", "ZoneControl:Humidistat"]);
    expect(notSimulated.map((n) => n.sectionId)).toEqual(["return_air", "return_smoke", "ra_damper", "relief", "filter", "supply_smoke"]);
    expect(mismatches).toEqual([]);
    expect(modes).toEqual(["cooling", "subcooling", "hot_gas_reheat", "economizer", "heating"]);
  });

  it("gives a section one state point when the return and outdoor air enter through the same one", () => {
    const { system, objects, definition } = compile(FULL);
    const ids = ["oa_hood", "mixing_box", "filter", "supply_fan", "cooling_coil", "heating_section"];
    const sections = ids.map((id, order) => ({ ...definition.sections.find((x) => x.id === id)!, order }));
    const ends = [{ kind: "connector" as const, connectorId: "ra" }, ...ids.map((sectionId) => ({ kind: "section" as const, sectionId }))];
    const sectionLinks = ends.slice(1).map((to, i) => ({ id: `l${i}`, from: ends[i]!, to, kind: i === 0 ? ("return" as const) : ("flow" as const) }));
    const points = unitSimulationMap(objects, system.airLoopName, { sections, sectionLinks }).points.map((p) => p.sectionId);
    expect(points).toEqual([...new Set(points)]);
    expect(points).toContain("oa_hood");
  });

  it("does not depend on the words in a section's name", () => {
    const { system, objects, definition } = compile(FULL);
    const renamed = { ...definition, sections: definition.sections.map((s, i) => ({ ...s, name: `Zone fan heater ${i}` })) };
    expect(unitSimulationMap(objects, system.airLoopName, renamed, system.dehumidification!.modes)).toEqual(system.sections);
  });

  it.each(["blow_through", "draw_through"] as const)("runs the air through a %s unit in the part's order", (fan) => {
    const { system, objects } = compile({ ...FULL, fan });
    const unit = Object.values(objects["AirLoopHVAC:UnitarySystem"]!)[0]!;
    const body = (type: string) => Object.values(objects[type]!)[0]! as Record<string, string>;
    const [coil, blower, heat] = [body("Coil:Cooling:DX"), body("Fan:OnOff"), body("Coil:Heating:Electric")];
    expect(unit.fan_placement).toBe(fan === "blow_through" ? "BlowThrough" : "DrawThrough");
    const order = fan === "blow_through"
      ? [blower.air_inlet_node_name, blower.air_outlet_node_name, coil.evaporator_inlet_node_name, coil.evaporator_outlet_node_name, heat.air_inlet_node_name, heat.air_outlet_node_name]
      : [coil.evaporator_inlet_node_name, coil.evaporator_outlet_node_name, heat.air_inlet_node_name, heat.air_outlet_node_name, blower.air_inlet_node_name, blower.air_outlet_node_name];
    expect(order[0]).toBe(unit.air_inlet_node_name);
    expect(order[1]).toBe(order[2]);
    expect(order[3]).toBe(order[4]);
    expect(order[5]).toBe(unit.air_outlet_node_name);
    expect(system.sections!.mismatches).toEqual([]);
    expect(system.nodes.coilEntering).toBe(coil.evaporator_inlet_node_name);
    expect(nodeOf(system, "supply_fan")).toEqual({ sectionId: "supply_fan", node: blower.air_outlet_node_name, ...(fan === "draw_through" ? { except: { heating: expect.stringMatching(/puts the heater before/) } } : {}) });
    expect(nodeOf(system, "heating_section")!.node).toBe(unit.air_outlet_node_name);
  });

  it("names a heater of the wrong kind, and a section nothing simulates", () => {
    const { system } = compile({ ...FULL, heat: "gas" }, { dehumidification_setpoint_rh_pct: undefined });
    expect(system.sections!.mismatches).toEqual([{ sectionId: "heating_section", message: "The part's heat is gas; the simulation runs Coil:Heating:Electric." }]);
    expect(system.sections!.notSimulated.find((n) => n.sectionId === "reheat_coil")?.reason).toMatch(/humidity setpoint/);
    expect(system.sections!.modes).not.toContain("subcooling");
  });

  it("has no map for a part without sections", () => {
    expect(compile(FULL, {}, false).system.sections).toBeUndefined();
  });
});

/** An ESO file with one value per series and timestep; a series not given is constant. */
function eso(system: HvacReportSystem, given: Record<string, readonly number[]>, steps: number, leaveOut: string[] = []): string {
  const names = [...new Set(hvacReportSeries(system).map(([k, v]) => `${k}|${v}`))].filter((n) => !leaveOut.includes(n));
  for (const k of Object.keys(given)) if (!names.includes(k)) throw new Error(`${k} is not asked for`);
  return [
    ...names.map((n, i) => `${100 + i},1,${n.split("|")[0]},${n.split("|")[1]} [] !TimeStep`),
    "End of Data Dictionary",
    "1,SUMMER,  37.54, -77.44,  -5.00,  49.99",
    ...Array.from({ length: steps }, (_, t) => [`2,1,7,21, 0,15,${t * 10}.00,${(t + 1) * 10}.00,SummerDesignDay`, ...names.map((n, i) => `${100 + i},${given[n]?.[t] ?? 0}`)]).flat(),
    "End of Data",
  ].join("\n");
}

describe("the air each section leaves, by mode", () => {
  const { system } = compile(FULL);
  const [coil, fan, heater] = [system.coolingCoilName, system.fanName, system.heatingCoilName!];
  const mixed = nodeOf(system, "mixing_box")!.node!;
  const coilOut = nodeOf(system, "cooling_coil")!.node!;
  const outdoor = system.nodes.outdoorAir!;
  // Timesteps: normal cooling, more of it, subcooling at 0.4 then 0.7 of the hour, free cooling, heating.
  const given = {
    [`${coil}|Cooling Coil Total Cooling Rate`]: [5000, 9000, 8000, 7000, 0, 0],
    [`${coil}|Cooling Coil Sensible Cooling Rate`]: [4000, 7000, 5000, 4000, 0, 0],
    [`${coil}|Cooling Coil Runtime Fraction`]: [0.5, 1, 1, 0.9, 0.9, 0.9],
    [`${coil}|SubcoolReheat Cooling Coil Operation Mode`]: [1, 1, 2, 2, 2, 2],
    [`${coil}|SubcoolReheat Cooling Coil Operation Mode Ratio`]: [0, 0, 0.4, 0.7, 0.7, 0.7],
    [`${system.airLoopName}|Air System Outdoor Air Economizer Status`]: [0, 0, 0, 0, 1, 0],
    [`${heater}|Heating Coil Heating Rate`]: [0, 0, 0, 0, 0, 6000],
    [`${outdoor}|System Node Standard Density Volume Flow Rate`]: [0.1, 0.1, 0.1, 0.1, 0.6, 0.1],
    [`${fan}|Fan Electricity Rate`]: [700, 710, 720, 730, 740, 750],
    [`${mixed}|System Node Temperature`]: [24, 25, 26, 27, 14, 15],
    [`${coilOut}|System Node Temperature`]: [14, 13, 16, 17, 14.5, 15.5],
  };
  const text = eso(system, given, 6);
  const [got] = readUnitAirStates([system], text);
  const value = (mode: string, key: string, quantity: string, from = got) => from!.values.find((v) => v.mode === mode && v.key === key && v.quantity === quantity);

  it("reads each mode at one timestep of the run", () => {
    expect(got!.modes.map((m) => [m.mode, m.at?.time ?? m.reason])).toEqual([
      ["cooling", "07/21 14:20"],
      ["subcooling", "07/21 14:40"],
      ["hot_gas_reheat", "Hot gas reheat did not run in this simulation."],
      ["economizer", "07/21 14:50"],
      ["heating", "07/21 15:00"],
    ]);
    expect(value("cooling", "mixing_box", "dry_bulb")).toMatchObject({ value: 25, unit: "degC" });
    expect(value("cooling", "cooling_coil", "dry_bulb")!.value).toBe(13);
    expect(value("cooling", "cooling_coil", "coil_total")!.value).toBe(9000);
    expect(value("cooling", "supply_fan", "fan_power")!.value).toBe(710);
    expect(value("subcooling", "reheat_coil", "dry_bulb")!.value).toBe(17);
    expect(value("subcooling", "reheat_coil", "run_share")!.value).toBe(0.63);
    expect(value("economizer", "mixing_box", "dry_bulb")!.value).toBe(14);
    expect(value("heating", "heating_section", "coil_total")!.value).toBe(6000);
    expect(value("economizer", "cooling_coil", "coil_total")).toBeUndefined();
  });

  it("does not call it free cooling when a heating coil runs, or when the damper stays at its minimum", () => {
    const status = `${system.airLoopName}|Air System Outdoor Air Economizer Status`;
    const [atMinimum] = readUnitAirStates([system], eso(system, { ...given, [`${outdoor}|System Node Standard Density Volume Flow Rate`]: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1] }, 6));
    const [heated] = readUnitAirStates([system], eso(system, { ...given, [status]: [0, 0, 0, 0, 0, 1], [`${outdoor}|System Node Standard Density Volume Flow Rate`]: [0.1, 0.1, 0.1, 0.1, 0.1, 0.6] }, 6));
    for (const unit of [atMinimum!, heated!]) expect(unit.modes.find((m) => m.mode === "economizer")).toEqual({ mode: "economizer", at: null, reason: "Free cooling without the compressor did not happen in this simulation." });
  });

  it("takes the largest load while the room is at its occupied setpoint, and says when a mode never ran then", () => {
    const zone = system.controlZoneName!;
    const setpoints = { [`${zone}|Zone Thermostat Cooling Setpoint Temperature`]: [24, 28, 28, 24, 24, 24], [`${zone}|Zone Thermostat Heating Setpoint Temperature`]: [21, 21, 21, 21, 21, 15.5] };
    const units = readUnitAirStates([system], eso(system, { ...given, ...setpoints }, 6));
    const mode = (name: string) => units[0]!.modes.find((m) => m.mode === name);
    // The larger load at 14:20 is at the setback setpoint.
    expect(mode("cooling")).toMatchObject({ at: { time: "07/21 14:10" }, occupied: true });
    expect(mode("subcooling")).toMatchObject({ at: { time: "07/21 14:40" }, occupied: true });
    expect(mode("heating")).toMatchObject({ at: { time: "07/21 15:00" }, occupied: false });
    expect(got!.modes.every((m) => m.occupied === undefined)).toBe(true);
  });

  it("passes over the recovery from a night with the unit off when the room later holds its setpoint", () => {
    const zone = system.controlZoneName!;
    const setpoint = { [`${zone}|Zone Thermostat Cooling Setpoint Temperature`]: Array.from({ length: 6 }, () => 24) };
    const modes = (room: number[]) => readUnitAirStates([system], eso(system, { ...given, ...setpoint, [`${zone}|Zone Mean Air Temperature`]: room }, 6))[0]!.modes;
    // 9 kW at 14:20 with the room at 30 °C, 5 kW at 14:10 with it at 24 °C.
    expect(modes([24, 30, 30, 24, 24, 24])[0]).toMatchObject({ mode: "cooling", at: { time: "07/21 14:10" }, occupied: true, settled: true });
    expect(modes([30, 30, 30, 30, 30, 30])[0]).toMatchObject({ mode: "cooling", at: { time: "07/21 14:20" }, occupied: true, settled: false });
  });

  it("says when a unit with two cooling stages is simulated as one", () => {
    const { system: staged } = compile({ ...FULL, coolingStages: 2 });
    expect(staged.sections!.mismatches).toEqual([{ sectionId: "cooling_coil", message: expect.stringMatching(/2 cooling stages. It is simulated as one stage, at full airflow, because EnergyPlus's reheat coil runs at one stage only/) }]);
  });

  it("reads hot gas reheat as the refrigerant's, never as a gas burner", () => {
    const heatIn = (spec: UnitAirPathSpec) => compile(spec, { heating_type: undefined, heating_capacity_btuh: undefined }).objects;
    const electric = heatIn(FULL);
    expect(Object.keys(electric["Coil:Heating:Electric"] ?? {})).toHaveLength(1);
    expect(electric["Coil:Heating:Fuel"]).toBeUndefined();
    const noHeat: UnitAirPathSpec = { fan: "blow_through", economizer: true, reheat: "hot_gas" };
    // With no heater listed the export asks for the type; it does not add a furnace.
    expect(() => heatIn(noHeat)).toThrow(/heating type unknown/);
  });

  it("gives no number between coils EnergyPlus models as one, nor for a mode that did not run", () => {
    expect(value("subcooling", "cooling_coil", "dry_bulb")).toMatchObject({ value: null, reason: expect.stringMatching(/as one, so it reports no air between them/) });
    const idle = got!.values.filter((v) => v.mode === "hot_gas_reheat");
    expect(idle.length).toBeGreaterThan(20);
    expect(idle.every((v) => v.value === null && v.reason === "Hot gas reheat did not run in this simulation.")).toBe(true);
    expect(got!.values.every((v) => v.value !== null || v.reason)).toBe(true);
  });

  it("gives the reason, not a number, for a series missing from the file or no file", () => {
    const [cut] = readUnitAirStates([system], eso(system, Object.fromEntries(Object.entries(given).filter(([k]) => k !== `${mixed}|System Node Temperature`)), 6, [`${mixed}|System Node Temperature`]));
    expect(value("cooling", "mixing_box", "dry_bulb", cut)).toMatchObject({ value: null, reason: `EnergyPlus did not report System Node Temperature for ${mixed}.` });
    expect(value("cooling", "cooling_coil", "dry_bulb", cut)!.value).toBe(13);
    const [none] = readUnitAirStates([system], undefined);
    expect(none!.modes.every((m) => m.at === null && /no time series/.test(m.reason ?? ""))).toBe(true);
    expect(none!.values.every((v) => v.value === null && v.reason)).toBe(true);
    expect(none!.parts).toEqual(got!.parts);
  });
});

describe("the saved result", () => {
  const model = modelWith(FULL);
  const compiled = compileModelToEpJson(model, { hvacMode: "auto" });
  const solved = { status: "succeeded", engineVersion: "26.1.0", watchedElementIds: compiled.watchedElementIds, unitAirStates: readUnitAirStates(compiled.hvacReport, eso(compiled.hvacReport[0]!, {}, 2)) } as unknown as ThermalSolveResult;
  const run = { ranAt: "2026-01-15T12:00:00.000Z" };
  const save = (on: ModelState, commands = unitAirStatesCommands(on, solved, run)): ModelState => {
    const done = withUpgradePolicy(() => true, () => executeCommand(on, commands[0]!));
    if (!done.ok) throw new Error(done.error.message);
    return done.model;
  };
  const statusOf = (m: ModelState) => analysisResultStatus(m, analysisResultOf(m.elements, "rtu", UNIT_AIR_ANALYSIS)!);
  const edited = (m: ModelState, id: string, change: (el: never) => object): ModelState => ({ ...m, revision: m.revision + 1, elements: { ...m.elements, [id]: { ...m.elements[asElementId(id)]!, ...change(m.elements[asElementId(id)] as never) } as BimElement } }) as unknown as ModelState;

  it("keeps every value, the objects and their sections with the engine, version and time", () => {
    const saved = analysisResultOf(save(model).elements, "rtu", UNIT_AIR_ANALYSIS)!;
    expect(saved).toMatchObject({ engine: "EnergyPlus", engineVersion: "26.1.0", ranAt: run.ranAt, source: "simulation" });
    expect(saved.values).toEqual(solved.unitAirStates![0]!.values);
    expect(saved.parts).toEqual(solved.unitAirStates![0]!.parts);
    expect(saved.notes.some((n) => /^Barometric relief damper is not simulated\./.test(n))).toBe(true);
  });

  it("goes out of date when the unit, its type or a room changes, and comes back when the change is undone", () => {
    const saved = save(model);
    expect(statusOf(saved)).toBe("current");
    const type = edited(saved, "pt", (el: { definition: { typeValues: object } }) => ({ definition: { ...el.definition, typeValues: { ...el.definition.typeValues, supply_airflow_cfm: 1500 } } }));
    expect(statusOf(type)).toBe("out_of_date");
    expect(statusOf(edited(type, "pt", () => ({ definition: (saved.elements[asElementId("pt")] as { definition: object } & BimElement).definition })))).toBe("current");
    expect(statusOf(edited(saved, "A", () => ({ ceilingHeightMm: 3000 })))).toBe("out_of_date");
    expect(statusOf({ ...saved, elements: { ...saved.elements, B: { ...saved.elements[asElementId("A")]!, id: asElementId("B") } } } as ModelState)).toBe("out_of_date");
  });

  it("stays current when the run's own room loads are saved", () => {
    const load = { ...core, id: "lp", kind: "load_point", anchor: { kind: "space", id: "A" }, basis: "calc", source: { kind: "calc", ref: "thermal:energyplus_native:x" }, values: { cfm: 100 } };
    const withLoad = { ...model, elements: { ...model.elements, lp: load } } as unknown as ModelState;
    expect(thermalResultWatch(withLoad, [...compiled.watchedElementIds, asElementId("lp")])).toEqual(thermalResultWatch(model, compiled.watchedElementIds));
  });

  it("refuses to save over a model edited since the run", () => {
    const commands = unitAirStatesCommands(model, solved, run);
    const late = withUpgradePolicy(() => true, () => executeCommand(edited(model, "A", () => ({ ceilingHeightMm: 3000 })), commands[0]!));
    expect(late.ok ? "" : late.error.message).toMatch(/changed/i);
  });
});
