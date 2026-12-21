import { registerSchemaStep, schemaSteps, type SchemaStep } from "./schema-version/registry";
import type { ModelElementBase, Vec2 } from "./types";

/**
 * Where the model sits in the world: the internal origin, the project base
 * point, the survey point and true north.
 *
 * Model coordinates (millimetres; x east, y plan north, z up) are the frame
 * everything is authored and linked in. The internal origin is model
 * (0, 0, 0) and never moves. The project base point is a model point whose
 * shared coordinates (east/west, north/south, elevation) are known, and true
 * north is an angle from plan north. Together they define the shared site:
 *
 *   shared = T(eastWest, northSouth, elevation) · Rz(θ) · T(−basePoint) · model
 *
 * θ = trueNorthDeg, degrees clockwise from plan north to true north. Rz turns
 * counter-clockwise by θ, which brings true north to shared +Y. The survey
 * point is a marker fixed to the shared site (by default the site's 0, 0, 0).
 *
 * Changing any of this never moves geometry or linked models: model
 * coordinates are untouched, only what they mean on the site changes.
 */

/** A point in model millimetres: plan x east, y north, z elevation above project zero. */
export interface SitePoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** A point's shared (site) coordinates in millimetres. */
export interface SharedCoordinates {
  readonly eastWest: number;
  readonly northSouth: number;
  readonly elevation: number;
}

/** Protocol feature gate for storing projected CRS, datum, grid-scale and benchmark metadata on `SiteElement`. */
export const SITE_CRS_FEATURE = "site:crs";

/** Supported linear units for a site's projected coordinate reference system. */
export const SITE_LINEAR_UNITS = ["m", "ft", "ftUS"] as const;
export type SiteLinearUnit = (typeof SITE_LINEAR_UNITS)[number];

/** A surveyed elevation or horizontal reference benchmark tied to the site datum. */
export interface SiteBenchmark {
  readonly id: string;
  readonly name: string;
  /** Elevation in millimetres above the site's vertical datum. */
  readonly elevationMm: number;
  /** Optional projected easting in millimetres. */
  readonly eastingMm?: number;
  /** Optional projected northing in millimetres. */
  readonly northingMm?: number;
  readonly description?: string;
}

/**
 * Projected coordinate reference system, datum and grid-factor metadata for the
 * shared site. When `gridScaleFactor` is set, `siteMapConversion()` emits it as
 * the `IfcMapConversion` scale; absent leaves the scale at 1.
 */
export interface SiteCrs {
  /** Authority code such as "EPSG:2283". */
  readonly crsCode?: string;
  /** Human-readable projection label (e.g. "NAD83 / Virginia North (ftUS)"). */
  readonly crsLabel?: string;
  /** Horizontal geodetic datum (e.g. "NAD83", "WGS84"). */
  readonly horizontalDatum?: string;
  /** Vertical datum (e.g. "NAVD88", "NGVD29"). */
  readonly verticalDatum?: string;
  /** Linear unit of the projected coordinate system. */
  readonly linearUnit?: SiteLinearUnit;
  /** Combined grid scale factor (> 0). Absent: 1. */
  readonly gridScaleFactor?: number;
  /** Named elevation and coordinate reference benchmarks on the site. */
  readonly benchmarks?: readonly SiteBenchmark[];
}

/** Protocol feature for geographic coordinates, climate reference, and design conditions on `SiteElement`. */
export const SITE_LOCATION_FEATURE = "site:location";

/** Gated record step so every peer of this release advertises `site:location` via `gatedRecordFeatures()`. */
export const SITE_LOCATION_STEP: SchemaStep = {
  kind: "site",
  from: 1,
  to: 2,
  name: "site_location",
  feature: SITE_LOCATION_FEATURE,
};
if (!schemaSteps("site").some((s) => s.name === SITE_LOCATION_STEP.name)) {
  registerSchemaStep(SITE_LOCATION_STEP);
}

