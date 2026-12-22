// SPDX-License-Identifier: Apache-2.0
import type { PartSection } from "@permitzip/bim-kernel";
import type { CoolingMode } from "./cooling-capacity-table";
import { sectionEconomizer, unitSections, type PartGraph } from "./unit-sections";

/**
 * Which EnergyPlus object models each section of a packaged unit, read from the
 * exported document: from the unit's air loop, through the names each object
 * gives for the next one, to its coils, fan, controller and setpoint managers.
 * An object goes to a section by its EnergyPlus type and the section's role,
 * parameters and links. No name is searched for a word.
 */

/** Ways a unit runs that a state point is given for. */
export type UnitAirMode = CoolingMode | "economizer" | "heating";
export const UNIT_AIR_MODES = ["cooling", "subcooling", "hot_gas_reheat", "economizer", "heating"] as const satisfies readonly UnitAirMode[];

/** One EnergyPlus object. A null section: a control or a container, not equipment in the airstream. */
export interface UnitSimulationPart {
  readonly sectionId: string | null;
  readonly objectType: string;
  readonly objectName: string;
}

/** Where a run reports the air leaving a section, or why it can't. `except` is a mode the node does not hold for. */
export interface UnitSimulationPoint {
  readonly sectionId: string;
  readonly node: string | null;
  readonly reason?: string;
  readonly except?: Readonly<Partial<Record<UnitAirMode, string>>>;
}

export interface UnitSimulationMap {
  readonly parts: readonly UnitSimulationPart[];
  /** Sections no EnergyPlus object models, each with what the simulation does instead. */
  readonly notSimulated: readonly { readonly sectionId: string; readonly reason: string }[];
  /** Where the part and the simulation differ. */
  readonly mismatches: readonly { readonly sectionId: string | null; readonly message: string }[];
  readonly points: readonly UnitSimulationPoint[];
  /** What the simulated unit can do. */
  readonly modes: readonly UnitAirMode[];
}

/** An exported document, or the HVAC part of one: object type, then name, then fields. */
export type EpJsonObjects = Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, unknown>>>>>>;

const text = (v: unknown): string => (typeof v === "string" ? v : "");
const rows = (v: unknown): readonly Readonly<Record<string, unknown>>[] => (Array.isArray(v) ? (v as Readonly<Record<string, unknown>>[]) : []);

