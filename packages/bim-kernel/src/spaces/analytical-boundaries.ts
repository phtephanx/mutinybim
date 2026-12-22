// SPDX-License-Identifier: Apache-2.0

import { convert } from "@permitzip/bim-units";
import { assemblyThermalSummary, MATERIAL_LAYER_SET_KEY, type AssemblyThermalSummary } from "../elements/material-layers";
import { cleanPolygon, clipPolygonToConvex, uncoveredPolygonPieces } from "../drawing/polygon-clip";
import { elementTypeValue } from "../elements/types";
import { hostLineOf, OPENING_SILL_KEY } from "../hosting/rows";
import { hostVoidsOf } from "../hosting/voids";
import { MATERIAL_ID_KEY } from "../materials/contract";
import { layerSetIn, materialLayerSetCatalogue, materialIn } from "../materials/registry";
import { activePackSet } from "../packs/scope";
import type { PackSet } from "../packs/set";
import type { Vec3 } from "../parts";
import { sampleWallProfileMm, wallBodyProfile } from "../placement/surface-bind";
import { signedArea } from "../propose/perimeter";
import { isBuildingStoryLevel, isRoofDatumLevel } from "../routing/levels-across";
import { elementsOfKind, recordsOfKinds } from "../store";
import { elementLevel, surfaceFaceKinds, surfaceFaceRow } from "../surfaces/faces";
import { surfacesAt, type LinkedSurfaceSource, type SurfaceOrigin } from "../surfaces/surfaces-at";
import type { BimElement, ElementId, Level, MaterialLayerSet, ModelState, Opening, Vec2, Wall, WallBodyPoint } from "../types";
import { boundaryFactsIn, type BoundaryFact } from "./boundary-facts";
import {
  isAirVoidSpace,
  pairVerticalVoidBoundary,
  parseEdgeBoundaryOverrides,
  resolveEdgeBoundaryOverride,
  resolveWallEdgeBoundary,
  rollupSpaceFloorAreas,
  spaceRoleOf,
  type BoundaryConditionOverride,
  type SpaceRole,
  type VerticalVoidLink,
  type WallEdgeAdjacency,
} from "./boundary-semantics";
import { ancestorsOf, childrenOf, leafSpaces } from "./nesting";
import { boxOf, cleanOutline, containsPoint, MM2_PER_M2, outlineAreaMm2, spaceOutlines } from "./space-geometry";
import { spaceAt, spaceMeasure, spacesOnLevel } from "./space-index";
import type { BoundaryRef, Space } from "./types";

export {
  BOUNDARY_CONDITION_OVERRIDES,
  ELEMENT_BOUNDARY_CONDITION_KEY,
  MIN_VOID_OVERLAP_AREA_M2,
  SPACE_EDGE_BOUNDARIES_KEY,
  SPACE_EDGE_BOUNDARY_PREFIX,
  SPACE_ROLE_KEY,
  SPACE_ROLES,
  countsTowardFloorArea,
  countsTowardOccupiedFloorArea,
  edgeBoundaryValueKey,
  encodeEdgeBoundaryOverrides,
  isAirVoidSpace,
  isBoundaryConditionOverride,
  isOccupiedSpace,
  isSpaceRole,
  pairVerticalVoidBoundary,
  parseEdgeBoundaryOverrides,
  resolveEdgeBoundaryOverride,
  resolveWallEdgeBoundary,
  rollupSpaceFloorAreas,
  spaceRoleOf,
  type BoundaryConditionOverride,
  type ResolveEdgeBoundaryOptions,
  type ResolvedWallBoundary,
  type SpaceAreaRollupInput,
  type SpaceFloorAreaRollup,
  type SpaceRole,
  type VerticalVoidLink,
  type WallEdgeAdjacency,
  type WallEdgeCategory,
} from "./boundary-semantics";

/**
 * Shared 3D analytical space-boundary extractor (permitzip/mutinybim#304).
 *
 * Extracts deterministic, watertight 3D analytical surfaces (walls, floors,
 * roofs/ceilings, hosted sub-surfaces, and exterior shading overhangs) from
 * MutinyBIM spaces in pure TypeScript with zero pack dependencies. Downstream
 * consumers (thermal/energy loads, envelope/convexity lints, IDF/gbXML export)
 * share this single geometry & adjacency representation.
 *
 * Coordinate convention: model millimetres (x east, y north, z up). Every
 * surface polygon is ordered strictly counter-clockwise when viewed from
 * outside the space so the right-hand-rule unit normal points strictly outward.
 */

type Elements = Readonly<Record<string, BimElement>>;

/** Fallback room height (mm) when no height, surface, story above, or bounding wall height is available. */
export const DEFAULT_SPACE_HEIGHT_MM = 3000;

/** Default window sill height above host base when unset (mm). */
const DEFAULT_WINDOW_SILL_MM = 900;
/** Default door sill height above host base when unset (mm). */
const DEFAULT_DOOR_SILL_MM = 0;

/** Angle tolerance above 180° for detecting reflex vertices (degrees). */
const REFLEX_ANGLE_EPS_DEG = 1e-4;
/** Geometric length tolerance (mm). */
const LEN_EPS_MM = 1e-3;
/** Maximum drafting drift between a wall centreline and the drawn outline. */
const COLLINEAR_TOL_MM = 1;
/** Host-bound and overlap tolerance for hosted sub-surfaces (mm). */
const SUB_SURFACE_TOL_MM = 1;
/** Planarity tolerance for roof/ceiling 3D polygons (mm). */
const COPLANAR_TOL_MM = 1;
/** Watertight vector-area closure flux tolerance (m²). */
const WATERTIGHT_FLUX_TOL_M2 = 1e-3;
/** Minimum roof/slab extension past exterior wall bounds to count as shading overhang (mm). */
const MIN_OVERHANG_MM = 50;
/** Minimum shading polygon area (m²). */
const MIN_SHADING_AREA_M2 = 0.01;
/** Probe distances (mm) past an edge to detect adjacent spaces, matching `boundary-facts.ts`. */
const PROBES_MM = [60, 160, 320, 640] as const;

const U_VALUE_KEYS = ["thermal.u_value", "glazing.u_value", "u_value", "u_factor"] as const;
const U_VALUE_SUFFIXES = [".thermal_transmittance", ".u_value", ".u_factor"] as const;
const R_VALUE_KEYS = ["thermal.r_value", "r_value"] as const;
const R_VALUE_SUFFIXES = [".r_value"] as const;
const SHGC_KEYS = ["thermal.shgc", "glazing.shgc", "shgc"] as const;
const SHGC_SUFFIXES = [".shgc"] as const;

// ---------------------------------------------------------------- public types

export interface ReflexVertex {
  /** Vertex index in the normalized CCW outline. */
  readonly index: number;
  readonly point: Vec2;
  /** Interior angle in degrees (> 180° for reflex vertices). */
  readonly interiorAngleDeg: number;
}

export type ThermalValueKind = "u_value" | "r_value" | "shgc";
export type ParsedThermalValueSource = "numeric" | "legacy_text" | "unparseable_text" | "missing";

export interface ParsedThermalValue {
  readonly kind: ThermalValueKind;
  readonly source: ParsedThermalValueSource;
  /** Canonical SI value: W/(m²·K) for u_value, m²·K/W for r_value, dimensionless [0, 1] for shgc. */
  readonly parsedNumericSi?: number;
  /** Original raw text when authored as a string (or non-numeric value). */
  readonly originalText?: string;
  /** True when stored as legacy or unparseable text and should be upgraded to a typed numeric quantity. */
  readonly needsUpgrade: boolean;
  /** Detected unit code when parsed from legacy text. */
  readonly detectedUnit?: string;
}

export type VerticalBoundsSource =
  | "ceiling_height"
  | "slab_to_slab"
  | "roof_surface"
  | "ceiling_surface"
  | "level_to_level"
  | "wall_height"
  | "default";

export interface SpaceVerticalBounds {
  readonly baseElevationMm: number;
  readonly topElevationMm: number;
  readonly heightMm: number;
  readonly source: VerticalBoundsSource;
  readonly hasRoofAbove: boolean;
  readonly roofElementId?: ElementId;
  readonly ceilingElementId?: ElementId;
  readonly isAmbiguousDefault: boolean;
}

export type AnalyticalSurfaceCategory =
  | "exterior_wall"
  | "interior_wall"
  | "air_wall"
  | "floor_ground"
  | "floor_interior"
  | "floor_exterior"
  | "roof"
  | "ceiling"
  | "shading";

export type SurfaceAdjacency =
  | { readonly kind: "outside" }
  | { readonly kind: "ground" }
  | { readonly kind: "adiabatic" }
  | { readonly kind: "surface"; readonly adjacentSpaceId: ElementId }
  | { readonly kind: "air_boundary"; readonly adjacentSpaceId?: ElementId };

export interface AnalyticalSubSurface {
  readonly id: string;
  readonly elementId: ElementId;
  readonly hostSurfaceId: string;
  readonly openingType: string;
  readonly role: "fill" | "open";
  /** 3D vertices in model mm, strictly CCW viewed from outside (matching host wall outward normal). */
  readonly verticesMm: readonly Vec3[];
  readonly normal: Vec3;
  readonly grossAreaM2: number;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly sillMm: number;
  /** Horizontal span along the host edge from edge start (mm). */
  readonly alongStartMm: number;
  readonly alongEndMm: number;
  /**
   * Set when this sub-surface is only the part of a wider opening that lies on
   * its host surface (the opening crosses into the next room's or wall's face):
   * the whole opening's width, mm. `widthMm` and `grossAreaM2` are the part's.
   */
  readonly openingWidthMm?: number;
  readonly withinHostBounds: boolean;
  readonly overlapsSiblingIds: readonly ElementId[];
  readonly uValue: ParsedThermalValue;
  readonly shgc: ParsedThermalValue;
}

export interface AnalyticalSurface {
  readonly id: string;
  readonly spaceId?: ElementId;
  readonly category: AnalyticalSurfaceCategory;
  readonly adjacency: SurfaceAdjacency;
  /** Explicit boundary-condition override applied to this surface, when authored or paired as a vertical opening. */
  readonly boundaryOverride?: BoundaryConditionOverride;
  /** 3D vertices in model mm, strictly CCW viewed from outside so `normal` points strictly outward. */
  readonly verticesMm: readonly Vec3[];
  /** Unit outward normal in model coordinates (x east, y north, z up). */
  readonly normal: Vec3;
  readonly grossAreaM2: number;
  readonly netAreaM2: number;
  /** Surface tilt from horizontal upward normal (+Z), degrees in [0, 180]. */
  readonly tiltDeg: number;
  /** Compass azimuth clockwise from North (+Y) of horizontal normal projection, degrees in [0, 360). */
  readonly azimuthDeg: number;
  readonly sourceElementId?: ElementId;
  readonly materialLayerSetId?: string;
  readonly assemblyThermal?: AssemblyThermalSummary;
  readonly uValue?: ParsedThermalValue;
  readonly rValue?: ParsedThermalValue;
  /**
   * Set on a wall surface that is glass, not an opaque wall: a curtain-wall
   * function, a glazing material or layer set, or an SHGC authored on the
   * wall. Its net area is vertical fenestration (counted in `windowAreaM2`).
   */
  readonly glazedWall?: GlazedWallReason;
  readonly subSurfaces: readonly AnalyticalSubSurface[];
}

/** Why a wall counts as fenestration rather than opaque wall. */
export type GlazedWallReason = "curtain_function" | "glazing_material" | "glazing_layer_set" | "authored_shgc";

export type AnalyticalSpaceSurface = AnalyticalSurface;

export interface SpaceAnalyticalBoundaries {
  readonly spaceId: ElementId;
  readonly spaceNumber: string;
  readonly spaceName: string;
  readonly spaceRole: SpaceRole;
  readonly levelId?: ElementId;
  readonly verticalBounds: SpaceVerticalBounds;
  readonly surfaces: readonly AnalyticalSurface[];
  /** Vector area closure residual |∑ (grossAreaM2_i * normal_i)| in m²; 0 for any closed watertight polyhedron. */
  readonly closureFluxM2: number;
  readonly watertight: boolean;
  readonly volumeM3: number;
  readonly floorAreaM2: number;
  /** Plan opening area (m²) excluded from `floorAreaM2` when `spaceRole === "void_open_to_below"`. */
  readonly excludedVoidAreaM2: number;
  readonly exteriorWallGrossAreaM2: number;
  readonly exteriorWallNetAreaM2: number;
  readonly windowAreaM2: number;
  /** Window-to-wall ratio (windowAreaM2 / exteriorWallGrossAreaM2, or 0 when exteriorWallGrossAreaM2 === 0). */
  readonly wwr: number;
  readonly isConvex: boolean;
  readonly reflexVertices: readonly ReflexVertex[];
}

export interface SpaceBoundarySummary {
  readonly spaceCount: number;
  readonly floorAreaM2: number;
  readonly occupiedFloorAreaM2: number;
  readonly excludedVoidAreaM2: number;
  readonly volumeM3: number;
  readonly exteriorWallGrossAreaM2: number;
  readonly exteriorWallNetAreaM2: number;
  readonly windowAreaM2: number;
  readonly wwr: number;
  readonly watertightCount: number;
  readonly nonConvexCount: number;
}

export interface ModelAnalyticalBoundaries {
  readonly spaces: readonly SpaceAnalyticalBoundaries[];
  readonly bySpaceId: ReadonlyMap<ElementId, SpaceAnalyticalBoundaries>;
  readonly shadingSurfaces: readonly AnalyticalSurface[];
  readonly verticalVoidLinks: readonly VerticalVoidLink[];
  readonly totals: SpaceBoundarySummary;
}

export interface AnalyticalBoundaryOptions {
  /** Optional linked surface sources forwarded to `surfacesAt`. */
  readonly linked?: readonly LinkedSurfaceSource[];
  /**
   * Material layer set catalogue used to enrich surfaces with
   * `assemblyThermalSummary`. Default: every set the active add-ons register
   * (`materialLayerSetCatalogue()`), so a wall's `material.layer_set` is read
   * without the caller having to pass anything.
   */
  readonly materialLayerSets?: ReadonlyMap<string, MaterialLayerSet>;
}

// ---------------------------------------------------------------- convexity & reflex vertices

function normalizeCcwOutlineWithOrientation(outline: readonly Vec2[]): { readonly ccw: Vec2[]; readonly reversed: boolean } {
  const cleaned = cleanOutline(outline);
  if (cleaned.length < 3) return { ccw: [], reversed: false };
  const area = signedArea(cleaned);
  if (Math.abs(area) < 1e-6) return { ccw: [], reversed: false };
  return area < 0 ? { ccw: [...cleaned].reverse(), reversed: true } : { ccw: cleaned, reversed: false };
}

function normalizeCcwOutline(outline: readonly Vec2[]): Vec2[] {
  return normalizeCcwOutlineWithOrientation(outline).ccw;
}

/**
 * Detect reflex vertices (interior angle > 180° + epsilon) on a 2D polygon.
 * Accepts either CW or CCW input by normalizing to CCW first.
 */
export function detectOutlineReflexVertices(outline: readonly Vec2[]): readonly ReflexVertex[] {
  const ccw = normalizeCcwOutline(outline);
  const n = ccw.length;
  if (n < 3) return [];
  const out: ReflexVertex[] = [];
  for (let i = 0; i < n; i++) {
    const prev = ccw[(i - 1 + n) % n] as Vec2;
    const curr = ccw[i] as Vec2;
    const next = ccw[(i + 1) % n] as Vec2;
    const e1x = curr.x - prev.x;
    const e1y = curr.y - prev.y;
    const e2x = next.x - curr.x;
    const e2y = next.y - curr.y;
    if (Math.hypot(e1x, e1y) < LEN_EPS_MM || Math.hypot(e2x, e2y) < LEN_EPS_MM) continue;
    const cross = e1x * e2y - e1y * e2x;
    const dot = e1x * e2x + e1y * e2y;
    const turnDeg = (Math.atan2(cross, dot) * 180) / Math.PI;
    const interiorAngleDeg = 180 - turnDeg;
    if (interiorAngleDeg > 180 + REFLEX_ANGLE_EPS_DEG) {
      out.push({
        index: i,
        point: { x: curr.x, y: curr.y },
        interiorAngleDeg: Math.round(interiorAngleDeg * 1000) / 1000,
      });
    }
  }
  return out;
}

/** True when `outline` encloses a valid simple convex polygon (no reflex vertices). */
export function isOutlineConvex(outline: readonly Vec2[]): boolean {
  const ccw = normalizeCcwOutline(outline);
  if (ccw.length < 3) return false;
  return detectOutlineReflexVertices(ccw).length === 0;
}

// ---------------------------------------------------------------- thermal text value parser

