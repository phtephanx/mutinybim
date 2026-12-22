import { z } from "zod";
import { defineCalc, round, type CalcIssue, type CalcStep, type CalcValue, type Citation } from "@permitzip/bim-calc";
import {
  evaluateEgressPhotometrics,
  evaluateNormalPhotometrics,
  type PhotometricsEgressResult,
  type PhotometricsNormalResult,
} from "./calc";
import {
  evaluateExteriorSitePhotometrics,
  type ExteriorSitePhotometricsResult,
} from "./exterior";
import { DEFAULT_BATTERY_90MIN_DERATE } from "./parameters";
import { NFPA101_IBC_EGRESS_THRESHOLDS } from "./standards";

/**
 * First-class photometric calculations registered on `CALC_POINT`:
 * - `electrical.photometrics_normal`: IES LM-63 point-by-point + inter-reflectance room illuminance & ASHRAE 90.1 LPD
 * - `electrical.photometrics_egress`: NFPA 101 §7.9.2.1 & IBC §1008.3.5 emergency egress lighting (initial & 90-min)
 */

const vec2Schema = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();

const reflectancesSchema = z
  .object({
    ceiling: z.number().finite().min(0).max(0.98).optional(),
    wall: z.number().finite().min(0).max(0.98).optional(),
    floor: z.number().finite().min(0).max(0.98).optional(),
  })
  .strict();

const customZoneSchema = z
  .object({
    id: z.string().min(1).max(120),
    name: z.string().min(1).max(120),
    levelId: z.string().min(1).max(120).optional(),
    levelName: z.string().min(1).max(120).optional(),
    outline: z.array(vec2Schema).min(3).max(200),
    occupancyType: z.string().min(1).max(80).optional(),
    workplaneHeightIn: z.number().finite().min(0).max(120).optional(),
    ceilingHeightMm: z.number().finite().min(1500).max(20000).optional(),
    reflectances: reflectancesSchema.optional(),
  })
  .strict();

const explicitEgressPathSchema = z
  .object({
    id: z.string().min(1).max(120),
    name: z.string().min(1).max(120),
    levelId: z.string().min(1).max(120).optional(),
    levelName: z.string().min(1).max(120).optional(),
    outline: z.array(vec2Schema).min(3).max(200).optional(),
    polyline: z.array(vec2Schema).min(2).max(200).optional(),
    widthFt: z.number().finite().min(1).max(30).optional(),
  })
  .strict();

const calculationModeSchema = z.enum(["simplified", "detailed", "surfaces"]);
const radiosityMethodSchema = z.enum(["patch_radiosity", "cavity"]);
const daylightSchema = z
  .object({
    enabled: z.boolean().default(true),
    skyModel: z.enum(["cie_overcast", "cie_clear", "cie_intermediate"]).optional(),
    outdoorHorizontalFc: z.number().finite().min(50).max(20000).optional(),
    sunAzimuthDeg: z.number().finite().min(0).max(360).optional(),
    sunElevationDeg: z.number().finite().min(1).max(89).optional(),
    directSunNormalFc: z.number().finite().min(0).max(15000).optional(),
    includeElectric: z.boolean().optional(),
  })
  .strict();

