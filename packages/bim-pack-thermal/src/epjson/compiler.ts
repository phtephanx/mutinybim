// SPDX-License-Identifier: Apache-2.0

import { designHumidity } from "../design-air";
import {
  SITE_ID,
  asElementId,
  elementsOfKind,
  extractModelAnalyticalBoundaries,
  leafSpaceIndex,
  loadAnchorOf,
  normalizeAzimuthDeg,
  opposingFaceOverlap,
  partitionOpposingFaces,
  parseThermalTextValue,
  payloadDigest,
  siteBarometricPressurePa,
  siteOf,
  utf8Bytes,
  type AnalyticalBoundaryOptions,
  type AnalyticalSubSurface,
  type AnalyticalSurface,
  type ElementId,
  type MaterialLayerSet,
  type ModelAnalyticalBoundaries,
  type ModelState,
  type ParsedThermalValue,
  type SiteDesignCondition,
  type SpaceAnalyticalBoundaries,
  type Vec3,
} from "@permitzip/bim-kernel";
import type { ExportTargetDef, ExportTargetInput, ExportTargetOutput } from "@permitzip/bim-kernel/formats";
import {
  DEFAULT_EQUIPMENT_W_PER_M2,
  DEFAULT_INFILTRATION_ACH,
  DEFAULT_LIGHTING_W_PER_M2,
  DEFAULT_OA_M3S_PER_M2,
  DEFAULT_OA_M3S_PER_PERSON,
  DEFAULT_OCCUPANTS_PER_M2,
  resolveSpaceDesignOutdoorAir,
  resolveSpaceInternalLoads,
  type LoadAssumptionSource,
  type ResolvedSpaceInternalLoads,
  type SpaceDesignOutdoorAir,
} from "../internal-loads";
import { gainScheduleData, roomGainSchedules } from "../gain-schedules";
import {
  DEFAULT_CEILING_R_SI,
  DEFAULT_EXTERIOR_WALL_R_SI,
  DEFAULT_GROUND_FLOOR_R_SI,
  DEFAULT_INTERIOR_FLOOR_R_SI,
  DEFAULT_INTERIOR_WALL_R_SI,
  DEFAULT_ROOF_R_SI,
  R_AIR_FILMS_SI,
  defaultConstructionForCategory,
  defaultMaterialRSiForCategory,
  energyPlusRoughnessOf,
  extractMassBearingMaterialProps,
  resolveLayerSetLayers,
  resolveSurfaceAuthoredMaterialId,
  resolveSurfaceThermalAssembly,
  resolveSurfaceThicknessMm,
  type EnergyPlusRoughness,
  type MassBearingMaterialProps,
  type ResolvedSurfaceThermalAssembly,
  type ResolvedThermalMassLayer,
  type ThermalMassMode,
} from "./thermal-mass";
import {
  compileHvacTopologyToEpJson,
  type HvacTopologyOptions,
  type HvacTopologySummary,
  type HvacTopologyZoneInput,
} from "./hvac-topology";
import {
  applyAnnualRunPeriodToEpJson,
  type AnnualRunPeriodOptions,
  type AnnualRunPeriodResult,
} from "./annual-run-period";
import { canonicalizeEpJson } from "./canonicalize";
import {
  DEFAULT_INDOOR_DESIGN_RELATIVE_HUMIDITY,
  INDOOR_DESIGN_RH_DEHUMIDIFY_SCHEDULE,
  INDOOR_DESIGN_RH_HUMIDIFY_SCHEDULE,
  idealLoadsReportOutputVariables,
  idealLoadsSystemName,
} from "./ideal-loads-report";
import { hvacReportOutputVariables, type HvacReportSystem } from "./hvac-report";
import { mergeEpJsonFragments } from "./curves-and-schedules";
import { plenumGeometry, type ReturnPlenumInput } from "./return-plenum";
import { glazedWallFenestration, type GlazedWallFenestration } from "./glazed-wall";
import { fitSubSurfaceToBase, type SubSurfaceFit } from "./fenestration-fit";
import { resolveSiteClimate, type ResolvedSiteClimate } from "../climate";

export { canonicalizeEpJson } from "./canonicalize";

export {
  DEFAULT_CEILING_R_SI,
  DEFAULT_EQUIPMENT_W_PER_M2,
  DEFAULT_EXTERIOR_WALL_R_SI,
  DEFAULT_GROUND_FLOOR_R_SI,
  DEFAULT_INFILTRATION_ACH,
  DEFAULT_INTERIOR_FLOOR_R_SI,
  DEFAULT_INTERIOR_WALL_R_SI,
  DEFAULT_LIGHTING_W_PER_M2,
  DEFAULT_OA_M3S_PER_M2,
  DEFAULT_OA_M3S_PER_PERSON,
  DEFAULT_OCCUPANTS_PER_M2,
  DEFAULT_ROOF_R_SI,
  R_AIR_FILMS_SI,
  defaultConstructionForCategory,
  defaultMaterialRSiForCategory,
  energyPlusRoughnessOf,
  extractMassBearingMaterialProps,
  resolveSpaceInternalLoads,
  resolveSurfaceAuthoredMaterialId,
  resolveLayerSetLayers,
  resolveSurfaceThermalAssembly,
  resolveSurfaceThicknessMm,
  type EnergyPlusRoughness,
  type LoadAssumptionSource,
  type MassBearingMaterialProps,
  type ResolvedSpaceInternalLoads,
  type ResolvedSurfaceThermalAssembly,
  type ResolvedThermalMassLayer,
  type ThermalMassMode,
};

/**
 * Deterministic epJSON 26.1 compiler for "EnergyPlus version 26.x" software
 * (permitzip/mutinybim#306).
 *
 * Pure TypeScript, zero Node-only imports. Converts MutinyBIM's shared 3D
 * analytical space boundaries (#304), site coordinates/design days (#303),
 * layered envelope materials, and space internal/ventilation loads into a
 * byte-for-byte deterministic EnergyPlus 26.1 epJSON document.
 */

export const EPJSON_VERSION = "26.1";

export type BuildingTerrain = "Country" | "Suburbs" | "City" | "Ocean" | "Urban";

export interface EpJsonCompileOptions {
  /** Trial envelope rate in ACH (0–50) for exposed zones. Omit to keep each space's rate. */
  readonly infiltrationAch?: number;
  /** Override EnergyPlus `Version.version_identifier` (default `"26.1"`). */
  readonly version?: string;
  /** Building terrain roughness class (default `"Suburbs"`). */
  readonly terrain?: BuildingTerrain;
  /** Simulation timesteps per hour (default `4`). */
  readonly timestepsPerHour?: number;
  /** Set `run_simulation_for_weather_file_run_periods: "Yes"` when an EPW file will be attached. */
  readonly runWeatherFilePeriod?: boolean;
  /** Optional level filter for level-scoped exports. */
  readonly levelId?: ElementId;
  /** Optional material layer set catalogue forwarded to `extractModelAnalyticalBoundaries`. */
  readonly materialLayerSets?: ReadonlyMap<string, MaterialLayerSet>;
  /** Optional linked surface sources forwarded to `extractModelAnalyticalBoundaries`. */
  readonly linked?: AnalyticalBoundaryOptions["linked"];
  /** Default cooling setpoint °C (default `23.9` / 75 °F). */
  readonly coolingSetpointC?: number;
  /** Default heating setpoint °C (default `21.1` / 70 °F). */
  readonly heatingSetpointC?: number;
  /**
   * HVAC compilation mode:
   * - `"ideal_loads"` (default): emits `ZoneHVAC:IdealLoadsAirSystem` per conditioned zone.
   * - `"auto"` / `"detailed"`: compiles real EnergyPlus `AirLoopHVAC`, `PlantLoop`, and `ZoneHVAC`
   *   topology from the model's routing networks, composable part sections, logical mechanical links,
   *   and `organizationOf(model)` performance curves/schedules (with IdealLoads fallback for unserved zones).
   */
  readonly hvacMode?: "ideal_loads" | "auto" | "detailed";
  /** Optional detailed HVAC topology compiler options when `hvacMode` is `"auto"` or `"detailed"`. */
  readonly hvacOptions?: HvacTopologyOptions;
  /** Optional annual 8,760-hr EPW run-period configuration (`RunPeriod`, `Site:Location`, monthly `Output:Meter`). */
  readonly annual?: AnnualRunPeriodOptions;
  /**
   * Indoor design relative humidity as a fraction in (0, 1) (default `0.5`). The
   * ideal-loads systems dehumidify to it, so their latent cooling is the load of
   * holding the room there, not a fixed share of the sensible load.
   */
  readonly indoorRelativeHumidity?: number;
  /** Room air less supply air that EnergyPlus sizes each zone's cooling airflow on, K. Default: 12.8 °C (55 °F) supply air. */
  readonly supplyAirDeltaTC?: number;
  /** Supply air less room air that EnergyPlus sizes each zone's heating airflow on, K. Default: 40 °C (104 °F) supply air. */
  readonly supplyAirHeatingDeltaTC?: number;
}

export interface EpJsonCompileCounts {
  readonly zones: number;
  readonly surfaces: number;
  readonly fenestrations: number;
  readonly shadings: number;
  readonly designDays: number;
  readonly constructions: number;
}

/**
 * A door or window the export could not write whole on one base surface: the
 * part of an opening that crosses from one room's or wall's face onto the next
 * (`split`), cut to fit inside its base surface (`clipped`), or with no part on
 * it at all (no `fenestrationName`). Each row also has a line in `warnings`.
 */
export interface EpJsonOpeningFit {
  readonly elementId: ElementId;
  /** The opening's mark, else its id. */
  readonly label: string;
  readonly openingType: string;
  readonly zoneName: string;
  readonly surfaceName: string;
  /** The FenestrationSurface:Detailed written for it; absent when no part of it fit this surface. */
  readonly fenestrationName?: string;
  /** Only part of the opening lies on this surface; the rest is on the next face of its wall. */
  readonly split: boolean;
  /** Cut by the export to fit inside its base surface (above a ceiling, past a wall's end). */
  readonly clipped: boolean;
  /** The whole opening as modelled, m². */
  readonly openingAreaM2: number;
  /** What was written on this surface, m². */
  readonly exportedAreaM2: number;
}

/**
 * A room split into sub-rooms (`split_space`): it keeps its own record but is
 * not a zone. Its sub-rooms are, so its volume, loads and windows are written
 * once, through them.
 */
export interface EpJsonSplitRoom {
  readonly spaceId: ElementId;
  /** "219 OPS OFFICE & BREAK": the room's number and name. */
  readonly label: string;
  /** The zones that hold it: one per sub-room in this export. */
  readonly zoneNames: readonly string[];
}

export interface EpJsonCompileResult {
  /** The requested envelope ACH, if any, for the design-day input receipt. */
  readonly infiltrationAch?: number;
  readonly epJson: Record<string, unknown>;
  readonly jsonText: string;
  readonly digest: string;
  readonly boundaries: ModelAnalyticalBoundaries;
  readonly spaceToZoneName: ReadonlyMap<ElementId, string>;
  readonly zoneNameToSpaceId: ReadonlyMap<string, ElementId>;
  readonly designConditions: readonly SiteDesignCondition[];
  readonly watchedElementIds: readonly ElementId[];
  readonly warnings: readonly string[];
  /** Doors and windows split across wall surfaces or cut to fit theirs; never dropped silently. */
  readonly openingFits: readonly EpJsonOpeningFit[];
  /** Rooms split into sub-rooms, written as their sub-rooms' zones and never as a zone of their own. */
  readonly splitRooms: readonly EpJsonSplitRoom[];
  readonly counts: EpJsonCompileCounts;
  /** Exact EnergyPlus `Construction` name emitted for each analytical surface id. */
  readonly surfaceConstructionNames: ReadonlyMap<string, string>;
  /** Resolved thermal-mass assembly metadata (mode, layers, areal heat capacity, R/U) per analytical surface id. */
  readonly surfaceThermalAssemblies: ReadonlyMap<string, ResolvedSurfaceThermalAssembly>;
  /** Exact EnergyPlus `Construction` name emitted for each analytical sub-surface id. */
  readonly subSurfaceConstructionNames: ReadonlyMap<string, string>;
  /** Constructions with invalid glazing inputs replaced for simulation. Not evidence for a code check. */
  readonly invalidGlazingConstructions: ReadonlySet<string>;
  /** Resolved EnergyPlus `Building.solar_distribution` mode. */
  readonly solarDistribution: "FullExterior" | "FullInteriorAndExterior";
  /** Authoritative `Building.north_axis` (deg) emitted from `SiteElement.trueNorthDeg`. */
  readonly buildingNorthAxisDeg: number;
  /** Detailed HVAC topology summary when compiled with `hvacMode: "auto" | "detailed"`. */
  readonly hvacTopology?: HvacTopologySummary;
  /** Annual RunPeriod & EPW digest metadata when compiled with `annual`. */
  readonly annualRunPeriod?: AnnualRunPeriodResult["runPeriod"] & { readonly epwDigest?: string };
  /** The site's climate zone and where it came from (see `resolveSiteClimate`). */
  readonly climate: ResolvedSiteClimate;
  /** True when the default design days were emitted because the site has none. */
  readonly defaultDesignDays: boolean;
  /** `SizingPeriod:DesignDay` object name -> the site design condition it was compiled from. */
  readonly designDayNameToConditionId: ReadonlyMap<string, string>;
  /**
   * The design outdoor air written for each zone's `DesignSpecification:OutdoorAir`
   * and where it came from: the governing ventilation result (Voz) when the
   * outdoor-air reader gives one, else the space-use rates.
   */
  readonly designOutdoorAir: ReadonlyMap<ElementId, SpaceDesignOutdoorAir>;
  /** Indoor design relative humidity (fraction) the ideal-loads systems dehumidify to. */
  readonly indoorRelativeHumidity: number;
  /**
   * True when the document asks EnergyPlus for each ideal-loads system's coil
   * and outdoor-air rates at every design-day timestep, so a run's latent and
   * ventilation loads can be read back. False for runs with real HVAC systems
   * (`hvacMode` `"auto"` / `"detailed"`) and weather-file runs.
   */
  readonly coilLoadReport: boolean;
  /** Packaged units whose coils, airflows and nodes the document asks EnergyPlus to report. Empty for ideal-loads and weather-file runs. */
  readonly hvacReport: readonly HvacReportSystem[];
}

