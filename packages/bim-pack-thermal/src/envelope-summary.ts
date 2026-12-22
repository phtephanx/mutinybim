// SPDX-License-Identifier: Apache-2.0

import {
  ancestorsOf,
  describePlanOrientation,
  elementsOfKind,
  materialIn,
  paperSizeText,
  parseThermalTextValue,
  planAzimuthFromNormal,
  siteBarometricPressurePa,
  siteOf,
  type AnalyticalSubSurface,
  type AnalyticalSurface,
  type CompassPoint4,
  type CompassPoint8,
  type ElementId,
  type ModelState,
  type OrientationBearing,
  type SiteDesignCondition,
  type SiteFrame,
  type Space,
  type Vec3,
} from "@permitzip/bim-kernel";
import { designHumidity, type DesignHumidity, moistAirBtuPerLb } from "./design-air";
import { convert } from "@permitzip/bim-units";
import {
  DEFAULT_COOLING_SETPOINT_C,
  DEFAULT_COOLING_SIZING_FACTOR,
  DEFAULT_DOOR_U_SI,
  DEFAULT_EXTERIOR_WALL_R_SI,
  DEFAULT_GROUND_FLOOR_R_SI,
  DEFAULT_HEATING_SETPOINT_C,
  DEFAULT_HEATING_SIZING_FACTOR,
  DEFAULT_ROOF_R_SI,
  DEFAULT_WINDOW_SHGC,
  DEFAULT_WINDOW_U_SI,
  EPJSON_VERSION,
  R_AIR_FILMS_SI,
  compileModelToEpJson,
  resolveSpaceInternalLoads,
  type BuildingTerrain,
  type EpJsonCompileCounts,
  type EpJsonCompileOptions,
  type EpJsonCompileResult,
  type LoadAssumptionSource,
  type ResolvedSurfaceThermalAssembly,
  type ThermalMassMode,
} from "./epjson/compiler";
import { resolveSiteClimate, type ResolvedSiteClimate, type SiteClimateSource } from "./climate";
import {
  ashrae901LimitSet,
  iecc2021EnvelopeLimits,
  isMassAssembly,
  type EnvelopeCodeBasis,
  type EnvelopeCodeLimitSet,
  type EnvelopeOccupancy,
  type IeccFloorClass,
  type IeccRoofClass,
  type IeccWallClass,
} from "./code-limits";
import { glazedWallFenestration } from "./epjson/glazed-wall";
import { roomGainHours, roomGainSchedules, type RoomGainHours } from "./gain-schedules";

/**
 * ASHRAE 90.1 / 183 / 62.1 Building Envelope & HVAC Load Basis extractor,
 * wired directly to `compileModelToEpJson()` so mechanical load schedules,
 * editor panels, scripts, and EnergyPlus 26.1.0 consume one single source of truth.
 */

const M2_TO_FT2 = 10.763910416709722;
const M3_TO_FT3 = 35.31466672148859;
const M_TO_FT = 3.280839895013123;
const U_SI_TO_IP = 0.1761101838; // W/(m²·K) -> Btu/(h·ft²·°F)
const R_SI_TO_IP = 5.678263337; // (m²·K)/W -> (h·ft²·°F)/Btu
const W_PER_M2_TO_W_PER_FT2 = 1 / M2_TO_FT2;
const W_PER_K_TO_BTUH_PER_F = 1.89563424;

export type EnvelopeCategory =
  | "Exterior Wall"
  | "Roof"
  | "Ground Slab"
  | "Exposed Floor"
  | "Window / Glazing"
  | "Skylight"
  | "Exterior Door";

export type EnvelopeThermalSource = "Layer Set" | "Authored" | "ASHRAE Default";
export type EnvelopeComplianceStatus = "PASS" | "EXCEEDS" | "DEFAULT" | "N/A";
export type CardinalOrientation = "North" | "East" | "South" | "West" | "Roof / Horiz" | "Ground / Slab";

export interface Ashrae901ClimateLimits {
  readonly climateZone: string;
  /** Nonresidential steel-framed above-grade exterior wall max U-factor, Btu/(h·ft²·°F). */
  readonly extWallMaxUIp: number;
  /** Nonresidential roof insulation entirely above deck max U-factor, Btu/(h·ft²·°F). */
  readonly roofMaxUIp: number;
  /** Nonresidential unheated slab-on-grade effective U-factor reference, Btu/(h·ft²·°F). */
  readonly slabMaxUIp: number;
  /** Nonresidential fixed vertical fenestration max U-factor, Btu/(h·ft²·°F). */
  readonly windowMaxUIp: number;
  /** Nonresidential fixed vertical fenestration max SHGC. */
  readonly windowMaxShgc: number;
  /** Nonresidential exterior swinging opaque door max U-factor, Btu/(h·ft²·°F). */
  readonly doorMaxUIp: number;
  /** Nonresidential entrance glazed door max U-factor, Btu/(h·ft²·°F). */
  readonly entranceDoorMaxUIp: number;
  /** ASHRAE 90.1 §5.5.4.2.1 prescriptive maximum vertical fenestration WWR (%). */
  readonly maxWwrPct: number;
}

/**
 * ASHRAE 90.1-2019 §5.5 Nonresidential Prescriptive Envelope Limits by Climate Zone.
 * Used for mechanical load schedule compliance indicators alongside EnergyPlus inputs.
 */
const ASHRAE_90_1_LIMITS_BY_ZONE: Readonly<Record<string, Ashrae901ClimateLimits>> = {
  "0A": { climateZone: "0A", extWallMaxUIp: 0.124, roofMaxUIp: 0.039, slabMaxUIp: 0.130, windowMaxUIp: 0.50, windowMaxShgc: 0.22, doorMaxUIp: 0.37, entranceDoorMaxUIp: 0.77, maxWwrPct: 40 },
  "0B": { climateZone: "0B", extWallMaxUIp: 0.124, roofMaxUIp: 0.039, slabMaxUIp: 0.130, windowMaxUIp: 0.50, windowMaxShgc: 0.22, doorMaxUIp: 0.37, entranceDoorMaxUIp: 0.77, maxWwrPct: 40 },
  "1A": { climateZone: "1A", extWallMaxUIp: 0.124, roofMaxUIp: 0.048, slabMaxUIp: 0.130, windowMaxUIp: 0.50, windowMaxShgc: 0.23, doorMaxUIp: 0.37, entranceDoorMaxUIp: 0.77, maxWwrPct: 40 },
  "1B": { climateZone: "1B", extWallMaxUIp: 0.124, roofMaxUIp: 0.048, slabMaxUIp: 0.130, windowMaxUIp: 0.50, windowMaxShgc: 0.23, doorMaxUIp: 0.37, entranceDoorMaxUIp: 0.77, maxWwrPct: 40 },
  "2A": { climateZone: "2A", extWallMaxUIp: 0.084, roofMaxUIp: 0.039, slabMaxUIp: 0.130, windowMaxUIp: 0.45, windowMaxShgc: 0.25, doorMaxUIp: 0.37, entranceDoorMaxUIp: 0.77, maxWwrPct: 40 },
  "2B": { climateZone: "2B", extWallMaxUIp: 0.084, roofMaxUIp: 0.039, slabMaxUIp: 0.130, windowMaxUIp: 0.45, windowMaxShgc: 0.25, doorMaxUIp: 0.37, entranceDoorMaxUIp: 0.77, maxWwrPct: 40 },
  "3A": { climateZone: "3A", extWallMaxUIp: 0.077, roofMaxUIp: 0.039, slabMaxUIp: 0.130, windowMaxUIp: 0.42, windowMaxShgc: 0.25, doorMaxUIp: 0.37, entranceDoorMaxUIp: 0.68, maxWwrPct: 40 },
  "3B": { climateZone: "3B", extWallMaxUIp: 0.077, roofMaxUIp: 0.039, slabMaxUIp: 0.130, windowMaxUIp: 0.42, windowMaxShgc: 0.25, doorMaxUIp: 0.37, entranceDoorMaxUIp: 0.68, maxWwrPct: 40 },
  "3C": { climateZone: "3C", extWallMaxUIp: 0.077, roofMaxUIp: 0.039, slabMaxUIp: 0.130, windowMaxUIp: 0.42, windowMaxShgc: 0.25, doorMaxUIp: 0.37, entranceDoorMaxUIp: 0.68, maxWwrPct: 40 },
  "4A": { climateZone: "4A", extWallMaxUIp: 0.064, roofMaxUIp: 0.032, slabMaxUIp: 0.080, windowMaxUIp: 0.36, windowMaxShgc: 0.36, doorMaxUIp: 0.37, entranceDoorMaxUIp: 0.63, maxWwrPct: 40 },
  "4B": { climateZone: "4B", extWallMaxUIp: 0.064, roofMaxUIp: 0.032, slabMaxUIp: 0.080, windowMaxUIp: 0.36, windowMaxShgc: 0.36, doorMaxUIp: 0.37, entranceDoorMaxUIp: 0.63, maxWwrPct: 40 },
  "4C": { climateZone: "4C", extWallMaxUIp: 0.064, roofMaxUIp: 0.032, slabMaxUIp: 0.080, windowMaxUIp: 0.36, windowMaxShgc: 0.36, doorMaxUIp: 0.37, entranceDoorMaxUIp: 0.63, maxWwrPct: 40 },
  "5A": { climateZone: "5A", extWallMaxUIp: 0.055, roofMaxUIp: 0.032, slabMaxUIp: 0.075, windowMaxUIp: 0.36, windowMaxShgc: 0.38, doorMaxUIp: 0.37, entranceDoorMaxUIp: 0.63, maxWwrPct: 40 },
  "5B": { climateZone: "5B", extWallMaxUIp: 0.055, roofMaxUIp: 0.032, slabMaxUIp: 0.075, windowMaxUIp: 0.36, windowMaxShgc: 0.38, doorMaxUIp: 0.37, entranceDoorMaxUIp: 0.63, maxWwrPct: 40 },
  "5C": { climateZone: "5C", extWallMaxUIp: 0.055, roofMaxUIp: 0.032, slabMaxUIp: 0.075, windowMaxUIp: 0.36, windowMaxShgc: 0.38, doorMaxUIp: 0.37, entranceDoorMaxUIp: 0.63, maxWwrPct: 40 },
  "6A": { climateZone: "6A", extWallMaxUIp: 0.049, roofMaxUIp: 0.032, slabMaxUIp: 0.070, windowMaxUIp: 0.34, windowMaxShgc: 0.38, doorMaxUIp: 0.37, entranceDoorMaxUIp: 0.63, maxWwrPct: 40 },
  "6B": { climateZone: "6B", extWallMaxUIp: 0.049, roofMaxUIp: 0.032, slabMaxUIp: 0.070, windowMaxUIp: 0.34, windowMaxShgc: 0.38, doorMaxUIp: 0.37, entranceDoorMaxUIp: 0.63, maxWwrPct: 40 },
  "7": { climateZone: "7", extWallMaxUIp: 0.049, roofMaxUIp: 0.028, slabMaxUIp: 0.065, windowMaxUIp: 0.29, windowMaxShgc: 0.40, doorMaxUIp: 0.37, entranceDoorMaxUIp: 0.63, maxWwrPct: 40 },
  "8": { climateZone: "8", extWallMaxUIp: 0.037, roofMaxUIp: 0.028, slabMaxUIp: 0.060, windowMaxUIp: 0.26, windowMaxShgc: 0.40, doorMaxUIp: 0.37, entranceDoorMaxUIp: 0.63, maxWwrPct: 40 },
};

