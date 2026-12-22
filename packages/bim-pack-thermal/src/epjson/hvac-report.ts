// SPDX-License-Identifier: Apache-2.0

import type { ElementId } from "@permitzip/bim-kernel";
import type { CoolingCapacityTables, DehumidificationMode } from "./cooling-capacity-table";
import type { CompiledReturnPlenum } from "./return-plenum";
import type { UnitSimulationMap } from "./unit-parts";

/**
 * What a design-day run with real HVAC reports about each packaged unit, so
 * its coil loads, delivered air and state points are read from EnergyPlus.
 * `solver/hvac-readback.ts` reads the same names back.
 */

/** A unit's air states. `coilEntering` is after a blow-through fan and before a draw-through one. */
export type HvacStateName = "outdoorAir" | "returnAir" | "mixedAir" | "coilEntering" | "coilLeaving" | "supplyAir";

export interface HvacReportSystem {
  readonly equipmentId: ElementId;
  readonly equipmentMark: string;
  readonly airLoopName: string;
  readonly unitarySystemName: string;
  readonly zoneNames: readonly string[];
  /** Ceiling plenums in the return path, each with its outlet node and the return node of each room under it. */
  readonly returnPlenums?: readonly CompiledReturnPlenum[];
  readonly coolingCoilName: string;
  readonly fanName: string;
  readonly heatingCoilName?: string;
  readonly supplementalHeatingCoilName?: string;
  readonly nodes: Readonly<Partial<Record<HvacStateName, string>>>;
  /** The outdoor air entering the condenser, for a coil with published capacity. */
  readonly condenserNode?: string;
  /** The part type's published capacity, when it has one: what the coil load is compared with. */
  readonly coolingTables?: CoolingCapacityTables;
  /** The published stages the simulated coil runs, lowest first. */
  readonly simulatedStages?: readonly number[];
  /** The dehumidification modes in the simulation and the room humidity that calls for them. */
  readonly dehumidification?: { readonly setpointRhPct: number; readonly modes: readonly DehumidificationMode[] };
  /** The room that controls the unit. */
  readonly controlZoneName?: string;
  /** Which object models each section of the part, and the node that holds the air leaving it. Absent for a part without sections. */
  readonly sections?: UnitSimulationMap;
}

export const HVAC_COOLING_COIL_VARIABLES = {
  totalW: "Cooling Coil Total Cooling Rate",
  sensibleW: "Cooling Coil Sensible Cooling Rate",
  latentW: "Cooling Coil Latent Cooling Rate",
  runtimeFraction: "Cooling Coil Runtime Fraction",
  electricW: "Cooling Coil Electricity Rate",
} as const;
export const HVAC_NODE_VARIABLES = {
  dryBulbC: "System Node Temperature",
  wetBulbC: "System Node Wetbulb Temperature",
  humidityRatio: "System Node Humidity Ratio",
  airflowM3PerS: "System Node Standard Density Volume Flow Rate",
} as const;
export const HVAC_STAGE_VARIABLES = {
  level: "Unitary System DX Coil Speed Level",
  cycling: "Unitary System DX Coil Cycling Ratio",
  speed: "Unitary System DX Coil Speed Ratio",
} as const;
/** EnergyPlus's reheat coil: mode 1 normal, 2 normal with the first alternative, 3 normal with the second. */
export const HVAC_REHEAT_VARIABLES = {
  mode: "SubcoolReheat Cooling Coil Operation Mode",
  ratio: "SubcoolReheat Cooling Coil Operation Mode Ratio",
  recoveredW: "SubcoolReheat Cooling Coil Recovered Heat Energy Rate",
} as const;
/** Read at a plenum's nodes for the heat its return air picks up. */
export const HVAC_RETURN_VARIABLES = {
  dryBulbC: "System Node Temperature",
  humidityRatio: "System Node Humidity Ratio",
  massKgPerS: "System Node Mass Flow Rate",
} as const;
export const HVAC_HEATING_VARIABLE = "Heating Coil Heating Rate";
export const HVAC_FAN_VARIABLE = "Fan Electricity Rate";
export const HVAC_ZONE_VARIABLES = {
  coolingUnmet: "Zone Cooling Setpoint Not Met Time",
  heatingUnmet: "Zone Heating Setpoint Not Met Time",
  dryBulbC: "Zone Mean Air Temperature",
  relativeHumidityPct: "Zone Air Relative Humidity",
} as const;