export const photometricsNormalInput = z
  .object({
    level: z.string().trim().min(1).max(120).optional().describe("Optional level ID or name filter."),
    spaceIds: z.array(z.string().min(1).max(120)).max(500).optional().describe("Optional list of space or room IDs to evaluate."),
    gridSpacingFt: z.number().finite().min(0.5).max(20).default(2).describe("Calculation grid spacing in feet (default 2 ft)."),
    workplaneHeightIn: z.number().finite().min(0).max(120).optional().describe('Workplane height AFF in inches (defaults to 30" for occupied rooms, 0" for corridors/stairs).'),
    calculationMode: calculationModeSchema.optional().describe('Calculation mode: "simplified" (shell-only empty space plane), "detailed" (default — Materials Library reflectances, glazing transmittance, furniture & stair occlusion), or "surfaces" (also evaluates actual kitchen counters, tables, vanities & 3D stair treads).'),
    useMaterialReflectances: z.boolean().optional().describe("Derive room ceiling/wall/floor reflectances from Materials Library assignments."),
    includeFurnitureOcclusion: z.boolean().optional().describe("Include furniture, casework, kitchen counters & equipment in 3D ray occlusion."),
    includeTaskSurfaces: z.boolean().optional().describe("Evaluate fine-grid illuminance directly on kitchen counters, islands, worktables, vanities & 3D stair treads."),
    interReflectance: z.boolean().default(true).describe("Include diffuse inter-reflectance (default true)."),
    radiosityMethod: radiosityMethodSchema.optional().describe('Inter-reflectance solver: "patch_radiosity" (default in detailed/surfaces — 4-bounce spatially-resolved patch radiosity) or "cavity" (uniform room-average cavity method).'),
    daylight: daylightSchema.optional().describe("Optional CIE sky dome + direct solar daylight contribution through windows, glazed curtain walls, and skylights."),
    reflectances: reflectancesSchema.optional().describe("Explicit ceiling/wall/floor reflectances overriding Materials Library & defaults."),
    zones: z.array(customZoneSchema).max(100).optional().describe("Optional custom calculation zones."),
    zonesOnly: z.boolean().optional().describe("Evaluate only `zones`, skipping auto-discovered model spaces."),
  })
  .strict();

export const photometricsEgressInput = z
  .object({
    level: z.string().trim().min(1).max(120).optional().describe("Optional level ID or name filter."),
    gridSpacingFt: z.number().finite().min(0.5).max(20).default(2).describe("Floor calculation grid spacing in feet (default 2 ft)."),
    workplaneHeightIn: z.number().finite().min(0).max(120).default(0).describe('Evaluation height AFF in inches (default 0" floor plane per NFPA 101 §7.9.2.1).'),
    calculationMode: calculationModeSchema.optional().describe('Calculation mode: "simplified" (empty egress plane) or "detailed" (default — includes furniture & 3D multi-flight stair treads).'),
    includeFurnitureOcclusion: z.boolean().optional().describe("Include furniture/casework occlusion along egress paths."),
    interReflectance: z.boolean().default(false).describe("Include diffuse inter-reflectance (default false — conservative direct-only per NFPA 101 practice)."),
    reflectances: reflectancesSchema.optional().describe("Optional room surface reflectances when interReflectance is enabled."),
    battery90MinDerate: z.number().finite().min(0.1).max(1).default(DEFAULT_BATTERY_90MIN_DERATE).describe("Preview factor for an unrated battery (default 0.60). It does not establish runtime."),
    egressPaths: z.array(explicitEgressPathSchema).max(100).optional().describe("Optional explicit egress path polygons or polylines."),
    explicitOnly: z.boolean().optional().describe("Evaluate only explicit `egressPaths`, skipping auto-derived corridor/stair/exit-discharge zones."),
    exitDoorIds: z.array(z.string().trim().min(1).max(200)).max(500).optional().describe("The doors designated as exits: only these get an exit discharge pad; a listed door that isn't an exterior ground-floor door is reported as not checked. Absent: every exterior ground-floor door."),
  })
  .strict();

const CITE_IES_LM63: Citation = {
  source: "method",
  code: "ANSI/IES LM-63-19",
  edition: "2019",
  clause: "§5",
  text: "ANSI/IES LM-63-19 §5, photometric web format and Type C interpolation",
};

const CITE_IES_HB: Citation = {
  source: "design_criteria",
  code: "IES Lighting Handbook",
  edition: "10th Ed.",
  clause: "Ch. 9 & 22",
  text: "IES Lighting Handbook (10th Ed.) Ch. 9 & 22, point-by-point illuminance and space targets",
};

const CITE_ASHRAE_901: Citation = {
  source: "code",
  code: "ASHRAE 90.1",
  edition: "2019",
  clause: "Table 9.6.1",
  text: "ASHRAE 90.1-2019 Table 9.6.1, Space-by-Space Interior Lighting Power Density",
};

const CITE_NFPA_101: Citation = {
  source: "code",
  code: "NFPA 101",
  edition: "2021",
  clause: "7.9.2.1",
  text: "NFPA 101 (2021) §7.9.2.1, initial and 90-minute emergency illumination",
};

