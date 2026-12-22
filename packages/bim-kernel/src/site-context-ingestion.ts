import { isReadonlyArray } from "./is-readonly-array";
import { sha256HexOf } from "./authorship/canonical";
import { canonicalJson } from "./canonical";
import type {
  SiteContextMassing,
  SiteElement,
  SiteImageryDrape,
} from "./site";
import type { Vec2 } from "./types";

/**
 * Pure offline-first geodetic transforms and site-context ingestion helpers:
 *   - WGS84 (latitude/longitude) <-> local site millimetres (respecting
 *     `SiteElement.trueNorthDeg` and `SiteElement.basePoint`)
 *   - GeoJSON Polygon / MultiPolygon footprints -> `SiteContextMassing[]`
 *   - Gridded DEM elevation rasters -> local `(xMm, yMm, elevationMm)` points
 *   - Web Mercator Slippy tile / WGS84 bounds -> `SiteImageryDrape`
 *
 * Host servers (or local dev servers) fetch remote GIS providers behind an
 * explicit host port and pass raw GeoJSON / DEM / imagery payloads here so
 * the kernel and scripts stay 100% deterministic and network-free.
 */

const WGS84_SEMI_MAJOR_M = 6_378_137.0;
const WGS84_FLATTENING = 1 / 298.257_223_563;
const WGS84_ECC2 = 2 * WGS84_FLATTENING - WGS84_FLATTENING * WGS84_FLATTENING;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const FEET_TO_MM = 304.8;

/** Georeferenced origin anchoring WGS84 coordinates to local model millimetres. */
export interface SiteGeoOrigin {
  readonly latitudeDeg: number;
  readonly longitudeDeg: number;
  /** Site datum elevation above mean sea level in millimetres (default 0). */
  readonly elevationMm?: number;
  /** Degrees clockwise from plan north (+Y) to true north (default 0). */
  readonly trueNorthDeg?: number;
  /** Model plan coordinates (mm) corresponding to `(latitudeDeg, longitudeDeg)` (default `{ x: 0, y: 0 }`). */
  readonly basePointMm?: Vec2;
}

/** Axis-aligned WGS84 geographic bounding box in decimal degrees. */
export interface GeoBoundingBoxWgs84 {
  readonly south: number;
  readonly west: number;
  readonly north: number;
  readonly east: number;
}

/** Row-major (north-to-south, west-to-east) gridded elevation raster in metres. */
export interface DemElevationGrid {
  /** Tagged grids are complete. Source resolution can differ from the sampling interval. */
  readonly demSource?: { readonly kind: "live" | "synthetic"; readonly provider: string; readonly resolutionM: number; readonly spacingM: number; readonly surface?: "DSM" | "DTM"; readonly notice?: string };
  readonly cols: number;
  readonly rows: number;
  readonly boundsWgs84: GeoBoundingBoxWgs84;
  /** `cols * rows` elevation samples in metres (row 0 = north edge, col 0 = west edge). */
  readonly elevationsM: readonly number[];
  /** Optional vertical datum adjustment added to every sample before subtracting site elevation (m). */
  readonly datumOffsetM?: number;
  /** Optional sentinel value indicating missing elevation samples (e.g. `-9999`). */
  readonly nodataValue?: number;
}

/** Preserve live provenance on the native surface through editor, kit and pack imports. */
export function demSurfaceProperties(grid: DemElevationGrid, name?: string): { name: string; sourceNotice?: string } {
  const source = grid.demSource;
  if (!source) return { name: name ?? "Existing Ground (DEM)" };
  const spacing = `${source.spacingM.toFixed(1)} m spacing`;
  const provider = source.provider.trim().slice(0, 42);
  const warning = source.kind === "live" ? " · approximate, not survey" : "";
  const label = source.kind === "live"
    ? `Live DEM · ${provider} ≈${source.resolutionM} m${source.surface ? " " + source.surface : ""} · ${spacing}`
    : `Synthetic DEM · ${provider} ${source.resolutionM} m · ${spacing}${name ? " · " + name : ""}`;
  // The name is a short display string. Keep the provider's entire credit separately.
  return { name: label.slice(0, 120 - warning.length) + warning, ...(source.notice ? { sourceNotice: source.notice } : {}) };
}

/** Local model-space elevation sample point ready for TIN surface builders. */
export interface LocalDemSamplePoint {
  readonly id: string;
  readonly xMm: number;
  readonly yMm: number;
  readonly elevationMm: number;
}

/** Geo-referenced imagery descriptor returned by a site-context provider. */
export interface SiteContextImageryPayload {
  readonly uri: string;
  readonly boundsWgs84: GeoBoundingBoxWgs84;
  readonly opacity?: number;
}

/** Normalized payload returned by an `EditorSiteContextPort` / `/api/site-context` host endpoint. */
export interface SiteContextProviderBundle {
  /** True if any layer is simulated. A preview must never become existing site conditions. */
  readonly previewOnly?: boolean;
  readonly buildingsGeoJson?: unknown;
  readonly demGrid?: DemElevationGrid;
  /** Included even when incomplete coverage prevents returning a grid. */
  readonly demCoverage?: {
    readonly dimension: number;
    readonly spacingM: number;
    readonly requested: number;
    readonly attempted: number;
    readonly received: number;
    readonly batches: number;
    readonly status: "complete" | "partial" | "unavailable" | "timeout" | "quota" | "denied";
  };
  readonly imagery?: SiteContextImageryPayload;
  readonly attribution?: string;
  readonly provider?: string;
}