const SI_U_UNIT_RE = /w\s*\/\s*\(?\s*m(?:\^?2|²)\s*[·.*\-x×\s]?\s*k\s*\)?/i;
const IP_U_UNIT_RE = /btu\s*\/\s*\(?\s*h(?:r|our)?s?\s*[·.*\-x×/\s]?\s*(?:ft(?:\^?2|²)|sf)\s*[·.*\-x×/\s]?\s*(?:deg\s*f|°\s*f|f)\s*\)?/i;
const SI_R_UNIT_RE = /m(?:\^?2|²)\s*[·.*\-x×\s]?\s*k\s*\/\s*w/i;
const IP_R_UNIT_RE = /h(?:r|our)?s?\s*[·.*\-x×\s]?\s*(?:ft(?:\^?2|²)|sf)\s*[·.*\-x×\s]?\s*(?:deg\s*f|°\s*f|f)\s*\/\s*btu/i;

function roundThermal(v: number): number {
  return Math.round(v * 10000) / 10000;
}

/**
 * Parse a thermal property (`u_value`, `r_value`, or `shgc`) from either a typed
 * canonical SI number or a legacy text string (e.g. `"U-0.28"`, `"0.28 Btu/hr-ft2-F"`,
 * `"1.6 W/m2K"`, `"R-20"`, `"0.38"`). Uses `@permitzip/bim-units` `convert(...)`
 * for all IP↔SI conversions.
 */
export function parseThermalTextValue(raw: unknown, kind: ThermalValueKind): ParsedThermalValue {
  if (raw === undefined || raw === null) {
    return { kind, source: "missing", needsUpgrade: false };
  }
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) {
      return { kind, source: "unparseable_text", originalText: String(raw), needsUpgrade: true };
    }
    const valid = kind === "shgc" ? raw >= 0 && raw <= 1 : raw > 0;
    if (!valid) {
      return { kind, source: "unparseable_text", originalText: String(raw), needsUpgrade: true };
    }
    return { kind, source: "numeric", parsedNumericSi: raw, needsUpgrade: false };
  }
  if (typeof raw !== "string") {
    return { kind, source: "unparseable_text", originalText: String(raw), needsUpgrade: true };
  }
  const text = raw.trim();
  if (text.length === 0) {
    return { kind, source: "missing", needsUpgrade: false };
  }

  if (kind === "shgc") {
    const m = /^(?:shgc\s*[:=\-]?\s*)?(\d+(?:\.\d+)?|\.\d+)\s*(%)?$/i.exec(text);
    if (!m) {
      return { kind, source: "unparseable_text", originalText: text, needsUpgrade: true };
    }
    const rawNum = Number(m[1]);
    const isPct = m[2] === "%";
    const val = isPct ? rawNum / 100 : rawNum;
    if (!Number.isFinite(val) || val < 0 || val > 1) {
      return { kind, source: "unparseable_text", originalText: text, needsUpgrade: true };
    }
    return {
      kind,
      source: "legacy_text",
      parsedNumericSi: roundThermal(val),
      originalText: text,
      needsUpgrade: true,
      detectedUnit: "1",
    };
  }

  if (kind === "u_value") {
    // Strip optional "U-value", "U-factor", "U-", "U=", "U:", "U " prefix.
    const prefixMatch = /^(u(?:[\s-]*(?:value|factor))?\s*[:=\-]?\s*)(.+)$/i.exec(text);
    const hasUPrefix = prefixMatch !== null;
    const body = (prefixMatch ? prefixMatch[2] : text)?.trim() ?? "";
    const numMatch = /^(\d+(?:\.\d+)?|\.\d+)\s*(.*)$/.exec(body);
    if (!numMatch) {
      return { kind, source: "unparseable_text", originalText: text, needsUpgrade: true };
    }
    const value = Number(numMatch[1]);
    const unitPart = (numMatch[2] ?? "").trim();
    if (!Number.isFinite(value) || value <= 0) {
      return { kind, source: "unparseable_text", originalText: text, needsUpgrade: true };
    }
    if (unitPart.length > 0) {
      if (SI_U_UNIT_RE.test(unitPart)) {
        return {
          kind,
          source: "legacy_text",
          parsedNumericSi: roundThermal(value),
          originalText: text,
          needsUpgrade: true,
          detectedUnit: "W/m2.K",
        };
      }
      if (IP_U_UNIT_RE.test(unitPart)) {
        return {
          kind,
          source: "legacy_text",
          parsedNumericSi: roundThermal(convert(value, "Btu/h.ft2.degF", "W/m2.K")),
          originalText: text,
          needsUpgrade: true,
          detectedUnit: "Btu/h.ft2.degF",
        };
      }
      return { kind, source: "unparseable_text", originalText: text, needsUpgrade: true };
    }
    // No explicit unit suffix: "U-0.28" follows US imperial convention (Btu/h·ft²·°F); bare number stays canonical SI.
    if (hasUPrefix) {
      return {
        kind,
        source: "legacy_text",
        parsedNumericSi: roundThermal(convert(value, "Btu/h.ft2.degF", "W/m2.K")),
        originalText: text,
        needsUpgrade: true,
        detectedUnit: "Btu/h.ft2.degF",
      };
    }
    return {
      kind,
      source: "legacy_text",
      parsedNumericSi: roundThermal(value),
      originalText: text,
      needsUpgrade: true,
      detectedUnit: "W/m2.K",
    };
  }

  // kind === "r_value"
  const rsiMatch = /^rsi\s*[:=\-]?\s*(\d+(?:\.\d+)?|\.\d+)\s*(.*)$/i.exec(text);
  if (rsiMatch) {
    const value = Number(rsiMatch[1]);
    const rest = (rsiMatch[2] ?? "").trim();
    if (!Number.isFinite(value) || value <= 0 || (rest.length > 0 && !SI_R_UNIT_RE.test(rest))) {
      return { kind, source: "unparseable_text", originalText: text, needsUpgrade: true };
    }
    return {
      kind,
      source: "legacy_text",
      parsedNumericSi: roundThermal(value),
      originalText: text,
      needsUpgrade: true,
      detectedUnit: "m2.K/W",
    };
  }
  const rPrefixMatch = /^(r(?:[\s-]*value)?\s*[:=\-]?\s*)(.+)$/i.exec(text);
  const hasRPrefix = rPrefixMatch !== null;
  const rBody = (rPrefixMatch ? rPrefixMatch[2] : text)?.trim() ?? "";
  const rNumMatch = /^(\d+(?:\.\d+)?|\.\d+)\s*(.*)$/.exec(rBody);
  if (!rNumMatch) {
    return { kind, source: "unparseable_text", originalText: text, needsUpgrade: true };
  }
  const rVal = Number(rNumMatch[1]);
  const rUnit = (rNumMatch[2] ?? "").trim();
  if (!Number.isFinite(rVal) || rVal <= 0) {
    return { kind, source: "unparseable_text", originalText: text, needsUpgrade: true };
  }
  if (rUnit.length > 0) {
    if (SI_R_UNIT_RE.test(rUnit)) {
      return {
        kind,
        source: "legacy_text",
        parsedNumericSi: roundThermal(rVal),
        originalText: text,
        needsUpgrade: true,
        detectedUnit: "m2.K/W",
      };
    }
    if (IP_R_UNIT_RE.test(rUnit)) {
      return {
        kind,
        source: "legacy_text",
        parsedNumericSi: roundThermal(convert(rVal, "h.ft2.degF/Btu", "m2.K/W")),
        originalText: text,
        needsUpgrade: true,
        detectedUnit: "h.ft2.degF/Btu",
      };
    }
    return { kind, source: "unparseable_text", originalText: text, needsUpgrade: true };
  }
  if (hasRPrefix) {
    return {
      kind,
      source: "legacy_text",
      parsedNumericSi: roundThermal(convert(rVal, "h.ft2.degF/Btu", "m2.K/W")),
      originalText: text,
      needsUpgrade: true,
      detectedUnit: "h.ft2.degF/Btu",
    };
  }
  return {
    kind,
    source: "legacy_text",
    parsedNumericSi: roundThermal(rVal),
    originalText: text,
    needsUpgrade: true,
    detectedUnit: "m2.K/W",
  };
}

// ---------------------------------------------------------------- 2D/3D geometry helpers

function cross2(a: Vec2, b: Vec2, c: Vec2): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function pointInTri2(p: Vec2, a: Vec2, b: Vec2, c: Vec2): boolean {
  const c1 = cross2(a, b, p);
  const c2 = cross2(b, c, p);
  const c3 = cross2(c, a, p);
  return c1 >= -1e-6 && c2 >= -1e-6 && c3 >= -1e-6;
}

/** Ear-clip triangulate a CCW 2D polygon (tolerates collinear boundary vertices such as ridge stations). */
function triangulateCcwIndices(pts: readonly Vec2[]): Array<readonly [number, number, number]> {
  const n = pts.length;
  if (n < 3) return [];
  const idx = pts.map((_, i) => i);
  const tris: Array<readonly [number, number, number]> = [];
  let guard = n * n + 16;
  while (idx.length > 3 && guard-- > 0) {
    let clipped = false;
    for (let i = 0; i < idx.length; i++) {
      const ia = idx[(i - 1 + idx.length) % idx.length] as number;
      const ib = idx[i] as number;
      const ic = idx[(i + 1) % idx.length] as number;
      const a = pts[ia] as Vec2;
      const b = pts[ib] as Vec2;
      const c = pts[ic] as Vec2;
      if (cross2(a, b, c) <= 1e-6) continue;
      let hasInside = false;
      for (let j = 0; j < idx.length; j++) {
        const ij = idx[j] as number;
        if (ij === ia || ij === ib || ij === ic) continue;
        const q = pts[ij] as Vec2;
        if (Math.hypot(q.x - a.x, q.y - a.y) < 1e-4 || Math.hypot(q.x - b.x, q.y - b.y) < 1e-4 || Math.hypot(q.x - c.x, q.y - c.y) < 1e-4) continue;
        if (pointInTri2(q, a, b, c)) {
          hasInside = true;
          break;
        }
      }
      if (!hasInside) {
        tris.push([ia, ib, ic]);
        idx.splice(i, 1);
        clipped = true;
        break;
      }
    }
    if (!clipped) break;
  }
  if (idx.length === 3) {
    const ia = idx[0] as number;
    const ib = idx[1] as number;
    const ic = idx[2] as number;
    if (cross2(pts[ia] as Vec2, pts[ib] as Vec2, pts[ic] as Vec2) > 1e-6) {
      tris.push([ia, ib, ic]);
    }
  }
  return tris;
}

/** Area-weighted centroid of a simple polygon, falling back to an interior ear centroid for concave shapes. */
function interiorPointOfOutline(outline: readonly Vec2[]): Vec2 {
  const ccw = normalizeCcwOutline(outline);
  if (ccw.length === 0) return outline[0] ?? { x: 0, y: 0 };
  let a2 = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < ccw.length; i++) {
    const p = ccw[i] as Vec2;
    const q = ccw[(i + 1) % ccw.length] as Vec2;
    const f = p.x * q.y - q.x * p.y;
    a2 += f;
    cx += (p.x + q.x) * f;
    cy += (p.y + q.y) * f;
  }
  if (Math.abs(a2) > 1e-6) {
    const c: Vec2 = { x: cx / (3 * a2), y: cy / (3 * a2) };
    if (containsPoint(ccw, c)) return c;
  }
  // Concave polygon whose area centroid fell outside: pick the centroid of the largest ear triangle.
  const tris = triangulateCcwIndices(ccw);
  let bestArea = -1;
  let bestPt: Vec2 | null = null;
  for (const [ia, ib, ic] of tris) {
    const a = ccw[ia] as Vec2;
    const b = ccw[ib] as Vec2;
    const c = ccw[ic] as Vec2;
    const area = Math.abs(cross2(a, b, c)) / 2;
    if (area > bestArea) {
      bestArea = area;
      bestPt = { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3 };
    }
  }
  if (bestPt) return bestPt;
  const b = boxOf(ccw);
  return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
}

