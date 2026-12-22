import {
  elementsOfKind,
  lengthText,
  unitSystemOf,
  type BimElement,
  type MepSystem,
  type ModelState,
  type PartInstance,
  type RunSegment,
  type UnitSystem,
  type Vec2,
} from "@permitzip/bim-kernel";
import {
  END_INVERT_KEY,
  evaluateCrossingClearances,
  evaluateRunCoverDepth,
  findRunCrossings,
  OUTER_DIAMETER_KEY,
  resolveServiceHandoffs,
  START_INVERT_KEY,
  surfaceProfileAlong,
  VERTICAL_OFFSET_KEY,
  type CrossingClearanceViolation,
  type RuleContext,
  type RuleDef,
  type RunCoverDepthResult,
  type RunCrossing,
  type ServiceHandoff,
  type SurfaceProfilePiece,
} from "@permitzip/bim-pack/runtime";
import { qty, to } from "@permitzip/bim-units";
import { MANNING_EQUATION, type CivilCitation } from "./citations";
import { circularPartialFlow } from "./hec22";
import { CIVIL_PACK_ID, CIVIL_PARAM, CIVIL_STORM_SERVICE } from "./ids";
import { GRADING_SURFACE_KIND, gradingSurfaceQuery, readGradingSurfaces } from "./surfaces";
import {
  GPM_PER_CFS,
  HAZEN_WILLIAMS_CITATION,
  TEN_STATES_MIN_SLOPE_CITATION,
  tenStatesMinSlopePct,
} from "./utility-calcs";
import {
  UTILITY_PARAM,
  UTILITY_SERVICE,
  UTILITY_STRUCTURE_CLASSES,
  utilityManningNFor,
  type UtilityClassId,
} from "./utility-catalog";

/**
 * Site utility analysis, quantity takeoff, and compliance lint rules (Issue #317):
 * - Crossings and parallel horizontal/vertical separation checks via kernel
 *   `findRunCrossings` + `evaluateCrossingClearances` plus Ten States water-over-sewer check.
 * - Frost/structural cover-depth evaluation against proposed (or existing fallback)
 *   `civil.grading_surface` TIN via kernel `evaluateRunCoverDepth`.
 * - Building-to-site service continuities resolved via kernel `resolveServiceHandoffs`.
 * - Linear-foot pipe and structure-count quantity summary (`utilityQuantitySummary`).
 * - Four WeakMap-cached `RuleDef` lint rules (`UTILITY_LINT_RULES`).
 */

const FT_MM = 304.8;
const IN_MM = 25.4;
const EPS = 1e-6;

export const DEFAULT_MIN_HORIZ_SEPARATION_MM = 10 * FT_MM; // 10 ft = 3048 mm
export const DEFAULT_MIN_VERT_SEPARATION_MM = 18 * IN_MM; // 18 in = 457.2 mm
export const DEFAULT_WATER_MIN_COVER_FT = 3.5;
export const DEFAULT_SANITARY_MIN_COVER_FT = 3.0;
export const DEFAULT_STORM_MIN_COVER_FT = 2.0;
export const DEFAULT_DRY_UTILITY_MIN_COVER_FT = 2.0;
export const DEFAULT_MAX_DOMESTIC_WATER_VELOCITY_FPS = 5.0;
export const DEFAULT_MAX_FIRE_WATER_VELOCITY_FPS = 10.0;
export const DEFAULT_MIN_WATER_PRESSURE_PSI = 20.0;
export const DEFAULT_SANITARY_MIN_VELOCITY_FPS = 2.0;

export const UTILITY_RULE_IDS = {
  waterSewerSeparation: "civil.water_sewer_separation",
  pipeInsufficientCover: "civil.pipe_insufficient_cover",
  sanitaryMinSlopeVelocity: "civil.sanitary_min_slope_velocity",
  waterVelocityPressure: "civil.water_velocity_pressure",
} as const;

export const WATER_SEWER_SEPARATION_CITATION: CivilCitation = {
  source: "code",
  code: "Ten States Standards (GLUMRB Water & Wastewater)",
  edition: "2018 / 2014",
  clause: "Water §8.8.2 & §8.8.3 / Wastewater §38.3",
  detail:
    "Water mains must maintain at least 10 ft (3,048 mm) horizontal separation from sanitary and storm sewers, cross above sewers, and maintain at least 18 in. (457.2 mm) vertical edge-to-edge clearance at crossings.",
  text: "Ten States Standards §8.8.2–8.8.3 water/sewer 10 ft horizontal, 18 in. vertical, and water-over-sewer separation",
};

export const PIPE_COVER_DEPTH_CITATION: CivilCitation = {
  source: "design_criteria",
  code: "Ten States Standards / AWWA M41 / Civil pack frost-cover criteria",
  edition: null,
  clause: "Minimum earth cover above pipe crown",
  detail:
    "Default minimum cover below finished grade: 3.5 ft for potable/fire water mains (frost protection), 3.0 ft for sanitary sewers, and 2.0 ft for storm drains and dry utility conduits; override per project frost depth.",
  text: "Minimum buried utility cover depth (3.5 ft water/fire, 3.0 ft sanitary, 2.0 ft storm/dry default)",
};