/** A mixed provider bundle is preview-only even if its legacy flag says otherwise. */
export function isSiteContextPreviewOnly(bundle: { readonly provider?: unknown; readonly previewOnly?: unknown }): boolean {
  const { provider, previewOnly } = bundle;
  if (previewOnly !== undefined && previewOnly !== false) return true;
  if (provider === undefined) return false;
  return typeof provider !== "string" ||
    provider.split("+").some((layer) => layer.trim().toLowerCase() === "local-synthetic");
}

const FETCHED_PREFIX = "ctx-mass:fetch:v1:";
const MAX_SITE_MASSING = 256; // set_site_visual_context.surroundingMassing

/** Only ids explicitly created for a fetched layer can be removed by its next refresh. */
export function isFetchedSiteMassingId(id: string): boolean {
  return id.startsWith(FETCHED_PREFIX);
}

/** Transient GeoJSON identity. Never infer a source from a label or delete a saved footprint. */
export interface SiteMassingSource {
  readonly incompatibleIds: readonly string[];
  readonly partPrefix: string;
  readonly legacyPartPrefix?: string;
  readonly overflowPrefix?: string;
  readonly partCount: number;
}

/** Re-imported footprints supersede matching ids while unrelated context remains in place. */
export function mergeSiteMassing(
  existing: readonly SiteContextMassing[],
  incoming: readonly SiteContextMassing[],
  sources: readonly SiteMassingSource[] = [],
): SiteContextMassing[] {
  // A single Polygon and the numbered parts of a MultiPolygon do not share
  // slots. Reject an ambiguous merge before it leaves obsolete parts behind.
  const counts = new Map<string, number>();
  for (const source of sources) {
    const previous = counts.get(source.partPrefix);
    if (previous !== undefined && previous !== source.partCount) {
      throw new Error("A building ID has conflicting part counts. Give each feature its own ID before importing.");
    }
    counts.set(source.partPrefix, source.partCount);
    if (source.overflowPrefix) counts.set(source.overflowPrefix, source.partCount);
    // A numbered legacy slot could also have been a standalone feature.
    if (source.legacyPartPrefix) counts.set(source.legacyPartPrefix, 1);
  }
  const incompatible = new Set(sources.flatMap((source) => source.incompatibleIds));
  for (const { id } of existing) {
    const split = id.lastIndexOf("-") + 1;
    const count = counts.get(id.slice(0, split));
    const part = id.slice(split);
    if (incompatible.has(id) || (count && /^[1-9]\d*$/.test(part) && (count === 1 || Number(part) > count))) {
      throw new Error(`Import would leave an unmatched footprint "${id}". Review the feature's parts and ambiguous legacy IDs before replacing site context.`);
    }
  }
  const slots = new Map(existing.map((item, index) => [item.id, index]));
  const merged = [...existing];
  for (const item of incoming) {
    const slot = slots.get(item.id);
    if (slot === undefined) merged.push(item);
    else {
      // Older imports collapsed punctuation and used the same hyphen for part
      // numbers. Without provenance a changed building-a or campus-1 could
      // overwrite building/a or an unrelated single feature named campus-1.
      if (/^ctx-mass-[A-Za-z0-9_]*-[A-Za-z0-9_-]*$/.test(item.id) &&
          canonicalJson(existing[slot]) !== canonicalJson(item)) {
        throw new Error(`Ambiguous legacy building ID "${item.id}". Review the saved footprint and use a distinct feature ID or explicitly replace the layer.`);
      }
      merged[slot] = item;
      slots.delete(item.id); // Keep duplicate incoming ids visible to command validation.
    }
  }
  if (merged.length > MAX_SITE_MASSING) {
    const available = Math.max(0, MAX_SITE_MASSING - existing.length);
    throw new Error(`This import would leave ${merged.length} buildings. The site limit is ${MAX_SITE_MASSING}. There is room for ${available} new footprint${available === 1 ? "" : "s"}.`);
  }
  return merged;
}

/** Options controlling GeoJSON footprint ingestion into `SiteContextMassing[]`. */
export interface IngestMassingGeoJsonOptions {
  /** Separate managed fetch results and ambiguous manual keys from legacy snapshot IDs. */
  readonly source?: "fetch" | "manual";
  /** Fallback extrusion height when neither `height` nor `levels` exists (mm, default 9000). */
  readonly defaultHeightMm?: number;
  /** Assumed floor-to-floor height when only `building:levels` / `levels` is present (mm, default 3600). */
  readonly floorHeightMm?: number;
  /** Maximum number of footprints retained, ordered nearest-first (default 250). */
  readonly maxFootprints?: number;
  /** Exclude footprints whose centroid is closer than this radius to the site origin (mm, default 0). */
  readonly excludeRadiusMm?: number;
  /** Optional default registered material id for ingested massing blocks. */
  readonly defaultMaterialId?: string;
  /** Optional ID prefix (default `"ctx-mass"`). */
  readonly idPrefix?: string;
}

/** Options controlling DEM grid sampling to local TIN input points. */
export interface IngestDemGridOptions {
  /** Maximum samples per axis on untagged grids (default 24). Tagged grids keep every sample. */
  readonly maxGridDim?: number;
  /** Optional ID prefix for generated sample points (default `"dem"`). */
  readonly idPrefix?: string;
}

function roundMm(value: number): number {
  return Math.round(value * 10) / 10;
}

function metersPerDegreeAtLat(latitudeDeg: number): { readonly metersPerDegLat: number; readonly metersPerDegLon: number } {
  const latRad = latitudeDeg * DEG_TO_RAD;
  const sinLat = Math.sin(latRad);
  const cosLat = Math.cos(latRad);
  const denom = Math.sqrt(Math.max(1e-12, 1 - WGS84_ECC2 * sinLat * sinLat));
  const primeVertical = WGS84_SEMI_MAJOR_M / denom;
  const meridional = (WGS84_SEMI_MAJOR_M * (1 - WGS84_ECC2)) / (denom * denom * denom);
  return {
    metersPerDegLat: meridional * DEG_TO_RAD,
    metersPerDegLon: Math.max(1e-6, primeVertical * Math.abs(cosLat) * DEG_TO_RAD),
  };
}

