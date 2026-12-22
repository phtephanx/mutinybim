import { type PlanPt, type PlanTri, type ValuedPt, leftOf, makePlanTri, cleanValuedPoly, clipValuedToTri, splitValuedByTri } from "./tin-clip";
import { qty, subtract, to, type Quantity } from "@permitzip/bim-units";
import { z } from "zod";
import type { Vec2 } from "@permitzip/bim-kernel";
import { defineCalc } from "@permitzip/bim-pack/runtime";
import { TIN_PRISMOIDAL_VOLUME, type CivilCitation } from "./citations";
import { GRADING_SURFACE_KIND, readGradingSurfaces, type GradingSurface, type TinFace } from "./surfaces";
import { cutFillBetween, type CutFillResult } from "./tin-volume";

/**
 * Construction-grade earthwork balance extending `cutFillBetween`:
 * topsoil stripping, polygonal subgrade stratum deductions (asphalt pavement,
 * concrete walks, building slabs), cut shrink / fill swell factors, cut/fill
 * depth-band area/volume/polygon maps, per-zone/per-phase summaries, and the
 * `civil.earthwork_balance` registered calculation.
 */

export const EARTHWORK_SHRINK_SWELL_CITATION: CivilCitation = {
  source: "method",
  code: "Earthwork volumetric conversion",
  edition: null,
  clause: "prismoidal subgrade, shrink/swell",
  detail:
    "Stripping topsoil lowers the starting ground surface; pavement and slab subgrade deductions lower the target finished subgrade. Bank cut multiplied by the compaction shrink factor yields available compacted fill; bank volume multiplied by the swell factor estimates loose haul volume.",
  text: "Subgrade prismoidal earthwork with topsoil strip, stratum deductions, and shrink/swell factors",
};

export interface SubgradeStratum {
  readonly id?: string;
  readonly name: string;
  /** Depth below finished grade in millimetres (e.g. 279.4 mm for 11" asphalt section). */
  readonly depthMm: number;
  /** Plan polygon in model millimetres. */
  readonly outline: readonly Vec2[];
}

export interface EarthworkZoneInput {
  readonly id: string;
  readonly name: string;
  readonly phase?: string;
  /** Plan polygon in model millimetres. */
  readonly outline: readonly Vec2[];
}

export interface DepthBandSpec {
  readonly id: string;
  readonly label: string;
  readonly kind: "cut" | "fill";
  /** Inclusive lower depth bound in mm (positive magnitude; 0 for shallowest band). */
  readonly minDepthMm: number;
  /** Exclusive upper depth bound in mm (`Infinity` for deepest band). */
  readonly maxDepthMm: number;
}

export interface EarthworkBalanceOptions {
  /** Uniform topsoil stripping depth in millimetres across the disturbed overlap area (default 0). */
  readonly topsoilDepthMm?: number;
  /** Subgrade stratum deductions by plan polygon (e.g. pavement, sidewalk, slab). */
  readonly strata?: readonly SubgradeStratum[];
  /** Compaction shrink factor applied to bank cut to yield usable compacted fill (default 0.85). */
  readonly cutShrinkFactor?: number;
  /** Swell factor applied to bank cut to estimate loose haul volume (default 1.15). */
  readonly fillSwellFactor?: number;
  /** Optional custom depth bands; defaults to 0–2', 2'–4', >4' cut and fill. */
  readonly depthBands?: readonly DepthBandSpec[];
  /** Optional grading zones / construction phases for per-zone takeoff rows. */
  readonly zones?: readonly EarthworkZoneInput[];
  /** Include exact clipped polygons on each depth band for plan hatch/color rendering (default true). */
  readonly includeBandPolygons?: boolean;
}

export interface StratumDeductionRow {
  readonly id: string;
  readonly name: string;
  readonly depthMm: number;
  readonly area: Quantity<"area">;
  readonly volume: Quantity<"volume">;
}

export interface DepthBandRow {
  readonly id: string;
  readonly label: string;
  readonly kind: "cut" | "fill";
  readonly minDepthMm: number;
  readonly maxDepthMm: number;
  readonly area: Quantity<"area">;
  readonly volume: Quantity<"volume">;
  /** Plan polygons in model mm for hatch/color map rendering. */
  readonly polygons: readonly (readonly Vec2[])[];
}

export type HaulDirection = "import" | "export" | "balanced";

export interface EarthworkZoneSummary {
  readonly id: string;
  readonly name: string;
  readonly phase?: string;
  readonly area: Quantity<"area">;
  readonly topsoilStrip: Quantity<"volume">;
  readonly stratumDeduction: Quantity<"volume">;
  readonly bankCut: Quantity<"volume">;
  readonly adjustedCut: Quantity<"volume">;
  readonly compactedFill: Quantity<"volume">;
  readonly netImportExport: Quantity<"volume">;
  readonly haulDirection: HaulDirection;
}