/** Geographic position of the project site (WGS84). Authored, offline-first. */
export interface SiteLocation {
  /** Latitude in decimal degrees, in [-90, 90] (positive north). */
  readonly latitudeDeg: number;
  /** Longitude in decimal degrees, in [-180, 180] (positive east). */
  readonly longitudeDeg: number;
  /** Site elevation above mean sea level, mm. Absent: 0 (sea level). */
  readonly elevationMm?: number;
  /** Standard time zone offset from UTC in hours, in [-12, 14] (e.g. -5 for EST). */
  readonly timeZoneOffsetHours?: number;
  /** Human-readable place name ("Richmond, VA"). */
  readonly label?: string;
}

/** Pinned climate and weather reference for the site (offline / host-neutral). */
export interface SiteClimateRef {
  /** Climate zone identifier (e.g. "4A", "5B"). */
  readonly climateZone?: string;
  /** Library or project weather-file asset id (e.g. a pinned `.epw` asset). */
  readonly weatherAssetRef?: string;
  /** Weather station identifier (e.g. WMO "724010" or ICAO "KRIC"). */
  readonly stationId?: string;
  /** Weather station display name. */
  readonly stationName?: string;
  /** Citation or dataset label (e.g. "TMY3", "Climate.OneBuilding"). */
  readonly source?: string;
}

/** Design-condition sizing basis (maps directly to ASHRAE Climatic Design Conditions & EnergyPlus SizingPeriod:DesignDay). */
export type SiteDesignConditionBasis =
  | "cooling_dry_bulb"
  | "peak_enthalpy"
  | "peak_dew_point"
  | "peak_wet_bulb"
  | "heating_dry_bulb"
  | "custom"
  | (string & {});

/** One design-day weather condition on the site (SI units on the wire; scripts convert via `@permitzip/bim-units`). */
export interface SiteDesignCondition {
  /** Stable identifier within the site (e.g. "summer-0.4", "summer-0.4-enthalpy", "winter-99.6"). */
  readonly id: string;
  /** Human-readable label (e.g. "Summer 0.4% Cooling", "Summer 0.4% Peak Enthalpy (DOAS)", "Winter 99.6% Heating"). */
  readonly label: string;
  /** Season category; open string for custom/shoulder periods. */
  readonly season: "summer" | "winter" | (string & {});
  /** Sizing basis (e.g. RTU sensible peak `cooling_dry_bulb` vs DOAS `peak_enthalpy` / `peak_dew_point` vs `heating_dry_bulb`). */
  readonly basis?: SiteDesignConditionBasis;
  /** Maximum (summer) or design (winter) dry-bulb temperature, °C. */
  readonly dryBulbC: number;
  /** Coincident wet-bulb temperature, °C (typical for sensible cooling design days). */
  readonly wetBulbC?: number;
  /** Coincident or peak dew-point temperature, °C (typical for dehumidification / DOAS design days). */
  readonly dewPointC?: number;
  /** Peak or coincident moist-air specific enthalpy (SI 0 °C datum), kJ/kg_da (typical for DOAS peak-enthalpy design days). */
  readonly enthalpyKJPerKg?: number;
  /** Coincident relative humidity fraction in [0, 1]. */
  readonly relativeHumidity?: number;
  /** Daily dry-bulb temperature range, K (°C interval). */
  readonly dailyRangeC?: number;
  /** Representative calendar month (1–12). */
  readonly month?: number;
  /** Representative day of month (1–31). */
  readonly day?: number;
  /** Design wind speed, m/s. */
  readonly windSpeedMPerS?: number;
  /** Design wind direction, degrees clockwise from true north in [0, 360). */
  readonly windDirectionDeg?: number;
  /** Clearness / sky optical factor in [0, 1.2] (1.0 standard clear sky, 0.0 overcast winter). */
  readonly skyClearness?: number;
}