/** The objects of one air loop, by following the names in the document. */
function loopObjects(objects: EpJsonObjects, airLoopName: string) {
  const found: { type: string; name: string; body: Readonly<Record<string, unknown>> }[] = [];
  const take = (type: string, name: string): Readonly<Record<string, unknown>> | undefined => {
    const body = objects[type]?.[name];
    if (body && !found.some((f) => f.type === type && f.name === name)) found.push({ type, name, body });
    return body;
  };
  const numbered = (body: Readonly<Record<string, unknown>> | undefined, prefix: string): void => {
    for (let i = 1; body && text(body[`${prefix}_${i}_name`]); i++) take(text(body[`${prefix}_${i}_object_type`]), text(body[`${prefix}_${i}_name`]));
  };
  const loop = take("AirLoopHVAC", airLoopName);
  const branches = rows(objects.BranchList?.[text(loop?.branch_list_name)]?.branches).map((b) => objects.Branch?.[text(b.branch_name)]);
  let unitary: Readonly<Record<string, unknown>> | undefined;
  for (const c of branches.flatMap((b) => rows(b?.components))) {
    const type = text(c.component_object_type);
    const body = take(type, text(c.component_name));
    if (type === "AirLoopHVAC:UnitarySystem") unitary = body;
    if (type !== "AirLoopHVAC:OutdoorAirSystem" || !body) continue;
    numbered(objects["AirLoopHVAC:OutdoorAirSystem:EquipmentList"]?.[text(body.outdoor_air_equipment_list_name)], "component");
    numbered(objects["AirLoopHVAC:ControllerList"]?.[text(body.controller_list_name)], "controller");
  }
  const child = (field: string): Readonly<Record<string, unknown>> | undefined => take(text(unitary?.[`${field}_object_type`]), text(unitary?.[`${field}_name`]));
  child("supply_fan");
  const cooling = child("cooling_coil");
  const heating = child("heating_coil");
  const supplemental = child("supplemental_heating_coil");
  const performance = objects["Coil:Cooling:DX:CurveFit:Performance"]?.[text(cooling?.performance_object_name)];
  const alternatives = [...new Set([text(performance?.alternative_operating_mode_1), text(performance?.alternative_operating_mode_2)].filter(Boolean))];
  for (const name of alternatives) take("Coil:Cooling:DX:CurveFit:OperatingMode", name);
  const oaController = found.find((f) => f.type === "Controller:OutdoorAir");
  const intakeNode = text(oaController?.body.actuator_node_name);
  if (intakeNode) {
    for (const [name, body] of Object.entries(objects["OutdoorAir:NodeList"] ?? {})) {
      if (rows(body.nodes).some((n) => n.node_or_nodelist_name === intakeNode)) take("OutdoorAir:NodeList", name);
    }
  }
  // A setpoint manager belongs to the loop when it writes to one of its nodes.
  const mixedNode = text(oaController?.body.mixed_air_node_name);
  const supplyNode = text(loop?.supply_side_outlet_node_names);
  for (const [type, byName] of Object.entries(objects).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))) {
    if (!type.startsWith("SetpointManager:")) continue;
    for (const [name, body] of Object.entries(byName)) {
      const node = text(body.setpoint_node_or_nodelist_name);
      if (node && (node === mixedNode || node === supplyNode)) take(type, name);
    }
  }
  const zone = text(unitary?.controlling_zone_or_thermostat_location);
  if (alternatives.length > 0) {
    for (const [name, body] of Object.entries(objects["ZoneControl:Humidistat"] ?? {})) if (text(body.zone_name) === zone) take("ZoneControl:Humidistat", name);
  }
  for (const m of rows(objects.AvailabilityManagerAssignmentList?.[text(loop?.availability_manager_list_name)]?.availability_managers)) {
    take(text(m.availability_manager_object_type), text(m.availability_manager_name));
  }
  return { found, loop, unitary, cooling, heating, supplemental, oaController, mixedNode, supplyNode, alternatives };
}

const outletOf = (coil: Readonly<Record<string, unknown>> | undefined): string => text(coil?.air_outlet_node_name) || text(coil?.evaporator_outlet_node_name);

/** How many stages the simulated cooling coil runs. */
function coolingSpeeds(objects: EpJsonObjects, { found, cooling }: ReturnType<typeof loopObjects>): number | undefined {
  const type = found.find((f) => f.body === cooling)?.type;
  if (type === "Coil:Cooling:DX:SingleSpeed") return 1;
  if (type === "Coil:Cooling:DX:TwoSpeed") return 2;
  const mode = objects["Coil:Cooling:DX:CurveFit:Performance"]?.[text(cooling?.performance_object_name)]?.base_operating_mode;
  const body = objects["Coil:Cooling:DX:CurveFit:OperatingMode"]?.[text(mode)];
  return body ? Object.keys(body).filter((k) => /^speed_\d+_name$/.test(k)).length : undefined;
}

const HEATING_MEDIUM: Readonly<Record<string, readonly string[]>> = {
  "Coil:Heating:Electric": ["electric", "electric_resistance"],
  "Coil:Heating:Fuel": ["gas", "natural_gas", "propane"],
  "Coil:Heating:Water": ["hot_water", "hw", "hydronic"],
  "Coil:Heating:DX:SingleSpeed": ["heat_pump", "dx"],
};

/**
 * The map for one unit. `modes` names the unit's alternative cooling modes in
 * the order the coil object holds them, as the compiler wrote them.
 */