/** The 90.1 table key for a zone ("7A" and "7B" read the "7" row). Null when the table has none. */
function ashrae901ZoneKey(rawZone: string): string | null {
  const key = rawZone.trim().toUpperCase();
  if (ASHRAE_90_1_LIMITS_BY_ZONE[key]) return key;
  const digit = key.charAt(0);
  if ((digit === "7" || digit === "8") && ASHRAE_90_1_LIMITS_BY_ZONE[digit]) return digit;
  return null;
}

/**
 * ASHRAE 90.1-2019 nonresidential limits for a zone. A zone the table has no
 * row for reads the 4A row; use `resolveSiteClimate` first so that is never
 * silent (the envelope summary reports the zone and where it came from).
 */
export function ashrae901LimitsForClimateZone(rawZone?: string): Ashrae901ClimateLimits {
  const key = rawZone ? ashrae901ZoneKey(rawZone) : null;
  return ASHRAE_90_1_LIMITS_BY_ZONE[key ?? "4A"]!;
}

export interface EnvelopeAssemblySummaryRow {
  readonly category: EnvelopeCategory;
  readonly assemblyName: string;
  /** Metric caption for generated opening dimensions, measured from the model before inch rounding. */
  readonly metricAssemblyName?: string;
  readonly epConstructionName: string;
  readonly count: number;
  /** Plan North cardinal orientations ("North" | "East" | "South" | "West" | "Roof / Horiz" | "Ground / Slab"). */
  readonly orientations: readonly CardinalOrientation[];
  /** Plan North 4-point cardinals for vertical surfaces (e.g. ["S"]). Empty for horizontal roofs/slabs. */
  readonly planCardinals: readonly CompassPoint4[];
  /** True geographic 8-point compass bearings for vertical surfaces (e.g. ["SW"]). */
  readonly trueCardinals: readonly CompassPoint8[];
  /** True geographic azimuths (deg clockwise from True North) for vertical surfaces. */
  readonly trueAzimuthsDeg: readonly number[];
  /** Formatted true compass bearings (e.g. ["SW (216° True)"]). */
  readonly trueBearings: readonly string[];
  readonly grossAreaM2: number;
  readonly grossAreaFt2: number;
  readonly openingAreaM2: number;
  readonly openingAreaFt2: number;
  readonly netAreaM2: number;
  readonly netAreaFt2: number;
  readonly uValueSi: number;
  readonly uValueIp: number;
  readonly rValueSi: number;
  readonly rValueIp: number;
  readonly shgc?: number;
  readonly visibleTransmittance?: number;
  readonly thermalSource: EnvelopeThermalSource;
  /** Compilation thermal-mass mode so schedules and agents distinguish mass-bearing assemblies from massless stubs. */
  readonly thermalMassMode: ThermalMassMode;
  /** Area-weighted areal heat capacity across mass-bearing layers, J/(m²·K) (0 for massless / glazing / default). */
  readonly heatCapacityJPerM2K: number;
  /** The ASHRAE 90.1-2019 limit for this row, whatever basis `compliance` uses. */
  readonly ashrae901Limit: string;
  /** The code `compliance` was checked against (`codeBasis` option; default ASHRAE 90.1-2019). */
  readonly codeBasis: EnvelopeCodeBasis;
  /** The limit `compliance` compares against, in words, e.g. "U<=0.151 (mass wall)". */
  readonly codeLimit: string;
  /** IECC assembly class the limit was read for (mass / wood-framed and other / insulation above deck ...). */
  readonly codeClass?: string;
  /** The existing comparison passed only because of the software tolerance. */
  readonly usedComparisonTolerance?: true;
  readonly compliance: EnvelopeComplianceStatus;
}

export interface OrientationExposureRow {
  /** Plan North cardinal bucket ("North" | "East" | "South" | "West" | "Roof / Horiz" | "Ground / Slab"). */
  readonly orientation: CardinalOrientation;
  /** Plan North 4-point cardinal label ("N" | "E" | "S" | "W") for vertical facades. */
  readonly planCardinal?: CompassPoint4;
  /** True geographic 8-point compass bearing (e.g. "SW") for vertical facades. */
  readonly trueCardinal?: CompassPoint8;
  /** True geographic azimuth (deg clockwise from True North) for vertical facades. */
  readonly trueAzimuthDeg?: number;
  /** Formatted true compass bearing (e.g. "SW (216° True)") for vertical facades. */
  readonly trueBearingLabel?: string;
  /** Combined display label separating Plan North from True North when rotated (e.g. "South (Plan) / SW (216° True)"). */
  readonly displayLabel: string;
  readonly grossAreaM2: number;
  readonly grossAreaFt2: number;
  readonly glazingAreaM2: number;
  readonly glazingAreaFt2: number;
  readonly doorAreaM2: number;
  readonly doorAreaFt2: number;
  readonly netOpaqueAreaM2: number;
  readonly netOpaqueAreaFt2: number;
  readonly wwrPct: number;
}

export interface EnvelopeSurfaceDetailRow {
  readonly surfaceId: string;
  readonly spaceId: ElementId;
  readonly category: EnvelopeCategory;
  readonly assemblyName: string;
  readonly epConstructionName: string;
  readonly thermalMassMode: ThermalMassMode;
  readonly heatCapacityJPerM2K: number;
  readonly planOrientation: CardinalOrientation;
  readonly planCardinal?: CompassPoint4;
  readonly planAzimuthDeg?: number;
  readonly trueCardinal?: CompassPoint8;
  readonly trueAzimuthDeg?: number;
  readonly trueBearingLabel?: string;
  readonly orientationDisplayLabel: string;
  readonly grossAreaM2: number;
  readonly netAreaM2: number;
  readonly uValueSi: number;
  readonly rValueSi: number;
  readonly thermalSource: EnvelopeThermalSource;
}

export interface EnvelopeTotalsSummary {
  readonly grossExteriorWallFt2: number;
  readonly grossExteriorWallM2: number;
  readonly glazingFt2: number;
  readonly glazingM2: number;
  readonly exteriorDoorFt2: number;
  readonly exteriorDoorM2: number;
  readonly netOpaqueWallFt2: number;
  readonly netOpaqueWallM2: number;
  readonly roofFt2: number;
  readonly roofM2: number;
  readonly groundSlabFt2: number;
  readonly groundSlabM2: number;
  readonly conditionedFloorFt2: number;
  readonly conditionedFloorM2: number;
  readonly overallWwrPct: number;
  /** Whether `overallWwrPct` is within `maxWwrPct` of the selected code basis. */
  readonly wwrCompliant: boolean;
  /** The vertical fenestration limit used, % of gross above-grade wall (ASHRAE 90.1: 40; IECC 2021: 30, or 40 with daylight-responsive controls). */
  readonly maxWwrPct: number;
  readonly avgWallUIp: number;
  readonly avgWallRIp: number;
  readonly avgRoofUIp: number;
  readonly avgRoofRIp: number;
  readonly avgGlazingUIp: number;
  readonly avgGlazingShgc: number;
  readonly totalUaWPerK: number;
  readonly totalUaBtuhPerF: number;
  readonly passCount: number;
  readonly exceedsCount: number;
  readonly defaultCount: number;
}

export interface SpaceLoadAssumptionRow {
  readonly spaceId: ElementId;
  readonly spaceNumber: string;
  readonly spaceName: string;
  readonly zoneName: string;
  readonly epZoneName: string;
  readonly areaFt2: number;
  readonly areaM2: number;
  readonly ceilingHeightFt: number;
  readonly volumeFt3: number;
  readonly isConvex: boolean;
  readonly hasExteriorExposure: boolean;
  readonly occupants: number;
  readonly ft2PerPerson: number;
  readonly occupantSource: LoadAssumptionSource;
  readonly lpdWPerFt2: number;
  readonly lightingW: number;
  readonly lightingSource: LoadAssumptionSource;
  readonly epdWPerFt2: number;
  readonly equipmentW: number;
  readonly equipmentSource: LoadAssumptionSource;
  readonly infiltrationAch: number;
  readonly infiltrationCfm: number;
  readonly infiltrationSource: LoadAssumptionSource;
  readonly oaRpCfmPerPerson: number;
  readonly oaRaCfmPerFt2: number;
  readonly totalOaCfm: number;
  readonly oaSource: LoadAssumptionSource;
  readonly coolingSetpointF: number;
  readonly heatingSetpointF: number;
  /** When its people, lights and equipment run, and whether the room, its unit or nothing says so. */
  readonly gainHours: RoomGainHours;
}

export interface SolverProvenanceSummary {
  readonly mode: "energyplus_native" | "ashrae_design_day_reference" | "not_run";
  readonly label: string;
  readonly engineVersion?: string;
  readonly runId?: string;
  readonly status?: string;
  readonly ranAt?: string;
  readonly loadPointCount: number;
}

export interface DesignDayBasisRow {
  readonly id: string;
  readonly label: string;
  readonly season: string;
  readonly basis: string;
  readonly dryBulbF: number;
  readonly wetBulbF?: number;
  readonly dailyRangeF?: number;
  readonly enthalpyBtuPerLb?: number;
  /** Authored humidity input used by the calculation, including its original SI precision. */
  readonly humidity?: DesignHumidity;
  readonly windMph: number;
}