/**
 * Georeferenced aerial/ortho imagery: draped onto the site terrain in 3D and,
 * on plans that switch it on (`ViewProps.siteImagery`), drawn under the
 * linework and printed on sheets. Offline/URI-neutral: the model stores where
 * the picture is and where it sits, never a provider key.
 */
export interface SiteImageryDrape {
  /** Safe image URI (`https://`, `/...`, or `data:image/...`). */
  readonly uri: string;
  /**
   * World-millimetre plan rectangle of the image before `rotationDeg`: its
   * centre is where the picture's centre sits, its width and height the
   * picture's true ground size. With no rotation it is the plan bounds.
   */
  readonly boundsMm: {
    readonly minX: number;
    readonly minY: number;
    readonly maxX: number;
    readonly maxY: number;
  };
  /** Optional blend opacity in (0, 1] (default 1). */
  readonly opacity?: number;
  /**
   * Counter-clockwise turn of the picture about the centre of `boundsMm`, plan
   * degrees. A north-up ortho on a site whose plan north is not true (or grid)
   * north sits turned by `-trueNorthDeg`. Absent: 0 (the picture's top is plan +Y).
   */
  readonly rotationDeg?: number;
  /** Credit line printed with the picture and shown in 3D ("USDA NAIP 2019 via USGS US Topo, public domain"). */
  readonly attribution?: string;
  /** Imagery provider id (`usgs.naip`, `county.ortho`, `google.map_tiles`, `upload`). */
  readonly provider?: string;
  /** Date (or year) the imagery was flown, ISO 8601 (`2019-11`). */
  readonly capturedOn?: string;
  /** Licence or terms the picture is used under (`public-domain`, `CC-BY-4.0`, a firm's licence). */
  readonly license?: string;
}

/**
 * Max length of a site imagery drape URI. A `data:` URI this long carries about
 * 145 KB of JPEG/PNG bytes (a 500 x 450 px site crop); every peer syncs it
 * with the site record, so larger pictures belong at an https URL.
 */
export const SITE_IMAGERY_MAX_URI_CHARS = 200_000;

/** Simplified surrounding context massing block (non-structural, non-clashing visual context). */
export interface SiteContextMassing {
  readonly id: string;
  readonly label?: string;
  /** Closed plan footprint polygon in model millimetres (at least 3 vertices). */
  readonly outline: readonly Vec2[];
  /** Base elevation in model millimetres (absent: 0 or active ground surface). */
  readonly baseElevationMm?: number;
  /** Extruded massing height in model millimetres (> 0). */
  readonly heightMm: number;
  /** Optional registered material id (`kernel.material`). */
  readonly materialId?: string;
}

/** One instanced visual placement in a site scatter group (e.g. trees, furnishings, site markers). */
export interface SiteScatterInstance {
  /** Model plan easting in mm. */
  readonly x: number;
  /** Model plan northing in mm. */
  readonly y: number;
  /** Optional explicit elevation in mm; omit to snap to the active queryable terrain surface. */
  readonly z?: number;
  /** Uniform scale multiplier (default 1). */
  readonly scale?: number;
  /** Plan yaw rotation in degrees (default 0). */
  readonly rotationDeg?: number;
}

/** GPU-instanced site visual scatter group referencing a `kernel.visual_asset` id. */
export interface SiteScatterGroup {
  readonly id: string;
  /** Registered `kernel.visual_asset` id. */
  readonly assetId: string;
  readonly label?: string;
  readonly instances: readonly SiteScatterInstance[];
}

export type SurfaceDecalKind = "signage" | "artwork" | "marking" | "pavement" | "custom";

