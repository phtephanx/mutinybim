import { SERVICES_REGISTRY_FEATURE, type ServiceBranchDef, type ServiceOpenEndDef, type ServiceLineCodeDef, type ServiceRow } from "@permitzip/bim-kernel";

/**
 * Plumbing and gas's service rows (round 12 P12 move handshake): what flows in
 * water, drainage, vent, storm and fuel gas systems, contributed to the
 * kernel's `SERVICE_POINT`. Ids are the stored system-kind and load-service
 * strings and never change; each row equals the kernel's transitional
 * fallback row byte for byte (`p12-services-from-addons`) until the
 * coordinator deletes the fallback.
 */

const dist = (predefinedType: string, objectType?: string) => ({ system: "IfcDistributionSystem" as const, predefinedType, ...(objectType ? { objectType } : {}) });

export const PLUMBING_SERVICE_ROWS: readonly ServiceRow[] = [
  { id: "domestic_cold_water", label: "Domestic cold water", discipline: "plumbing", medium: "liquid", regime: "pressure", connector: "pipe", adapter: "plumbing", quantities: ["load.wsfu_cold"], asSystem: true, asLoad: false, ifc: dist("DOMESTICCOLDWATER"), graphics: { colour: "#1f6fd1", pattern: "dash_dot" }, pipeFamily: "water", flowUnit: "WFU", sourceRoles: ["water_meter"], solver: "hunter" },
  { id: "domestic_hot_water", label: "Domestic hot water", discipline: "plumbing", medium: "liquid", regime: "pressure", connector: "pipe", adapter: "plumbing", quantities: ["load.wsfu_hot"], asSystem: true, asLoad: false, ifc: dist("DOMESTICHOTWATER"), graphics: { colour: "#d1351f", pattern: "dash_dot_dot" }, pipeFamily: "water", flowUnit: "WFU", sourceRoles: ["water_heater"], solver: "hunter" },
  { id: "domestic_hot_water_return", label: "Domestic hot water return", discipline: "plumbing", medium: "liquid", regime: "pressure", connector: "pipe", adapter: "plumbing", quantities: ["load.wsfu_hot"], asSystem: true, asLoad: false, ifc: dist("DOMESTICHOTWATER"), graphics: { colour: "#e57b2a", pattern: "dash_dot_dot_dot" }, pipeFamily: "water", flowUnit: "GPM" },
  { id: "sanitary", label: "Sanitary", discipline: "plumbing", medium: "liquid", regime: "gravity", connector: "pipe", adapter: "plumbing", quantities: ["load.dfu"], asSystem: true, asLoad: true, ifc: dist("WASTEWATER"), graphics: { colour: "#8a5a2b", pattern: "solid" }, pipeFamily: "drainage", flowUnit: "DFU", sourceRoles: ["grease_interceptor", "sewer_connection", "sewage_pump", "backwater_valve"], solver: "dfu" },
  { id: "vent", label: "Vent", discipline: "plumbing", medium: "air", regime: "gravity", connector: "pipe", quantities: [], asSystem: true, asLoad: false, ifc: dist("VENT"), graphics: { colour: "#5f8f1f", pattern: "dashed" }, pipeFamily: "vent", flowUnit: "DFU", solver: "vent_dfu" },
  { id: "storm", label: "Storm", discipline: "plumbing", medium: "liquid", regime: "gravity", connector: "pipe", quantities: ["load.gpm_fixed"], asSystem: true, asLoad: false, ifc: dist("STORMWATER"), graphics: { colour: "#1f9a91", pattern: "solid" }, pipeFamily: "drainage", flowUnit: "GPM", solver: "storm_gpm" },
  { id: "natural_gas", label: "Natural gas", discipline: "plumbing", medium: "gas", regime: "pressure", connector: "pipe", adapter: "plumbing", quantities: ["load.mbh"], asSystem: true, asLoad: false, ifc: dist("GAS"), graphics: { colour: "#d9a800", pattern: "long_dash" }, pipeFamily: "gas", flowUnit: "MBH", sourceRoles: ["gas_meter"], solver: "gas_longest_length" },
  { id: "cold_water", label: "Cold water", discipline: "plumbing", medium: "liquid", regime: "pressure", connector: "pipe", adapter: "plumbing", quantities: ["load.wsfu_cold", "load.wsfu_total", "load.gph_demand"], asSystem: false, asLoad: true, carriedBy: "domestic_cold_water", ifc: dist("DOMESTICCOLDWATER") },
  { id: "hot_water", label: "Hot water", discipline: "plumbing", medium: "liquid", regime: "pressure", connector: "pipe", adapter: "plumbing", quantities: ["load.wsfu_hot", "load.wsfu_total", "load.gph_demand"], asSystem: false, asLoad: true, carriedBy: "domestic_hot_water", ifc: dist("DOMESTICHOTWATER") },
  { id: "gas", label: "Gas", discipline: "plumbing", medium: "gas", regime: "pressure", connector: "pipe", adapter: "plumbing", quantities: ["load.mbh"], asSystem: false, asLoad: true, carriedBy: "natural_gas", ifc: dist("GAS") },
  { id: "grease_waste", label: "Grease waste", discipline: "plumbing", medium: "liquid", regime: "gravity", connector: "pipe", adapter: "plumbing", quantities: ["load.dfu"], asSystem: true, asLoad: true, ifc: dist("USERDEFINED", "GreaseWaste"), graphics: { colour: "#6d4c1f", pattern: "solid", weight: "heavy" }, feature: SERVICES_REGISTRY_FEATURE, pipeFamily: "drainage", flowUnit: "DFU", sourceRoles: ["grease_interceptor"], solver: "dfu" },
  { id: "indirect_waste", label: "Indirect waste", discipline: "plumbing", medium: "liquid", regime: "gravity", connector: "pipe", adapter: "plumbing", quantities: ["load.dfu"], asSystem: true, asLoad: false, ifc: dist("USERDEFINED", "IndirectWaste"), graphics: { colour: "#a1795a", pattern: "dashed" }, feature: SERVICES_REGISTRY_FEATURE, pipeFamily: "drainage", flowUnit: "DFU", solver: "dfu" },
];