export const WATER_VELOCITY_PRESSURE_CITATION: CivilCitation = {
  source: "design_criteria",
  code: "Ten States Standards (GLUMRB Water) / AWWA M31",
  edition: "2018",
  clause: "§8.2.1 Pressure & distribution velocity guidelines",
  detail:
    "Maintain at least 20 psi minimum system pressure under all flow conditions; limit domestic water main velocity to 5.0 ft/s and fire-main velocity to 10.0 ft/s to control head loss and surge.",
  text: "Ten States Standards / AWWA M31 water velocity (<=5 fps domestic, <=10 fps fire) and >=20 psi minimum pressure",
};

export const WATER_SYSTEM_KINDS: readonly string[] = [UTILITY_SERVICE.water, UTILITY_SERVICE.fireWater];
export const SEWER_STORM_SYSTEM_KINDS: readonly string[] = [UTILITY_SERVICE.sanitary, CIVIL_STORM_SERVICE];
export const DRY_UTILITY_SYSTEM_KINDS: readonly string[] = [
  UTILITY_SERVICE.gasSite,
  UTILITY_SERVICE.electricSite,
  UTILITY_SERVICE.telecom,
];
export const ALL_SITE_UTILITY_SYSTEM_KINDS: readonly string[] = [
  ...WATER_SYSTEM_KINDS,
  ...SEWER_STORM_SYSTEM_KINDS,
  ...DRY_UTILITY_SYSTEM_KINDS,
];

const SITE_UTILITY_KIND_SET: ReadonlySet<string> = new Set(ALL_SITE_UTILITY_SYSTEM_KINDS);
const UTILITY_STRUCTURE_CLASS_SET: ReadonlySet<string> = new Set(UTILITY_STRUCTURE_CLASSES);

export interface SiteUtilityAnalysisOptions {
  readonly units?: UnitSystem;
  /** Minimum horizontal water-to-sewer/storm edge-to-edge separation, mm (default 3,048 mm = 10 ft). */
  readonly minHorizontalSeparationMm?: number;
  /** Minimum vertical water-to-sewer/storm edge-to-edge clearance at crossings, mm (default 457.2 mm = 18 in.). */
  readonly minVerticalSeparationMm?: number;
  /** Default minimum cover for water and fire-water mains, ft (default 3.5 ft). */
  readonly minWaterCoverFt?: number;
  /** Default minimum cover for sanitary sewer pipes, ft (default 3.0 ft). */
  readonly minSanitaryCoverFt?: number;
  /** Default minimum cover for storm drain pipes, ft (default 2.0 ft). */
  readonly minStormCoverFt?: number;
  /** Default minimum cover for dry utility conduits, ft (default 2.0 ft). */
  readonly minDryUtilityCoverFt?: number;
  /** Maximum domestic water main velocity, fps (default 5.0 fps). */
  readonly maxDomesticWaterVelocityFps?: number;
  /** Maximum fire-water main velocity, fps (default 10.0 fps). */
  readonly maxFireWaterVelocityFps?: number;
  /** Minimum allowable static/residual water pressure, psi (default 20.0 psi). */
  readonly minWaterPressurePsi?: number;
  /** Include all cross-service handoffs in the model, not only those touching civil site utilities (default false). */
  readonly includeAllHandoffs?: boolean;
}

export interface SiteUtilityPipeSummary {
  readonly segmentId: string;
  readonly systemId: string;
  readonly serviceKind: string;
  readonly diameterIn: number;
  readonly outerDiameterMm: number;
  readonly lengthFt: number;
  readonly materialId: string | null;
  readonly slopePct: number;
  readonly startInvertFt: number;
  readonly endInvertFt: number;
  readonly minCoverFt: number | null;
  readonly maxTrenchDepthFt: number | null;
  readonly minRequiredCoverFt: number;
  /** Length of the pipe with no ground above it on the surfaces read (the proposed ones, where there are any), ft; null with no surface in the model. */
  readonly groundMissingFt: number | null;
  readonly meetsMinCover: boolean | null;
  readonly designFlowGpm: number | null;
  readonly staticPressurePsi: number | null;
  readonly velocityFps: number | null;
  readonly fullVelocityFps: number | null;
  readonly coverResult: RunCoverDepthResult | null;
}

export interface SiteUtilityStructureSummary {
  readonly elementId: string;
  readonly classId: UtilityClassId;
  readonly mark: string;
  readonly positionMm: { readonly x: number; readonly y: number };
  readonly rimElevationFt: number | null;
  readonly invertElevationFt: number | null;
  readonly surfaceElevationFt: number | null;
}

export interface SiteUtilityCrossingFinding {
  readonly crossing: RunCrossing;
  readonly violation: CrossingClearanceViolation | null;
  readonly sewerAboveWater: boolean;
  readonly compliant: boolean;
  readonly horizontalClearanceFt: number;
  readonly verticalClearanceIn: number;
  readonly message: string | null;
}

export interface SiteUtilityCoverIssue {
  readonly segmentId: string;
  readonly serviceKind: string;
  readonly diameterIn: number;
  readonly minCoverFt: number;
  readonly requiredCoverFt: number;
  readonly shortfallFt: number;
  readonly atMm: { readonly x: number; readonly y: number; readonly z: number };
  readonly coverResult: RunCoverDepthResult;
}