/** Projected flat graphic decal placed onto a surface in 3D (signage, artwork, striping, markings). */
export interface SurfaceDecal {
  readonly id: string;
  readonly label?: string;
  /** Image URI (`https://`, `/...`, `data:image/...;base64,...`, or deterministic `preset:<slug>`). */
  readonly imageUri: string;
  /** Decal center in model millimetres. */
  readonly positionMm: { readonly x: number; readonly y: number; readonly z: number };
  /** Outward surface normal unit vector in model coordinates (e.g. `{ x: 0, y: 0, z: 1 }` for upward floor). */
  readonly normal: { readonly x: number; readonly y: number; readonly z: number };
  /** Decal width along local tangent U axis, millimetres (> 0). */
  readonly widthMm: number;
  /** Decal height along local tangent V axis, millimetres (> 0). */
  readonly heightMm: number;
  /** Optional in-plane rotation around `normal`, degrees (default `0`). */
  readonly rotationDeg?: number;
  /** Opacity in `(0, 1]` (default `1`). */
  readonly opacity?: number;
  /** Surface roughness in `[0, 1]` (default `0.65`). */
  readonly roughness?: number;
  /** Semantic display classification (`signage`, `artwork`, `marking`, `pavement`, `custom`). */
  readonly kind?: SurfaceDecalKind;
}

/** Optional georeferenced 3D visual context anchored to `SiteElement` (`basePoint` + `trueNorthDeg`). */
export interface SiteVisualContext {
  readonly imageryDrape?: SiteImageryDrape;
  readonly surroundingMassing?: readonly SiteContextMassing[];
  readonly scatterGroups?: readonly SiteScatterGroup[];
  readonly decals?: readonly SurfaceDecal[];
}

export interface SiteElement extends ModelElementBase {
  readonly kind: "site";
  /** Project base point, model mm. Authored. */
  readonly basePoint: SitePoint;
  /** The project base point's shared coordinates. Authored. */
  readonly basePointShared: SharedCoordinates;
  /** Degrees clockwise from plan north to true north, in (−180, 180]. Authored. */
  readonly trueNorthDeg: number;
  /** Survey point, model mm. Authored. */
  readonly surveyPoint: SitePoint;
  /**
   * The model's working angle (`work-frame.ts`): degrees counter-clockwise from
   * model +X to the direction people draw in, in (−45, 45]. Absent: 0. A work
   * frame only; it is not part of the shared-site transform above, so changing
   * it never changes any point's shared coordinates. Authored.
   */
  readonly workingAngleDeg?: number;
  /** Projected coordinate reference system, datum, grid scale factor and benchmarks. Authored (`site:crs`). */
  readonly crs?: SiteCrs;
  /** Geographic site coordinates (`site:location`). Authored. */
  readonly location?: SiteLocation;
  /** Pinned climate and weather reference (`site:location`). Authored. */
  readonly climate?: SiteClimateRef;
  /** Site design-day conditions (`site:location`). Authored. */
  readonly designConditions?: readonly SiteDesignCondition[];
  /** Optional georeferenced 3D visual context (imagery drape, surrounding massing, instanced scatter). Authored. */
  readonly visualContext?: SiteVisualContext;
  /** Optional display label for the model +Y axis (default "Plan North"). Authored. */
  readonly planNorthLabel?: string;
}

/** The model's one site element. */
export const SITE_ID = "site";

export const INTERNAL_ORIGIN: SitePoint = { x: 0, y: 0, z: 0 };

/** Which point the origin marker sits on and the coordinates dialog edits. On screen: project origin (the project base point), site point (the survey point), model zero (the internal origin). */
export type OriginPoint = "project_base_point" | "survey_point" | "internal_origin";

export const ORIGIN_POINT_LABEL: Readonly<Record<OriginPoint, string>> = {
  project_base_point: "Project origin",
  survey_point: "Site point",
  internal_origin: "Model zero",
};

/** A model with no site element: shared coordinates equal model coordinates, plan north is true north. */
export const DEFAULT_SITE: Omit<SiteElement, "id" | "version" | "authoredRev" | "partition"> = {
  kind: "site",
  basePoint: INTERNAL_ORIGIN,
  basePointShared: { eastWest: 0, northSouth: 0, elevation: 0 },
  trueNorthDeg: 0,
  surveyPoint: INTERNAL_ORIGIN,
};