/** Fallback design days when a site has no authored `designConditions`. */
export const DEFAULT_DESIGN_CONDITIONS: readonly SiteDesignCondition[] = [
  {
    id: "default-summer-0.4",
    label: "Default Summer 0.4% Cooling DB",
    season: "summer",
    basis: "cooling_dry_bulb",
    dryBulbC: 33.3,
    wetBulbC: 23.8,
    dailyRangeC: 10.5,
    month: 7,
    day: 21,
    windSpeedMPerS: 3.4,
    windDirectionDeg: 180,
    skyClearness: 1.0,
  },
  {
    id: "default-winter-99.6",
    label: "Default Winter 99.6% Heating DB",
    season: "winter",
    basis: "heating_dry_bulb",
    dryBulbC: -10.0,
    dailyRangeC: 0.0,
    month: 1,
    day: 21,
    windSpeedMPerS: 4.9,
    windDirectionDeg: 270,
    skyClearness: 0.0,
  },
];

// Default ASHRAE 90.1 / 62.1 / 183 envelope & simulation baseline values when not authored on the assembly.
export const DEFAULT_WINDOW_U_SI = 2.27; // ~0.40 Btu/(h·ft²·°F) double low-e
export const DEFAULT_WINDOW_SHGC = 0.38;
export const DEFAULT_DOOR_U_SI = 2.2;
export const DEFAULT_COOLING_SETPOINT_C = 23.9; // 75 °F
export const DEFAULT_HEATING_SETPOINT_C = 21.1; // 70 °F
export const DEFAULT_COOLING_SIZING_FACTOR = 1.15;
export const DEFAULT_HEATING_SIZING_FACTOR = 1.25;

function byLex(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function roundN(v: number, digits: number): number {
  const f = 10 ** digits;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

function sanitizeEpName(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_.: -]+/g, "_").replace(/\s+/g, " ").trim();
  return cleaned.length > 0 ? cleaned.slice(0, 96) : "Unnamed";
}

// EnergyPlus compares object names without regard to case. Keep the original
// spelling in the file but reserve names in the same namespace as its reader.
function makeUniqueName(preferred: string, used: Set<string>): string {
  const base = sanitizeEpName(preferred);
  let candidate = base;
  for (let i = 2; used.has(candidate.toUpperCase()); i++) {
    const suffix = `_${i}`;
    candidate = base.slice(0, 100 - suffix.length) + suffix;
  }
  used.add(candidate.toUpperCase());
  return candidate;
}

/** Magnus-Tetens dew-point (°C) from dry-bulb (°C) and relative humidity fraction in (0, 1]. */
function dewPointFromDbRh(dbC: number, rh: number): number {
  const clampedRh = Math.max(0.01, Math.min(1, rh));
  const a = 17.625;
  const b = 243.04;
  const alpha = Math.log(clampedRh) + (a * dbC) / (b + dbC);
  return roundN((b * alpha) / (a - alpha), 2);
}

function isWinterCondition(cond: SiteDesignCondition): boolean {
  if (cond.season.toLowerCase() === "winter") return true;
  if (cond.basis === "heating_dry_bulb") return true;
  return false;
}

function compileDesignDay(cond: SiteDesignCondition, barometricPressurePa: number): Record<string, unknown> {
  const winter = isWinterCondition(cond);
  const month = cond.month ?? (winter ? 1 : 7);
  const day = cond.day ?? 21;
  const base: Record<string, unknown> = {
    month,
    day_of_month: day,
    day_type: winter ? "WinterDesignDay" : "SummerDesignDay",
    maximum_dry_bulb_temperature: roundN(cond.dryBulbC, 2),
    daily_dry_bulb_temperature_range: roundN(cond.dailyRangeC ?? (winter ? 0 : 10.5), 2),
    dry_bulb_temperature_range_modifier_type: "DefaultMultipliers",
    barometric_pressure: roundN(barometricPressurePa, 1),
    wind_speed: roundN(cond.windSpeedMPerS ?? (winter ? 4.9 : 3.4), 2),
    wind_direction: roundN(cond.windDirectionDeg ?? (winter ? 270 : 180), 1),
    rain_indicator: "No",
    snow_indicator: "No",
    daylight_saving_time_indicator: "No",
    solar_model_indicator: "ASHRAEClearSky",
    sky_clearness: roundN(cond.skyClearness ?? (winter ? 0.0 : 1.0), 3),
  };

  const humidity = designHumidity(cond);
  if (humidity?.kind === "enthalpy") {
    base.humidity_condition_type = "Enthalpy";
    base.enthalpy_at_maximum_dry_bulb = roundN(humidity.kJPerKg * 1000, 1);
  } else if (humidity?.kind === "dew_point" || humidity?.kind === "wet_bulb") {
    base.humidity_condition_type = humidity.kind === "dew_point" ? "DewPoint" : "WetBulb";
    base.wetbulb_or_dewpoint_at_maximum_dry_bulb = roundN(humidity.tempC, 2);
  } else if (humidity?.kind === "relative_humidity") {
    base.humidity_condition_type = "DewPoint";
    base.wetbulb_or_dewpoint_at_maximum_dry_bulb = dewPointFromDbRh(cond.dryBulbC, humidity.fraction);
  } else {
    base.humidity_condition_type = "WetBulb";
    base.wetbulb_or_dewpoint_at_maximum_dry_bulb = roundN(winter ? cond.dryBulbC : Math.min(cond.dryBulbC - 5, 22.0), 2);
  }

  return base;
}

/** A clipped wall can start at any vertex. Rotate its counterclockwise
 * loop to the start of its bottom edge for the EnergyPlus geometry rule.
 * The order of the points around the face and their coordinates never change. */
function lowerLeftFirst(ring: readonly Vec3[]): readonly Vec3[] {
  let low = Infinity;
  for (const point of ring) low = Math.min(low, point[2]);
  const start = ring.findIndex((point, i) => Math.abs(point[2] - low) < 1e-3 &&
    Math.abs((ring[(i + 1) % ring.length]?.[2] ?? Infinity) - low) < 1e-3);
  return start > 0 ? [...ring.slice(start), ...ring.slice(0, start)] : ring;
}

function verticesToEpJson(verticesMm: readonly Vec3[]): Array<{
  readonly vertex_x_coordinate: number;
  readonly vertex_y_coordinate: number;
  readonly vertex_z_coordinate: number;
}> {
  return verticesMm.map((v) => ({
    vertex_x_coordinate: roundN(v[0] / 1000, 4),
    vertex_y_coordinate: roundN(v[1] / 1000, 4),
    vertex_z_coordinate: roundN(v[2] / 1000, 4),
  }));
}