export interface UtilityPipeQuantityRow {
  readonly serviceKind: string;
  readonly diameterIn: number;
  readonly materialId: string;
  readonly segmentCount: number;
  readonly totalLengthFt: number;
}

export interface UtilityStructureQuantityRow {
  readonly classId: UtilityClassId;
  readonly count: number;
  readonly elementIds: readonly string[];
}

export interface SiteUtilityQuantities {
  readonly pipes: readonly UtilityPipeQuantityRow[];
  readonly structures: readonly UtilityStructureQuantityRow[];
  readonly totalPipeLengthFt: number;
  readonly totalStructureCount: number;
}

export interface SiteUtilityAnalysis {
  readonly units: UnitSystem;
  readonly surfaceId: string | null;
  readonly surfaceRole: "proposed" | "existing" | "unassigned" | null;
  readonly pipes: readonly SiteUtilityPipeSummary[];
  readonly structures: readonly SiteUtilityStructureSummary[];
  readonly crossings: readonly SiteUtilityCrossingFinding[];
  readonly coverIssues: readonly SiteUtilityCoverIssue[];
  readonly handoffs: readonly ServiceHandoff[];
  readonly quantities: SiteUtilityQuantities;
}

type Elements = Readonly<Record<string, BimElement>>;

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function clip160(text: string): string {
  return text.length <= 160 ? text : `${text.slice(0, 157)}...`;
}

function segmentNominalMm(seg: RunSegment): number {
  const s = seg.size;
  if (s.shape === "pipe") return s.nominalMm;
  if (s.shape === "conduit") return s.tradeSizeMm;
  if (s.shape === "round") return s.diameter;
  return s.height;
}

function segmentOuterDiamMm(seg: RunSegment): number {
  const override = finiteNumber(seg.values?.[OUTER_DIAMETER_KEY]);
  if (override !== null && override > 0) return override;
  return segmentNominalMm(seg);
}

function segmentMaterialId(seg: RunSegment): string | null {
  const s = seg.size;
  if (s.shape === "pipe") return s.materialId ?? s.material;
  if (s.shape === "conduit") return s.conduitType;
  return null;
}

function levelElevationMmOf(elements: Elements, levelId: string): number {
  const lvl = elements[levelId];
  return lvl?.kind === "level" ? lvl.elevationMm : 0;
}

function linkedPartInvertMm(elements: Elements, elementId: string | undefined): number | null {
  if (!elementId) return null;
  const el = elements[elementId];
  if (el?.kind !== "part") return null;
  return finiteNumber(el.values[CIVIL_PARAM.invertElevation]);
}

function segmentEndInvertsMm(
  seg: RunSegment,
  elements: Elements,
  odMm: number,
): { readonly startMm: number; readonly endMm: number } {
  const explicitStart = finiteNumber(seg.values?.[START_INVERT_KEY]);
  const explicitEnd = finiteNumber(seg.values?.[END_INVERT_KEY]);
  if (explicitStart !== null && explicitEnd !== null) {
    return { startMm: explicitStart, endMm: explicitEnd };
  }

  const lvlZ = levelElevationMmOf(elements, seg.levelId);
  const vOff = finiteNumber(seg.values?.[VERTICAL_OFFSET_KEY]) ?? 0;
  const geomStart = lvlZ + vOff + seg.start.z - odMm / 2;
  const geomEnd = lvlZ + vOff + seg.end.z - odMm / 2;

  const linkedStart = linkedPartInvertMm(elements, seg.links.start?.elementId);
  const linkedEnd = linkedPartInvertMm(elements, seg.links.end?.elementId);

  return {
    startMm: explicitStart ?? linkedStart ?? geomStart,
    endMm: explicitEnd ?? linkedEnd ?? geomEnd,
  };
}

/** Both storm and utility cover use one terrain role for the whole run. A lower-priority
 * surface must not hide a gap in the chosen survey. Keep the same order for points and profiles. */
export function resolveGradingSurfaceEvaluator(elements: Elements): {
  readonly proposedIds: readonly string[];
  readonly surfaceId: string | null;
  readonly surfaceRole: "proposed" | "existing" | "unassigned" | null;
  readonly elevationAt: ((xMm: number, yMm: number) => number | null) | null;
  readonly profileAlong?: (a: Vec2, b: Vec2) => readonly SurfaceProfilePiece[] | null;
} {
  const { surfaces } = readGradingSurfaces(elements);
  if (surfaces.length === 0) {
    return { proposedIds: [], surfaceId: null, surfaceRole: null, elevationAt: null };
  }
  const proposed = surfaces.filter((s) => s.role === "proposed");
  const proposedIds = proposed.map((s) => s.id);
  const existing = surfaces.filter((s) => s.role === "existing");
  const chosen = proposed.length > 0 ? proposed : existing.length > 0 ? existing : surfaces;

  const evaluators = chosen
    .map((s) => {
      const el = elements[s.id];
      const ev = el ? gradingSurfaceQuery(el) : null;
      return ev ? { surface: s, ev } : null;
    })
    .filter((row): row is { readonly surface: (typeof chosen)[number]; readonly ev: NonNullable<ReturnType<typeof gradingSurfaceQuery>> } => row !== null);

  if (evaluators.length === 0) {
    return { proposedIds, surfaceId: null, surfaceRole: null, elevationAt: null };
  }

  const primary = evaluators[0]!;
  const terrain = evaluators.map(({ ev }) => ev);
  return {
    proposedIds,
    surfaceId: primary.surface.id,
    surfaceRole: primary.surface.role,
    elevationAt: (xMm: number, yMm: number): number | null => {
      for (const { ev } of evaluators) {
        const z = ev.elevationAt(xMm, yMm);
        if (z !== null && Number.isFinite(z)) return z;
      }
      return null;
    },
    profileAlong: (a, b) => surfaceProfileAlong(terrain, a, b, "first"),
  };
}