export type SiteFrame = Pick<
  SiteElement,
  "basePoint" | "basePointShared" | "trueNorthDeg" | "surveyPoint" | "workingAngleDeg" | "crs" | "location" | "climate" | "designConditions" | "visualContext" | "planNorthLabel"
>;

/** The site as it stands: the model's site element, or the default when there is none. */
export function siteOf(model: { readonly elements: Readonly<Record<string, { readonly kind: string }>> }): SiteFrame {
  const el = model.elements[SITE_ID];
  return el && isSiteElement(el) ? el : DEFAULT_SITE;
}

function isSiteElement(el: { readonly kind: string }): el is SiteElement {
  return el.kind === "site";
}

const RAD = Math.PI / 180;

/** Angle in (−180, 180], rounded to a millionth of a degree. */
export function normalizeAngleDeg(deg: number): number {
  let a = ((deg % 360) + 360) % 360;
  if (a > 180) a -= 360;
  const r = Math.round(a * 1e6) / 1e6;
  return r === -180 ? 180 : r === 0 ? 0 : r;
}

function rotate(v: Vec2, deg: number): Vec2 {
  const a = deg * RAD;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
}

/**
 * The four plan corners of a site imagery drape, model mm: the picture's
 * top-left, top-right, bottom-right and bottom-left, after `rotationDeg`.
 * The one reader of the drape's placement for 3D, plans and print.
 */
export function siteImageryCorners(drape: Pick<SiteImageryDrape, "boundsMm" | "rotationDeg">): {
  readonly tl: Vec2;
  readonly tr: Vec2;
  readonly br: Vec2;
  readonly bl: Vec2;
} {
  const b = drape.boundsMm;
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  const hw = (b.maxX - b.minX) / 2;
  const hh = (b.maxY - b.minY) / 2;
  const at = (dx: number, dy: number): Vec2 => {
    const r = rotate({ x: dx, y: dy }, drape.rotationDeg ?? 0);
    return { x: cx + r.x, y: cy + r.y };
  };
  return { tl: at(-hw, hh), tr: at(hw, hh), br: at(hw, -hh), bl: at(-hw, -hh) };
}

/** A model point's shared coordinates. */
export function modelToShared(site: SiteFrame, p: SitePoint): SharedCoordinates {
  const r = rotate({ x: p.x - site.basePoint.x, y: p.y - site.basePoint.y }, site.trueNorthDeg);
  return {
    eastWest: site.basePointShared.eastWest + r.x,
    northSouth: site.basePointShared.northSouth + r.y,
    elevation: site.basePointShared.elevation + (p.z - site.basePoint.z),
  };
}

/** The model point at shared coordinates. */
export function sharedToModel(site: SiteFrame, s: SharedCoordinates): SitePoint {
  const r = rotate({ x: s.eastWest - site.basePointShared.eastWest, y: s.northSouth - site.basePointShared.northSouth }, -site.trueNorthDeg);
  return { x: site.basePoint.x + r.x, y: site.basePoint.y + r.y, z: site.basePoint.z + (s.elevation - site.basePointShared.elevation) };
}

/** True north as a unit direction in plan (model x east, y plan north). */
export function trueNorthInPlan(site: Pick<SiteFrame, "trueNorthDeg">): Vec2 {
  const a = site.trueNorthDeg * RAD;
  return { x: Math.sin(a), y: Math.cos(a) };
}

/** Degrees clockwise from plan north to the direction from `from` to `to`; null when they coincide. */
export function bearingDeg(from: Vec2, to: Vec2): number | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.hypot(dx, dy) < 1e-6) return null;
  return normalizeAngleDeg(Math.atan2(dx, dy) / RAD);
}

/** Where a named origin point is, in model mm. */
export function originPointPosition(site: SiteFrame, which: OriginPoint): SitePoint {
  switch (which) {
    case "project_base_point":
      return site.basePoint;
    case "survey_point":
      return site.surveyPoint;
    case "internal_origin":
      return INTERNAL_ORIGIN;
  }
}