function sub3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function len3(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

function roundCoord(v: number): number {
  const r = Math.round(v * 1000) / 1000;
  return r === 0 ? 0 : r;
}

function roundUnit(v: number): number {
  const r = Math.round(v * 1e6) / 1e6;
  return r === 0 ? 0 : r;
}

function cleanPoly3(verts: readonly Vec3[]): Vec3[] {
  const dedup: Vec3[] = [];
  for (const v of verts) {
    const prev = dedup[dedup.length - 1];
    if (prev && len3(sub3(v, prev)) < LEN_EPS_MM) continue;
    dedup.push([roundCoord(v[0]), roundCoord(v[1]), roundCoord(v[2])]);
  }
  while (dedup.length > 1 && len3(sub3(dedup[0] as Vec3, dedup[dedup.length - 1] as Vec3)) < LEN_EPS_MM) {
    dedup.pop();
  }
  if (dedup.length <= 3) return dedup;
  const out: Vec3[] = [];
  for (let i = 0; i < dedup.length; i++) {
    const prev = dedup[(i - 1 + dedup.length) % dedup.length] as Vec3;
    const curr = dedup[i] as Vec3;
    const next = dedup[(i + 1) % dedup.length] as Vec3;
    const e1 = sub3(curr, prev);
    const e2 = sub3(next, curr);
    const l1 = len3(e1);
    const l2 = len3(e2);
    if (l1 < LEN_EPS_MM || l2 < LEN_EPS_MM) continue;
    if (len3(cross3(e1, e2)) / (l1 * l2) < 1e-6 && dot3(e1, e2) > 0) continue;
    out.push(curr);
  }
  return out;
}

/** Exact vector area (mm²) of a planar 3D polygon via shifted fan cross-product sum. */
function polygonVectorAreaMm2(verts: readonly Vec3[]): Vec3 {
  if (verts.length < 3) return [0, 0, 0];
  const v0 = verts[0] as Vec3;
  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (let i = 1; i + 1 < verts.length; i++) {
    const a = sub3(verts[i] as Vec3, v0);
    const b = sub3(verts[i + 1] as Vec3, v0);
    const c = cross3(a, b);
    sx += c[0];
    sy += c[1];
    sz += c[2];
  }
  return [sx / 2, sy / 2, sz / 2];
}

function surfaceMetrics(verts: readonly Vec3[]): {
  readonly normal: Vec3;
  readonly areaM2: number;
  readonly vectorAreaMm2: Vec3;
  readonly tiltDeg: number;
  readonly azimuthDeg: number;
} {
  const vecArea = polygonVectorAreaMm2(verts);
  const mag = len3(vecArea);
  if (mag < 1e-6) {
    return { normal: [0, 0, 0], areaM2: 0, vectorAreaMm2: [0, 0, 0], tiltDeg: 0, azimuthDeg: 0 };
  }
  const nx = vecArea[0] / mag;
  const ny = vecArea[1] / mag;
  const nz = vecArea[2] / mag;
  const clampedZ = Math.max(-1, Math.min(1, nz));
  const tiltDeg = Math.round(((Math.acos(clampedZ) * 180) / Math.PI) * 1000) / 1000;
  const horiz = Math.hypot(nx, ny);
  const rawAz = horiz < 1e-6 ? 0 : (((Math.atan2(nx, ny) * 180) / Math.PI) % 360 + 360) % 360;
  const azimuthDeg = Math.round((rawAz >= 360 - 1e-6 ? 0 : rawAz) * 1000) / 1000;
  return {
    normal: [roundUnit(nx), roundUnit(ny), roundUnit(nz)],
    areaM2: mag / MM2_PER_M2,
    vectorAreaMm2: vecArea,
    tiltDeg,
    azimuthDeg,
  };
}

function isCoplanar3(verts: readonly Vec3[]): boolean {
  if (verts.length <= 3) return true;
  const vecArea = polygonVectorAreaMm2(verts);
  const mag = len3(vecArea);
  if (mag < 1e-6) return true;
  const n: Vec3 = [vecArea[0] / mag, vecArea[1] / mag, vecArea[2] / mag];
  const v0 = verts[0] as Vec3;
  for (let i = 1; i < verts.length; i++) {
    if (Math.abs(dot3(sub3(verts[i] as Vec3, v0), n)) > COPLANAR_TOL_MM) return false;
  }
  return true;
}

// ---------------------------------------------------------------- wall & level helpers

function spaceLevelIdOf(space: Space): ElementId | undefined {
  if (space.levelId !== undefined) return space.levelId;
  if (space.bounds.kind === "bounded") return space.bounds.levelId;
  return undefined;
}

function levelOfId(elements: Elements, id: ElementId | undefined): Level | null {
  if (!id) return null;
  const el = elements[id];
  return el?.kind === "level" ? el : null;
}

function wallLevelElevationMm(elements: Elements, wall: BimElement, fallbackMm: number): number {
  const lvl = elementLevel(elements, wall);
  return lvl ? lvl.elevationMm : fallbackMm;
}

function wallOnLevel(elements: Elements, wall: Wall, levelId: ElementId | undefined, levelName: string | undefined): boolean {
  if (!levelId) return true;
  if (wall.placement && "levelId" in wall.placement) return wall.placement.levelId === levelId;
  const lvl = elementLevel(elements, wall);
  if (lvl) return lvl.id === levelId;
  if (levelName !== undefined && wall.partition?.level !== undefined) {
    return wall.partition.level.toLowerCase() === levelName.toLowerCase();
  }
  return true;
}

function hasVaryingBodyProfile(el: BimElement | undefined): el is Wall & { readonly bodyProfile: readonly WallBodyPoint[] } {
  if (!el || el.kind !== "wall" || !el.bodyProfile || el.bodyProfile.length < 2) return false;
  const first = el.bodyProfile[0] as WallBodyPoint;
  return el.bodyProfile.some((p) => Math.abs(p.topMm - first.topMm) > 0.5 || Math.abs(p.baseMm - first.baseMm) > 0.5);
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? (sorted[mid] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

/** Find a wall on `levelId` running along edge `a -> b` (used for drawn-outline / rooms spaces). */
function matchWallToEdge(
  elements: Elements, wallsOnLevel: readonly Wall[], a: Vec2, b: Vec2, spans?: WallSpan[],
): Wall | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const edgeLen = Math.hypot(dx, dy);
  if (edgeLen < LEN_EPS_MM) return null;
  const ex = dx / edgeLen;
  const ey = dy / edgeLen;
  let best: Wall | null = null;
  let bestScore = -Infinity;
  let bestOverlap = -Infinity;
  for (const w of wallsOnLevel) {
    const line = hostLineOf(w, elements);
    if (!line) continue;
    const wdx = line.end.x - line.start.x;
    const wdy = line.end.y - line.start.y;
    const wLen = Math.hypot(wdx, wdy);
    if (wLen < LEN_EPS_MM) continue;
    const ux = wdx / wLen;
    const uy = wdy / wLen;
    // Must be nearly parallel (within ~2 degrees).
    if (Math.abs(ex * uy - ey * ux) > 0.035) continue;
    // Perpendicular offset from edge midpoint to wall centreline must be within half-thickness + 60 mm.
    const midX = (a.x + b.x) / 2;
    const midY = (a.y + b.y) / 2;
    const perpDist = Math.abs((midX - line.start.x) * uy - (midY - line.start.y) * ux);
    const maxOffset = Math.max(line.widthMm / 2 + 60, 200);
    if (perpDist > maxOffset) continue;
    const sa = (a.x - line.start.x) * ux + (a.y - line.start.y) * uy;
    const sb = (b.x - line.start.x) * ux + (b.y - line.start.y) * uy;
    const overlap = Math.min(Math.max(sa, sb), wLen) - Math.max(Math.min(sa, sb), 0);
    if (overlap < Math.min(edgeLen * 0.5, 100)) continue;
    const score = overlap - perpDist * 2;
    if (!Number.isFinite(score)) continue;
    if (score > bestScore ||
        (best && score === bestScore && (overlap > bestOverlap || (overlap === bestOverlap && w.id < best.id)))) {
      bestScore = score;
      bestOverlap = overlap;
      best = w;
    }
    if (spans) {
      const start = (line.start.x - a.x) * ex + (line.start.y - a.y) * ey;
      const end = (line.end.x - a.x) * ex + (line.end.y - a.y) * ey;
      const offStart = (line.start.x - a.x) * ey - (line.start.y - a.y) * ex;
      const offEnd = (line.end.x - a.x) * ey - (line.end.y - a.y) * ex;
      const collinear = Math.abs(offStart) <= COLLINEAR_TOL_MM + LEN_EPS_MM &&
        Math.abs(offEnd) <= COLLINEAR_TOL_MM + LEN_EPS_MM;
      spans.push({ wall: w, lo: Math.max(0, Math.min(start, end)), hi: Math.min(edgeLen, Math.max(start, end)),
        distance: perpDist, offStart, offEnd, collinear, score });
    }
  }
  return best;
}

function originElementId(o: SurfaceOrigin): ElementId | undefined {
  if (o.kind === "slab" || o.kind === "ceiling" || o.kind === "element") return o.id;
  return undefined;
}

function findNamespacedSuffixValue(elements: Elements, el: BimElement, suffixes: readonly string[]): unknown {
  const checkMap = (vals: Readonly<Record<string, unknown>> | undefined): unknown => {
    if (!vals) return undefined;
    for (const suf of suffixes) {
      for (const [k, v] of Object.entries(vals)) {
        if (k.endsWith(suf) && v !== undefined) return v;
      }
    }
    return undefined;
  };
  if ("values" in el) {
    const direct = checkMap(el.values as Readonly<Record<string, unknown>> | undefined);
    if (direct !== undefined) return direct;
  }
  const typeId = "typeId" in el && typeof el.typeId === "string" ? el.typeId : undefined;
  if (typeId !== undefined) {
    const typeEl = elements[typeId];
    if (typeEl && "values" in typeEl) {
      const fromType = checkMap(typeEl.values as Readonly<Record<string, unknown>> | undefined);
      if (fromType !== undefined) return fromType;
    }
  }
  return undefined;
}

function readFirstValue(elements: Elements, el: BimElement, keys: readonly string[], suffixes?: readonly string[]): unknown {
  for (const key of keys) {
    const v = elementTypeValue(elements, el, key);
    if (v !== undefined) return v;
  }
  if (suffixes && suffixes.length > 0) return findNamespacedSuffixValue(elements, el, suffixes);
  return undefined;
}

/** Prefer the supplied catalogue, otherwise resolve active and project materials together. */
function layerSetFor(elements: Elements, id: string | undefined, opts?: AnalyticalBoundaryOptions): MaterialLayerSet | undefined {
  return id ? layerSetIn(elements, id, undefined, opts?.materialLayerSets) ?? undefined : undefined;
}

function materialLayerSetIdOf(elements: Elements, el: BimElement | undefined): string | undefined {
  if (!el) return undefined;
  // Add-on elements (a roof from an add-on) keep `values` too and declare a layer set the same way core walls and slabs do.
  let v: unknown = elementTypeValue(elements, el, MATERIAL_LAYER_SET_KEY);
  if (v === undefined && "values" in el) {
    v = (el.values as Readonly<Record<string, unknown>> | undefined)?.[MATERIAL_LAYER_SET_KEY];
    const typeId = "typeId" in el && typeof el.typeId === "string" ? el.typeId : undefined;
    const typeEl = typeId ? elements[typeId] : undefined;
    if (v === undefined && typeEl && "values" in typeEl) v = (typeEl.values as Readonly<Record<string, unknown>> | undefined)?.[MATERIAL_LAYER_SET_KEY];
  }
  return typeof v === "string" && v.trim().length > 0 ? v : undefined;
}

const GLAZING_CATEGORY = "glazing";

/**
 * Whether a wall is glass rather than an opaque wall, and why: its function
 * is a curtain wall, its material (or every layer of its layer set) is a
 * glazing material, or an SHGC is authored on it. Null for an opaque wall.
 */
export function glazedWallReason(
  elements: Elements,
  el: BimElement | undefined,
  catalogue: ReadonlyMap<string, MaterialLayerSet> = materialLayerSetCatalogue(),
): GlazedWallReason | null {
  if (!el || el.kind !== "wall") return null;
  const fn = readFirstValue(elements, el, ["wall_function"], [".wall_function"]);
  if (typeof fn === "string" && fn.trim().toUpperCase().replace(/[^A-Z]/g, "").startsWith("CURTAIN")) return "curtain_function";
  const matId = elementTypeValue(elements, el, MATERIAL_ID_KEY);
  if (typeof matId === "string" && materialIn(elements, matId)?.category === GLAZING_CATEGORY) return "glazing_material";
  const set = layerSetIn(elements, materialLayerSetIdOf(elements, el), undefined, catalogue);
  const thick = set?.layers.filter((l) => l.thicknessMm > 0) ?? [];
  if (thick.length > 0 && thick.every((l) => materialIn(elements, l.materialId)?.category === GLAZING_CATEGORY)) return "glazing_layer_set";
  const rawShgc = readFirstValue(elements, el, SHGC_KEYS, SHGC_SUFFIXES);
  if (rawShgc !== undefined) {
    const parsed = parseThermalTextValue(rawShgc, "shgc").parsedNumericSi;
    if (parsed !== undefined && parsed > 0 && parsed <= 1) return "authored_shgc";
  }
  return null;
}

function wallNominalHeightMm(el: BimElement): number | null {
  if (el.kind === "wall") {
    if (el.bodyProfile && el.bodyProfile.length >= 2) {
      const heights = el.bodyProfile.map((p) => p.topMm - p.baseMm).filter((h) => Number.isFinite(h) && h > 0);
      const med = median(heights);
      if (med !== null) return med;
    }
    if (Number.isFinite(el.height) && el.height > 0) return el.height;
  }
  const h = (el as unknown as Readonly<Record<string, unknown>>)["height"];
  return typeof h === "number" && Number.isFinite(h) && h > 0 ? h : null;
}

// ---------------------------------------------------------------- vertical bounds resolution

/**
 * Resolve a space's vertical bounds (base elevation, top elevation, height, and
 * provenance source) using the priority chain:
 * `ceilingHeightMm` -> `slabToSlabMm` -> roof/ceiling/slab underside via `surfacesAt`
 * -> next building story level above -> median bounding wall height -> `DEFAULT_SPACE_HEIGHT_MM`.
 */
export function resolveSpaceVerticalBounds(
  model: ModelState,
  space: Space,
  opts?: AnalyticalBoundaryOptions,
): SpaceVerticalBounds {
  const elements = model.elements;
  const levelId = spaceLevelIdOf(space);
  const level = levelOfId(elements, levelId);
  const baseElevationMm = level?.elevationMm ?? 0;

  const outlines = spaceOutlines(elements, space).map(normalizeCcwOutline).filter((o) => o.length >= 3);
  const probe = outlines[0] ? interiorPointOfOutline(outlines[0]) : { x: 0, y: 0 };

  const at = surfacesAt(
    model,
    { point: probe, ...(level ? { levelId: level.id } : {}), elevationMm: baseElevationMm },
    opts?.linked ?? [],
  );

  let hasRoofAbove = false;
  let roofElementId: ElementId | undefined;
  let ceilingElementId: ElementId | undefined;
  let surfaceTopMm: number | null = null;
  let surfaceSource: "roof_surface" | "ceiling_surface" | null = null;

  if (at.ok) {
    if (at.roof && at.roof.elevationMm > baseElevationMm + LEN_EPS_MM) {
      hasRoofAbove = true;
      roofElementId = originElementId(at.roof.source);
    }
    if (at.ceiling && at.ceiling.source.kind === "ceiling" && at.ceiling.elevationMm > baseElevationMm + LEN_EPS_MM) {
      ceilingElementId = at.ceiling.source.id;
    }
    // Check whether a roof-function slab sits above when no explicit roof kind was registered.
    if (!hasRoofAbove && at.structureAbove && at.structureAbove.elevationMm > baseElevationMm + LEN_EPS_MM && at.structureAbove.source.kind === "slab") {
      const slabEl = elements[at.structureAbove.source.id];
      if (slabEl?.kind === "slab") {
        const slabFn = readFirstValue(elements, slabEl, ["slab_function"], [".slab_function"]);
        const slabLvl = elementLevel(elements, slabEl);
        if (slabFn === "ROOF" || (slabLvl !== null && isRoofDatumLevel(slabLvl))) {
          hasRoofAbove = true;
          roofElementId = slabEl.id;
        }
      }
    }

    type SurfaceCandidate = { readonly elevationMm: number; readonly source: "roof_surface" | "ceiling_surface" };
    const candidates: SurfaceCandidate[] = [];
    if (at.ceiling && at.ceiling.source.kind !== "space" && at.ceiling.elevationMm > baseElevationMm + LEN_EPS_MM) {
      candidates.push({ elevationMm: at.ceiling.elevationMm, source: "ceiling_surface" });
    }
    if (at.roof && at.roof.elevationMm > baseElevationMm + LEN_EPS_MM) {
      candidates.push({ elevationMm: at.roof.elevationMm, source: "roof_surface" });
    }
    if (at.structureAbove && at.structureAbove.elevationMm > baseElevationMm + LEN_EPS_MM) {
      const isRoofRole =
        (at.structureAbove.source.kind === "element" && surfaceFaceRow(at.structureAbove.source.elementKind)?.role === "roof") ||
        (roofElementId !== undefined && originElementId(at.structureAbove.source) === roofElementId);
      candidates.push({ elevationMm: at.structureAbove.elevationMm, source: isRoofRole ? "roof_surface" : "ceiling_surface" });
    }
    candidates.sort((a, b) => a.elevationMm - b.elevationMm || (a.source === "roof_surface" ? -1 : 1));
    if (candidates[0]) {
      surfaceTopMm = candidates[0].elevationMm;
      surfaceSource = candidates[0].source;
    }
  }

  const meta = {
    hasRoofAbove,
    ...(roofElementId ? { roofElementId } : {}),
    ...(ceilingElementId ? { ceilingElementId } : {}),
  };

  // 1. Explicit space.ceilingHeightMm
  if (typeof space.ceilingHeightMm === "number" && Number.isFinite(space.ceilingHeightMm) && space.ceilingHeightMm > 0) {
    return {
      baseElevationMm,
      topElevationMm: baseElevationMm + space.ceilingHeightMm,
      heightMm: space.ceilingHeightMm,
      source: "ceiling_height",
      ...meta,
      isAmbiguousDefault: false,
    };
  }

  // 2. Explicit space.slabToSlabMm
  if (typeof space.slabToSlabMm === "number" && Number.isFinite(space.slabToSlabMm) && space.slabToSlabMm > 0) {
    return {
      baseElevationMm,
      topElevationMm: baseElevationMm + space.slabToSlabMm,
      heightMm: space.slabToSlabMm,
      source: "slab_to_slab",
      ...meta,
      isAmbiguousDefault: false,
    };
  }

  // 3. Roof / ceiling / slab underside above centroid via surfacesAt
  if (surfaceTopMm !== null && surfaceSource !== null) {
    return {
      baseElevationMm,
      topElevationMm: surfaceTopMm,
      heightMm: surfaceTopMm - baseElevationMm,
      source: surfaceSource,
      ...meta,
      isAmbiguousDefault: false,
    };
  }

  // 4. Next building story level elevation above
  const storiesAbove = elementsOfKind(elements, "level")
    .filter((l) => isBuildingStoryLevel(l) && l.elevationMm > baseElevationMm + LEN_EPS_MM)
    .sort((a, b) => a.elevationMm - b.elevationMm);
  const nextStory = storiesAbove[0];
  if (nextStory) {
    return {
      baseElevationMm,
      topElevationMm: nextStory.elevationMm,
      heightMm: nextStory.elevationMm - baseElevationMm,
      source: "level_to_level",
      ...meta,
      isAmbiguousDefault: false,
    };
  }

  // 5. Median bounding wall height
  const wallHeights: number[] = [];
  if (space.bounds.kind === "bounded") {
    const seen = new Set<string>();
    for (const ref of space.bounds.boundary) {
      if (seen.has(ref.elementId)) continue;
      seen.add(ref.elementId);
      const el = elements[ref.elementId];
      if (!el || el.kind === "space_separator") continue;
      const h = wallNominalHeightMm(el);
      if (h !== null) wallHeights.push(h);
    }
  } else if (outlines.length > 0) {
    const wallsOnLvl = elementsOfKind(elements, "wall").filter((w) => wallOnLevel(elements, w, levelId, level?.name));
    const seen = new Set<string>();
    for (const o of outlines) {
      for (let i = 0; i < o.length; i++) {
        const w = matchWallToEdge(elements, wallsOnLvl, o[i] as Vec2, o[(i + 1) % o.length] as Vec2);
        if (!w || seen.has(w.id)) continue;
        seen.add(w.id);
        const h = wallNominalHeightMm(w);
        if (h !== null) wallHeights.push(h);
      }
    }
  }
  const medWallH = median(wallHeights);
  if (medWallH !== null && medWallH > 0) {
    return {
      baseElevationMm,
      topElevationMm: baseElevationMm + medWallH,
      heightMm: medWallH,
      source: "wall_height",
      ...meta,
      isAmbiguousDefault: false,
    };
  }

  // 6. Fallback DEFAULT_SPACE_HEIGHT_MM
  return {
    baseElevationMm,
    topElevationMm: baseElevationMm + DEFAULT_SPACE_HEIGHT_MM,
    heightMm: DEFAULT_SPACE_HEIGHT_MM,
    source: "default",
    ...meta,
    isAmbiguousDefault: true,
  };
}

// ---------------------------------------------------------------- adjacency probing

function probeSpaceOtherSide(elements: Elements, space: Space, levelId: ElementId | undefined, a: Vec2, b: Vec2): WallEdgeAdjacency {
  if (!levelId) return { kind: "outside" };
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < LEN_EPS_MM) return { kind: "outside" };
  // CCW outline: outward normal is to the right of a -> b.
  const nx = (b.y - a.y) / len;
  const ny = -(b.x - a.x) / len;
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const own = new Set<string>([space.id, ...ancestorsOf(elements, space).map((p) => p.id)]);
  for (const d of PROBES_MM) {
    const hit = spaceAt(elements, levelId, { x: mid.x + nx * d, y: mid.y + ny * d });
    if (hit && !own.has(hit.id)) return { kind: "surface", adjacentSpaceId: hit.id };
  }
  return { kind: "outside" };
}

function findAdjacentSpaceOnLevel(elements: Elements, levels: readonly Level[], probe: Vec2, excludeId: ElementId): Space | null {
  for (const lvl of levels) {
    const hit = spaceAt(elements, lvl.id, probe);
    if (hit && hit.id !== excludeId) return hit;
  }
  return null;
}

// ---------------------------------------------------------------- hosted sub-surfaces

interface RawSubSurfaceCandidate {
  readonly elementId: ElementId;
  readonly openingType: string;
  readonly role: "fill" | "open";
  readonly vLo: number;
  readonly vHi: number;
  readonly sillMm: number;
  readonly widthMm: number;
  /** The whole opening's width when only part of it (vLo..vHi) lies on this edge. */
  readonly openingWidthMm?: number;
  readonly heightMm: number;
  readonly zSill: number;
  readonly zHead: number;
  readonly withinHostBounds: boolean;
  readonly uValue: ParsedThermalValue;
  readonly shgc: ParsedThermalValue;
}

function openingSillMm(elements: Elements, opening: Opening): number {
  const fromVal = elementTypeValue(elements, opening, OPENING_SILL_KEY);
  if (typeof fromVal === "number" && Number.isFinite(fromVal)) return fromVal;
  if (opening.placement?.kind === "point" && Number.isFinite(opening.placement.offsetMm)) {
    return opening.placement.offsetMm;
  }
  return opening.openingType === "door" ? DEFAULT_DOOR_SILL_MM : DEFAULT_WINDOW_SILL_MM;
}

function extractSubSurfacesForWallEdge(
  elements: Elements,
  host: BimElement,
  hostSurfaceId: string,
  edgeA: Vec2,
  edgeB: Vec2,
  hostNormal: Vec3,
  wallBaseAt: (sWall: number) => number,
  wallTopAt: (sWall: number) => number,
  profileStationsAlongWall: readonly number[],
): readonly AnalyticalSubSurface[] {
  const line = hostLineOf(host, elements);
  if (!line) return [];
  const wdx = line.end.x - line.start.x;
  const wdy = line.end.y - line.start.y;
  const wallLen = Math.hypot(wdx, wdy);
  const edx = edgeB.x - edgeA.x;
  const edy = edgeB.y - edgeA.y;
  const edgeLen = Math.hypot(edx, edy);
  if (wallLen < LEN_EPS_MM || edgeLen < LEN_EPS_MM) return [];

  const ux = wdx / wallLen;
  const uy = wdy / wallLen;
  const ex = edx / edgeLen;
  const ey = edy / edgeLen;
  const alongWall = (p: Vec2): number => (p.x - line.start.x) * ux + (p.y - line.start.y) * uy;

  const sA = alongWall(edgeA);
  const sB = alongWall(edgeB);
  const edgeLo = Math.min(sA, sB);
  const edgeHi = Math.max(sA, sB);

  const candidates: RawSubSurfaceCandidate[] = [];
  const seenIds = new Set<string>();

  const consider = (
    el: BimElement,
    openingType: string,
    role: "fill" | "open",
    vLo: number,
    vHi: number,
    sillMm: number,
    widthMm: number,
    heightMm: number,
  ): void => {
    if (seenIds.has(el.id)) return;
    const centre = (vLo + vHi) / 2;
    // A wall can bound several rooms (a room split by a line, partitions meeting it): each
    // face takes the part of the opening that lies on it, so no part is counted twice.
    const overlapsSegment = Math.min(vHi, edgeHi) - Math.max(vLo, edgeLo) > SUB_SURFACE_TOL_MM;
    const onThisSegment =
      overlapsSegment ||
      (centre < 0 && edgeLo <= SUB_SURFACE_TOL_MM) ||
      (centre > wallLen && edgeHi >= wallLen - SUB_SURFACE_TOL_MM);
    if (!onThisSegment) return;
    seenIds.add(el.id);

    // The sill stays measured at the whole opening's centre, so every part shares one sill and head.
    const midBaseZ = wallBaseAt(centre);
    const zSill = midBaseZ + sillMm;
    const zHead = zSill + heightMm;

    // Cut at an edge end inside the wall, where the next face takes over. Past the wall's own
    // ends nothing does: that overhang stays, flagged by withinHostBounds.
    const lo = vLo < edgeLo - SUB_SURFACE_TOL_MM && edgeLo > SUB_SURFACE_TOL_MM ? edgeLo : vLo;
    const hi = vHi > edgeHi + SUB_SURFACE_TOL_MM && edgeHi < wallLen - SUB_SURFACE_TOL_MM ? edgeHi : vHi;
    const cut = lo !== vLo || hi !== vHi;
    const width = cut ? Math.max(0, hi - lo) : widthMm;

    const horizOk =
      lo >= edgeLo - SUB_SURFACE_TOL_MM &&
      hi <= edgeHi + SUB_SURFACE_TOL_MM &&
      lo >= -SUB_SURFACE_TOL_MM &&
      hi <= wallLen + SUB_SURFACE_TOL_MM;

    const checkStations = [
      lo,
      hi,
      ...profileStationsAlongWall.filter((s) => s > lo + SUB_SURFACE_TOL_MM && s < hi - SUB_SURFACE_TOL_MM),
    ];
    let vertOk = width > 0 && heightMm > 0 && sillMm >= -SUB_SURFACE_TOL_MM;
    for (const s of checkStations) {
      if (zSill < wallBaseAt(s) - SUB_SURFACE_TOL_MM || zHead > wallTopAt(s) + SUB_SURFACE_TOL_MM) {
        vertOk = false;
        break;
      }
    }

    const uValue = parseThermalTextValue(readFirstValue(elements, el, U_VALUE_KEYS, U_VALUE_SUFFIXES), "u_value");
    const shgc = parseThermalTextValue(readFirstValue(elements, el, SHGC_KEYS, SHGC_SUFFIXES), "shgc");

    candidates.push({
      elementId: el.id,
      openingType,
      role,
      vLo: lo,
      vHi: hi,
      sillMm,
      widthMm: width,
      heightMm,
      zSill,
      zHead,
      ...(cut ? { openingWidthMm: widthMm } : {}),
      withinHostBounds: horizOk && vertOk,
      uValue,
      shgc,
    });
  };

  // First read standard `opening` elements hosted on `host` (preserves negative sills & out-of-bounds openings).
  const openingsOnHost = elementsOfKind(elements, "opening")
    .filter((o) => o.hostId === host.id)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const op of openingsOnHost) {
    const w = Math.max(0, op.width);
    const h = Math.max(0, op.height);
    if (w <= 0 || h <= 0) continue;
    const sill = openingSillMm(elements, op);
    const role: "fill" | "open" = op.openingType === "door" || op.openingType === "window" ? "fill" : "open";
    consider(op, op.openingType, role, op.offset - w / 2, op.offset + w / 2, sill, w, h);
  }

  // Also read any non-`opening` host voids registered via `kernel.host_void`.
  for (const v of hostVoidsOf(elements, host.id)) {
    if (seenIds.has(v.elementId)) continue;
    const el = elements[v.elementId];
    if (!el) continue;
    let vLo = Infinity;
    let vHi = -Infinity;
    let yLo = Infinity;
    let yHi = -Infinity;
    for (const pt of v.profile) {
      vLo = Math.min(vLo, pt.x);
      vHi = Math.max(vHi, pt.x);
      yLo = Math.min(yLo, pt.y);
      yHi = Math.max(yHi, pt.y);
    }
    const w = vHi - vLo;
    const h = yHi - yLo;
    if (w <= 0 || h <= 0) continue;
    const openingType = "openingType" in el && typeof el.openingType === "string" ? el.openingType : el.kind;
    consider(el, openingType, v.role, vLo, vHi, yLo, w, h);
  }

  // Detect pairwise sibling overlaps in the host wall's 2D plane.
  const out: AnalyticalSubSurface[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i] as RawSubSurfaceCandidate;
    const overlaps: ElementId[] = [];
    for (let j = 0; j < candidates.length; j++) {
      if (i === j) continue;
      const other = candidates[j] as RawSubSurfaceCandidate;
      const hOverlap = Math.min(c.vHi, other.vHi) - Math.max(c.vLo, other.vLo);
      const vOverlap = Math.min(c.zHead, other.zHead) - Math.max(c.zSill, other.zSill);
      if (hOverlap > SUB_SURFACE_TOL_MM && vOverlap > SUB_SURFACE_TOL_MM) {
        overlaps.push(other.elementId);
      }
    }
    overlaps.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    // Project wall stations vLo / vHi onto edgeA -> edgeB so sub-surface winding matches CCW outward host wall.
    const pLo: Vec2 = { x: line.start.x + ux * c.vLo, y: line.start.y + uy * c.vLo };
    const pHi: Vec2 = { x: line.start.x + ux * c.vHi, y: line.start.y + uy * c.vHi };
    const tLo = (pLo.x - edgeA.x) * ex + (pLo.y - edgeA.y) * ey;
    const tHi = (pHi.x - edgeA.x) * ex + (pHi.y - edgeA.y) * ey;
    const alongStartMm = Math.min(tLo, tHi);
    const alongEndMm = Math.max(tLo, tHi);
    const p0: Vec2 = { x: edgeA.x + ex * alongStartMm, y: edgeA.y + ey * alongStartMm };
    const p1: Vec2 = { x: edgeA.x + ex * alongEndMm, y: edgeA.y + ey * alongEndMm };

    const verticesMm = cleanPoly3([
      [p0.x, p0.y, c.zSill],
      [p1.x, p1.y, c.zSill],
      [p1.x, p1.y, c.zHead],
      [p0.x, p0.y, c.zHead],
    ]);
    const grossAreaM2 = (c.widthMm * c.heightMm) / MM2_PER_M2;

    out.push({
      id: `${hostSurfaceId}:sub:${c.elementId}`,
      elementId: c.elementId,
      hostSurfaceId,
      openingType: c.openingType,
      role: c.role,
      verticesMm,
      normal: hostNormal,
      grossAreaM2,
      widthMm: c.widthMm,
      heightMm: c.heightMm,
      sillMm: c.sillMm,
      alongStartMm: roundCoord(alongStartMm),
      alongEndMm: roundCoord(alongEndMm),
      ...(c.openingWidthMm !== undefined ? { openingWidthMm: c.openingWidthMm } : {}),
      withinHostBounds: c.withinHostBounds,
      overlapsSiblingIds: overlaps,
      uValue: c.uValue,
      shgc: c.shgc,
    });
  }

  return out;
}