export interface EarthworkBalanceResult {
  readonly rawCutFill: CutFillResult;
  readonly overlapArea: Quantity<"area">;
  readonly topsoilDepthMm: number;
  readonly topsoilStrip: Quantity<"volume">;
  readonly stratumDeductions: readonly StratumDeductionRow[];
  readonly totalStratumDeduction: Quantity<"volume">;
  readonly cutShrinkFactor: number;
  readonly fillSwellFactor: number;
  /** In-situ bank cut between stripped existing ground and proposed subgrade. */
  readonly bankCut: Quantity<"volume">;
  /** Usable compacted fill yielded by on-site cut (`bankCut * cutShrinkFactor`). */
  readonly adjustedCut: Quantity<"volume">;
  /** Loose trucked volume of excavated bank cut (`bankCut * fillSwellFactor`). */
  readonly looseCut: Quantity<"volume">;
  /** Compacted structural fill required between stripped existing ground and proposed subgrade. */
  readonly compactedFill: Quantity<"volume">;
  /** Net compacted earthwork (`compactedFill - adjustedCut`). Positive = net import; negative = net export. */
  readonly netImportExport: Quantity<"volume">;
  readonly haulDirection: HaulDirection;
  readonly depthBands: readonly DepthBandRow[];
  readonly zones: readonly EarthworkZoneSummary[];
  readonly issues: readonly string[];
}

const FT_MM = 304.8;
const IN_MM = 25.4;
const MM_PER_M = 1000;
const AREA_EPS_M2 = 1e-8;
const HEIGHT_EPS_M = 1e-9;

export const DEFAULT_DEPTH_BANDS: readonly DepthBandSpec[] = [
  { id: "cut_deep", label: "> 4' cut", kind: "cut", minDepthMm: 4 * FT_MM, maxDepthMm: Infinity },
  { id: "cut_mid", label: "2'–4' cut", kind: "cut", minDepthMm: 2 * FT_MM, maxDepthMm: 4 * FT_MM },
  { id: "cut_shallow", label: "0–2' cut", kind: "cut", minDepthMm: 0, maxDepthMm: 2 * FT_MM },
  { id: "fill_shallow", label: "0–2' fill", kind: "fill", minDepthMm: 0, maxDepthMm: 2 * FT_MM },
  { id: "fill_mid", label: "2'–4' fill", kind: "fill", minDepthMm: 2 * FT_MM, maxDepthMm: 4 * FT_MM },
  { id: "fill_deep", label: "> 4' fill", kind: "fill", minDepthMm: 4 * FT_MM, maxDepthMm: Infinity },
];

interface MeshPt extends PlanPt {
  readonly z: number; // metres
}

interface SurfaceTri {
  readonly a: MeshPt;
  readonly b: MeshPt;
  readonly c: MeshPt;
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

function triAreaM2(a: PlanPt, b: PlanPt, c: PlanPt): number {
  return Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) * 0.5;
}

function makeSurfaceTri(a: MeshPt, b: MeshPt, c: MeshPt): SurfaceTri {
  const signed = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
  const p = signed < 0 ? c : b;
  const q = signed < 0 ? b : c;
  return {
    a,
    b: p,
    c: q,
    minX: Math.min(a.x, p.x, q.x),
    minY: Math.min(a.y, p.y, q.y),
    maxX: Math.max(a.x, p.x, q.x),
    maxY: Math.max(a.y, p.y, q.y),
  };
}

function elevationOnTri(p: PlanPt, t: SurfaceTri): number {
  const { a, b, c } = t;
  const den = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
  if (Math.abs(den) < 1e-18) return a.z;
  const u = ((b.y - c.y) * (p.x - c.x) + (c.x - b.x) * (p.y - c.y)) / den;
  const v = ((c.y - a.y) * (p.x - c.x) + (a.x - c.x) * (p.y - c.y)) / den;
  const w = 1 - u - v;
  return u * a.z + v * b.z + w * c.z;
}

/** Clip a convex valued polygon to scalar range `[lo, hi]` (inclusive) on linear field `h`. */
function clipValuedByHeightRange(poly: readonly ValuedPt[], lo: number, hi: number, lenEps: number): ValuedPt[] {
  const clipBound = (pts: readonly ValuedPt[], bound: number, keepAbove: boolean): ValuedPt[] => {
    if (pts.length < 3) return [];
    const out: ValuedPt[] = [];
    const ok = (h: number): boolean => (keepAbove ? h >= bound - HEIGHT_EPS_M : h <= bound + HEIGHT_EPS_M);
    for (let i = 0; i < pts.length; i++) {
      const s = pts[i]!;
      const e = pts[(i + 1) % pts.length]!;
      const sIn = ok(s.h);
      const eIn = ok(e.h);
      const lerpBound = (): ValuedPt => {
        const denom = e.h - s.h;
        const t = Math.abs(denom) < 1e-18 ? 0 : Math.min(1, Math.max(0, (bound - s.h) / denom));
        return { x: s.x + t * (e.x - s.x), y: s.y + t * (e.y - s.y), h: bound };
      };
      if (eIn) {
        if (!sIn) out.push(lerpBound());
        out.push(e);
      } else if (sIn) {
        out.push(lerpBound());
      }
    }
    return cleanValuedPoly(out, lenEps);
  };

  let cur: ValuedPt[] = [...poly];
  if (Number.isFinite(lo)) cur = clipBound(cur, lo, true);
  if (Number.isFinite(hi)) cur = clipBound(cur, hi, false);
  return cur;
}

