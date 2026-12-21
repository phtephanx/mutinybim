import { z } from "zod";
import { canonicalJson } from "../canonical";
import { peerReads } from "../elements/feature";
import { round } from "../geometry";
import { TrackedReader } from "../model";
import { GLOBAL_PARTITION } from "../partition";
import { draftElements } from "../store";
import {
  DEFAULT_SITE,
  SITE_CRS_FEATURE,
  SITE_ID,
  SITE_IMAGERY_MAX_URI_CHARS,
  SITE_LINEAR_UNITS,
  SITE_LOCATION_FEATURE,
  bearingDeg,
  modelToShared,
  normalizeAngleDeg,
  sharedToModel,
  siteOf,
  type SharedCoordinates,
  type SiteBenchmark,
  type SiteCrs,
  type SiteClimateRef,
  type SiteContextMassing,
  type SiteDesignCondition,
  type SiteElement,
  type SiteFrame,
  type SiteImageryDrape,
  type SiteLocation,
  type SitePoint,
  type SiteScatterGroup,
  type SurfaceDecal,
  type SiteVisualContext,
} from "../site";
import { asElementId, type ModelState } from "../types";
import { normalizeWorkingAngleDeg, workingAngleFromEdge } from "../work-frame";
import { finish, guard, refuse, type AuthoredWrite, type ExecuteResult } from "../command-core";

/**
 * Coordinates commands: move the project base point or the survey point, and
 * set true north. Two different things a person can mean by "move the origin":
 *
 * - move_point: the point moves on the model; the site does not. Every
 *   element keeps its shared coordinates; the point's own coordinates follow
 *   from where it now sits.
 * - relocate_project: the building moves on the site. Model coordinates (and
 *   so geometry, views and linked models) stay put; every element's shared
 *   coordinates change by the same move. The survey point stays on the site.
 *
 * Setting true north turns the building on the site about the project base
 * point (the base point keeps its coordinates; everything else's change).
 * Setting the working angle (`work-frame.ts`) changes only the direction
 * people draw in; no point's shared coordinates change.
 * All of them are ordinary commands: attributed, conflicting on the site's
 * fields, and undoable.
 */

/** Shared coordinates can be state-plane sized: hundreds of kilometres. */
const MAX_COORD_MM = 1e11;
const coord = z.number().finite().min(-MAX_COORD_MM).max(MAX_COORD_MM);
const point3 = z.object({ x: coord, y: coord, z: coord });
const shared = z.object({ eastWest: coord, northSouth: coord, elevation: coord });
const vec2 = z.object({ x: coord, y: coord });
const mode = z.enum(["move_point", "relocate_project"]);

const siteBenchmarkSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    name: z.string().trim().min(1).max(200),
    elevationMm: coord,
    eastingMm: coord.optional(),
    northingMm: coord.optional(),
    description: z.string().trim().max(400).optional(),
  })
  .strict();

const siteCrsFields = {
  crsCode: z.string().trim().min(1).max(120).nullable().optional(),
  crsLabel: z.string().trim().min(1).max(240).nullable().optional(),
  horizontalDatum: z.string().trim().min(1).max(120).nullable().optional(),
  verticalDatum: z.string().trim().min(1).max(120).nullable().optional(),
  linearUnit: z.enum(SITE_LINEAR_UNITS).nullable().optional(),
  gridScaleFactor: z.number().finite().positive().nullable().optional(),
  benchmarks: z.array(siteBenchmarkSchema).max(200).nullable().optional(),
} as const;

const siteCrsInputSchema = z.object(siteCrsFields).strict();
const siteLocationSchema = z
  .object({
    latitudeDeg: z.number().finite().min(-90).max(90),
    longitudeDeg: z.number().finite().min(-180).max(180),
    elevationMm: z.number().finite().min(-500_000).max(9_000_000).optional(),
    timeZoneOffsetHours: z.number().finite().min(-12).max(14).optional(),
    label: z.string().trim().min(1).max(160).optional(),
  })
  .strict();

const siteClimateSchema = z
  .object({
    climateZone: z.string().trim().min(1).max(32).optional(),
    weatherAssetRef: z.string().trim().min(1).max(240).optional(),
    stationId: z.string().trim().min(1).max(64).optional(),
    stationName: z.string().trim().min(1).max(160).optional(),
    source: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

const siteDesignConditionSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    label: z.string().trim().min(1).max(120),
    season: z.string().trim().min(1).max(32),
    basis: z.string().trim().min(1).max(48).optional(),
    dryBulbC: z.number().finite().min(-90).max(70),
    wetBulbC: z.number().finite().min(-90).max(60).optional(),
    dewPointC: z.number().finite().min(-90).max(60).optional(),
    enthalpyKJPerKg: z.number().finite().min(-120).max(500).optional(),
    relativeHumidity: z.number().finite().min(0).max(1).optional(),
    dailyRangeC: z.number().finite().min(0).max(50).optional(),
    month: z.number().int().min(1).max(12).optional(),
    day: z.number().int().min(1).max(31).optional(),
    windSpeedMPerS: z.number().finite().min(0).max(100).optional(),
    windDirectionDeg: z.number().finite().min(0).max(360).optional(),
    skyClearness: z.number().finite().min(0).max(1.2).optional(),
  })
  .strict();