// ---------------------------------------------------------------- single outline extraction

interface EdgeSpec {
  readonly start: Vec2;
  readonly end: Vec2;
  readonly host?: BimElement;
  readonly virtual: boolean;
  readonly isSeparator: boolean;
  readonly adjacency: WallEdgeAdjacency;
  readonly boundaryOverride?: BoundaryConditionOverride;
  readonly wallSpans?: readonly WallSpan[];
}

interface WallFace {
  readonly edge: EdgeSpec;
  readonly surface: AnalyticalSurface;
  readonly stations: readonly { x: number; y: number; zBot: number; zTop: number }[];
}

function convexPieces(ccw: readonly Vec2[]): ReadonlyArray<readonly Vec2[]> {
  if (ccw.length < 3) return [];
  if (isOutlineConvex(ccw)) return [ccw];
  return triangulateCcwIndices(ccw).map(([ia, ib, ic]) => [ccw[ia] as Vec2, ccw[ib] as Vec2, ccw[ic] as Vec2]);
}

export function polygonOverlapAreaMm2(polyA: readonly Vec2[], polyB: readonly Vec2[]): number {
  const ccwA = normalizeCcwOutline(polyA);
  const ccwB = normalizeCcwOutline(polyB);
  if (ccwA.length < 3 || ccwB.length < 3) return 0;
  const boxA = boxOf(ccwA);
  const boxB = boxOf(ccwB);
  if (boxA.maxX <= boxB.minX || boxB.maxX <= boxA.minX || boxA.maxY <= boxB.minY || boxB.maxY <= boxA.minY) {
    return 0;
  }
  const piecesA = convexPieces(ccwA);
  const piecesB = convexPieces(ccwB);
  let totalMm2 = 0;
  for (const pA of piecesA) {
    const bA = boxOf(pA);
    for (const pB of piecesB) {
      const bB = boxOf(pB);
      if (bA.maxX <= bB.minX || bB.maxX <= bA.minX || bA.maxY <= bB.minY || bB.maxY <= bA.minY) continue;
      let cur: Vec2[] = [...pA];
      for (let i = 0; i < pB.length && cur.length >= 3; i++) {
        const u = pB[i] as Vec2;
        const v = pB[(i + 1) % pB.length] as Vec2;
        cur = clipPolygonHalfPlane(cur, (p) => cross2(u, v, p));
      }
      if (cur.length >= 3) totalMm2 += outlineAreaMm2(cur);
    }
  }
  return totalMm2;
}