/** Ear-clipping triangulation for an arbitrary simple polygon (mm -> metres CCW `PlanTri[]`). */
function triangulateSimplePolygonMm(outline: readonly Vec2[]): PlanTri[] {
  const raw: PlanPt[] = [];
  for (const p of outline) {
    const pt: PlanPt = { x: p.x / MM_PER_M, y: p.y / MM_PER_M };
    const prev = raw[raw.length - 1];
    if (prev && Math.hypot(prev.x - pt.x, prev.y - pt.y) < 1e-6) continue;
    raw.push(pt);
  }
  if (raw.length > 1) {
    const first = raw[0]!;
    const last = raw[raw.length - 1]!;
    if (Math.hypot(first.x - last.x, first.y - last.y) < 1e-6) raw.pop();
  }
  if (raw.length < 3) return [];

  // Ensure CCW winding.
  let signed2 = 0;
  for (let i = 0; i < raw.length; i++) {
    const a = raw[i]!;
    const b = raw[(i + 1) % raw.length]!;
    signed2 += a.x * b.y - b.x * a.y;
  }
  if (signed2 < 0) raw.reverse();

  const indices = raw.map((_, i) => i);
  const tris: PlanTri[] = [];
  const ptInTri = (p: PlanPt, a: PlanPt, b: PlanPt, c: PlanPt): boolean =>
    leftOf(p, a, b) >= -1e-10 && leftOf(p, b, c) >= -1e-10 && leftOf(p, c, a) >= -1e-10;

  let guard = indices.length * indices.length + 10;
  while (indices.length > 3 && guard > 0) {
    guard -= 1;
    let clipped = false;
    for (let i = 0; i < indices.length; i++) {
      const iPrev = indices[(i + indices.length - 1) % indices.length]!;
      const iCurr = indices[i]!;
      const iNext = indices[(i + 1) % indices.length]!;
      const a = raw[iPrev]!;
      const b = raw[iCurr]!;
      const c = raw[iNext]!;
      if (leftOf(c, a, b) <= 1e-10) continue;
      let containsOther = false;
      for (let j = 0; j < indices.length; j++) {
        const idx = indices[j]!;
        if (idx === iPrev || idx === iCurr || idx === iNext) continue;
        if (ptInTri(raw[idx]!, a, b, c)) {
          containsOther = true;
          break;
        }
      }
      if (containsOther) continue;
      if (triAreaM2(a, b, c) > AREA_EPS_M2) tris.push(makePlanTri(a, b, c));
      indices.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (indices.length === 3) {
    const a = raw[indices[0]!]!;
    const b = raw[indices[1]!]!;
    const c = raw[indices[2]!]!;
    if (triAreaM2(a, b, c) > AREA_EPS_M2) tris.push(makePlanTri(a, b, c));
  }
  return tris;
}

function polySignedAreaAndVolume(poly: readonly ValuedPt[]): { readonly areaM2: number; readonly cutM3: number; readonly fillM3: number } {
  if (poly.length < 3) return { areaM2: 0, cutM3: 0, fillM3: 0 };
  let areaM2 = 0;
  let cutM3 = 0;
  let fillM3 = 0;
  const p0 = poly[0]!;
  for (let i = 1; i < poly.length - 1; i++) {
    const p1 = poly[i]!;
    const p2 = poly[i + 1]!;
    const a = triAreaM2(p0, p1, p2);
    if (a <= AREA_EPS_M2) continue;
    areaM2 += a;
    const v = (a * (p0.h + p1.h + p2.h)) / 3;
    if (v > 0) fillM3 += v;
    else cutM3 += -v;
  }
  return { areaM2, cutM3, fillM3 };
}

function accumulateSignedPoly(
  poly: readonly ValuedPt[],
  lenEps: number,
  totals: { cutM3: number; fillM3: number; areaM2: number },
): void {
  if (poly.length < 3) return;
  const cutPiece = clipValuedByHeightRange(poly, -Infinity, 0, lenEps);
  if (cutPiece.length >= 3) {
    const res = polySignedAreaAndVolume(cutPiece);
    totals.cutM3 += res.cutM3;
    totals.areaM2 += res.areaM2;
  }
  const fillPiece = clipValuedByHeightRange(poly, 0, Infinity, lenEps);
  if (fillPiece.length >= 3) {
    const res = polySignedAreaAndVolume(fillPiece);
    totals.fillM3 += res.fillM3;
    totals.areaM2 += res.areaM2;
  }
}

function surfaceToTrisM(surface: GradingSurface): SurfaceTri[] {
  const pts: MeshPt[] = surface.points.map((p) => ({
    x: to(p.easting, "m"),
    y: to(p.northing, "m"),
    z: to(p.elevation, "m"),
  }));
  const tris: SurfaceTri[] = [];
  for (const f of surface.faces) {
    const a = pts[f.a];
    const b = pts[f.b];
    const c = pts[f.c];
    if (!a || !b || !c) continue;
    if (triAreaM2(a, b, c) <= AREA_EPS_M2) continue;
    tris.push(makeSurfaceTri(a, b, c));
  }
  return tris;
}

function polyBbox(poly: readonly PlanPt[]): { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of poly) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

function boxesOverlap(
  a: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number },
  b: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number },
  eps: number,
): boolean {
  return !(a.maxX < b.minX - eps || b.maxX < a.minX - eps || a.maxY < b.minY - eps || b.maxY < a.minY - eps);
}