/** The control room's thermostat setpoints: how a timestep is known to be occupied. */
export const HVAC_SETPOINT_VARIABLES = {
  heatingC: "Zone Thermostat Heating Setpoint Temperature",
  coolingC: "Zone Thermostat Cooling Setpoint Temperature",
} as const;
/** Read once per air loop: 1 while the outdoor air damper is open past its minimum for free cooling. */
export const HVAC_ECONOMIZER_VARIABLE = "Air System Outdoor Air Economizer Status";
/** Read with `HVAC_NODE_VARIABLES` at each section's node. */
export const HVAC_NODE_HUMIDITY_VARIABLE = "System Node Relative Humidity";

/** What the state points read beyond the unit's own series. */
function sectionSeries(system: HvacReportSystem): readonly (readonly [key: string, variable: string])[] {
  if (!system.sections) return [];
  const own = new Set(Object.values(system.nodes));
  const nodes = [...new Set(system.sections.points.flatMap((p) => (p.node ? [p.node] : [])))];
  return [
    ...(system.sections.modes.includes("economizer") ? [[system.airLoopName, HVAC_ECONOMIZER_VARIABLE] as const] : []),
    ...(system.controlZoneName ? Object.values(HVAC_SETPOINT_VARIABLES).map((v) => [system.controlZoneName ?? "", v] as const) : []),
    ...nodes.flatMap((node) => [...(own.has(node) ? [] : Object.values(HVAC_NODE_VARIABLES)), HVAC_NODE_HUMIDITY_VARIABLE].map((v) => [node, v] as const)),
  ];
}

/** Every (object, variable) pair a unit reports. */
export function hvacReportSeries(system: HvacReportSystem): readonly (readonly [key: string, variable: string])[] {
  return [
    ...Object.values(HVAC_COOLING_COIL_VARIABLES).map((v) => [system.coolingCoilName, v] as const),
    ...((system.simulatedStages?.length ?? 0) > 1 ? Object.values(HVAC_STAGE_VARIABLES).map((v) => [system.unitarySystemName, v] as const) : []),
    ...(system.dehumidification ? Object.values(HVAC_REHEAT_VARIABLES).map((v) => [system.coolingCoilName, v] as const) : []),
    ...[system.heatingCoilName, system.supplementalHeatingCoilName].flatMap((c) => (c ? [[c, HVAC_HEATING_VARIABLE] as const] : [])),
    [system.fanName, HVAC_FAN_VARIABLE],
    ...[...new Set(Object.values(system.nodes))].flatMap((node) => Object.values(HVAC_NODE_VARIABLES).map((v) => [node, v] as const)),
    ...(system.condenserNode ? [[system.condenserNode, HVAC_NODE_VARIABLES.dryBulbC] as const] : []),
    ...(system.returnPlenums ?? []).flatMap((p) => [
      [p.zoneName, HVAC_ZONE_VARIABLES.dryBulbC] as const,
      ...Object.values(HVAC_RETURN_VARIABLES).map((v) => [p.outletNode, v] as const),
      ...p.rooms.map((z) => [z.returnNode, HVAC_RETURN_VARIABLES.massKgPerS] as const),
    ]),
    ...system.zoneNames.flatMap((z) => Object.values(HVAC_ZONE_VARIABLES).map((v) => [z, v] as const)),
    ...sectionSeries(system),
  ];
}

/** `Output:Variable` objects for the reported units, at each timestep. */
export function hvacReportOutputVariables(systems: readonly HvacReportSystem[]): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const system of systems) {
    hvacReportSeries(system).forEach(([key, variable], i) => {
      out[`HvacReport ${system.airLoopName} ${i + 1}`] = { key_value: key, variable_name: variable, reporting_frequency: "Timestep" };
    });
  }
  return out;
}