/** Row-major 4×4, acting on column vectors. */
export type SiteMatrix = readonly [
  readonly [number, number, number, number],
  readonly [number, number, number, number],
  readonly [number, number, number, number],
  readonly [number, number, number, number],
];

/**
 * Model → shared as a matrix in metres, IFC axes (x east, y north, z up):
 * T(shared of the internal origin) · Rz(θ). This is the placement an export
 * writes and the basis shared coordinates are read in (TRANSFORMS.md, "The
 * shared site").
 */
export function siteMatrixMetres(site: SiteFrame): SiteMatrix {
  const o = modelToShared(site, INTERNAL_ORIGIN);
  const a = site.trueNorthDeg * RAD;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [
    [c, -s, 0, o.eastWest / 1000],
    [s, c, 0, o.northSouth / 1000],
    [0, 0, 1, o.elevation / 1000],
    [0, 0, 0, 1],
  ];
}

/**
 * What an exported IFC file must carry so its geometry (written in model
 * coordinates, internal origin at the file origin) lands on the shared site:
 * an `IfcMapConversion` from the file's local frame. Metres.
 */
export interface SiteMapConversion {
  readonly eastings: number;
  readonly northings: number;
  readonly orthogonalHeight: number;
  /** cos θ and sin θ: the file's +X in the shared frame. */
  readonly xAxisAbscissa: number;
  readonly xAxisOrdinate: number;
  readonly scale: number;
}

export function siteMapConversion(site: SiteFrame): SiteMapConversion {
  const m = siteMatrixMetres(site);
  return { eastings: m[0][3], northings: m[1][3], orthogonalHeight: m[2][3], xAxisAbscissa: m[0][0], xAxisOrdinate: m[1][0], scale: site.crs?.gridScaleFactor ?? 1 };
}

const FT_MM = 304.8;

/** Feet with one decimal, the way the coordinates read on screen and in the dialog. */
export function formatSharedFt(mm: number): string {
  const ft = Math.round((mm / FT_MM) * 10) / 10;
  return (ft === 0 ? 0 : ft).toFixed(1);
}

/** Standard sea-level atmospheric pressure, Pa (ISA / ICAO). */
export const STANDARD_BAROMETRIC_PRESSURE_PA = 101_325;

/** Site elevation above mean sea level in mm (location.elevationMm, else 0). */
export function siteElevationMm(site: Pick<SiteFrame, "location">): number {
  return site.location?.elevationMm ?? 0;
}

/**
 * Standard atmospheric barometric pressure at site elevation in Pa
 * (International Standard Atmosphere: P = 101325 * (1 - 2.25577e-5 * z_m)^5.2559).
 */
export function siteBarometricPressurePa(site: Pick<SiteFrame, "location">): number {
  const zMeters = siteElevationMm(site) / 1000;
  const clamped = Math.max(-500, Math.min(9000, zMeters));
  return STANDARD_BAROMETRIC_PRESSURE_PA * Math.pow(1 - 2.25577e-5 * clamped, 5.2559);
}

/** Four-point cardinal compass direction. */
export type CompassPoint4 = "N" | "E" | "S" | "W";

/** Eight-point compass bearing. */
export type CompassPoint8 = "N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW";

/** Full Plan North vs True North compass description for a horizontal direction. */
export interface OrientationBearing {
  /** Azimuth clockwise from Plan North (+Y) in [0, 360). */
  readonly planAzimuthDeg: number;
  /** Four-point Plan North cardinal label ("N" | "E" | "S" | "W"). */
  readonly planCardinal: CompassPoint4;
  /** True geographic azimuth clockwise from True North in [0, 360). */
  readonly trueAzimuthDeg: number;
  /** Eight-point true compass bearing ("N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW"). */
  readonly trueCardinal: CompassPoint8;
  /** Formatted true compass bearing, e.g. "SW (216° True)". */
  readonly trueBearingLabel: string;
  /** Combined Plan and True bearing label for rotated sites, or concise label when unrotated. */
  readonly displayLabel: string;
  /** True when the site's true north rotation exceeds 0.05°. */
  readonly isRotatedFromTrueNorth: boolean;
}