function defaultMinCoverFtFor(serviceKind: string, opts?: SiteUtilityAnalysisOptions): number {
  if (serviceKind === UTILITY_SERVICE.water || serviceKind === UTILITY_SERVICE.fireWater) {
    return opts?.minWaterCoverFt ?? DEFAULT_WATER_MIN_COVER_FT;
  }
  if (serviceKind === UTILITY_SERVICE.sanitary) {
    return opts?.minSanitaryCoverFt ?? DEFAULT_SANITARY_MIN_COVER_FT;
  }
  if (serviceKind === CIVIL_STORM_SERVICE) {
    return opts?.minStormCoverFt ?? DEFAULT_STORM_MIN_COVER_FT;
  }
  return opts?.minDryUtilityCoverFt ?? DEFAULT_DRY_UTILITY_MIN_COVER_FT;
}

function buildQuantitySummary(
  pipes: readonly SiteUtilityPipeSummary[],
  structures: readonly SiteUtilityStructureSummary[],
): SiteUtilityQuantities {
  const pipeMap = new Map<
    string,
    { serviceKind: string; diameterIn: number; materialId: string; segmentCount: number; totalLengthFt: number }
  >();
  let totalPipeLengthFt = 0;

  for (const p of pipes) {
    const diamRounded = Math.round(p.diameterIn * 100) / 100;
    const mat = p.materialId ?? "unspecified";
    const key = `${p.serviceKind}|${diamRounded}|${mat}`;
    totalPipeLengthFt += p.lengthFt;
    const existing = pipeMap.get(key);
    if (existing) {
      existing.segmentCount += 1;
      existing.totalLengthFt += p.lengthFt;
    } else {
      pipeMap.set(key, {
        serviceKind: p.serviceKind,
        diameterIn: diamRounded,
        materialId: mat,
        segmentCount: 1,
        totalLengthFt: p.lengthFt,
      });
    }
  }

  const pipeRows: UtilityPipeQuantityRow[] = [...pipeMap.values()].sort(
    (a, b) =>
      a.serviceKind.localeCompare(b.serviceKind) ||
      a.diameterIn - b.diameterIn ||
      a.materialId.localeCompare(b.materialId),
  );

  const structMap = new Map<UtilityClassId, string[]>();
  for (const s of structures) {
    const list = structMap.get(s.classId);
    if (list) list.push(s.elementId);
    else structMap.set(s.classId, [s.elementId]);
  }

  const structureRows: UtilityStructureQuantityRow[] = [...structMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([classId, elementIds]) => ({
      classId,
      count: elementIds.length,
      elementIds: [...elementIds].sort(),
    }));

  return {
    pipes: pipeRows,
    structures: structureRows,
    totalPipeLengthFt,
    totalStructureCount: structures.length,
  };
}

/**
 * Analyzes all civil site utility pipes, structures, water-vs-sewer/storm crossings,
 * earth cover depth against the grading TIN, building-to-site service handoffs, and
 * utility plan quantity takeoffs.
 */