function haulDirectionOf(netM3: number): HaulDirection {
  if (netM3 > 1e-4) return "import";
  if (netM3 < -1e-4) return "export";
  return "balanced";
}

function volQty(m3: number): Quantity<"volume"> {
  return qty("volume", m3, "m3");
}

function areaQty(m2: number): Quantity<"area"> {
  return qty("area", m2, "m2");
}

/**
 * Compute construction-grade earthwork balance between `existingSurface` and
 * `proposedSurface`, including topsoil stripping, polygonal subgrade stratum
 * deductions, shrink/swell conversion, depth-band maps, and per-zone rows.
 */
export function computeEarthworkBalance(
  existingSurface: GradingSurface,
  proposedSurface: GradingSurface,
  options?: EarthworkBalanceOptions,
): EarthworkBalanceResult {
  const rawCutFill = cutFillBetween(existingSurface, proposedSurface);
  const topsoilDepthMm = Math.max(0, options?.topsoilDepthMm ?? 0);
  const topsoilDepthM = topsoilDepthMm / MM_PER_M;
  const cutShrinkFactor = Math.max(1e-4, options?.cutShrinkFactor ?? 0.85);
  const fillSwellFactor = Math.max(1e-4, options?.fillSwellFactor ?? 1.15);
  const bandSpecs = options?.depthBands && options.depthBands.length > 0 ? options.depthBands : DEFAULT_DEPTH_BANDS;
  const includeBandPolygons = options?.includeBandPolygons !== false;

  const issues: string[] = [...rawCutFill.issues];

  const exTris = surfaceToTrisM(existingSurface);
  const prTris = surfaceToTrisM(proposedSurface);

  // Prepare strata triangulations.
  const preparedStrata = (options?.strata ?? []).map((s, idx) => ({
    id: s.id ?? `stratum-${idx + 1}`,
    name: s.name,
    depthMm: Math.max(0, s.depthMm),
    depthM: Math.max(0, s.depthMm) / MM_PER_M,
    tris: triangulateSimplePolygonMm(s.outline),
    areaM2: 0,
    volumeM3: 0,
  }));

  // Prepare zone triangulations.
  const preparedZones = (options?.zones ?? []).map((zInput) => ({
    id: zInput.id,
    name: zInput.name,
    ...(zInput.phase !== undefined ? { phase: zInput.phase } : {}),
    tris: triangulateSimplePolygonMm(zInput.outline),
    areaM2: 0,
    stratumDedM3: 0,
    cutM3: 0,
    fillM3: 0,
  }));

  // Prepare depth band accumulators.
  const bandAccs = bandSpecs.map((spec) => ({
    spec,
    areaM2: 0,
    volumeM3: 0,
    polygons: [] as Vec2[][],
  }));

  let overlapAreaM2 = 0;
  const grandTotals = { cutM3: 0, fillM3: 0, areaM2: 0 };

  if (exTris.length > 0 && prTris.length > 0) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const t of exTris) {
      if (t.minX < minX) minX = t.minX;
      if (t.minY < minY) minY = t.minY;
      if (t.maxX > maxX) maxX = t.maxX;
      if (t.maxY > maxY) maxY = t.maxY;
    }
    const span = Math.max(maxX - minX, maxY - minY, 1);
    const lenEps = span * 1e-10;
    const sideEps = lenEps * span;

    // Build uniform grid over proposed triangles for fast overlap queries.
    const gridN = Math.max(1, Math.min(64, Math.round(Math.sqrt(prTris.length))));
    let prMinX = Infinity;
    let prMinY = Infinity;
    let prMaxX = -Infinity;
    let prMaxY = -Infinity;
    for (const t of prTris) {
      if (t.minX < prMinX) prMinX = t.minX;
      if (t.minY < prMinY) prMinY = t.minY;
      if (t.maxX > prMaxX) prMaxX = t.maxX;
      if (t.maxY > prMaxY) prMaxY = t.maxY;
    }
    const prW = Math.max(prMaxX - prMinX, 1e-6);
    const prH = Math.max(prMaxY - prMinY, 1e-6);
    const buckets: number[][] = Array.from({ length: gridN * gridN }, () => []);
    const clampG = (v: number): number => Math.max(0, Math.min(gridN - 1, v));
    for (let i = 0; i < prTris.length; i++) {
      const t = prTris[i]!;
      const x0 = clampG(Math.floor(((t.minX - prMinX) / prW) * gridN));
      const x1 = clampG(Math.floor(((t.maxX - prMinX) / prW) * gridN));
      const y0 = clampG(Math.floor(((t.minY - prMinY) / prH) * gridN));
      const y1 = clampG(Math.floor(((t.maxY - prMinY) / prH) * gridN));
      for (let gy = y0; gy <= y1; gy++) {
        for (let gx = x0; gx <= x1; gx++) {
          buckets[gy * gridN + gx]!.push(i);
        }
      }
    }

    const seen = new Uint32Array(prTris.length);
    let stamp = 0;

    // Helper to record a final uniform-stratum piece into grand totals, depth bands, and zones.
    const recordPiece = (piece: readonly ValuedPt[], stratumDepthM: number): void => {
      if (piece.length < 3) return;
      const pieceTotals = { cutM3: 0, fillM3: 0, areaM2: 0 };
      accumulateSignedPoly(piece, lenEps, pieceTotals);
      grandTotals.cutM3 += pieceTotals.cutM3;
      grandTotals.fillM3 += pieceTotals.fillM3;
      grandTotals.areaM2 += pieceTotals.areaM2;

      // Accumulate into depth bands.
      for (const acc of bandAccs) {
        const loH = acc.spec.kind === "fill" ? acc.spec.minDepthMm / MM_PER_M : -acc.spec.maxDepthMm / MM_PER_M;
        const hiH = acc.spec.kind === "fill" ? acc.spec.maxDepthMm / MM_PER_M : -acc.spec.minDepthMm / MM_PER_M;
        const bandPoly = clipValuedByHeightRange(piece, loH, hiH, lenEps);
        if (bandPoly.length < 3) continue;
        const stats = polySignedAreaAndVolume(bandPoly);
        if (stats.areaM2 <= AREA_EPS_M2) continue;
        acc.areaM2 += stats.areaM2;
        acc.volumeM3 += acc.spec.kind === "fill" ? stats.fillM3 : stats.cutM3;
        if (includeBandPolygons) {
          acc.polygons.push(bandPoly.map((p) => ({ x: p.x * MM_PER_M, y: p.y * MM_PER_M })));
        }
      }

      // Accumulate into zones.
      if (preparedZones.length > 0) {
        const pBox = polyBbox(piece);
        for (const zone of preparedZones) {
          for (const zt of zone.tris) {
            if (!boxesOverlap(pBox, zt, lenEps)) continue;
            const clipped = clipValuedToTri(piece, zt, sideEps, lenEps);
            if (clipped.length < 3) continue;
            const zStats = { cutM3: 0, fillM3: 0, areaM2: 0 };
            accumulateSignedPoly(clipped, lenEps, zStats);
            zone.areaM2 += zStats.areaM2;
            zone.cutM3 += zStats.cutM3;
            zone.fillM3 += zStats.fillM3;
            if (stratumDepthM > 0) zone.stratumDedM3 += zStats.areaM2 * stratumDepthM;
          }
        }
      }
    };

    for (const ex of exTris) {
      if (!boxesOverlap(ex, { minX: prMinX, minY: prMinY, maxX: prMaxX, maxY: prMaxY }, lenEps)) continue;
      stamp += 1;
      const x0 = clampG(Math.floor(((ex.minX - prMinX) / prW) * gridN));
      const x1 = clampG(Math.floor(((ex.maxX - prMinX) / prW) * gridN));
      const y0 = clampG(Math.floor(((ex.minY - prMinY) / prH) * gridN));
      const y1 = clampG(Math.floor(((ex.maxY - prMinY) / prH) * gridN));

      for (let gy = y0; gy <= y1; gy++) {
        for (let gx = x0; gx <= x1; gx++) {
          const bucket = buckets[gy * gridN + gx]!;
          for (const prIdx of bucket) {
            if (seen[prIdx] === stamp) continue;
            seen[prIdx] = stamp;
            const pr = prTris[prIdx]!;
            if (!boxesOverlap(ex, pr, lenEps)) continue;

            // Clip ex triangle against pr triangle, computing stripped Δz = (pr.z - (ex.z - topsoilDepthM)).
            const seedPoly: ValuedPt[] = [ex.a, ex.b, ex.c].map((pt) => ({
              x: pt.x,
              y: pt.y,
              h: elevationOnTri(pt, pr) - pt.z + topsoilDepthM,
            }));
            const prPlan: PlanTri = { a: pr.a, b: pr.b, c: pr.c, minX: pr.minX, minY: pr.minY, maxX: pr.maxX, maxY: pr.maxY };
            const overlap = clipValuedToTri(seedPoly, prPlan, sideEps, lenEps);
            if (overlap.length < 3) continue;

            const ovArea = polySignedAreaAndVolume(overlap).areaM2;
            if (ovArea <= AREA_EPS_M2) continue;
            overlapAreaM2 += ovArea;

            if (preparedStrata.length === 0) {
              recordPiece(overlap, 0);
              continue;
            }

            // Partition `overlap` across subgrade strata so each sub-polygon gets its exact stratum depth.
            let remaining: ValuedPt[][] = [overlap];
            for (const stratum of preparedStrata) {
              if (remaining.length === 0 || stratum.tris.length === 0) continue;
              const nextRemaining: ValuedPt[][] = [];
              for (const poly of remaining) {
                let remForStratum: ValuedPt[][] = [poly];
                for (const st of stratum.tris) {
                  const stillOut: ValuedPt[][] = [];
                  for (const piece of remForStratum) {
                    const pBox = polyBbox(piece);
                    if (!boxesOverlap(pBox, st, lenEps)) {
                      stillOut.push(piece);
                      continue;
                    }
                    const split = splitValuedByTri(piece, st, sideEps, lenEps);
                    if (split.inside.length >= 3) {
                      const inArea = polySignedAreaAndVolume(split.inside).areaM2;
                      if (inArea > AREA_EPS_M2) {
                        stratum.areaM2 += inArea;
                        stratum.volumeM3 += inArea * stratum.depthM;
                        const lowered = split.inside.map((pt) => ({
                          x: pt.x,
                          y: pt.y,
                          h: pt.h - stratum.depthM,
                        }));
                        recordPiece(lowered, stratum.depthM);
                      }
                    }
                    for (const outP of split.outside) stillOut.push(outP);
                  }
                  remForStratum = stillOut;
                  if (remForStratum.length === 0) break;
                }
                for (const r of remForStratum) nextRemaining.push(r);
              }
              remaining = nextRemaining;
            }
            for (const rem of remaining) {
              recordPiece(rem, 0);
            }
          }
        }
      }
    }
  }

  const topsoilStripM3 = overlapAreaM2 * topsoilDepthM;
  const totalStratumDedM3 = preparedStrata.reduce((acc, s) => acc + s.volumeM3, 0);
  const bankCutM3 = grandTotals.cutM3;
  const adjustedCutM3 = bankCutM3 * cutShrinkFactor;
  const looseCutM3 = bankCutM3 * fillSwellFactor;
  const compactedFillM3 = grandTotals.fillM3;
  const netImportExportM3 = compactedFillM3 - adjustedCutM3;

  const stratumDeductions: StratumDeductionRow[] = preparedStrata.map((s) => ({
    id: s.id,
    name: s.name,
    depthMm: s.depthMm,
    area: areaQty(s.areaM2),
    volume: volQty(s.volumeM3),
  }));

  const depthBands: DepthBandRow[] = bandAccs.map((b) => ({
    id: b.spec.id,
    label: b.spec.label,
    kind: b.spec.kind,
    minDepthMm: b.spec.minDepthMm,
    maxDepthMm: b.spec.maxDepthMm,
    area: areaQty(b.areaM2),
    volume: volQty(b.volumeM3),
    polygons: b.polygons,
  }));

  const zones: EarthworkZoneSummary[] = preparedZones.map((z) => {
    const zTopsoilM3 = z.areaM2 * topsoilDepthM;
    const zAdjCutM3 = z.cutM3 * cutShrinkFactor;
    const zNetM3 = z.fillM3 - zAdjCutM3;
    return {
      id: z.id,
      name: z.name,
      ...(z.phase !== undefined ? { phase: z.phase } : {}),
      area: areaQty(z.areaM2),
      topsoilStrip: volQty(zTopsoilM3),
      stratumDeduction: volQty(z.stratumDedM3),
      bankCut: volQty(z.cutM3),
      adjustedCut: volQty(zAdjCutM3),
      compactedFill: volQty(z.fillM3),
      netImportExport: volQty(zNetM3),
      haulDirection: haulDirectionOf(zNetM3),
    };
  });

  return {
    rawCutFill,
    overlapArea: areaQty(overlapAreaM2),
    topsoilDepthMm,
    topsoilStrip: volQty(topsoilStripM3),
    stratumDeductions,
    totalStratumDeduction: volQty(totalStratumDedM3),
    cutShrinkFactor,
    fillSwellFactor,
    bankCut: volQty(bankCutM3),
    adjustedCut: volQty(adjustedCutM3),
    looseCut: volQty(looseCutM3),
    compactedFill: volQty(compactedFillM3),
    netImportExport: subtract(volQty(compactedFillM3), volQty(adjustedCutM3)),
    haulDirection: haulDirectionOf(netImportExportM3),
    depthBands,
    zones,
    issues,
  };
}