/** Extract a `SiteGeoOrigin` from a `SiteElement` or `SiteFrame` (returns `null` when `site.location` is absent). */
export function siteOriginFromElement(
  site: Pick<SiteElement, "location" | "trueNorthDeg" | "basePoint"> | null | undefined,
): SiteGeoOrigin | null {
  if (!site?.location) return null;
  const { latitudeDeg, longitudeDeg, elevationMm } = site.location;
  if (!Number.isFinite(latitudeDeg) || !Number.isFinite(longitudeDeg)) return null;
  return {
    latitudeDeg,
    longitudeDeg,
    elevationMm: Number.isFinite(elevationMm) ? elevationMm : 0,
    trueNorthDeg: Number.isFinite(site.trueNorthDeg) ? site.trueNorthDeg : 0,
    basePointMm: { x: site.basePoint.x, y: site.basePoint.y },
  };
}

/**
 * Convert a WGS84 `(latitudeDeg, longitudeDeg)` point into local model plan
 * coordinates `(x, y)` in millimetres using a local WGS84 tangent plane
 * rotated by `-trueNorthDeg` and offset by `basePointMm`.
 *
 * Consistent with `SiteElement`: `trueNorthDeg` is clockwise from plan +Y to true north.
 */
export function wgs84ToLocalSiteMm(latitudeDeg: number, longitudeDeg: number, origin: SiteGeoOrigin): Vec2 {
  const { metersPerDegLat, metersPerDegLon } = metersPerDegreeAtLat(origin.latitudeDeg);
  const eastMm = (longitudeDeg - origin.longitudeDeg) * metersPerDegLon * 1000;
  const northMm = (latitudeDeg - origin.latitudeDeg) * metersPerDegLat * 1000;

  // Inverse of Rz(trueNorthDeg): rotate clockwise by trueNorthDeg (i.e. CCW by -trueNorthDeg)
  const theta = (origin.trueNorthDeg ?? 0) * DEG_TO_RAD;
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);
  const planX = eastMm * cosT + northMm * sinT;
  const planY = -eastMm * sinT + northMm * cosT;

  const baseX = origin.basePointMm?.x ?? 0;
  const baseY = origin.basePointMm?.y ?? 0;
  return {
    x: roundMm(planX + baseX),
    y: roundMm(planY + baseY),
  };
}

/** Convert local model plan coordinates `(xMm, yMm)` back into WGS84 `(latitudeDeg, longitudeDeg)`. */
export function localSiteMmToWgs84(
  xMm: number,
  yMm: number,
  origin: SiteGeoOrigin,
): { readonly latitudeDeg: number; readonly longitudeDeg: number } {
  const baseX = origin.basePointMm?.x ?? 0;
  const baseY = origin.basePointMm?.y ?? 0;
  const dx = xMm - baseX;
  const dy = yMm - baseY;

  const theta = (origin.trueNorthDeg ?? 0) * DEG_TO_RAD;
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);
  const eastMm = dx * cosT - dy * sinT;
  const northMm = dx * sinT + dy * cosT;

  const { metersPerDegLat, metersPerDegLon } = metersPerDegreeAtLat(origin.latitudeDeg);
  return {
    latitudeDeg: origin.latitudeDeg + northMm / 1000 / metersPerDegLat,
    longitudeDeg: origin.longitudeDeg + eastMm / 1000 / metersPerDegLon,
  };
}

/** Compute a WGS84 bounding box centered on `origin` extending `radiusM` metres in each cardinal direction. */
export function siteBoundingBoxWgs84(origin: SiteGeoOrigin, radiusM: number): GeoBoundingBoxWgs84 {
  const safeRadius = Math.max(10, Math.min(25_000, Number.isFinite(radiusM) ? radiusM : 150));
  const { metersPerDegLat, metersPerDegLon } = metersPerDegreeAtLat(origin.latitudeDeg);
  const dLat = safeRadius / metersPerDegLat;
  const dLon = safeRadius / metersPerDegLon;
  return {
    south: Math.max(-85, origin.latitudeDeg - dLat),
    north: Math.min(85, origin.latitudeDeg + dLat),
    west: origin.longitudeDeg - dLon,
    east: origin.longitudeDeg + dLon,
  };
}

/** Convert WGS84 coordinates to Web Mercator Slippy Map tile coordinates `(z, x, y)`. */
export function latLonToWebMercatorTile(
  latitudeDeg: number,
  longitudeDeg: number,
  zoom: number,
): { readonly z: number; readonly x: number; readonly y: number } {
  const z = Math.max(0, Math.min(22, Math.floor(zoom)));
  const n = Math.pow(2, z);
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, latitudeDeg));
  const latRad = clampedLat * DEG_TO_RAD;
  const x = Math.floor(((longitudeDeg + 180) / 360) * n);
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  return {
    z,
    x: Math.max(0, Math.min(n - 1, x)),
    y: Math.max(0, Math.min(n - 1, y)),
  };
}

/** Compute the WGS84 geographic bounding box of a Web Mercator Slippy Map tile `(z, x, y)`. */
export function webMercatorTileBoundsWgs84(z: number, x: number, y: number): GeoBoundingBoxWgs84 {
  const n = Math.pow(2, Math.max(0, Math.min(22, Math.floor(z))));
  const west = (x / n) * 360 - 180;
  const east = ((x + 1) / n) * 360 - 180;
  const north = Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * RAD_TO_DEG;
  const south = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 1)) / n))) * RAD_TO_DEG;
  return { south, west, north, east };
}