export function analyzeSiteUtilities(
  model: Pick<ModelState, "elements" | "settings">,
  opts?: SiteUtilityAnalysisOptions,
): SiteUtilityAnalysis {
  const elements = model.elements;
  const units = opts?.units ?? unitSystemOf(model);
  const surface = resolveGradingSurfaceEvaluator(elements);

  const systemsById = new Map<string, MepSystem>();
  for (const sys of elementsOfKind(elements, "mep_system")) {
    systemsById.set(sys.id, sys);
  }

  const pipes: SiteUtilityPipeSummary[] = [];
  const coverIssues: SiteUtilityCoverIssue[] = [];

  for (const seg of elementsOfKind(elements, "run_segment")) {
    const sys = systemsById.get(seg.systemId);
    const serviceKind = sys?.systemKind ?? null;
    if (serviceKind === null || !SITE_UTILITY_KIND_SET.has(serviceKind)) continue;

    const nominalMm = segmentNominalMm(seg);
    const diameterIn = nominalMm / IN_MM;
    const odMm = segmentOuterDiamMm(seg);
    const lengthMm = Math.hypot(seg.end.x - seg.start.x, seg.end.y - seg.start.y);
    const lengthFt = lengthMm / FT_MM;
    const materialId = segmentMaterialId(seg);
    const inverts = segmentEndInvertsMm(seg, elements, odMm);
    const dzMm = Math.abs(inverts.endMm - inverts.startMm);
    const slopePct = lengthMm > EPS ? (dzMm / lengthMm) * 100 : 0;

    const customMinCoverMm =
      finiteNumber(seg.values?.[UTILITY_PARAM.minCover]) ??
      finiteNumber(sys?.values?.[UTILITY_PARAM.minCover]);
    const minRequiredCoverMm =
      customMinCoverMm !== null && customMinCoverMm >= 0
        ? customMinCoverMm
        : defaultMinCoverFtFor(serviceKind, opts) * FT_MM;
    const minRequiredCoverFt = minRequiredCoverMm / FT_MM;

    let coverResult: RunCoverDepthResult | null = null;
    if (surface.elevationAt) {
      const surfaceProfile = surface.profileAlong?.(seg.start, seg.end);
      coverResult = evaluateRunCoverDepth(seg, surface.elevationAt, {
        outerDiameterMm: odMm,
        minCoverMm: minRequiredCoverMm,
        endInvertsMm: inverts,
        ...(surfaceProfile ? { surfaceProfile } : {}),
      });
      if (coverResult.meetsMinCover === false && coverResult.minCoverMm !== null) {
        const pt = coverResult.minCoverPointMm ?? {
          x: (seg.start.x + seg.end.x) / 2,
          y: (seg.start.y + seg.end.y) / 2,
        };
        const t = lengthMm > EPS && coverResult.minCoverStationMm !== null ? coverResult.minCoverStationMm / lengthMm : 0.5;
        const crownZ = inverts.startMm + t * (inverts.endMm - inverts.startMm) + odMm;
        coverIssues.push({
          segmentId: seg.id,
          serviceKind,
          diameterIn,
          minCoverFt: coverResult.minCoverMm / FT_MM,
          requiredCoverFt: minRequiredCoverFt,
          shortfallFt: Math.max(0, (minRequiredCoverMm - coverResult.minCoverMm) / FT_MM),
          atMm: { x: pt.x, y: pt.y, z: crownZ },
          coverResult,
        });
      }
    }

    const segDesignFlow = finiteNumber(seg.values?.[UTILITY_PARAM.designFlowGpm]);
    const sysDesignFlow = finiteNumber(sys?.values?.[UTILITY_PARAM.designFlowGpm]);
    const flowFallback = Number.isFinite(seg.flow) && seg.flow > 0 ? seg.flow : null;
    const designFlowGpm = segDesignFlow ?? flowFallback ?? sysDesignFlow;

    const staticPressurePsi =
      finiteNumber(seg.values?.[UTILITY_PARAM.staticPressure]) ??
      finiteNumber(sys?.values?.[UTILITY_PARAM.staticPressure]);

    let velocityFps: number | null = null;
    let fullVelocityFps: number | null = null;

    if (serviceKind === UTILITY_SERVICE.water || serviceKind === UTILITY_SERVICE.fireWater) {
      if (designFlowGpm !== null && designFlowGpm >= 0 && diameterIn > 0) {
        const areaFt2 = (Math.PI * Math.pow(diameterIn / 12, 2)) / 4;
        velocityFps = designFlowGpm / GPM_PER_CFS / areaFt2;
      }
    } else if (serviceKind === UTILITY_SERVICE.sanitary || serviceKind === CIVIL_STORM_SERVICE) {
      if (diameterIn > 0) {
        const n = finiteNumber(seg.values?.[CIVIL_PARAM.manningN]) ?? utilityManningNFor(materialId);
        const sanitaryGpd =
          finiteNumber(seg.values?.[UTILITY_PARAM.sanitaryFlowGpd]) ??
          finiteNumber(sys?.values?.[UTILITY_PARAM.sanitaryFlowGpd]);
        const qCfs =
          designFlowGpm !== null
            ? designFlowGpm / GPM_PER_CFS
            : sanitaryGpd !== null
              ? sanitaryGpd / 1440 / GPM_PER_CFS
              : 0;
        const partial = circularPartialFlow(diameterIn / 12, slopePct / 100, n, qCfs);
        fullVelocityFps = partial.fullVelocityFps;
        velocityFps = qCfs > 0 ? partial.velocityFps : partial.fullVelocityFps;
      }
    }

    pipes.push({
      segmentId: seg.id,
      systemId: seg.systemId,
      serviceKind,
      diameterIn,
      outerDiameterMm: odMm,
      lengthFt,
      materialId,
      slopePct,
      startInvertFt: inverts.startMm / FT_MM,
      endInvertFt: inverts.endMm / FT_MM,
      minCoverFt: coverResult?.minCoverMm !== null && coverResult !== null ? coverResult.minCoverMm / FT_MM : null,
      maxTrenchDepthFt:
        coverResult?.maxTrenchDepthMm !== null && coverResult !== null ? coverResult.maxTrenchDepthMm / FT_MM : null,
      minRequiredCoverFt,
      groundMissingFt: coverResult ? coverResult.uncoveredLengthMm / FT_MM : null,
      meetsMinCover: coverResult?.meetsMinCover ?? null,
      designFlowGpm,
      staticPressurePsi,
      velocityFps,
      fullVelocityFps,
      coverResult,
    });
  }

  // Site utility structures / appurtenances
  const structures: SiteUtilityStructureSummary[] = [];
  for (const part of elementsOfKind(elements, "part")) {
    if (!part.classId || !UTILITY_STRUCTURE_CLASS_SET.has(part.classId)) continue;
    const rimMm = finiteNumber(part.values[CIVIL_PARAM.rimElevation]);
    const invMm = finiteNumber(part.values[CIVIL_PARAM.invertElevation]);
    const surfMm = surface.elevationAt ? surface.elevationAt(part.position.x, part.position.y) : null;
    structures.push({
      elementId: part.id,
      classId: part.classId as UtilityClassId,
      mark: part.mark ?? part.id,
      positionMm: { x: part.position.x, y: part.position.y },
      rimElevationFt: rimMm !== null ? rimMm / FT_MM : null,
      invertElevationFt: invMm !== null ? invMm / FT_MM : null,
      surfaceElevationFt: surfMm !== null ? surfMm / FT_MM : null,
    });
  }

  // Water/fire-water vs sanitary/storm crossings & parallel horizontal separation
  const minHorizMm = opts?.minHorizontalSeparationMm ?? DEFAULT_MIN_HORIZ_SEPARATION_MM;
  const minVertMm = opts?.minVerticalSeparationMm ?? DEFAULT_MIN_VERT_SEPARATION_MM;

  const rawCrossings = findRunCrossings(elements, {
    systemKindsA: WATER_SYSTEM_KINDS,
    systemKindsB: SEWER_STORM_SYSTEM_KINDS,
    minHorizontalClearanceMm: minHorizMm,
    excludeConnected: true,
    outerDiameterMm: (seg) => segmentOuterDiamMm(seg),
    centerlineZMm: (seg, t, els) => {
      const od = segmentOuterDiamMm(seg);
      const inv = segmentEndInvertsMm(seg, els, od);
      return inv.startMm + t * (inv.endMm - inv.startMm) + od / 2;
    },
  });

  const violations = evaluateCrossingClearances(rawCrossings, {
    minVerticalMm: minVertMm,
    minHorizontalMm: minHorizMm,
    units,
  });
  const violationByCrossing = new Map<RunCrossing, CrossingClearanceViolation>();
  for (const v of violations) {
    violationByCrossing.set(v.crossing, v);
  }

  const crossings: SiteUtilityCrossingFinding[] = rawCrossings.map((c) => {
    const violation = violationByCrossing.get(c) ?? null;
    // systemKindsA = water/fireWater, systemKindsB = sanitary/storm -> c.above === "b" means sewer/storm is above water.
    const sewerAboveWater = c.kind === "crossing" && c.above === "b";
    const compliant = violation === null && !sewerAboveWater;

    let message: string | null = null;
    if (violation) {
      message = sewerAboveWater
        ? clip160(`${violation.message}; sewer/storm crosses above water main`)
        : clip160(violation.message);
    } else if (sewerAboveWater) {
      message = clip160(
        `Sewer/storm run ${c.segmentBId} crosses above water run ${c.segmentAId} (${lengthText(c.verticalClearanceMm, units)} clear); water must cross over sewer`,
      );
    }

    return {
      crossing: c,
      violation,
      sewerAboveWater,
      compliant,
      horizontalClearanceFt: c.horizontalClearanceMm / FT_MM,
      verticalClearanceIn: c.verticalClearanceMm / IN_MM,
      message,
    };
  });

  // Building-to-site service handoffs
  const allHandoffs = resolveServiceHandoffs(elements);
  const handoffs = opts?.includeAllHandoffs
    ? allHandoffs
    : allHandoffs.filter(
        (h) => SITE_UTILITY_KIND_SET.has(h.fromSystemKind) || SITE_UTILITY_KIND_SET.has(h.toSystemKind),
      );

  const quantities = buildQuantitySummary(pipes, structures);

  return {
    units,
    surfaceId: surface.surfaceId,
    surfaceRole: surface.surfaceRole,
    pipes,
    structures,
    crossings,
    coverIssues,
    handoffs,
    quantities,
  };
}

