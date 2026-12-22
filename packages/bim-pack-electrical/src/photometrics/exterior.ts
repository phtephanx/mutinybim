import {
  areaRingsProblem,
  elementsOfKind,
  outlineAreaMm2,
  querySurfaceElevation,
  type BimElement,
  type ElementId,
  type ModelState,
  type PartInstance,
  type Slab,
  type Vec2,
  type Zone,
} from "@permitzip/bim-kernel";
import { collectPlacedLuminaires, emitsNormalLight, type PhotometricGridPoint, type PlacedLuminaire } from "./calc";
import { sampleCandelaDirection } from "./ies-parser";
import { occlusionIndexOf, type OcclusionIndex } from "./occlusion";

/**
 * Exterior Site Lighting & Photometrics engine extending `bim-pack-electrical`'s
 * existing ANSI/IES LM-63-19 point-by-point + 3D building shadow occlusion engine
 * (Issue #318 — zero duplicate lighting engines).
 *
 * Evaluates exterior calculation zones (parking bays, paved drive aisles,
 * sidewalks, or custom site polygons) draped over site/TIN grade, computes IES
 * RP-8 / RP-20 uniformity ratios (min/max/avg, max:min, avg:min), evaluates
 * property-line spill light along the parcel perimeter, and builds the live
 * Exterior Luminaire Schedule.
 */

const MM_PER_FT = 304.8;
const SQMM_PER_SQFT = MM_PER_FT * MM_PER_FT;
/** Exterior pole luminaires throw up to 200 ft laterally. */
const MAX_EXTERIOR_LUMINAIRE_RADIUS_MM = 200 * MM_PER_FT;

const EXTERIOR_ZONE_CLASSES = new Set([
  "civil.parking_bay",
  "civil.pavement_area",
  "civil.sidewalk",
]);

export interface ExteriorCustomZone {
  readonly id: string;
  readonly name: string;
  readonly outline: readonly Vec2[];
  readonly targetAvgFc?: number;
  readonly targetMinFc?: number;
  readonly maxUniformityRatio?: number;
}

export interface ExteriorSitePhotometricsOptions {
  /** Grid spacing across exterior parking/drive zones in feet (default 10 ft). */
  readonly gridSpacingFt?: number;
  /** Sampling interval along parcel property line in feet (default 10 ft). */
  readonly propertyLineSpacingFt?: number;
  /** Maximum permitted footcandles at the parcel property line (default 0.5 fc per IES/IDA MLO LZ-2/LZ-3). */
  readonly maxPropertyLineFc?: number;
  /** Minimum target average footcandles for parking/drive zones (default 1.0 fc per IES RP-8 / RP-20 Basic). */
  readonly targetAvgFc?: number;
  /** Minimum target point footcandles for parking/drive zones (default 0.2 fc per IES RP-8 / RP-20 Basic). */
  readonly targetMinFc?: number;
  /** Maximum allowed max:min uniformity ratio (default 15:1). */
  readonly maxToMinRatio?: number;
  /** Optional explicit calculation zones evaluated in addition to (or instead of) civil site zones. */
  readonly zones?: readonly ExteriorCustomZone[];
  /** Skip auto-discovered civil parking/pavement/sidewalk zones when `zones` is supplied. */
  readonly zonesOnly?: boolean;
  /** Optional explicit property-line closed polygon (in model mm); defaults to the model's `civil.parcel` zone. */
  readonly propertyLine?: readonly Vec2[];
  /** Include 3D building wall/slab shadow occlusion (default true). */
  readonly includeBuildingShadows?: boolean;
}

export interface ExteriorZoneSummary {
  readonly zoneId: string;
  readonly name: string;
  readonly areaSqFt: number;
  readonly gridCols: number;
  readonly gridRows: number;
  readonly avgFc: number;
  readonly minFc: number;
  readonly maxFc: number;
  readonly maxMinRatio: number;
  readonly avgMinRatio: number;
  readonly targetAvgFc: number;
  readonly targetMinFc: number;
  readonly maxToMinLimit: number;
  readonly pass: boolean;
  readonly failReasons: readonly string[];
  readonly gridPoints: readonly PhotometricGridPoint[];
}