const COMPASS_8_ORDER: readonly CompassPoint8[] = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

/** Normalize any azimuth angle to [0, 360), eliminating -0. */
export function normalizeAzimuthDeg(deg: number): number {
  const a = ((deg % 360) + 360) % 360;
  const r = Math.round(a * 1e6) / 1e6;
  return r >= 360 || r === 0 ? 0 : r;
}

/**
 * Clockwise azimuth in [0, 360) from model Plan North (+Y) for a horizontal
 * normal vector `(nx, ny)` (x east, y plan north). Returns null when the
 * horizontal component is negligible.
 */
export function planAzimuthFromNormal(nx: number, ny: number): number | null {
  if (Math.hypot(nx, ny) < 1e-6) return null;
  return normalizeAzimuthDeg((Math.atan2(nx, ny) * 180) / Math.PI);
}

/**
 * Convert a Plan azimuth (clockwise from model +Y) to True geographic azimuth
 * (clockwise from True North) using the site's true-north rotation (clockwise
 * from Plan +Y to True North).
 */
export function planAzimuthToTrueAzimuthDeg(planAzimuthDeg: number, trueNorthDeg: number): number {
  return normalizeAzimuthDeg(planAzimuthDeg - trueNorthDeg);
}

/** Four-point cardinal label for an azimuth in [0, 360) (0° = N, 90° = E, 180° = S, 270° = W). */
export function compassPoint4FromAzimuth(azimuthDeg: number): CompassPoint4 {
  const a = normalizeAzimuthDeg(azimuthDeg);
  if (a >= 315 || a < 45) return "N";
  if (a < 135) return "E";
  if (a < 225) return "S";
  return "W";
}

/** Eight-point compass label for an azimuth in [0, 360) (45° sectors centred on N, NE, E, SE, S, SW, W, NW). */
export function compassPoint8FromAzimuth(azimuthDeg: number): CompassPoint8 {
  const a = normalizeAzimuthDeg(azimuthDeg);
  const idx = Math.floor(((a + 22.5) % 360) / 45);
  return COMPASS_8_ORDER[idx] ?? "N";
}

/**
 * Describe a Plan direction separately in both Plan North and True North frames
 * so rotated sites preserve plan-aligned cardinal labels alongside exact true
 * geographic compass bearings.
 */
export function describePlanOrientation(
  planAzimuthDeg: number,
  site: Pick<SiteFrame, "trueNorthDeg" | "planNorthLabel">,
): OrientationBearing {
  const planAz = Math.round(normalizeAzimuthDeg(planAzimuthDeg) * 100) / 100;
  const planCardinal = compassPoint4FromAzimuth(planAz);
  const trueAz = Math.round(planAzimuthToTrueAzimuthDeg(planAz, site.trueNorthDeg) * 100) / 100;
  const trueCardinal = compassPoint8FromAzimuth(trueAz);
  const trueDegRounded = Math.round(trueAz) % 360;
  const trueBearingLabel = `${trueCardinal} (${trueDegRounded}° True)`;
  const isRotatedFromTrueNorth = Math.abs(site.trueNorthDeg) > 0.05;
  const planTag = site.planNorthLabel?.trim();
  const planQualifier = planTag && planTag.toLowerCase() !== "plan north" ? planTag : "Plan";
  const displayLabel = isRotatedFromTrueNorth
    ? `${planCardinal} (${planQualifier}) / ${trueBearingLabel}`
    : `${planCardinal} (${trueDegRounded}° True)`;
  return {
    planAzimuthDeg: planAz === 0 ? 0 : planAz,
    planCardinal,
    trueAzimuthDeg: trueAz === 0 ? 0 : trueAz,
    trueCardinal,
    trueBearingLabel,
    displayLabel,
    isRotatedFromTrueNorth,
  };
}