function centroidMm(verticesMm: readonly Vec3[]): Vec3 {
  if (verticesMm.length === 0) return [0, 0, 0];
  let x = 0;
  let y = 0;
  let z = 0;
  for (const v of verticesMm) {
    x += v[0];
    y += v[1];
    z += v[2];
  }
  return [x / verticesMm.length, y / verticesMm.length, z / verticesMm.length];
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function dist3(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function surfaceTypeOf(category: AnalyticalSurface["category"]): "Wall" | "Floor" | "Roof" | "Ceiling" {
  switch (category) {
    case "exterior_wall":
    case "interior_wall":
    case "air_wall":
      return "Wall";
    case "floor_ground":
    case "floor_interior":
    case "floor_exterior":
      return "Floor";
    case "roof":
      return "Roof";
    case "ceiling":
      return "Ceiling";
    case "shading":
      return "Wall";
  }
}

interface MaterialRegistry {
  readonly materials: Record<string, Record<string, unknown>>;
  readonly noMass: Record<string, Record<string, unknown>>;
  readonly simpleGlazing: Record<string, Record<string, unknown>>;
  readonly constructions: Record<string, Record<string, unknown>>;
  readonly warnings: string[];
  readonly warnedLegacyKeys: Set<string>;
  readonly invalidGlazingConstructions: Set<string>;
}

function createMaterialRegistry(warnings: string[]): MaterialRegistry {
  const noMass: Record<string, Record<string, unknown>> = {
    Mat_ExteriorWall_Default: {
      roughness: "MediumRough",
      thermal_resistance: 2.6, // ~R-15 IP + films
      thermal_absorptance: 0.9,
      solar_absorptance: 0.7,
      visible_absorptance: 0.7,
    },
    Mat_InteriorWall_Default: {
      roughness: "Smooth",
      thermal_resistance: 0.45,
      thermal_absorptance: 0.9,
      solar_absorptance: 0.5,
      visible_absorptance: 0.5,
    },
    Mat_FloorGround_Default: {
      roughness: "MediumRough",
      thermal_resistance: 1.5,
      thermal_absorptance: 0.9,
      solar_absorptance: 0.7,
      visible_absorptance: 0.7,
    },
    Mat_FloorInterior_Default: {
      roughness: "MediumSmooth",
      thermal_resistance: 0.65,
      thermal_absorptance: 0.9,
      solar_absorptance: 0.6,
      visible_absorptance: 0.6,
    },
    Mat_Roof_Default: {
      roughness: "Rough",
      thermal_resistance: 5.1, // ~R-30 IP
      thermal_absorptance: 0.9,
      solar_absorptance: 0.7,
      visible_absorptance: 0.7,
    },
    Mat_Ceiling_Default: {
      roughness: "Smooth",
      thermal_resistance: 0.5,
      thermal_absorptance: 0.9,
      solar_absorptance: 0.5,
      visible_absorptance: 0.5,
    },
    Mat_Door_Default: {
      roughness: "MediumSmooth",
      thermal_resistance: roundN(Math.max(0.05, 1 / DEFAULT_DOOR_U_SI - R_AIR_FILMS_SI), 4),
      thermal_absorptance: 0.9,
      solar_absorptance: 0.7,
      visible_absorptance: 0.7,
    },
  };

  const simpleGlazing: Record<string, Record<string, unknown>> = {
    Glazing_Window_Default: {
      u_factor: DEFAULT_WINDOW_U_SI,
      solar_heat_gain_coefficient: DEFAULT_WINDOW_SHGC,
      visible_transmittance: 0.65,
    },
  };

  const constructions: Record<string, Record<string, unknown>> = {
    Const_ExteriorWall_Default: { outside_layer: "Mat_ExteriorWall_Default" },
    Const_InteriorWall_Default: { outside_layer: "Mat_InteriorWall_Default" },
    Const_FloorGround_Default: { outside_layer: "Mat_FloorGround_Default" },
    Const_FloorInterior_Default: { outside_layer: "Mat_FloorInterior_Default" },
    Const_Roof_Default: { outside_layer: "Mat_Roof_Default" },
    Const_Ceiling_Default: { outside_layer: "Mat_Ceiling_Default" },
    Const_Window_Default: { outside_layer: "Glazing_Window_Default" },
    Const_Door_Default: { outside_layer: "Mat_Door_Default" },
  };

  return {
    materials: {},
    noMass,
    simpleGlazing,
    constructions,
    warnings,
    warnedLegacyKeys: new Set<string>(),
    invalidGlazingConstructions: new Set<string>(),
  };
}

function recordLegacyThermalWarning(reg: MaterialRegistry, elementId: string | undefined, label: string, parsed: ParsedThermalValue | undefined): void {
  if (!parsed || !parsed.needsUpgrade) return;
  const key = `${elementId ?? "surface"}:${parsed.kind}:${parsed.originalText ?? ""}`;
  if (reg.warnedLegacyKeys.has(key)) return;
  reg.warnedLegacyKeys.add(key);
  const who = elementId ? `element ${elementId}` : label;
  if (parsed.source === "legacy_text") {
    reg.warnings.push(
      `Legacy text ${parsed.kind} "${parsed.originalText ?? ""}" on ${who} was parsed as ${roundN(parsed.parsedNumericSi ?? 0, 4)} SI (${parsed.detectedUnit ?? "unit"}); upgrade to a typed numeric property.`,
    );
  } else if (parsed.source === "unparseable_text") {
    reg.warnings.push(`Unparseable ${parsed.kind} "${parsed.originalText ?? ""}" on ${who}; falling back to default thermal property.`);
  }
}

function resolveSurfaceConstruction(
  reg: MaterialRegistry,
  model: ModelState,
  surface: AnalyticalSurface,
  layerSets?: ReadonlyMap<string, MaterialLayerSet>,
): ResolvedSurfaceThermalAssembly {
  recordLegacyThermalWarning(reg, surface.sourceElementId, surface.id, surface.uValue);
  recordLegacyThermalWarning(reg, surface.sourceElementId, surface.id, surface.rValue);

  const resolved = resolveSurfaceThermalAssembly(model, surface, {
    ...(layerSets ? { layerSets } : {}),
  });

  for (const w of resolved.warnings) {
    const key = `thermal_mass:${w}`;
    if (!reg.warnedLegacyKeys.has(key)) {
      reg.warnedLegacyKeys.add(key);
      reg.warnings.push(w);
    }
  }

  for (const layer of resolved.layers) {
    if (layer.kind === "material") {
      if (!reg.materials[layer.epMaterialName]) {
        reg.materials[layer.epMaterialName] = layer.epObject;
      }
    } else if (!reg.noMass[layer.epMaterialName]) {
      reg.noMass[layer.epMaterialName] = layer.epObject;
    }
  }

  if (resolved.layers.length > 0 && !reg.constructions[resolved.constructionName]) {
    const entry: Record<string, unknown> = { outside_layer: resolved.layers[0]!.epMaterialName };
    for (let i = 1; i < resolved.layers.length; i++) {
      entry[`layer_${i + 1}`] = resolved.layers[i]!.epMaterialName;
    }
    reg.constructions[resolved.constructionName] = entry;
  }

  return resolved;
}

/** The same construction seen from its other side. One that reads the same both ways keeps its name. */
function reversedConstruction(reg: MaterialRegistry, name: string): string {
  const own = reg.constructions[name];
  if (!own) return name;
  const layers = Object.entries(own)
    .map(([key, material]) => ({ at: key === "outside_layer" ? 1 : Number(key.slice("layer_".length)), material }))
    .sort((a, b) => a.at - b.at)
    .map((l) => l.material);
  if (layers.every((m, i) => m === layers[layers.length - 1 - i])) return name;
  const reversed = `${name}_Reversed`;
  reg.constructions[reversed] ??= Object.fromEntries([...layers].reverse().map((m, i) => [i === 0 ? "outside_layer" : `layer_${i + 1}`, m]));
  return reversed;
}

function resolveSubSurfaceConstruction(
  reg: MaterialRegistry,
  sub: AnalyticalSubSurface,
  model: ModelState,
): string {
  // Also inspect raw opening element values in case an author used an alternate thermal key
  const rawEl = model.elements[sub.elementId];
  const rawValues = rawEl && "values" in rawEl ? (rawEl.values as Readonly<Record<string, unknown>> | undefined) : undefined;
  let uParsed: ParsedThermalValue = sub.uValue;
  if (uParsed.source === "missing" && rawValues) {
    const fallbackRaw = rawValues["u_value"] ?? rawValues["thermal.u_value"] ?? rawValues["architecture.thermal_transmittance"];
    if (fallbackRaw !== undefined) uParsed = parseThermalTextValue(fallbackRaw, "u_value");
  }
  let shgcParsed: ParsedThermalValue = sub.shgc;
  if (shgcParsed.source === "missing" && rawValues) {
    const fallbackRaw = rawValues["shgc"] ?? rawValues["thermal.shgc"] ?? rawValues["architecture.shgc"];
    if (fallbackRaw !== undefined) shgcParsed = parseThermalTextValue(fallbackRaw, "shgc");
  }

  recordLegacyThermalWarning(reg, sub.elementId, sub.id, uParsed);
  recordLegacyThermalWarning(reg, sub.elementId, sub.id, shgcParsed);

  if (sub.openingType === "door") {
    if (uParsed.parsedNumericSi !== undefined && uParsed.parsedNumericSi > 0) {
      const rSi = roundN(Math.max(0.05, 1 / uParsed.parsedNumericSi - R_AIR_FILMS_SI), 3);
      const matName = `Mat_Door_R${String(rSi).replace(".", "_")}`;
      const constName = `Const_Door_R${String(rSi).replace(".", "_")}`;
      if (!reg.noMass[matName]) {
        reg.noMass[matName] = {
          roughness: "MediumSmooth",
          thermal_resistance: rSi,
          thermal_absorptance: 0.9,
          solar_absorptance: 0.7,
          visible_absorptance: 0.7,
        };
      }
      if (!reg.constructions[constName]) {
        reg.constructions[constName] = { outside_layer: matName };
      }
      return constName;
    }
    return "Const_Door_Default";
  }

  return simpleGlazingConstruction(reg, sub.elementId, {
    uSi: uParsed.parsedNumericSi ?? DEFAULT_WINDOW_U_SI,
    shgc: shgcParsed.parsedNumericSi ?? DEFAULT_WINDOW_SHGC,
    ...(shgcParsed.source === "unparseable_text" ? { invalidShgc: shgcParsed.originalText ?? "unknown" } : {}),
  });
}

/** Keep the solver input and construction identity at source precision. EnergyPlus 26.1
 * WindowMaterial:SimpleGlazingSystem requires both solar and visible fractions strictly inside (0, 1). */
function simpleGlazingConstruction(
  reg: MaterialRegistry,
  source: string,
  input: {
    readonly uSi: number;
    readonly shgc: number;
    readonly visibleTransmittance?: number;
    readonly invalidShgc?: number | string;
    readonly invalidVt?: number;
  },
): string {
  const { uSi } = input;
  const invalidShgc = input.invalidShgc ?? (input.shgc > 0 && input.shgc < 1 ? undefined : input.shgc);
  const shgc = invalidShgc === undefined ? input.shgc : DEFAULT_WINDOW_SHGC;
  const inferredVt = Math.min(0.85, Math.max(0.2, shgc * 1.45));
  const vt = input.visibleTransmittance ?? inferredVt;
  const invalidVt = input.invalidVt ?? (vt > 0 && vt < 1 ? undefined : vt);
  const visible = invalidVt === undefined ? vt : inferredVt;
  const fallback = invalidShgc !== undefined || invalidVt !== undefined;
  if (invalidShgc !== undefined) {
    reg.warnings.push(`Glazing ${source}: SHGC ${invalidShgc} must be greater than 0 and less than 1. EnergyPlus uses ${shgc} for simulation only.`);
  }
  if (invalidVt !== undefined) {
    reg.warnings.push(`Glazing ${source}: visible transmittance ${invalidVt} must be greater than 0 and less than 1. EnergyPlus uses ${visible} for simulation only.`);
  }
  if (!fallback && input.visibleTransmittance === undefined && uSi === DEFAULT_WINDOW_U_SI && shgc === DEFAULT_WINDOW_SHGC) {
    return "Const_Window_Default";
  }

  // Never share a fallback with a verified input. Equal U and SHGC may still have different optical properties.
  const tag = `U${uSi}_S${shgc}${visible === inferredVt ? "" : `_V${visible}`}${fallback ? "_Fallback" : ""}`.replace(/\./g, "_");
  const matName = `Glazing_${tag}`;
  const constName = `Const_Window_${tag}`;
  if (!reg.simpleGlazing[matName]) {
    reg.simpleGlazing[matName] = { u_factor: uSi, solar_heat_gain_coefficient: shgc, visible_transmittance: visible };
    reg.constructions[constName] = { outside_layer: matName };
  }
  if (fallback) reg.invalidGlazingConstructions.add(constName);
  return constName;
}

/** No-mass construction carrying a glass wall's U-value when it cannot hold a window object. */
function glazedWallOpaqueConstruction(reg: MaterialRegistry, fen: GlazedWallFenestration): string {
  const rSi = roundN(Math.max(0.05, 1 / fen.uSi - R_AIR_FILMS_SI), 3);
  const tag = String(rSi).replace(".", "_");
  const matName = `Mat_GlazedWall_NoMass_R${tag}`;
  const constName = `Const_GlazedWall_NoMass_R${tag}`;
  if (!reg.noMass[matName]) {
    reg.noMass[matName] = { roughness: "VerySmooth", thermal_resistance: rSi, thermal_absorptance: 0.84, solar_absorptance: 0.3, visible_absorptance: 0.3 };
  }
  if (!reg.constructions[constName]) reg.constructions[constName] = { outside_layer: matName };
  return constName;
}

/** Share of a glass wall's polygon emitted as its window (linear scale about the centroid). */
const GLAZED_WALL_WINDOW_LINEAR_SCALE = 0.99;

interface PendingSurface {
  readonly name: string;
  readonly spaceId: ElementId;
  readonly zoneName: string;
  readonly surface: AnalyticalSurface;
  readonly constructionName: string;
  readonly centroid: Vec3;
  /** Set for a glass wall emitted as a host wall carrying one window of the glazing's U and SHGC. */
  readonly glazedWindow?: { readonly constructionName: string };
}

/** Recover only a single unambiguous shared wall. The two air volumes and
 * winding stay on their original planes. The balance is not assumed outdoors. */
function partialWall(model: ModelState, a: AnalyticalSurface, b: AnalyticalSurface) {
  if (a.category !== "interior_wall" || b.category !== "interior_wall" ||
      a.adjacency.kind !== "surface" || b.adjacency.kind !== "surface" ||
      a.glazedWall || b.glazedWall || a.sourceElementId !== b.sourceElementId ||
      a.subSurfaces.length !== b.subSurfaces.length) return null;
  const split = partitionOpposingFaces(a.verticesMm, b.verticesMm);
  if (!split || split.areaM2 < 1e-4 || split.separationMm < -1e-3) return null;
  if (split.separationMm > 1e-3) {
    const host = a.sourceElementId && model.elements[a.sourceElementId];
    if (!host || host.kind !== "wall" || Math.abs(host.thickness - split.separationMm) > 1) return null;
  }
  // An opening crossing the seam cannot be modelled on an adiabatic
  // remainder. Keep the refusal instead of deleting or shrinking any door.
  const other = new Map(b.subSurfaces.map(s => [s.elementId, s]));
  if (other.size !== b.subSurfaces.length) return null;
  for (const sub of a.subSurfaces) {
    const mate = other.get(sub.elementId);
    if (!mate || !sub.withinHostBounds || !mate.withinHostBounds || sub.overlapsSiblingIds.length || mate.overlapsSiblingIds.length ||
        sub.openingType !== mate.openingType || sub.role !== mate.role ||
        fitSubSurfaceToBase(split.first.common, sub.verticesMm).kind !== "inside" ||
        fitSubSurfaceToBase(split.second.common, mate.verticesMm).kind !== "inside") return null;
    const overlap = opposingFaceOverlap(sub.verticesMm, mate.verticesMm);
    if (!overlap?.coversSmaller || Math.abs(sub.grossAreaM2 - overlap.areaM2) > 1e-7 ||
        Math.abs(mate.grossAreaM2 - overlap.areaM2) > 1e-7) return null;
    other.delete(sub.elementId);
  }
  const valid = (s: AnalyticalSurface, parts: typeof split.first) => {
    const area = parts.remainder.reduce((sum, p) => sum + p.areaM2, split.areaM2);
    return parts.remainder.every(p => p.areaM2 >= 1e-4) && Math.abs(area - s.grossAreaM2) < 1e-7 &&
      split.areaM2 > s.grossAreaM2 - s.netAreaM2;
  };
  if (!valid(a, split.first) || !valid(b, split.second) || !(split.first.remainder.length || split.second.remainder.length)) return null;
  return split;
}

/** EnergyPlus 26.1 SurfaceGeometry.cc compares reciprocal net areas in both
 * directions. With unit zone multipliers, the smaller face sets the 2% limit. */
function interzoneAreaMismatch(a: AnalyticalSurface, b: AnalyticalSurface): boolean {
  const limit = Math.min(a.netAreaM2, b.netAreaM2) * 1.02;
  // The kernel deducts the sum of opening areas from the gross face. After
  // subtraction, rounding error scales with the operands, not the remainder.
  // Allow one machine epsilon per term, without a physical area tolerance.
  const roundoff = Number.EPSILON * (
    limit + a.grossAreaM2 * a.subSurfaces.length + b.grossAreaM2 * b.subSurfaces.length
  );
  return Math.max(a.netAreaM2, b.netAreaM2) - limit > roundoff;
}

function collectWatchedElementIds(
  model: ModelState,
  spaces: readonly SpaceAnalyticalBoundaries[],
  shadingSurfaces: readonly AnalyticalSurface[],
  extraWatchedIds?: readonly ElementId[],
): readonly ElementId[] {
  const ids = new Set<string>();
  if (model.elements[SITE_ID]) ids.add(SITE_ID);
  for (const sp of spaces) {
    ids.add(sp.spaceId);
    if (sp.levelId) ids.add(sp.levelId);
    if (sp.verticalBounds.roofElementId) ids.add(sp.verticalBounds.roofElementId);
    if (sp.verticalBounds.ceilingElementId) ids.add(sp.verticalBounds.ceilingElementId);
    for (const s of sp.surfaces) {
      if (s.sourceElementId) ids.add(s.sourceElementId);
      for (const sub of s.subSurfaces) ids.add(sub.elementId);
    }
  }
  for (const sh of shadingSurfaces) {
    if (sh.sourceElementId) ids.add(sh.sourceElementId);
  }
  for (const lp of elementsOfKind(model.elements, "load_point")) {
    if (lp.basis === "calc" && lp.source?.ref.startsWith("thermal:")) continue;
    const anchor = loadAnchorOf(lp);
    if (anchor.kind === "space" && ids.has(anchor.id)) ids.add(lp.id);
  }
  if (extraWatchedIds) {
    for (const id of extraWatchedIds) ids.add(id);
  }
  return [...ids].sort(byLex).map(asElementId);
}

/**
 * Compile a MutinyBIM `ModelState` into a deterministic EnergyPlus 26.1 `epJSON`
 * document with full geometry, materials, design days, internal loads, outdoor
 * air, and IdealLoadsAirSystem sizing definitions.
 */
export function compileModelToEpJson(model: ModelState, opts: EpJsonCompileOptions = {}): EpJsonCompileResult {
  const { infiltrationAch } = opts;
  if (infiltrationAch !== undefined && (!Number.isFinite(infiltrationAch) || infiltrationAch < 0 || infiltrationAch > 50)) {
    throw new RangeError("Set infiltrationAch to a number from 0 to 50 air changes per hour.");
  }
  const indoorRelativeHumidity = opts.indoorRelativeHumidity ?? DEFAULT_INDOOR_DESIGN_RELATIVE_HUMIDITY;
  if (!Number.isFinite(indoorRelativeHumidity) || indoorRelativeHumidity <= 0 || indoorRelativeHumidity >= 1) {
    throw new RangeError("Set indoorRelativeHumidity to a fraction between 0 and 1, such as 0.5 for 50 %.");
  }
  const warnings: string[] = [];
  const rawBoundaries = extractModelAnalyticalBoundaries(model, {
    ...(opts.materialLayerSets ? { materialLayerSets: opts.materialLayerSets } : {}),
    ...(opts.linked ? { linked: opts.linked } : {}),
  });

  // A plenum sits on a ceiling level of its own, over the rooms of the level asked for.
  const plenums = plenumGeometry(model, rawBoundaries);
  const { boundaries } = plenums;
  const onLevel = new Set(rawBoundaries.spaces.filter((s) => !opts.levelId || s.levelId === opts.levelId).map((s) => s.spaceId));
  const overLevel = new Set(
    rawBoundaries.spaces.flatMap((s) => (onLevel.has(s.spaceId) ? s.surfaces.flatMap((f) => (f.adjacency.kind === "surface" ? [f.adjacency.adjacentSpaceId] : [])) : [])),
  );
  const filteredSpaces = boundaries.spaces.filter((s) => onLevel.has(s.spaceId) || (s.spaceRole === "plenum" && overLevel.has(s.spaceId)));
  warnings.push(...plenums.warnings);

  const site = siteOf(model);
  const barometricPa = siteBarometricPressurePa(site);

  const nonConvexSpaces = filteredSpaces.filter((s) => !s.isConvex);
  const solarDistribution = nonConvexSpaces.length > 0 ? "FullExterior" : "FullInteriorAndExterior";
  if (nonConvexSpaces.length > 0) {
    const names = nonConvexSpaces.map((s) => (s.spaceNumber ? `${s.spaceNumber} ${s.spaceName}`.trim() : s.spaceName || s.spaceId));
    warnings.push(
      `Non-convex space(s) detected (${names.join(", ")}); selected Building.solar_distribution = "FullExterior" for "EnergyPlus version 26.x" software compatibility.`,
    );
  }

  const lat = site.location?.latitudeDeg ?? 39.7392;
  const lon = site.location?.longitudeDeg ?? -104.9903;
  // Keep the original order for hashed design-day receipts. Later interzone
  // warnings can move to the front, so a saved array offset would go stale.
  const defaultLocationWarning = `Site has no authored geographic location; using default Site:Location coordinates (${lat}, ${lon}).`;
  if (!site.location) warnings.push(defaultLocationWarning);
  const tz = site.location?.timeZoneOffsetHours ?? Math.max(-12, Math.min(14, Math.round(lon / 15)));
  const elevM = roundN((site.location?.elevationMm ?? 0) / 1000, 3);
  const locName = sanitizeEpName(site.location?.label?.trim() || "Default Site");

  const designConditions: readonly SiteDesignCondition[] =
    site.designConditions && site.designConditions.length > 0 ? site.designConditions : DEFAULT_DESIGN_CONDITIONS;
  const climate = resolveSiteClimate(model);
  if (climate.warning) warnings.push(climate.warning);
  const defaultDesignDays = !site.designConditions || site.designConditions.length === 0;
  if (defaultDesignDays) {
    warnings.push(
      `DEFAULT DESIGN DAYS: the site has no designConditions, so the generic design days (summer 33.3 °C / 92 °F dry bulb, winter -10 °C / 14 °F) are emitted. They are not for this site's climate (zone ${climate.climateZone}, ${climate.source.replace(/_/g, " ")}); sized heating and cooling loads follow them, not the site. Add site.designConditions from the ASHRAE climatic design conditions for the nearest station.`,
    );
  }

  const designDayObjects: Record<string, Record<string, unknown>> = {};
  const usedDesignDayNames = new Set<string>();
  const designDayNameToConditionId = new Map<string, string>();
  for (const cond of designConditions) {
    const ddName = makeUniqueName(cond.label ? `${cond.id} - ${cond.label}` : cond.id, usedDesignDayNames);
    designDayObjects[ddName] = compileDesignDay(cond, barometricPa);
    designDayNameToConditionId.set(ddName, cond.id);
  }

  const matReg = createMaterialRegistry(warnings);
  const zonesObj: Record<string, Record<string, unknown>> = {};
  const surfacesObj: Record<string, Record<string, unknown>> = {};
  const fenestrationsObj: Record<string, Record<string, unknown>> = {};
  const shadingsObj: Record<string, Record<string, unknown>> = {};
  const peopleObj: Record<string, Record<string, unknown>> = {};
  const lightsObj: Record<string, Record<string, unknown>> = {};
  const equipObj: Record<string, Record<string, unknown>> = {};
  const infiltrationObj: Record<string, Record<string, unknown>> = {};
  const dsoaObj: Record<string, Record<string, unknown>> = {};
  const humidistatObj: Record<string, Record<string, unknown>> = {};
  const designOutdoorAir = new Map<ElementId, SpaceDesignOutdoorAir>();
  const sizingZoneObj: Record<string, Record<string, unknown>> = {};
  const idealLoadsObj: Record<string, Record<string, unknown>> = {};
  const equipListObj: Record<string, Record<string, unknown>> = {};
  const equipConnObj: Record<string, Record<string, unknown>> = {};
  const hvacZoneInputs: HvacTopologyZoneInput[] = [];
  const returnPlenums: ReturnPlenumInput[] = [];
  const thermostatObj: Record<string, Record<string, unknown>> = {};
  // People, lights and equipment follow the hours of the unit that serves the room.
  const roomGains = roomGainSchedules(model);
  warnings.push(...roomGains.warnings);
  const gainSchedulesObj: Record<string, Record<string, unknown>> = {};
  const gainScheduleNames = new Map<string, string>();
  const usedGainNames = new Set<string>(["InternalGains_DesignDay".toUpperCase()]);
  const gainScheduleName = (spaceId: ElementId): string => {
    const room = roomGains.bySpace.get(spaceId);
    if (!room) return "InternalGains_DesignDay";
    let name = gainScheduleNames.get(room.key);
    if (!name) {
      name = makeUniqueName(`InternalGains_${room.key}`, usedGainNames);
      gainScheduleNames.set(room.key, name);
      gainSchedulesObj[name] = { schedule_type_limits_name: "Fraction", data: gainScheduleData(room) };
    }
    return name;
  };
  const extraSchedulesObj: Record<string, Record<string, unknown>> = {};
  const dualSetpointObj: Record<string, Record<string, unknown>> = {
    DualSetpoint_Default: {
      heating_setpoint_temperature_schedule_name: "HeatingSetpoint",
      cooling_setpoint_temperature_schedule_name: "CoolingSetpoint",
    },
  };
  const surfaceConstructionNames = new Map<string, string>();
  const surfaceThermalAssemblies = new Map<string, ResolvedSurfaceThermalAssembly>();
  const subSurfaceConstructionNames = new Map<string, string>();

  const spaceToZoneName = new Map<ElementId, string>();
  const zoneNameToSpaceId = new Map<string, ElementId>();
  const usedZoneNames = new Set<string>();
  const usedSurfaceNames = new Set<string>();
  const usedFenNames = new Set<string>();
  const usedShadingNames = new Set<string>();

  const pendingSurfaces: PendingSurface[] = [];
  const pendingBySpace = new Map<ElementId, PendingSurface[]>();

  const sortedSpaces = [...filteredSpaces].sort((a, b) => byLex(a.spaceId, b.spaceId));

  for (const sp of sortedSpaces) {
    const rawZoneLabel = sp.spaceNumber ? `Zone_${sp.spaceNumber}_${sp.spaceId}` : `Zone_${sp.spaceId}`;
    const zoneName = makeUniqueName(rawZoneLabel, usedZoneNames);
    // A plenum is a zone in the document but no room: it has no loads of its own to size or read back.
    const isPlenum = sp.spaceRole === "plenum";
    if (!isPlenum) {
      spaceToZoneName.set(sp.spaceId, zoneName);
      zoneNameToSpaceId.set(zoneName, sp.spaceId);
    }

    zonesObj[zoneName] = {
      direction_of_relative_north: 0,
      x_origin: 0,
      y_origin: 0,
      z_origin: 0,
      multiplier: 1,
      ceiling_height: roundN(sp.verticalBounds.heightMm / 1000, 4),
      volume: roundN(Math.max(0.01, sp.volumeM3), 4),
      floor_area: roundN(Math.max(0.01, sp.floorAreaM2), 4),
      ...(isPlenum ? { part_of_total_floor_area: "No" } : {}),
    };

    const list: PendingSurface[] = [];
    const sortedSurfaces = [...sp.surfaces].sort((a, b) => byLex(a.id, b.id));
    for (const s of sortedSurfaces) {
      if (s.verticesMm.length < 3 || s.grossAreaM2 < 1e-4) {
        warnings.push(`Skipped degenerate analytical surface ${s.id} on space ${sp.spaceId} (area ${roundN(s.grossAreaM2, 5)} m²).`);
        continue;
      }
      const surfName = makeUniqueName(`${zoneName}_${s.id}`, usedSurfaceNames);
      const resolvedAssembly = resolveSurfaceConstruction(matReg, model, s, opts.materialLayerSets);
      let constructionName = resolvedAssembly.constructionName;
      let glazedWindow: PendingSurface["glazedWindow"];
      if (s.glazedWall && s.category === "exterior_wall" && s.adjacency.kind === "outside") {
        // A glass wall is fenestration: one window of its U/SHGC fills the wall, or, where
        // EnergyPlus cannot take a window, the wall carries the glazing's U without solar gain.
        const fen = glazedWallFenestration(model, s);
        if (s.verticesMm.length <= 4 && s.subSurfaces.length === 0) {
          glazedWindow = { constructionName: simpleGlazingConstruction(matReg, s.sourceElementId ?? s.id, fen) };
        } else {
          constructionName = glazedWallOpaqueConstruction(matReg, fen);
          warnings.push(
            `Glass wall surface ${s.id} has ${s.verticesMm.length} vertices${s.subSurfaces.length > 0 ? " and hosted openings" : ""}; EnergyPlus windows take at most 4 vertices and no nested openings, so it is modelled as an opaque wall of the glazing U-value (${roundN(fen.uSi, 3)} W/m²·K) with no solar gain.`,
          );
        }
      }
      surfaceConstructionNames.set(s.id, constructionName);
      surfaceThermalAssemblies.set(s.id, resolvedAssembly);
      const pending: PendingSurface = {
        name: surfName,
        spaceId: sp.spaceId,
        zoneName,
        surface: s,
        constructionName,
        centroid: centroidMm(s.verticesMm),
        ...(glazedWindow ? { glazedWindow } : {}),
      };
      pendingSurfaces.push(pending);
      list.push(pending);
    }
    pendingBySpace.set(sp.spaceId, list);

    // Internal loads & HVAC ideal loads for the space
    const spaceEl = model.elements[sp.spaceId];
    if (spaceEl?.kind === "space") {
      const hasExteriorExposure = sp.surfaces.some((s) => s.adjacency.kind === "outside");
      const loads = resolveSpaceInternalLoads(model, spaceEl, sp.floorAreaM2, { hasExteriorExposure, infiltrationAch });
      const gains = gainScheduleName(sp.spaceId);
      if (loads.occupants > 0) {
        peopleObj[`People_${zoneName}`] = {
          zone_or_zonelist_or_space_or_spacelist_name: zoneName,
          number_of_people_schedule_name: gains,
          number_of_people_calculation_method: "People",
          number_of_people: loads.occupants,
          fraction_radiant: 0.3,
          sensible_heat_fraction: "Autocalculate",
          activity_level_schedule_name: "Activity_Office",
        };
      }
      if (loads.lightingW > 0) {
        lightsObj[`Lights_${zoneName}`] = {
          zone_or_zonelist_or_space_or_spacelist_name: zoneName,
          schedule_name: gains,
          design_level_calculation_method: "LightingLevel",
          lighting_level: loads.lightingW,
          return_air_fraction: loads.lightingToReturnFraction,
          fraction_radiant: roundN(0.42 * (1 - loads.lightingToReturnFraction), 4),
          fraction_visible: roundN(0.18 * (1 - loads.lightingToReturnFraction), 4),
          fraction_replaceable: 1.0,
        };
      }
      if (loads.equipmentW > 0) {
        equipObj[`Equip_${zoneName}`] = {
          zone_or_zonelist_or_space_or_spacelist_name: zoneName,
          schedule_name: gains,
          design_level_calculation_method: "EquipmentLevel",
          design_level: loads.equipmentW,
          fraction_latent: 0.0,
          fraction_radiant: 0.3,
          fraction_lost: 0.0,
        };
      }
      if (loads.infiltrationAch > 0) {
        infiltrationObj[`Infil_${zoneName}`] = {
          zone_or_zonelist_or_space_or_spacelist_name: zoneName,
          schedule_name: "AlwaysOn",
          design_flow_rate_calculation_method: "AirChanges/Hour",
          air_changes_per_hour: loads.infiltrationAch,
          constant_term_coefficient: 1.0,
          temperature_term_coefficient: 0.0,
          velocity_term_coefficient: 0.0,
          velocity_squared_term_coefficient: 0.0,
        };
      }

      if (isPlenum) {
        // Its room air node comes from the return path, so it needs no equipment connections of its own.
        const roomSpaceIds = plenums.roomsUnder.get(sp.spaceId) ?? [];
        if (roomSpaceIds.length > 0) returnPlenums.push({ plenumSpaceId: sp.spaceId, zoneName, label: `${sp.spaceNumber} ${sp.spaceName}`.trim() || sp.spaceId, roomSpaceIds });
        continue;
      }

      // One design outdoor air for every load path: the governing ventilation result (Voz)
      // when the outdoor-air reader has one, else the space-use people and area rates.
      const resolvedOutdoorAir = resolveSpaceDesignOutdoorAir(model, sp.spaceId, loads);
      const flowPerZone = resolvedOutdoorAir.source === "ventilation_calc" || resolvedOutdoorAir.source === "load_point";
      // The figure on record is the one written into the document.
      const outdoorAir = flowPerZone ? { ...resolvedOutdoorAir, m3PerS: roundN(resolvedOutdoorAir.m3PerS, 6) } : resolvedOutdoorAir;
      designOutdoorAir.set(sp.spaceId, outdoorAir);
      const dsoaName = `DSOA_${zoneName}`;
      dsoaObj[dsoaName] =
        flowPerZone
          ? { outdoor_air_method: "Flow/Zone", outdoor_air_flow_per_zone: outdoorAir.m3PerS }
          : {
              outdoor_air_method: "Sum",
              outdoor_air_flow_per_person: loads.oaPerPersonM3PerS,
              outdoor_air_flow_per_zone_floor_area: loads.oaPerAreaM3PerSM2,
            };

      sizingZoneObj[`SizingZone_${zoneName}`] = {
        zone_or_zonelist_name: zoneName,
        zone_cooling_design_supply_air_temperature_input_method: opts.supplyAirDeltaTC !== undefined ? "TemperatureDifference" : "SupplyAirTemperature",
        zone_cooling_design_supply_air_temperature: 12.8,
        zone_cooling_design_supply_air_temperature_difference: opts.supplyAirDeltaTC ?? 11.1,
        zone_heating_design_supply_air_temperature_input_method: opts.supplyAirHeatingDeltaTC !== undefined ? "TemperatureDifference" : "SupplyAirTemperature",
        zone_heating_design_supply_air_temperature: 40.0,
        zone_heating_design_supply_air_temperature_difference: opts.supplyAirHeatingDeltaTC ?? 18.9,
        zone_cooling_design_supply_air_humidity_ratio: 0.0085,
        zone_heating_design_supply_air_humidity_ratio: 0.008,
        design_specification_outdoor_air_object_name: dsoaName,
        cooling_design_air_flow_method: "DesignDay",
        heating_design_air_flow_method: "DesignDay",
      };

      hvacZoneInputs.push({
        spaceId: sp.spaceId,
        zoneName,
        floorAreaM2: sp.floorAreaM2,
        dsoaName,
        ...(loads.coolingSetpointC !== undefined ? { coolingSetpointC: loads.coolingSetpointC } : {}),
        ...(loads.heatingSetpointC !== undefined ? { heatingSetpointC: loads.heatingSetpointC } : {}),
      });

      const idealName = idealLoadsSystemName(zoneName);
      const supplyNode = `${zoneName}_SupplyNode`;
      const airNode = `${zoneName}_AirNode`;
      const returnNode = `${zoneName}_ReturnNode`;
      const equipListName = `EquipList_${zoneName}`;

      idealLoadsObj[idealName] = {
        zone_supply_air_node_name: supplyNode,
        maximum_heating_supply_air_temperature: 40.0,
        minimum_cooling_supply_air_temperature: 12.8,
        maximum_heating_supply_air_humidity_ratio: 0.0156,
        minimum_cooling_supply_air_humidity_ratio: 0.0077,
        heating_limit: "NoLimit",
        cooling_limit: "NoLimit",
        dehumidification_control_type: "ConstantSensibleHeatRatio",
        cooling_sensible_heat_ratio: 0.7,
        humidification_control_type: "None",
        design_specification_outdoor_air_object_name: dsoaName,
        outdoor_air_inlet_node_name: `${zoneName}_OANode`,
        demand_controlled_ventilation_type: "None",
        outdoor_air_economizer_type: "NoEconomizer",
        heat_recovery_type: "None",
      };
      humidistatObj[`Humidistat_${zoneName}`] = {
        zone_name: zoneName,
        humidifying_relative_humidity_setpoint_schedule_name: INDOOR_DESIGN_RH_HUMIDIFY_SCHEDULE,
        dehumidifying_relative_humidity_setpoint_schedule_name: INDOOR_DESIGN_RH_DEHUMIDIFY_SCHEDULE,
      };

      equipListObj[equipListName] = {
        load_distribution_scheme: "SequentialLoad",
        equipment: [
          {
            zone_equipment_object_type: "ZoneHVAC:IdealLoadsAirSystem",
            zone_equipment_name: idealName,
            zone_equipment_cooling_sequence: 1,
            zone_equipment_heating_or_no_load_sequence: 1,
          },
        ],
      };

      equipConnObj[`EquipConn_${zoneName}`] = {
        zone_name: zoneName,
        zone_conditioning_equipment_list_name: equipListName,
        zone_air_inlet_node_or_nodelist_name: supplyNode,
        zone_air_node_name: airNode,
        zone_return_air_node_or_nodelist_name: returnNode,
      };

      let dualSpName = "DualSetpoint_Default";
      if (loads.coolingSetpointC !== undefined || loads.heatingSetpointC !== undefined) {
        const htgSchedName = loads.heatingSetpointC !== undefined ? `HeatingSetpoint_${zoneName}` : "HeatingSetpoint";
        const clgSchedName = loads.coolingSetpointC !== undefined ? `CoolingSetpoint_${zoneName}` : "CoolingSetpoint";
        if (loads.heatingSetpointC !== undefined) {
          extraSchedulesObj[htgSchedName] = { schedule_type_limits_name: "Temperature", hourly_value: loads.heatingSetpointC };
        }
        if (loads.coolingSetpointC !== undefined) {
          extraSchedulesObj[clgSchedName] = { schedule_type_limits_name: "Temperature", hourly_value: loads.coolingSetpointC };
        }
        dualSpName = `DualSetpoint_${zoneName}`;
        dualSetpointObj[dualSpName] = {
          heating_setpoint_temperature_schedule_name: htgSchedName,
          cooling_setpoint_temperature_schedule_name: clgSchedName,
        };
      }

      thermostatObj[`Thermostat_${zoneName}`] = {
        zone_or_zonelist_name: zoneName,
        control_type_schedule_name: "ThermostatControlType",
        control_1_object_type: "ThermostatSetpoint:DualSetpoint",
        control_1_name: dualSpName,
      };
    }
  }

  // Pair reciprocal inter-zone surfaces before writing BuildingSurface:Detailed
  const pairedPartner = new Map<string, string>();
  const conflicts = new Map<string, { partner: string; reason: string }>();
  for (const ps of pendingSurfaces) {
    if (pairedPartner.has(ps.name)) continue;
    if (ps.surface.adjacency.kind !== "surface" && ps.surface.adjacency.kind !== "air_boundary") continue;
    const adjSpaceId = ps.surface.adjacency.adjacentSpaceId;
    if (!adjSpaceId) continue;
    const adjList = pendingBySpace.get(adjSpaceId);
    if (!adjList) continue;
    let best: PendingSurface | null = null;
    let bestDist = Infinity;
    for (const cand of adjList) {
      if (pairedPartner.has(cand.name)) continue;
      if (
        (cand.surface.adjacency.kind !== "surface" && cand.surface.adjacency.kind !== "air_boundary") ||
        cand.surface.adjacency.adjacentSpaceId !== ps.spaceId
      ) {
        continue;
      }
      const sameSource = ps.surface.sourceElementId !== undefined && ps.surface.sourceElementId === cand.surface.sourceElementId;
      const opposing = dot3(ps.surface.normal, cand.surface.normal) < -0.85;
      const d = dist3(ps.centroid, cand.centroid);
      if (sameSource || (opposing && d < 600)) {
        if (interzoneAreaMismatch(ps.surface, cand.surface)) {
          if (!conflicts.has(ps.name)) conflicts.set(ps.name, {
            partner: cand.name,
            reason: `Interzone areas differ by more than 2% for ${ps.name} (${roundN(ps.surface.netAreaM2, 4)} m²) and ${cand.name} (${roundN(cand.surface.netAreaM2, 4)} m²).`,
          });
          continue;
        }
        // Equal areas or a shared host cannot prove that the faces align.
        // Allow the smaller face to be fully contained at the 2% limit.
        const overlap = opposingFaceOverlap(ps.surface.verticesMm, cand.surface.verticesMm);
        if (!overlap?.coversSmaller) {
          if (!conflicts.has(ps.name)) conflicts.set(ps.name, {
            partner: cand.name,
            reason: overlap
              ? `Interzone faces ${ps.name} and ${cand.name} overlap by only ${roundN(overlap.areaM2, 4)} m² of the smaller ${roundN(Math.min(ps.surface.grossAreaM2, cand.surface.grossAreaM2), 4)} m² face.`
              : `Interzone faces ${ps.name} and ${cand.name} do not face each other in parallel planes.`,
          });
          continue;
        }
        if (d < bestDist) {
          bestDist = d;
          best = cand;
        }
      }
    }
    if (best) {
      pairedPartner.set(ps.name, best.name);
      pairedPartner.set(best.name, ps.name);
    }
  }

  // The initial matching pass preserves existing reciprocal pairs. Do not
  // infer one-to-many boundaries or choose an arbitrary overlapping neighbour.
  if (conflicts.size) {
    const wallNames = new Map(pendingSurfaces.map(ps => [ps.name, ps]));
    const splitByName = new Map<string, PendingSurface>();
    const remainders: PendingSurface[] = [];
    for (const [name, conflict] of conflicts) {
      const ps = wallNames.get(name);
      const mate = wallNames.get(conflict.partner);
      if (!ps || !mate || pairedPartner.has(name) || pairedPartner.has(mate.name) || conflicts.get(mate.name)?.partner !== name) continue;
      const unique = (from: PendingSurface, to: PendingSurface) => !pendingBySpace.get(to.spaceId)?.some(other =>
        other !== to && other.surface.adjacency.kind === "surface" && other.surface.adjacency.adjacentSpaceId === from.spaceId);
      if (!unique(ps, mate) || !unique(mate, ps)) continue;
      const parts = partialWall(model, ps.surface, mate.surface);
      if (!parts) continue;
      const assign = (item: PendingSurface, side: typeof parts.first, areaM2: number) => {
        const original = item.surface;
        const common = { ...original, verticesMm: side.common, grossAreaM2: areaM2, netAreaM2: areaM2 - (original.grossAreaM2 - original.netAreaM2) };
        splitByName.set(item.name, { ...item, surface: common, centroid: centroidMm(side.common) });
        for (const [i, patch] of side.remainder.entries()) {
          const id = `${original.id}:unmatched:${i + 1}`;
          const piece: AnalyticalSurface = {
            ...original, id, verticesMm: patch.vertices, adjacency: { kind: "adiabatic" },
            grossAreaM2: patch.areaM2, netAreaM2: patch.areaM2, subSurfaces: [],
          };
          surfaceConstructionNames.set(id, item.constructionName);
          const assembly = surfaceThermalAssemblies.get(original.id);
          if (assembly) surfaceThermalAssemblies.set(id, assembly);
          remainders.push({ ...item, surface: piece, name: makeUniqueName(`${item.name}_unmatched_${i + 1}`, usedSurfaceNames), centroid: centroidMm(patch.vertices) });
        }
      };
      assign(ps, parts.first, parts.areaM2);
      assign(mate, parts.second, parts.areaM2);
      pairedPartner.set(name, mate.name);
      pairedPartner.set(mate.name, name);
      const rest = ps.surface.grossAreaM2 + mate.surface.grossAreaM2 - 2 * parts.areaM2;
      warnings.unshift(`Partial wall between ${ps.name} and ${mate.name}. Heat transfer uses the shared ${roundN(parts.areaM2, 4)} m² gross area. Loads are incomplete. The remaining ${roundN(rest, 4)} m² is adiabatic. Verify those boundaries before sizing equipment.`);
    }
    for (const [i, ps] of pendingSurfaces.entries()) pendingSurfaces[i] = splitByName.get(ps.name) ?? ps;
    pendingSurfaces.push(...remainders);
  }

  // One floor, ceiling or partition is one assembly seen from two rooms. EnergyPlus stops unless
  // the second face lists the first one's layers in reverse, so a pair is written from one side.
  const spaceById = new Map(sortedSpaces.map((s) => [s.spaceId, s]));
  /** The side whose assembly the pair keeps: a stated one, else a plenum's ceiling, else the floor. */
  const pairRank = (ps: PendingSurface): number => {
    const stated = surfaceThermalAssemblies.get(ps.surface.id)?.thermalMassMode !== "default" ? 4 : 0;
    const adjacentId = ps.surface.adjacency.kind === "surface" ? ps.surface.adjacency.adjacentSpaceId : undefined;
    const underPlenum = ps.surface.category === "ceiling" && adjacentId !== undefined && spaceById.get(adjacentId)?.spaceRole === "plenum";
    return stated + (underPlenum ? 2 : ps.surface.category === "floor_interior" ? 1 : 0);
  };
  const pendingByName = new Map(pendingSurfaces.map((ps) => [ps.name, ps]));
  const pairedConstruction = new Map<string, string>();
  for (const ps of pendingSurfaces) {
    const other = pendingByName.get(pairedPartner.get(ps.name) ?? "");
    if (!other || pairedConstruction.has(ps.name)) continue;
    const [kept, second] = pairRank(other) > pairRank(ps) ? [other, ps] : [ps, other];
    const reversed = reversedConstruction(matReg, kept.constructionName);
    pairedConstruction.set(kept.name, kept.constructionName);
    pairedConstruction.set(second.name, reversed);
    surfaceConstructionNames.set(second.surface.id, reversed);
    const assembly = surfaceThermalAssemblies.get(kept.surface.id);
    if (assembly) surfaceThermalAssemblies.set(second.surface.id, { ...assembly, constructionName: reversed, layers: [...assembly.layers].reverse(), warnings: [] });
  }

  // First pass: resolve each pending surface's final EnergyPlus boundary condition and
  // pre-allocate sub-surface names so interzone ("Surface") sub-surfaces can pair reciprocally
  // via `outside_boundary_condition_object` (required by EnergyPlus GetSurfaceData).
  const surfaceBc = new Map<
    string,
    {
      outsideBoundaryCondition: string;
      sunExposure: "SunExposed" | "NoSun";
      windExposure: "WindExposed" | "NoWind";
      outsideBoundaryConditionObject: string | undefined;
      useAirBoundaryConstruction: boolean;
    }
  >();
  let usedAirBoundaryConstruction = false;
  const AIR_BOUNDARY_CONSTRUCTION_NAME = "Const_AirBoundary";
  // Map `surfaceName::elementId` -> pre-allocated fenestration name for reciprocal interzone pairing.
  const subNameBySurfaceAndElement = new Map<string, string>();
  const pendingSubNames = new Map<string, Map<string, string>>();
  const subFits = new Map<string, SubSurfaceFit>();
  const openingFits: EpJsonOpeningFit[] = [];
  const recordOpeningFit = (ps: PendingSurface, sub: AnalyticalSubSurface, fit: SubSurfaceFit, fenName: string | undefined): void => {
    const split = sub.openingWidthMm !== undefined && sub.openingWidthMm > sub.widthMm + 1;
    if (!split && fit.kind === "inside") return;
    const el = model.elements[sub.elementId];
    const mark = el && "mark" in el && typeof el.mark === "string" && el.mark.trim() ? el.mark.trim() : undefined;
    const label = mark ?? sub.elementId;
    const what = sub.openingType === "door" ? "Door" : sub.openingType === "window" ? "Window" : "Opening";
    const openingAreaM2 = roundN(((sub.openingWidthMm ?? sub.widthMm) * sub.heightMm) / 1e6, 4);
    const exportedAreaM2 = fit.kind === "outside" ? 0 : roundN(fit.kind === "clipped" ? fit.areaM2 : sub.grossAreaM2, 4);
    const who = `${what} ${label}${mark ? ` (${sub.elementId})` : ""}`;
    let message: string;
    if (fit.kind === "outside") {
      message = `${who} has no part inside wall surface ${ps.name} (it is above the room's ceiling or past the wall's end), so it is not written there: ${openingAreaM2} m² of it is not in the energy model on that surface.`;
    } else if (fit.kind === "clipped") {
      message = `${who} reaches past wall surface ${ps.name} (above the room's ceiling or past the wall's end): ${fenName} is cut to the ${exportedAreaM2} m² that fits${split ? ` of its part on this surface; the opening is ${openingAreaM2} m² and crosses onto the next face of its wall` : ` of its ${openingAreaM2} m²`}. The part cut off is not in the energy model.`;
    } else {
      message = `${who} crosses from wall surface ${ps.name} onto the next face of its wall (another room or wall): ${fenName} is its ${exportedAreaM2} m² part on this surface, of ${openingAreaM2} m² in all.`;
    }
    warnings.push(message);
    openingFits.push({
      elementId: sub.elementId,
      label,
      openingType: sub.openingType,
      zoneName: ps.zoneName,
      surfaceName: ps.name,
      ...(fenName !== undefined ? { fenestrationName: fenName } : {}),
      split,
      clipped: fit.kind !== "inside",
      openingAreaM2,
      exportedAreaM2,
    });
  };

  let warnedAboutPairing = false;
  for (const ps of pendingSurfaces) {
    const { surface } = ps;
    const conflict = conflicts.get(ps.name);
    if (conflict && !pairedPartner.has(ps.name)) {
      // One message per pair. Put the sizing consequence first so a capped
      // BIMScript report still shows it ahead of routine model warnings.
      if (conflicts.get(conflict.partner)?.partner === ps.name) conflicts.delete(conflict.partner);
      if (!warnedAboutPairing) {
        warnings.unshift(`${conflict.reason} Loads are incomplete. Unmatched faces are adiabatic, so the model omits heat transfer even across the overlap and skips their doors and windows. Split or align the boundaries before sizing equipment.`);
        warnedAboutPairing = true;
      } else {
        warnings.push(conflict.reason);
      }
    }
    let outsideBoundaryCondition: string;
    let sunExposure: "SunExposed" | "NoSun" = "NoSun";
    let windExposure: "WindExposed" | "NoWind" = "NoWind";
    let outsideBoundaryConditionObject: string | undefined;
    let useAirBoundaryConstruction = false;

    switch (surface.adjacency.kind) {
      case "outside":
        outsideBoundaryCondition = "Outdoors";
        sunExposure = "SunExposed";
        windExposure = "WindExposed";
        break;
      case "ground":
        outsideBoundaryCondition = "Ground";
        break;
      case "adiabatic":
        outsideBoundaryCondition = "Adiabatic";
        break;
      case "air_boundary": {
        const partner = pairedPartner.get(ps.name);
        if (partner) {
          outsideBoundaryCondition = "Surface";
          outsideBoundaryConditionObject = partner;
          useAirBoundaryConstruction = true;
          usedAirBoundaryConstruction = true;
        } else {
          outsideBoundaryCondition = "Adiabatic";
          warnings.push(
            `Air-boundary surface ${ps.name} has no reciprocal partner surface; degraded boundary condition to Adiabatic.`,
          );
        }
        break;
      }
      case "surface": {
        const partner = pairedPartner.get(ps.name);
        if (partner) {
          outsideBoundaryCondition = "Surface";
          outsideBoundaryConditionObject = partner;
        } else {
          outsideBoundaryCondition = "Adiabatic";
          warnings.push(
            `Surface ${ps.name} references adjacent space ${surface.adjacency.adjacentSpaceId} with no reciprocal partner surface; degraded boundary condition to Adiabatic.`,
          );
        }
        break;
      }
    }
    surfaceBc.set(ps.name, {
      outsideBoundaryCondition,
      sunExposure,
      windExposure,
      outsideBoundaryConditionObject,
      useAirBoundaryConstruction,
    });

    // Adiabatic / Ground base surfaces cannot host FenestrationSurface:Detailed in EnergyPlus.
    if (outsideBoundaryCondition === "Adiabatic" || outsideBoundaryCondition === "Ground") {
      continue;
    }
    const sortedSubs = [...surface.subSurfaces].sort((a, b) => byLex(a.id, b.id));
    const subMap = new Map<string, string>();
    for (const sub of sortedSubs) {
      if (sub.verticesMm.length < 3 || sub.grossAreaM2 < 1e-4) continue;
      // EnergyPlus refuses a sub-surface its base surface does not contain.
      const fit = fitSubSurfaceToBase(surface.verticesMm, sub.verticesMm);
      subFits.set(sub.id, fit);
      if (fit.kind === "outside") {
        recordOpeningFit(ps, sub, fit, undefined);
        continue;
      }
      const fenName = makeUniqueName(`${ps.name}_${sub.elementId}`, usedFenNames);
      subMap.set(sub.id, fenName);
      if (!subNameBySurfaceAndElement.has(`${ps.name}::${sub.elementId}`)) {
        subNameBySurfaceAndElement.set(`${ps.name}::${sub.elementId}`, fenName);
      }
    }
    pendingSubNames.set(ps.name, subMap);
  }

  // Emit BuildingSurface:Detailed and FenestrationSurface:Detailed
  for (const ps of pendingSurfaces) {
    const { surface } = ps;
    const bc = surfaceBc.get(ps.name)!;
    const { outsideBoundaryCondition, sunExposure, windExposure, outsideBoundaryConditionObject, useAirBoundaryConstruction } = bc;

    const ordered = surfaceTypeOf(surface.category) === "Wall" ? lowerLeftFirst(surface.verticesMm) : surface.verticesMm;
    const surfEntry: Record<string, unknown> = {
      surface_type: surfaceTypeOf(surface.category),
      construction_name: useAirBoundaryConstruction ? AIR_BOUNDARY_CONSTRUCTION_NAME : (pairedConstruction.get(ps.name) ?? ps.constructionName),
      zone_name: ps.zoneName,
      outside_boundary_condition: outsideBoundaryCondition,
      sun_exposure: sunExposure,
      wind_exposure: windExposure,
      vertices: verticesToEpJson(ordered),
    };
    if (outsideBoundaryConditionObject !== undefined) {
      surfEntry.outside_boundary_condition_object = outsideBoundaryConditionObject;
    }
    surfacesObj[ps.name] = surfEntry;

    // EnergyPlus forbids windows/doors on Adiabatic or Ground surfaces.
    if (outsideBoundaryCondition === "Adiabatic" || outsideBoundaryCondition === "Ground") {
      continue;
    }

    // Hosted fenestrations
    const sortedSubs = [...surface.subSurfaces].sort((a, b) => byLex(a.id, b.id));
    const subMap = pendingSubNames.get(ps.name);
    for (const sub of sortedSubs) {
      if (sub.verticesMm.length < 3 || sub.grossAreaM2 < 1e-4) {
        warnings.push(`Skipped degenerate sub-surface ${sub.id} on surface ${ps.name}.`);
        continue;
      }
      const fenName = subMap?.get(sub.id);
      if (!fenName) continue;
      let partnerFenName: string | undefined;
      if (outsideBoundaryCondition === "Surface") {
        // Interzone sub-surfaces MUST reference a reciprocal sub-surface on the partner surface.
        partnerFenName = outsideBoundaryConditionObject
          ? subNameBySurfaceAndElement.get(`${outsideBoundaryConditionObject}::${sub.elementId}`)
          : undefined;
        if (!partnerFenName) {
          warnings.push(
            `Skipped unpaired interzone sub-surface ${sub.id} (${sub.elementId}) on surface ${ps.name} (no reciprocal opening on partner surface ${outsideBoundaryConditionObject ?? "unknown"}).`,
          );
          continue;
        }
      }
      const subConstructionName = resolveSubSurfaceConstruction(matReg, sub, model);
      subSurfaceConstructionNames.set(sub.id, subConstructionName);
      const fenEntry: Record<string, unknown> = {
        surface_type: sub.openingType === "door" ? "Door" : "Window",
        construction_name: subConstructionName,
        building_surface_name: ps.name,
      };
      if (partnerFenName) {
        fenEntry.outside_boundary_condition_object = partnerFenName;
      }
      const fit = subFits.get(sub.id);
      const fitted = lowerLeftFirst(fit && fit.kind !== "outside" ? fit.verticesMm : sub.verticesMm);
      if (fit) recordOpeningFit(ps, sub, fit, fenName);
      const maxVerts = Math.min(fitted.length, 4);
      for (let i = 0; i < maxVerts; i++) {
        const v = fitted[i]!;
        fenEntry[`vertex_${i + 1}_x_coordinate`] = roundN(v[0] / 1000, 4);
        fenEntry[`vertex_${i + 1}_y_coordinate`] = roundN(v[1] / 1000, 4);
        fenEntry[`vertex_${i + 1}_z_coordinate`] = roundN(v[2] / 1000, 4);
      }
      fenestrationsObj[fenName] = fenEntry;
    }

    if (ps.glazedWindow && outsideBoundaryCondition === "Outdoors") {
      const fenName = makeUniqueName(`${ps.name}_Glazing`, usedFenNames);
      const c = ps.centroid;
      const fenEntry: Record<string, unknown> = {
        surface_type: "Window",
        construction_name: ps.glazedWindow.constructionName,
        building_surface_name: ps.name,
      };
      ordered.slice(0, 4).forEach((v, i) => {
        fenEntry[`vertex_${i + 1}_x_coordinate`] = roundN((c[0] + (v[0] - c[0]) * GLAZED_WALL_WINDOW_LINEAR_SCALE) / 1000, 4);
        fenEntry[`vertex_${i + 1}_y_coordinate`] = roundN((c[1] + (v[1] - c[1]) * GLAZED_WALL_WINDOW_LINEAR_SCALE) / 1000, 4);
        fenEntry[`vertex_${i + 1}_z_coordinate`] = roundN((c[2] + (v[2] - c[2]) * GLAZED_WALL_WINDOW_LINEAR_SCALE) / 1000, 4);
      });
      fenestrationsObj[fenName] = fenEntry;
      subSurfaceConstructionNames.set(`${surface.id}:glazing`, ps.glazedWindow.constructionName);
    }
  }

  // Emit Shading:Building:Detailed
  const sortedShadings = [...rawBoundaries.shadingSurfaces].sort((a, b) => byLex(a.id, b.id));
  for (const sh of sortedShadings) {
    if (sh.verticesMm.length < 3 || sh.grossAreaM2 < 1e-4) continue;
    const shName = makeUniqueName(`Shading_${sh.id}`, usedShadingNames);
    shadingsObj[shName] = {
      vertices: verticesToEpJson(sh.verticesMm),
    };
  }

  // Note: Zones use ZoneHVAC:IdealLoadsAirSystem + Sizing:Zone (no AirLoopHVAC plant),
  // so do_system_sizing_calculation stays "No" and no orphan Sizing:System objects are emitted.
  const coolingSetpointC = roundN(opts.coolingSetpointC ?? 23.9, 2);
  const heatingSetpointC = roundN(opts.heatingSetpointC ?? 21.1, 2);
  // EnergyPlus defines Building.north_axis CW from True North to Building +Y,
  // opposite of SiteElement.trueNorthDeg (CW from Plan +Y to True North).
  const buildingNorthAxisDeg = roundN(normalizeAzimuthDeg(-site.trueNorthDeg), 4);

  const useDetailedHvac = opts.hvacMode === "auto" || opts.hvacMode === "detailed";
  const hvacCompiled = useDetailedHvac
    ? compileHvacTopologyToEpJson(model, hvacZoneInputs, {
        ...(opts.hvacOptions ?? {}),
        mode: opts.hvacMode,
      }, {
        ...(opts.levelId !== undefined ? { levelId: opts.levelId } : {}),
        returnPlenums,
        ...(opts.indoorRelativeHumidity !== undefined ? { indoorRelativeHumidity: opts.indoorRelativeHumidity } : {}),
      })
    : undefined;
  if (hvacCompiled) {
    warnings.push(...hvacCompiled.warnings);
    for (const unit of hvacCompiled.summary.airLoops) {
      if (unit.scheduleName === "AlwaysOn") continue;
      const full = unit.servedZoneNames.filter((z) => { const id = zoneNameToSpaceId.get(z); return id !== undefined && !roomGains.bySpace.has(id) && !roomGains.stated.has(id); });
      if (full.length > 0) warnings.push(`${unit.equipmentMark} follows an operating schedule, but people, lights and equipment stay at full all day in ${full.length} of its rooms on the cooling design day, because no thermal zone names it as their unit: ${full.slice(0, 5).join(", ")}. Set the zone's unit, or the rooms' own hours.`);
    }
    if ((opts.runWeatherFilePeriod || opts.annual) && hvacCompiled.summary.equipment.some((e) => e.coolingTable?.dehumidification?.simulated)) {
      warnings.push("This run has a reheat coil. EnergyPlus 26.1 keeps reporting the coil's last compressor power after it stops, so do not use the run's cooling energy totals.");
    }
  }
  if (!hvacCompiled && returnPlenums.length > 0) {
    warnings.push(`Ideal-loads systems return no air through a plenum: ${returnPlenums.map((p) => p.label).join(", ")} is an unconditioned zone in this document. Use hvacMode "auto" to return air through it.`);
  }
  const simCtrlOverrides = hvacCompiled?.summary.simulationControlOverrides;
  const weatherFileRun = Boolean(opts.runWeatherFilePeriod || opts.annual);
  // A design-day run on ideal-loads systems alone reports their coil and outdoor-air rates, so
  // its latent and ventilation loads are read from EnergyPlus. For the latent rate to be a load,
  // each system holds its room at the design humidity: the EnergyPlus default (a constant
  // sensible heat ratio) reports a fixed share of the sensible load instead. Weather-file runs
  // keep their earlier input: a timestep series over a year would be thousands of times larger.
  const coilLoadReport = !hvacCompiled && !weatherFileRun && Object.keys(idealLoadsObj).length > 0;
  if (coilLoadReport) {
    for (const ideal of Object.values(idealLoadsObj)) {
      ideal.dehumidification_control_type = "Humidistat";
      delete ideal.cooling_sensible_heat_ratio;
    }
  }

  const hvacReport = !weatherFileRun ? (hvacCompiled?.reportSystems ?? []) : [];

  const rawDoc: Record<string, unknown> = {
    Version: {
      "Version 1": {
        version_identifier: opts.version ?? EPJSON_VERSION,
      },
    },
    SimulationControl: {
      "SimulationControl 1": {
        do_zone_sizing_calculation: simCtrlOverrides?.do_zone_sizing_calculation ?? "Yes",
        do_system_sizing_calculation: simCtrlOverrides?.do_system_sizing_calculation ?? "No",
        do_plant_sizing_calculation: simCtrlOverrides?.do_plant_sizing_calculation ?? "No",
        run_simulation_for_sizing_periods: "Yes",
        run_simulation_for_weather_file_run_periods: weatherFileRun ? "Yes" : "No",
      },
    },
    Building: {
      [sanitizeEpName(model.modelId || "MutinyBIM_Building")]: {
        north_axis: buildingNorthAxisDeg,
        terrain: opts.terrain ?? "Suburbs",
        loads_convergence_tolerance_value: 0.04,
        temperature_convergence_tolerance_value: 0.4,
        solar_distribution: solarDistribution,
        maximum_number_of_warmup_days: 25,
        minimum_number_of_warmup_days: 6,
      },
    },
    Timestep: {
      "Timestep 1": {
        number_of_timesteps_per_hour: opts.timestepsPerHour ?? 4,
      },
    },
    GlobalGeometryRules: {
      "GlobalGeometryRules 1": {
        starting_vertex_position: "LowerLeftCorner",
        vertex_entry_direction: "Counterclockwise",
        coordinate_system: "Relative",
      },
    },
    "Site:Location": {
      [locName]: {
        latitude: roundN(lat, 5),
        longitude: roundN(lon, 5),
        time_zone: roundN(tz, 2),
        elevation: elevM,
      },
    },
    "Site:GroundTemperature:BuildingSurface": {
      "Site:GroundTemperature:BuildingSurface 1": {
        january_ground_temperature: 18.0,
        february_ground_temperature: 18.0,
        march_ground_temperature: 18.0,
        april_ground_temperature: 18.0,
        may_ground_temperature: 18.0,
        june_ground_temperature: 18.0,
        july_ground_temperature: 18.0,
        august_ground_temperature: 18.0,
        september_ground_temperature: 18.0,
        october_ground_temperature: 18.0,
        november_ground_temperature: 18.0,
        december_ground_temperature: 18.0,
      },
    },
    "SizingPeriod:DesignDay": designDayObjects,
    ScheduleTypeLimits: {
      Fraction: { lower_limit_value: 0.0, upper_limit_value: 1.0, numeric_type: "Continuous" },
      Temperature: { lower_limit_value: -60.0, upper_limit_value: 200.0, numeric_type: "Continuous", unit_type: "Temperature" },
      ActivityLevel: { lower_limit_value: 0.0, numeric_type: "Continuous", unit_type: "ActivityLevel" },
      ControlType: { lower_limit_value: 0, upper_limit_value: 4, numeric_type: "Discrete" },
      ...(coilLoadReport
        ? { RelativeHumidity: { lower_limit_value: 0.0, upper_limit_value: 100.0, numeric_type: "Continuous", unit_type: "Percent" } }
        : {}),
    },
    "Schedule:Constant": {
      AlwaysOn: { schedule_type_limits_name: "Fraction", hourly_value: 1.0 },
      Activity_Office: { schedule_type_limits_name: "ActivityLevel", hourly_value: 120.0 },
      HeatingSetpoint: { schedule_type_limits_name: "Temperature", hourly_value: heatingSetpointC },
      CoolingSetpoint: { schedule_type_limits_name: "Temperature", hourly_value: coolingSetpointC },
      ThermostatControlType: { schedule_type_limits_name: "ControlType", hourly_value: 4 },
      ...(coilLoadReport
        ? {
            [INDOOR_DESIGN_RH_DEHUMIDIFY_SCHEDULE]: { schedule_type_limits_name: "RelativeHumidity", hourly_value: roundN(indoorRelativeHumidity * 100, 2) },
            // No humidification: the ideal-loads systems never add moisture.
            [INDOOR_DESIGN_RH_HUMIDIFY_SCHEDULE]: { schedule_type_limits_name: "RelativeHumidity", hourly_value: 0.0 },
          }
        : {}),
      ...extraSchedulesObj,
    },
    "Schedule:Compact": {
      // Standard ASHRAE heating design-day sizing takes no credit for internal gains on WinterDesignDay.
      InternalGains_DesignDay: { schedule_type_limits_name: "Fraction", data: gainScheduleData() },
      ...gainSchedulesObj,
    },
    ...(Object.keys(matReg.materials).length > 0 ? { Material: matReg.materials } : {}),
    "Material:NoMass": matReg.noMass,
    "WindowMaterial:SimpleGlazingSystem": matReg.simpleGlazing,
    Construction: matReg.constructions,
    ...(usedAirBoundaryConstruction
      ? {
          "Construction:AirBoundary": {
            [AIR_BOUNDARY_CONSTRUCTION_NAME]: {
              air_exchange_method: "SimpleMixing",
              simple_mixing_air_changes_per_hour: 0.5,
              simple_mixing_schedule_name: "AlwaysOn",
            },
          },
        }
      : {}),
    Zone: zonesObj,
    "BuildingSurface:Detailed": surfacesObj,
    ...(Object.keys(fenestrationsObj).length > 0 ? { "FenestrationSurface:Detailed": fenestrationsObj } : {}),
    ...(Object.keys(shadingsObj).length > 0 ? { "Shading:Building:Detailed": shadingsObj } : {}),
    ...(Object.keys(peopleObj).length > 0 ? { People: peopleObj } : {}),
    ...(Object.keys(lightsObj).length > 0 ? { Lights: lightsObj } : {}),
    ...(Object.keys(equipObj).length > 0 ? { ElectricEquipment: equipObj } : {}),
    ...(Object.keys(infiltrationObj).length > 0 ? { "ZoneInfiltration:DesignFlowRate": infiltrationObj } : {}),
    ...(Object.keys(dsoaObj).length > 0 ? { "DesignSpecification:OutdoorAir": dsoaObj } : {}),
    "Sizing:Parameters": {
      "Sizing:Parameters 1": {
        heating_sizing_factor: DEFAULT_HEATING_SIZING_FACTOR,
        cooling_sizing_factor: DEFAULT_COOLING_SIZING_FACTOR,
      },
    },
    ...(Object.keys(sizingZoneObj).length > 0 ? { "Sizing:Zone": sizingZoneObj } : {}),
    "ThermostatSetpoint:DualSetpoint": dualSetpointObj,
    ...(Object.keys(thermostatObj).length > 0 ? { "ZoneControl:Thermostat": thermostatObj } : {}),
    ...(coilLoadReport ? { "ZoneControl:Humidistat": humidistatObj } : {}),
    ...(!hvacCompiled && Object.keys(idealLoadsObj).length > 0 ? { "ZoneHVAC:IdealLoadsAirSystem": idealLoadsObj } : {}),
    ...(!hvacCompiled && Object.keys(equipListObj).length > 0 ? { "ZoneHVAC:EquipmentList": equipListObj } : {}),
    ...(!hvacCompiled && Object.keys(equipConnObj).length > 0 ? { "ZoneHVAC:EquipmentConnections": equipConnObj } : {}),
    "Output:Table:SummaryReports": {
      "Output:Table:SummaryReports 1": {
        reports: [{ report_name: "AllSummary" }],
      },
    },
    "OutputControl:Table:Style": {
      "OutputControl:Table:Style 1": {
        column_separator: "CommaAndHTML",
      },
    },
    ...(coilLoadReport ? { "Output:Variable": idealLoadsReportOutputVariables() } : {}),
    ...(hvacReport.length > 0 ? { "Output:Variable": hvacReportOutputVariables(hvacReport) } : {}),
  };

  // `mergeEpJsonFragments` is immutable: keep its result, or the compiled HVAC topology never reaches the document.
  const docWithHvac = hvacCompiled ? mergeEpJsonFragments(rawDoc, hvacCompiled.objects) : rawDoc;

  let epJson: Record<string, unknown>;
  let jsonText: string;
  let digest: string;
  let annualRunPeriod: (AnnualRunPeriodResult["runPeriod"] & { readonly epwDigest?: string }) | undefined;
  if (opts.annual) {
    const appliedAnnual = applyAnnualRunPeriodToEpJson(docWithHvac, opts.annual);
    if (!site.location && appliedAnnual.locationApplied) {
      const index = warnings.indexOf(defaultLocationWarning);
      if (index >= 0) warnings.splice(index, 1);
    }
    epJson = appliedAnnual.epJson;
    jsonText = appliedAnnual.jsonText;
    // Same "sha256:<hex>" form as the design-day path; it covers the annual RunPeriod and the weather's Site:Location.
    digest = appliedAnnual.epJsonDigest.startsWith("sha256:") ? appliedAnnual.epJsonDigest : payloadDigest(utf8Bytes(jsonText));
    annualRunPeriod = {
      ...appliedAnnual.runPeriod,
      ...(appliedAnnual.epwDigest ? { epwDigest: appliedAnnual.epwDigest } : {}),
    };
  } else {
    epJson = canonicalizeEpJson(docWithHvac);
    jsonText = `${JSON.stringify(epJson, null, 2)}\n`;
    digest = payloadDigest(utf8Bytes(jsonText));
  }
  // A split room is no zone (extractModelAnalyticalBoundaries reads leaf spaces); say which zones hold it.
  const leavesOf = leafSpaceIndex(model.elements);
  const splitRooms: EpJsonSplitRoom[] = [];
  for (const el of elementsOfKind(model.elements, "space")) {
    const leaves = leavesOf(el.id);
    if (leaves.length === 1 && leaves[0] === el.id) continue;
    const zoneNames = leaves.flatMap((id) => spaceToZoneName.get(id) ?? []);
    if (zoneNames.length === 0) continue;
    splitRooms.push({ spaceId: el.id, label: `${el.number} ${el.name}`.trim() || el.id, zoneNames });
  }
  splitRooms.sort((a, b) => byLex(a.spaceId, b.spaceId));
  const watchedElementIds = collectWatchedElementIds(
    model,
    sortedSpaces,
    sortedShadings,
    [...(hvacCompiled?.watchedElementIds ?? []), ...splitRooms.map((r) => r.spaceId), ...roomGains.watchedElementIds],
  );

  const counts: EpJsonCompileCounts = {
    zones: Object.keys(zonesObj).length,
    surfaces: Object.keys(surfacesObj).length,
    fenestrations: Object.keys(fenestrationsObj).length,
    shadings: Object.keys(shadingsObj).length,
    designDays: Object.keys(designDayObjects).length,
    constructions: Object.keys(matReg.constructions).length,
  };

  return {
    epJson,
    jsonText,
    digest,
    ...(infiltrationAch !== undefined ? { infiltrationAch } : {}),
    boundaries,
    spaceToZoneName,
    zoneNameToSpaceId,
    designConditions,
    watchedElementIds,
    warnings,
    openingFits,
    splitRooms,
    counts,
    surfaceConstructionNames,
    surfaceThermalAssemblies,
    subSurfaceConstructionNames,
    invalidGlazingConstructions: matReg.invalidGlazingConstructions,
    solarDistribution,
    buildingNorthAxisDeg,
    ...(hvacCompiled ? { hvacTopology: hvacCompiled.summary } : {}),
    ...(annualRunPeriod ? { annualRunPeriod } : {}),
    climate,
    defaultDesignDays,
    designDayNameToConditionId,
    designOutdoorAir,
    indoorRelativeHumidity,
    coilLoadReport,
    hvacReport,
  };
}

const VALID_EXPORT_TERRAINS: ReadonlySet<string> = new Set(["Country", "Suburbs", "City", "Ocean", "Urban"]);

function isOptionRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Shared option-forwarding helper used by both `EPJSON_EXPORT_TARGET`
 * (`"epjson"`) and `THERMAL_EPJSON_EXPORT_TARGET` (`"thermal.epjson"`).
 */
export function resolveEpJsonCompileOptions(input: ExportTargetInput): EpJsonCompileOptions {
  const opts = input.options ?? {};
  if (opts.infiltrationAch !== undefined && typeof opts.infiltrationAch !== "number") {
    throw new TypeError("Set infiltrationAch to a number from 0 to 50 air changes per hour.");
  }
  if (opts.indoorRelativeHumidity !== undefined && typeof opts.indoorRelativeHumidity !== "number") {
    throw new TypeError("Set indoorRelativeHumidity to a fraction between 0 and 1, such as 0.5 for 50 %.");
  }
  const terrainRaw = typeof opts.terrain === "string" ? opts.terrain : undefined;
  const terrain = terrainRaw && VALID_EXPORT_TERRAINS.has(terrainRaw) ? (terrainRaw as BuildingTerrain) : undefined;
  const version = typeof opts.version === "string" && opts.version.trim().length > 0 ? opts.version.trim() : undefined;
  const timestepsPerHour =
    typeof opts.timestepsPerHour === "number" && Number.isFinite(opts.timestepsPerHour) && opts.timestepsPerHour > 0
      ? Math.round(opts.timestepsPerHour)
      : undefined;
  const runWeatherFilePeriod = typeof opts.runWeatherFilePeriod === "boolean" ? opts.runWeatherFilePeriod : undefined;
  const coolingSetpointC =
    typeof opts.coolingSetpointC === "number" && Number.isFinite(opts.coolingSetpointC) ? opts.coolingSetpointC : undefined;
  const heatingSetpointC =
    typeof opts.heatingSetpointC === "number" && Number.isFinite(opts.heatingSetpointC) ? opts.heatingSetpointC : undefined;
  const levelId =
    input.scope.kind === "level"
      ? input.scope.levelId
      : typeof opts.levelId === "string" && opts.levelId.trim().length > 0
        ? asElementId(opts.levelId.trim())
        : undefined;
  const hvacMode =
    opts.hvacMode === "ideal_loads" || opts.hvacMode === "auto" || opts.hvacMode === "detailed"
      ? opts.hvacMode
      : undefined;
  const hvacOptions = isOptionRecord(opts.hvacOptions) ? (opts.hvacOptions as HvacTopologyOptions) : undefined;
  const annual = isOptionRecord(opts.annual) ? (opts.annual as AnnualRunPeriodOptions) : undefined;

  return {
    ...(opts.infiltrationAch !== undefined ? { infiltrationAch: opts.infiltrationAch } : {}),
    ...(opts.indoorRelativeHumidity !== undefined ? { indoorRelativeHumidity: opts.indoorRelativeHumidity } : {}),
    ...(version !== undefined ? { version } : {}),
    ...(terrain !== undefined ? { terrain } : {}),
    ...(timestepsPerHour !== undefined ? { timestepsPerHour } : {}),
    ...(runWeatherFilePeriod !== undefined ? { runWeatherFilePeriod } : {}),
    ...(levelId !== undefined ? { levelId } : {}),
    ...(coolingSetpointC !== undefined ? { coolingSetpointC } : {}),
    ...(heatingSetpointC !== undefined ? { heatingSetpointC } : {}),
    ...(hvacMode !== undefined ? { hvacMode } : {}),
    ...(hvacOptions !== undefined ? { hvacOptions } : {}),
    ...(annual !== undefined ? { annual } : {}),
  };
}

/**
 * Add-on export target registered on `EXPORT_TARGET_POINT` inside `THERMAL_PACK`.
 *
 * Uses lowercase `.epjson` to satisfy kernel `exportTargetRowProblems` while
 * emitting standard epJSON 26.1 files accepted by "EnergyPlus version 26.x" software.
 */
export const THERMAL_EPJSON_EXPORT_TARGET: ExportTargetDef = {
  id: "thermal.epjson",
  label: 'epJSON 26.1 ("EnergyPlus version 26.x" software)',
  extension: ".epjson",
  mediaType: "application/json",
  scopes: ["model", "level"],
  write(input: ExportTargetInput): ExportTargetOutput {
    const compiled = compileModelToEpJson(input.model, resolveEpJsonCompileOptions(input));
    const baseName = input.fileName?.trim() || `${sanitizeEpName(input.project.name || input.model.modelId || "model")}.epjson`;
    const fileName = baseName.toLowerCase().endsWith(".epjson") ? baseName : `${baseName}.epjson`;
    const bytes = utf8Bytes(compiled.jsonText);
    const { zones, surfaces, fenestrations, designDays } = compiled.counts;
    return {
      bytes,
      fileName,
      summary: `${zones} zone(s), ${surfaces} surface(s), ${fenestrations} fenestration(s), ${designDays} design day(s)`,
      warnings: compiled.warnings,
      counts: {
        zones: compiled.counts.zones,
        surfaces: compiled.counts.surfaces,
        fenestrations: compiled.counts.fenestrations,
        shadings: compiled.counts.shadings,
        designDays: compiled.counts.designDays,
        constructions: compiled.counts.constructions,
      },
    };
  },
};