function opposingFrame(a: readonly Vec3[], b: readonly Vec3[], toleranceMm: number) {
  const origin = a[0];
  const second = b[0];
  if (!origin || !second) return null;
  const av = polygonVectorAreaMm2(a);
  const bv = polygonVectorAreaMm2(b);
  if (!(dot3(av, bv) < 0)) return null;
  const unit = (v: Vec3): Vec3 => {
    const length = len3(v);
    return [v[0] / length, v[1] / length, v[2] / length];
  };
  // Use unrounded vector areas, so a long rotated face stays in its plane.
  const n = unit(sub3(unit(av), unit(bv)));
  for (const face of [a, b]) {
    const from = face[0]!;
    if (face.some((v) => Math.abs(dot3(sub3(v, from), n)) > toleranceMm)) return null;
  }
  const x = unit(cross3(n, Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
  const y = cross3(n, x);
  const project = (v: Vec3): Vec2 => {
    const delta = sub3(v, a[0]!);
    return { x: dot3(delta, x), y: dot3(delta, y) };
  };
  const pa = a.map(project);
  const pb = b.map(project);
  const offset = dot3(sub3(second, origin), n);
  return { pa, pb, offset, x, y, n, origin };
}

/** Partition two opposing convex faces without moving either plane. All
 * pieces retain the winding of their source. The caller establishes whether
 * the gap represents a real host and what happens on the uncovered parts. */
export function partitionOpposingFaces(a: readonly Vec3[], b: readonly Vec3[]) {
  const frame = opposingFrame(a, b, LEN_EPS_MM);
  if (!frame) return null;
  const { pa, pb, offset, x, y, n, origin } = frame;
  const reversed = [...pb].reverse();
  if (!isOutlineConvex(pa) || !isOutlineConvex(reversed)) return null;
  const shared = cleanPolygon(clipPolygonToConvex(pa, reversed), LEN_EPS_MM);
  const areaM2 = outlineAreaMm2(shared) / MM2_PER_M2;
  if (shared.length < 3 || !(areaM2 > 0)) return null;
  const restA = uncoveredPolygonPieces(pa, [shared]);
  const restB = uncoveredPolygonPieces(reversed, [shared]);
  if (!restA || !restB) return null;
  const side = (rest: Vec2[][], other: boolean) => {
    const lift = (ring: readonly Vec2[]) => {
      const verts = ring.map((p): Vec3 => {
        const coord = (i: 0 | 1 | 2) => origin[i] + p.x * x[i] + p.y * y[i] + (other ? offset * n[i] : 0);
        return [coord(0), coord(1), coord(2)];
      });
      return other ? verts.reverse() : verts;
    };
    return {
      common: lift(shared),
      remainder: rest.map((piece) => ({ vertices: lift(piece), areaM2: outlineAreaMm2(piece) / MM2_PER_M2 })),
    };
  };
  return { first: side(restA, false), second: side(restB, true), separationMm: offset, areaM2 };
}

/**
 * Compare outward-facing 3D polygons in a shared local frame. A separation
 * along the normal (e.g. a wall's thickness) is independent of alignment in
 * the plane. The caller establishes adjacency and allowed separation.
 * Return null for degenerate, same-facing or nonparallel faces. An overlap
 * says nothing about which boundary condition applies to the remainder.
 */
export function opposingFaceOverlap(
  a: readonly Vec3[], b: readonly Vec3[],
): { readonly areaM2: number; readonly coversSmaller: boolean } | null {
  const frame = opposingFrame(a, b, COPLANAR_TOL_MM);
  if (!frame) return null;
  const { pa, pb } = frame;
  const smaller = Math.min(outlineAreaMm2(pa), outlineAreaMm2(pb));
  if (!(smaller > 0)) return null;
  const overlap = Math.min(smaller, polygonOverlapAreaMm2(pa, pb));
  // Allow only geometric precision at the edge, not a share of the area.
  const edgeLoss = LEN_EPS_MM * Math.sqrt(smaller);
  return { areaM2: overlap / MM2_PER_M2, coversSmaller: overlap > 0 && smaller - overlap <= edgeLoss };
}

function horizontalOverlapAreaM2(outlineA: readonly Vec2[], outlinesB: ReadonlyArray<readonly Vec2[]>): number {
  let sumMm2 = 0;
  for (const oB of outlinesB) {
    sumMm2 += polygonOverlapAreaMm2(outlineA, oB);
  }
  return sumMm2 / MM2_PER_M2;
}

function wallSourceProps(elements: Elements, host: BimElement | undefined, opts?: AnalyticalBoundaryOptions) {
  const layerSetId = materialLayerSetIdOf(elements, host);
  const layerSet = layerSetFor(elements, layerSetId, opts);
  const assemblyThermal = layerSet ? assemblyThermalSummary(layerSet, { elements }) : undefined;
  const glazedWall = glazedWallReason(elements, host, opts?.materialLayerSets);
  const rawU = host ? readFirstValue(elements, host, U_VALUE_KEYS, U_VALUE_SUFFIXES) : undefined;
  const rawR = host ? readFirstValue(elements, host, R_VALUE_KEYS, R_VALUE_SUFFIXES) : undefined;
  return {
    ...(host ? { sourceElementId: host.id } : {}),
    ...(layerSetId ? { materialLayerSetId: layerSetId } : {}),
    ...(assemblyThermal ? { assemblyThermal } : {}),
    ...(rawU !== undefined ? { uValue: parseThermalTextValue(rawU, "u_value") } : {}),
    ...(rawR !== undefined ? { rValue: parseThermalTextValue(rawR, "r_value") } : {}),
    ...(glazedWall ? { glazedWall } : {}),
  };
}

function buildTopFacets(
  topLoop: readonly Vec3[],
  spaceId: ElementId,
  idPrefix: string,
  category: "roof" | "ceiling",
  adjacency: SurfaceAdjacency,
  sourceElementId: ElementId | undefined,
  materialLayerSetId: string | undefined,
  assemblyThermal: AssemblyThermalSummary | undefined,
  uValue: ParsedThermalValue | undefined,
  rValue: ParsedThermalValue | undefined,
  boundaryOverride?: BoundaryConditionOverride,
): AnalyticalSurface[] {
  const cleaned = cleanPoly3(topLoop);
  if (cleaned.length < 3) return [];

  const makeSurface = (id: string, verts: readonly Vec3[]): AnalyticalSurface | null => {
    const m = surfaceMetrics(verts);
    if (m.areaM2 <= 1e-9) return null;
    // Ensure upward outward normal (nz >= 0).
    const oriented = m.normal[2] < -1e-6 ? [...verts].reverse() : verts;
    const om = m.normal[2] < -1e-6 ? surfaceMetrics(oriented) : m;
    return {
      id,
      spaceId,
      category,
      adjacency,
      ...(boundaryOverride ? { boundaryOverride } : {}),
      verticesMm: oriented,
      normal: om.normal,
      grossAreaM2: om.areaM2,
      netAreaM2: om.areaM2,
      tiltDeg: om.tiltDeg,
      azimuthDeg: om.azimuthDeg,
      ...(sourceElementId ? { sourceElementId } : {}),
      ...(materialLayerSetId ? { materialLayerSetId } : {}),
      ...(assemblyThermal ? { assemblyThermal } : {}),
      ...(uValue ? { uValue } : {}),
      ...(rValue ? { rValue } : {}),
      subSurfaces: [],
    };
  };

  const baseId = `${idPrefix}:${category}`;
  if (isCoplanar3(cleaned)) {
    const s = makeSurface(baseId, cleaned);
    return s ? [s] : [];
  }

  // Non-planar top loop (e.g. gable roof with ridge peaks): split along a ridge diagonal between local Z peaks when valid.
  const pts2: Vec2[] = cleaned.map((v) => ({ x: v[0], y: v[1] }));
  const isCcw = signedArea(pts2) >= 0;
  const ordered3 = isCcw ? cleaned : [...cleaned].reverse();
  const ordered2 = ordered3.map((v) => ({ x: v[0], y: v[1] }));
  const m = ordered3.length;

  const peaks: number[] = [];
  for (let i = 0; i < m; i++) {
    const zPrev = (ordered3[(i - 1 + m) % m] as Vec3)[2];
    const zCurr = (ordered3[i] as Vec3)[2];
    const zNext = (ordered3[(i + 1) % m] as Vec3)[2];
    if (zCurr > zPrev + COPLANAR_TOL_MM && zCurr > zNext + COPLANAR_TOL_MM) {
      peaks.push(i);
    }
  }
  if (peaks.length >= 2) {
    const p = peaks[0] as number;
    const q = peaks[1] as number;
    const adjacent = (p + 1) % m === q || (q + 1) % m === p;
    if (!adjacent) {
      const mid2: Vec2 = {
        x: ((ordered2[p] as Vec2).x + (ordered2[q] as Vec2).x) / 2,
        y: ((ordered2[p] as Vec2).y + (ordered2[q] as Vec2).y) / 2,
      };
      if (containsPoint(ordered2, mid2)) {
        const loopA: Vec3[] = [];
        for (let k = p; k !== q; k = (k + 1) % m) loopA.push(ordered3[k] as Vec3);
        loopA.push(ordered3[q] as Vec3);
        const loopB: Vec3[] = [];
        for (let k = q; k !== p; k = (k + 1) % m) loopB.push(ordered3[k] as Vec3);
        loopB.push(ordered3[p] as Vec3);
        const out: AnalyticalSurface[] = [];
        const addSub = (subLoop: readonly Vec3[]): void => {
          if (isCoplanar3(subLoop)) {
            const s = makeSurface(`${baseId}:${out.length}`, subLoop);
            if (s) out.push(s);
          } else {
            const subPts2 = subLoop.map((v) => ({ x: v[0], y: v[1] }));
            for (const [ia, ib, ic] of triangulateCcwIndices(subPts2)) {
              const s = makeSurface(`${baseId}:${out.length}`, [subLoop[ia] as Vec3, subLoop[ib] as Vec3, subLoop[ic] as Vec3]);
              if (s) out.push(s);
            }
          }
        };
        addSub(loopA);
        addSub(loopB);
        if (out.length > 0) return out;
      }
    }
  }

  const tris = triangulateCcwIndices(ordered2);
  const out: AnalyticalSurface[] = [];
  for (let i = 0; i < tris.length; i++) {
    const [ia, ib, ic] = tris[i] as readonly [number, number, number];
    const s = makeSurface(`${baseId}:${i}`, [ordered3[ia] as Vec3, ordered3[ib] as Vec3, ordered3[ic] as Vec3]);
    if (s) out.push(s);
  }
  return out;
}

function extractOutlineSurfaces(
  model: ModelState,
  space: Space,
  edges: readonly EdgeSpec[],
  verticalBounds: SpaceVerticalBounds,
  idPrefix: string,
  allLevels: readonly Level[],
  lowestStoryElevationMm: number,
  opts?: AnalyticalBoundaryOptions,
  wallFaces?: WallFace[],
): {
  readonly surfaces: AnalyticalSurface[];
  readonly floorAreaM2: number;
  readonly topRefPoint: Vec3;
  readonly voidLinks: readonly VerticalVoidLink[];
} {
  const elements = model.elements;
  const n = edges.length;
  const outline2: Vec2[] = edges.map((e) => e.start);
  const probe = interiorPointOfOutline(outline2);
  const baseZ = verticalBounds.baseElevationMm;
  const voidLinks: VerticalVoidLink[] = [];

  // Resolve top surface element for per-vertex elevation sampling (sloped roof / sloped ceiling).
  const topSurfaceElId =
    verticalBounds.source === "roof_surface"
      ? verticalBounds.roofElementId
      : verticalBounds.source === "ceiling_surface"
        ? (verticalBounds.ceilingElementId ?? verticalBounds.roofElementId)
        : (verticalBounds.ceilingElementId ?? verticalBounds.roofElementId);
  const topSurfaceEl = topSurfaceElId ? elements[topSurfaceElId] : undefined;
  const topFaceRow = topSurfaceEl ? surfaceFaceRow(topSurfaceEl.kind) : null;

  // Determine whether any bounding wall carries a non-flat bodyProfile.
  const edgeHasProfile = edges.map((e) => hasVaryingBodyProfile(e.host));
  const anyProfiledWall = edgeHasProfile.some(Boolean);

  // Compute top elevation at each outline vertex.
  const vertexTopZ: number[] = new Array<number>(n).fill(verticalBounds.topElevationMm);
  const vertexBaseZ: number[] = new Array<number>(n).fill(baseZ);

  const shouldSampleTopFace =
    topSurfaceEl !== undefined &&
    topFaceRow !== null &&
    (verticalBounds.source === "roof_surface" || verticalBounds.source === "ceiling_surface");

  if (shouldSampleTopFace && topSurfaceEl && topFaceRow) {
    for (let i = 0; i < n; i++) {
      const face = topFaceRow.faceAt(topSurfaceEl, elements, outline2[i] as Vec2);
      if (face && face.underside > baseZ + LEN_EPS_MM) {
        vertexTopZ[i] = face.underside;
      }
    }
  } else if (anyProfiledWall) {
    // Derive corner top/base elevations from incident profiled walls so sloped walls & top plane close watertightly.
    const topSum = new Array<number>(n).fill(0);
    const topCount = new Array<number>(n).fill(0);
    const baseSum = new Array<number>(n).fill(0);
    const baseCount = new Array<number>(n).fill(0);
    for (let i = 0; i < n; i++) {
      const edge = edges[i] as EdgeSpec;
      if (!edgeHasProfile[i] || !edge.host) continue;
      const line = hostLineOf(edge.host, elements);
      if (!line) continue;
      const wLen = Math.hypot(line.end.x - line.start.x, line.end.y - line.start.y);
      if (wLen < LEN_EPS_MM) continue;
      const ux = (line.end.x - line.start.x) / wLen;
      const uy = (line.end.y - line.start.y) / wLen;
      const wBase = wallLevelElevationMm(elements, edge.host, baseZ);
      const sStart = (edge.start.x - line.start.x) * ux + (edge.start.y - line.start.y) * uy;
      const sEnd = (edge.end.x - line.start.x) * ux + (edge.end.y - line.start.y) * uy;
      const pStart = sampleWallProfileMm(edge.host, sStart, verticalBounds.heightMm);
      const pEnd = sampleWallProfileMm(edge.host, sEnd, verticalBounds.heightMm);
      const j = (i + 1) % n;
      topSum[i] = (topSum[i] ?? 0) + (wBase + pStart.topMm);
      topCount[i] = (topCount[i] ?? 0) + 1;
      topSum[j] = (topSum[j] ?? 0) + (wBase + pEnd.topMm);
      topCount[j] = (topCount[j] ?? 0) + 1;
      baseSum[i] = (baseSum[i] ?? 0) + (wBase + pStart.baseMm);
      baseCount[i] = (baseCount[i] ?? 0) + 1;
      baseSum[j] = (baseSum[j] ?? 0) + (wBase + pEnd.baseMm);
      baseCount[j] = (baseCount[j] ?? 0) + 1;
    }
    for (let i = 0; i < n; i++) {
      if ((topCount[i] ?? 0) > 0) vertexTopZ[i] = (topSum[i] as number) / (topCount[i] as number);
      if ((baseCount[i] ?? 0) > 0) vertexBaseZ[i] = (baseSum[i] as number) / (baseCount[i] as number);
    }
  }

  const surfaces: AnalyticalSurface[] = [];
  const topPerimeter3: Vec3[] = [];
  const bottomPerimeter3: Vec3[] = [];

  // Build wall surfaces along each CCW edge.
  for (let i = 0; i < n; i++) {
    const edge = edges[i] as EdgeSpec;
    const j = (i + 1) % n;
    const a = edge.start;
    const b = edge.end;
    const edgeLen = Math.hypot(b.x - a.x, b.y - a.y);
    if (edgeLen < LEN_EPS_MM) continue;

    const wallId = `${idPrefix}:wall:${i}`;
    const host = edge.host;
    const line = host ? hostLineOf(host, elements) : null;
    const wLen = line ? Math.hypot(line.end.x - line.start.x, line.end.y - line.start.y) : 0;
    const ux = line && wLen > LEN_EPS_MM ? (line.end.x - line.start.x) / wLen : 0;
    const uy = line && wLen > LEN_EPS_MM ? (line.end.y - line.start.y) / wLen : 0;
    const sA = line && wLen > LEN_EPS_MM ? (a.x - line.start.x) * ux + (a.y - line.start.y) * uy : 0;
    const sB = line && wLen > LEN_EPS_MM ? (b.x - line.start.x) * ux + (b.y - line.start.y) * uy : edgeLen;
    const wLevelZ = host ? wallLevelElevationMm(elements, host, baseZ) : baseZ;

    // Collect intermediate stations along the edge when the wall has a multi-stretch bodyProfile (e.g. gable peak).
    interface StationPt {
      readonly x: number;
      readonly y: number;
      readonly zBot: number;
      readonly zTop: number;
      readonly sWall: number;
    }

    const stations: StationPt[] = [
      { x: a.x, y: a.y, zBot: vertexBaseZ[i] as number, zTop: vertexTopZ[i] as number, sWall: sA },
    ];

    const profiledHost = hasVaryingBodyProfile(host) ? host : null;
    if (profiledHost && line && wLen > LEN_EPS_MM && Math.abs(sB - sA) > LEN_EPS_MM) {
      const lo = Math.min(sA, sB);
      const hi = Math.max(sA, sB);
      const interiorS = profiledHost.bodyProfile
        .map((p) => p.atMm)
        .filter((s) => s > lo + LEN_EPS_MM && s < hi - LEN_EPS_MM)
        .sort((p, q) => (sA < sB ? p - q : q - p));
      for (const s of interiorS) {
        const t = (s - sA) / (sB - sA);
        const px = a.x + (b.x - a.x) * t;
        const py = a.y + (b.y - a.y) * t;
        const prof = sampleWallProfileMm(profiledHost, s, verticalBounds.heightMm);
        const faceZ = shouldSampleTopFace && topSurfaceEl && topFaceRow ? topFaceRow.faceAt(topSurfaceEl, elements, { x: px, y: py })?.underside : undefined;
        stations.push({
          x: px,
          y: py,
          zBot: wLevelZ + prof.baseMm,
          zTop: faceZ !== undefined && faceZ > baseZ + LEN_EPS_MM ? faceZ : wLevelZ + prof.topMm,
          sWall: s,
        });
      }
    }

    stations.push({ x: b.x, y: b.y, zBot: vertexBaseZ[j] as number, zTop: vertexTopZ[j] as number, sWall: sB });

    // Append to top/bottom perimeter loops (excluding last station so adjacent edges don't duplicate corners).
    for (let k = 0; k < stations.length - 1; k++) {
      const st = stations[k] as StationPt;
      topPerimeter3.push([st.x, st.y, st.zTop]);
      bottomPerimeter3.push([st.x, st.y, st.zBot]);
    }

    // Build CCW wall polygon viewed from outside: bottom a->b, then top b->a.
    const wallVertsRaw: Vec3[] = [];
    for (const st of stations) wallVertsRaw.push([st.x, st.y, st.zBot]);
    for (let k = stations.length - 1; k >= 0; k--) {
      const st = stations[k] as StationPt;
      wallVertsRaw.push([st.x, st.y, st.zTop]);
    }
    const wallVerts = cleanPoly3(wallVertsRaw);
    const metrics = surfaceMetrics(wallVerts);
    if (metrics.areaM2 <= 1e-9) continue;

    // Wall base/top evaluators along host wall coordinates (used for sub-surface vertical bounds check).
    const wallBaseAt = (sWall: number): number => {
      if (host && edgeHasProfile[i]) return wLevelZ + sampleWallProfileMm(host, sWall, verticalBounds.heightMm).baseMm;
      if (Math.abs(sB - sA) < LEN_EPS_MM) return vertexBaseZ[i] as number;
      const t = Math.max(0, Math.min(1, (sWall - sA) / (sB - sA)));
      return (vertexBaseZ[i] as number) + ((vertexBaseZ[j] as number) - (vertexBaseZ[i] as number)) * t;
    };
    const wallTopAt = (sWall: number): number => {
      if (host && edgeHasProfile[i]) return wLevelZ + sampleWallProfileMm(host, sWall, verticalBounds.heightMm).topMm;
      if (Math.abs(sB - sA) < LEN_EPS_MM) return vertexTopZ[i] as number;
      const t = Math.max(0, Math.min(1, (sWall - sA) / (sB - sA)));
      return (vertexTopZ[i] as number) + ((vertexTopZ[j] as number) - (vertexTopZ[i] as number)) * t;
    };

    const profileStations = profiledHost ? profiledHost.bodyProfile.map((p) => p.atMm) : [];
    const resolvedWall = resolveWallEdgeBoundary(edge.adjacency, edge.isSeparator, edge.boundaryOverride);
    const subSurfaces =
      host && !resolvedWall.virtual
        ? extractSubSurfacesForWallEdge(elements, host, wallId, a, b, metrics.normal, wallBaseAt, wallTopAt, profileStations)
        : [];
    const subAreaSum = subSurfaces.reduce((sum, s) => sum + s.grossAreaM2, 0);
    const netAreaM2 = Math.max(0, metrics.areaM2 - subAreaSum);

    const surface: AnalyticalSurface = {
      id: wallId,
      spaceId: space.id,
      category: resolvedWall.category,
      adjacency: resolvedWall.adjacency,
      ...(resolvedWall.boundaryOverride ? { boundaryOverride: resolvedWall.boundaryOverride } : {}),
      verticesMm: wallVerts,
      normal: metrics.normal,
      grossAreaM2: metrics.areaM2,
      netAreaM2,
      tiltDeg: metrics.tiltDeg,
      azimuthDeg: metrics.azimuthDeg,
      ...wallSourceProps(elements, host, opts),
      subSurfaces,
    };
    surfaces.push(surface);
    wallFaces?.push({ edge, surface, stations });
  }

  // Floor surface: reversed bottom perimeter (CW in XY -> outward normal points -Z down).
  const floorVerts = cleanPoly3([...bottomPerimeter3].reverse());
  const floorMetrics = surfaceMetrics(floorVerts);

  const lowerLevels = allLevels
    .filter((l) => l.elevationMm < baseZ - LEN_EPS_MM)
    .sort((a, b) => b.elevationMm - a.elevationMm);
  const belowSpace = findAdjacentSpaceOnLevel(elements, lowerLevels, probe, space.id);
  const spaceIsVoid = isAirVoidSpace(space);

  let floorCategory: AnalyticalSurfaceCategory;
  let floorAdjacency: SurfaceAdjacency;
  let floorBoundaryOverride: BoundaryConditionOverride | undefined;

  if (spaceIsVoid) {
    const overlapM2 = belowSpace ? horizontalOverlapAreaM2(outline2, spaceOutlines(elements, belowSpace)) : 0;
    const voidLink = belowSpace
      ? pairVerticalVoidBoundary(space, belowSpace, overlapM2 > 0 ? overlapM2 : floorMetrics.areaM2)
      : null;
    if (voidLink) voidLinks.push(voidLink);
    floorCategory = "floor_interior";
    floorAdjacency = voidLink ? voidLink.upperSurfaceAdjacency : { kind: "air_boundary" };
    floorBoundaryOverride = "air_boundary";
  } else {
    floorCategory = belowSpace
      ? "floor_interior"
      : baseZ <= lowestStoryElevationMm + LEN_EPS_MM
        ? "floor_ground"
        : "floor_exterior";
    floorAdjacency = belowSpace
      ? { kind: "surface", adjacentSpaceId: belowSpace.id }
      : baseZ <= lowestStoryElevationMm + LEN_EPS_MM
        ? { kind: "ground" }
        : { kind: "outside" };
  }

  const atProbe = surfacesAt(
    model,
    { point: probe, ...(spaceLevelIdOf(space) ? { levelId: spaceLevelIdOf(space) } : {}), elevationMm: baseZ },
    opts?.linked ?? [],
  );
  const floorSourceId = !spaceIsVoid && atProbe.ok && atProbe.floor ? originElementId(atProbe.floor.source) : undefined;
  const floorSourceEl = floorSourceId ? elements[floorSourceId] : undefined;
  const floorLayerSetId = materialLayerSetIdOf(elements, floorSourceEl);
  const floorLayerSet = layerSetFor(elements, floorLayerSetId, opts);
  const floorThermal = floorLayerSet ? assemblyThermalSummary(floorLayerSet, { elements }) : undefined;
  const floorRawU = floorSourceEl ? readFirstValue(elements, floorSourceEl, U_VALUE_KEYS, U_VALUE_SUFFIXES) : undefined;
  const floorRawR = floorSourceEl ? readFirstValue(elements, floorSourceEl, R_VALUE_KEYS, R_VALUE_SUFFIXES) : undefined;

  if (floorMetrics.areaM2 > 1e-9) {
    surfaces.push({
      id: `${idPrefix}:floor`,
      spaceId: space.id,
      category: floorCategory,
      adjacency: floorAdjacency,
      ...(floorBoundaryOverride ? { boundaryOverride: floorBoundaryOverride } : {}),
      verticesMm: floorVerts,
      normal: floorMetrics.normal,
      grossAreaM2: floorMetrics.areaM2,
      netAreaM2: floorMetrics.areaM2,
      tiltDeg: floorMetrics.tiltDeg,
      azimuthDeg: floorMetrics.azimuthDeg,
      ...(floorSourceId ? { sourceElementId: floorSourceId } : {}),
      ...(floorLayerSetId ? { materialLayerSetId: floorLayerSetId } : {}),
      ...(floorThermal ? { assemblyThermal: floorThermal } : {}),
      ...(floorRawU !== undefined ? { uValue: parseThermalTextValue(floorRawU, "u_value") } : {}),
      ...(floorRawR !== undefined ? { rValue: parseThermalTextValue(floorRawR, "r_value") } : {}),
      subSurfaces: [],
    });
  }

  // Top surface (roof or ceiling): CCW in XY -> outward normal points +Z up (or tilted upward).
  const upperLevels = allLevels
    .filter((l) => l.elevationMm > baseZ + LEN_EPS_MM)
    .sort((a, b) => a.elevationMm - b.elevationMm);
  const aboveSpace = findAdjacentSpaceOnLevel(elements, upperLevels, probe, space.id);
  const aboveIsVoid = aboveSpace !== null && isAirVoidSpace(aboveSpace);

  let topCategory: "ceiling" | "roof";
  let topAdjacency: SurfaceAdjacency;
  let topBoundaryOverride: BoundaryConditionOverride | undefined;

  if (aboveSpace && aboveIsVoid) {
    const overlapM2 = horizontalOverlapAreaM2(outline2, spaceOutlines(elements, aboveSpace));
    const voidLink = pairVerticalVoidBoundary(aboveSpace, space, overlapM2 > 0 ? overlapM2 : floorMetrics.areaM2);
    if (voidLink) voidLinks.push(voidLink);
    topCategory = "ceiling";
    topAdjacency = voidLink ? voidLink.lowerSurfaceAdjacency : { kind: "air_boundary", adjacentSpaceId: aboveSpace.id };
    topBoundaryOverride = "air_boundary";
  } else {
    topCategory = aboveSpace ? "ceiling" : "roof";
    topAdjacency = aboveSpace
      ? { kind: "surface", adjacentSpaceId: aboveSpace.id }
      : { kind: "outside" };
  }

  const roofAboveId = !aboveIsVoid && atProbe.ok && atProbe.roof ? originElementId(atProbe.roof.source) : undefined;
  const structAboveId = !aboveIsVoid && atProbe.ok && atProbe.structureAbove ? originElementId(atProbe.structureAbove.source) : undefined;
  const topElId = aboveIsVoid
    ? undefined
    : topCategory === "roof"
      ? (roofAboveId ?? topSurfaceElId ?? structAboveId)
      : (topSurfaceElId ?? structAboveId);
  const topEl = topElId ? elements[topElId] : undefined;
  const topLayerSetId = materialLayerSetIdOf(elements, topEl);
  const topLayerSet = layerSetFor(elements, topLayerSetId, opts);
  const topThermal = topLayerSet ? assemblyThermalSummary(topLayerSet, { elements }) : undefined;
  const topRawU = topEl ? readFirstValue(elements, topEl, U_VALUE_KEYS, U_VALUE_SUFFIXES) : undefined;
  const topRawR = topEl ? readFirstValue(elements, topEl, R_VALUE_KEYS, R_VALUE_SUFFIXES) : undefined;

  const topFacets = buildTopFacets(
    topPerimeter3,
    space.id,
    idPrefix,
    topCategory,
    topAdjacency,
    topElId,
    topLayerSetId,
    topThermal,
    topRawU !== undefined ? parseThermalTextValue(topRawU, "u_value") : undefined,
    topRawR !== undefined ? parseThermalTextValue(topRawR, "r_value") : undefined,
    topBoundaryOverride,
  );
  surfaces.push(...topFacets);

  const refPt: Vec3 = floorVerts[0] ?? [0, 0, baseZ];
  return { surfaces, floorAreaM2: floorMetrics.areaM2, topRefPoint: refPt, voidLinks };
}

// ---------------------------------------------------------------- space analytical boundary extraction

function buildEdgesForBoundedSpace(elements: Elements, space: Space): EdgeSpec[] {
  if (space.bounds.kind !== "bounded") return [];
  const rawRefs = space.bounds.boundary;
  if (rawRefs.length < 3) return [];

  const levelId = space.bounds.levelId;
  const rawPts = rawRefs.map((r) => r.start);
  const isCcw = signedArea(rawPts) >= 0;
  const parsedOverrides = parseEdgeBoundaryOverrides(space);

  if (isCcw) {
    const facts = boundaryFactsIn(elements, space);
    let factIdx = 0;
    const out: EdgeSpec[] = [];
    for (let idx = 0; idx < rawRefs.length; idx++) {
      const ref = rawRefs[idx] as BoundaryRef;
      const host = elements[ref.elementId];
      let fact: BoundaryFact | undefined;
      if (host) {
        fact = facts[factIdx];
        factIdx += 1;
      }
      const inferred: WallEdgeAdjacency =
        fact?.otherSide.kind === "space"
          ? { kind: "surface", adjacentSpaceId: fact.otherSide.spaceId }
          : fact?.otherSide.kind === "air_boundary" && fact.otherSide.adjacentSpaceId
            ? { kind: "surface", adjacentSpaceId: fact.otherSide.adjacentSpaceId }
            : { kind: "outside" };
      const isSeparator = host?.kind === "space_separator";
      const override = resolveEdgeBoundaryOverride(space, idx, { segmentId: ref.elementId, host, parsedOverrides });
      const resolved = resolveWallEdgeBoundary(inferred, isSeparator, override);
      out.push({
        start: ref.start,
        end: ref.end,
        ...(host ? { host } : {}),
        virtual: resolved.virtual,
        isSeparator,
        adjacency: resolved.adjacency,
        ...(resolved.boundaryOverride ? { boundaryOverride: resolved.boundaryOverride } : {}),
      });
    }
    return out;
  }

  // Stored boundary ran CW: flip to CCW and probe outward adjacency directly.
  const reversed: BoundaryRef[] = [...rawRefs].reverse().map((r) => ({
    elementId: r.elementId,
    start: r.end,
    end: r.start,
  }));
  return reversed.map((ref, revIdx) => {
    const origIdx = rawRefs.length - 1 - revIdx;
    const host = elements[ref.elementId];
    const inferred = probeSpaceOtherSide(elements, space, levelId, ref.start, ref.end);
    const isSeparator = host?.kind === "space_separator";
    const override = resolveEdgeBoundaryOverride(space, origIdx, { segmentId: ref.elementId, host, parsedOverrides });
    const resolved = resolveWallEdgeBoundary(inferred, isSeparator, override);
    return {
      start: ref.start,
      end: ref.end,
      ...(host ? { host } : {}),
      virtual: resolved.virtual,
      isSeparator,
      adjacency: resolved.adjacency,
      ...(resolved.boundaryOverride ? { boundaryOverride: resolved.boundaryOverride } : {}),
    };
  });
}

function buildEdgesForOutline(
  elements: Elements,
  space: Space,
  ccw: readonly Vec2[],
  reversed: boolean,
  wallsOnLevel: readonly Wall[],
): EdgeSpec[] {
  if (ccw.length < 3) return [];
  const levelId = spaceLevelIdOf(space);
  const parsedOverrides = parseEdgeBoundaryOverrides(space);
  const n = ccw.length;
  const out: EdgeSpec[] = [];
  for (let i = 0; i < n; i++) {
    const a = ccw[i] as Vec2;
    const b = ccw[(i + 1) % n] as Vec2;
    const origIdx = reversed ? (n - 2 - i + n) % n : i;
    const wallSpans: WallSpan[] = [];
    const wall = matchWallToEdge(elements, wallsOnLevel, a, b, wallSpans);
    const inferred = probeSpaceOtherSide(elements, space, levelId, a, b);
    const override = resolveEdgeBoundaryOverride(space, origIdx, {
      ...(wall ? { segmentId: wall.id, host: wall } : {}),
      parsedOverrides,
    });
    const resolved = resolveWallEdgeBoundary(inferred, false, override);
    out.push({
      start: a,
      end: b,
      ...(wall ? { host: wall } : {}),
      virtual: resolved.virtual,
      isSeparator: false,
      adjacency: resolved.adjacency,
      ...(resolved.boundaryOverride ? { boundaryOverride: resolved.boundaryOverride } : {}),
      wallSpans,
    });
  }
  return out;
}

interface WallSpan {
  readonly wall: Wall;
  readonly lo: number;
  readonly hi: number;
  readonly distance: number;
  readonly offStart: number;
  readonly offEnd: number;
  readonly collinear: boolean;
  readonly score: number;
}

function wallMeetsRoomHeight(elements: Elements, wall: Wall, bounds: SpaceVerticalBounds): boolean {
  const z = wallLevelElevationMm(elements, wall, bounds.baseElevationMm);
  const profile = wallBodyProfile(wall);
  return profile
    ? profile.some((p) => z + p.baseMm < bounds.topElevationMm) && profile.some((p) => z + p.topMm > bounds.baseElevationMm)
    : z < bounds.topElevationMm && z + (wallNominalHeightMm(wall) ?? bounds.heightMm) > bounds.baseElevationMm;
}

interface WallPiece {
  readonly lo: number;
  hi: number;
  readonly host?: BimElement;
  readonly adjacency: WallEdgeAdjacency;
  readonly isSeparator: boolean;
  readonly boundaryOverride?: BoundaryConditionOverride;
  readonly parentId: string;
  readonly openings: AnalyticalSubSurface[];
}

function neighbourCuts(
  elements: Elements, space: Space, levelId: ElementId, envelope: readonly Vec2[],
  station: (p: Vec2) => number, outward: (p: Vec2) => number, lo: number, hi: number,
): number[] {
  const box = boxOf(envelope);
  const cuts: number[] = [];
  for (const other of spacesOnLevel(elements, levelId)) {
    const b = spaceMeasure(elements, other.id)?.box;
    if (!b || other.id === space.id || b.minX > box.maxX || b.maxX < box.minX || b.minY > box.maxY || b.maxY < box.minY) continue;
    for (const outline of spaceOutlines(elements, other)) {
      for (const [i, p] of outline.entries()) {
        const q = outline[(i + 1) % outline.length]!;
        const dp = outward(p);
        const dq = outward(q);
        for (const d of PROBES_MM) {
          if ((dp > d) === (dq > d)) continue;
          const along = station(p) + (station(q) - station(p)) * (d - dp) / (dq - dp);
          if (along > lo + LEN_EPS_MM && along < hi - LEN_EPS_MM) cuts.push(along);
        }
      }
    }
  }
  return cuts.sort((a, b) => a - b);
}

/** Cut a straight run in the already-resolved shell, including across drawn vertices. */
function subdivideWallRun(
  elements: Elements, space: Space, run: readonly WallFace[], eligible: readonly Wall[], eligibleSet: ReadonlySet<BimElement>,
  bounds: SpaceVerticalBounds, opts?: AnalyticalBoundaryOptions,
): readonly AnalyticalSurface[] {
  const first = run[0]!.edge;
  const a = first.start;
  const b = run.at(-1)!.edge.end;
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const ux = (b.x - a.x) / length;
  const uy = (b.y - a.y) / length;
  const station = (p: Vec2) => (p.x - a.x) * ux + (p.y - a.y) * uy;
  const station3 = ([x, y]: Vec3) => station({ x, y });
  const outward = (p: Vec2) => (p.x - a.x) * uy - (p.y - a.y) * ux;
  const point = (s: number, d = 0): Vec2 => ({ x: a.x + ux * s + uy * d, y: a.y + uy * s - ux * d });
  const matches: WallSpan[] = [];
  if (run.length === 1) matches.push(...(first.wallSpans ?? []).filter((s) => eligibleSet.has(s.wall)));
  else matchWallToEdge(elements, eligible, a, b, matches);
  let spans = matches.filter((s) => s.collinear);
  const bestScore = Math.max(...matches.map((s) => s.score));
  let split = spans.length > 1 && spans.some((s) => s.score >= bestScore - LEN_EPS_MM);
  // On interior partitions, an adjacent room's outline often runs on the wall face rather than its
  // centreline. When no zero-offset wall already achieved the winning score, subdivide coplanar
  // walls on the winning parallel offset plane so both sides of a shared partition split
  // identically and pair 1-to-1 for interzone heat transfer.
  if (!split && !spans.some((s) => s.score >= bestScore - LEN_EPS_MM) &&
      matches.length > 1 && run.some(({ edge }) => edge.adjacency.kind === "surface")) {
    const planeTol = 2 * COLLINEAR_TOL_MM + LEN_EPS_MM;
    const winners = matches
      .filter((s) => s.score >= bestScore - LEN_EPS_MM && Math.abs(s.offStart - s.offEnd) <= planeTol)
      .sort((p, q) => p.distance - q.distance || (q.hi - q.lo) - (p.hi - p.lo) || (p.wall.id < q.wall.id ? -1 : 1));
    for (const w of winners) {
      const refOff = (w.offStart + w.offEnd) / 2;
      const coplanar = matches.filter((s) =>
        Math.abs(s.offStart - refOff) <= planeTol && Math.abs(s.offEnd - refOff) <= planeTol);
      if (coplanar.length > 1) {
        spans = coplanar;
        split = true;
        break;
      }
    }
  }
  if (!split && run.every(({ edge }) => !edge.host || eligibleSet.has(edge.host))) return run.map(({ surface }) => surface);

  // The geometric scores gate the cut. Ids only break ties in ownership.
  spans.sort((p, q) => (q.hi - q.lo) - (p.hi - p.lo) || p.distance - q.distance ||
    (p.wall.id < q.wall.id ? -1 : 1));

  // The station chains already contain the original profiled corners and roof samples.
  const shell = run.flatMap((f, i) => f.stations.slice(i > 0 ? 1 : 0));
  const bottom = shell.map(({ x, y, zBot }): Vec3 => [x, y, zBot]);
  const top = shell.map(({ x, y, zTop }): Vec3 => [x, y, zTop]);
  const sample = (chain: readonly Vec3[], s: number): Vec3 => {
    if (s <= LEN_EPS_MM) return chain[0]!;
    if (s >= length - LEN_EPS_MM) return chain.at(-1)!;
    const i = chain.findIndex((p) => station3(p) >= s);
    const p = chain[i - 1]!;
    const q = chain[i]!;
    const t = (s - station3(p)) / (station3(q) - station3(p));
    return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
  };
  const slice = (chain: readonly Vec3[], lo: number, hi: number) => [
    sample(chain, lo), ...chain.filter((p) => station3(p) > lo + LEN_EPS_MM && station3(p) < hi - LEN_EPS_MM), sample(chain, hi),
  ];

  const legacyHosts = run.flatMap(({ edge }) => edge.host && eligibleSet.has(edge.host) ? [edge.host] : []);
  const replacements = run.map(({ edge }) => split || (edge.host && eligibleSet.has(edge.host))
    ? edge.host : matchWallToEdge(elements, eligible, edge.start, edge.end) ?? undefined);
  const hosts = new Set([
    ...(split ? spans.map((s) => s.wall) : []), ...legacyHosts,
    ...replacements.filter((w): w is BimElement => w !== undefined && eligibleSet.has(w)),
  ]);
  const openings = [...hosts].flatMap((host) => {
    const line = hostLineOf(host, elements)!;
    const wallLen = Math.hypot(line.end.x - line.start.x, line.end.y - line.start.y);
    const along = (s: number) => station(line.start) + s * (station(line.end) - station(line.start)) / wallLen;
    const profiled = legacyHosts.includes(host) && hasVaryingBodyProfile(host) ? host : undefined;
    const z = wallLevelElevationMm(elements, host, bounds.baseElevationMm);
    const baseAt = (s: number) => profiled ? z + sampleWallProfileMm(profiled, s, bounds.heightMm).baseMm : sample(bottom, along(s))[2];
    const topAt = (s: number) => profiled ? z + sampleWallProfileMm(profiled, s, bounds.heightMm).topMm : sample(top, along(s))[2];
    const wux = (line.end.x - line.start.x) / wallLen;
    const wuy = (line.end.y - line.start.y) / wallLen;
    const checkStations = profiled
      ? profiled.bodyProfile.map((p) => p.atMm)
      : shell.map((pt) => (pt.x - line.start.x) * wux + (pt.y - line.start.y) * wuy);
    return extractSubSurfacesForWallEdge(elements, host, "", a, b, run[0]!.surface.normal, baseAt, topAt,
      checkStations).map((sub) => ({ host, sub }));
  });

  const cuts = [0, ...spans.flatMap((s) => [s.lo, s.hi]).sort((p, q) => p - q), length];
  const owners: { lo: number; hi: number; host?: Wall; crowded?: boolean }[] = [];
  let lo = 0;
  for (const hi of cuts) {
    if (hi - lo <= LEN_EPS_MM) continue;
    const mid = (lo + hi) / 2;
    const active = spans.filter((s) => s.lo < mid && mid < s.hi);
    const [left, right] = active.length === 2 ? active.slice().sort((p, q) => p.lo - q.lo) : [];
    if (left && right && left.lo < right.lo && left.hi < right.hi &&
        left.hi - right.lo <= Math.min(left.hi - left.lo, right.hi - right.lo) / 4 + LEN_EPS_MM) {
      const min = Math.max(right.lo, ...openings.filter((o) => o.host === left.wall).map(({ sub }) => sub.alongEndMm));
      const max = Math.min(left.hi, ...openings.filter((o) => o.host === right.wall).map(({ sub }) => sub.alongStartMm));
      const middle = (right.lo + left.hi) / 2;
      const cut = Math.max(lo, Math.min(hi, min <= max + LEN_EPS_MM ? Math.max(min, Math.min(max, middle)) : middle));
      owners.push({ lo, hi: cut, host: left.wall }, { lo: cut, hi, host: right.wall });
    } else {
      owners.push({ lo, hi, host: active[0]?.wall, crowded: active.length > 2 });
    }
    lo = hi;
  }

  const pieces: WallPiece[] = [];
  const levelId = spaceLevelIdOf(space);
  const sameAdjacency = (p: WallEdgeAdjacency, q: WallEdgeAdjacency): boolean => {
    if (p.kind !== q.kind) return false;
    if (p.kind === "surface" && q.kind === "surface") return p.adjacentSpaceId === q.adjacentSpaceId;
    if (p.kind === "air_boundary" && q.kind === "air_boundary") return p.adjacentSpaceId === q.adjacentSpaceId;
    return true;
  };
  for (const [i, { edge, surface }] of run.entries()) {
    const start = i === 0 ? 0 : station(edge.start);
    const end = i === run.length - 1 ? length : station(edge.end);
    const envelope = PROBES_MM.flatMap((d) => [point(start, d), point(end, d)]);
    const breaks =
      split &&
      levelId &&
      (edge.adjacency.kind === "surface" ||
        (edge.adjacency.kind === "air_boundary" && edge.adjacency.adjacentSpaceId !== undefined))
        ? neighbourCuts(elements, space, levelId, envelope, station, outward, start, end)
        : [];
    for (const owner of split ? owners : [{ lo: start, hi: end, host: replacements[i] }]) {
      const from = Math.max(start, owner.lo);
      const to = Math.min(end, owner.hi);
      if (to - from <= LEN_EPS_MM) continue;
      const stations = [from, ...breaks.filter((s) => s > from + LEN_EPS_MM && s < to - LEN_EPS_MM), to];
      const classified = stations.slice(1).map((hi, j) => {
        const lo = stations[j]!;
        const hit = breaks.length ? probeSpaceOtherSide(elements, space, levelId, point(lo), point(hi)) : edge.adjacency;
        const baseAdj: WallEdgeAdjacency = hit.kind === "surface" ? hit : edge.adjacency;
        const resolvedAdj = resolveWallEdgeBoundary(baseAdj, edge.isSeparator, edge.boundaryOverride).adjacency;
        return { lo, hi, adjacency: resolvedAdj };
      }).filter((p) => p.hi - p.lo > LEN_EPS_MM);
      const host = owner.host ?? edge.host;
      const thickness = host?.kind === "wall" ? host.thickness : 0;
      for (let j = 0; j < classified.length && classified.length > 1; ) {
        const part = classified[j]!;
        if (part.hi - part.lo >= thickness) { j++; continue; }
        const next = classified[j + 1];
        const prev = classified[j - 1];
        if (next && (!prev || sameAdjacency(part.adjacency, next.adjacency))) next.lo = part.lo;
        else if (prev) prev.hi = part.hi;
        classified.splice(j, 1);
      }
      for (const part of classified) {
        const last = pieces.at(-1);
        if (
          last &&
          last.host === owner.host &&
          last.boundaryOverride === edge.boundaryOverride &&
          last.isSeparator === edge.isSeparator &&
          sameAdjacency(last.adjacency, part.adjacency)
        ) {
          last.hi = part.hi;
        } else {
          pieces.push({
            ...part,
            host: owner.host,
            isSeparator: edge.isSeparator,
            ...(edge.boundaryOverride ? { boundaryOverride: edge.boundaryOverride } : {}),
            parentId: surface.id,
            openings: [],
          });
        }
      }
    }
  }

  const counts = new Map<string, number>();
  const ids = pieces.map((p) => {
    const count = counts.get(p.parentId) ?? 0;
    counts.set(p.parentId, count + 1);
    return count ? `${p.parentId}:${count}` : p.parentId;
  });
  for (const { host, sub } of openings) {
    const start = sub.alongStartMm;
    const end = sub.alongEndMm;
    const overlap = (p: { lo: number; hi: number }) => Math.max(0, Math.min(end, p.hi) - Math.max(start, p.lo));
    const own = pieces.filter((p) => p.host === host);
    const intersections = own.filter((p) => overlap(p) > 0);
    const coveredLength = intersections.reduce((sum, p) => sum + overlap(p), 0);
    const covered = coveredLength > 0 && coveredLength >= end - start - LEN_EPS_MM;
    const crowded = owners.some((p) => p.crowded && overlap(p) > LEN_EPS_MM);
    // Keep a conflicting opening whole. A completely covered host may instead
    // partition it across a retained adjacency boundary.
    const candidates = own.length ? own : pieces;
    const distance = (p: WallPiece) => Math.max(0, p.lo - end, start - p.hi);
    const targets = covered && !crowded ? intersections :
      [candidates.reduce((best, p) => {
        if (!own.length && !!p.host !== !!best.host) return p.host ? p : best;
        const moreOverlap = overlap(p) - overlap(best);
        return (moreOverlap || distance(best) - distance(p)) > 0 ? p : best;
      })];
    for (const p of targets) {
      if (resolveWallEdgeBoundary(p.adjacency, p.isSeparator, p.boundaryOverride).virtual) continue;
      const clip = covered && !crowded && targets.length > 1;
      const lo = clip ? Math.max(start, p.lo) : start;
      const hi = clip ? Math.min(end, p.hi) : end;
      const fraction = clip ? (hi - lo) / coveredLength : 1;
      const id = ids[pieces.indexOf(p)]!;
      const { x: x0, y: y0 } = point(lo);
      const { x: x1, y: y1 } = point(hi);
      const sill = sub.verticesMm[0]![2];
      const head = sub.verticesMm.at(-1)![2];
      p.openings.push({ ...sub, id: `${id}:sub:${sub.elementId}`, hostSurfaceId: id,
        verticesMm: cleanPoly3([[x0, y0, sill], [x1, y1, sill], [x1, y1, head], [x0, y0, head]]),
        widthMm: sub.widthMm * fraction, grossAreaM2: sub.grossAreaM2 * fraction,
        ...(clip || sub.openingWidthMm !== undefined ? { openingWidthMm: sub.openingWidthMm ?? sub.widthMm } : {}),
        alongStartMm: roundCoord(lo - p.lo), alongEndMm: roundCoord(hi - p.lo),
        withinHostBounds: sub.withinHostBounds && covered && !crowded,
      });
    }
  }
  return pieces.map((p, i) => {
    const verticesMm = cleanPoly3([...slice(bottom, p.lo, p.hi), ...slice(top, p.lo, p.hi).reverse()]);
    const metrics = surfaceMetrics(verticesMm);
    const resolved = resolveWallEdgeBoundary(p.adjacency, p.isSeparator, p.boundaryOverride);
    return {
      id: ids[i]!,
      spaceId: space.id,
      adjacency: resolved.adjacency,
      category: resolved.category,
      ...(resolved.boundaryOverride ? { boundaryOverride: resolved.boundaryOverride } : {}),
      verticesMm,
      normal: metrics.normal,
      grossAreaM2: metrics.areaM2,
      tiltDeg: metrics.tiltDeg,
      azimuthDeg: metrics.azimuthDeg,
      netAreaM2: Math.max(0, metrics.areaM2 - p.openings.reduce((sum, sub) => sum + sub.grossAreaM2, 0)),
      ...wallSourceProps(elements, p.host, opts),
      subSurfaces: p.openings.map((sub) => ({ ...sub, normal: metrics.normal })),
    };
  });
}

function subdivideOutlineWalls(
  elements: Elements, space: Space, faces: readonly WallFace[], walls: readonly Wall[],
  bounds: SpaceVerticalBounds, opts?: AnalyticalBoundaryOptions,
): readonly AnalyticalSurface[] {
  const eligible = walls.filter((wall) => wallMeetsRoomHeight(elements, wall, bounds));
  const eligibleSet = new Set<BimElement>(eligible);
  const straight = ({ edge: p }: WallFace, { edge: q }: WallFace) => {
    if (p.boundaryOverride !== q.boundaryOverride || p.isSeparator !== q.isSeparator) return false;
    const dx = p.end.x - p.start.x;
    const dy = p.end.y - p.start.y;
    const ex = q.end.x - q.start.x;
    const ey = q.end.y - q.start.y;
    return p.end === q.start && dx * ex + dy * ey > 0 && Math.abs(dx * ey - dy * ex) <= 1e-9 * Math.hypot(dx, dy) * Math.hypot(ex, ey);
  };
  const corner = faces.findIndex((f, i) => !straight(faces[(i + faces.length - 1) % faces.length]!, f));
  const ordered = corner > 0 ? [...faces.slice(corner), ...faces.slice(0, corner)] : faces;
  const out: AnalyticalSurface[] = [];
  let lo = 0;
  for (let hi = 1; hi <= ordered.length; hi++) {
    if (hi < ordered.length && straight(ordered[hi - 1]!, ordered[hi]!)) continue;
    out.push(...subdivideWallRun(elements, space, ordered.slice(lo, hi), eligible, eligibleSet, bounds, opts));
    lo = hi;
  }
  const original = new Set(faces.map((f) => f.surface));
  return out.every((s) => original.has(s)) ? faces.map((f) => f.surface) : out;
}

interface ExtractedSpaceInternal {
  readonly boundary: SpaceAnalyticalBoundaries;
  readonly voidLinks: readonly VerticalVoidLink[];
}

function extractSpaceBoundariesInternal(
  model: ModelState,
  space: Space,
  allLevels: readonly Level[],
  lowestStoryElevationMm: number,
  opts?: AnalyticalBoundaryOptions,
): ExtractedSpaceInternal | null {
  if (space.bounds.kind === "none") return null;
  const elements = model.elements;
  const levelId = spaceLevelIdOf(space);
  const level = levelOfId(elements, levelId);
  const verticalBounds = resolveSpaceVerticalBounds(model, space, opts);
  const spaceRole = spaceRoleOf(space);

  const normalizedOutlines = spaceOutlines(elements, space)
    .map(normalizeCcwOutlineWithOrientation)
    .filter((o) => o.ccw.length >= 3);
  if (normalizedOutlines.length === 0) return null;

  const allSurfaces: AnalyticalSurface[] = [];
  const shellSurfaces: AnalyticalSurface[] = [];
  const voidLinks: VerticalVoidLink[] = [];
  let totalFloorAreaM2 = 0;
  let refPoint: Vec3 | null = null;

  if (space.bounds.kind === "bounded" && space.bounds.boundary.length >= 3) {
    const edges = buildEdgesForBoundedSpace(elements, space);
    if (edges.length < 3) return null;
    const res = extractOutlineSurfaces(model, space, edges, verticalBounds, space.id, allLevels, lowestStoryElevationMm, opts);
    allSurfaces.push(...res.surfaces);
    shellSurfaces.push(...res.surfaces);
    voidLinks.push(...res.voidLinks);
    totalFloorAreaM2 += res.floorAreaM2;
    refPoint = res.topRefPoint;
  } else {
    const wallsOnLvl = elementsOfKind(elements, "wall").filter((w) => wallOnLevel(elements, w, levelId, level?.name));
    for (let oIdx = 0; oIdx < normalizedOutlines.length; oIdx++) {
      const { ccw, reversed } = normalizedOutlines[oIdx]!;
      const edges = buildEdgesForOutline(elements, space, ccw, reversed, wallsOnLvl);
      if (edges.length < 3) continue;
      const prefix = normalizedOutlines.length === 1 ? space.id : `${space.id}:outline:${oIdx}`;
      const faces: WallFace[] = [];
      const res = extractOutlineSurfaces(model, space, edges, verticalBounds, prefix, allLevels, lowestStoryElevationMm, opts, faces);
      shellSurfaces.push(...res.surfaces);
      voidLinks.push(...res.voidLinks);
      allSurfaces.push(...subdivideOutlineWalls(elements, space, faces, wallsOnLvl, verticalBounds, opts), ...res.surfaces.slice(faces.length));
      totalFloorAreaM2 += res.floorAreaM2;
      if (!refPoint) refPoint = res.topRefPoint;
    }
  }

  if (allSurfaces.length === 0) return null;

  // Watertightness closure flux & exact signed divergence volume.
  let fluxX = 0;
  let fluxY = 0;
  let fluxZ = 0;
  let vol3Mm3 = 0;
  const origin = refPoint ?? [0, 0, verticalBounds.baseElevationMm];

  let exteriorWallGrossAreaM2 = 0;
  let exteriorWallNetAreaM2 = 0;
  let windowAreaM2 = 0;

  for (const s of shellSurfaces) {
    const vecArea = polygonVectorAreaMm2(s.verticesMm);
    fluxX += vecArea[0] / MM2_PER_M2;
    fluxY += vecArea[1] / MM2_PER_M2;
    fluxZ += vecArea[2] / MM2_PER_M2;

    if (s.verticesMm.length >= 3) {
      const v0 = sub3(s.verticesMm[0] as Vec3, origin);
      vol3Mm3 += dot3(v0, vecArea);
    }

    if (s.category === "exterior_wall") exteriorWallGrossAreaM2 += s.grossAreaM2;
  }
  for (const s of allSurfaces) {
    if (s.category === "exterior_wall") {
      exteriorWallNetAreaM2 += s.netAreaM2;
      // A glass wall is vertical fenestration over its net area (its own openings count below).
      if (s.glazedWall) windowAreaM2 += s.netAreaM2;
      for (const sub of s.subSurfaces) {
        const t = sub.openingType.toLowerCase();
        if (t === "window" || t === "glazing" || t === "curtain_wall") {
          windowAreaM2 += sub.grossAreaM2;
        }
      }
    }
  }

  const closureFluxM2 = Math.hypot(fluxX, fluxY, fluxZ);
  const volumeM3 = Math.abs(vol3Mm3 / 3) / 1e9;
  const watertight = closureFluxM2 < WATERTIGHT_FLUX_TOL_M2 && volumeM3 > 1e-6;
  const wwr = exteriorWallGrossAreaM2 > 1e-9 ? windowAreaM2 / exteriorWallGrossAreaM2 : 0;

  const reflexVertices: ReflexVertex[] = [];
  for (const { ccw } of normalizedOutlines) {
    reflexVertices.push(...detectOutlineReflexVertices(ccw));
  }
  const isConvex = reflexVertices.length === 0;
  const isVoid = spaceRole === "void_open_to_below";

  return {
    boundary: {
      spaceId: space.id,
      spaceNumber: space.number,
      spaceName: space.name,
      spaceRole,
      ...(levelId ? { levelId } : {}),
      verticalBounds,
      surfaces: allSurfaces,
      closureFluxM2,
      watertight,
      volumeM3,
      floorAreaM2: isVoid ? 0 : totalFloorAreaM2,
      excludedVoidAreaM2: isVoid ? totalFloorAreaM2 : 0,
      exteriorWallGrossAreaM2,
      exteriorWallNetAreaM2,
      windowAreaM2,
      wwr,
      isConvex,
      reflexVertices,
    },
    voidLinks,
  };
}

// ---------------------------------------------------------------- exterior shading surfaces

/** Sutherland-Hodgman clip of a polygon against a single half-plane `keep(p) >= 0`. */
function clipPolygonHalfPlane(poly: readonly Vec2[], keep: (p: Vec2) => number): Vec2[] {
  if (poly.length < 3) return [];
  const out: Vec2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i] as Vec2;
    const b = poly[(i + 1) % poly.length] as Vec2;
    const da = keep(a);
    const db = keep(b);
    if (da >= -1e-6) out.push(a);
    if ((da >= -1e-6) !== (db >= -1e-6)) {
      const denom = da - db;
      if (Math.abs(denom) > 1e-12) {
        const t = da / denom;
        out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      }
    }
  }
  return cleanOutline(out);
}

