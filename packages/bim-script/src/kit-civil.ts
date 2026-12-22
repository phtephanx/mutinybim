import { type Command, type ViewElement, type ViewProps } from "@permitzip/bim-kernel";
import { type RunResult } from "@permitzip/bim-calc";
import { measure, measureIn, type Measure } from "@permitzip/bim-units";
import { ScriptRunError, type ScriptContext } from "./context";
import { building, equipment, type PlacedPart, type PlanPoint, type WallMountSpec } from "./kit-building";
import { documents } from "./kit-documents";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";
import { levelOf } from "./levels";
import { onWorking } from "./working";

/**
 * `civil`: site engineering, grading authoring, earthwork, hydrology,
 * FHWA HEC-22 storm hydraulics, inlet capacity, and detention routing helpers.
 *
 * Keeps `@permitzip/bim-script` strictly free of direct pack imports by issuing
 * registered Civil pack commands (`civil.import_landxml_surfaces`,
 * `civil.create_feature_line`, `civil.build_grading_surface`), calcs
 * (`civil.surface_cut_fill`, `civil.earthwork_balance`,
 * `civil.time_of_concentration`, `civil.hec22_hgl`, `civil.inlet_capacity`,
 * `civil.detention_routing`), reads (`civil.storm_network`,
 * `civil.grading_surfaces`, `civil.site_diagnostics`, `civil.storm_hydraulics`,
 * `civil.grading_diagnostics`), and sheet charts (`civil.inlet_capacity_curve`).
 */

function lengthMm(value: Measure | number, what: string): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new ScriptRunError(`${what} must be a finite number.`);
    return Math.round(value * 1000) / 1000;
  }
  if (value.kind !== "length") throw new ScriptRunError(`${what} must be a length measure, got ${value.kind}.`);
  return Math.round(measureIn(value, "mm") * 1000) / 1000;
}

function lengthFt(value: Measure | number, what: string): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new ScriptRunError(`${what} must be a finite number.`);
    return value;
  }
  if (value.kind !== "length") throw new ScriptRunError(`${what} must be a length measure, got ${value.kind}.`);
  return measureIn(value, "ft");
}

function lengthIn(value: Measure | number, what: string): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new ScriptRunError(`${what} must be a finite number.`);
    return value;
  }
  if (value.kind !== "length") throw new ScriptRunError(`${what} must be a length measure, got ${value.kind}.`);
  return measureIn(value, "in");
}

function areaAcres(value: Measure | number, what: string): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new ScriptRunError(`${what} must be a finite number.`);
    return value;
  }
  if (value.kind !== "area") throw new ScriptRunError(`${what} must be an area measure, got ${value.kind}.`);
  return measureIn(value, "acre");
}

function slugId(prefix: string, name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `${prefix}-${slug || "item"}`;
}

export type CivilFeatureLineRole =
  | "building_pad"
  | "curb_top"
  | "curb_bottom"
  | "gutter"
  | "sidewalk"
  | "swale"
  | "retaining_wall_top"
  | "retaining_wall_bottom"
  | "daylight"
  | "breakline"
  | "ada_route"
  | "ada_stall"
  | "ada_ramp"
  | "parcel_boundary"
  | "setback_line"
  | "easement_line"
  | "silt_fence"
  | "super_silt_fence"
  | "diversion_dike"
  | "swept_path"
  | "fire_lane"
  | "parking_striping"
  | "site_fence";

export type CivilSiteZonePurpose =
  | "civil.parcel"
  | "civil.setback"
  | "civil.easement"
  | "civil.parking_bay"
  | "civil.pavement_area"
  | "civil.sidewalk"
  | "civil.open_space"
  | "civil.esc_lod"
  | "civil.esc_stockpile"
  | "civil.esc_seeding_zone"
  | "civil.landscape_bed";

export interface CivilSiteZoneSpec {
  readonly id?: string;
  readonly name: string;
  readonly purpose: CivilSiteZonePurpose;
  readonly level?: string;
  readonly outline: readonly { readonly x: Measure | number; readonly y: Measure | number }[];
  readonly stageId?: string;
  readonly values?: Readonly<Record<string, string | number | boolean>>;
}

export interface CivilSiteStatisticsSpec {
  readonly maxFar?: number;
  readonly maxImperviousPct?: number;
  readonly minOpenSpacePct?: number;
  readonly parkingRatioPer1000Sf?: number;
  readonly requiredLoadingSpaces?: number;
  readonly iteLandUseCode?: string;
}

export interface CivilEscTakeoffSpec {
  readonly stageId?: string;
  readonly inletProtectionRadiusFt?: number;
  readonly perimeterThresholdSqFt?: number;
}

/** The built-in planting parts (`builtin:civil-…@1`): four palms and three shrubs. */
export type CivilPlantSpecies = "royal_palm" | "sabal_palm" | "foxtail_palm" | "date_palm" | "clipped_hedge" | "ornamental_grass" | "tropical_shrub";
/** The built-in amenity parts: pool furniture, shade and fire. */
export type CivilAmenityItem = "chaise_lounge" | "market_umbrella" | "cabana" | "fire_pit";
/** The built-in dusk lights: emissive accents, not photometric luminaires. */
export type CivilSiteLightItem = "uplight_2700k" | "uplight_3000k" | "string_lights" | "pool_light";

/** Where a site part goes: its level (default "Level 1"), plan point, turn, and optionally the slab or deck it stands on. */
export interface CivilSitePlacement {
  readonly level?: string;
  readonly at: PlanPoint;
  readonly rotationDeg?: number;
  readonly onSlab?: string;
  readonly mark?: string;
  readonly id?: string;
}

export interface CivilPlantSpec extends CivilSitePlacement {
  readonly species: CivilPlantSpecies;
  /** Palms: clear trunk height (royal default 20 ft, sabal and date 15 ft, foxtail 12 ft). */
  readonly trunkHeight?: Measure;
  /** Palms: frond length. */
  readonly frondLength?: Measure;
  /** Shrubs and the hedge: plant height. */
  readonly plantHeight?: Measure;
  /** Hedge: run length and width. */
  readonly length?: Measure;
  readonly width?: Measure;
}

export interface CivilAmenitySpec extends CivilSitePlacement {
  readonly item: CivilAmenityItem;
  /** Market umbrella: open (default) or furled. */
  readonly open?: boolean;
}

export interface CivilScaleFigureSpec extends CivilSitePlacement {
  readonly pose: "standing" | "seated";
}

export interface CivilSiteLightSpec extends Omit<CivilSitePlacement, "at"> {
  readonly item: CivilSiteLightItem;
  /** Plan point; a pool light may give `onWall` instead. */
  readonly at?: PlanPoint;
  /** Pool light: the pool wall it mounts on (`{ wall, along, toward }` or "nearest"). */
  readonly onWall?: WallMountSpec | "nearest";
  /** Mounting height above the level: a pool light's centre (negative: below the deck). */
  readonly height?: Measure;
  /** String lights: span between supports, wire height and mid-span sag. */
  readonly span?: Measure;
  readonly hangHeight?: Measure;
  readonly sag?: Measure;
}

export interface CivilGroundcoverSpec {
  readonly level?: string;
  /** Outline of the planted area. */
  readonly points: readonly PlanPoint[];
  readonly holes?: readonly (readonly PlanPoint[])[];
  /** Planted height above the level (default 6 in.). */
  readonly depth?: Measure;
  /** Height of its top above the level, when the bed is raised or sunk (default its depth: it sits on the level). */
  readonly top?: Measure;
  /** What is planted, written on its mark (`"GC · Asiatic jasmine"`). */
  readonly species?: string;
  readonly mark?: string;
  readonly id?: string;
}

const SITE_PLACEMENT_KEYS = { level: true, at: true, rotationDeg: true, onSlab: true, mark: true, id: true } as const;
const PLANT_OPTIONS = knownOptionKeys<CivilPlantSpec>({ ...SITE_PLACEMENT_KEYS, species: true, trunkHeight: true, frondLength: true, plantHeight: true, length: true, width: true });
const AMENITY_OPTIONS = knownOptionKeys<CivilAmenitySpec>({ ...SITE_PLACEMENT_KEYS, item: true, open: true });
const FIGURE_OPTIONS = knownOptionKeys<CivilScaleFigureSpec>({ ...SITE_PLACEMENT_KEYS, pose: true });
const LIGHT_OPTIONS = knownOptionKeys<CivilSiteLightSpec>({ ...SITE_PLACEMENT_KEYS, item: true, onWall: true, height: true, span: true, hangHeight: true, sag: true });
const GROUNDCOVER_OPTIONS = knownOptionKeys<CivilGroundcoverSpec>({ level: true, points: true, holes: true, depth: true, top: true, species: true, mark: true, id: true });