export interface ThermalSimulationBasisSummary {
  readonly siteLabel: string;
  readonly latitudeDeg: number;
  readonly longitudeDeg: number;
  readonly elevationFt: number;
  readonly barometricPressureKPa: number;
  readonly barometricPressurePsia: number;
  readonly climateZone: string;
  /** Where `climateZone` came from (authored, override, weather station, nearest reference station, or the assumed default). */
  readonly climateZoneSource: SiteClimateSource;
  /** Set unless the zone was authored or overridden: show it beside every limit and load. */
  readonly climateZoneWarning?: string;
  /** True when `latitudeDeg`/`longitudeDeg` are placeholders because the site has no location. */
  readonly locationAssumed: boolean;
  /** The code basis and limits `compliance` was checked against. */
  readonly codeLimits: EnvelopeCodeLimitSet;
  /** Authoritative geographic rotation driving EnergyPlus `Building.north_axis` (deg). */
  readonly trueNorthDeg: number;
  /** Display label for the model +Y Plan North axis (default "Plan North"). */
  readonly planNorthLabel: string;
  /** True when the site's true north rotation differs from Plan North (> 0.05°). */
  readonly isRotatedFromTrueNorth: boolean;
  /** Plan North (N/E/S/W) to True North compass bearing mapping for rotated sites. */
  readonly planToTrueCardinalMap: Readonly<Record<CompassPoint4, OrientationBearing>>;
  readonly ashrae901Limits: Ashrae901ClimateLimits;
  readonly coolingSetpointF: number;
  readonly heatingSetpointF: number;
  readonly coolingSizingFactor: number;
  readonly heatingSizingFactor: number;
  readonly epJsonVersion: string;
  readonly epJsonDigest: string;
  readonly epJsonShortDigest: string;
  readonly solarDistribution: "FullExterior" | "FullInteriorAndExterior";
  readonly nonConvexSpaceNames: readonly string[];
  readonly timestepsPerHour: number;
  readonly terrain: BuildingTerrain;
  readonly counts: EpJsonCompileCounts;
  readonly designDays: readonly DesignDayBasisRow[];
  readonly solverProvenance: SolverProvenanceSummary;
}

export interface ThermalEnvelopeAndAssumptionsReport {
  readonly assemblies: readonly EnvelopeAssemblySummaryRow[];
  readonly byOrientation: readonly OrientationExposureRow[];
  /** Per-surface envelope details carrying separated Plan North vs True North orientation and thermal-mass metrics. */
  readonly surfaces: readonly EnvelopeSurfaceDetailRow[];
  readonly totals: EnvelopeTotalsSummary;
  readonly spaceAssumptions: readonly SpaceLoadAssumptionRow[];
  readonly simulationBasis: ThermalSimulationBasisSummary;
  readonly warnings: readonly string[];
  readonly compiled: EpJsonCompileResult;
}

export interface ThermalEnvelopeSummaryOptions extends EpJsonCompileOptions {
  /** Keep display quantities unrounded for conversion or aggregation. Does not change solver inputs or compliance checks. */
  readonly sourcePrecision?: boolean;
  /** Optional scope filter by space id set (used by zone/level-scoped block tables). */
  readonly spaceIds?: ReadonlySet<string>;
  /** Code the compliance column checks against (default `"ashrae_90_1_2019"`). ASHRAE 90.1 limits stay on every row as `ashrae901Limit`. */
  readonly codeBasis?: EnvelopeCodeBasis;
  /** IECC column: `"group_r"` (residential Group R) or `"all_other"` (default, with a warning when IECC is selected). */
  readonly occupancy?: EnvelopeOccupancy;
  /** Check against this climate zone instead of the site's (reported as source "override"). */
  readonly climateZone?: string;
  /** IECC wall row for walls that are not mass walls (default `"wood_framed_and_other"`). Mass walls are found from the assembly. */
  readonly framedWallClass?: Exclude<IeccWallClass, "mass">;
  /** IECC roof row (default `"insulation_above_deck"`). */
  readonly roofClass?: IeccRoofClass;
  /** The building has daylight-responsive controls (IECC C402.4.1.1: 40 % WWR in climate zones 0 to 6). */
  readonly daylightResponsiveControls?: boolean;
}