/** Clip an arbitrary simple polygon to an axis-aligned half-plane / strip without self-intersecting bridges. */
function clipSimpleToStrip(poly: readonly Vec2[], clips: readonly ((p: Vec2) => number)[]): Vec2[][] {
  const ccw = normalizeCcwOutline(poly);
  if (ccw.length < 3) return [];
  const pieces: Array<readonly Vec2[]> = isOutlineConvex(ccw)
    ? [ccw]
    : triangulateCcwIndices(ccw).map(([ia, ib, ic]) => [ccw[ia] as Vec2, ccw[ib] as Vec2, ccw[ic] as Vec2]);
  const results: Vec2[][] = [];
  for (const piece of pieces) {
    let cur: Vec2[] = [...piece];
    for (const fn of clips) {
      cur = clipPolygonHalfPlane(cur, fn);
      if (cur.length < 3) break;
    }
    if (cur.length >= 3 && outlineAreaMm2(cur) / MM2_PER_M2 >= MIN_SHADING_AREA_M2) {
      results.push(cur);
    }
  }
  return results;
}

/**
 * Detect overhanging roof/slab regions extending beyond exterior wall/space
 * bounds (or cantilevered exterior shading fins) and return deterministic 3D
 * `AnalyticalSurface` entries with `category: "shading"`.
 */