/** The Civil add-on's landscape library ids (`landscape-library.ts`). Stored in models: never renamed. */
const SITE_PART_TYPE: Readonly<Record<CivilPlantSpecies | CivilAmenityItem | CivilSiteLightItem | "standing_figure" | "seated_figure", string>> = {
  royal_palm: "builtin:civil-royal-palm@1",
  sabal_palm: "builtin:civil-sabal-palm@1",
  foxtail_palm: "builtin:civil-foxtail-palm@1",
  date_palm: "builtin:civil-date-palm@1",
  clipped_hedge: "builtin:civil-clipped-hedge@1",
  ornamental_grass: "builtin:civil-ornamental-grass@1",
  tropical_shrub: "builtin:civil-tropical-shrub@1",
  chaise_lounge: "builtin:civil-chaise-lounge@1",
  market_umbrella: "builtin:civil-market-umbrella@1",
  cabana: "builtin:civil-cabana@1",
  fire_pit: "builtin:civil-fire-pit@1",
  standing_figure: "builtin:civil-scale-figure-standing@1",
  seated_figure: "builtin:civil-scale-figure-seated@1",
  uplight_2700k: "builtin:civil-uplight-2700k@1",
  uplight_3000k: "builtin:civil-uplight-3000k@1",
  string_lights: "builtin:civil-string-lights@1",
  pool_light: "builtin:civil-pool-light@1",
};

function siteType(helper: string, what: string, key: string, allowed: readonly string[]): string {
  if (!allowed.includes(key)) throw new ScriptRunError(`${helper}: ${what} "${String(key)}" isn't one of ${allowed.join(", ")}.`);
  return SITE_PART_TYPE[key as keyof typeof SITE_PART_TYPE];
}

function placeSitePart(ctx: ScriptContext, type: string, spec: Omit<CivilSitePlacement, "at"> & { readonly at?: PlanPoint; readonly onWall?: WallMountSpec | "nearest"; readonly height?: Measure }, values: Record<string, number | boolean>): PlacedPart {
  return equipment.place(ctx, {
    level: spec.level ?? "Level 1",
    type,
    ...(spec.at ? { at: spec.at } : {}),
    ...(spec.rotationDeg !== undefined ? { rotationDeg: spec.rotationDeg } : {}),
    ...(spec.onSlab ? { onSlab: spec.onSlab } : {}),
    ...(spec.onWall ? { onWall: spec.onWall } : {}),
    ...(spec.height ? { height: spec.height } : {}),
    ...(spec.mark ? { mark: spec.mark } : {}),
    ...(spec.id ? { id: spec.id } : {}),
    ...(Object.keys(values).length > 0 ? { values } : {}),
  });
}

function sizeValues(helper: string, pairs: readonly (readonly [string, Measure | undefined, string])[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [param, value, label] of pairs) if (value !== undefined) out[param] = lengthMm(value, `${helper} ${label}`);
  return out;
}

export interface CivilLandscapeSpec {
  readonly minInteriorPct?: number;
  readonly peripheralTreeSpacingFt?: number;
}

/** Only supplied vehicle or project limits are checked. */
export interface CivilSweptPathLimits {
  readonly groundClearanceMm?: number;
  readonly approachAngleDeg?: number;
  readonly departureAngleDeg?: number;
  readonly maxGradePct?: number;
  readonly maxCrossSlopePct?: number;
}
export interface CivilSweptPathTerrain extends CivilSweptPathLimits {
  readonly surfaceId: string;
}
/** Custom read-time vehicle dimensions in feet, steering angle in degrees.
 * Width and wheelbase: 0.1–100 ft. Overhangs: 0–100 ft. Steer: 3–80° inclusive.
 * Trailer kingpin offset is signed (positive forward), ±100 ft. */
export interface CivilDesignVehicleSpec extends CivilSweptPathLimits {
  readonly id: string;
  readonly name: string;
  readonly widthFt: number;
  readonly wheelbaseFt: number;
  readonly frontOverhangFt: number;
  readonly rearOverhangFt: number;
  readonly maxSteerAngleDeg: number;
  readonly trailer?: {
    readonly kingpinOffsetFt: number;
    readonly wheelbaseFt: number;
    readonly frontOverhangFt: number;
    readonly rearOverhangFt: number;
    readonly widthFt: number;
  };
}
export interface CivilSweptPathSpec {
  readonly terrain?: CivilSweptPathTerrain;
  readonly vehicle?: "fire_apparatus" | "su_30" | "refuse_truck" | "wb_50" | "wb_67" | CivilDesignVehicleSpec;
  readonly featureLineId?: string;
  readonly centerlineFt?: readonly { readonly xFt: number; readonly yFt: number }[];
  readonly clearanceBufferFt?: number;
  readonly stepFt?: number;
}

export interface CivilSiteComplianceSpec {
  readonly stageId?: string;
  readonly iteLandUseCode?: string;
}

export interface CivilImportLandXmlSpec {
  readonly landXml: string;
  readonly level?: string;
  readonly roles?: Readonly<Record<string, "existing" | "proposed" | "unassigned">>;
}

export interface CivilFeatureLineVertexSpec {
  readonly x: Measure | number;
  readonly y: Measure | number;
  readonly elevation?: Measure | number;
  readonly gradePctFromPrev?: number;
  readonly relativeToSurfaceId?: string;
  readonly offset?: Measure | number;
  readonly label?: string;
}

export interface CivilFeatureLineSpec {
  /** Persist the terrain check for a swept_path line. */
  readonly sweptPathTerrain?: CivilSweptPathTerrain;
  readonly id?: string;
  readonly name: string;
  readonly role: CivilFeatureLineRole;
  readonly closed?: boolean;
  readonly vertices: readonly CivilFeatureLineVertexSpec[];
  readonly site?: string;
  readonly priority?: number;
  readonly crossSlopePct?: number;
  readonly parentFeatureLineId?: string;
  readonly targetSurfaceId?: string;
  readonly stageId?: string;
  readonly level?: string;
}

export interface CivilZoningRequirementsSpec {
  readonly parcelNumber?: string;
  readonly zoningDistrict?: string;
  readonly deedRef?: string;
  readonly maxFar?: number;
  readonly maxImperviousPct?: number;
  readonly minOpenSpacePct?: number;
  readonly iteLandUseCode?: string;
  readonly parkingRatioPer1000Sf?: number;
  readonly requiredLoadingSpaces?: number;
  readonly frontSetback?: Measure | number;
  readonly sideSetback?: Measure | number;
  readonly rearSetback?: Measure | number;
}

export interface CivilTerrainWallContactSpec {
  readonly id: string;
  readonly wallId: string;
  readonly wallSide: "left" | "right";
  readonly terrainId: string;
  /** The two plan points that end the stretch. It runs between where they fall on the wall. */
  readonly from: PlanPoint;
  readonly to: PlanPoint;
  readonly gradeLineId?: string;
}

export interface CivilGradingSpotSpec {
  readonly id?: string;
  readonly x: Measure | number;
  readonly y: Measure | number;
  readonly elevation: Measure | number;
  readonly priority?: number;
}

export interface CivilSpotElevationSpec {
  readonly id: string;
  /** Finished grade, meet existing, or top of curb. */
  readonly role: "grade" | "meet" | "top_of_curb";
  readonly x: Measure | number;
  readonly y: Measure | number;
  /** Model elevation; the plan prints it on the site's vertical datum. */
  readonly elevation: Measure | number;
  /** Where the elevation came from. */
  readonly basis: "survey" | "design";
  /** Printed code. Absent: FG, ME or TC by role. */
  readonly label?: string;
  readonly level?: string;
}

export interface CivilBuildGradingSurfaceSpec {
  readonly id?: string;
  readonly name: string;
  readonly role?: "existing" | "proposed" | "unassigned";
  readonly linearUnit?: "ft" | "m" | "mm" | "in";
  readonly featureLineIds?: readonly string[];
  readonly spotPoints?: readonly CivilGradingSpotSpec[];
  /** Spot elevations placed with `civil.spotElevation`; each becomes a TIN vertex. */
  readonly spotElevationIds?: readonly string[];
  readonly padExclusions?: readonly (readonly { readonly x: Measure | number; readonly y: Measure | number }[])[];
  readonly outerBoundary?: readonly { readonly x: Measure | number; readonly y: Measure | number }[];
  readonly hideBoundaries?: readonly (readonly { readonly x: Measure | number; readonly y: Measure | number }[])[];
  readonly compositeBaseSurfaceId?: string;
  readonly level?: string;
}

export interface CivilEarthworkSpec {
  readonly existingId: string;
  readonly proposedId: string;
  readonly topsoilDepth?: Measure | number;
  readonly cutShrinkFactor?: number;
  readonly fillSwellFactor?: number;
  readonly strata?: readonly {
    readonly id?: string;
    readonly name: string;
    readonly depth: Measure | number;
    readonly outline: readonly { readonly x: Measure | number; readonly y: Measure | number }[];
  }[];
  readonly zones?: readonly {
    readonly id: string;
    readonly name: string;
    readonly phase?: string;
    readonly outline: readonly { readonly x: Measure | number; readonly y: Measure | number }[];
  }[];
}

