import { SERVICES_REGISTRY_FEATURE, type ServiceLineCodeDef, type ServiceRow } from "@permitzip/bim-kernel";

/**
 * The Mechanical add-on's service rows (`SERVICE_POINT`, round 13 K13 step
 * 5): what flows in air systems, the heat a space gains, and the hydronic,
 * chilled, heating, condensate and refrigerant piping a mechanical system
 * runs. Ids are the stored system-kind and load-service strings and never
 * change; each row equals the kernel's transitional fallback row byte for
 * byte (`k13-air-services-equal-fallback`) until the coordinator deletes it.
 */

const dist = (predefinedType: string, objectType?: string) => ({ system: "IfcDistributionSystem" as const, predefinedType, ...(objectType ? { objectType } : {}) });

const air = (id: string, label: string, predefinedType: string, colour: string, asLoad: boolean): ServiceRow => ({
  id,
  label,
  discipline: "mechanical",
  medium: "air",
  regime: "pressure",
  connector: "duct",
  adapter: "mechanical",
  quantities: ["load.cfm"],
  asSystem: true,
  asLoad,
  ifc: dist(predefinedType),
  graphics: { colour, pattern: "solid" },
  flowUnit: "CFM",
});

/** Combustion ports must not join general building exhaust or ventilation. */
export const COMBUSTION_SERVICES: readonly ServiceRow[] = [
  { ...air("mechanical.flue", "Flue gas", "EXHAUST", "#92503b", false), feature: SERVICES_REGISTRY_FEATURE },
  { ...air("mechanical.combustion_air", "Combustion air", "VENTILATION", "#348b80", false), feature: SERVICES_REGISTRY_FEATURE },
];

/** A transfer duct connects air terminals without creating a separate load service. */
export const TRANSFER_AIR_SERVICE: ServiceRow = {
  ...air("mechanical.transfer_air", "Transfer air", "VENTILATION", "#268782", false), feature: SERVICES_REGISTRY_FEATURE,
  sourceDirection: "out",
};

export const MECHANICAL_SERVICE_ROWS: readonly ServiceRow[] = [
  air("supply_air", "Supply air", "AIRCONDITIONING", "#2f7fd8", true),
  air("return_air", "Return air", "AIRCONDITIONING", "#b04fc8", false),
  air("exhaust_air", "Exhaust air", "EXHAUST", "#a0682a", true),
  air("outside_air", "Outside air", "VENTILATION", "#3fa34d", true),
  { id: "hydronic_supply", label: "Hydronic supply", discipline: "mechanical", medium: "liquid", regime: "pressure", connector: "pipe", quantities: ["load.gpm_fixed"], asSystem: true, asLoad: false, ifc: dist("USERDEFINED", "HydronicSupply"), graphics: { colour: "#c2185b", pattern: "solid" }, pipeFamily: "water", flowUnit: "GPM" },
  { id: "hydronic_return", label: "Hydronic return", discipline: "mechanical", medium: "liquid", regime: "pressure", connector: "pipe", quantities: ["load.gpm_fixed"], asSystem: true, asLoad: false, ifc: dist("USERDEFINED", "HydronicReturn"), graphics: { colour: "#7b1fa2", pattern: "solid" }, pipeFamily: "water", flowUnit: "GPM" },
  { id: "condensate", label: "Condensate", discipline: "mechanical", medium: "liquid", regime: "gravity", connector: "pipe", quantities: ["load.gpm_fixed"], asSystem: true, asLoad: false, ifc: dist("DRAINAGE"), graphics: { colour: "#26a69a", pattern: "dotted" }, pipeFamily: "drainage", flowUnit: "" },
  { id: "refrigerant", label: "Refrigerant", discipline: "mechanical", medium: "liquid", regime: "pressure", connector: "pipe", quantities: [], asSystem: true, asLoad: false, ifc: dist("REFRIGERATION"), graphics: { colour: "#0097a7", pattern: "solid" }, flowUnit: "" },
  { id: "heat_gain", label: "Heat gain", discipline: "mechanical", medium: "none", regime: "pressure", connector: "none", quantities: [], asSystem: false, asLoad: true, ifc: dist("NOTDEFINED") },
  { id: "chilled_water_supply", label: "Chilled water supply", discipline: "mechanical", medium: "liquid", regime: "pressure", connector: "pipe", quantities: ["load.gpm_fixed"], asSystem: true, asLoad: false, ifc: dist("CHILLEDWATER"), graphics: { colour: "#0277bd", pattern: "solid" }, feature: SERVICES_REGISTRY_FEATURE, pipeFamily: "water", flowUnit: "GPM" },
  { id: "chilled_water_return", label: "Chilled water return", discipline: "mechanical", medium: "liquid", regime: "pressure", connector: "pipe", quantities: ["load.gpm_fixed"], asSystem: true, asLoad: false, ifc: dist("CHILLEDWATER"), graphics: { colour: "#4fa3d8", pattern: "dashed" }, feature: SERVICES_REGISTRY_FEATURE, pipeFamily: "water", flowUnit: "GPM" },
  { id: "heating_water_supply", label: "Heating water supply", discipline: "mechanical", medium: "liquid", regime: "pressure", connector: "pipe", quantities: ["load.gpm_fixed"], asSystem: true, asLoad: false, ifc: dist("HEATING"), graphics: { colour: "#b71c1c", pattern: "solid" }, feature: SERVICES_REGISTRY_FEATURE, pipeFamily: "water", flowUnit: "GPM" },
  { id: "heating_water_return", label: "Heating water return", discipline: "mechanical", medium: "liquid", regime: "pressure", connector: "pipe", quantities: ["load.gpm_fixed"], asSystem: true, asLoad: false, ifc: dist("HEATING"), graphics: { colour: "#e57373", pattern: "dashed" }, feature: SERVICES_REGISTRY_FEATURE, pipeFamily: "water", flowUnit: "GPM" },
];

/** Default repeating inline schematic codes for mechanical piping services. */
export const MECHANICAL_SERVICE_LINE_CODES: readonly ServiceLineCodeDef[] = [
  { id: "mechanical.hydronic_supply", serviceId: "hydronic_supply", lineCode: "HWS" },
  { id: "mechanical.hydronic_return", serviceId: "hydronic_return", lineCode: "HWR" },
  { id: "mechanical.condensate", serviceId: "condensate", lineCode: "CD" },
  { id: "mechanical.refrigerant", serviceId: "refrigerant", lineCode: "REF" },
  { id: "mechanical.chilled_water_supply", serviceId: "chilled_water_supply", lineCode: "CWS" },
  { id: "mechanical.chilled_water_return", serviceId: "chilled_water_return", lineCode: "CWR" },
  { id: "mechanical.heating_water_supply", serviceId: "heating_water_supply", lineCode: "HWS" },
  { id: "mechanical.heating_water_return", serviceId: "heating_water_return", lineCode: "HWR" },
];