export function extractExteriorShadingSurfaces(model: ModelState): readonly AnalyticalSurface[] {
  const elements = model.elements;
  const allLevels = elementsOfKind(elements, "level");
  const storyLevels = allLevels.filter(isBuildingStoryLevel);
  const lowestStoryZ = (storyLevels.length > 0 ? storyLevels : allLevels).reduce(
    (min, l) => Math.min(min, l.elevationMm),
    allLevels.length > 0 ? Infinity : 0,
  );

  // Collect enclosed building footprint bounds from all spaces and walls.
  const footprintPts: Vec2[] = [];
  for (const sp of elementsOfKind(elements, "space")) {
    for (const o of spaceOutlines(elements, sp)) {
      for (const p of o) footprintPts.push(p);
    }
  }
  for (const w of elementsOfKind(elements, "wall")) {
    const line = hostLineOf(w, elements);
    if (line) {
      footprintPts.push(line.start, line.end);
    }
  }
  if (footprintPts.length < 2) return [];
  const enclosedBox = boxOf(footprintPts);

  // Scan all surface-face elements whose role is "roof" or "structure" (slabs).
  const candidateKinds = surfaceFaceKinds().filter((k) => {
    const role = surfaceFaceRow(k)?.role;
    return role === "roof" || role === "structure";
  });
  const candidates = recordsOfKinds(elements, candidateKinds).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const out: AnalyticalSurface[] = [];
  for (const el of candidates) {
    const row = surfaceFaceRow(el.kind);
    if (!row) continue;
    const fp = row.footprint(el, elements);
    if (!fp || fp.length < 3) continue;
    const ccwFp = normalizeCcwOutline(fp);
    if (ccwFp.length < 3) continue;

    // Must sit strictly above the lowest story floor (ground slabs are not overhead shading).
    const probe = interiorPointOfOutline(ccwFp);
    const probeFace = row.faceAt(el, elements, probe);
    if (!probeFace || probeFace.underside <= lowestStoryZ + 500) continue;

    const fpBox = boxOf(ccwFp);
    const hasOverhang =
      fpBox.minY < enclosedBox.minY - MIN_OVERHANG_MM ||
      fpBox.maxY > enclosedBox.maxY + MIN_OVERHANG_MM ||
      fpBox.minX < enclosedBox.minX - MIN_OVERHANG_MM ||
      fpBox.maxX > enclosedBox.maxX + MIN_OVERHANG_MM;
    if (!hasOverhang) continue;

    // Partition the overhang difference (fp \ enclosedBox) into 4 mutually disjoint strips.
    const strips: ReadonlyArray<{ readonly side: "south" | "north" | "west" | "east"; readonly clips: readonly ((p: Vec2) => number)[] }> = [
      { side: "south", clips: [(p) => enclosedBox.minY - p.y] },
      { side: "north", clips: [(p) => p.y - enclosedBox.maxY] },
      {
        side: "west",
        clips: [(p) => enclosedBox.minX - p.x, (p) => p.y - enclosedBox.minY, (p) => enclosedBox.maxY - p.y],
      },
      {
        side: "east",
        clips: [(p) => p.x - enclosedBox.maxX, (p) => p.y - enclosedBox.minY, (p) => enclosedBox.maxY - p.y],
      },
    ];

    for (const strip of strips) {
      const clipped = clipSimpleToStrip(ccwFp, strip.clips);
      for (let idx = 0; idx < clipped.length; idx++) {
        const poly2 = normalizeCcwOutline(clipped[idx] as readonly Vec2[]);
        if (poly2.length < 3) continue;
        const verts3: Vec3[] = [];
        for (const pt of poly2) {
          const face = row.faceAt(el, elements, pt);
          const z = face ? face.underside : probeFace.underside;
          verts3.push([roundCoord(pt.x), roundCoord(pt.y), roundCoord(z)]);
        }
        const cleaned3 = cleanPoly3(verts3);
        const m = surfaceMetrics(cleaned3);
        if (m.areaM2 < MIN_SHADING_AREA_M2) continue;
        const oriented = m.normal[2] < -1e-6 ? [...cleaned3].reverse() : cleaned3;
        const om = m.normal[2] < -1e-6 ? surfaceMetrics(oriented) : m;
        const id = clipped.length === 1 ? `shading:${el.id}:${strip.side}` : `shading:${el.id}:${strip.side}:${idx}`;
        out.push({
          id,
          category: "shading",
          adjacency: { kind: "outside" },
          verticesMm: oriented,
          normal: om.normal,
          grossAreaM2: om.areaM2,
          netAreaM2: om.areaM2,
          tiltDeg: om.tiltDeg,
          azimuthDeg: om.azimuthDeg,
          sourceElementId: el.id,
          subSurfaces: [],
        });
      }
    }
  }

  return out;
}