export interface CivilTimeOfConcentrationSpec {
  readonly method: "kirpich" | "tr55";
  readonly length?: Measure | number;
  readonly slopeFtPerFt?: number;
  readonly segments?: readonly Record<string, unknown>[];
  readonly minInletTimeMin?: number;
  readonly returnPeriodYr?: number;
  readonly subareas?: readonly Record<string, unknown>[];
}

export interface CivilStormHydraulicsSpec {
  readonly returnPeriodYr?: number;
  readonly useIdf?: boolean;
  readonly tailwaterElev?: Measure | number;
  readonly minFreeboard?: Measure | number;
}

export interface CivilHec22SegmentSpec {
  readonly id?: string;
  readonly from: string;
  readonly to: string;
  readonly diameter: Measure | number;
  readonly flowCfs: number;
  readonly length: Measure | number;
  readonly invUpper: Measure | number;
  readonly invLower: Measure | number;
  readonly manningN?: number;
  readonly rimElev?: Measure | number;
  readonly deflectionDeg?: number;
  readonly accessHoleDiam?: Measure | number;
}

export interface CivilHec22Spec {
  readonly segments: readonly CivilHec22SegmentSpec[];
  readonly tailwaterElev?: Measure | number;
  readonly benching?: "flat" | "depressed" | "half" | "full";
  readonly minFreeboard?: Measure | number;
}

export interface CivilInletCapacitySpec {
  readonly placement: "sag" | "on_grade";
  readonly inletType: "grate" | "curb" | "combo";
  readonly flowCfs: number;
  readonly longitudinalSlope?: number;
  readonly crossSlope?: number;
  readonly gutterManningN?: number;
  readonly maxSpread?: Measure | number;
  readonly cloggingFactor?: number;
  readonly grateWidth?: Measure | number;
  readonly grateLength?: Measure | number;
  readonly openAreaFt2?: number;
  readonly perimeter?: Measure | number;
  readonly curbLength?: Measure | number;
  readonly curbHeight?: Measure | number;
  readonly head?: Measure | number;
}

export interface CivilDetentionRoutingSpec {
  readonly area: Measure | number;
  readonly rainfallIn: number;
  readonly curveNumber: number;
  readonly tcMin: number;
  readonly dtMin?: number;
  readonly basin: Record<string, unknown>;
  readonly outlets: readonly Record<string, unknown>[];
}

export interface CivilInletChartBoxSpec {
  readonly x: Measure;
  readonly y: Measure;
  readonly width: Measure;
  readonly height: Measure;
}

export interface CivilInletChartOptions {
  readonly id?: string;
  readonly title?: string;
  readonly curveId?: string;
  readonly autoZoom?: boolean;
  readonly maxHeadFt?: number;
  readonly maxFlowCfs?: number;
  readonly designHeadFt?: number;
  readonly designFlowCfs?: number;
}

export interface CivilFireFlowSpec {
  readonly areaFt2: number;
  readonly constructionType?: "IA" | "IB" | "IIA" | "IIB" | "IIIA" | "IIIB" | "IV" | "VA" | "VB";
  readonly constructionFactor?: number;
  readonly sprinklerReductionPct?: number;
  readonly minFireFlowGpm?: number;
}

export interface CivilUtilityDemandUseSpec {
  readonly label?: string;
  readonly useType:
    | "office"
    | "warehouse"
    | "retail"
    | "restaurant"
    | "assembly"
    | "school"
    | "hotel"
    | "medical"
    | "residential"
    | "industrial";
  readonly areaFt2: number;
  readonly occupancyCount?: number;
  readonly rateGpdPerUnit?: number;
  readonly sanitaryReturnFraction?: number;
}

export interface CivilUtilityDemandSpec {
  readonly uses?: readonly CivilUtilityDemandUseSpec[];
  readonly readModelSpaces?: boolean;
  readonly defaultModelUseType?: CivilUtilityDemandUseSpec["useType"];
  readonly waterPeakDayFactor?: number;
  readonly waterPeakHourFactor?: number;
  readonly sanitaryPeakingFactor?: number;
}

export interface CivilPressureHydraulicsSpec {
  readonly length: Measure | number;
  readonly diameter: Measure | number;
  readonly flowGpm: number;
  readonly hazenWilliamsC?: number;
  readonly material?: string;
  readonly inletPressurePsi?: number;
  readonly elevationChange?: Measure | number;
  readonly fitting?: "dead_end" | "tee" | "bend_90" | "bend_45" | "bend_22_5" | "bend_11_25";
  readonly testPressurePsi?: number;
  readonly soilBearingPsf?: number;
  readonly safetyFactor?: number;
  readonly coverDepth?: Measure | number;
  readonly soilUnitWeightPcf?: number;
  readonly soilFrictionAngleDeg?: number;
}

export interface CivilSanitaryHydraulicsSpec {
  readonly diameter: Measure | number;
  readonly slopePct: number;
  readonly peakFlowGpm?: number;
  readonly peakFlowCfs?: number;
  readonly manningN?: number;
  readonly material?: string;
  readonly pipeRole?: "main" | "lateral";
}

export interface CivilSiteUtilitiesSpec {
  readonly surfaceId?: string;
  readonly waterCover?: Measure | number;
  readonly sewerCover?: Measure | number;
  readonly stormCover?: Measure | number;
  readonly dryCover?: Measure | number;
  readonly minHorizontalSep?: Measure | number;
  readonly minVerticalSep?: Measure | number;
}

export interface CivilImportLandXmlPipeNetworksSpec {
  readonly landXml: string;
  readonly level?: string;
  readonly idPrefix?: string;
  readonly includeAlignments?: boolean;
}

export interface CivilExportLandXmlSpec {
  readonly linearUnit?: "foot" | "meter";
  readonly includeSurfaces?: boolean;
  readonly includeAlignments?: boolean;
  readonly projectName?: string;
}

/** The civil plan graphics a floor/site plan draws (`view.props.civilSite`), as `civil.setSitePlanGraphics` sets them. */
export const CIVIL_SITE_PLAN_MODES = ["off", "site_plan", "grading", "esc", "landscaping", "utilities", "photometrics"] as const;
export type CivilSitePlanMode = (typeof CIVIL_SITE_PLAN_MODES)[number];

export interface CivilSitePlanGraphicsSpec {
  /**
   * What the plan draws: `"site_plan"` (C-100 parcel bearings, setbacks, easements, parking striping, swept path),
   * `"grading"` (contours, FFE and elevation datum note), `"esc"`, `"landscaping"`, `"utilities"`,
   * `"photometrics"` (halftoned civil context), or `"off"`. Absent: keeps the view's current mode.
   */
  readonly mode?: CivilSitePlanMode;
  /** Mask the building interior with a white fill and bold footprint, titled with the selected finished floor when given. Default true. */
  readonly maskBuildingInterior?: boolean;
  /** Draw parcel boundary bearing/distance labels (`L1..Ln`) on the plan (site_plan). Default true. */
  readonly showMetesAndBounds?: boolean;
  /** Draw 9'×18' parking stall striping and ADA aisles in parking bays (site_plan). Default true. */
  readonly showParkingStriping?: boolean;
  /** Show swept paths by default on site plans. On grading plans, opt in to saved terrain checks. */
  readonly showSweptPath?: boolean;
  /** E&SC: show only this construction stage's BMPs (`construction_stage` id). */
  readonly escStageId?: string;
  /** Draw the compact legend (and, on grading, the elevation datum note). Default true. */
  readonly showLegend?: boolean;
  /**
   * `"datum"`: contours, spot grades and FFE print in the site's vertical datum (`building.setSiteCrs`
   * `verticalDatum` + `projectBaseElevation`), e.g. `FFE 115.00' NAVD88`. `"project"` (default): project elevations.
   */
  readonly elevations?: "datum" | "project";
  /** Flat slab whose top is the finished floor. Omit to keep the current selection or pass null to clear it. */
  readonly finishedFloorSlabId?: string | null;
}

const CIVIL_SITE_PLAN_KEYS = ["mode", "maskBuildingInterior", "showMetesAndBounds", "showParkingStriping", "showSweptPath", "escStageId", "showLegend", "elevations", "finishedFloorSlabId"] as const;

/** A hash of the exact native record visible to this script. It does not sign it or assert authorship. */
export interface CivilSiteEvidencePin { readonly id: string; readonly sha256: string }

type SiteRuleBasis = { readonly id: string; readonly basis: string };
export type CivilSiteConstraint = SiteRuleBasis & (
  | { readonly kind: "elevation"; readonly surface: CivilSiteEvidencePin; readonly at: { readonly x: Measure; readonly y: Measure }; readonly minimum: Measure; readonly maximum: Measure }
  | { readonly kind: "parcel_footprint"; readonly parcel: CivilSiteEvidencePin; readonly footprint: CivilSiteEvidencePin }
  | { readonly kind: "phase_footprint"; readonly parcel: CivilSiteEvidencePin; readonly footprint: CivilSiteEvidencePin; readonly limit: CivilSiteEvidencePin; readonly stage: CivilSiteEvidencePin }
  | { readonly kind: "access_grade"; readonly line: CivilSiteEvidencePin; readonly maxGradePct: number; readonly maxCrossSlopePct: number }
  | { readonly kind: "drainage_grade"; readonly line: CivilSiteEvidencePin; readonly minFallPct: number }
  | { readonly kind: "sampled_utility_cover"; readonly surface: CivilSiteEvidencePin; readonly segment: CivilSiteEvidencePin; readonly level: CivilSiteEvidencePin; readonly system: CivilSiteEvidencePin; readonly minimum: Measure; readonly step: Measure }
  | { readonly kind: "external_evidence"; readonly role: "foundation_ground_and_reactions" | "roof_loads_and_clearance" | "utility_owner_approval"; readonly reference: string }
);