const vec2Schema = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();

const stratumInputSchema = z
  .object({
    id: z.string().trim().min(1).max(120).optional(),
    name: z.string().trim().min(1).max(120),
    depth_in: z.number().min(0).max(120).optional(),
    depth_mm: z.number().min(0).max(3000).optional(),
    outline_mm: z.array(vec2Schema).min(3),
  })
  .strict()
  .refine((v) => (v.depth_in !== undefined) !== (v.depth_mm !== undefined), {
    message: "Give stratum depth in either depth_in or depth_mm.",
  });

const zoneInputSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    name: z.string().trim().min(1).max(120),
    phase: z.string().trim().min(1).max(120).optional(),
    outline_mm: z.array(vec2Schema).min(3),
  })
  .strict();

export const earthworkBalanceInput = z
  .object({
    existingId: z.string().trim().min(1).max(200),
    proposedId: z.string().trim().min(1).max(200),
    topsoil_depth_in: z.number().min(0).max(120).optional(),
    topsoil_depth_mm: z.number().min(0).max(3000).optional(),
    cut_shrink_factor: z.number().positive().max(2).optional(),
    fill_swell_factor: z.number().positive().max(2).optional(),
    strata: z.array(stratumInputSchema).optional(),
    zones: z.array(zoneInputSchema).optional(),
  })
  .strict()
  .refine((v) => !(v.topsoil_depth_in !== undefined && v.topsoil_depth_mm !== undefined), {
    message: "Give topsoil depth in either topsoil_depth_in or topsoil_depth_mm, not both.",
  });