function isSiteUtilityAnalysis(
  input: SiteUtilityAnalysis | Pick<ModelState, "elements" | "settings">,
): input is SiteUtilityAnalysis {
  return "quantities" in input && "pipes" in input && "structures" in input;
}

/**
 * Returns linear-foot pipe totals grouped by `(serviceKind, diameterIn, materialId)`
 * and structure counts grouped by `classId`, matching utility plan quantity tables.
 */
export function utilityQuantitySummary(
  source: SiteUtilityAnalysis | Pick<ModelState, "elements" | "settings">,
  opts?: SiteUtilityAnalysisOptions,
): SiteUtilityQuantities {
  if (isSiteUtilityAnalysis(source)) return source.quantities;
  return analyzeSiteUtilities(source, opts).quantities;
}

// ---------------------------------------------------------------------------
// WeakMap-cached site utility lint rules (UTILITY_LINT_RULES)
// ---------------------------------------------------------------------------

interface UtilityLintFinding {
  readonly rule: string;
  readonly severity: "error" | "warning";
  readonly elementIds: readonly string[];
  readonly atMm: { readonly x: number; readonly y: number; readonly z: number };
  readonly message: string;
  readonly citations: readonly CivilCitation[];
}

interface CachedUtilityLint {
  readonly units: UnitSystem;
  readonly analysis: SiteUtilityAnalysis;
  readonly findingsByElement: ReadonlyMap<string, readonly UtilityLintFinding[]>;
}