/**
 * Specialty commercial/industrial process piping services contributed alongside
 * the frozen Round-13 plumbing rows (`SERVICES_REGISTRY_FEATURE`, stand-in
 * `"other"` on older peers).
 */
export const PLUMBING_PROCESS_SERVICE_ROWS: readonly ServiceRow[] = [
  // Keep the existing bare ids first in both the extension point and the registry.
  { id: "compressed_air", label: "Compressed air", discipline: "plumbing", medium: "gas", regime: "pressure", connector: "pipe", quantities: [], asSystem: true, asLoad: false, ifc: dist("COMPRESSEDAIR"), graphics: { colour: "#00838f", pattern: "dash_dot" }, feature: SERVICES_REGISTRY_FEATURE, flowUnit: "" },
  { id: "vacuum", label: "Vacuum", discipline: "plumbing", medium: "air", regime: "pressure", connector: "pipe", quantities: [], asSystem: true, asLoad: false, ifc: dist("VACUUM"), graphics: { colour: "#6a1b9a", pattern: "dashed" }, feature: SERVICES_REGISTRY_FEATURE, flowUnit: "" },
  { id: "process_water", label: "Process water", discipline: "plumbing", medium: "liquid", regime: "pressure", connector: "pipe", quantities: ["load.gpm_fixed"], asSystem: true, asLoad: false, ifc: dist("USERDEFINED", "ProcessWater"), graphics: { colour: "#00695c", pattern: "dash_dot_dot" }, feature: SERVICES_REGISTRY_FEATURE, pipeFamily: "water", flowUnit: "GPM" },
  { id: "plumbing_gas.force_main", label: "Sewage force main", discipline: "plumbing", medium: "liquid", regime: "pressure", connector: "pipe", quantities: ["load.gpm_fixed"], asSystem: true, asLoad: false, ifc: dist("SEWAGE"), feature: SERVICES_REGISTRY_FEATURE, graphics: { colour: "#765444", pattern: "solid" }, flowUnit: "GPM" },
  { id: "plumbing_gas.sump_discharge", label: "Pumped stormwater", discipline: "plumbing", medium: "liquid", regime: "pressure", connector: "pipe", quantities: ["load.gpm_fixed"], asSystem: true, asLoad: false, ifc: dist("STORMWATER"), feature: SERVICES_REGISTRY_FEATURE, graphics: { colour: "#366392", pattern: "solid" }, flowUnit: "GPM" },
  // Keep chemical feeds separate from potable water and from one another.
  { id: "plumbing_gas.detergent", label: "Detergent", discipline: "plumbing", medium: "liquid", regime: "pressure", connector: "pipe", quantities: [], asSystem: true, asLoad: false, ifc: dist("USERDEFINED", "Detergent"), feature: SERVICES_REGISTRY_FEATURE, graphics: { colour: "#9c5eaa", pattern: "dash_dot_dot" }, flowUnit: "GPM" },
  { id: "plumbing_gas.rinse_agent", label: "Rinse agent", discipline: "plumbing", medium: "liquid", regime: "pressure", connector: "pipe", quantities: [], asSystem: true, asLoad: false, ifc: dist("USERDEFINED", "RinseAgent"), feature: SERVICES_REGISTRY_FEATURE, graphics: { colour: "#5098b7", pattern: "dash_dot_dot" }, flowUnit: "GPM" },
  { id: "plumbing_gas.diesel_supply", label: "Diesel supply", discipline: "plumbing", medium: "liquid", regime: "pressure", connector: "pipe", quantities: [], asSystem: true, asLoad: false, ifc: dist("USERDEFINED", "DieselSupply"), feature: SERVICES_REGISTRY_FEATURE, graphics: { colour: "#8c6627", pattern: "dash_dot_dot" }, flowUnit: "GPM" },
  { id: "plumbing_gas.diesel_return", label: "Diesel return", discipline: "plumbing", medium: "liquid", regime: "pressure", connector: "pipe", quantities: [], asSystem: true, asLoad: false, ifc: dist("USERDEFINED", "DieselReturn"), feature: SERVICES_REGISTRY_FEATURE, graphics: { colour: "#a87854", pattern: "dash_dot_dot" }, flowUnit: "GPM" },
  // A regulator spring case can breathe or relieve gas. It cannot share a drain vent or a gas supply.
  { id: "plumbing_gas.regulator_vent", label: "Gas regulator vent", discipline: "plumbing", medium: "gas", regime: "pressure", connector: "pipe", quantities: [], asSystem: true, asLoad: false, ifc: dist("USERDEFINED", "GasRegulatorVent"), feature: SERVICES_REGISTRY_FEATURE, graphics: { colour: "#d9a800", pattern: "dashed" }, flowUnit: "" },
];