export const siteCommandSchemas = [
  z.object({
    type: z.literal("set_project_origin"),
    mode,
    /** New model position of the project base point (mm). move_point needs it. */
    position: point3.optional(),
    /** The base point's new shared coordinates (relocate_project only). */
    shared: shared.optional(),
  }),
  z.object({
    type: z.literal("set_true_north"),
    /** Degrees clockwise from plan north to true north. */
    angleDeg: z.number().finite().min(-3600).max(3600).optional(),
    /** Or pick two plan points: true north runs from `from` toward `to`. */
    from: vec2.optional(),
    to: vec2.optional(),
    /** Optional human-readable Plan North label for sheets and orientation reports (pass null to clear). */
    planNorthLabel: z.string().trim().max(80).nullable().optional(),
  }),
  z.object({
    type: z.literal("set_working_angle"),
    /** Degrees counter-clockwise from model east to the direction people draw in. Kept in (−45, 45]; 0 puts it back square to the model. */
    angleDeg: z.number().finite().min(-3600).max(3600).optional(),
    /** Or two plan points along a building edge (a wall, a slab edge): the working axes turn square to that edge. */
    from: vec2.optional(),
    to: vec2.optional(),
  }),
  z.object({
    type: z.literal("set_survey_point"),
    mode,
    /** New model position of the survey point (mm). move_point needs it. */
    position: point3.optional(),
    /** The survey point's new shared coordinates (relocate_project only). */
    shared: shared.optional(),
  }),
  z.object({
    type: z.literal("set_site_crs"),
    /** Full or partial CRS patch, or null to clear the site CRS metadata. */
    crs: siteCrsInputSchema.nullable().optional(),
    ...siteCrsFields,
  }),
  z.object({
    type: z.literal("set_site_location"),
    /** Geographic coordinates (WGS84) and elevation. Pass `null` to clear. */
    location: siteLocationSchema.nullable().optional(),
    /** Pinned climate zone and weather reference. Pass `null` to clear. */
    climate: siteClimateSchema.nullable().optional(),
    /** Design-day weather conditions (max 12). Pass `null` or `[]` to clear. */
    designConditions: z.array(siteDesignConditionSchema).max(12).nullable().optional(),
  }),
  z.object({
    type: z.literal("set_site_visual_context"),
    /** Georeferenced imagery drape (`null` to clear). */
    imageryDrape: z
      .object({
        uri: z.string().min(1).max(SITE_IMAGERY_MAX_URI_CHARS),
        boundsMm: z.object({
          minX: z.number().finite(),
          minY: z.number().finite(),
          maxX: z.number().finite(),
          maxY: z.number().finite(),
        }),
        opacity: z.number().finite().gt(0).lte(1).optional(),
        /** Counter-clockwise turn about the centre of `boundsMm`, plan degrees. */
        rotationDeg: z.number().finite().min(-360).max(360).optional(),
        attribution: z.string().trim().min(1).max(300).optional(),
        provider: z.string().trim().min(1).max(80).optional(),
        capturedOn: z.string().trim().min(1).max(40).optional(),
        license: z.string().trim().min(1).max(120).optional(),
      })
      .nullable()
      .optional(),
    /** Surrounding context massing footprints (`null` or `[]` to clear). */
    surroundingMassing: z
      .array(
        z.object({
          id: z.string().min(1).max(120),
          label: z.string().max(120).optional(),
          outline: z.array(z.object({ x: z.number().finite(), y: z.number().finite() })).min(3).max(256),
          baseElevationMm: z.number().finite().optional(),
          heightMm: z.number().finite().gt(0).lte(2_000_000),
          materialId: z.string().min(1).max(120).optional(),
        }),
      )
      .max(256)
      .nullable()
      .optional(),
    /** GPU-instanced site visual scatter groups (`null` or `[]` to clear). */
    scatterGroups: z
      .array(
        z.object({
          id: z.string().min(1).max(120),
          assetId: z.string().min(1).max(160),
          label: z.string().max(120).optional(),
          instances: z
            .array(
              z.object({
                x: z.number().finite(),
                y: z.number().finite(),
                z: z.number().finite().optional(),
                scale: z.number().finite().gt(0).lte(100).optional(),
                rotationDeg: z.number().finite().optional(),
              }),
            )
            .max(2000),
        }),
      )
      .max(64)
      .nullable()
      .optional(),
    /** Projected flat graphic decals (signage, artwork, striping, markings; `null` or `[]` to clear). */
    decals: z
      .array(
        z.object({
          id: z.string().min(1).max(120),
          label: z.string().max(120).optional(),
          imageUri: z.string().min(1).max(200_000),
          positionMm: z.object({ x: z.number().finite(), y: z.number().finite(), z: z.number().finite() }),
          normal: z.object({ x: z.number().finite(), y: z.number().finite(), z: z.number().finite() }),
          widthMm: z.number().finite().gt(0).lte(200_000),
          heightMm: z.number().finite().gt(0).lte(200_000),
          rotationDeg: z.number().finite().optional(),
          opacity: z.number().finite().gt(0).lte(1).optional(),
          roughness: z.number().finite().min(0).max(1).optional(),
          kind: z.enum(["signage", "artwork", "marking", "pavement", "custom"]).optional(),
        }),
      )
      .max(256)
      .nullable()
      .optional(),
  }),
] as const;