export interface CivilSiteConstraintsSpec {
  readonly site: CivilSiteEvidencePin;
  readonly datum: string;
  readonly rules: readonly CivilSiteConstraint[];
}

export interface CivilSiteConstraintsReport {
  readonly schema: "civil-site-constraints/1";
  readonly modelId: string;
  readonly revision: number;
  readonly site: CivilSiteEvidencePin;
  readonly datum: string;
  readonly rows: readonly {
    readonly criterion: SiteRuleBasis & { readonly kind: CivilSiteConstraint["kind"] };
    readonly status: "meets" | "does_not_meet" | "unresolved";
    readonly message: string;
    readonly measurements?: Readonly<Record<string, number>>;
  }[];
  readonly counts: { readonly meets: number; readonly doesNotMeet: number; readonly unresolved: number };
  /** Canonical checksum of the report without this field, not a signature or approval. */
  readonly sha256: string;
}

function evidenceLength(value: Measure, what: string): number {
  if (value?.kind !== "length") throw new ScriptRunError(what + " must be a length measure.");
  return measureIn(value, "mm");
}

function siteConstraintIn(rule: CivilSiteConstraint) {
  switch (rule.kind) {
    case "elevation": {
      const { at, minimum, maximum, ...basis } = rule;
      return { ...basis, xMm: evidenceLength(at.x, "Model X"), yMm: evidenceLength(at.y, "Model Y"),
        minMm: evidenceLength(minimum, "Minimum shared elevation"), maxMm: evidenceLength(maximum, "Maximum shared elevation") };
    }
    case "sampled_utility_cover": {
      const { minimum, step, ...basis } = rule;
      return { ...basis, minimumMm: evidenceLength(minimum, "Minimum pipe cover"), stepMm: evidenceLength(step, "Cover sample step") };
    }
    default:
      return rule;
  }
}