export interface PropertyLineSpillPoint {
  readonly xMm: number;
  readonly yMm: number;
  readonly zMm: number;
  readonly stationFt: number;
  readonly fc: number;
  readonly fail: boolean;
}

export interface ExteriorLuminaireScheduleRow {
  readonly key: string;
  readonly familyName: string;
  readonly typeName: string;
  readonly profileId: string;
  readonly mountingKind: "pole" | "wall_pack" | "bollard";
  readonly mountingHeightFt: number;
  readonly ratedLumens: number;
  readonly inputWatts: number;
  readonly tiltDeg: number;
  readonly quantity: number;
  readonly totalWatts: number;
  readonly marks: readonly string[];
  readonly elementIds: readonly string[];
}

export interface ExteriorSitePhotometricsResult {
  readonly gridSpacingFt: number;
  readonly propertyLineSpacingFt: number;
  readonly maxPropertyLineFc: number;
  readonly zones: readonly ExteriorZoneSummary[];
  readonly propertyLinePoints: readonly PropertyLineSpillPoint[];
  readonly maxSpillFc: number;
  readonly avgSpillFc: number;
  readonly spillViolations: number;
  readonly passSpillLight: boolean;
  readonly luminaires: readonly ExteriorLuminaireScheduleRow[];
  readonly totalExteriorLuminaires: number;
  readonly totalExteriorWatts: number;
  readonly totalAreaSqFt: number;
  readonly overallAvgFc: number;
  readonly overallMinFc: number;
  readonly overallMaxFc: number;
  readonly overallMaxMinRatio: number;
  readonly overallAvgMinRatio: number;
  readonly gridPoints: readonly PhotometricGridPoint[];
  /** A complete site check needs a sampled perimeter and samples in every calculation zone. */
  readonly status: "pass" | "fail" | "not_checked";
  readonly passZones: boolean;
  readonly pass: boolean;
  readonly elapsedMs: number;
}

function roundNum(n: number, digits = 2): number {
  const k = 10 ** digits;
  return Math.round(n * k) / k;
}