export type SiteCommand = z.infer<(typeof siteCommandSchemas)[number]>;

const SITE_COMMAND_TYPES: ReadonlySet<string> = new Set(siteCommandSchemas.map((s) => s.shape.type.value));

export function isSiteCommand(command: { readonly type: string }): command is SiteCommand {
  return SITE_COMMAND_TYPES.has(command.type);
}

const roundPoint = (p: SitePoint): SitePoint => ({ x: round(p.x), y: round(p.y), z: round(p.z) });
const roundShared = (s: SharedCoordinates): SharedCoordinates => ({ eastWest: round(s.eastWest), northSouth: round(s.northSouth), elevation: round(s.elevation) });
const samePoint = (a: SitePoint, b: SitePoint) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6 && Math.abs(a.z - b.z) < 1e-6;
const sameShared = (a: SharedCoordinates, b: SharedCoordinates) =>
  Math.abs(a.eastWest - b.eastWest) < 1e-6 && Math.abs(a.northSouth - b.northSouth) < 1e-6 && Math.abs(a.elevation - b.elevation) < 1e-6;

/** The survey point keeps its place on the site when the site moves under the building. */
function surveyFollowsSite(before: SiteFrame, after: Omit<SiteFrame, "surveyPoint">): SitePoint {
  return roundPoint(sharedToModel({ ...after, surveyPoint: before.surveyPoint }, modelToShared(before, before.surveyPoint)));
}

type SiteCrsPatch = z.infer<typeof siteCrsInputSchema>;

function normalizeBenchmarks(list: readonly z.infer<typeof siteBenchmarkSchema>[]): readonly SiteBenchmark[] {
  const seen = new Set<string>();
  const out: SiteBenchmark[] = [];
  for (const b of list) {
    if (seen.has(b.id)) refuse("invalid_value", `Duplicate benchmark id "${b.id}": each site benchmark needs a unique id`);
    seen.add(b.id);
    out.push({
      id: b.id,
      name: b.name,
      elevationMm: round(b.elevationMm),
      ...(b.eastingMm !== undefined ? { eastingMm: round(b.eastingMm) } : {}),
      ...(b.northingMm !== undefined ? { northingMm: round(b.northingMm) } : {}),
      ...(b.description !== undefined && b.description !== "" ? { description: b.description } : {}),
    });
  }
  return out;
}

/** Whether a CRS edit changes the saved reference, using the same
 * normalization as set_site_crs. A caller can relocate an existing project
 * vertically without first issuing a rejected, unchanged CRS command. */
export function siteCrsWouldChange(before: SiteCrs | undefined, patch: SiteCrs): boolean {
  const parsed = siteCrsInputSchema.safeParse(patch);
  return !parsed.success || canonicalJson(mergeSiteCrs(before, parsed.data) ?? null) !== canonicalJson(before ?? null);
}

function mergeSiteCrs(before: SiteCrs | undefined, patch: SiteCrsPatch): SiteCrs | undefined {
  const crsCode = patch.crsCode === undefined ? before?.crsCode : patch.crsCode === null ? undefined : patch.crsCode;
  const crsLabel = patch.crsLabel === undefined ? before?.crsLabel : patch.crsLabel === null ? undefined : patch.crsLabel;
  const horizontalDatum = patch.horizontalDatum === undefined ? before?.horizontalDatum : patch.horizontalDatum === null ? undefined : patch.horizontalDatum;
  const verticalDatum = patch.verticalDatum === undefined ? before?.verticalDatum : patch.verticalDatum === null ? undefined : patch.verticalDatum;
  const linearUnit = patch.linearUnit === undefined ? before?.linearUnit : patch.linearUnit === null ? undefined : patch.linearUnit;
  const gridScaleFactor = patch.gridScaleFactor === undefined ? before?.gridScaleFactor : patch.gridScaleFactor === null ? undefined : patch.gridScaleFactor;
  const benchmarks = patch.benchmarks === undefined ? before?.benchmarks : patch.benchmarks === null ? undefined : normalizeBenchmarks(patch.benchmarks);
  const next: SiteCrs = {
    ...(crsCode !== undefined ? { crsCode } : {}),
    ...(crsLabel !== undefined ? { crsLabel } : {}),
    ...(horizontalDatum !== undefined ? { horizontalDatum } : {}),
    ...(verticalDatum !== undefined ? { verticalDatum } : {}),
    ...(linearUnit !== undefined ? { linearUnit } : {}),
    ...(gridScaleFactor !== undefined ? { gridScaleFactor } : {}),
    ...(benchmarks !== undefined ? { benchmarks } : {}),
  };
  return Object.keys(next).length > 0 ? next : undefined;
}