function roundN(v: number, digits: number): number {
  const f = 10 ** digits;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

function cToF(c: number): number {
  return (c * 9) / 5 + 32;
}

const COMPASS4_TO_CARDINAL: Readonly<Record<CompassPoint4, CardinalOrientation>> = {
  N: "North",
  E: "East",
  S: "South",
  W: "West",
};

const CARDINAL_TO_NOMINAL_PLAN_AZ: Readonly<Partial<Record<CardinalOrientation, number>>> = {
  North: 0,
  East: 90,
  South: 180,
  West: 270,
};

const COMPASS4_ORDER: readonly CompassPoint4[] = ["N", "E", "S", "W"];
const COMPASS8_ORDER: readonly CompassPoint8[] = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

interface ResolvedSurfaceOrientation {
  readonly planOrientation: CardinalOrientation;
  readonly bearing?: OrientationBearing;
  readonly displayLabel: string;
}

function formatPlanOrientationDisplay(
  planOrientation: CardinalOrientation,
  bearing: OrientationBearing | undefined,
  site: Pick<SiteFrame, "planNorthLabel">,
): string {
  if (!bearing) return planOrientation;
  if (!bearing.isRotatedFromTrueNorth) return planOrientation;
  const planTag = site.planNorthLabel?.trim();
  const planQualifier = planTag && planTag.toLowerCase() !== "plan north" ? planTag : "Plan";
  return `${planOrientation} (${planQualifier}) / ${bearing.trueBearingLabel}`;
}

function resolveSurfaceOrientation(
  normal: Vec3,
  category: AnalyticalSurface["category"],
  site: Pick<SiteFrame, "trueNorthDeg" | "planNorthLabel">,
): ResolvedSurfaceOrientation {
  if (category === "roof" || category === "ceiling") {
    return { planOrientation: "Roof / Horiz", displayLabel: "Roof / Horiz" };
  }
  if (category === "floor_ground" || category === "floor_interior" || category === "floor_exterior") {
    return { planOrientation: "Ground / Slab", displayLabel: "Ground / Slab" };
  }
  if (Math.hypot(normal[0], normal[1]) < 0.25) {
    const horiz: CardinalOrientation = normal[2] >= 0 ? "Roof / Horiz" : "Ground / Slab";
    return { planOrientation: horiz, displayLabel: horiz };
  }
  const planAz = planAzimuthFromNormal(normal[0], normal[1]);
  if (planAz === null) {
    const horiz: CardinalOrientation = normal[2] >= 0 ? "Roof / Horiz" : "Ground / Slab";
    return { planOrientation: horiz, displayLabel: horiz };
  }
  const bearing = describePlanOrientation(planAz, site);
  const planOrientation = COMPASS4_TO_CARDINAL[bearing.planCardinal];
  return {
    planOrientation,
    bearing,
    displayLabel: formatPlanOrientationDisplay(planOrientation, bearing, site),
  };
}

function resolveAssemblyLabel(model: ModelState, sourceElementId: ElementId | undefined, fallback: string, metric = false): string {
  if (!sourceElementId) return fallback;
  const el = model.elements[sourceElementId];
  if (!el) return fallback;
  const typeId = "typeId" in el && typeof el.typeId === "string" ? el.typeId : undefined;
  const typeEl = typeId ? model.elements[typeId] : undefined;
  if (typeEl && "name" in typeEl && typeof typeEl.name === "string" && typeEl.name.trim().length > 0) {
    return typeEl.name.trim();
  }
  if ("name" in el && typeof el.name === "string" && el.name.trim().length > 0) {
    return el.name.trim();
  }
  if ("label" in el && typeof el.label === "string" && el.label.trim().length > 0) {
    return el.label.trim();
  }
  if ("values" in el && el.values && typeof el.values === "object") {
    const vals = el.values as Readonly<Record<string, unknown>>;
    const asmName = vals["architecture.assembly_name"] ?? vals["assembly_name"];
    if (typeof asmName === "string" && asmName.trim().length > 0) {
      return asmName.trim();
    }
  }
  if (el.kind === "opening") {
    const width = el.width ?? 0;
    const height = el.height ?? 0;
    const sizeLabel = width > 0 && height > 0
      ? ` (${paperSizeText(width, height, metric ? "metric" : "imperial")})`
      : "";
    return `${el.openingType === "door" ? "Exterior Door" : "Exterior Window"}${sizeLabel}`;
  }
  return fallback;
}

function surfaceEnvelopeCategory(s: AnalyticalSurface): EnvelopeCategory | null {
  if (s.adjacency.kind === "ground" || s.category === "floor_ground") return "Ground Slab";
  if (s.adjacency.kind !== "outside") return null;
  if (s.category === "exterior_wall") return "Exterior Wall";
  if (s.category === "roof" || s.category === "ceiling") return "Roof";
  if (s.category === "floor_exterior") return "Exposed Floor";
  return null;
}

function resolveSurfaceThermalMetrics(
  s: AnalyticalSurface,
  epConstructionName: string,
  resolvedAssembly?: ResolvedSurfaceThermalAssembly,
): {
  readonly uSi: number;
  readonly rSi: number;
  readonly source: EnvelopeThermalSource;
  readonly thermalMassMode: ThermalMassMode;
  readonly heatCapacityJPerM2K: number;
} {
  const isDefault = resolvedAssembly ? resolvedAssembly.thermalMassMode === "default" : epConstructionName.endsWith("_Default");
  const thermalMassMode: ThermalMassMode = resolvedAssembly?.thermalMassMode ?? (isDefault ? "default" : "no_mass");
  const heatCapacityJPerM2K = resolvedAssembly?.heatCapacityJPerM2K ?? 0;

  // The compiled construction came from the wall's layer set: report exactly what EnergyPlus gets.
  if (resolvedAssembly?.layerSetId && resolvedAssembly.thermalMassMode !== "default" && !resolvedAssembly.authoredTarget) {
    return {
      uSi: resolvedAssembly.uValueWPerM2K,
      rSi: resolvedAssembly.totalRSiM2KPerW,
      source: "Layer Set",
      thermalMassMode,
      heatCapacityJPerM2K,
    };
  }
  if (s.uValue?.parsedNumericSi !== undefined && s.uValue.parsedNumericSi > 0) {
    const uSi = s.uValue.parsedNumericSi;
    return {
      uSi,
      rSi: 1 / uSi,
      source: "Authored",
      thermalMassMode,
      heatCapacityJPerM2K,
    };
  }
  if (s.rValue?.parsedNumericSi !== undefined && s.rValue.parsedNumericSi > 0) {
    const totalR = s.rValue.parsedNumericSi + R_AIR_FILMS_SI;
    return {
      uSi: 1 / totalR,
      rSi: totalR,
      source: "Authored",
      thermalMassMode,
      heatCapacityJPerM2K,
    };
  }
  if (resolvedAssembly && resolvedAssembly.thermalMassMode !== "default" && resolvedAssembly.totalRSiM2KPerW > 0) {
    return {
      uSi: resolvedAssembly.uValueWPerM2K,
      rSi: resolvedAssembly.totalRSiM2KPerW,
      source: "Authored",
      thermalMassMode,
      heatCapacityJPerM2K,
    };
  }
  // Exact fallback matching compileModelToEpJson defaults
  let matR = DEFAULT_EXTERIOR_WALL_R_SI;
  if (s.category === "roof" || s.category === "ceiling") matR = DEFAULT_ROOF_R_SI;
  else if (s.category === "floor_ground" || s.category === "floor_exterior" || s.category === "floor_interior") matR = DEFAULT_GROUND_FLOOR_R_SI;
  const totalR = matR + R_AIR_FILMS_SI;
  return {
    uSi: 1 / totalR,
    rSi: totalR,
    source: isDefault ? "ASHRAE Default" : "Authored",
    thermalMassMode,
    heatCapacityJPerM2K,
  };
}

/** Areal mass of the mass-bearing layers of a compiled assembly, kg/m². */
/**
 * Material categories whose mass counts toward the IECC C402.2.2 mass-wall /
 * mass-floor test when an assembly has no layer set: masonry, concrete, stone
 * and plaster. Without a layer set the compiler fills the whole wall thickness
 * with the one authored material, so a wood, metal or finish cladding would
 * otherwise read as a solid mass wall.
 */
const MASS_CLASS_MATERIAL_CATEGORIES: ReadonlySet<string> = new Set(["wall", "structure", "floor"]);

/** Areal mass (kg/m²) and heat capacity (J/(m²·K)) that classify an assembly as mass for the IECC tables. */
function massClassOf(elements: ModelState["elements"], a: ResolvedSurfaceThermalAssembly | undefined): { readonly kgPerM2: number; readonly heatCapacityJPerM2K: number } {
  let kgPerM2 = 0;
  let heatCapacityJPerM2K = 0;
  const fromLayerSet = Boolean(a?.layerSetId) && a?.thermalMassMode === "layered_mass";
  for (const l of a?.layers ?? []) {
    const rho = (l.epObject as { readonly density?: unknown }).density;
    if (l.kind !== "material" || typeof rho !== "number" || l.thicknessM === undefined) continue;
    if (!fromLayerSet) {
      const category = l.materialId ? materialIn(elements, l.materialId)?.category : undefined;
      if (!category || !MASS_CLASS_MATERIAL_CATEGORIES.has(category)) continue;
    }
    kgPerM2 += rho * l.thicknessM;
    heatCapacityJPerM2K += l.heatCapacityJPerM2K;
  }
  return { kgPerM2, heatCapacityJPerM2K };
}

const WALL_CLASS_WORDS: Readonly<Record<IeccWallClass, string>> = {
  mass: "mass wall",
  metal_building: "metal building wall",
  metal_framed: "metal-framed wall",
  wood_framed_and_other: "wood-framed and other wall",
};
const ROOF_CLASS_WORDS: Readonly<Record<IeccRoofClass, string>> = {
  insulation_above_deck: "insulation entirely above deck",
  metal_building: "metal building roof",
  attic_and_other: "attic and other",
};
const FLOOR_CLASS_WORDS: Readonly<Record<IeccFloorClass, string>> = { mass: "mass floor", joist_framing: "joist/framing floor" };

/** Compare a row against the selected code's limit set. */
function evaluateCodeCompliance(
  category: EnvelopeCategory,
  uIp: number,
  shgc: number | undefined,
  source: EnvelopeThermalSource,
  limits: EnvelopeCodeLimitSet,
  isGlazedDoor: boolean,
  classes: { readonly isMass: boolean; readonly framedWallClass: Exclude<IeccWallClass, "mass">; readonly roofClass: IeccRoofClass },
  tol = 0.002,
): { readonly limitLabel: string; readonly compliance: EnvelopeComplianceStatus; readonly codeClass?: string } {
  const iecc = limits.codeBasis === "iecc_2021";
  const verdict = (limitLabel: string, pass: boolean, codeClass?: string) => ({
    limitLabel,
    compliance: (source === "ASHRAE Default" ? "DEFAULT" : pass ? "PASS" : "EXCEEDS") as EnvelopeComplianceStatus,
    ...(codeClass ? { codeClass } : {}),
  });
  if (category === "Exterior Wall") {
    if (shgc !== undefined) {
      return verdict(`U<=${limits.windowMaxUIp.toFixed(2)} S<=${limits.windowMaxShgc.toFixed(2)}`, uIp <= limits.windowMaxUIp + tol && shgc <= limits.windowMaxShgc + tol);
    }
    const wallClass: IeccWallClass = classes.isMass ? "mass" : classes.framedWallClass;
    const maxU = limits.wallMaxUIp[wallClass];
    return iecc
      ? verdict(`U<=${maxU.toFixed(3)} (${WALL_CLASS_WORDS[wallClass]})`, uIp <= maxU + tol, WALL_CLASS_WORDS[wallClass])
      : verdict(`U<=${maxU.toFixed(3)}`, uIp <= maxU + tol);
  }
  if (category === "Roof") {
    const maxU = limits.roofMaxUIp[classes.roofClass];
    return iecc
      ? verdict(`U<=${maxU.toFixed(3)} (${ROOF_CLASS_WORDS[classes.roofClass]})`, uIp <= maxU + tol, ROOF_CLASS_WORDS[classes.roofClass])
      : verdict(`U<=${maxU.toFixed(3)}`, uIp <= maxU + tol);
  }
  if (category === "Ground Slab") {
    if (limits.slabMaxUIp === null) {
      const f = limits.slabMaxFFactorIp;
      return { limitLabel: f !== undefined ? `F<=${f} (F-factor not computed)` : "F-factor not computed", compliance: "N/A" };
    }
    return verdict(`U<=${limits.slabMaxUIp.toFixed(3)}`, uIp <= limits.slabMaxUIp + tol);
  }
  if (category === "Exposed Floor") {
    const floorClass: IeccFloorClass = classes.isMass ? "mass" : "joist_framing";
    const maxU = limits.floorMaxUIp[floorClass];
    return iecc
      ? verdict(`U<=${maxU.toFixed(3)} (${FLOOR_CLASS_WORDS[floorClass]})`, uIp <= maxU + tol, FLOOR_CLASS_WORDS[floorClass])
      : verdict(`U<=${maxU.toFixed(3)}`, uIp <= maxU + tol);
  }
  if (category === "Window / Glazing") {
    return verdict(`U<=${limits.windowMaxUIp.toFixed(2)} S<=${limits.windowMaxShgc.toFixed(2)}`, uIp <= limits.windowMaxUIp + tol && (shgc ?? 1) <= limits.windowMaxShgc + tol);
  }
  if (category === "Skylight") {
    const maxS = limits.skylightMaxShgc;
    const label = maxS === null ? `U<=${limits.skylightMaxUIp.toFixed(2)} S: NR` : `U<=${limits.skylightMaxUIp.toFixed(2)} S<=${maxS.toFixed(2)}`;
    return verdict(label, uIp <= limits.skylightMaxUIp + tol && (maxS === null || (shgc ?? 1) <= maxS + tol));
  }
  if (category === "Exterior Door") {
    const maxU = isGlazedDoor ? limits.entranceDoorMaxUIp : limits.doorMaxUIp;
    return verdict(`U<=${maxU.toFixed(2)}`, uIp <= maxU + tol);
  }
  return { limitLabel: "—", compliance: "N/A" };
}

function resolveSubSurfaceThermalMetrics(
  sub: AnalyticalSubSurface,
  model: ModelState,
): {
  readonly uSi: number;
  readonly rSi: number;
  readonly shgc?: number;
  readonly visibleTransmittance?: number;
  readonly source: EnvelopeThermalSource;
  readonly isGlazedDoor: boolean;
} {
  const el = model.elements[sub.elementId];
  const typeEl = el && "typeId" in el && typeof el.typeId === "string" ? model.elements[el.typeId] : undefined;
  const elVals = el && "values" in el ? (el.values as Readonly<Record<string, unknown>> | undefined) : undefined;
  const typeVals = typeEl && "values" in typeEl ? (typeEl.values as Readonly<Record<string, unknown>> | undefined) : undefined;

  const rawU = elVals?.["architecture.thermal_transmittance"] ?? typeVals?.["architecture.thermal_transmittance"] ?? sub.uValue?.parsedNumericSi;
  const rawShgc = elVals?.["architecture.shgc"] ?? typeVals?.["architecture.shgc"] ?? sub.shgc?.parsedNumericSi;
  const uParsed = parseThermalTextValue(rawU, "u_value");
  const shgcParsed = parseThermalTextValue(rawShgc, "shgc");

  const hasAuthoredU = uParsed.parsedNumericSi !== undefined && uParsed.parsedNumericSi > 0;
  const hasAuthoredShgc = shgcParsed.parsedNumericSi !== undefined && shgcParsed.parsedNumericSi > 0 && shgcParsed.parsedNumericSi < 1;

  if (sub.openingType === "door") {
    const uSi = hasAuthoredU ? uParsed.parsedNumericSi! : DEFAULT_DOOR_U_SI;
    const isGlazedDoor = hasAuthoredShgc;
    return {
      uSi,
      rSi: 1 / uSi,
      ...(hasAuthoredShgc ? { shgc: shgcParsed.parsedNumericSi! } : {}),
      source: hasAuthoredU ? "Authored" : "ASHRAE Default",
      isGlazedDoor,
    };
  }

  const uSi = hasAuthoredU ? uParsed.parsedNumericSi! : DEFAULT_WINDOW_U_SI;
  const shgc = hasAuthoredShgc ? shgcParsed.parsedNumericSi! : DEFAULT_WINDOW_SHGC;
  const visibleTransmittance = Math.min(0.85, Math.max(0.2, shgc * 1.45));
  return {
    uSi,
    rSi: 1 / uSi,
    shgc,
    visibleTransmittance,
    source: hasAuthoredU || hasAuthoredShgc ? "Authored" : "ASHRAE Default",
    isGlazedDoor: false,
  };
}

function evaluateAshrae901Compliance(
  category: EnvelopeCategory,
  uIp: number,
  shgc: number | undefined,
  source: EnvelopeThermalSource,
  limits: Ashrae901ClimateLimits,
  isGlazedDoor: boolean,
  tol = 0.002,
): { readonly limitLabel: string; readonly compliance: EnvelopeComplianceStatus } {
  if (category === "Exterior Wall") {
    const isCurtain = shgc !== undefined;
    if (isCurtain) {
      const limitLabel = `U<=${limits.windowMaxUIp.toFixed(2)} S<=${limits.windowMaxShgc.toFixed(2)}`;
      if (source === "ASHRAE Default") return { limitLabel, compliance: "DEFAULT" };
      const pass = uIp <= limits.windowMaxUIp + tol && shgc <= limits.windowMaxShgc + tol;
      return { limitLabel, compliance: pass ? "PASS" : "EXCEEDS" };
    }
    const limitLabel = `U<=${limits.extWallMaxUIp.toFixed(3)}`;
    if (source === "ASHRAE Default") return { limitLabel, compliance: "DEFAULT" };
    return { limitLabel, compliance: uIp <= limits.extWallMaxUIp + tol ? "PASS" : "EXCEEDS" };
  }
  if (category === "Roof") {
    const limitLabel = `U<=${limits.roofMaxUIp.toFixed(3)}`;
    if (source === "ASHRAE Default") return { limitLabel, compliance: "DEFAULT" };
    return { limitLabel, compliance: uIp <= limits.roofMaxUIp + tol ? "PASS" : "EXCEEDS" };
  }
  if (category === "Ground Slab" || category === "Exposed Floor") {
    const limitLabel = `U<=${limits.slabMaxUIp.toFixed(3)}`;
    if (source === "ASHRAE Default") return { limitLabel, compliance: "DEFAULT" };
    return { limitLabel, compliance: uIp <= limits.slabMaxUIp + tol ? "PASS" : "EXCEEDS" };
  }
  if (category === "Window / Glazing" || category === "Skylight") {
    const limitLabel = `U<=${limits.windowMaxUIp.toFixed(2)} S<=${limits.windowMaxShgc.toFixed(2)}`;
    if (source === "ASHRAE Default") return { limitLabel, compliance: "DEFAULT" };
    const pass = uIp <= limits.windowMaxUIp + tol && (shgc ?? 1) <= limits.windowMaxShgc + tol;
    return { limitLabel, compliance: pass ? "PASS" : "EXCEEDS" };
  }
  if (category === "Exterior Door") {
    const maxU = isGlazedDoor ? limits.entranceDoorMaxUIp : limits.doorMaxUIp;
    const limitLabel = `U<=${maxU.toFixed(2)}`;
    if (source === "ASHRAE Default") return { limitLabel, compliance: "DEFAULT" };
    return { limitLabel, compliance: uIp <= maxU + tol ? "PASS" : "EXCEEDS" };
  }
  return { limitLabel: "—", compliance: "N/A" };
}

function inspectSolverProvenance(model: ModelState): SolverProvenanceSummary {
  const thermalLoadPoints = elementsOfKind(model.elements, "load_point").filter(
    (lp) => lp.basis === "calc" && (lp.source?.ref.startsWith("thermal:") || lp.service === "heat_gain"),
  );
  const rawRuns = Object.values(model.elements).filter(
    (el): el is typeof el & { readonly id?: string; readonly domain?: string; readonly solver?: string; readonly engineVersion?: string; readonly status?: string; readonly ranAt?: string } =>
      (el as { readonly kind?: string }).kind === "analysis_run",
  );
  const thermalRuns = rawRuns
    .filter((r) => r.domain === "thermal" || (r.solver ?? "").toLowerCase().includes("energyplus") || (r.solver ?? "").toLowerCase().includes("thermal"))
    .sort((a, b) => ((a.ranAt ?? "") > (b.ranAt ?? "") ? -1 : (a.ranAt ?? "") < (b.ranAt ?? "") ? 1 : 0));

  const latest = thermalRuns[0];
  if (latest) {
    const solverName = (latest.solver ?? "").toLowerCase();
    const isNative = solverName.includes("energyplus") || solverName.includes("http_worker");
    return {
      mode: isNative ? "energyplus_native" : "ashrae_design_day_reference",
      label: isNative
        ? `EnergyPlus ${latest.engineVersion || EPJSON_VERSION} (Native)`
        : `ASHRAE Design-Day Reference (${latest.engineVersion || "v1"})`,
      ...(latest.engineVersion ? { engineVersion: latest.engineVersion } : {}),
      ...(latest.id ? { runId: latest.id } : {}),
      ...(latest.status ? { status: latest.status } : {}),
      ...(latest.ranAt ? { ranAt: latest.ranAt } : {}),
      loadPointCount: thermalLoadPoints.length,
    };
  }

  const firstRef = thermalLoadPoints[0]?.source?.ref ?? "";
  if (firstRef.includes("energyplus_native") || firstRef.includes("http_worker")) {
    return {
      mode: "energyplus_native",
      label: `EnergyPlus ${EPJSON_VERSION} (Native)`,
      loadPointCount: thermalLoadPoints.length,
    };
  }
  if (thermalLoadPoints.length > 0) {
    return {
      mode: "ashrae_design_day_reference",
      label: "ASHRAE Design-Day Reference (E+ epJSON Ready)",
      loadPointCount: thermalLoadPoints.length,
    };
  }
  return {
    mode: "not_run",
    label: "EnergyPlus 26.1 epJSON Compiled (Solver Pending)",
    loadPointCount: 0,
  };
}

function zoneNameForSpace(model: ModelState, spaceId: ElementId): string {
  // A sub-room is in the zone that names it or the room it was split from.
  const sp = model.elements[spaceId];
  const ids = new Set<string>([spaceId, ...(sp?.kind === "space" ? ancestorsOf(model.elements, sp).map((a) => a.id) : [])]);
  for (const z of elementsOfKind(model.elements, "zone")) {
    if ((z.purpose === "thermal" || z.purpose === "ventilation") && z.spaceIds.some((id) => ids.has(id))) {
      return z.name;
    }
  }
  return "Unassigned";
}

function summarizeDesignDay(cond: SiteDesignCondition, reportValue: typeof roundN): DesignDayBasisRow {
  const humidity = designHumidity(cond);
  const windMs = cond.windSpeedMPerS ?? (cond.season.toLowerCase() === "winter" ? 4.9 : 3.4);
  return {
    id: cond.id,
    ...(humidity ? { humidity } : {}),
    label: cond.label ?? cond.id,
    season: cond.season,
    basis: cond.basis ?? (cond.season.toLowerCase() === "winter" ? "heating_dry_bulb" : "cooling_dry_bulb"),
    dryBulbF: reportValue(cToF(cond.dryBulbC), 1),
    ...(cond.wetBulbC !== undefined ? { wetBulbF: reportValue(cToF(cond.wetBulbC), 1) } : {}),
    ...(cond.dailyRangeC !== undefined ? { dailyRangeF: roundN((cond.dailyRangeC * 9) / 5, 1) } : {}),
    ...(cond.enthalpyKJPerKg !== undefined ? { enthalpyBtuPerLb: reportValue(moistAirBtuPerLb(cond.enthalpyKJPerKg), 1) } : {}),
    windMph: roundN(windMs * 2.23693629, 1),
  };
}

const CATEGORY_ORDER: Readonly<Record<EnvelopeCategory, number>> = {
  "Exterior Wall": 1,
  Roof: 2,
  "Ground Slab": 3,
  "Exposed Floor": 4,
  "Window / Glazing": 5,
  Skylight: 6,
  "Exterior Door": 7,
};

const ORIENTATION_ORDER: readonly CardinalOrientation[] = [
  "North",
  "East",
  "South",
  "West",
  "Roof / Horiz",
  "Ground / Slab",
];

/**
 * Extract the complete ASHRAE 90.1 / 183 / 62.1 Building Envelope Schedule and
 * HVAC Load Assumptions report from a MutinyBIM model, wired directly through
 * `compileModelToEpJson()` so drawings, UI, scripts, and EnergyPlus 26.1.0 share
 * one deterministic source of truth.
 */
export function extractThermalEnvelopeAndAssumptions(
  model: ModelState,
  { sourcePrecision, ...opts }: ThermalEnvelopeSummaryOptions = {},
): ThermalEnvelopeAndAssumptionsReport {
  // Only the final report fields opt out of presentation rounding. Keep all
  // calculations (including the compliance tolerance and WWR checks) unchanged.
  const reportValue = sourcePrecision ? (value: number) => value : roundN;
  const { codeBasis = "ashrae_90_1_2019", occupancy, climateZone: zoneOverride, framedWallClass = "wood_framed_and_other", roofClass = "insulation_above_deck", daylightResponsiveControls, ...compileOpts } = opts;
  const compiled = compileModelToEpJson(model, compileOpts);
  const site = siteOf(model);
  const climate: ResolvedSiteClimate = resolveSiteClimate(model, zoneOverride ? { climateZone: zoneOverride } : undefined);
  const reportWarnings: string[] = [];
  if (climate.warning) reportWarnings.push(climate.warning);
  const limits = ashrae901LimitsForClimateZone(climate.climateZone);
  if (limits.climateZone !== climate.climateZone && !limits.climateZone.startsWith(climate.climateZone.charAt(0))) {
    reportWarnings.push(`ASHRAE 90.1 has no row for climate zone "${climate.climateZone}"; its ${limits.climateZone} row is shown.`);
  }
  let codeLimits: EnvelopeCodeLimitSet = ashrae901LimitSet(limits);
  if (codeBasis === "iecc_2021") {
    const iecc = iecc2021EnvelopeLimits(climate.climateZone, occupancy ?? "all_other");
    if (iecc) {
      codeLimits = iecc;
      if (!occupancy) reportWarnings.push('IECC 2021 occupancy not given; the "all other" column is used. Pass occupancy: "group_r" for residential Group R buildings.');
    } else {
      reportWarnings.push(`IECC 2021 has no column for climate zone "${climate.climateZone}"; ASHRAE 90.1-2019 limits are used.`);
    }
  }
  const maxWwrPct =
    daylightResponsiveControls && codeLimits.maxWwrPctWithDaylightControls !== undefined ? codeLimits.maxWwrPctWithDaylightControls : codeLimits.maxWwrPct;
  const barometricPa = siteBarometricPressurePa(site);
  const defaultCoolingSetpointC = opts.coolingSetpointC ?? DEFAULT_COOLING_SETPOINT_C;
  const defaultHeatingSetpointC = opts.heatingSetpointC ?? DEFAULT_HEATING_SETPOINT_C;

  const filteredSpaces = opts.spaceIds
    ? compiled.boundaries.spaces.filter((sp) => opts.spaceIds!.has(sp.spaceId))
    : compiled.boundaries.spaces;

  interface AssemblyAcc {
    category: EnvelopeCategory;
    assemblyName: string;
    metricAssemblyName?: string;
    epConstructionName: string;
    count: number;
    orientations: Set<CardinalOrientation>;
    planCardinals: Set<CompassPoint4>;
    trueCardinals: Set<CompassPoint8>;
    trueAzimuthsDeg: Set<number>;
    trueBearings: Set<string>;
    grossAreaM2: number;
    openingAreaM2: number;
    netAreaM2: number;
    weightedUSiArea: number;
    weightedHeatCapArea: number;
    weightedShgcArea: number;
    weightedVtArea: number;
    hasShgc: boolean;
    hasVt: boolean;
    sourceRank: number;
    thermalSource: EnvelopeThermalSource;
    massModeRank: number;
    thermalMassMode: ThermalMassMode;
    isGlazedDoor: boolean;
    weightedArealMassArea: number;
    weightedMassClassHeatCapArea: number;
  }

  const assemblyMap = new Map<string, AssemblyAcc>();
  const reducedConstructions = new Set<string>();
  const limitedConstructions = new Set<string>();
  const orientAcc = new Map<
    CardinalOrientation,
    { grossM2: number; glazingM2: number; doorM2: number; netOpaqueM2: number; sumNx: number; sumNy: number }
  >();
  for (const ori of ORIENTATION_ORDER) {
    orientAcc.set(ori, { grossM2: 0, glazingM2: 0, doorM2: 0, netOpaqueM2: 0, sumNx: 0, sumNy: 0 });
  }

  const sourcePriority: Record<EnvelopeThermalSource, number> = {
    "Layer Set": 3,
    Authored: 2,
    "ASHRAE Default": 1,
  };

  const massModePriority: Record<ThermalMassMode, number> = {
    layered_mass: 5,
    composite_mass: 4,
    material_mass: 3,
    no_mass: 2,
    default: 1,
  };

  function addAssemblySample(sample: {
    category: EnvelopeCategory;
    assemblyName: string;
    metricAssemblyName?: string;
    epConstructionName: string;
    orientation: CardinalOrientation;
    bearing?: OrientationBearing;
    grossAreaM2: number;
    openingAreaM2: number;
    netAreaM2: number;
    uSi: number;
    shgc?: number;
    visibleTransmittance?: number;
    source: EnvelopeThermalSource;
    thermalMassMode: ThermalMassMode;
    heatCapacityJPerM2K: number;
    /** What counts toward the IECC mass-assembly test (`massClassOf`). */
    massClass?: { readonly kgPerM2: number; readonly heatCapacityJPerM2K: number };
    isGlazedDoor: boolean;
  }): void {
    const key = `${sample.category}::${sample.assemblyName}::${sample.metricAssemblyName ?? ""}::${sample.epConstructionName}`;
    let acc = assemblyMap.get(key);
    if (!acc) {
      acc = {
        category: sample.category,
        assemblyName: sample.assemblyName,
        ...(sample.metricAssemblyName ? { metricAssemblyName: sample.metricAssemblyName } : {}),
        epConstructionName: sample.epConstructionName,
        count: 0,
        orientations: new Set(),
        planCardinals: new Set(),
        trueCardinals: new Set(),
        trueAzimuthsDeg: new Set(),
        trueBearings: new Set(),
        grossAreaM2: 0,
        openingAreaM2: 0,
        netAreaM2: 0,
        weightedUSiArea: 0,
        weightedHeatCapArea: 0,
        weightedShgcArea: 0,
        weightedVtArea: 0,
        hasShgc: false,
        hasVt: false,
        sourceRank: 0,
        thermalSource: sample.source,
        massModeRank: 0,
        thermalMassMode: sample.thermalMassMode,
        isGlazedDoor: sample.isGlazedDoor,
        weightedArealMassArea: 0,
        weightedMassClassHeatCapArea: 0,
      };
      assemblyMap.set(key, acc);
    }
    acc.count += 1;
    acc.orientations.add(sample.orientation);
    if (sample.bearing) {
      acc.planCardinals.add(sample.bearing.planCardinal);
      acc.trueCardinals.add(sample.bearing.trueCardinal);
      acc.trueAzimuthsDeg.add(roundN(sample.bearing.trueAzimuthDeg, 2));
      acc.trueBearings.add(sample.bearing.trueBearingLabel);
    }
    acc.grossAreaM2 += sample.grossAreaM2;
    acc.openingAreaM2 += sample.openingAreaM2;
    acc.netAreaM2 += sample.netAreaM2;
    const areaWeight = Math.max(sample.netAreaM2, sample.grossAreaM2, 1e-4);
    acc.weightedUSiArea += sample.uSi * areaWeight;
    acc.weightedHeatCapArea += sample.heatCapacityJPerM2K * areaWeight;
    acc.weightedArealMassArea += (sample.massClass?.kgPerM2 ?? 0) * areaWeight;
    acc.weightedMassClassHeatCapArea += (sample.massClass?.heatCapacityJPerM2K ?? 0) * areaWeight;
    if (sample.shgc !== undefined) {
      acc.weightedShgcArea += sample.shgc * areaWeight;
      acc.hasShgc = true;
    }
    if (sample.visibleTransmittance !== undefined) {
      acc.weightedVtArea += sample.visibleTransmittance * areaWeight;
      acc.hasVt = true;
    }
    if (sourcePriority[sample.source] > acc.sourceRank) {
      acc.sourceRank = sourcePriority[sample.source];
      acc.thermalSource = sample.source;
    }
    if (massModePriority[sample.thermalMassMode] > acc.massModeRank) {
      acc.massModeRank = massModePriority[sample.thermalMassMode];
      acc.thermalMassMode = sample.thermalMassMode;
    }
    if (sample.isGlazedDoor) acc.isGlazedDoor = true;
  }

  let grossExteriorWallM2 = 0;
  let glazingM2 = 0;
  let exteriorDoorM2 = 0;
  let netOpaqueWallM2 = 0;
  let roofM2 = 0;
  let groundSlabM2 = 0;
  let conditionedFloorM2 = 0;
  let wallUaWPerK = 0;
  let roofUaWPerK = 0;
  let glazingUaWPerK = 0;
  let glazingShgcArea = 0;
  let totalUaWPerK = 0;

  const surfaceDetails: EnvelopeSurfaceDetailRow[] = [];
  const spaceAssumptions: SpaceLoadAssumptionRow[] = [];
  const roomGains = roomGainSchedules(model);
  const summer = compiled.designConditions.find((day) => day.season === "summer");
  const coolingDay = { month: summer?.month ?? 7, day: summer?.day ?? 21 };
  const nonConvexSpaceNames: string[] = [];

  for (const sp of filteredSpaces) {
    if (sp.spaceRole !== "plenum") conditionedFloorM2 += sp.floorAreaM2;
    if (!sp.isConvex) {
      nonConvexSpaceNames.push(sp.spaceNumber ? `${sp.spaceNumber} ${sp.spaceName}`.trim() : sp.spaceName);
    }

    let hasExteriorExposure = false;
    for (const s of sp.surfaces) {
      const cat = surfaceEnvelopeCategory(s);
      if (!cat) continue;
      if (s.adjacency.kind === "outside") hasExteriorExposure = true;

      const resolvedOri = resolveSurfaceOrientation(s.normal, s.category, site);
      const ori = resolvedOri.planOrientation;
      const epConst = compiled.surfaceConstructionNames.get(s.id) ?? "Const_ExteriorWall_Default";
      const resolvedAssembly = compiled.surfaceThermalAssemblies.get(s.id);
      if (resolvedAssembly?.resistanceLimited) limitedConstructions.add(resolvedAssembly.constructionName);
      if (resolvedAssembly?.reducedLayers) reducedConstructions.add(resolvedAssembly.constructionName);
      const metrics = resolveSurfaceThermalMetrics(s, epConst, resolvedAssembly);
      const assemblyName = resolveAssemblyLabel(model, s.sourceElementId, cat);

      let subWindowM2 = 0;
      let subDoorM2 = 0;
      if (s.adjacency.kind === "outside") {
        for (const sub of s.subSurfaces) {
          if (sub.grossAreaM2 < 1e-4) continue;
          const subMetrics = resolveSubSurfaceThermalMetrics(sub, model);
          const subEpConst = compiled.subSurfaceConstructionNames.get(sub.id) ?? (sub.openingType === "door" ? "Const_Door_Default" : "Const_Window_Default");
          const subCat: EnvelopeCategory =
            sub.openingType === "door"
              ? "Exterior Door"
              : cat === "Roof"
                ? "Skylight"
                : "Window / Glazing";
          const subAssemblyName = resolveAssemblyLabel(model, sub.elementId, subCat);
          const metricName = resolveAssemblyLabel(model, sub.elementId, subCat, true);

          addAssemblySample({
            category: subCat,
            assemblyName: subAssemblyName,
            ...(metricName !== subAssemblyName ? { metricAssemblyName: metricName } : {}),
            epConstructionName: subEpConst,
            orientation: ori,
            ...(resolvedOri.bearing ? { bearing: resolvedOri.bearing } : {}),
            grossAreaM2: sub.grossAreaM2,
            openingAreaM2: 0,
            netAreaM2: sub.grossAreaM2,
            uSi: subMetrics.uSi,
            shgc: subMetrics.shgc,
            visibleTransmittance: subMetrics.visibleTransmittance,
            source: subMetrics.source,
            thermalMassMode: subMetrics.source === "ASHRAE Default" ? "default" : "no_mass",
            heatCapacityJPerM2K: 0,
            isGlazedDoor: subMetrics.isGlazedDoor,
          });

          if (sub.openingType === "door") {
            subDoorM2 += sub.grossAreaM2;
            exteriorDoorM2 += sub.grossAreaM2;
          } else {
            subWindowM2 += sub.grossAreaM2;
            glazingM2 += sub.grossAreaM2;
            glazingUaWPerK += subMetrics.uSi * sub.grossAreaM2;
            glazingShgcArea += (subMetrics.shgc ?? DEFAULT_WINDOW_SHGC) * sub.grossAreaM2;
          }
          totalUaWPerK += subMetrics.uSi * sub.grossAreaM2;
        }
      }

      const subTotalM2 = subWindowM2 + subDoorM2;
      const netM2 = Math.max(0, s.grossAreaM2 - subTotalM2);

      // A glass wall (curtain-wall function, glazing material or layer set, or an SHGC on the
      // wall) is vertical fenestration: its own row with the glazing's U and SHGC, counted in WWR.
      const isCurtainWall = cat === "Exterior Wall" && s.glazedWall !== undefined;
      const glass = isCurtainWall ? glazedWallFenestration(model, s) : undefined;
      const effectiveWallShgc = glass?.shgc;
      const rowCategory: EnvelopeCategory = isCurtainWall ? "Window / Glazing" : cat;
      const wallU = glass ? glass.uSi : metrics.uSi;
      const wallSource: EnvelopeThermalSource = glass ? (glass.uSource === "authored" || glass.shgcSource === "authored" ? "Authored" : "ASHRAE Default") : metrics.source;
      const glassConst = isCurtainWall ? compiled.subSurfaceConstructionNames.get(`${s.id}:glazing`) : undefined;

      addAssemblySample({
        category: rowCategory,
        assemblyName,
        epConstructionName: glassConst ?? epConst,
        orientation: ori,
        ...(resolvedOri.bearing ? { bearing: resolvedOri.bearing } : {}),
        grossAreaM2: s.grossAreaM2,
        openingAreaM2: subTotalM2,
        netAreaM2: netM2,
        uSi: wallU,
        shgc: effectiveWallShgc,
        ...(glass ? { visibleTransmittance: glass.visibleTransmittance } : {}),
        source: wallSource,
        thermalMassMode: glass ? (wallSource === "ASHRAE Default" ? "default" : "no_mass") : metrics.thermalMassMode,
        heatCapacityJPerM2K: glass ? 0 : metrics.heatCapacityJPerM2K,
        ...(glass ? {} : { massClass: massClassOf(model.elements, resolvedAssembly) }),
        isGlazedDoor: false,
      });

      surfaceDetails.push({
        surfaceId: s.id,
        spaceId: sp.spaceId,
        category: rowCategory,
        assemblyName,
        epConstructionName: glassConst ?? epConst,
        thermalMassMode: glass ? "no_mass" : metrics.thermalMassMode,
        heatCapacityJPerM2K: glass ? 0 : roundN(metrics.heatCapacityJPerM2K, 1),
        planOrientation: ori,
        ...(resolvedOri.bearing
          ? {
              planCardinal: resolvedOri.bearing.planCardinal,
              planAzimuthDeg: resolvedOri.bearing.planAzimuthDeg,
              trueCardinal: resolvedOri.bearing.trueCardinal,
              trueAzimuthDeg: resolvedOri.bearing.trueAzimuthDeg,
              trueBearingLabel: resolvedOri.bearing.trueBearingLabel,
            }
          : {}),
        orientationDisplayLabel: resolvedOri.displayLabel,
        grossAreaM2: roundN(s.grossAreaM2, 3),
        netAreaM2: roundN(netM2, 3),
        uValueSi: roundN(wallU, 4),
        rValueSi: roundN(1 / wallU, 3),
        thermalSource: wallSource,
      });

      const oriBucket = orientAcc.get(ori)!;
      oriBucket.grossM2 += s.grossAreaM2;
      oriBucket.glazingM2 += subWindowM2 + (isCurtainWall ? netM2 : 0);
      oriBucket.doorM2 += subDoorM2;
      oriBucket.netOpaqueM2 += isCurtainWall ? 0 : netM2;
      if (resolvedOri.bearing) {
        oriBucket.sumNx += s.normal[0] * s.grossAreaM2;
        oriBucket.sumNy += s.normal[1] * s.grossAreaM2;
      }

      if (cat === "Exterior Wall") {
        grossExteriorWallM2 += s.grossAreaM2;
        if (isCurtainWall) {
          glazingM2 += netM2;
          glazingUaWPerK += wallU * netM2;
          glazingShgcArea += (effectiveWallShgc ?? DEFAULT_WINDOW_SHGC) * netM2;
        } else {
          netOpaqueWallM2 += netM2;
          wallUaWPerK += metrics.uSi * netM2;
        }
      } else if (cat === "Roof") {
        roofM2 += netM2;
        roofUaWPerK += metrics.uSi * netM2;
      } else if (cat === "Ground Slab" || cat === "Exposed Floor") {
        groundSlabM2 += netM2;
      }
      totalUaWPerK += wallU * netM2;
    }

    const spaceEl = model.elements[sp.spaceId];
    // A return plenum's walls and roof are envelope, but it is no room with load assumptions.
    if (spaceEl?.kind === "space" && sp.spaceRole !== "plenum") {
      const loads = resolveSpaceInternalLoads(model, spaceEl, sp.floorAreaM2, { hasExteriorExposure, infiltrationAch: compiled.infiltrationAch });
      const areaFt2 = sp.floorAreaM2 * M2_TO_FT2;
      const volumeFt3 = sp.volumeM3 * M3_TO_FT3;
      const ceilingHeightFt = (sp.verticalBounds.heightMm / 1000) * M_TO_FT;
      const lpdWPerFt2 = (loads.lightingW / Math.max(0.1, sp.floorAreaM2)) * W_PER_M2_TO_W_PER_FT2;
      const epdWPerFt2 = (loads.equipmentW / Math.max(0.1, sp.floorAreaM2)) * W_PER_M2_TO_W_PER_FT2;
      const oaRpCfmPerPerson = convert(loads.oaPerPersonM3PerS, "m3/s", "cfm");
      const oaRaCfmPerFt2 = convert(loads.oaPerAreaM3PerSM2, "m3/s", "cfm") / M2_TO_FT2;
      const totalOaCfm = convert(loads.totalOutdoorAirM3PerS, "m3/s", "cfm");
      const infiltrationCfm = (loads.infiltrationAch * volumeFt3) / 60;

      spaceAssumptions.push({
        spaceId: sp.spaceId,
        spaceNumber: sp.spaceNumber || sp.spaceId,
        spaceName: sp.spaceName || (spaceEl as Space).name,
        zoneName: zoneNameForSpace(model, sp.spaceId),
        epZoneName: compiled.spaceToZoneName.get(sp.spaceId) ?? `Zone_${sp.spaceId}`,
        areaFt2: reportValue(areaFt2, 1),
        areaM2: reportValue(sp.floorAreaM2, 2),
        ceilingHeightFt: reportValue(ceilingHeightFt, 1),
        volumeFt3: roundN(volumeFt3, 0),
        isConvex: sp.isConvex,
        hasExteriorExposure,
        occupants: reportValue(loads.occupants, 1),
        ft2PerPerson: loads.occupants > 0 ? reportValue(areaFt2 / loads.occupants, 0) : 0,
        occupantSource: loads.sources.occupants,
        lpdWPerFt2: reportValue(lpdWPerFt2, 2),
        lightingW: reportValue(loads.lightingW, 0),
        lightingSource: loads.sources.lighting,
        epdWPerFt2: reportValue(epdWPerFt2, 2),
        equipmentW: reportValue(loads.equipmentW, 0),
        equipmentSource: loads.sources.equipment,
        infiltrationAch: roundN(loads.infiltrationAch, 2),
        infiltrationCfm: reportValue(infiltrationCfm, 1),
        infiltrationSource: loads.sources.infiltration,
        oaRpCfmPerPerson: reportValue(oaRpCfmPerPerson, 1),
        oaRaCfmPerFt2: reportValue(oaRaCfmPerFt2, 2),
        totalOaCfm: reportValue(totalOaCfm, 1),
        oaSource: loads.sources.outdoorAir,
        coolingSetpointF: reportValue(cToF(loads.coolingSetpointC ?? defaultCoolingSetpointC), 1),
        heatingSetpointF: reportValue(cToF(loads.heatingSetpointC ?? defaultHeatingSetpointC), 1),
        gainHours: roomGainHours(roomGains, sp.spaceId, coolingDay),
      });
    }
  }

  let passCount = 0;
  let exceedsCount = 0;
  let defaultCount = 0;

  const assemblies: EnvelopeAssemblySummaryRow[] = [...assemblyMap.values()]
    .map((acc) => {
      const denom = Math.max(acc.netAreaM2, acc.grossAreaM2, 1e-4);
      const uSi = acc.weightedUSiArea / denom;
      const rSi = uSi > 0 ? 1 / uSi : 0;
      const uIp = uSi * U_SI_TO_IP;
      const rIp = rSi * R_SI_TO_IP;
      const shgc = acc.hasShgc ? acc.weightedShgcArea / denom : undefined;
      const visibleTransmittance = acc.hasVt ? roundN(acc.weightedVtArea / denom, 2) : undefined;
      const ashrae = evaluateAshrae901Compliance(acc.category, uIp, shgc, acc.thermalSource, limits, acc.isGlazedDoor);
      const classes = {
        isMass: isMassAssembly(acc.weightedArealMassArea / denom, acc.weightedMassClassHeatCapArea / denom),
        framedWallClass,
        roofClass,
      };
      // A reduced construction cannot establish the original assembly's mass class.
      const reduced = reducedConstructions.has(acc.epConstructionName);
      const limited = limitedConstructions.has(acc.epConstructionName);
      const invalidGlazing = compiled.invalidGlazingConstructions?.has(acc.epConstructionName);
      const hold = reduced ? "reduced layers" : limited ? "minimum resistance" : invalidGlazing ? "invalid glazing" : undefined;
      const check = hold
        ? { limitLabel: `Not checked (${hold})`, compliance: "N/A" as const }
        : evaluateCodeCompliance(acc.category, uIp, shgc, acc.thermalSource, codeLimits, acc.isGlazedDoor, classes);
      // Compare raw values before rounding the display. A tolerance used by
      // the software does not establish an allowance in the adopted code.
      const usedTolerance = check.compliance === "PASS" &&
        evaluateCodeCompliance(acc.category, uIp, shgc, acc.thermalSource, codeLimits, acc.isGlazedDoor, classes, 0).compliance === "EXCEEDS";
      if (check.compliance === "PASS") passCount += 1;
      else if (check.compliance === "EXCEEDS") exceedsCount += 1;
      else if (check.compliance === "DEFAULT") defaultCount += 1;

      const orientations = ORIENTATION_ORDER.filter((o) => acc.orientations.has(o));
      const planCardinals = COMPASS4_ORDER.filter((c) => acc.planCardinals.has(c));
      const trueCardinals = COMPASS8_ORDER.filter((c) => acc.trueCardinals.has(c));
      const trueAzimuthsDeg = [...acc.trueAzimuthsDeg].sort((a, b) => a - b);
      const trueBearings = [...acc.trueBearings].sort();
      const heatCapacityJPerM2K = roundN(acc.weightedHeatCapArea / denom, 1);
      return {
        category: acc.category,
        assemblyName: acc.assemblyName,
        ...(acc.metricAssemblyName ? { metricAssemblyName: acc.metricAssemblyName } : {}),
        epConstructionName: acc.epConstructionName,
        count: acc.count,
        orientations,
        planCardinals,
        trueCardinals,
        trueAzimuthsDeg,
        trueBearings,
        grossAreaM2: reportValue(acc.grossAreaM2, 2),
        grossAreaFt2: roundN(acc.grossAreaM2 * M2_TO_FT2, 1),
        openingAreaM2: roundN(acc.openingAreaM2, 2),
        openingAreaFt2: roundN(acc.openingAreaM2 * M2_TO_FT2, 1),
        netAreaM2: reportValue(acc.netAreaM2, 2),
        netAreaFt2: roundN(acc.netAreaM2 * M2_TO_FT2, 1),
        uValueSi: reportValue(uSi, 3),
        uValueIp: roundN(uIp, 3),
        rValueSi: roundN(rSi, 2),
        rValueIp: roundN(rIp, 1),
        ...(shgc !== undefined ? { shgc: reportValue(shgc, 2) } : {}),
        ...(visibleTransmittance !== undefined ? { visibleTransmittance } : {}),
        thermalSource: acc.thermalSource,
        thermalMassMode: acc.thermalMassMode,
        heatCapacityJPerM2K,
        ashrae901Limit: hold ? check.limitLabel : ashrae.limitLabel,
        codeBasis: codeLimits.codeBasis,
        codeLimit: check.limitLabel,
        ...(check.codeClass ? { codeClass: check.codeClass } : {}),
        compliance: check.compliance,
        ...(usedTolerance ? { usedComparisonTolerance: true as const } : {}),
      };
    })
    .sort((a, b) => {
      const catDiff = CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category];
      if (catDiff !== 0) return catDiff;
      return b.grossAreaFt2 - a.grossAreaFt2 || a.assemblyName.localeCompare(b.assemblyName);
    });

  const byOrientation: OrientationExposureRow[] = ORIENTATION_ORDER.map((ori) => {
    const b = orientAcc.get(ori)!;
    const isWall = ori === "North" || ori === "East" || ori === "South" || ori === "West";
    const nominalPlanAz = CARDINAL_TO_NOMINAL_PLAN_AZ[ori];
    let bearing: OrientationBearing | undefined;
    if (isWall && nominalPlanAz !== undefined) {
      const weightedPlanAz = Math.hypot(b.sumNx, b.sumNy) > 1e-4 ? planAzimuthFromNormal(b.sumNx, b.sumNy) : null;
      bearing = describePlanOrientation(weightedPlanAz ?? nominalPlanAz, site);
    }
    return {
      orientation: ori,
      ...(bearing
        ? {
            planCardinal: bearing.planCardinal,
            trueCardinal: bearing.trueCardinal,
            trueAzimuthDeg: bearing.trueAzimuthDeg,
            trueBearingLabel: bearing.trueBearingLabel,
          }
        : {}),
      displayLabel: formatPlanOrientationDisplay(ori, bearing, site),
      grossAreaM2: reportValue(b.grossM2, 2),
      grossAreaFt2: roundN(b.grossM2 * M2_TO_FT2, 1),
      glazingAreaM2: reportValue(b.glazingM2, 2),
      glazingAreaFt2: roundN(b.glazingM2 * M2_TO_FT2, 1),
      doorAreaM2: roundN(b.doorM2, 2),
      doorAreaFt2: roundN(b.doorM2 * M2_TO_FT2, 1),
      netOpaqueAreaM2: roundN(b.netOpaqueM2, 2),
      netOpaqueAreaFt2: roundN(b.netOpaqueM2 * M2_TO_FT2, 1),
      wwrPct: isWall && b.grossM2 > 1e-4 ? roundN((b.glazingM2 / b.grossM2) * 100, 1) : 0,
    };
  });

  const overallWwrPct = grossExteriorWallM2 > 1e-4 ? roundN((glazingM2 / grossExteriorWallM2) * 100, 1) : 0;
  const avgWallUSi = netOpaqueWallM2 > 1e-4 ? wallUaWPerK / netOpaqueWallM2 : 0;
  const avgRoofUSi = roofM2 > 1e-4 ? roofUaWPerK / roofM2 : 0;
  const avgGlazingUSi = glazingM2 > 1e-4 ? glazingUaWPerK / glazingM2 : 0;
  const avgGlazingShgc = glazingM2 > 1e-4 ? glazingShgcArea / glazingM2 : 0;

  const totals: EnvelopeTotalsSummary = {
    grossExteriorWallFt2: roundN(grossExteriorWallM2 * M2_TO_FT2, 1),
    grossExteriorWallM2: reportValue(grossExteriorWallM2, 2),
    glazingFt2: roundN(glazingM2 * M2_TO_FT2, 1),
    glazingM2: reportValue(glazingM2, 2),
    exteriorDoorFt2: roundN(exteriorDoorM2 * M2_TO_FT2, 1),
    exteriorDoorM2: reportValue(exteriorDoorM2, 2),
    netOpaqueWallFt2: roundN(netOpaqueWallM2 * M2_TO_FT2, 1),
    netOpaqueWallM2: reportValue(netOpaqueWallM2, 2),
    roofFt2: roundN(roofM2 * M2_TO_FT2, 1),
    roofM2: reportValue(roofM2, 2),
    groundSlabFt2: roundN(groundSlabM2 * M2_TO_FT2, 1),
    groundSlabM2: reportValue(groundSlabM2, 2),
    conditionedFloorFt2: roundN(conditionedFloorM2 * M2_TO_FT2, 1),
    conditionedFloorM2: roundN(conditionedFloorM2, 2),
    overallWwrPct,
    wwrCompliant: overallWwrPct <= maxWwrPct,
    maxWwrPct,
    avgWallUIp: reportValue(avgWallUSi * U_SI_TO_IP, 3),
    avgWallRIp: avgWallUSi > 0 ? roundN((1 / avgWallUSi) * R_SI_TO_IP, 1) : 0,
    avgRoofUIp: roundN(avgRoofUSi * U_SI_TO_IP, 3),
    avgRoofRIp: avgRoofUSi > 0 ? reportValue((1 / avgRoofUSi) * R_SI_TO_IP, 1) : 0,
    avgGlazingUIp: roundN(avgGlazingUSi * U_SI_TO_IP, 3),
    avgGlazingShgc: roundN(avgGlazingShgc, 2),
    totalUaWPerK: reportValue(totalUaWPerK, 1),
    totalUaBtuhPerF: roundN(totalUaWPerK * W_PER_K_TO_BTUH_PER_F, 0),
    passCount,
    exceedsCount,
    defaultCount,
  };

  spaceAssumptions.sort((a, b) => a.spaceNumber.localeCompare(b.spaceNumber, undefined, { numeric: true }));

  const planToTrueCardinalMap: Readonly<Record<CompassPoint4, OrientationBearing>> = {
    N: describePlanOrientation(0, site),
    E: describePlanOrientation(90, site),
    S: describePlanOrientation(180, site),
    W: describePlanOrientation(270, site),
  };

  const simulationBasis: ThermalSimulationBasisSummary = {
    siteLabel: site.location?.label ?? site.climate?.stationName ?? "Site Location",
    latitudeDeg: roundN(site.location?.latitudeDeg ?? 37.54, 4),
    longitudeDeg: roundN(site.location?.longitudeDeg ?? -77.43, 4),
    locationAssumed: !site.location,
    elevationFt: reportValue(((site.location?.elevationMm ?? 0) / 1000) * M_TO_FT, 0),
    barometricPressureKPa: reportValue(barometricPa / 1000, 2),
    barometricPressurePsia: roundN(barometricPa / 6894.757, 2),
    climateZone: climate.climateZone,
    climateZoneSource: climate.source,
    ...(climate.warning ? { climateZoneWarning: climate.warning } : {}),
    codeLimits: { ...codeLimits, maxWwrPct },
    trueNorthDeg: roundN(site.trueNorthDeg, 2),
    planNorthLabel: site.planNorthLabel?.trim() || "Plan North",
    isRotatedFromTrueNorth: Math.abs(site.trueNorthDeg) > 0.05,
    planToTrueCardinalMap,
    ashrae901Limits: limits,
    coolingSetpointF: reportValue(cToF(defaultCoolingSetpointC), 1),
    heatingSetpointF: reportValue(cToF(defaultHeatingSetpointC), 1),
    coolingSizingFactor: DEFAULT_COOLING_SIZING_FACTOR,
    heatingSizingFactor: DEFAULT_HEATING_SIZING_FACTOR,
    epJsonVersion: opts.version ?? EPJSON_VERSION,
    epJsonDigest: compiled.digest,
    epJsonShortDigest: compiled.digest.replace(/^sha256:/, "").slice(0, 12),
    solarDistribution: compiled.solarDistribution,
    nonConvexSpaceNames,
    timestepsPerHour: opts.timestepsPerHour ?? 4,
    terrain: opts.terrain ?? "Suburbs",
    counts: compiled.counts,
    designDays: compiled.designConditions.map((day) => summarizeDesignDay(day, reportValue)),
    solverProvenance: inspectSolverProvenance(model),
  };

  return {
    assemblies,
    byOrientation,
    surfaces: surfaceDetails,
    totals,
    spaceAssumptions,
    simulationBasis,
    warnings: [...new Set([...reportWarnings, ...compiled.warnings])],
    compiled,
  };
}