/** Credit and source facts carried with a site imagery drape (`SiteImageryDrape`). */
export interface SiteImageryCredit {
  readonly attribution?: string;
  readonly provider?: string;
  readonly capturedOn?: string;
  readonly license?: string;
}

/** Options shared by the site imagery drape builders. */
export interface SiteImageryDrapeOptions extends SiteImageryCredit {
  /** Blend opacity, clamped to [0.05, 1]. */
  readonly opacity?: number;
}

function drapeFromCentre(
  uri: string,
  centre: Vec2,
  widthMm: number,
  heightMm: number,
  rotationDeg: number,
  opts: SiteImageryDrapeOptions | undefined,
): SiteImageryDrape {
  const w = Math.max(widthMm, 1000);
  const h = Math.max(heightMm, 1000);
  const opacity = opts?.opacity !== undefined && Number.isFinite(opts.opacity)
    ? Math.max(0.05, Math.min(1, opts.opacity))
    : undefined;
  const turn = Number.isFinite(rotationDeg) ? Math.round(rotationDeg * 10000) / 10000 : 0;
  const credit = (key: keyof SiteImageryCredit) => {
    const v = opts?.[key]?.trim();
    return v ? { [key]: v } : {};
  };
  return {
    uri,
    boundsMm: {
      minX: roundMm(centre.x - w / 2),
      minY: roundMm(centre.y - h / 2),
      maxX: roundMm(centre.x + w / 2),
      maxY: roundMm(centre.y + h / 2),
    },
    ...(opacity !== undefined ? { opacity } : {}),
    ...(turn !== 0 ? { rotationDeg: turn } : {}),
    ...credit("attribution"),
    ...credit("provider"),
    ...credit("capturedOn"),
    ...credit("license"),
  };
}

/**
 * Map a north-up, geo-referenced (equirectangular) image and its WGS84
 * bounding box to a local-site `SiteImageryDrape`: the picture's centre lands
 * where its centre is on the ground, its width and height are its true ground
 * size at that latitude, and it turns by `-trueNorthDeg` so north stays north
 * on a site whose plan north is not true north.
 */
export function buildSiteImageryDrapeFromGeoBounds(
  uri: string,
  boundsWgs84: GeoBoundingBoxWgs84,
  origin: SiteGeoOrigin,
  opts?: SiteImageryDrapeOptions,
): SiteImageryDrape {
  const midLat = (boundsWgs84.south + boundsWgs84.north) / 2;
  const centre = wgs84ToLocalSiteMm(midLat, (boundsWgs84.west + boundsWgs84.east) / 2, origin);
  const { metersPerDegLat, metersPerDegLon } = metersPerDegreeAtLat(midLat);
  const widthMm = Math.abs(boundsWgs84.east - boundsWgs84.west) * metersPerDegLon * 1000;
  const heightMm = Math.abs(boundsWgs84.north - boundsWgs84.south) * metersPerDegLat * 1000;
  return drapeFromCentre(uri, centre, widthMm, heightMm, -(origin.trueNorthDeg ?? 0), opts);
}

/** A grid-north-up image's bounding box in the site's projected CRS (State Plane, UTM), in the CRS's linear unit. */
export interface ProjectedImageryBounds {
  readonly minEasting: number;
  readonly minNorthing: number;
  readonly maxEasting: number;
  readonly maxNorthing: number;
  /** The CRS's linear unit. Absent: the site CRS's `linearUnit`, else metres. */
  readonly unit?: "m" | "ft" | "ftUS";
}

/** Millimetres per projected-CRS linear unit. */
export function projectedUnitMm(unit: "m" | "ft" | "ftUS"): number {
  return unit === "m" ? 1000 : unit === "ft" ? FEET_TO_MM : 1_200_000 / 3937;
}

/**
 * Map a grid-north-up image whose bounding box is in the site's projected CRS
 * to a local-site `SiteImageryDrape` through the site's shared coordinates
 * (`basePointShared` is the project base point's easting/northing in mm). The
 * picture turns by `-trueNorthDeg`, the same turn `sharedToModel` applies.
 */
export function buildSiteImageryDrapeFromProjectedBounds(
  uri: string,
  bounds: ProjectedImageryBounds,
  site: {
    readonly basePoint: { readonly x: number; readonly y: number };
    readonly basePointShared: { readonly eastWest: number; readonly northSouth: number };
    readonly trueNorthDeg: number;
    readonly crs?: { readonly linearUnit?: string };
  },
  opts?: SiteImageryDrapeOptions,
): SiteImageryDrape {
  const siteUnit = site.crs?.linearUnit;
  const unit = bounds.unit ?? (siteUnit === "ft" || siteUnit === "ftUS" || siteUnit === "m" ? siteUnit : "m");
  const k = projectedUnitMm(unit);
  const e = ((bounds.minEasting + bounds.maxEasting) / 2) * k - site.basePointShared.eastWest;
  const n = ((bounds.minNorthing + bounds.maxNorthing) / 2) * k - site.basePointShared.northSouth;
  // sharedToModel: rotate (e, n) by -trueNorthDeg about the base point.
  const a = (-site.trueNorthDeg * Math.PI) / 180;
  const centre = {
    x: site.basePoint.x + e * Math.cos(a) - n * Math.sin(a),
    y: site.basePoint.y + e * Math.sin(a) + n * Math.cos(a),
  };
  const widthMm = Math.abs(bounds.maxEasting - bounds.minEasting) * k;
  const heightMm = Math.abs(bounds.maxNorthing - bounds.minNorthing) * k;
  return drapeFromCentre(uri, centre, widthMm, heightMm, -site.trueNorthDeg, opts);
}