function pointInPoly(pt: Vec2, poly: readonly Vec2[]): boolean {
  if (poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i]!.x;
    const yi = poly[i]!.y;
    const xj = poly[j]!.x;
    const yj = poly[j]!.y;
    const intersect = yi > pt.y !== yj > pt.y && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function zoneOutlineOf(zone: Zone): readonly Vec2[] | null {
  const b = zone.bounds as { readonly kind?: string; readonly outline?: readonly Vec2[] } | undefined;
  return b?.kind === "outline" && Array.isArray(b.outline) && b.outline.length >= 3 ? b.outline : null;
}

function directExteriorFc(
  lum: PlacedLuminaire,
  px: number,
  py: number,
  pz: number,
  occlusion: OcclusionIndex | null,
): number {
  const dzMm = pz - lum.zMm;
  const hMm = -dzMm;
  if (hMm <= 50) return 0;

  const dxMm = px - lum.xMm;
  const dyMm = py - lum.yMm;
  const horizSq = dxMm * dxMm + dyMm * dyMm;
  if (horizSq > MAX_EXTERIOR_LUMINAIRE_RADIUS_MM * MAX_EXTERIOR_LUMINAIRE_RADIUS_MM) return 0;

  const distSqMm = horizSq + hMm * hMm;
  const distMm = Math.sqrt(distSqMm);
  const cosTheta = hMm / distMm;
  if (cosTheta <= 1e-4) return 0;

  let lx = dxMm * lum.cosRot + dyMm * lum.sinRot;
  const ly = -dxMm * lum.sinRot + dyMm * lum.cosRot;
  let lz = dzMm;
  if (lum.sinTilt !== 0) {
    const tx = lx * lum.cosTilt - lz * lum.sinTilt;
    const tz = lx * lum.sinTilt + lz * lum.cosTilt;
    lx = tx;
    lz = tz;
  }

  const candela = sampleCandelaDirection(lum.photo.web, lx, ly, lz) * lum.photo.lumenScale * lum.tiltFactor;
  if (candela <= 1e-6) return 0;

  let transmittance = 1.0;
  if (occlusion) {
    // Check building wall/slab shadows (lift start 150 mm above grade so site slab/curb grazing never self-occludes)
    transmittance = occlusion.rayTransmittance(px, py, pz + 150, lum.xMm, lum.yMm, lum.zMm, {
      includeFurniture: false,
      includeStairs: false,
    });
    if (transmittance <= 0.01) return 0;
  }

  const distSqFt = distSqMm / SQMM_PER_SQFT;
  return (candela * lum.photo.llf * transmittance * cosTheta) / distSqFt;
}

/** Determine whether a placed luminaire is an exterior site fixture (pole, bollard, wall pack, or placed outside building slabs). */
function isExteriorLuminaire(
  model: ModelState,
  lum: PlacedLuminaire,
  buildingOutlines: readonly (readonly Vec2[])[],
): { readonly exterior: boolean; readonly mountingKind: "pole" | "wall_pack" | "bollard"; readonly familyName: string; readonly typeName: string } {
  const part = model.elements[lum.id] as PartInstance | undefined;
  const pt = part ? model.elements[part.typeId] : undefined;
  const familyName = pt?.kind === "part_type" ? pt.definition.familyName : "Exterior Luminaire";
  const typeName = pt?.kind === "part_type" ? pt.definition.typeName : lum.mark;
  const text = `${familyName} ${typeName} ${lum.photo.profileId ?? ""}`.toLowerCase();

  if (/\b(pole|area\s*light|site_area_pole|site\s*light|parking|shoebox)\b/.test(text)) {
    return { exterior: true, mountingKind: "pole", familyName, typeName };
  }
  if (/\b(bollard)\b/.test(text)) {
    return { exterior: true, mountingKind: "bollard", familyName, typeName };
  }
  if (/\b(exterior|wall\s*pack|sconce|flood|site)\b/.test(text) && !/\b(exit)\b/.test(text)) {
    return { exterior: true, mountingKind: "wall_pack", familyName, typeName };
  }
  // Fallback: placed outside all ground building footprints
  if (buildingOutlines.length > 0) {
    const insideBuilding = buildingOutlines.some((poly) => pointInPoly({ x: lum.xMm, y: lum.yMm }, poly));
    if (!insideBuilding) {
      return { exterior: true, mountingKind: lum.zMm > 4200 ? "pole" : "wall_pack", familyName, typeName };
    }
  }
  return { exterior: false, mountingKind: "wall_pack", familyName, typeName };
}

function findGradingSurfaceId(model: ModelState): ElementId | null {
  let fallback: ElementId | null = null;
  for (const el of Object.values(model.elements) as BimElement[]) {
    if (String(el.kind) !== "civil.grading_surface") continue;
    const role = (el as unknown as { readonly role?: string }).role;
    if (role === "proposed") return el.id;
    if (!fallback) fallback = el.id;
  }
  return fallback;
}

function sampleGradeZMm(model: ModelState, surfaceId: ElementId | null, xMm: number, yMm: number, fallbackZMm: number): number {
  if (!surfaceId) return fallbackZMm;
  const q = querySurfaceElevation(model.elements, xMm, yMm, { elementId: surfaceId });
  return q && Number.isFinite(q.elevationMm) ? q.elevationMm : fallbackZMm;
}

const EXTERIOR_MEMO = new WeakMap<ModelState["elements"], Map<string, ExteriorSitePhotometricsResult>>();

/** Compute the top Z height (mm) of a floor-hosted part type's geometry (e.g. 18 ft pole luminaire head or 3.5 ft bollard head). */
function partTypeTopZMm(model: ModelState, partId: string): number {
  const part = model.elements[partId] as PartInstance | undefined;
  if (!part || part.kind !== "part") return 0;
  const pt = model.elements[part.typeId];
  if (!pt || pt.kind !== "part_type") return 0;
  let maxZ = 0;
  for (const g of pt.definition.geometry) {
    if (g.kind === "box") {
      const top = (typeof g.center[2] === "number" ? g.center[2] : 0) + (typeof g.size[2] === "number" ? g.size[2] * 0.5 : 0);
      if (top > maxZ) maxZ = top;
    } else if (g.kind === "cylinder") {
      const cz = typeof g.center[2] === "number" ? g.center[2] : 0;
      const half = g.axis === "z" ? (typeof g.height === "number" ? g.height * 0.5 : 0) : (typeof g.radius === "number" ? g.radius : 0);
      if (cz + half > maxZ) maxZ = cz + half;
    } else if (g.kind === "extrusion") {
      const top = (typeof g.z === "number" ? g.z : 0) + (typeof g.height === "number" ? g.height : 0);
      if (top > maxZ) maxZ = top;
    }
  }
  return maxZ;
}

export function evaluateExteriorSitePhotometrics(
  model: ModelState,
  options: ExteriorSitePhotometricsOptions = {},
): ExteriorSitePhotometricsResult {
  const canMemo = !options.zones && !options.zonesOnly && !options.propertyLine;
  const cacheKey = canMemo
    ? `${options.gridSpacingFt ?? 10}|${options.propertyLineSpacingFt ?? 10}|${options.maxPropertyLineFc ?? 0.5}|${options.targetAvgFc ?? 1.0}|${options.targetMinFc ?? 0.2}|${options.maxToMinRatio ?? 15}|${options.includeBuildingShadows ?? true}`
    : null;
  if (cacheKey) {
    const hit = EXTERIOR_MEMO.get(model.elements)?.get(cacheKey);
    if (hit) return hit;
  }

  const t0 = Date.now();
  const gridSpacingFt = Math.max(2, Math.min(40, options.gridSpacingFt ?? 10));
  const propertyLineSpacingFt = Math.max(2, Math.min(50, options.propertyLineSpacingFt ?? 10));
  const maxPropertyLineFc = options.maxPropertyLineFc ?? 0.5;
  const defaultTargetAvgFc = options.targetAvgFc ?? 1.0;
  const defaultTargetMinFc = options.targetMinFc ?? 0.2;
  const defaultMaxToMin = options.maxToMinRatio ?? 15;
  const includeBuildingShadows = options.includeBuildingShadows ?? true;

  // Ground building outlines (exclude roofs and civil site slabs so paving/turf slabs never mask exterior lighting)
  const buildingOutlines: (readonly Vec2[])[] = [];
  for (const slab of elementsOfKind(model.elements, "slab") as Iterable<Slab>) {
    const role = (slab as unknown as { readonly role?: string }).role;
    if (role === "roof") continue;
    if (slab.partition?.discipline === "civil") continue;
    if (slab.id.startsWith("site-slab-") || (typeof slab.typeId === "string" && slab.typeId.startsWith("type-slab-civil"))) continue;
    if (Array.isArray(slab.outline) && slab.outline.length >= 3) {
      buildingOutlines.push(slab.outline);
    }
  }

  const allLuminaires = collectPlacedLuminaires(model);
  const exteriorEntries: { readonly lum: PlacedLuminaire; readonly mountingKind: "pole" | "wall_pack" | "bollard"; readonly familyName: string; readonly typeName: string }[] = [];
  for (const lum of allLuminaires) {
    const info = isExteriorLuminaire(model, lum, buildingOutlines);
    if (info.exterior) {
      // Floor-hosted site poles & bollards sit at offsetMm=0 with their 3D pole/head height in geometry;
      // use the actual luminaire head elevation so 3D poles stay grounded AND photometric calculations stay accurate!
      const geomTopMm = partTypeTopZMm(model, lum.id);
      const effectiveZMm =
        (info.mountingKind === "pole" || info.mountingKind === "bollard") && lum.zMm - lum.levelElevationMm < 500 && geomTopMm > 300
          ? lum.levelElevationMm + geomTopMm
          : lum.zMm;
      const effectiveLum = effectiveZMm !== lum.zMm ? { ...lum, zMm: effectiveZMm } : lum;
      exteriorEntries.push({ lum: effectiveLum, mountingKind: info.mountingKind, familyName: info.familyName, typeName: info.typeName });
    }
  }
  const exteriorLums = exteriorEntries.map((e) => e.lum).filter(emitsNormalLight);

  // Build Exterior Luminaire Schedule rows
  const schedMap = new Map<
    string,
    {
      familyName: string;
      typeName: string;
      profileId: string;
      mountingKind: "pole" | "wall_pack" | "bollard";
      mountingHeightFt: number;
      ratedLumens: number;
      inputWatts: number;
      tiltDeg: number;
      quantity: number;
      totalWatts: number;
      marks: string[];
      elementIds: string[];
    }
  >();

  let totalExteriorWatts = 0;
  for (const entry of exteriorEntries) {
    const mhFt = roundNum((entry.lum.zMm - entry.lum.levelElevationMm) / MM_PER_FT, 1);
    const lumens = Math.round(entry.lum.photo.normalLumens);
    const watts = roundNum(entry.lum.photo.watts, 1);
    const profileId = entry.lum.photo.profileId ?? "custom_ies";
    const key = `${entry.familyName}|${entry.typeName}|${profileId}|${mhFt}`;
    totalExteriorWatts += watts;
    const prev = schedMap.get(key);
    if (prev) {
      prev.quantity += 1;
      prev.totalWatts = roundNum(prev.totalWatts + watts, 1);
      prev.marks.push(entry.lum.mark);
      prev.elementIds.push(entry.lum.id);
    } else {
      schedMap.set(key, {
        familyName: entry.familyName,
        typeName: entry.typeName,
        profileId,
        mountingKind: entry.mountingKind,
        mountingHeightFt: mhFt,
        ratedLumens: lumens,
        inputWatts: watts,
        tiltDeg: roundNum(entry.lum.photo.tiltDeg, 1),
        quantity: 1,
        totalWatts: watts,
        marks: [entry.lum.mark],
        elementIds: [entry.lum.id],
      });
    }
  }
  const luminaires: ExteriorLuminaireScheduleRow[] = [...schedMap.entries()]
    .map(([key, r]) => ({ key, ...r }))
    .sort((a, b) => a.typeName.localeCompare(b.typeName));

  // Collect exterior calculation zones
  const targetZones: {
    readonly id: string;
    readonly name: string;
    readonly outline: readonly Vec2[];
    readonly targetAvgFc: number;
    readonly targetMinFc: number;
    readonly maxUniformityRatio: number;
  }[] = [];

  if (!options.zonesOnly) {
    for (const z of elementsOfKind(model.elements, "zone") as Iterable<Zone>) {
      const cls = z.classId ?? String(z.purpose);
      if (!EXTERIOR_ZONE_CLASSES.has(cls)) continue;
      const out = zoneOutlineOf(z);
      targetZones.push({
        id: z.id,
        name: z.name || z.id,
        outline: out ?? [],
        targetAvgFc: defaultTargetAvgFc,
        targetMinFc: defaultTargetMinFc,
        maxUniformityRatio: defaultMaxToMin,
      });
    }
  }
  if (options.zones) {
    for (const cz of options.zones) {
      targetZones.push({
        id: cz.id,
        name: cz.name,
        outline: cz.outline,
        targetAvgFc: cz.targetAvgFc ?? defaultTargetAvgFc,
        targetMinFc: cz.targetMinFc ?? defaultTargetMinFc,
        maxUniformityRatio: cz.maxUniformityRatio ?? defaultMaxToMin,
      });
    }
  }

  // Resolve property line polygon (explicit or civil.parcel zone)
  // An explicit invalid boundary must never fall back to a different parcel.
  let propertyLine: readonly Vec2[] | null = options.propertyLine ?? null;
  if (options.propertyLine === undefined) {
    for (const z of elementsOfKind(model.elements, "zone") as Iterable<Zone>) {
      if (z.classId === "civil.parcel" || String(z.purpose) === "civil.parcel") {
        const out = zoneOutlineOf(z);
        if (out) {
          propertyLine = out;
          break;
        }
      }
    }
  }

  const occlusion = includeBuildingShadows ? occlusionIndexOf(model) : null;
  const surfaceId = findGradingSurfaceId(model);
  const spacingMm = gridSpacingFt * MM_PER_FT;

  // Evaluate exterior calculation zones
  const zoneSummaries: ExteriorZoneSummary[] = [];
  const allGridPoints: PhotometricGridPoint[] = [];
  let totalAreaSqFt = 0;
  let weightedSumFc = 0;
  let overallMinFc = Infinity;
  let overallMaxFc = 0;

  for (const tz of targetZones) {
    // Keep unsampleable areas visible to callers and on the schedule.
    const valid = !areaRingsProblem(tz.outline);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of valid ? tz.outline : []) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const cols = Math.max(1, Math.floor((maxX - minX) / spacingMm));
    const rows = valid ? Math.max(1, Math.floor((maxY - minY) / spacingMm)) : 0;
    const startX = minX + ((maxX - minX) - (cols - 1) * spacingMm) * 0.5;
    const startY = minY + ((maxY - minY) - (rows - 1) * spacingMm) * 0.5;

    const pts: PhotometricGridPoint[] = [];
    let sumFc = 0;
    let minFc = Infinity;
    let maxFc = 0;

    for (let r = 0; r < rows; r++) {
      const y = startY + r * spacingMm;
      for (let c = 0; c < cols; c++) {
        const x = startX + c * spacingMm;
        if (!pointInPoly({ x, y }, tz.outline)) continue;
        // Skip points inside ground building footprint
        if (buildingOutlines.some((b) => pointInPoly({ x, y }, b))) continue;
        const zMm = sampleGradeZMm(model, surfaceId, x, y, 0);
        let fc = 0;
        for (const lum of exteriorLums) {
          fc += directExteriorFc(lum, x, y, zMm, occlusion);
        }
        const roundedFc = roundNum(fc, 2);
        const fail = roundedFc < tz.targetMinFc;
        pts.push({
          xMm: x,
          yMm: y,
          zMm,
          col: c,
          row: r,
          fc: roundedFc,
          directFc: roundedFc,
          fail,
          surfaceKind: "workplane",
        });
        sumFc += roundedFc;
        if (roundedFc < minFc) minFc = roundedFc;
        if (roundedFc > maxFc) maxFc = roundedFc;
      }
    }

    const areaSqFt = valid ? roundNum(outlineAreaMm2(tz.outline) / SQMM_PER_SQFT, 1) : 0;
    const avgFc = pts.length > 0 ? roundNum(sumFc / pts.length, 2) : 0;
    const safeMin = pts.length > 0 ? roundNum(minFc, 2) : 0;
    const safeMax = pts.length > 0 ? roundNum(maxFc, 2) : 0;
    const maxMinRatio = safeMin > 0.01 ? roundNum(safeMax / safeMin, 1) : safeMax > 0 ? 999 : 1;
    const avgMinRatio = safeMin > 0.01 ? roundNum(avgFc / safeMin, 1) : avgFc > 0 ? 999 : 1;

    const failReasons: string[] = [];
    if (pts.length > 0) {
      if (avgFc < tz.targetAvgFc) failReasons.push(`avg ${avgFc} fc < ${tz.targetAvgFc} fc`);
      if (safeMin < tz.targetMinFc) failReasons.push(`min ${safeMin} fc < ${tz.targetMinFc} fc`);
      if (maxMinRatio > tz.maxUniformityRatio) failReasons.push(`max:min ${maxMinRatio}:1 > ${tz.maxUniformityRatio}:1`);
    }

    zoneSummaries.push({
      zoneId: tz.id,
      name: tz.name,
      areaSqFt,
      gridCols: cols,
      gridRows: rows,
      avgFc,
      minFc: safeMin,
      maxFc: safeMax,
      maxMinRatio,
      avgMinRatio,
      targetAvgFc: tz.targetAvgFc,
      targetMinFc: tz.targetMinFc,
      maxToMinLimit: tz.maxUniformityRatio,
      pass: pts.length > 0 && failReasons.length === 0,
      failReasons,
      gridPoints: pts,
    });

    allGridPoints.push(...pts);
    if (pts.length > 0) {
      totalAreaSqFt += areaSqFt;
      weightedSumFc += avgFc * areaSqFt;
      if (safeMin < overallMinFc) overallMinFc = safeMin;
      if (safeMax > overallMaxFc) overallMaxFc = safeMax;
    }
  }

  // Evaluate property-line spill-light points
  const propertyLinePoints: PropertyLineSpillPoint[] = [];
  let maxSpillFc = 0;
  let sumSpillFc = 0;
  let spillViolations = 0;
  const plStepMm = propertyLineSpacingFt * MM_PER_FT;

  if (propertyLine && !areaRingsProblem(propertyLine)) {
    let stationMm = 0;
    for (let i = 0; i < propertyLine.length; i++) {
      const a = propertyLine[i]!;
      const b = propertyLine[(i + 1) % propertyLine.length]!;
      const segLen = Math.hypot(b.x - a.x, b.y - a.y);
      const steps = Math.max(1, Math.ceil(segLen / plStepMm));
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        const x = a.x + (b.x - a.x) * t;
        const y = a.y + (b.y - a.y) * t;
        const zMm = sampleGradeZMm(model, surfaceId, x, y, 0);
        let fc = 0;
        for (const lum of exteriorLums) {
          fc += directExteriorFc(lum, x, y, zMm, occlusion);
        }
        const rounded = roundNum(fc, 2);
        const fail = rounded > maxPropertyLineFc + 1e-6;
        if (fail) spillViolations++;
        if (rounded > maxSpillFc) maxSpillFc = rounded;
        sumSpillFc += rounded;
        propertyLinePoints.push({
          xMm: x,
          yMm: y,
          zMm,
          stationFt: roundNum((stationMm + segLen * t) / MM_PER_FT, 1),
          fc: rounded,
          fail,
        });
      }
      stationMm += segLen;
    }
  }

  const overallAvgFc = totalAreaSqFt > 0 ? roundNum(weightedSumFc / totalAreaSqFt, 2) : 0;
  const safeOverallMin = Number.isFinite(overallMinFc) ? roundNum(overallMinFc, 2) : 0;
  const safeOverallMax = roundNum(overallMaxFc, 2);
  const overallMaxMinRatio = safeOverallMin > 0.01 ? roundNum(safeOverallMax / safeOverallMin, 1) : safeOverallMax > 0 ? 999 : 1;
  const overallAvgMinRatio = safeOverallMin > 0.01 ? roundNum(overallAvgFc / safeOverallMin, 1) : overallAvgFc > 0 ? 999 : 1;
  const avgSpillFc = propertyLinePoints.length > 0 ? roundNum(sumSpillFc / propertyLinePoints.length, 2) : 0;
  const passSpillLight = propertyLinePoints.length > 0 && spillViolations === 0;
  const passZones = zoneSummaries.length > 0 && zoneSummaries.every((z) => z.pass);
  const pass = passZones && passSpillLight;
  // Missing samples cannot clear a site or conceal an observed violation.
  const failed = spillViolations > 0 || zoneSummaries.some((z) => z.failReasons.length > 0);

  const result: ExteriorSitePhotometricsResult = {
    gridSpacingFt,
    propertyLineSpacingFt,
    maxPropertyLineFc,
    zones: zoneSummaries,
    propertyLinePoints,
    maxSpillFc: roundNum(maxSpillFc, 2),
    avgSpillFc,
    spillViolations,
    passSpillLight,
    luminaires,
    totalExteriorLuminaires: exteriorEntries.length,
    totalExteriorWatts: roundNum(totalExteriorWatts, 1),
    totalAreaSqFt: roundNum(totalAreaSqFt, 1),
    overallAvgFc,
    overallMinFc: safeOverallMin,
    overallMaxFc: safeOverallMax,
    overallMaxMinRatio,
    overallAvgMinRatio,
    gridPoints: allGridPoints,
    passZones,
    pass,
    status: pass ? "pass" : failed ? "fail" : "not_checked",
    elapsedMs: Date.now() - t0,
  };

  if (cacheKey) {
    let bucket = EXTERIOR_MEMO.get(model.elements);
    if (!bucket) {
      bucket = new Map();
      EXTERIOR_MEMO.set(model.elements, bucket);
    }
    bucket.set(cacheKey, result);
  }
  return result;
}