const CITE_IBC_1008: Citation = {
  source: "code",
  code: "IBC",
  edition: "2021",
  clause: "1008.3.5",
  text: "IBC (2021) §1008.3.5, illumination level under emergency power",
};

export const photometricsNormalCalc = defineCalc({
  id: "electrical.photometrics_normal",
  version: "1.1.0",
  domain: "electrical",
  title: "Normal room illuminance & LPD photometrics (IES LM-63 / ASHRAE 90.1)",
  summary:
    "Point-by-point IES LM-63 photometric illuminance calculation across active spaces/rooms (or custom zones) on a configurable grid with luminaire rotation/aim, 3D wall/slab/column occlusion ray-casting, optional 80/50/20 zonal-cavity diffuse inter-reflectance, uniformity checks, and ASHRAE 90.1 Space-by-Space LPD verification.",
  codeFamily: null,
  needsModel: true,
  input: photometricsNormalInput,
  example: { gridSpacingFt: 2, workplaneHeightIn: 30, interReflectance: true },
  run: (input, ctx) => {
    if (!ctx.model) {
      throw new Error("electrical.photometrics_normal requires an open model");
    }
    const detail: PhotometricsNormalResult = evaluateNormalPhotometrics(ctx.model, {
      ...(input.level !== undefined ? { level: input.level } : {}),
      ...(input.spaceIds !== undefined ? { spaceIds: input.spaceIds } : {}),
      gridSpacingFt: input.gridSpacingFt,
      ...(input.workplaneHeightIn !== undefined ? { workplaneHeightIn: input.workplaneHeightIn } : {}),
      ...(input.calculationMode !== undefined ? { calculationMode: input.calculationMode } : {}),
      ...(input.useMaterialReflectances !== undefined ? { useMaterialReflectances: input.useMaterialReflectances } : {}),
      ...(input.includeFurnitureOcclusion !== undefined ? { includeFurnitureOcclusion: input.includeFurnitureOcclusion } : {}),
      ...(input.includeTaskSurfaces !== undefined ? { includeTaskSurfaces: input.includeTaskSurfaces } : {}),
      interReflectance: input.interReflectance,
      ...(input.radiosityMethod !== undefined ? { radiosityMethod: input.radiosityMethod } : {}),
      ...(input.daylight !== undefined ? { daylight: input.daylight } : {}),
      ...(input.reflectances !== undefined ? { reflectances: input.reflectances } : {}),
      ...(input.zones !== undefined ? { zones: input.zones } : {}),
      ...(input.zonesOnly !== undefined ? { zonesOnly: input.zonesOnly } : {}),
    });

    const issues: CalcIssue[] = [];
    if (detail.spaces.length === 0) {
      issues.push({
        severity: "warning",
        message: "No active spaces or rooms matched the requested filter.",
        cite: [CITE_IES_HB],
      });
    }
    const inferredWatts = detail.spaces.some((sp) => sp.inferredWattFixtureIds.length > 0);
    for (const sp of detail.spaces) {
      if (sp.status === "not_checked") {
        const ids = sp.inferredFixtureIds.slice(0, 5).join(", ");
        const more = sp.inferredFixtureIds.length > 5 ? " and others" : "";
        const power = sp.inferredWattFixtureIds.length ? " Watts and LPD are estimates from inferred profiles." : "";
        issues.push({
          severity: "warning",
          message: `${sp.name} (${sp.levelName}) was not checked. Preview uses inferred distributions for ${ids}${more}.${power} Assign the matching IES data or an explicit profile and confirm input watts.`,
          cite: [CITE_IES_LM63],
        });
      } else if (!sp.pass) {
        issues.push({
          severity: "warning",
          message: `${sp.name} (${sp.levelName}): ${sp.failReasons.join("; ")}`,
          cite: sp.passLpd ? [CITE_IES_HB] : [CITE_ASHRAE_901],
        });
      }
    }

    const r = detail.reflectances;
    const steps: CalcStep[] = [
      {
        label: "Calculation setup",
        detail: `Grid ${detail.gridSpacingFt} ft × ${detail.gridSpacingFt} ft, workplane ${detail.workplaneHeightIn}" AFF, inter-reflectance ${detail.interReflectance ? `ON (${Math.round(r.ceiling * 100)}/${Math.round(r.wall * 100)}/${Math.round(r.floor * 100)})` : "OFF"} — ${detail.spaces.length} space(s), ${detail.totalFixtures} luminaire(s), ${detail.gridPoints.length} grid point(s) in ${detail.elapsedMs} ms.`,
        cite: [CITE_IES_LM63],
      },
      ...detail.spaces.map((sp) => ({
        label: `${sp.name} (${sp.levelName})`,
        detail: sp.status === "not_checked"
          ? `NOT CHECKED. Inferred photometry. Preview avg ${sp.avgFc} fc, min ${sp.minFc} fc, LPD ${sp.lpdWPerSqFt} W/ft².`
          : `Avg ${sp.avgFc} fc (target ≥ ${sp.target.targetAvgFc} fc), Min ${sp.minFc} fc (target ≥ ${sp.target.targetMinFc} fc), Max ${sp.maxFc} fc (Max:Min ${sp.maxMinRatio}:1 ≤ ${sp.target.maxToMinRatio}:1), LPD ${sp.lpdWPerSqFt} W/ft² (limit ${sp.target.maxLpdWPerSqFt} W/ft²) — ${sp.pass ? "PASS" : "FAIL"}.`,
        cite: sp.passLpd ? [CITE_IES_HB] : [CITE_ASHRAE_901],
      })),
    ];

    const prefix = detail.uncheckedSpaces ? "Preview — " : "";
    const values: CalcValue[] = [
      { key: "overall_avg_fc", label: prefix + "Area-weighted average illuminance", value: round(detail.overallAvgFc, 2), unit: "fc", cite: [CITE_IES_HB] },
      { key: "overall_min_fc", label: prefix + "Minimum point illuminance", value: round(detail.overallMinFc, 2), unit: "fc", cite: [CITE_IES_HB] },
      { key: "overall_max_fc", label: prefix + "Maximum point illuminance", value: round(detail.overallMaxFc, 2), unit: "fc", cite: [CITE_IES_HB] },
      ...(detail.daylight
        ? [{ key: "overall_daylight_factor_pct", label: "Area-weighted Daylight Factor", value: round(detail.daylight.overallDaylightFactorPct, 2), unit: "%" as const, cite: [CITE_IES_HB] }]
        : []),
      { key: "overall_lpd", label: "Overall Lighting Power Density", value: inferredWatts ? null : round(detail.overallLpdWPerSqFt, 3), unit: "W/ft2", cite: [CITE_ASHRAE_901] },
      { key: "total_watts", label: "Total connected luminaire power", value: inferredWatts ? null : round(detail.totalWatts, 1), unit: "W", cite: [CITE_ASHRAE_901] },
      { key: "total_area", label: "Total evaluated area", value: round(detail.totalAreaSqFt, 1), unit: "ft2", cite: [CITE_IES_HB] },
      { key: "passing_spaces", label: "Passing spaces", value: detail.passingSpaces, unit: "ea", cite: [CITE_IES_HB] },
      { key: "failing_spaces", label: "Failing spaces", value: detail.failingSpaces, unit: "ea", cite: [CITE_IES_HB] },
      { key: "not_checked_spaces", label: "Normal spaces not checked", value: detail.uncheckedSpaces, unit: "ea", cite: [] },
      { key: "status", label: "Overall normal lighting status", value: detail.status === "not_checked" ? "NOT CHECKED" : detail.pass ? "PASS" : "FAIL", unit: null, cite: [CITE_IES_HB, CITE_ASHRAE_901] },
    ];

    return { values, steps, issues, detail };
  },
});