export type EarthworkBalanceInput = z.output<typeof earthworkBalanceInput>;

export const EARTHWORK_BALANCE_EXAMPLE: z.input<typeof earthworkBalanceInput> = {
  existingId: "gs-existing",
  proposedId: "gs-proposed",
  topsoil_depth_in: 6,
  cut_shrink_factor: 0.85,
  fill_swell_factor: 1.15,
};

const REVIEW_NOTICE =
  "A licensed civil engineer has not reviewed this earthwork takeoff. Do not use it for a permit or bid until one has.";

function fmt(n: number, digits = 2): string {
  return n.toFixed(digits);
}

/** Registered calculation plugin `civil.earthwork_balance`. */
export const EARTHWORK_BALANCE_CALC = defineCalc({
  id: "civil.earthwork_balance",
  version: "1.0.0",
  domain: "civil",
  title: "Earthwork balance and subgrade takeoff",
  summary:
    "Construction-grade earthwork balance between existing and proposed grading TINs: topsoil stripping, polygonal subgrade stratum deductions (pavement, sidewalk, slab), cut shrink and fill swell conversion, cut/fill depth bands, and per-zone summaries in cubic yards and cubic metres.",
  codeFamily: null,
  needsModel: true,
  modelKinds: [GRADING_SURFACE_KIND],
  input: earthworkBalanceInput,
  example: EARTHWORK_BALANCE_EXAMPLE,
  run(input, ctx) {
    const review = { severity: "info" as const, message: REVIEW_NOTICE, cite: [TIN_PRISMOIDAL_VOLUME, EARTHWORK_SHRINK_SWELL_CITATION] };
    if (!ctx.model) {
      return {
        values: [],
        steps: [],
        issues: [{ severity: "error", message: "Earthwork balance reads grading surfaces from the model. Open a model first.", cite: [] }],
        detail: null,
      };
    }
    if (input.existingId === input.proposedId) {
      return {
        values: [],
        steps: [],
        issues: [{ severity: "error", message: "Pick two different surfaces: existing ground and proposed ground.", cite: [] }, review],
        detail: null,
      };
    }

    const { surfaces, problems } = readGradingSurfaces(ctx.model.elements);
    const existing = surfaces.find((s) => s.id === input.existingId);
    const proposed = surfaces.find((s) => s.id === input.proposedId);
    if (!existing || !proposed) {
      const missing: string[] = [];
      if (!existing) missing.push(`Grading surface ${input.existingId} was not found in the model.`);
      if (!proposed) missing.push(`Grading surface ${input.proposedId} was not found in the model.`);
      return {
        values: [],
        steps: [],
        issues: [
          ...missing.map((message) => ({ severity: "error" as const, message, cite: [] as CivilCitation[] })),
          ...problems.map((message) => ({ severity: "warning" as const, message, cite: [] as CivilCitation[] })),
          review,
        ],
        detail: null,
      };
    }

    const topsoilDepthMm =
      input.topsoil_depth_mm !== undefined
        ? input.topsoil_depth_mm
        : input.topsoil_depth_in !== undefined
          ? input.topsoil_depth_in * IN_MM
          : 0;

    const strata: SubgradeStratum[] = (input.strata ?? []).map((s) => ({
      ...(s.id !== undefined ? { id: s.id } : {}),
      name: s.name,
      depthMm: s.depth_mm !== undefined ? s.depth_mm : (s.depth_in ?? 0) * IN_MM,
      outline: s.outline_mm,
    }));

    const zones: EarthworkZoneInput[] = (input.zones ?? []).map((zRow) => ({
      id: zRow.id,
      name: zRow.name,
      ...(zRow.phase !== undefined ? { phase: zRow.phase } : {}),
      outline: zRow.outline_mm,
    }));

    const result = computeEarthworkBalance(existing, proposed, {
      topsoilDepthMm,
      ...(strata.length > 0 ? { strata } : {}),
      ...(input.cut_shrink_factor !== undefined ? { cutShrinkFactor: input.cut_shrink_factor } : {}),
      ...(input.fill_swell_factor !== undefined ? { fillSwellFactor: input.fill_swell_factor } : {}),
      ...(zones.length > 0 ? { zones } : {}),
    });

    const topsoilYd3 = to(result.topsoilStrip, "yd3");
    const topsoilM3 = to(result.topsoilStrip, "m3");
    const stratumYd3 = to(result.totalStratumDeduction, "yd3");
    const stratumM3 = to(result.totalStratumDeduction, "m3");
    const bankCutYd3 = to(result.bankCut, "yd3");
    const bankCutM3 = to(result.bankCut, "m3");
    const adjCutYd3 = to(result.adjustedCut, "yd3");
    const adjCutM3 = to(result.adjustedCut, "m3");
    const looseCutYd3 = to(result.looseCut, "yd3");
    const fillYd3 = to(result.compactedFill, "yd3");
    const fillM3 = to(result.compactedFill, "m3");
    const netYd3 = to(result.netImportExport, "yd3");
    const netM3 = to(result.netImportExport, "m3");
    const overlapFt2 = to(result.overlapArea, "ft2");
    const overlapM2 = to(result.overlapArea, "m2");

    const cite = [TIN_PRISMOIDAL_VOLUME, EARTHWORK_SHRINK_SWELL_CITATION];
    return {
      values: [
        { key: "topsoil_strip_yd3", label: "Topsoil strip", value: topsoilYd3, unit: "yd3", cite },
        { key: "topsoil_strip_m3", label: "Topsoil strip", value: topsoilM3, unit: "m3", cite },
        { key: "stratum_deduction_yd3", label: "Subgrade stratum deduction", value: stratumYd3, unit: "yd3", cite },
        { key: "stratum_deduction_m3", label: "Subgrade stratum deduction", value: stratumM3, unit: "m3", cite },
        { key: "bank_cut_yd3", label: "Bank cut (BCY)", value: bankCutYd3, unit: "yd3", cite },
        { key: "bank_cut_m3", label: "Bank cut", value: bankCutM3, unit: "m3", cite },
        { key: "adjusted_cut_yd3", label: "Adjusted cut (compacted)", value: adjCutYd3, unit: "yd3", cite },
        { key: "adjusted_cut_m3", label: "Adjusted cut (compacted)", value: adjCutM3, unit: "m3", cite },
        { key: "loose_cut_yd3", label: "Loose cut (LCY)", value: looseCutYd3, unit: "yd3", cite },
        { key: "compacted_fill_yd3", label: "Compacted fill (CCY)", value: fillYd3, unit: "yd3", cite },
        { key: "compacted_fill_m3", label: "Compacted fill", value: fillM3, unit: "m3", cite },
        { key: "net_import_export_yd3", label: "Net import / export (fill − adj cut)", value: netYd3, unit: "yd3", cite },
        { key: "net_import_export_m3", label: "Net import / export", value: netM3, unit: "m3", cite },
        { key: "overlap_area_ft2", label: "Overlap area", value: overlapFt2, unit: "ft2", cite: [TIN_PRISMOIDAL_VOLUME] },
        { key: "overlap_area_m2", label: "Overlap area", value: overlapM2, unit: "m2", cite: [TIN_PRISMOIDAL_VOLUME] },
      ],
      steps: [
        {
          label: "Topsoil and subgrade deductions",
          detail: `Overlap ${fmt(overlapFt2, 1)} ft² (${fmt(overlapM2, 2)} m²); topsoil strip ${fmt(topsoilDepthMm / IN_MM, 2)} in (${fmt(topsoilYd3, 2)} yd³); stratum deductions ${fmt(stratumYd3, 2)} yd³ across ${result.stratumDeductions.length} region(s).`,
          cite,
        },
        {
          label: "Subgrade cut and fill",
          detail: `Bank cut ${fmt(bankCutYd3, 2)} yd³ × ${result.cutShrinkFactor} shrink = ${fmt(adjCutYd3, 2)} yd³ compacted cut (loose haul ${fmt(looseCutYd3, 2)} yd³ at ${result.fillSwellFactor} swell). Compacted fill required ${fmt(fillYd3, 2)} yd³.`,
          cite,
        },
        {
          label: "Net balance",
          detail: `Net = compacted fill − adjusted cut = ${fmt(netYd3, 2)} yd³ (${fmt(netM3, 2)} m³): ${result.haulDirection}.`,
          cite,
        },
      ],
      issues: [
        ...result.issues.map((message) => ({ severity: "warning" as const, message, cite })),
        review,
      ],
      detail: result,
    };
  },
});

export type { TinFace };