function parseLengthMmFromTag(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return raw * 1000;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  const ftIn = /^(\d+(?:\.\d+)?)\s*(?:'|ft)\s*(\d+(?:\.\d+)?)?\s*(?:"|in)?$/.exec(trimmed);
  if (ftIn) {
    const feet = Number(ftIn[1]);
    const inches = ftIn[2] ? Number(ftIn[2]) : 0;
    if (Number.isFinite(feet) && Number.isFinite(inches)) {
      return (feet + inches / 12) * FEET_TO_MM;
    }
  }
  const numMatch = /^(-?\d+(?:\.\d+)?)\s*(mm|cm|m|ft|feet|')?$/.exec(trimmed);
  if (!numMatch) return null;
  const val = Number(numMatch[1]);
  if (!Number.isFinite(val)) return null;
  const unit = numMatch[2] ?? "m";
  if (unit === "mm") return val;
  if (unit === "cm") return val * 10;
  if (unit === "ft" || unit === "feet" || unit === "'") return val * FEET_TO_MM;
  return val * 1000;
}

// Preserve provider keys and ordinary GIS ids, including numbered MultiPolygon parts.
// Reserve their encodings and old anonymous sequence numbers so a lookalike id
// cannot silently replace an unrelated building. Colons never occurred in old keys.
function featureKey(id: string | number, part: number | undefined): string {
  const suffix = part === undefined ? "" : `-${part}`;
  if (typeof id === "string") {
    const osm = /^(way|relation)\/\d+$/.test(id);
    const key = (osm ? id.replace("/", "-") : id) + suffix;
    const reserved = /^(way|relation)-\d+(-\d+)?$/.test(key) || /(^|-)[1-9]\d*$/.test(id);
    if (osm || (/^[a-zA-Z0-9_-]+$/.test(id) && !reserved)) return key;
  }
  return `id:${sha256HexOf(JSON.stringify(id))}${suffix}`;
}

function longFootprintId(prefix: string, key: string): string {
  const namespace = isFetchedSiteMassingId(prefix) ? FETCHED_PREFIX : "";
  return `${namespace}ctx-mass-long:${sha256HexOf(JSON.stringify([prefix, key]))}`;
}

function footprintId(prefix: string, key: string, manual = false): string {
  const candidate = manual ? `${prefix}:manual:v1:${key}` : `${prefix}-${key}`;
  return candidate.length <= 120 ? candidate : longFootprintId(prefix, key);
}

// Compare two cyclic starts at a time. After k matching vertices, the losing
// start and its next k successors are all dominated. Each cursor advances at
// most one lap, including for periodic rings with many identical minima.
function leastRingRotation(vertices: readonly string[]): string {
  const n = vertices.length;
  let a = 0;
  let b = 1;
  let k = 0;
  while (a < n && b < n && k < n) {
    const left = vertices[(a + k) % n]!;
    const right = vertices[(b + k) % n]!;
    if (left === right) {
      k++;
      continue;
    }
    if (left > right) {
      a += k + 1;
      if (a === b) a++;
    } else {
      b += k + 1;
      if (a === b) b++;
    }
    k = 0;
  }
  const start = Math.min(a, b);
  return vertices.slice(start).concat(vertices.slice(0, start)).join(",");
}

// Use exact WGS84 vertices so identity is independent of the project transform.
function ringKey(vertices: readonly string[]): string {
  const ring = vertices.filter((vertex, i) => vertex !== vertices[i - 1]);
  if (ring[0] === ring[ring.length - 1]) ring.pop();
  const forward = leastRingRotation(ring);
  const reverse = leastRingRotation(ring.reverse());
  return `ring:${sha256HexOf(forward < reverse ? forward : reverse)}`;
}

function extractRingLocalMm(rawRing: unknown, origin: SiteGeoOrigin, vertices?: string[]): Vec2[] | null {
  if (!Array.isArray(rawRing) || rawRing.length < 3) return null;
  const pts: Vec2[] = [];
  for (const coord of rawRing) {
    if (!Array.isArray(coord) || coord.length < 2) continue;
    const lon = Number(coord[0]);
    const lat = Number(coord[1]);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    vertices?.push(JSON.stringify([lon, lat]));
    const local = wgs84ToLocalSiteMm(lat, lon, origin);
    const prev = pts[pts.length - 1];
    if (prev && Math.hypot(local.x - prev.x, local.y - prev.y) < 10) continue;
    pts.push(local);
  }
  if (pts.length >= 2) {
    const first = pts[0]!;
    const last = pts[pts.length - 1]!;
    if (Math.hypot(first.x - last.x, first.y - last.y) < 10) {
      pts.pop();
    }
  }
  return pts.length >= 3 ? pts : null;
}

function polygonCentroid(ring: readonly Vec2[]): Vec2 {
  let sx = 0;
  let sy = 0;
  for (const p of ring) {
    sx += p.x;
    sy += p.y;
  }
  return { x: sx / ring.length, y: sy / ring.length };
}

/**
 * Ingest a GeoJSON `FeatureCollection` (or `Feature` / array of features) of
 * `Polygon` / `MultiPolygon` footprints into local-site `SiteContextMassing[]`.
 *
 * Parses OSM / GIS height properties (`height`, `building:height`,
 * `building:levels`, `levels`, `min_height`, `name`) and converts WGS84 rings
 * into local model millimetres anchored to `origin`.
 */
export function ingestSiteMassingGeoJson(
  geojson: unknown,
  origin: SiteGeoOrigin,
  opts?: IngestMassingGeoJsonOptions,
): readonly SiteContextMassing[] {
  return prepareSiteMassingImport(geojson, origin, opts).massing;
}

/** Keep source cardinality separate from the filtered preview and the persisted command. */
export function prepareSiteMassingImport(
  geojson: unknown,
  origin: SiteGeoOrigin,
  opts?: IngestMassingGeoJsonOptions,
): { readonly massing: readonly SiteContextMassing[]; readonly sources: readonly SiteMassingSource[] } {
  const defaultHeightMm = opts?.defaultHeightMm ?? 9000;
  const floorHeightMm = opts?.floorHeightMm ?? 3600;
  const maxFootprints = Math.max(1, Math.min(2000, opts?.maxFootprints ?? 250));
  const excludeRadiusMm = Math.max(0, opts?.excludeRadiusMm ?? 0);
  const prefix = opts?.idPrefix ?? "ctx-mass";
  if (isFetchedSiteMassingId(prefix)) throw new Error(`The ${FETCHED_PREFIX} prefix is reserved for fetched site context.`);
  const idPrefix = opts?.source === "fetch" ? FETCHED_PREFIX + prefix : prefix;

  const rawFeatures: unknown[] = [];
  if (isReadonlyArray(geojson)) {
    rawFeatures.push(...geojson);
  } else if (geojson && typeof geojson === "object") {
    const obj = geojson as Record<string, unknown>;
    if (obj.type === "FeatureCollection" && isReadonlyArray(obj.features)) {
      rawFeatures.push(...obj.features);
    } else if (obj.type === "Feature") {
      rawFeatures.push(obj);
    } else if (obj.type === "Polygon" || obj.type === "MultiPolygon") {
      rawFeatures.push({ type: "Feature", geometry: obj, properties: {} });
    }
  }

  interface Candidate {
    readonly massing: SiteContextMassing;
    readonly source?: SiteMassingSource;
    readonly distMm: number;
  }
  const candidates: Candidate[] = [];
  const baseOriginX = origin.basePointMm?.x ?? 0;
  const baseOriginY = origin.basePointMm?.y ?? 0;

  for (const item of rawFeatures) {
    if (!item || typeof item !== "object") continue;
    const feature = item as Record<string, unknown>;
    const geom = feature.geometry as Record<string, unknown> | undefined;
    if (!geom || typeof geom !== "object") continue;
    const props = (feature.properties && typeof feature.properties === "object"
      ? (feature.properties as Record<string, unknown>)
      : {}) as Record<string, unknown>;

    const exteriorRings: unknown[] = [];
    if (geom.type === "Polygon" && Array.isArray(geom.coordinates) && geom.coordinates.length > 0) {
      exteriorRings.push(geom.coordinates[0]);
    } else if (geom.type === "MultiPolygon" && Array.isArray(geom.coordinates)) {
      for (const poly of geom.coordinates) {
        if (Array.isArray(poly) && poly.length > 0) exteriorRings.push(poly[0]);
      }
    }
    if (exteriorRings.length === 0) continue;

    // Resolve height (mm): explicit height -> levels * floorHeightMm -> defaultHeightMm
    let heightMm =
      parseLengthMmFromTag(props.height) ??
      parseLengthMmFromTag(props["building:height"]) ??
      parseLengthMmFromTag(props.height_m);
    if (heightMm === null || heightMm <= 0) {
      const levelsRaw = props["building:levels"] ?? props.levels ?? props.stories;
      const levelsNum = typeof levelsRaw === "number" ? levelsRaw : typeof levelsRaw === "string" ? Number(levelsRaw) : NaN;
      if (Number.isFinite(levelsNum) && levelsNum > 0) {
        heightMm = levelsNum * floorHeightMm;
      } else {
        heightMm = defaultHeightMm;
      }
    }
    heightMm = roundMm(Math.max(1000, Math.min(600_000, heightMm)));

    const minHeightMm =
      parseLengthMmFromTag(props.min_height) ??
      parseLengthMmFromTag(props["building:min_height"]);
    const baseElevationMm =
      minHeightMm !== null && Number.isFinite(minHeightMm) && minHeightMm >= 0
        ? roundMm(minHeightMm)
        : undefined;

    const rawLabel = props.name ?? props.label ?? props["addr:housenumber"];
    const label = typeof rawLabel === "string" && rawLabel.trim().length > 0 ? rawLabel.trim() : undefined;
    const sourceId = typeof feature.id === "string" || (typeof feature.id === "number" && Number.isFinite(feature.id))
      ? feature.id : undefined;

    // The part count comes from the original geometry, before distance, radius
    // and count filters. The encoder also distinguishes OSM and reserved ids.
    let source: SiteMassingSource | undefined;
    let singleId: string | undefined;
    if (sourceId !== undefined) {
      const key = featureKey(sourceId, undefined);
      const partKey = featureKey(sourceId, 1).slice(0, -2);
      // A hyphen can be a lossy legacy separator, including the one before
      // a part number. New manual imports need proof of identity on reimport.
      const manual = opts?.source === "manual" && !key.includes(":");
      singleId = footprintId(idPrefix, key, manual && (key.includes("-") || key === "0"));
      const legacyPartPrefix = `${idPrefix}-${partKey}-`;
      const partPrefix = manual ? `${idPrefix}:manual:v1:${partKey}-` : legacyPartPrefix;
      // Only hash an overflowing base. Keep the part number visible, even when
      // the only saved part was selected by a radius filter. Reserve 10 digits.
      const overflowPrefix = partPrefix.length + 10 > 120 ? `${longFootprintId(idPrefix, partKey)}-` : undefined;
      const incompatibleIds = exteriorRings.length > 1 ? [singleId] : [];
      const legacyId = footprintId(idPrefix, key);
      if (legacyId !== singleId) incompatibleIds.push(legacyId);
      if (partPrefix.length + 1 > 120) incompatibleIds.push(footprintId(idPrefix, `${partKey}-1`));
      source = {
        partPrefix, overflowPrefix, partCount: exteriorRings.length, incompatibleIds,
        ...(manual ? { legacyPartPrefix } : {}),
      };
    }
    for (let ri = 0; ri < exteriorRings.length; ri++) {
      const vertices: string[] | undefined = sourceId === undefined ? [] : undefined;
      const ring = extractRingLocalMm(exteriorRings[ri], origin, vertices);
      if (!ring) continue;
      const c = polygonCentroid(ring);
      const distMm = Math.hypot(c.x - baseOriginX, c.y - baseOriginY);
      if (excludeRadiusMm > 0 && distMm < excludeRadiusMm) continue;
      const id = source && source.partCount > 1
        ? `${source.partPrefix.length + String(ri + 1).length > 120 ? source.overflowPrefix : source.partPrefix}${ri + 1}`
        : singleId ?? footprintId(idPrefix, ringKey(vertices!));
      candidates.push({
        source,
        distMm,
        massing: {
          id,
          ...(label ? { label } : {}),
          outline: ring,
          ...(baseElevationMm !== undefined ? { baseElevationMm } : {}),
          heightMm,
          ...(opts?.defaultMaterialId ? { materialId: opts.defaultMaterialId } : {}),
        },
      });
    }
  }

  candidates.sort((a, b) => a.distMm - b.distMm || a.massing.id.localeCompare(b.massing.id));
  const selected = candidates.slice(0, maxFootprints);
  const sources = new Set<SiteMassingSource>();
  for (const item of selected) if (item.source) sources.add(item.source);
  return { massing: selected.map((c) => c.massing), sources: [...sources] };
}

/**
 * Sample a gridded WGS84 DEM elevation raster into local model-space
 * `(xMm, yMm, elevationMm)` points suitable for `civil.build_grading_surface`.
 */
export function ingestDemGridToLocalPoints(
  grid: DemElevationGrid,
  origin: SiteGeoOrigin,
  opts?: IngestDemGridOptions,
): {
  readonly points: readonly LocalDemSamplePoint[];
  readonly boundsMm: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number };
  readonly sampledCols: number;
  readonly sampledRows: number;
} {
  const cols = Math.floor(grid.cols);
  const rows = Math.floor(grid.rows);
  const { south, west, north, east } = grid.boundsWgs84;
  // Never silently decimate a complete live grid or triangulate across a missing live sample.
  if (grid.demSource && (cols !== grid.cols || rows !== grid.rows || cols < 2 || rows < 2 || cols > 64 || rows > 64 ||
      !(south >= -90 && north <= 90 && south < north && west >= -180 && east <= 180 && west < east) ||
      !Number.isFinite(grid.datumOffsetM ?? 0) || !grid.demSource.provider?.trim() ||
      !Number.isFinite(grid.demSource.spacingM) || grid.demSource.spacingM <= 0 ||
      !Number.isFinite(grid.demSource.resolutionM) || grid.demSource.resolutionM <= 0 ||
      grid.elevationsM.length !== cols * rows)) {
    throw new Error("A tagged DEM requires a complete grid up to 64 by 64 and positive resolution and spacing.");
  }
  if (cols < 2 || rows < 2 || grid.elevationsM.length < cols * rows) {
    return {
      points: [],
      boundsMm: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
      sampledCols: 0,
      sampledRows: 0,
    };
  }
  const maxDim = grid.demSource ? 64 : Math.max(2, Math.min(64, Math.floor(opts?.maxGridDim ?? 24)));
  const sampledCols = Math.min(cols, maxDim);
  const sampledRows = Math.min(rows, maxDim);
  const idPrefix = opts?.idPrefix ?? "dem";
  const siteElevMm = origin.elevationMm ?? 0;
  const datumOffsetM = grid.datumOffsetM ?? 0;

  const points: LocalDemSamplePoint[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (let sr = 0; sr < sampledRows; sr++) {
    const vr = sampledRows === 1 ? 0 : sr / (sampledRows - 1);
    const srcRow = Math.min(rows - 1, Math.round(vr * (rows - 1)));
    const lat = north - vr * (north - south);
    for (let sc = 0; sc < sampledCols; sc++) {
      const vc = sampledCols === 1 ? 0 : sc / (sampledCols - 1);
      const srcCol = Math.min(cols - 1, Math.round(vc * (cols - 1)));
      const lon = west + vc * (east - west);
      const elevM = grid.elevationsM[srcRow * cols + srcCol];
      if (typeof elevM !== "number" || !Number.isFinite(elevM) ||
          (grid.nodataValue !== undefined && Math.abs(elevM - grid.nodataValue) < 1e-6)) {
        if (grid.demSource) throw new Error("A tagged DEM requires a complete grid without missing elevations.");
        continue;
      }
      const local = wgs84ToLocalSiteMm(lat, lon, origin);
      const elevMm = roundMm((elevM + datumOffsetM) * 1000 - siteElevMm);
      if (local.x < minX) minX = local.x;
      if (local.y < minY) minY = local.y;
      if (local.x > maxX) maxX = local.x;
      if (local.y > maxY) maxY = local.y;
      points.push({
        id: `${idPrefix}-r${sr}-c${sc}`,
        xMm: local.x,
        yMm: local.y,
        elevationMm: elevMm,
      });
    }
  }

  return {
    points,
    boundsMm: points.length > 0
      ? { minX: roundMm(minX), minY: roundMm(minY), maxX: roundMm(maxX), maxY: roundMm(maxY) }
      : { minX: 0, minY: 0, maxX: 0, maxY: 0 },
    sampledCols,
    sampledRows,
  };
}

/**
 * Deterministic offline/local site-context bundle generator for localhost
 * demos, unit tests, and air-gapped environments. Produces realistic
 * surrounding urban-block GeoJSON footprints around a clear project parcel,
 * a gently sloped DEM grid, and a crisp raster/SVG aerial context map data URI.
 */
export function generateSyntheticSiteContextBundle(
  origin: SiteGeoOrigin,
  radiusM = 120,
  opts?: {
    readonly includeBuildings?: boolean;
    readonly includeTerrain?: boolean;
    readonly includeImagery?: boolean;
  },
): SiteContextProviderBundle {
  const includeBuildings = opts?.includeBuildings ?? true;
  const includeTerrain = opts?.includeTerrain ?? true;
  const includeImagery = opts?.includeImagery ?? true;
  const safeRadius = Math.max(40, Math.min(1000, Number.isFinite(radiusM) ? radiusM : 120));
  const boundsWgs84 = siteBoundingBoxWgs84(origin, safeRadius);
  const siteElevM = (origin.elevationMm ?? 0) / 1000;

  let buildingsGeoJson: unknown;
  if (includeBuildings) {
    // Place 8 deterministic neighboring footprints around an open central parcel
    const blocks: readonly { readonly id: string; readonly name: string; readonly cxM: number; readonly cyM: number; readonly wM: number; readonly dM: number; readonly levels: number }[] = [
      { id: "north-midrise", name: "North Commercial Block", cxM: 0, cyM: 46, wM: 34, dM: 18, levels: 4 },
      { id: "northeast-office", name: "NE Annex", cxM: 44, cyM: 38, wM: 22, dM: 20, levels: 3 },
      { id: "east-retail", name: "East Streetfront", cxM: 50, cyM: -4, wM: 18, dM: 32, levels: 2 },
      { id: "southeast-corner", name: "SE Corner Building", cxM: 42, cyM: -44, wM: 26, dM: 20, levels: 3 },
      { id: "south-plaza-block", name: "South Mixed-Use", cxM: -4, cyM: -48, wM: 36, dM: 18, levels: 5 },
      { id: "southwest-loft", name: "SW Loft", cxM: -46, cyM: -36, wM: 22, dM: 24, levels: 3 },
      { id: "west-civic", name: "West Context Hall", cxM: -52, cyM: 6, wM: 20, dM: 30, levels: 2 },
      { id: "northwest-studio", name: "NW Studio Block", cxM: -42, cyM: 44, wM: 24, dM: 18, levels: 4 },
    ];
    const features = blocks
      .filter((b) => Math.hypot(b.cxM, b.cyM) <= safeRadius * 0.92)
      .map((b) => {
        const hw = (b.wM * 1000) / 2;
        const hd = (b.dM * 1000) / 2;
        const cx = b.cxM * 1000;
        const cy = b.cyM * 1000;
        const corners = [
          localSiteMmToWgs84(cx - hw, cy - hd, origin),
          localSiteMmToWgs84(cx + hw, cy - hd, origin),
          localSiteMmToWgs84(cx + hw, cy + hd, origin),
          localSiteMmToWgs84(cx - hw, cy + hd, origin),
        ];
        const ring = [
          ...corners.map((c) => [c.longitudeDeg, c.latitudeDeg]),
          [corners[0]!.longitudeDeg, corners[0]!.latitudeDeg],
        ];
        return {
          type: "Feature",
          id: b.id,
          properties: {
            name: b.name,
            "building:levels": b.levels,
            height: `${b.levels * 3.8} m`,
          },
          geometry: {
            type: "Polygon",
            coordinates: [ring],
          },
        };
      });
    buildingsGeoJson = { type: "FeatureCollection", features };
  }

  let demGrid: DemElevationGrid | undefined;
  if (includeTerrain) {
    const cols = 13;
    const rows = 13;
    const elevationsM: number[] = [];
    for (let r = 0; r < rows; r++) {
      const ny = 1 - (2 * r) / (rows - 1); // +1 north -> -1 south
      for (let c = 0; c < cols; c++) {
        const nx = (2 * c) / (cols - 1) - 1; // -1 west -> +1 east
        // Gentle NW-to-SE site grade with subtle natural undulation, flattened near parcel center
        const distFromCenter = Math.hypot(nx, ny);
        const padBlend = Math.min(1, Math.max(0, (distFromCenter - 0.25) / 0.35));
        const slopeM = (-nx * 1.1 + ny * 1.4 + 0.35 * Math.sin(nx * 2.4) * Math.cos(ny * 2.1)) * padBlend;
        elevationsM.push(Math.round((siteElevM + slopeM) * 1000) / 1000);
      }
    }
    demGrid = {
      cols,
      rows,
      boundsWgs84,
      elevationsM,
    };
  }

  let imagery: SiteContextImageryPayload | undefined;
  if (includeImagery) {
    // 1x1 valid PNG data URI (neutral warm urban-ground tone) when no external raster tile server is configured
    const pngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAGElEQVR4nGP49+8fAwMDAwMDE5KQgQEYGABf0AQd8J6p2QAAAABJRU5ErkJggg==";
    imagery = {
      uri: `data:image/png;base64,${pngBase64}`,
      boundsWgs84,
      opacity: 0.88,
    };
  }

  return {
    ...(buildingsGeoJson ? { buildingsGeoJson } : {}),
    ...(demGrid ? { demGrid } : {}),
    ...(imagery ? { imagery } : {}),
    previewOnly: true,
    provider: "local-synthetic",
    attribution: "Synthetic local georeferenced site context (offline fallback)",
  };
}