// ---------------------------------------------------------------- public entry points & WeakMap cache

interface CachedModelEntry {
  readonly packSet: PackSet;
  readonly result: ModelAnalyticalBoundaries;
}

const modelBoundariesCache = new WeakMap<object, CachedModelEntry>();

function isDefaultOptions(opts?: AnalyticalBoundaryOptions): boolean {
  if (!opts) return true;
  const hasLinked = opts.linked !== undefined && opts.linked.length > 0;
  const hasCatalogue = opts.materialLayerSets !== undefined && opts.materialLayerSets.size > 0;
  return !hasLinked && !hasCatalogue;
}

function lowestBuildingStoryElevation(allLevels: readonly Level[]): number {
  const storyLevels = allLevels.filter(isBuildingStoryLevel);
  const pool = storyLevels.length > 0 ? storyLevels : allLevels;
  if (pool.length === 0) return 0;
  return pool.reduce((min, l) => Math.min(min, l.elevationMm), Infinity);
}

/**
 * Extract 3D analytical boundaries for a single space (`bounded`, `outline`, or `rooms`).
 * Returns `null` when the element is not a space or has no floor geometry.
 */
export function extractSpaceAnalyticalBoundaries(
  model: ModelState,
  spaceId: ElementId,
  opts?: AnalyticalBoundaryOptions,
): SpaceAnalyticalBoundaries | null {
  if (isDefaultOptions(opts)) {
    const cached = modelBoundariesCache.get(model.elements);
    if (cached && cached.packSet === activePackSet()) {
      const hit = cached.result.bySpaceId.get(spaceId);
      // The model-wide read leaves out a room split into sub-rooms: read that one on its own below.
      if (hit || childrenOf(model.elements, spaceId).length === 0) return hit ?? null;
    }
  }
  const el = model.elements[spaceId];
  if (el?.kind !== "space") return null;
  const allLevels = elementsOfKind(model.elements, "level");
  const lowestStoryZ = lowestBuildingStoryElevation(allLevels);
  return extractSpaceBoundariesInternal(model, el, allLevels, lowestStoryZ, opts)?.boundary ?? null;
}

/**
 * Extract 3D analytical boundaries for every geometric space in `model`, plus
 * exterior shading surfaces, vertical void opening links, and model-wide totals.
 * A room split into sub-rooms is represented by its sub-rooms only (`leafSpaces`),
 * so energy models, design-day loads and envelope totals count it once; read the
 * parent on its own with `extractSpaceAnalyticalBoundaries`.
 * Memoized per `model.elements` identity in a `WeakMap` when called with default options.
 */
export function extractModelAnalyticalBoundaries(
  model: ModelState,
  opts?: AnalyticalBoundaryOptions,
): ModelAnalyticalBoundaries {
  const useCache = isDefaultOptions(opts);
  const packSet = activePackSet();
  if (useCache) {
    const cached = modelBoundariesCache.get(model.elements);
    if (cached && cached.packSet === packSet) return cached.result;
  }

  const allLevels = elementsOfKind(model.elements, "level");
  const lowestStoryZ = lowestBuildingStoryElevation(allLevels);
  const rawSpaces = leafSpaces(model.elements);

  const spaces: SpaceAnalyticalBoundaries[] = [];
  const bySpaceId = new Map<ElementId, SpaceAnalyticalBoundaries>();
  const voidLinkByPair = new Map<string, VerticalVoidLink>();
  let volumeM3 = 0;
  let exteriorWallGrossAreaM2 = 0;
  let exteriorWallNetAreaM2 = 0;
  let windowAreaM2 = 0;
  let watertightCount = 0;
  let nonConvexCount = 0;

  for (const sp of rawSpaces) {
    const extracted = extractSpaceBoundariesInternal(model, sp, allLevels, lowestStoryZ, opts);
    if (!extracted) continue;
    const { boundary, voidLinks } = extracted;
    spaces.push(boundary);
    bySpaceId.set(boundary.spaceId, boundary);
    for (const link of voidLinks) {
      const pairKey = `${link.upperSpaceId}::${link.lowerSpaceId}`;
      const existing = voidLinkByPair.get(pairKey);
      if (!existing || link.overlapAreaM2 > existing.overlapAreaM2) {
        voidLinkByPair.set(pairKey, link);
      }
    }
    volumeM3 += boundary.volumeM3;
    exteriorWallGrossAreaM2 += boundary.exteriorWallGrossAreaM2;
    exteriorWallNetAreaM2 += boundary.exteriorWallNetAreaM2;
    windowAreaM2 += boundary.windowAreaM2;
    if (boundary.watertight) watertightCount += 1;
    if (!boundary.isConvex) nonConvexCount += 1;
  }

  const areaRollup = rollupSpaceFloorAreas(spaces);
  const verticalVoidLinks = [...voidLinkByPair.values()].sort((a, b) =>
    a.upperSpaceId < b.upperSpaceId
      ? -1
      : a.upperSpaceId > b.upperSpaceId
        ? 1
        : a.lowerSpaceId < b.lowerSpaceId
          ? -1
          : a.lowerSpaceId > b.lowerSpaceId
            ? 1
            : 0,
  );

  const shadingSurfaces = extractExteriorShadingSurfaces(model);
  const result: ModelAnalyticalBoundaries = {
    spaces,
    bySpaceId,
    shadingSurfaces,
    verticalVoidLinks,
    totals: {
      spaceCount: spaces.length,
      floorAreaM2: areaRollup.floorAreaM2,
      occupiedFloorAreaM2: areaRollup.occupiedFloorAreaM2,
      excludedVoidAreaM2: areaRollup.excludedVoidAreaM2,
      volumeM3,
      exteriorWallGrossAreaM2,
      exteriorWallNetAreaM2,
      windowAreaM2,
      wwr: exteriorWallGrossAreaM2 > 1e-9 ? windowAreaM2 / exteriorWallGrossAreaM2 : 0,
      watertightCount,
      nonConvexCount,
    },
  };

  if (useCache) {
    modelBoundariesCache.set(model.elements, { packSet, result });
  }
  return result;
}