export const civil = {
  /** Imports LandXML 1.2 TIN surfaces into the model as `civil.grading_surface` elements. */
  importLandXml(ctx: ScriptContext, spec: CivilImportLandXmlSpec): void {
    const levelId = spec.level !== undefined ? levelOf(ctx, spec.level) : undefined;
    ctx.edit({
      type: "civil.import_landxml_surfaces",
      landXml: spec.landXml,
      ...(levelId !== undefined ? { levelId } : {}),
      ...(spec.roles !== undefined ? { roles: spec.roles } : {}),
    } as unknown as Command);
  },

  /** Authors a 3D grading feature line (`civil.feature_line`) with elevation, grade-from-previous, or surface-relative vertices; returns its element id. */
  featureLine(ctx: ScriptContext, spec: CivilFeatureLineSpec): string {
    const id = spec.id ?? slugId("fl", spec.name);
    const levelId = spec.level !== undefined ? levelOf(ctx, spec.level) : undefined;
    const vertices = spec.vertices.map((v, i) => ({
      xMm: lengthMm(v.x, `Feature line ${spec.name} vertex ${i + 1} x`),
      yMm: lengthMm(v.y, `Feature line ${spec.name} vertex ${i + 1} y`),
      ...(v.elevation !== undefined ? { elevationMm: lengthMm(v.elevation, `Feature line ${spec.name} vertex ${i + 1} elevation`) } : {}),
      ...(v.gradePctFromPrev !== undefined ? { gradePctFromPrev: v.gradePctFromPrev } : {}),
      ...(v.relativeToSurfaceId !== undefined ? { relativeToSurfaceId: v.relativeToSurfaceId } : {}),
      ...(v.offset !== undefined ? { offsetMm: lengthMm(v.offset, `Feature line ${spec.name} vertex ${i + 1} offset`) } : {}),
      ...(v.label !== undefined ? { label: v.label } : {}),
    }));
    ctx.edit({
      type: "civil.create_feature_line",
      id,
      name: spec.name,
      role: spec.role,
      ...(spec.closed !== undefined ? { closed: spec.closed } : {}),
      vertices,
      ...(spec.site !== undefined ? { site: spec.site } : {}),
      ...(spec.priority !== undefined ? { priority: spec.priority } : {}),
      ...(spec.crossSlopePct !== undefined ? { crossSlopePct: spec.crossSlopePct } : {}),
      ...(spec.parentFeatureLineId !== undefined ? { parentFeatureLineId: spec.parentFeatureLineId } : {}),
      ...(spec.sweptPathTerrain !== undefined ? { sweptPathTerrain: spec.sweptPathTerrain } : {}),
      ...(spec.targetSurfaceId !== undefined ? { targetSurfaceId: spec.targetSurfaceId } : {}),
      ...(spec.stageId !== undefined ? { stageId: spec.stageId } : {}),
      ...(levelId !== undefined ? { levelId } : {}),
    } as unknown as Command);
    return id;
  },

  /** Places a spot elevation (`civil.spot_elevation`): a grade, meet or top-of-curb point a TIN can take as a vertex; returns its id. */
  spotElevation(ctx: ScriptContext, spec: CivilSpotElevationSpec): string {
    const id = spec.id.trim();
    const levelId = spec.level !== undefined ? levelOf(ctx, spec.level) : undefined;
    ctx.edit({
      type: "civil.create_spot_elevation",
      id,
      role: spec.role,
      xMm: lengthMm(spec.x, `Spot elevation ${id} x`),
      yMm: lengthMm(spec.y, `Spot elevation ${id} y`),
      elevationMm: lengthMm(spec.elevation, `Spot elevation ${id} elevation`),
      basis: spec.basis,
      ...(spec.label !== undefined ? { label: spec.label } : {}),
      ...(levelId !== undefined ? { levelId } : {}),
    } as unknown as Command);
    return id;
  },

  /** Names the terrain expected at one face of a wall, between two plan points along it. */
  terrainWallContact(ctx: ScriptContext, spec: CivilTerrainWallContactSpec): string {
    const id = spec.id.trim();
    const point = (at: PlanPoint, what: string) => ({ xMm: lengthMm(at.x, `${what} x`), yMm: lengthMm(at.y, `${what} y`) });
    ctx.edit({
      type: "civil.create_terrain_wall_contact",
      id, wallId: spec.wallId, wallSide: spec.wallSide, terrainId: spec.terrainId,
      from: point(spec.from, "Wall contact start"), to: point(spec.to, "Wall contact end"),
      ...(spec.gradeLineId !== undefined ? { gradeLineId: spec.gradeLineId } : {}),
    } as unknown as Command);
    return id;
  },

  /** Reads the contact and optional design-height findings for one declared stretch. */
  terrainWallFindings(ctx: ScriptContext, id: string, tolerance: Measure): unknown {
    return ctx.read("civil.terrain_wall_findings", { id, toleranceMm: lengthMm(tolerance, "Wall contact tolerance") });
  },

  /** Triangulates feature lines and spot elevations into a Constrained Delaunay TIN (`civil.grading_surface`) with optional pad exclusions and surface compositing; returns its element id. An existing-ground surface (`role: "existing"`) is created in the first phase. */
  buildGradingSurface(ctx: ScriptContext, spec: CivilBuildGradingSurfaceSpec): string {
    const id = spec.id ?? slugId("gs", spec.name);
    const levelId = spec.level !== undefined ? levelOf(ctx, spec.level) : undefined;
    const mapPoly = (pts: readonly { readonly x: Measure | number; readonly y: Measure | number }[], label: string) =>
      pts.map((p, i) => ({ x: lengthMm(p.x, `${label} vertex ${i + 1} x`), y: lengthMm(p.y, `${label} vertex ${i + 1} y`) }));
    ctx.edit({
      type: "civil.build_grading_surface",
      id,
      name: spec.name,
      ...(spec.role !== undefined ? { role: spec.role } : {}),
      ...(spec.linearUnit !== undefined ? { linearUnit: spec.linearUnit } : {}),
      ...(spec.featureLineIds !== undefined ? { featureLineIds: [...spec.featureLineIds] } : {}),
      ...(spec.spotPoints !== undefined
        ? {
            spotPoints: spec.spotPoints.map((p, i) => ({
              ...(p.id !== undefined ? { id: p.id } : {}),
              xMm: lengthMm(p.x, `Spot point ${i + 1} x`),
              yMm: lengthMm(p.y, `Spot point ${i + 1} y`),
              elevationMm: lengthMm(p.elevation, `Spot point ${i + 1} elevation`),
              ...(p.priority !== undefined ? { priority: p.priority } : {}),
            })),
          }
        : {}),
      ...(spec.spotElevationIds !== undefined ? { spotElevationIds: [...spec.spotElevationIds] } : {}),
      ...(spec.padExclusions !== undefined ? { padExclusions: spec.padExclusions.map((poly, i) => mapPoly(poly, `Pad exclusion ${i + 1}`)) } : {}),
      ...(spec.outerBoundary !== undefined ? { outerBoundary: mapPoly(spec.outerBoundary, "Outer boundary") } : {}),
      ...(spec.hideBoundaries !== undefined ? { hideBoundaries: spec.hideBoundaries.map((poly, i) => mapPoly(poly, `Hide boundary ${i + 1}`)) } : {}),
      ...(spec.compositeBaseSurfaceId !== undefined ? { compositeBaseSurfaceId: spec.compositeBaseSurfaceId } : {}),
      ...(levelId !== undefined ? { levelId } : {}),
    } as unknown as Command);
    return id;
  },

  /** Computes prismoidal cut/fill earthwork balance (`civil.earthwork_balance`) with optional topsoil strip, shrink/swell factors, subgrade strata, and phase/zone breakdowns. */
  earthwork(ctx: ScriptContext, spec: CivilEarthworkSpec): RunResult {
    const inputs: Record<string, unknown> = {
      existingId: spec.existingId,
      proposedId: spec.proposedId,
      ...(spec.topsoilDepth !== undefined ? { topsoil_depth_in: lengthIn(spec.topsoilDepth, "Topsoil depth") } : {}),
      ...(spec.cutShrinkFactor !== undefined ? { cut_shrink_factor: spec.cutShrinkFactor } : {}),
      ...(spec.fillSwellFactor !== undefined ? { fill_swell_factor: spec.fillSwellFactor } : {}),
      ...(spec.strata !== undefined
        ? {
            strata: spec.strata.map((s) => ({
              ...(s.id !== undefined ? { id: s.id } : {}),
              name: s.name,
              depth_in: lengthIn(s.depth, `Stratum ${s.name} depth`),
              outline_mm: s.outline.map((p, i) => ({ x: lengthMm(p.x, `Stratum ${s.name} x ${i + 1}`), y: lengthMm(p.y, `Stratum ${s.name} y ${i + 1}`) })),
            })),
          }
        : {}),
      ...(spec.zones !== undefined
        ? {
            zones: spec.zones.map((z) => ({
              id: z.id,
              name: z.name,
              ...(z.phase !== undefined ? { phase: z.phase } : {}),
              outline_mm: z.outline.map((p, i) => ({ x: lengthMm(p.x, `Zone ${z.name} x ${i + 1}`), y: lengthMm(p.y, `Zone ${z.name} y ${i + 1}`) })),
            })),
          }
        : {}),
    };
    return ctx.calc({ calc: "civil.earthwork_balance", inputs });
  },

  /**
   * Reads feature lines, live grading spot/slope annotations (count, `spot_labels`, `elevation_datum`), and
   * grading/ADA compliance findings (`civil.grading_diagnostics`). Request `elevations: "datum"` to read
   * spots in a tied vertical datum. Existing reads use project elevations.
   */
  gradingDiagnostics(ctx: ScriptContext, options: { readonly surfaceId?: string; readonly elevations?: "datum" | "project" } = {}): unknown {
    if (options.elevations !== undefined && options.elevations !== "datum" && options.elevations !== "project") throw new ScriptRunError('civil.gradingDiagnostics: elevations must be "datum" or "project".');
    return ctx.read("civil.grading_diagnostics", options);
  },

  /** Computes catchment Time of Concentration (Kirpich or TR-55), optional IDF intensity lookup, and optional composite runoff coefficient C (`civil.time_of_concentration`). */
  timeOfConcentration(ctx: ScriptContext, spec: CivilTimeOfConcentrationSpec): RunResult {
    const inputs: Record<string, unknown> = {
      method: spec.method,
      ...(spec.length !== undefined ? { length_ft: lengthFt(spec.length, "Flow length") } : {}),
      ...(spec.slopeFtPerFt !== undefined ? { slope_ft_per_ft: spec.slopeFtPerFt } : {}),
      ...(spec.segments !== undefined ? { segments: spec.segments } : {}),
      ...(spec.minInletTimeMin !== undefined ? { min_inlet_time_min: spec.minInletTimeMin } : {}),
      ...(spec.returnPeriodYr !== undefined ? { return_period_yr: spec.returnPeriodYr } : {}),
      ...(spec.subareas !== undefined ? { subareas: spec.subareas } : {}),
    };
    return ctx.calc({ calc: "civil.time_of_concentration", inputs });
  },

  /** Reads live 19-column Rational/IDF pipe capacity and 17-column FHWA HEC-22 HGL/EGL backwater results (`civil.storm_hydraulics`). */
  stormHydraulics(ctx: ScriptContext, options: CivilStormHydraulicsSpec = {}): unknown {
    return ctx.read("civil.storm_hydraulics", {
      ...(options.returnPeriodYr !== undefined ? { returnPeriodYr: options.returnPeriodYr } : {}),
      ...(options.useIdf !== undefined ? { useIdf: options.useIdf } : {}),
      ...(options.tailwaterElev !== undefined ? { tailwaterElevFt: lengthFt(options.tailwaterElev, "Tailwater elevation") } : {}),
      ...(options.minFreeboard !== undefined ? { minFreeboardFt: lengthFt(options.minFreeboard, "Minimum freeboard") } : {}),
    });
  },

  /** Runs a standalone FHWA HEC-22 HGL/EGL backwater calculation across ordered storm pipe segments (`civil.hec22_hgl`). */
  hec22Hgl(ctx: ScriptContext, spec: CivilHec22Spec): RunResult {
    return ctx.calc({
      calc: "civil.hec22_hgl",
      inputs: {
        segments: spec.segments.map((s, i) => ({
          struct_id: s.from,
          diameter_in: lengthIn(s.diameter, `Segment ${i + 1} diameter`),
          flow_cfs: s.flowCfs,
          length_ft: lengthFt(s.length, `Segment ${i + 1} length`),
          inv_upper_ft: lengthFt(s.invUpper, `Segment ${i + 1} upper invert`),
          inv_lower_ft: lengthFt(s.invLower, `Segment ${i + 1} lower invert`),
          ...(s.manningN !== undefined ? { manning_n: s.manningN } : {}),
          ...(s.rimElev !== undefined ? { rim_elev_ft: lengthFt(s.rimElev, `Segment ${i + 1} rim elevation`) } : {}),
          ...(s.deflectionDeg !== undefined ? { deflection_deg: s.deflectionDeg } : {}),
          ...(s.accessHoleDiam !== undefined ? { access_hole_diam_ft: lengthFt(s.accessHoleDiam, `Segment ${i + 1} access hole diameter`) } : {}),
        })),
        ...(spec.tailwaterElev !== undefined ? { tailwater_elev_ft: lengthFt(spec.tailwaterElev, "Tailwater elevation") } : {}),
        ...(spec.benching !== undefined ? { benching: spec.benching } : {}),
        ...(spec.minFreeboard !== undefined ? { min_freeboard_ft: lengthFt(spec.minFreeboard, "Minimum freeboard") } : {}),
      },
    });
  },

  /** Evaluates FHWA HEC-22 grate, curb-opening, or combination inlet capture, bypass, gutter spread, and sag ponding depth (`civil.inlet_capacity`). */
  inletCapacity(ctx: ScriptContext, spec: CivilInletCapacitySpec): RunResult {
    return ctx.calc({
      calc: "civil.inlet_capacity",
      inputs: {
        placement: spec.placement,
        inlet_type: spec.inletType,
        flow_cfs: spec.flowCfs,
        ...(spec.longitudinalSlope !== undefined ? { longitudinal_slope: spec.longitudinalSlope } : {}),
        ...(spec.crossSlope !== undefined ? { cross_slope: spec.crossSlope } : {}),
        ...(spec.gutterManningN !== undefined ? { gutter_manning_n: spec.gutterManningN } : {}),
        ...(spec.maxSpread !== undefined ? { max_spread_ft: lengthFt(spec.maxSpread, "Max spread") } : {}),
        ...(spec.cloggingFactor !== undefined ? { clogging_factor: spec.cloggingFactor } : {}),
        ...(spec.grateWidth !== undefined ? { grate_width_ft: lengthFt(spec.grateWidth, "Grate width") } : {}),
        ...(spec.grateLength !== undefined ? { grate_length_ft: lengthFt(spec.grateLength, "Grate length") } : {}),
        ...(spec.openAreaFt2 !== undefined ? { open_area_ft2: spec.openAreaFt2 } : {}),
        ...(spec.perimeter !== undefined ? { perimeter_ft: lengthFt(spec.perimeter, "Inlet perimeter") } : {}),
        ...(spec.curbLength !== undefined ? { curb_length_ft: lengthFt(spec.curbLength, "Curb opening length") } : {}),
        ...(spec.curbHeight !== undefined ? { curb_height_ft: lengthFt(spec.curbHeight, "Curb opening height") } : {}),
        ...(spec.head !== undefined ? { head_ft: lengthFt(spec.head, "Ponding head") } : {}),
      },
    });
  },

  /** Runs TR-55 CN runoff and Modified Puls detention pond or underground chamber routing (`civil.detention_routing`). */
  detentionRouting(ctx: ScriptContext, spec: CivilDetentionRoutingSpec): RunResult {
    return ctx.calc({
      calc: "civil.detention_routing",
      inputs: {
        area_acres: areaAcres(spec.area, "Drainage area"),
        rainfall_in: spec.rainfallIn,
        curve_number: spec.curveNumber,
        tc_min: spec.tcMin,
        ...(spec.dtMin !== undefined ? { dt_min: spec.dtMin } : {}),
        basin: spec.basin,
        outlets: spec.outlets,
      },
    });
  },

  /** Reads storm network runoff, pipe capacities, and upstream/downstream trace (`civil.storm_network`). */
  stormNetwork(ctx: ScriptContext, options: { readonly elementId?: string } = {}): unknown {
    return ctx.read("civil.storm_network", options);
  },

  /** Reads pipe cover depths and 3D utility crossing clearances (`civil.site_diagnostics`). */
  siteDiagnostics(ctx: ScriptContext, options: { readonly surfaceId?: string } = {}): unknown {
    return ctx.read("civil.site_diagnostics", options);
  },

  /** Capture exact native-record ids and SHA-256 pins in input order. Missing or omitted slice records return null. */
  siteEvidencePins(ctx: ScriptContext, ids: readonly string[]): readonly (CivilSiteEvidencePin | null)[] {
    return ctx.read("civil.site_evidence_pins", ids);
  },

  /** Compare native evidence to exact supplied site criteria. A match is not engineering sign-off. */
  siteConstraints(ctx: ScriptContext, spec: CivilSiteConstraintsSpec): CivilSiteConstraintsReport {
    return ctx.read("civil.site_constraints", { ...spec, rules: spec.rules.map(siteConstraintIn) });
  },

  /** Places the live HEC-22 Inlet Capacity Curve sheet chart (`civil.inlet_capacity_curve`) onto `sheet`. */
  placeInletChart(
    ctx: ScriptContext,
    sheet: string,
    box: CivilInletChartBoxSpec,
    options: CivilInletChartOptions = {},
  ): string {
    const params: Record<string, string | number | boolean> = {};
    if (options.curveId !== undefined) params.curveId = options.curveId;
    if (options.autoZoom !== undefined) params.autoZoom = options.autoZoom;
    if (options.maxHeadFt !== undefined) params.maxHeadFt = options.maxHeadFt;
    if (options.maxFlowCfs !== undefined) params.maxFlowCfs = options.maxFlowCfs;
    if (options.designHeadFt !== undefined) params.designHeadFt = options.designHeadFt;
    if (options.designFlowCfs !== undefined) params.designFlowCfs = options.designFlowCfs;
    return documents.placeChart(ctx, sheet, "civil.inlet_capacity_curve", box, {
      ...(options.id !== undefined ? { id: options.id } : {}),
      ...(options.title !== undefined ? { title: options.title } : {}),
      ...(Object.keys(params).length > 0 ? { params } : {}),
    });
  },

  /** Computes ISO / IFC Appendix B required fire flow, duration, and storage volume (`civil.fire_flow`). */
  fireFlow(ctx: ScriptContext, spec: CivilFireFlowSpec): RunResult {
    return ctx.calc({
      calc: "civil.fire_flow",
      inputs: {
        area_ft2: spec.areaFt2,
        ...(spec.constructionType !== undefined ? { construction_type: spec.constructionType } : {}),
        ...(spec.constructionFactor !== undefined ? { construction_factor: spec.constructionFactor } : {}),
        ...(spec.sprinklerReductionPct !== undefined ? { sprinkler_reduction_pct: spec.sprinklerReductionPct } : {}),
        ...(spec.minFireFlowGpm !== undefined ? { min_fire_flow_gpm: spec.minFireFlowGpm } : {}),
      },
    });
  },

  /** Computes potable water average/peak-day/peak-hour and sanitary average/peak GPD demand (`civil.utility_demand`). */
  utilityDemand(ctx: ScriptContext, spec: CivilUtilityDemandSpec): RunResult {
    return ctx.calc({
      calc: "civil.utility_demand",
      inputs: {
        ...(spec.uses !== undefined
          ? {
              uses: spec.uses.map((u) => ({
                ...(u.label !== undefined ? { label: u.label } : {}),
                use_type: u.useType,
                area_ft2: u.areaFt2,
                ...(u.occupancyCount !== undefined ? { occupancy_count: u.occupancyCount } : {}),
                ...(u.rateGpdPerUnit !== undefined ? { rate_gpd_per_unit: u.rateGpdPerUnit } : {}),
                ...(u.sanitaryReturnFraction !== undefined ? { sanitary_return_fraction: u.sanitaryReturnFraction } : {}),
              })),
            }
          : {}),
        ...(spec.readModelSpaces !== undefined ? { read_model_spaces: spec.readModelSpaces } : {}),
        ...(spec.defaultModelUseType !== undefined ? { default_model_use_type: spec.defaultModelUseType } : {}),
        ...(spec.waterPeakDayFactor !== undefined ? { water_peak_day_factor: spec.waterPeakDayFactor } : {}),
        ...(spec.waterPeakHourFactor !== undefined ? { water_peak_hour_factor: spec.waterPeakHourFactor } : {}),
        ...(spec.sanitaryPeakingFactor !== undefined ? { sanitary_peaking_factor: spec.sanitaryPeakingFactor } : {}),
      },
    });
  },

  /** Computes Hazen-Williams pressurized main head loss, velocity, residual pressure, and AWWA M41 thrust restraint (`civil.pressure_hydraulics`). */
  pressureHydraulics(ctx: ScriptContext, spec: CivilPressureHydraulicsSpec): RunResult {
    return ctx.calc({
      calc: "civil.pressure_hydraulics",
      inputs: {
        length_ft: lengthFt(spec.length, "Pipe length"),
        diameter_in: lengthIn(spec.diameter, "Pipe diameter"),
        flow_gpm: spec.flowGpm,
        ...(spec.hazenWilliamsC !== undefined ? { hazen_williams_c: spec.hazenWilliamsC } : {}),
        ...(spec.material !== undefined ? { material: spec.material } : {}),
        ...(spec.inletPressurePsi !== undefined ? { inlet_pressure_psi: spec.inletPressurePsi } : {}),
        ...(spec.elevationChange !== undefined ? { elevation_change_ft: lengthFt(spec.elevationChange, "Elevation change") } : {}),
        ...(spec.fitting !== undefined ? { fitting: spec.fitting } : {}),
        ...(spec.testPressurePsi !== undefined ? { test_pressure_psi: spec.testPressurePsi } : {}),
        ...(spec.soilBearingPsf !== undefined ? { soil_bearing_psf: spec.soilBearingPsf } : {}),
        ...(spec.safetyFactor !== undefined ? { safety_factor: spec.safetyFactor } : {}),
        ...(spec.coverDepth !== undefined ? { cover_depth_ft: lengthFt(spec.coverDepth, "Cover depth") } : {}),
        ...(spec.soilUnitWeightPcf !== undefined ? { soil_unit_weight_pcf: spec.soilUnitWeightPcf } : {}),
        ...(spec.soilFrictionAngleDeg !== undefined ? { soil_friction_angle_deg: spec.soilFrictionAngleDeg } : {}),
      },
    });
  },

  /** Checks gravity sanitary sewer Ten States minimum slope, Manning partial-flow depth ratio d/D, and self-cleansing velocity (`civil.sanitary_hydraulics`). */
  sanitaryHydraulics(ctx: ScriptContext, spec: CivilSanitaryHydraulicsSpec): RunResult {
    return ctx.calc({
      calc: "civil.sanitary_hydraulics",
      inputs: {
        diameter_in: lengthIn(spec.diameter, "Sanitary pipe diameter"),
        slope_pct: spec.slopePct,
        ...(spec.peakFlowGpm !== undefined ? { peak_flow_gpm: spec.peakFlowGpm } : {}),
        ...(spec.peakFlowCfs !== undefined ? { peak_flow_cfs: spec.peakFlowCfs } : {}),
        ...(spec.manningN !== undefined ? { manning_n: spec.manningN } : {}),
        ...(spec.material !== undefined ? { material: spec.material } : {}),
        ...(spec.pipeRole !== undefined ? { pipe_role: spec.pipeRole } : {}),
      },
    });
  },

  /** Reads site utility pipes, appurtenances, cover checks, water-sewer separation crossings, building handoffs, and quantity takeoffs (`civil.site_utilities`). */
  siteUtilities(ctx: ScriptContext, options: CivilSiteUtilitiesSpec = {}): unknown {
    return ctx.read("civil.site_utilities", {
      ...(options.surfaceId !== undefined ? { surfaceId: options.surfaceId } : {}),
      ...(options.waterCover !== undefined ? { waterCoverFt: lengthFt(options.waterCover, "Water cover") } : {}),
      ...(options.sewerCover !== undefined ? { sewerCoverFt: lengthFt(options.sewerCover, "Sewer cover") } : {}),
      ...(options.stormCover !== undefined ? { stormCoverFt: lengthFt(options.stormCover, "Storm cover") } : {}),
      ...(options.dryCover !== undefined ? { dryCoverFt: lengthFt(options.dryCover, "Dry utility cover") } : {}),
      ...(options.minHorizontalSep !== undefined ? { minHorizontalSepFt: lengthFt(options.minHorizontalSep, "Min horizontal separation") } : {}),
      ...(options.minVerticalSep !== undefined ? { minVerticalSepIn: lengthIn(options.minVerticalSep, "Min vertical separation") } : {}),
    });
  },

  /** Imports LandXML 1.2 `<PipeNetworks>` (and optional `<Alignments>`) into native civil utility systems, structures, and pipe runs (`civil.import_landxml_pipe_networks`). */
  importLandXmlPipeNetworks(ctx: ScriptContext, spec: CivilImportLandXmlPipeNetworksSpec): void {
    const levelId = spec.level !== undefined ? levelOf(ctx, spec.level) : undefined;
    ctx.edit({
      type: "civil.import_landxml_pipe_networks",
      landXml: spec.landXml,
      ...(levelId !== undefined ? { levelId } : {}),
      ...(spec.idPrefix !== undefined ? { idPrefix: spec.idPrefix } : {}),
      ...(spec.includeAlignments !== undefined ? { includeAlignments: spec.includeAlignments } : {}),
    } as unknown as Command);
  },

  /** Exports native civil pipe networks, structures, grading TIN surfaces, and alignments to a LandXML 1.2 XML document (`civil.export_landxml`). */
  exportLandXml(ctx: ScriptContext, options: CivilExportLandXmlSpec = {}): unknown {
    return ctx.read("civil.export_landxml", options);
  },

  /** Creates a civil site-plan, zoning, easement, parking, E&SC, or landscape zone on a level with optional parameters and construction stage. Parcel, setback and easement zones are site context, created in the first phase. */
  siteZone(ctx: ScriptContext, spec: CivilSiteZoneSpec): string {
    const levelId = levelOf(ctx, spec.level ?? "Level 1");
    const zoneId = spec.id ?? slugId("zone", spec.name);
    const outline = spec.outline.map((pt, i) => ({
      x: lengthMm(pt.x, `Zone "${spec.name}" vertex ${i + 1} x`),
      y: lengthMm(pt.y, `Zone "${spec.name}" vertex ${i + 1} y`),
    }));
    ctx.edit({
      type: "create_zone",
      zoneId,
      name: spec.name,
      purpose: spec.purpose,
      outline: { levelId, outline },
    } as unknown as Command);
    if (spec.values && Object.keys(spec.values).length > 0) {
      ctx.edit({
        type: "set_element_values",
        elementIds: [zoneId],
        values: spec.values,
      } as unknown as Command);
    }
    if (spec.stageId) {
      ctx.edit({
        type: "set_construction_stage",
        elementIds: [zoneId],
        stageId: spec.stageId,
      } as unknown as Command);
    }
    return zoneId;
  },

  /** Computes live Site Statistics, Zoning Compliance (FAR/impervious/open-space), Metes-and-Bounds, Parking/2010 ADA §208.2, and ITE Trip Generation (`civil.site_statistics`). */
  siteStatistics(ctx: ScriptContext, options: CivilSiteStatisticsSpec = {}): RunResult {
    return ctx.calc({
      calc: "civil.site_statistics",
      inputs: {
        ...(options.maxFar !== undefined ? { maxFar: options.maxFar } : {}),
        ...(options.maxImperviousPct !== undefined ? { maxImperviousPct: options.maxImperviousPct } : {}),
        ...(options.minOpenSpacePct !== undefined ? { minOpenSpacePct: options.minOpenSpacePct } : {}),
        ...(options.parkingRatioPer1000Sf !== undefined ? { parkingRatioPer1000Sf: options.parkingRatioPer1000Sf } : {}),
        ...(options.requiredLoadingSpaces !== undefined ? { requiredLoadingSpaces: options.requiredLoadingSpaces } : {}),
        ...(options.iteLandUseCode !== undefined ? { iteLandUseCode: options.iteLandUseCode } : {}),
      },
    });
  },

  /** Computes phased Erosion & Sediment Control (E&SC) BMP quantities, USDA soils summary, and inlet protection compliance (`civil.esc_quantities`). */
  escTakeoff(ctx: ScriptContext, options: CivilEscTakeoffSpec = {}): RunResult {
    return ctx.calc({
      calc: "civil.esc_quantities",
      inputs: {
        ...(options.stageId !== undefined ? { stageId: options.stageId } : {}),
        ...(options.inletProtectionRadiusFt !== undefined ? { inletProtectionRadiusFt: options.inletProtectionRadiusFt } : {}),
        ...(options.perimeterThresholdSqFt !== undefined ? { perimeterThresholdSqFt: options.perimeterThresholdSqFt } : {}),
      },
    });
  },

  /** Computes live Plant Schedule quantities and interior/peripheral parking lot landscaping compliance (`civil.landscape_compliance`). */
  landscapeCompliance(ctx: ScriptContext, options: CivilLandscapeSpec = {}): RunResult {
    return ctx.calc({
      calc: "civil.landscape_compliance",
      inputs: {
        ...(options.minInteriorPct !== undefined ? { minInteriorPct: options.minInteriorPct } : {}),
        ...(options.peripheralTreeSpacingFt !== undefined ? { peripheralTreeSpacingFt: options.peripheralTreeSpacingFt } : {}),
      },
    });
  },

  /** Runs kinematic swept-path analysis for a preset or custom vehicle (`civil.swept_path`). */
  sweptPath(ctx: ScriptContext, spec: CivilSweptPathSpec = {}): RunResult {
    return ctx.calc({
      calc: "civil.swept_path",
      inputs: {
        ...(spec.vehicle !== undefined ? { vehicle: spec.vehicle } : {}),
        ...(spec.featureLineId !== undefined ? { featureLineId: spec.featureLineId } : {}),
        ...(spec.centerlineFt !== undefined ? { centerlineFt: spec.centerlineFt } : {}),
        ...(spec.clearanceBufferFt !== undefined ? { clearanceBufferFt: spec.clearanceBufferFt } : {}),
        ...(spec.terrain !== undefined ? { terrain: spec.terrain } : {}),
        ...(spec.stepFt !== undefined ? { stepFt: spec.stepFt } : {}),
      },
    });
  },

  /** Configures municipal zoning controls (district, max FAR, max impervious %, min open space %, setbacks, parking ratio, ITE code) on a parcel zone. */
  setZoningRequirements(ctx: ScriptContext, parcelId: string, spec: CivilZoningRequirementsSpec): void {
    const values: Record<string, string | number> = {};
    if (spec.parcelNumber !== undefined) values["civil.parcel_number"] = spec.parcelNumber;
    if (spec.zoningDistrict !== undefined) values["civil.zoning_district"] = spec.zoningDistrict;
    if (spec.deedRef !== undefined) values["civil.deed_ref"] = spec.deedRef;
    if (spec.maxFar !== undefined) values["civil.max_far"] = spec.maxFar;
    if (spec.maxImperviousPct !== undefined) values["civil.max_impervious_pct"] = spec.maxImperviousPct;
    if (spec.minOpenSpacePct !== undefined) values["civil.min_open_space_pct"] = spec.minOpenSpacePct;
    if (spec.iteLandUseCode !== undefined) values["civil.ite_land_use_code"] = spec.iteLandUseCode;
    if (spec.parkingRatioPer1000Sf !== undefined) values["civil.parking_ratio_per_1000sf"] = spec.parkingRatioPer1000Sf;
    if (spec.requiredLoadingSpaces !== undefined) values["civil.required_loading_spaces"] = spec.requiredLoadingSpaces;
    if (spec.frontSetback !== undefined) values["civil.front_setback_ft"] = lengthFt(spec.frontSetback, "Front setback");
    if (spec.sideSetback !== undefined) values["civil.side_setback_ft"] = lengthFt(spec.sideSetback, "Side setback");
    if (spec.rearSetback !== undefined) values["civil.rear_setback_ft"] = lengthFt(spec.rearSetback, "Rear setback");
    if (Object.keys(values).length === 0) return;
    ctx.edit({
      type: "set_element_values",
      elementIds: [parcelId],
      values,
    } as unknown as Command);
  },

  /**
   * Sets a floor/site plan view's civil plan graphics (`view.props.civilSite`): the overlay mode (site plan,
   * grading, E&SC, landscaping, utilities, photometrics), its switches, and whether elevations print in the
   * site's vertical datum. Merges with what the view already has; returns the view's id. `view` is a plan
   * view's id or name (create one with `documents.planView`).
   */
  setSitePlanGraphics(ctx: ScriptContext, view: string, spec: CivilSitePlanGraphicsSpec): string {
    const unknown = Object.keys(spec).filter((k) => !(CIVIL_SITE_PLAN_KEYS as readonly string[]).includes(k));
    if (unknown.length > 0) throw new ScriptRunError(`civil.setSitePlanGraphics: unknown option ${unknown.map((k) => `"${k}"`).join(", ")}. Known: ${CIVIL_SITE_PLAN_KEYS.join(", ")}.`);
    if (spec.mode !== undefined && !(CIVIL_SITE_PLAN_MODES as readonly string[]).includes(spec.mode)) {
      throw new ScriptRunError(`civil.setSitePlanGraphics: mode "${String(spec.mode)}" isn't one of ${CIVIL_SITE_PLAN_MODES.join(", ")}.`);
    }
    if (spec.elevations !== undefined && spec.elevations !== "datum" && spec.elevations !== "project") {
      throw new ScriptRunError(`civil.setSitePlanGraphics: elevations must be "datum" or "project", got "${String(spec.elevations)}".`);
    }
    const target = onWorking(ctx, "civil.setSitePlanGraphics", (model) => {
      const direct = model.elements[view];
      const key = view.trim().toLowerCase();
      const matches = direct?.kind === "view"
        ? (direct.deleted ? [] : [direct])
        : Object.values(model.elements).filter((e): e is ViewElement => e.kind === "view" && !e.deleted && e.name.trim().toLowerCase() === key);
      if (matches.length > 1) throw new ScriptRunError(`civil.setSitePlanGraphics: more than one view named "${view}". Give its id.`);
      const found = matches[0];
      if (!found) throw new ScriptRunError(`civil.setSitePlanGraphics: no view "${view}" in what the script reads (give its id, or add "view" to reads.kinds).`);
      if (found.viewType !== "floor_plan") throw new ScriptRunError(`civil.setSitePlanGraphics: "${found.name}" is a ${found.viewType.replace(/_/g, " ")}; civil site graphics draw on floor/site plans.`);
      return found;
    });
    const current = ((target.props as { readonly civilSite?: Record<string, unknown> } | undefined)?.civilSite ?? {}) as Record<string, unknown>;
    const next: Record<string, unknown> = { ...current };
    for (const k of CIVIL_SITE_PLAN_KEYS) if (spec[k] !== undefined) next[k] = spec[k];
    if (next.mode === undefined) throw new ScriptRunError(`civil.setSitePlanGraphics: "${target.name}" has no civil graphics yet; give a mode ("site_plan", "grading", "esc", …).`);
    ctx.edit({ type: "set_view_properties", viewId: target.id, props: { civilSite: next } as ViewProps });
    return target.id;
  },

  /**
   * Places a built-in planting part: a royal, sabal, foxtail or Medjool date palm (clear `trunkHeight`,
   * `frondLength`), a clipped hedge (`length`, `width`, `plantHeight`), a clumping ornamental grass or a
   * tropical broadleaf shrub (`plantHeight`). True-size plan symbol; stands on the level or `onSlab`.
   */
  plant(ctx: ScriptContext, spec: CivilPlantSpec): PlacedPart {
    const helper = "civil.plant";
    assertKnownOptions(spec, PLANT_OPTIONS, helper);
    const type = siteType(helper, "species", spec.species, ["royal_palm", "sabal_palm", "foxtail_palm", "date_palm", "clipped_hedge", "ornamental_grass", "tropical_shrub"]);
    const palm = spec.species.endsWith("_palm");
    const notTaken: readonly (keyof CivilPlantSpec)[] = palm ? ["plantHeight", "length", "width"] : spec.species === "clipped_hedge" ? ["trunkHeight", "frondLength"] : ["trunkHeight", "frondLength", "length", "width"];
    const wrong = notTaken.filter((k) => spec[k] !== undefined);
    if (wrong.length > 0) throw new ScriptRunError(`${helper}: a ${spec.species.replace(/_/g, " ")} doesn't take ${wrong.join(" or ")}. Palms take trunkHeight and frondLength; shrubs take plantHeight; the hedge also takes length and width.`);
    return placeSitePart(ctx, type, spec, sizeValues(helper, [
      ["trunk_height", spec.trunkHeight, "trunkHeight"], ["frond_length", spec.frondLength, "frondLength"],
      ["plant_height", spec.plantHeight, "plantHeight"], ["length", spec.length, "length"], ["width", spec.width, "width"],
    ]));
  },

  /** Places a built-in amenity: a sling chaise lounge, a 9 ft market umbrella (`open: false` furls it), a 10 ft freestanding cabana, or a round fire pit inside a curved bench (open toward −Y; its fire glows). */
  amenity(ctx: ScriptContext, spec: CivilAmenitySpec): PlacedPart {
    const helper = "civil.amenity";
    assertKnownOptions(spec, AMENITY_OPTIONS, helper);
    const type = siteType(helper, "item", spec.item, ["chaise_lounge", "market_umbrella", "cabana", "fire_pit"]);
    if (spec.open !== undefined && spec.item !== "market_umbrella") throw new ScriptRunError(`${helper}: only a market umbrella opens and closes.`);
    return placeSitePart(ctx, type, spec, spec.open !== undefined ? { open: spec.open } : {});
  },

  /** Places a scale figure: a standing adult 1750 mm tall, or a seated one whose hips sit on an 18 in. (457 mm) seat (put it on a bench or chair). Both face −Y. */
  scaleFigure(ctx: ScriptContext, spec: CivilScaleFigureSpec): PlacedPart {
    const helper = "civil.scaleFigure";
    assertKnownOptions(spec, FIGURE_OPTIONS, helper);
    if (spec.pose !== "standing" && spec.pose !== "seated") throw new ScriptRunError(`${helper}: pose is "standing" or "seated", not "${String(spec.pose)}".`);
    return placeSitePart(ctx, SITE_PART_TYPE[`${spec.pose}_figure`], spec, {});
  },

  /**
   * Places a dusk light whose lens glows with an emissive material: an in-grade uplight at 2700K or 3000K,
   * a festoon of string lights (`span`, `hangHeight`, `sag`), or a surface-mount pool light on a pool wall (`onWall`,
   * `height` below the deck). Visual accents for renders, not photometric luminaires.
   */
  siteLight(ctx: ScriptContext, spec: CivilSiteLightSpec): PlacedPart {
    const helper = "civil.siteLight";
    assertKnownOptions(spec, LIGHT_OPTIONS, helper);
    const type = siteType(helper, "item", spec.item, ["uplight_2700k", "uplight_3000k", "string_lights", "pool_light"]);
    if (spec.onWall !== undefined && spec.item !== "pool_light") throw new ScriptRunError(`${helper}: only a pool light mounts on a wall.`);
    const festoon = [spec.span, spec.hangHeight, spec.sag].some((v) => v !== undefined);
    if (festoon && spec.item !== "string_lights") throw new ScriptRunError(`${helper}: span, hangHeight and sag are for string lights.`);
    if (!spec.at && !spec.onWall) throw new ScriptRunError(`${helper} needs \`at\`${spec.item === "pool_light" ? " or `onWall`" : ""}.`);
    return placeSitePart(ctx, type, spec, sizeValues(helper, [["span", spec.span, "span"], ["hang_height", spec.hangHeight, "hangHeight"], ["sag", spec.sag, "sag"]]));
  },

  /**
   * A groundcover planting as an area fill: a site surface (`civil.site_surface`) of `civil.groundcover`,
   * `depth` thick (default 6 in.) and sitting on the level unless `top` says otherwise. Plans hatch it; 3D
   * draws it as low foliage. Returns its id.
   */
  groundcover(ctx: ScriptContext, spec: CivilGroundcoverSpec): string {
    const helper = "civil.groundcover";
    assertKnownOptions(spec, GROUNDCOVER_OPTIONS, helper);
    if (!Array.isArray(spec.points) || spec.points.length < 3) throw new ScriptRunError(`${helper} needs an outline of at least 3 points.`);
    const depth = spec.depth ?? measure("length", 6, "in");
    if (lengthMm(depth, `${helper} depth`) <= 0) throw new ScriptRunError(`${helper}: depth must be more than zero.`);
    const mark = spec.mark ?? (spec.species ? `GC · ${spec.species}` : "GROUNDCOVER");
    return building.floor(ctx, {
      level: spec.level ?? "Level 1",
      points: spec.points,
      ...(spec.holes ? { holes: spec.holes } : {}),
      classId: "civil.site_surface",
      material: "civil.groundcover",
      thickness: depth,
      baseOffset: spec.top ?? depth,
      mark,
      ...(spec.id ? { id: spec.id } : {}),
    });
  },

  /** Reads combined live commercial site compliance (zoning/FAR/open-space/parking/ADA/ITE trips, phased E&SC, landscaping) via `civil.site_compliance`. */
  siteCompliance(ctx: ScriptContext, options: CivilSiteComplianceSpec = {}): unknown {
    return ctx.read("civil.site_compliance", options);
  },
};