/** The stored precision, also used by importers to omit unchanged location steps. */
export const normalizeSiteLocation = (loc: SiteLocation): SiteLocation => ({
  latitudeDeg: Math.round(loc.latitudeDeg * 1e6) / 1e6,
  longitudeDeg: Math.round(loc.longitudeDeg * 1e6) / 1e6,
  ...(loc.elevationMm !== undefined ? { elevationMm: round(loc.elevationMm) } : {}),
  ...(loc.timeZoneOffsetHours !== undefined ? { timeZoneOffsetHours: Math.round(loc.timeZoneOffsetHours * 100) / 100 } : {}),
  ...(loc.label !== undefined ? { label: loc.label } : {}),
});

export function normalizeSiteDrape(drape: SiteImageryDrape): SiteImageryDrape {
  const b = drape.boundsMm;
  const rotation = drape.rotationDeg !== undefined ? normalizeAngleDeg(drape.rotationDeg) : 0;
  const text = (v: string | undefined) => (v !== undefined && v.trim() !== "" ? v.trim() : undefined);
  const attribution = text(drape.attribution);
  const provider = text(drape.provider);
  const capturedOn = text(drape.capturedOn);
  const license = text(drape.license);
  return {
    uri: drape.uri,
    boundsMm: { minX: round(b.minX), minY: round(b.minY), maxX: round(b.maxX), maxY: round(b.maxY) },
    ...(drape.opacity !== undefined ? { opacity: Math.round(drape.opacity * 1000) / 1000 } : {}),
    ...(rotation !== 0 ? { rotationDeg: Math.round(rotation * 10000) / 10000 } : {}),
    ...(attribution !== undefined ? { attribution } : {}),
    ...(provider !== undefined ? { provider } : {}),
    ...(capturedOn !== undefined ? { capturedOn } : {}),
    ...(license !== undefined ? { license } : {}),
  };
}

export function normalizeSiteMassing(m: SiteContextMassing): SiteContextMassing {
  return {
    id: m.id,
    ...(m.label !== undefined && m.label.trim() !== "" ? { label: m.label.trim() } : {}),
    outline: m.outline.map((p) => ({ x: round(p.x), y: round(p.y) })),
    ...(m.baseElevationMm !== undefined ? { baseElevationMm: round(m.baseElevationMm) } : {}),
    heightMm: round(m.heightMm),
    ...(m.materialId !== undefined ? { materialId: m.materialId } : {}),
  };
}