export const photometricsEgressCalc = defineCalc({
  id: "electrical.photometrics_egress",
  version: "1.3.0",
  domain: "electrical",
  title: "Modeled egress lighting against configured criteria (NFPA 101 / IBC basis)",
  summary:
    'Evaluates emergency/egress floor-plane (Z = 0" AFF) illuminance using strictly emergency-backed luminaires (battery pack, generator circuit, inverter, or emergency circuit) along corridors, stairs, exit discharge pads, and explicit egress paths against NFPA 101 §7.9.2.1 & IBC §1008.3.5 initial (≥1.0 fc avg, ≥0.1 fc min, ≤40:1) and 90-minute end-of-discharge (≥0.6 fc avg, ≥0.06 fc min, ≤40:1) criteria.',
  codeFamily: null,
  needsModel: true,
  input: photometricsEgressInput,
  example: { gridSpacingFt: 2, workplaneHeightIn: 0, battery90MinDerate: 0.6 },
  run: (input, ctx) => {
    if (!ctx.model) {
      throw new Error("electrical.photometrics_egress requires an open model");
    }
    const detail: PhotometricsEgressResult = evaluateEgressPhotometrics(ctx.model, {
      ...(input.level !== undefined ? { level: input.level } : {}),
      gridSpacingFt: input.gridSpacingFt,
      workplaneHeightIn: input.workplaneHeightIn,
      ...(input.calculationMode !== undefined ? { calculationMode: input.calculationMode } : {}),
      ...(input.includeFurnitureOcclusion !== undefined ? { includeFurnitureOcclusion: input.includeFurnitureOcclusion } : {}),
      interReflectance: input.interReflectance,
      ...(input.reflectances !== undefined ? { reflectances: input.reflectances } : {}),
      battery90MinDerate: input.battery90MinDerate,
      ...(input.egressPaths !== undefined ? { egressPaths: input.egressPaths } : {}),
      ...(input.explicitOnly !== undefined ? { explicitOnly: input.explicitOnly } : {}),
      ...(input.exitDoorIds !== undefined ? { exitDoorIds: input.exitDoorIds } : {}),
    });

    const T = NFPA101_IBC_EGRESS_THRESHOLDS;
    const issues: CalcIssue[] = [];
    if (input.exitDoorIds !== undefined && input.exitDoorIds.length === 0 && !input.explicitOnly) {
      issues.push({ severity: "warning", message: "No door is designated as an exit, so no exit discharge was sampled.", cite: [] });
    }
    if (detail.paths.length === 0) {
      issues.push({
        severity: "warning",
        message: "No corridor, stair, exit-discharge, or explicit egress paths found to evaluate.",
        cite: [CITE_NFPA_101],
      });
    }
    if (detail.emergencyFixtureCount === 0 && detail.paths.length > 0) {
      issues.push({
        severity: "error",
        message: "Zero luminaires have emergency power (electrical.emergency_mode !== 'none' or emergency circuit).",
        cite: [CITE_NFPA_101],
      });
    }
    for (const route of detail.coverage.uncheckedRoutes) {
      issues.push({ severity: "warning", message: `Requested route ${route.pathId} was not checked (${route.reason.replaceAll("_", " ")}).`, cite: [] });
    }
    for (const path of detail.paths) {
      if (path.evidence.status === "not_checked") {
        const reason = path.evidence.reason === "unverified_emergency_output"
          ? `Check emergency ratings at connected load for ${path.evidence.unverifiedFixtures.map(({ id, missing }) =>
              `${id} (${missing.map((key) => key.replaceAll("_", " ")).join(", ")})`).join(", ")}.`
          : path.evidence.reason.replaceAll("_", " ");
        issues.push({ severity: "warning", message: `${path.name} (${path.levelName}) was not checked. ${reason}`, cite: [] });
      } else if (path.evidence.status === "fail") {
        issues.push({
          severity: "error",
          message: `${path.name} (${path.levelName}): ${path.failReasons.join("; ")}`,
          cite: [CITE_NFPA_101, CITE_IBC_1008],
        });
      }
    }

    const steps: CalcStep[] = [
      {
        label: "NFPA 101 §7.9.2.1 / IBC §1008.3.5 criteria",
        detail: `Initial ≥ ${T.initialAvgFc} avg / ≥ ${T.initialMinFc} min fc; 90-min ≥ ${T.end90MinAvgFc} avg / ≥ ${T.end90MinMinFc} min fc; max:min ≤ ${T.maxToMinRatio}:1 — ${detail.paths.length} path(s), ${detail.emergencyFixtureCount} emergency luminaire(s), ${detail.gridPoints.length} grid point(s) in ${detail.elapsedMs} ms.`,
        cite: [CITE_NFPA_101, CITE_IBC_1008, CITE_IES_LM63],
      },
      ...detail.paths.map((path) => ({
        label: `${path.name} (${path.levelName})`,
        detail: path.evidence.status === "not_checked" ? `Not checked: ${path.evidence.reason.replaceAll("_", " ")}.` : `EM fixtures: ${path.emergencyFixtureCount} | Z = ${path.workplaneHeightIn}" AFF | Initial ${path.avgFc} avg / ${path.minFc} min (${path.maxMinRatio}:1) | 90-min ${path.avgFc90Min} avg / ${path.minFc90Min} min (${path.maxMinRatio90Min}:1) — ${path.pass ? "PASS" : "FAIL"}.`,
        cite: [CITE_NFPA_101, CITE_IBC_1008],
      })),
    ];

    const aggregateChecked = detail.coverage.status !== "not_checked";
    const measured = (n: number) => aggregateChecked ? round(n, 2) : null;
    const values: CalcValue[] = [
      { key: "initial_avg_fc", label: "Initial average egress illuminance", value: measured(detail.overallAvgFc), unit: "fc", cite: [CITE_NFPA_101] },
      { key: "initial_min_fc", label: "Initial minimum egress illuminance", value: measured(detail.overallMinFc), unit: "fc", cite: [CITE_NFPA_101] },
      { key: "initial_max_min_ratio", label: "Initial max:min uniformity ratio", value: measured(detail.overallMaxMinRatio), unit: "ratio", cite: [CITE_NFPA_101] },
      { key: "end_90min_avg_fc", label: "90-min average egress illuminance", value: measured(detail.overallAvgFc90Min), unit: "fc", cite: [CITE_NFPA_101] },
      { key: "end_90min_min_fc", label: "90-min minimum egress illuminance", value: measured(detail.overallMinFc90Min), unit: "fc", cite: [CITE_NFPA_101] },
      { key: "end_90min_max_min_ratio", label: "90-min max:min uniformity ratio", value: measured(detail.overallMaxMinRatio90Min), unit: "ratio", cite: [CITE_NFPA_101] },
      { key: "emergency_fixtures", label: "Emergency-backed luminaires", value: detail.emergencyFixtureCount, unit: "ea", cite: [CITE_NFPA_101] },
      { key: "passing_paths", label: "Passing egress paths", value: detail.paths.filter((path) => path.evidence.status === "pass").length, unit: "ea", cite: [CITE_IBC_1008] },
      { key: "failing_paths", label: "Failing egress paths", value: detail.paths.filter((path) => path.evidence.status === "fail").length, unit: "ea", cite: [CITE_IBC_1008] },
      { key: "not_checked_paths", label: "Egress paths not checked", value: detail.coverage.uncheckedPaths, unit: "ea", cite: [] },
      { key: "status", label: "Modeled egress status against configured limits", value: aggregateChecked ? (detail.pass ? "PASS" : "FAIL") : "NOT CHECKED", unit: null, cite: [CITE_NFPA_101, CITE_IBC_1008] },
    ];

    return {
      values, steps, issues,
      detail: { ...detail, modelId: ctx.model.modelId, revision: ctx.model.revision, basis: "configured_model_criteria" },
    };
  },
});