/** Default repeating inline schematic codes for plumbing and gas services. */
export const PLUMBING_SERVICE_LINE_CODES: readonly ServiceLineCodeDef[] = [
  { id: "plumbing_gas.domestic_cold_water", serviceId: "domestic_cold_water", lineCode: "CW" },
  { id: "plumbing_gas.domestic_hot_water", serviceId: "domestic_hot_water", lineCode: "HW" },
  { id: "plumbing_gas.domestic_hot_water_return", serviceId: "domestic_hot_water_return", lineCode: "HWR" },
  { id: "plumbing_gas.sanitary", serviceId: "sanitary", lineCode: "SAN" },
  { id: "plumbing_gas.vent", serviceId: "vent", lineCode: "V" },
  { id: "plumbing_gas.storm", serviceId: "storm", lineCode: "ST" },
  { id: "plumbing_gas.natural_gas", serviceId: "natural_gas", lineCode: "G" },
  { id: "plumbing_gas.grease_waste", serviceId: "grease_waste", lineCode: "GW" },
  { id: "plumbing_gas.indirect_waste", serviceId: "indirect_waste", lineCode: "IW" },
  { id: "plumbing_gas.compressed_air", serviceId: "compressed_air", lineCode: "CA" },
  { id: "plumbing_gas.vacuum", serviceId: "vacuum", lineCode: "VAC" },
  { id: "plumbing_gas.process_water", serviceId: "process_water", lineCode: "PW" },
];

/**
 * Plumbing solver ids by service id. Kept alongside `PLUMBING_SERVICE_ROWS` so
 * `domestic_hot_water_return` declares its `"dhwr_loop"` solver without mutating
 * the kernel's transitional frozen Round-13 service row shape.
 */
export const PLUMBING_SERVICE_SOLVERS: Readonly<Record<string, string>> = {
  domestic_cold_water: "hunter",
  domestic_hot_water: "hunter",
  domestic_hot_water_return: "dhwr_loop",
  sanitary: "dfu",
  vent: "vent_dfu",
  storm: "storm_gpm",
  natural_gas: "gas_longest_length",
  grease_waste: "dfu",
  indirect_waste: "dfu",
};

/** Solver id registered for a plumbing/gas service id, or undefined when none. */
export function serviceSolverOf(serviceId: string): string | undefined {
  return PLUMBING_SERVICE_SOLVERS[serviceId] ?? PLUMBING_SERVICE_ROWS.find((r) => r.id === serviceId)?.solver;
}

/**
 * A vent pipe may take off the drain it relieves: the vent leaves a fixture
 * drain or stack through a fitting on that drain (an individual vent off a
 * trap arm, an air admittance valve's riser). Drains never branch off vents.
 */
export const PLUMBING_SERVICE_BRANCHES: readonly ServiceBranchDef[] = [
  // A vent continues end to end only from the top of a stack (a stack vent), never from a drain's low or level end.
  { id: "plumbing_gas.vent", serviceId: "vent", branchesFrom: ["sanitary", "grease_waste", "indirect_waste"], continuesFrom: "upright_top" },
];

/** Open discharge is a design intent only. Measured receptor and air-gap checks remain independent. */
export const INDIRECT_DISCHARGE_SERVICES: readonly ServiceOpenEndDef[] = [
  { id: "plumbing_gas.indirect_waste", serviceId: "indirect_waste" },
  { id: "plumbing_gas.condensate", serviceId: "condensate" },
];