const utilityLintCache = new WeakMap<Elements, CachedUtilityLint>();

function utilityLintOf(model: Pick<ModelState, "elements" | "settings">): CachedUtilityLint {
  const elements = model.elements;
  const units = unitSystemOf(model);
  const hit = utilityLintCache.get(elements);
  if (hit && hit.units === units) return hit;

  const analysis = analyzeSiteUtilities(model, { units });
  const findingsByElement = new Map<string, UtilityLintFinding[]>();
  const push = (primaryId: string, finding: UtilityLintFinding): void => {
    const list = findingsByElement.get(primaryId);
    if (list) list.push(finding);
    else findingsByElement.set(primaryId, [finding]);
  };

  // 1. Water / fire-water vs sanitary / storm separation & water-over-sewer
  for (const c of analysis.crossings) {
    if (c.compliant || c.message === null) continue;
    push(c.crossing.segmentAId, {
      rule: UTILITY_RULE_IDS.waterSewerSeparation,
      severity: "error",
      elementIds: [c.crossing.segmentAId, c.crossing.segmentBId],
      atMm: {
        x: c.crossing.pointMm.x,
        y: c.crossing.pointMm.y,
        z: (c.crossing.centerlineZAMm + c.crossing.centerlineZBMm) / 2,
      },
      message: c.message,
      citations: [WATER_SEWER_SEPARATION_CITATION],
    });
  }

  // 2. Insufficient earth cover below grading TIN
  for (const ci of analysis.coverIssues) {
    const actualMm = ci.minCoverFt * FT_MM;
    const reqMm = ci.requiredCoverFt * FT_MM;
    const shortMm = ci.shortfallFt * FT_MM;
    push(ci.segmentId, {
      rule: UTILITY_RULE_IDS.pipeInsufficientCover,
      severity: "warning",
      elementIds: analysis.surfaceId ? [ci.segmentId, analysis.surfaceId] : [ci.segmentId],
      atMm: ci.atMm,
      message: clip160(
        `Utility pipe ${ci.segmentId} (${ci.serviceKind}) has ${lengthText(actualMm, units)} cover, below ${lengthText(reqMm, units)} min (${lengthText(shortMm, units)} short)`,
      ),
      citations: [PIPE_COVER_DEPTH_CITATION],
    });
  }

  // 3. Sanitary minimum slope & self-cleansing velocity (Ten States Standards)
  // 4. Water / fire-water velocity & minimum static pressure
  for (const pipe of analysis.pipes) {
    const seg = elements[pipe.segmentId];
    if (seg?.kind !== "run_segment") continue;
    const midAt = {
      x: (seg.start.x + seg.end.x) / 2,
      y: (seg.start.y + seg.end.y) / 2,
      z: ((pipe.startInvertFt + pipe.endInvertFt) / 2) * FT_MM + pipe.outerDiameterMm / 2,
    };

    if (pipe.serviceKind === UTILITY_SERVICE.sanitary && pipe.diameterIn > 0) {
      const minSlopePct = tenStatesMinSlopePct(pipe.diameterIn, "main");
      const flatSlope = pipe.slopePct < minSlopePct - 1e-4;
      const slowVel = pipe.fullVelocityFps !== null && pipe.fullVelocityFps < DEFAULT_SANITARY_MIN_VELOCITY_FPS - 1e-4;
      if (flatSlope || slowVel) {
        const velStr = pipe.fullVelocityFps !== null ? `${pipe.fullVelocityFps.toFixed(2)} ft/s` : "0.00 ft/s";
        const reason =
          flatSlope && slowVel
            ? `slope ${pipe.slopePct.toFixed(2)}% (< ${minSlopePct.toFixed(2)}% min) and full velocity ${velStr} (< 2.0 ft/s)`
            : flatSlope
              ? `slope ${pipe.slopePct.toFixed(2)}% is flatter than Ten States ${minSlopePct.toFixed(2)}% min for ${pipe.diameterIn.toFixed(0)} in. pipe`
              : `full velocity ${velStr} is below 2.0 ft/s self-cleansing minimum`;
        push(pipe.segmentId, {
          rule: UTILITY_RULE_IDS.sanitaryMinSlopeVelocity,
          severity: "warning",
          elementIds: [pipe.segmentId],
          atMm: midAt,
          message: clip160(`Sanitary pipe ${pipe.segmentId} fails Ten States criteria: ${reason}`),
          citations: [TEN_STATES_MIN_SLOPE_CITATION, MANNING_EQUATION],
        });
      }
    }

    if (pipe.serviceKind === UTILITY_SERVICE.water || pipe.serviceKind === UTILITY_SERVICE.fireWater) {
      const isFire = pipe.serviceKind === UTILITY_SERVICE.fireWater;
      const maxVel = isFire ? DEFAULT_MAX_FIRE_WATER_VELOCITY_FPS : DEFAULT_MAX_DOMESTIC_WATER_VELOCITY_FPS;
      if (pipe.velocityFps !== null && pipe.velocityFps > maxVel + 1e-4) {
        push(pipe.segmentId, {
          rule: UTILITY_RULE_IDS.waterVelocityPressure,
          severity: "warning",
          elementIds: [pipe.segmentId],
          atMm: midAt,
          message: clip160(
            `${isFire ? "Fire water" : "Water"} pipe ${pipe.segmentId} velocity ${pipe.velocityFps.toFixed(2)} ft/s exceeds ${maxVel.toFixed(1)} ft/s limit at ${pipe.designFlowGpm?.toFixed(0) ?? "?"} gpm`,
          ),
          citations: [WATER_VELOCITY_PRESSURE_CITATION, HAZEN_WILLIAMS_CITATION],
        });
      }
      if (pipe.staticPressurePsi !== null && pipe.staticPressurePsi < DEFAULT_MIN_WATER_PRESSURE_PSI - 1e-4) {
        push(pipe.segmentId, {
          rule: UTILITY_RULE_IDS.waterVelocityPressure,
          severity: "warning",
          elementIds: [pipe.segmentId],
          atMm: midAt,
          message: clip160(
            `${isFire ? "Fire water" : "Water"} pipe ${pipe.segmentId} pressure ${pipe.staticPressurePsi.toFixed(1)} psi is below ${DEFAULT_MIN_WATER_PRESSURE_PSI.toFixed(0)} psi minimum`,
          ),
          citations: [WATER_VELOCITY_PRESSURE_CITATION],
        });
      }
    }
  }

  const cached: CachedUtilityLint = { units, analysis, findingsByElement };
  utilityLintCache.set(elements, cached);
  return cached;
}