const CITE_IES_RP8_RP20: Citation = {
  source: "design_criteria",
  code: "IES RP-8 / RP-20 & IES/IDA MLO",
  edition: "2022",
  clause: "Parking Facility Illuminance & LZ-2/LZ-3 Property-Line Trespass",
  text: "IES RP-8 / RP-20 (parking illuminance & uniformity) & IES/IDA Model Lighting Ordinance (property-line spill ≤ 0.5 fc) — needs licensed electrical/civil review",
};

const exteriorCustomZoneSchema = z
  .object({
    id: z.string().min(1).max(120),
    name: z.string().min(1).max(120),
    outline: z.array(vec2Schema).min(3).max(200),
    targetAvgFc: z.number().finite().positive().optional(),
    targetMinFc: z.number().finite().min(0).optional(),
    maxUniformityRatio: z.number().finite().positive().optional(),
  })
  .strict();

export const photometricsSiteInput = z
  .object({
    gridSpacingFt: z.number().finite().min(2).max(40).default(10).describe("Exterior calculation grid spacing in feet (default 10 ft)."),
    propertyLineSpacingFt: z.number().finite().min(2).max(50).default(10).describe("Property-line spill-light sampling interval in feet (default 10 ft)."),
    maxPropertyLineFc: z.number().finite().min(0).max(10).default(0.5).describe("Maximum permitted property-line spill light in fc (default 0.5 fc)."),
    targetAvgFc: z.number().finite().min(0).max(50).default(1.0).describe("Minimum target average footcandles for exterior parking/drive zones (default 1.0 fc)."),
    targetMinFc: z.number().finite().min(0).max(20).default(0.2).describe("Minimum target point footcandles for exterior parking/drive zones (default 0.2 fc)."),
    maxToMinRatio: z.number().finite().min(1).max(100).default(15).describe("Maximum allowed max:min uniformity ratio (default 15:1)."),
    zones: z.array(exteriorCustomZoneSchema).max(50).optional().describe("Optional explicit exterior calculation zones."),
    zonesOnly: z.boolean().optional().describe("Evaluate only explicit `zones`, skipping auto-discovered civil parking/pavement/sidewalk zones."),
    propertyLine: z.array(vec2Schema).min(3).max(200).optional().describe("Optional explicit closed property-line polygon (mm); defaults to civil.parcel."),
    includeBuildingShadows: z.boolean().default(true).describe("Include 3D building wall/slab shadow occlusion (default true)."),
  })
  .strict();