export function unitSimulationMap(objects: EpJsonObjects, airLoopName: string, def: PartGraph, dehumidification: readonly CoolingMode[] = []): UnitSimulationMap {
  const s = unitSections(def);
  const got = loopObjects(objects, airLoopName);
  const parts: UnitSimulationPart[] = [];
  const mismatches: { sectionId: string | null; message: string }[] = [];
  const fanBody = got.found.find((f) => f.type.startsWith("Fan:"))?.body;
  const placement = text(got.unitary?.fan_placement);
  const fanFirst = placement === "BlowThrough";
  const economizer = got.oaController !== undefined && text(got.oaController.body.economizer_control_type) !== "NoEconomizer";
  const reheats = got.alternatives.length > 0;
  const hx = got.found.find((f) => f.type.startsWith("HeatExchanger:"));

  // The heating coil in the main position, then the supplemental one after it.
  const heatingObjects = [got.heating, got.supplemental].filter((b) => b !== undefined);
  const heatingSection = (body: Readonly<Record<string, unknown>>): PartSection | undefined => s.heating[heatingObjects.indexOf(body)];

  for (const { type, name, body } of got.found) {
    let section: PartSection | undefined;
    if (type === "OutdoorAir:NodeList") section = s.intake;
    else if (type === "Controller:OutdoorAir") section = s.outdoorDamper;
    else if (type === "OutdoorAir:Mixer") section = s.mixing;
    else if (type.startsWith("HeatExchanger:")) section = s.heatRecovery;
    else if (type.startsWith("Fan:")) section = s.fan;
    else if (type.startsWith("Coil:Cooling:DX:CurveFit:OperatingMode")) section = s.reheat;
    else if (type.startsWith("Coil:Cooling:")) section = s.coolingCoil;
    else if (type.startsWith("Coil:Heating:")) section = heatingSection(body);
    parts.push({ sectionId: section?.id ?? null, objectType: type, objectName: name });
    const media = HEATING_MEDIUM[type];
    const medium = text(section?.params?.medium);
    if (section && media && medium && !media.includes(medium)) mismatches.push({ sectionId: section.id, message: `The part's heat is ${medium.replaceAll("_", " ")}; the simulation runs ${type}.` });
  }

  const modeled = new Set(parts.flatMap((p) => (p.sectionId ? [p.sectionId] : [])));
  const without = (section: PartSection): string => {
    if (section === s.returnAir) return "EnergyPlus has no object for the return opening. Its air is read at the unit's return node.";
    if (section === s.returnDamper) return "EnergyPlus has no return damper. The return air is the supply air less the outdoor air.";
    if (section === s.outdoorDamper || section === s.intake || section === s.mixing) return "No outdoor air reaches the unit in the simulation.";
    if (section.role === "filter") return "EnergyPlus has no filter object. Its pressure drop counts only when it is in the fan's pressure rise.";
    if (section.role === "relief") return "EnergyPlus lets out as much air as comes in. The relief damper and the building's pressure are not simulated.";
    if (section.role === "powered_exhaust") return "The simulation has no relief fan, so its power is left out.";
    if (section.role === "sensor") return "A sensor does not change the air.";
    if (section.role === "smoke_detector") return "A smoke detector does not change the air.";
    if (section === s.reheat) return "The reheat coil is not in the simulation. The unit needs published reheat capacity and a humidity setpoint.";
    if (s.heating.includes(section)) return "The simulated unit has no matching heating coil.";
    return "No EnergyPlus object models this section.";
  };
  const notSimulated = s.all.filter((x) => !modeled.has(x.id)).map((x) => ({ sectionId: x.id, reason: without(x) }));

  if (s.fan && s.coolingCoil && got.unitary && (s.all.indexOf(s.fan) < s.all.indexOf(s.coolingCoil)) !== fanFirst) {
    mismatches.push({ sectionId: s.fan.id, message: `The part has the fan ${fanFirst ? "after" : "before"} the cooling coil; the simulation has it ${fanFirst ? "before" : "after"}.` });
  }
  const control = sectionEconomizer(s);
  if (s.outdoorDamper && control !== undefined && got.oaController && control !== economizer) {
    mismatches.push({ sectionId: s.outdoorDamper.id, message: control ? "The part's outdoor air damper modulates; the simulation keeps it at its minimum." : "The part's outdoor air damper is fixed; the simulation opens it for free cooling." });
  }
  const stages = Number(s.coolingCoil?.params?.stages);
  const simulatedStages = coolingSpeeds(objects, got);
  if (s.coolingCoil && stages > 1 && simulatedStages !== undefined && simulatedStages < stages) {
    mismatches.push({ sectionId: s.coolingCoil.id, message: `The unit has ${stages} cooling stages. It is simulated as ${simulatedStages === 1 ? "one stage" : `${simulatedStages} stages`}, at full airflow, because ${reheats ? "EnergyPlus's reheat coil runs at one stage only" : "its data gives no capacity for each stage"}.` });
  }
  if (s.heatRecovery && !hx) mismatches.push({ sectionId: s.heatRecovery.id, message: "The part has heat recovery; the simulation has none." });

  // Nodes in airflow order. The unitary system puts its main heating coil before a draw-through fan.
  const coolOut = outletOf(got.cooling) || null;
  const fanOut = text(fanBody?.air_outlet_node_name) || null;
  const heatOut = outletOf(got.heating) || null;
  const supply = got.supplyNode || null;
  const returnNode = text(got.loop?.supply_side_inlet_node_name) || null;
  const noOutdoorAir = "No outdoor air reaches the unit in the simulation.";
  const points: UnitSimulationPoint[] = [];
  const at = (section: PartSection | undefined, node: string | null, reason = "The simulated unit has no matching object.", except?: UnitSimulationPoint["except"]): void => {
    if (section) points.push({ sectionId: section.id, node, ...(node === null ? { reason } : {}), ...(node !== null && except ? { except } : {}) });
  };
  at(s.intake, text(got.oaController?.body.actuator_node_name) || null, noOutdoorAir);
  at(s.returnAir, returnNode);
  at(s.heatRecovery, text(hx?.body.supply_air_outlet_node_name) || null);
  at(s.mixing, got.mixedNode || null, noOutdoorAir);
  const oneCoil = "EnergyPlus models the cooling and reheat coils as one, so it reports no air between them.";
  at(s.coolingCoil, coolOut, undefined, s.reheat && reheats ? { subcooling: oneCoil, hot_gas_reheat: oneCoil } : undefined);
  // With no reheat coil in the simulation the air passes the section unchanged.
  at(s.reheat, coolOut);
  const mainHeat = got.heating ? s.heating[0] : undefined;
  const heatAfterFan = mainHeat !== undefined && s.fan !== undefined && s.all.indexOf(mainHeat) > s.all.indexOf(s.fan);
  at(s.fan, fanOut, undefined, !fanFirst && heatAfterFan ? { heating: "EnergyPlus puts the heater before a fan that follows the coil, so it reports no air between the fan and the heater." } : undefined);
  for (const section of s.heating) {
    if (section === mainHeat) at(section, fanFirst ? heatOut : heatAfterFan ? (got.supplemental && s.heating.length > 1 ? fanOut : supply) : heatOut);
    else at(section, got.supplemental && section === s.heating[1] ? supply : null);
  }
  points.sort((a, b) => s.all.findIndex((x) => x.id === a.sectionId) - s.all.findIndex((x) => x.id === b.sectionId));

  const modes = UNIT_AIR_MODES.filter((m) =>
    m === "cooling" ? got.cooling !== undefined : m === "economizer" ? economizer : m === "heating" ? got.heating !== undefined : reheats && dehumidification.includes(m),
  );
  return { parts, notSimulated, mismatches, points, modes };
}