const mmToFt = (mm: number): number => to(qty("length", mm, "mm"), "ft");

function emitUtilityRuleFindings(ctx: RuleContext, el: BimElement, ruleId: string): void {
  const { findingsByElement } = utilityLintOf(ctx.model);
  const list = findingsByElement.get(el.id);
  if (!list) return;
  for (const f of list) {
    if (f.rule !== ruleId) continue;
    ctx.emit({
      rule: f.rule,
      severity: f.severity,
      elementIds: f.elementIds,
      at: {
        level: ctx.levelNameOf(el),
        x_ft: mmToFt(f.atMm.x),
        y_ft: mmToFt(f.atMm.y),
        z_ft: mmToFt(f.atMm.z),
      },
      message: f.message,
    });
  }
}

export const WATER_SEWER_SEPARATION_RULE: RuleDef = {
  id: UTILITY_RULE_IDS.waterSewerSeparation,
  version: 1,
  pack: CIVIL_PACK_ID,
  severity: "error",
  title: "Water or fire main violates separation from sanitary or storm sewer",
  scope: "element",
  kinds: ["run_segment"],
  run(ctx, el) {
    if (el.kind !== "run_segment") return;
    emitUtilityRuleFindings(ctx, el, UTILITY_RULE_IDS.waterSewerSeparation);
  },
};

export const PIPE_INSUFFICIENT_COVER_RULE: RuleDef = {
  id: UTILITY_RULE_IDS.pipeInsufficientCover,
  version: 1,
  pack: CIVIL_PACK_ID,
  severity: "warning",
  title: "Site utility pipe cover below minimum frost or structural depth",
  scope: "element",
  kinds: ["run_segment"],
  reads: [GRADING_SURFACE_KIND],
  run(ctx, el) {
    if (el.kind !== "run_segment") return;
    emitUtilityRuleFindings(ctx, el, UTILITY_RULE_IDS.pipeInsufficientCover);
  },
};

export const SANITARY_MIN_SLOPE_VELOCITY_RULE: RuleDef = {
  id: UTILITY_RULE_IDS.sanitaryMinSlopeVelocity,
  version: 1,
  pack: CIVIL_PACK_ID,
  severity: "warning",
  title: "Sanitary gravity pipe below Ten States minimum slope or 2.0 ft/s self-cleansing velocity",
  scope: "element",
  kinds: ["run_segment"],
  run(ctx, el) {
    if (el.kind !== "run_segment") return;
    emitUtilityRuleFindings(ctx, el, UTILITY_RULE_IDS.sanitaryMinSlopeVelocity);
  },
};

export const WATER_VELOCITY_PRESSURE_RULE: RuleDef = {
  id: UTILITY_RULE_IDS.waterVelocityPressure,
  version: 1,
  pack: CIVIL_PACK_ID,
  severity: "warning",
  title: "Water or fire pipe exceeds velocity limit or falls below minimum pressure",
  scope: "element",
  kinds: ["run_segment"],
  run(ctx, el) {
    if (el.kind !== "run_segment") return;
    emitUtilityRuleFindings(ctx, el, UTILITY_RULE_IDS.waterVelocityPressure);
  },
};

/** All 4 site utility separation, cover, slope/velocity, and pressure lint rules. */
export const UTILITY_LINT_RULES: readonly RuleDef[] = [
  WATER_SEWER_SEPARATION_RULE,
  PIPE_INSUFFICIENT_COVER_RULE,
  SANITARY_MIN_SLOPE_VELOCITY_RULE,
  WATER_VELOCITY_PRESSURE_RULE,
];

export type { PartInstance };