export const photometricsSiteCalc = defineCalc({
  id: "electrical.photometrics_site",
  version: "1.1.0",
  domain: "electrical",
  title: "Exterior site lighting photometrics, uniformity & property-line spill light (IES LM-63 / RP-8)",
  summary:
    "Evaluates point-by-point IES LM-63 exterior footcandle grids draped over parking/drive/sidewalk zones (with 3D building shadow occlusion and optional TIN grade), computes IES RP-8/RP-20 uniformity (min/max/avg, max:min, avg:min), checks property-line spill light (≤ 0.5 fc default), and compiles the Exterior Luminaire Schedule. PASS requires a sampled property line and grid points in every calculation zone, with at least one zone.",
  codeFamily: null,
  needsModel: true,
  input: photometricsSiteInput,
  example: { gridSpacingFt: 10, maxPropertyLineFc: 0.5, targetAvgFc: 1.0, targetMinFc: 0.2 },
  run: (input, ctx) => {
    if (!ctx.model) {
      throw new Error("electrical.photometrics_site requires an open model");
    }
    const detail: ExteriorSitePhotometricsResult = evaluateExteriorSitePhotometrics(ctx.model, {
      gridSpacingFt: input.gridSpacingFt,
      propertyLineSpacingFt: input.propertyLineSpacingFt,
      maxPropertyLineFc: input.maxPropertyLineFc,
      targetAvgFc: input.targetAvgFc,
      targetMinFc: input.targetMinFc,
      maxToMinRatio: input.maxToMinRatio,
      ...(input.zones !== undefined ? { zones: input.zones } : {}),
      ...(input.zonesOnly !== undefined ? { zonesOnly: input.zonesOnly } : {}),
      ...(input.propertyLine !== undefined ? { propertyLine: input.propertyLine } : {}),
      includeBuildingShadows: input.includeBuildingShadows,
    });

    const issues: CalcIssue[] = [];
    if (detail.zones.length === 0) {
      issues.push({
        severity: "warning",
        message: "No exterior calculation zones. Add a parking bay, pavement area, sidewalk or custom zone.",
        cite: [CITE_IES_RP8_RP20],
      });
    }
    for (const z of detail.zones) {
      if (!z.pass) {
        issues.push({
          severity: "warning",
          message: z.gridPoints.length === 0
            ? `Exterior zone "${z.name}" has no sample points. Check the outline, building footprint and grid spacing.`
            : `Exterior zone "${z.name}": ${z.failReasons.join("; ")}`,
          cite: [CITE_IES_RP8_RP20],
        });
      }
    }
    if (detail.propertyLinePoints.length === 0) {
      issues.push({
        severity: "warning",
        message: "Spill light was not checked. Add a parcel or provide a property line.",
        cite: [CITE_IES_RP8_RP20],
      });
    } else if (!detail.passSpillLight) {
      issues.push({
        severity: "error",
        message: `Property-line spill light exceeds ${detail.maxPropertyLineFc} fc limit at ${detail.spillViolations} point(s) (max ${detail.maxSpillFc} fc).`,
        cite: [CITE_IES_RP8_RP20],
      });
    }
    issues.push({
      severity: "info",
      message: "Needs licensed review: exterior parking illuminance, BUG ratings, and municipal light-trespass limits must be verified by a licensed electrical/civil engineer.",
      cite: [CITE_IES_RP8_RP20],
    });

    const steps: CalcStep[] = [
      {
        label: "Exterior photometric grid & building shadows",
        detail: `Grid ${detail.gridSpacingFt} ft × ${detail.gridSpacingFt} ft, ${detail.zones.length} zone(s), ${detail.totalExteriorLuminaires} exterior luminaire(s) (${detail.totalExteriorWatts} W), ${detail.gridPoints.length} points in ${detail.elapsedMs} ms.`,
        cite: [CITE_IES_LM63, CITE_IES_RP8_RP20],
      },
      ...detail.zones.map((z) => ({
        label: z.name,
        detail: z.gridPoints.length === 0 ? "NOT CHECKED. No grid points." : `Avg ${z.avgFc} fc (≥ ${z.targetAvgFc}), Min ${z.minFc} fc (≥ ${z.targetMinFc}), Max ${z.maxFc} fc, Max:Min ${z.maxMinRatio}:1, Avg:Min ${z.avgMinRatio}:1 — ${z.pass ? "PASS" : "CHECK"}.`,
        cite: [CITE_IES_RP8_RP20],
      })),
      {
        label: "Property-line spill light check",
        detail: detail.propertyLinePoints.length === 0 ? "NOT CHECKED. No perimeter points." : `${detail.propertyLinePoints.length} perimeter points (@ ${detail.propertyLineSpacingFt} ft): max ${detail.maxSpillFc} fc, avg ${detail.avgSpillFc} fc (limit ≤ ${detail.maxPropertyLineFc} fc) — ${detail.passSpillLight ? "PASS" : `FAIL (${detail.spillViolations} violations)`}.`,
        cite: [CITE_IES_RP8_RP20],
      },
    ];

    const values: CalcValue[] = [
      { key: "overall_avg_fc", label: "Exterior average illuminance", value: round(detail.overallAvgFc, 2), unit: "fc", cite: [CITE_IES_RP8_RP20] },
      { key: "overall_min_fc", label: "Exterior minimum illuminance", value: round(detail.overallMinFc, 2), unit: "fc", cite: [CITE_IES_RP8_RP20] },
      { key: "overall_max_fc", label: "Exterior maximum illuminance", value: round(detail.overallMaxFc, 2), unit: "fc", cite: [CITE_IES_RP8_RP20] },
      { key: "max_min_ratio", label: "Max:Min uniformity ratio", value: round(detail.overallMaxMinRatio, 1), unit: "ratio", cite: [CITE_IES_RP8_RP20] },
      { key: "avg_min_ratio", label: "Avg:Min uniformity ratio", value: round(detail.overallAvgMinRatio, 1), unit: "ratio", cite: [CITE_IES_RP8_RP20] },
      { key: "max_property_line_fc", label: "Max property-line spill light", value: round(detail.maxSpillFc, 2), unit: "fc", cite: [CITE_IES_RP8_RP20] },
      { key: "spill_violations", label: "Property-line spill violations", value: detail.spillViolations, unit: "ea", cite: [CITE_IES_RP8_RP20] },
      { key: "exterior_luminaires", label: "Exterior luminaires", value: detail.totalExteriorLuminaires, unit: "ea", cite: [CITE_IES_LM63] },
      { key: "exterior_watts", label: "Total exterior lighting load", value: round(detail.totalExteriorWatts, 1), unit: "W", cite: [CITE_IES_LM63] },
      { key: "status", label: "Exterior site photometrics status", value: detail.status === "not_checked" ? "NOT CHECKED" : detail.pass ? "PASS" : "FAIL", unit: null, cite: [CITE_IES_RP8_RP20] },
    ];

    return { values, steps, issues, detail };
  },
});

export const PHOTOMETRIC_CALCS = [photometricsNormalCalc, photometricsEgressCalc, photometricsSiteCalc] as const;