export function executeSiteCommand(model: ModelState, command: SiteCommand): ExecuteResult {
  return guard(() => {
    const reader = new TrackedReader(model);
    const id = asElementId(SITE_ID);
    const existing = reader.find(id);
    if (existing && existing.kind !== "site") refuse("wrong_kind", `${SITE_ID} is a ${existing.kind}, not the site`, [id]);
    const before = siteOf(model);
    let next: SiteFrame;
    switch (command.type) {
      case "set_project_origin": {
        if (command.mode === "move_point") {
          if (!command.position) refuse("invalid_value", "Say where the project base point goes (a model position)");
          if (command.shared) refuse("invalid_value", "Moving the point only keeps the site where it is, so the point's coordinates follow from where you put it. To type new coordinates, relocate the project instead");
          const position = roundPoint(command.position);
          next = { ...before, basePoint: position, basePointShared: roundShared(modelToShared(before, position)) };
        } else {
          if (!command.position && !command.shared) refuse("invalid_value", "Give the project base point's new coordinates or its new position");
          const moved = { basePoint: roundPoint(command.position ?? before.basePoint), basePointShared: roundShared(command.shared ?? before.basePointShared), trueNorthDeg: before.trueNorthDeg };
          next = { ...before, ...moved, surveyPoint: surveyFollowsSite(before, moved) };
        }
        break;
      }
      case "set_true_north": {
        const picked = command.from || command.to;
        if (picked && command.angleDeg !== undefined) refuse("invalid_value", "Give an angle or two points, not both");
        let deg = before.trueNorthDeg;
        if (picked) {
          if (!command.from || !command.to) refuse("invalid_value", "Pick two points: where true north starts and the direction it points");
          const b = bearingDeg(command.from, command.to);
          if (b === null) refuse("invalid_value", "The two points are the same; pick a second point in the direction of true north");
          deg = b;
        } else if (command.angleDeg !== undefined) {
          deg = command.angleDeg;
        } else if (command.planNorthLabel === undefined) {
          refuse("invalid_value", "Give the angle from plan north to true north, pick two points, or set planNorthLabel");
        }
        const nextLabel =
          command.planNorthLabel === undefined
            ? before.planNorthLabel
            : command.planNorthLabel === null || command.planNorthLabel.trim() === ""
              ? undefined
              : command.planNorthLabel.trim();
        const turned = { basePoint: before.basePoint, basePointShared: before.basePointShared, trueNorthDeg: normalizeAngleDeg(deg) };
        const { planNorthLabel: _oldLabel, ...restBefore } = before;
        next = {
          ...restBefore,
          ...turned,
          surveyPoint: surveyFollowsSite(before, turned),
          ...(nextLabel !== undefined ? { planNorthLabel: nextLabel } : {}),
        };
        break;
      }
      case "set_working_angle": {
        const picked = command.from || command.to;
        if (picked && command.angleDeg !== undefined) refuse("invalid_value", "Give an angle or two points along an edge, not both");
        let deg: number;
        if (picked) {
          if (!command.from || !command.to) refuse("invalid_value", "Pick two points along the building edge to line up with");
          const fromEdge = workingAngleFromEdge(command.from, command.to);
          if (fromEdge === null) refuse("invalid_value", "The two points are the same; pick a second point further along the edge");
          deg = fromEdge;
        } else {
          if (command.angleDeg === undefined) refuse("invalid_value", "Give the working angle in degrees, or pick two points along a building edge");
          deg = command.angleDeg;
        }
        next = { ...before, workingAngleDeg: normalizeWorkingAngleDeg(deg) };
        break;
      }
      case "set_survey_point": {
        if (command.mode === "move_point") {
          if (!command.position) refuse("invalid_value", "Say where the survey point goes (a model position)");
          if (command.shared) refuse("invalid_value", "Moving the point only keeps the site where it is, so the point's coordinates follow from where you put it. To type new coordinates, relocate the project instead");
          next = { ...before, surveyPoint: roundPoint(command.position) };
        } else {
          if (!command.position && !command.shared) refuse("invalid_value", "Give the survey point's new coordinates or its new position");
          const surveyPoint = roundPoint(command.position ?? before.surveyPoint);
          const wanted = command.shared ?? modelToShared(before, before.surveyPoint);
          // Keep θ and the base point's model position; shift the site so the survey point reads `wanted`.
          const atSurveyNow = modelToShared(before, surveyPoint);
          const basePointShared = roundShared({
            eastWest: before.basePointShared.eastWest + (wanted.eastWest - atSurveyNow.eastWest),
            northSouth: before.basePointShared.northSouth + (wanted.northSouth - atSurveyNow.northSouth),
            elevation: before.basePointShared.elevation + (wanted.elevation - atSurveyNow.elevation),
          });
          next = { ...before, basePointShared, surveyPoint };
        }
        break;
      }
      case "set_site_crs": {
        if (!peerReads(SITE_CRS_FEATURE)) {
          refuse(
            "invalid_value",
            "Site coordinate reference system settings can't be saved yet: the model server this model is open on is an older version. Try again once the server is updated",
            [id],
          );
        }
        const topPatch: SiteCrsPatch = {
          ...(command.crsCode !== undefined ? { crsCode: command.crsCode } : {}),
          ...(command.crsLabel !== undefined ? { crsLabel: command.crsLabel } : {}),
          ...(command.horizontalDatum !== undefined ? { horizontalDatum: command.horizontalDatum } : {}),
          ...(command.verticalDatum !== undefined ? { verticalDatum: command.verticalDatum } : {}),
          ...(command.linearUnit !== undefined ? { linearUnit: command.linearUnit } : {}),
          ...(command.gridScaleFactor !== undefined ? { gridScaleFactor: command.gridScaleFactor } : {}),
          ...(command.benchmarks !== undefined ? { benchmarks: command.benchmarks } : {}),
        };
        const hasTopPatch = Object.keys(topPatch).length > 0;
        if (command.crs !== undefined && hasTopPatch) {
          refuse("invalid_value", "Give either a crs object or top-level CRS fields, not both", [id]);
        }
        if (command.crs === undefined && !hasTopPatch) {
          refuse("invalid_value", "Give at least one coordinate reference system field to update, or pass crs: null to clear it", [id]);
        }
        if (command.crs === null) {
          const { crs: _removed, ...rest } = before;
          next = rest;
        } else {
          const patch = command.crs ?? topPatch;
          if (Object.keys(patch).length === 0) {
            refuse("invalid_value", "Give at least one coordinate reference system field to update, or pass crs: null to clear it", [id]);
          }
          const merged = mergeSiteCrs(before.crs, patch);
          if (merged === undefined) {
            const { crs: _removed, ...rest } = before;
            next = rest;
          } else {
            next = { ...before, crs: merged };
          }
        }
        break;
      }
      case "set_site_location": {
        if (!peerReads(SITE_LOCATION_FEATURE)) {
          refuse(
            "invalid_value",
            "Site geographic location and climate conditions can't be saved yet: the model server this model is open on is an older version. Try again once the server is updated.",
            [id],
          );
        }
        if (command.location === undefined && command.climate === undefined && command.designConditions === undefined) {
          refuse("invalid_value", "Give a site location, climate reference, or design conditions to set (or null to clear)");
        }
        const normalizeClimate = (c: SiteClimateRef): SiteClimateRef => ({
          ...(c.climateZone !== undefined ? { climateZone: c.climateZone } : {}),
          ...(c.weatherAssetRef !== undefined ? { weatherAssetRef: c.weatherAssetRef } : {}),
          ...(c.stationId !== undefined ? { stationId: c.stationId } : {}),
          ...(c.stationName !== undefined ? { stationName: c.stationName } : {}),
          ...(c.source !== undefined ? { source: c.source } : {}),
        });
        const normalizeConditions = (list: readonly SiteDesignCondition[]): SiteDesignCondition[] => {
          const seen = new Set<string>();
          return list.map((d) => {
            if (seen.has(d.id)) refuse("invalid_value", `Duplicate design condition id "${d.id}"`);
            seen.add(d.id);
            if (d.wetBulbC !== undefined && d.wetBulbC > d.dryBulbC + 1e-6) {
              refuse("invalid_value", `Design condition "${d.id}": wet-bulb temperature (${d.wetBulbC} °C) cannot exceed dry-bulb (${d.dryBulbC} °C)`);
            }
            if (d.dewPointC !== undefined && d.dewPointC > d.dryBulbC + 1e-6) {
              refuse("invalid_value", `Design condition "${d.id}": dew-point temperature (${d.dewPointC} °C) cannot exceed dry-bulb (${d.dryBulbC} °C)`);
            }
            return {
              id: d.id,
              label: d.label,
              season: d.season,
              ...(d.basis !== undefined ? { basis: d.basis } : {}),
              dryBulbC: Math.round(d.dryBulbC * 100) / 100,
              ...(d.wetBulbC !== undefined ? { wetBulbC: Math.round(d.wetBulbC * 100) / 100 } : {}),
              ...(d.dewPointC !== undefined ? { dewPointC: Math.round(d.dewPointC * 100) / 100 } : {}),
              ...(d.enthalpyKJPerKg !== undefined ? { enthalpyKJPerKg: Math.round(d.enthalpyKJPerKg * 100) / 100 } : {}),
              ...(d.relativeHumidity !== undefined ? { relativeHumidity: Math.round(d.relativeHumidity * 10000) / 10000 } : {}),
              ...(d.dailyRangeC !== undefined ? { dailyRangeC: Math.round(d.dailyRangeC * 100) / 100 } : {}),
              ...(d.month !== undefined ? { month: d.month } : {}),
              ...(d.day !== undefined ? { day: d.day } : {}),
              ...(d.windSpeedMPerS !== undefined ? { windSpeedMPerS: Math.round(d.windSpeedMPerS * 100) / 100 } : {}),
              ...(d.windDirectionDeg !== undefined ? { windDirectionDeg: Math.round(d.windDirectionDeg * 100) / 100 } : {}),
              ...(d.skyClearness !== undefined ? { skyClearness: Math.round(d.skyClearness * 1000) / 1000 } : {}),
            };
          });
        };
        const nextLocation = command.location === undefined ? before.location : command.location === null ? undefined : normalizeSiteLocation(command.location);
        const nextClimate =
          command.climate === undefined
            ? before.climate
            : command.climate === null
              ? undefined
              : (() => {
                  const norm = normalizeClimate(command.climate);
                  return Object.keys(norm).length > 0 ? norm : undefined;
                })();
        const nextConditions =
          command.designConditions === undefined
            ? before.designConditions
            : command.designConditions === null || command.designConditions.length === 0
              ? undefined
              : normalizeConditions(command.designConditions);
        const base: SiteFrame = {
          basePoint: before.basePoint,
          basePointShared: before.basePointShared,
          trueNorthDeg: before.trueNorthDeg,
          surveyPoint: before.surveyPoint,
          ...(before.planNorthLabel !== undefined ? { planNorthLabel: before.planNorthLabel } : {}),
          ...(before.workingAngleDeg !== undefined ? { workingAngleDeg: before.workingAngleDeg } : {}),
          ...(before.crs !== undefined ? { crs: before.crs } : {}),
          ...(nextLocation !== undefined ? { location: nextLocation } : {}),
          ...(nextClimate !== undefined ? { climate: nextClimate } : {}),
          ...(nextConditions !== undefined ? { designConditions: nextConditions } : {}),
          ...(before.visualContext !== undefined ? { visualContext: before.visualContext } : {}),
        };
        next = base;
        break;
      }
      case "set_site_visual_context": {
        if (
          command.imageryDrape === undefined &&
          command.surroundingMassing === undefined &&
          command.scatterGroups === undefined &&
          command.decals === undefined
        ) {
          refuse("invalid_value", "Give an imagery drape, surrounding massing, scatter groups, or decals to set (or null to clear)");
        }
        const safeDrapeRe = /^(?:https:\/\/[^\s]+|\/(?!\/)[^\s]+|data:image\/(?:png|jpeg|jpg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+)$/;
        let nextDrape: SiteImageryDrape | undefined = before.visualContext?.imageryDrape;
        if (command.imageryDrape === null) {
          nextDrape = undefined;
        } else if (command.imageryDrape !== undefined) {
          if (!safeDrapeRe.test(command.imageryDrape.uri)) {
            refuse("invalid_value", "Site imagery drape URI must be an https://, /-relative, or base64 image data URI", [id]);
          }
          const b = command.imageryDrape.boundsMm;
          if (b.maxX <= b.minX || b.maxY <= b.minY) {
            refuse("invalid_value", "Site imagery drape bounds must have maxX > minX and maxY > minY", [id]);
          }
          nextDrape = normalizeSiteDrape(command.imageryDrape);
        }
        let nextMassing: readonly SiteContextMassing[] | undefined = before.visualContext?.surroundingMassing;
        if (command.surroundingMassing === null || (command.surroundingMassing !== undefined && command.surroundingMassing.length === 0)) {
          nextMassing = undefined;
        } else if (command.surroundingMassing !== undefined) {
          const seen = new Set<string>();
          nextMassing = command.surroundingMassing.map((m) => {
            if (seen.has(m.id)) refuse("invalid_value", `Duplicate context massing id "${m.id}"`, [id]);
            seen.add(m.id);
            return normalizeSiteMassing(m);
          });
        }
        let nextScatter: readonly SiteScatterGroup[] | undefined = before.visualContext?.scatterGroups;
        if (command.scatterGroups === null || (command.scatterGroups !== undefined && command.scatterGroups.length === 0)) {
          nextScatter = undefined;
        } else if (command.scatterGroups !== undefined) {
          const seen = new Set<string>();
          nextScatter = command.scatterGroups.map((g) => {
            if (seen.has(g.id)) refuse("invalid_value", `Duplicate site scatter group id "${g.id}"`, [id]);
            seen.add(g.id);
            return {
              id: g.id,
              assetId: g.assetId,
              ...(g.label !== undefined && g.label.trim() !== "" ? { label: g.label.trim() } : {}),
              instances: g.instances.map((inst) => ({
                x: round(inst.x),
                y: round(inst.y),
                ...(inst.z !== undefined ? { z: round(inst.z) } : {}),
                ...(inst.scale !== undefined ? { scale: Math.round(inst.scale * 1000) / 1000 } : {}),
                ...(inst.rotationDeg !== undefined ? { rotationDeg: Math.round(inst.rotationDeg * 100) / 100 } : {}),
              })),
            };
          });
        }
        let nextDecals: readonly SurfaceDecal[] | undefined = before.visualContext?.decals;
        if (command.decals === null || (command.decals !== undefined && command.decals.length === 0)) {
          nextDecals = undefined;
        } else if (command.decals !== undefined) {
          const safeDecalUriRe = /^(?:preset:[a-z0-9][a-z0-9._-]{0,63}|https:\/\/[^\s]+|\/[^\s]+|data:image\/(?:png|jpeg|jpg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+)$/;
          const seen = new Set<string>();
          nextDecals = command.decals.map((d) => {
            if (seen.has(d.id)) refuse("invalid_value", `Duplicate surface decal id "${d.id}"`, [id]);
            seen.add(d.id);
            if (!safeDecalUriRe.test(d.imageUri)) {
              refuse("invalid_value", "Surface decal imageUri must be preset:<slug>, https://, /-relative, or base64 image data URI", [id]);
            }
            const len = Math.hypot(d.normal.x, d.normal.y, d.normal.z);
            if (!Number.isFinite(len) || len < 1e-6) {
              refuse("invalid_value", `Surface decal "${d.id}" normal must be a non-zero vector`, [id]);
            }
            const inv = 1 / len;
            return {
              id: d.id,
              ...(d.label !== undefined && d.label.trim() !== "" ? { label: d.label.trim() } : {}),
              imageUri: d.imageUri,
              positionMm: { x: round(d.positionMm.x), y: round(d.positionMm.y), z: round(d.positionMm.z) },
              normal: {
                x: Math.round(d.normal.x * inv * 10000) / 10000,
                y: Math.round(d.normal.y * inv * 10000) / 10000,
                z: Math.round(d.normal.z * inv * 10000) / 10000,
              },
              widthMm: round(d.widthMm),
              heightMm: round(d.heightMm),
              ...(d.rotationDeg !== undefined ? { rotationDeg: Math.round(d.rotationDeg * 100) / 100 } : {}),
              ...(d.opacity !== undefined ? { opacity: Math.round(d.opacity * 1000) / 1000 } : {}),
              ...(d.roughness !== undefined ? { roughness: Math.round(d.roughness * 1000) / 1000 } : {}),
              ...(d.kind !== undefined ? { kind: d.kind } : {}),
            };
          });
        }
        const mergedContext: SiteVisualContext = {
          ...(nextDrape !== undefined ? { imageryDrape: nextDrape } : {}),
          ...(nextMassing !== undefined ? { surroundingMassing: nextMassing } : {}),
          ...(nextScatter !== undefined ? { scatterGroups: nextScatter } : {}),
          ...(nextDecals !== undefined ? { decals: nextDecals } : {}),
        };
        const { visualContext: _oldCtx, ...restBefore } = before;
        next = Object.keys(mergedContext).length > 0 ? { ...restBefore, visualContext: mergedContext } : restBefore;
        break;
      }
    }
    const authored: AuthoredWrite[] = [];
    if (!samePoint(next.basePoint, before.basePoint)) authored.push({ elementId: id, field: "basePoint", value: next.basePoint });
    if (!sameShared(next.basePointShared, before.basePointShared)) authored.push({ elementId: id, field: "basePointShared", value: next.basePointShared });
    if (next.trueNorthDeg !== before.trueNorthDeg) authored.push({ elementId: id, field: "trueNorthDeg", value: next.trueNorthDeg });
    if ((next.planNorthLabel ?? null) !== (before.planNorthLabel ?? null)) authored.push({ elementId: id, field: "planNorthLabel", value: next.planNorthLabel ?? "" });
    if (!samePoint(next.surveyPoint, before.surveyPoint)) authored.push({ elementId: id, field: "surveyPoint", value: next.surveyPoint });
    if ((next.workingAngleDeg ?? 0) !== (before.workingAngleDeg ?? 0)) authored.push({ elementId: id, field: "workingAngleDeg", value: next.workingAngleDeg ?? 0 });
    const nextCrsJson = canonicalJson(next.crs ?? null);
    if (nextCrsJson !== canonicalJson(before.crs ?? null)) authored.push({ elementId: id, field: "crs", value: nextCrsJson });
    if (canonicalJson(next.location ?? null) !== canonicalJson(before.location ?? null)) {
      authored.push({ elementId: id, field: "location", value: canonicalJson(next.location ?? null) });
    }
    if (canonicalJson(next.climate ?? null) !== canonicalJson(before.climate ?? null)) {
      authored.push({ elementId: id, field: "climate", value: canonicalJson(next.climate ?? null) });
    }
    if (canonicalJson(next.designConditions ?? null) !== canonicalJson(before.designConditions ?? null)) {
      authored.push({ elementId: id, field: "designConditions", value: canonicalJson(next.designConditions ?? null) });
    }
    if (canonicalJson(next.visualContext ?? null) !== canonicalJson(before.visualContext ?? null)) {
      authored.push({ elementId: id, field: "visualContext", value: canonicalJson(next.visualContext ?? null) });
    }
    if (authored.length === 0) {
      const msg =
        command.type === "set_working_angle"
          ? "Nothing would change: the working angle is already that"
          : command.type === "set_site_crs"
            ? "Nothing would change: the site coordinate reference system is already that"
            : command.type === "set_site_location"
              ? "Nothing would change: the site location and climate are already that"
              : command.type === "set_site_visual_context"
                ? "Nothing would change: the site visual context is already that"
                : "Nothing would change: the coordinates are already that";
      refuse("invalid_value", msg);
    }
    const working = draftElements(model.elements);
    const siteBase: SiteElement =
      existing?.kind === "site"
        ? { ...existing, basePoint: next.basePoint, basePointShared: next.basePointShared, trueNorthDeg: next.trueNorthDeg, surveyPoint: next.surveyPoint }
        : { ...DEFAULT_SITE, basePoint: next.basePoint, basePointShared: next.basePointShared, trueNorthDeg: next.trueNorthDeg, surveyPoint: next.surveyPoint, id, version: 0, authoredRev: {}, partition: GLOBAL_PARTITION };
    const { planNorthLabel: _pnl, workingAngleDeg: _w, crs: _crs, location: _l, climate: _c, designConditions: _d, visualContext: _vc, ...restSite } = siteBase;
    const site: SiteElement = {
      ...restSite,
      ...(next.planNorthLabel !== undefined ? { planNorthLabel: next.planNorthLabel } : {}),
      ...(next.workingAngleDeg !== undefined ? { workingAngleDeg: next.workingAngleDeg } : {}),
      ...(next.crs !== undefined ? { crs: next.crs } : {}),
      ...(next.location !== undefined ? { location: next.location } : {}),
      ...(next.climate !== undefined ? { climate: next.climate } : {}),
      ...(next.designConditions !== undefined ? { designConditions: next.designConditions } : {}),
      ...(next.visualContext !== undefined ? { visualContext: next.visualContext } : {}),
    };
    working[id] = site;
    return finish(reader, working, [id], authored, () => authored.map((a) => ({ kind: "field_equals" as const, elementId: a.elementId, field: a.field, value: a.value })));
  });
}
