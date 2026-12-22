import { isReadonlyArray } from "./is-readonly-array";
import { relativeLuminance } from "./materials/luminance";
import { isOpenToStructure } from "./ceilings/read";
import type { Ceiling } from "./ceilings/types";
import { elementTypeOf } from "./elements/types";
import { findLevelByName } from "./levels";
import { parseHexColor, resolveElementMaterial, type MaterialDef } from "./materials";
import { registerRevisionCarry } from "./revision-carry";
import { elementsOfKind } from "./store";
import { openingSillMm, PLAIN_OPENING_TYPES } from "./hosting/rows";
import type { BimElement, Column, Level, ModelState, Opening, Slab, Vec2, Wall } from "./types";

/**
 * Shared, revision-carried 3D spatial occlusion, visibility-culling, and
 * surface-material primitives for cross-domain analysis (photometrics,
 * daylighting, solar shading, egress sightlines, obstruction, site shadows).
 *
 * Key properties:
 * - Discipline-agnostic: operates strictly on building-envelope elements
 *   (walls, openings, columns, slabs, ceilings, roofs, levels) and
 *   `kernel.material` optical fields.
 * - Revision-carried via `registerRevisionCarry`: editing non-envelope
 *   elements (e.g. moving parts, tags, schedules, or spaces) reuses the
 *   cached index in O(1) without rebuilding.
 * - Zero per-ray allocations: flat dense 2D spatial grid (for bounded buildings)
 *   + integer generation stamps + inlined cell traversal.
 * - Exact convex region occlusion culling (`isBoxOccludedFromPoint`): eliminates
 *   sources completely separated by a single solid full-height opaque wall
 *   before firing per-point or per-patch rays, with zero approximation.
 */

const CELL_MM = 2000; // 2 m spatial grid cell (~6.5 ft)
const MAX_DENSE_CELLS = 262_144; // 512 x 512 cells (~1 km x 1 km) before falling back to sparse Map
const EPS = 1e-4;

export interface SpatialWallOpeningCutout {
  readonly s0: number;
  readonly s1: number;
  readonly z0: number;
  readonly z1: number;
  /** Visible light transmittance across the opening (`1.0` = cased opening, `~0.78` = window glass). */
  readonly transmittance: number;
}

export interface SpatialWallOccluder {
  readonly idx: number;
  readonly id: string;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly dx: number;
  readonly dy: number;
  readonly lengthMm: number;
  readonly zMin: number;
  readonly zMax: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  /** Visible light transmittance (`0` = opaque partition/exterior wall, `>0` = glazed curtain wall). */
  readonly transmittance: number;
  readonly openings: readonly SpatialWallOpeningCutout[];
  /** Precomputed fast-path flag: `true` iff completely opaque (`transmittance <= 0.01`) with zero openings. */
  readonly isSolidOpaque: boolean;
}

export interface SpatialColumnOccluder {
  readonly idx: number;
  readonly id: string;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly zMin: number;
  readonly zMax: number;
}

export interface SpatialSlabOccluder {
  readonly id: string;
  readonly zBottom: number;
  readonly zTop: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly outline: readonly Vec2[];
  readonly holes: readonly (readonly Vec2[])[];
  /** True for ceiling assemblies (checked when `includeCeilings` is true, e.g. sky/daylight rays). */
  readonly isCeiling?: boolean;
}

export interface SpatialRayOptions {
  /** Include ceiling planes as occluders (default `false` for interior point rays; `true` for sky/daylight rays). */
  readonly includeCeilings?: boolean;
}

export interface SpatialOcclusionIndex {
  readonly walls: readonly SpatialWallOccluder[];
  readonly columns: readonly SpatialColumnOccluder[];
  readonly slabs: readonly SpatialSlabOccluder[];
  /**
   * Compute cumulative visible transmittance in `[0, 1]` along segment `A -> B`
   * across slabs/ceilings/roofs, walls (respecting opening cutouts and glazing
   * transmittance), and columns.
   */
  rayTransmittance(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    options?: SpatialRayOptions,
  ): number;
  /** Convenience boolean check: `rayTransmittance(...) <= 0.01`. */
  isOccluded(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    options?: SpatialRayOptions,
  ): boolean;
  /** True when point `(x, y, z)` lies strictly inside a column AABB. */
  isPointInsideColumn(x: number, y: number, z: number): boolean;
  /**
   * Exact, lossless visibility cull: returns `true` only when a single solid
   * opaque full-height wall (zero openings, `transmittance <= 0.01`, vertical
   * span covering `[min(zLo, pz), max(zHi, pz)]`) strictly intersects all 4
   * 2D rays from `(px, py)` to the corners of `[minX, maxX] x [minY, maxY]`.
   *
   * By projective convexity, when this returns `true`, EVERY point inside the
   * 3D box `[minX, maxX] x [minY, maxY] x [zLo, zHi]` is mathematically
   * guaranteed to have `rayTransmittance === 0` to `(px, py, pz)`.
   */
  isBoxOccludedFromPoint(
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    zLo: number,
    zHi: number,
    px: number,
    py: number,
    pz: number,
  ): boolean;
}

// ---------------------------------------------------------------------------
// Shared optical material & 2D/3D geometry primitives
// ---------------------------------------------------------------------------

/**
 * Convert a `#rrggbb` sRGB hex color to physical Light Reflectance Value (LRV)
 * in linear luminance space (`0.2126 R + 0.7152 G + 0.0722 B`), clamped to
 * physical surface reflectance bounds `[0.04, 0.92]`.
 */
export function hexColorToLrv(hex: string | undefined | null, fallback = 0.5): number {
  if (!hex || typeof hex !== "string") return fallback;
  const rgb = parseHexColor(hex);
  if (rgb === null) return fallback;
  const lrv = relativeLuminance(rgb);
  return Math.max(0.04, Math.min(0.92, Number(lrv.toFixed(4))));
}

/** True when a `MaterialDef` represents transparent or translucent glazing. */
export function isGlazingMaterial(mat: MaterialDef | null | undefined): boolean {
  if (!mat) return false;
  if (mat.category === "glazing" || mat.pattern === "glass") return true;
  if (typeof mat.opacity === "number" && mat.opacity < 0.88) return true;
  // A display colour's name says nothing of what the surface is ("Glass wool board").
  return !mat.displayColorOnly && /\b(glass|glazing|storefront|curtain)\b/i.test(`${mat.id} ${mat.name}`);
}

/** Whether a material says how its surface reflects light: not when its colour is for display only and no `reflectance` is stated. */
export function materialStatesSurface(mat: MaterialDef | null | undefined): mat is MaterialDef {
  return !!mat && (mat.displayColorOnly !== true || mat.reflectance !== undefined);
}

/**
 * Visible light transmittance `T_vis` in `[0, 1]` for a material.
 * Prefers explicit `kernel.material` `visibleTransmittance`, falling back to
 * glazing category/opacity heuristics (`0` for opaque materials).
 */
export function materialVisibleTransmittance(mat: MaterialDef | null | undefined): number {
  if (!mat) return 0;
  if (typeof mat.visibleTransmittance === "number" && Number.isFinite(mat.visibleTransmittance)) {
    return Math.max(0, Math.min(1, Number(mat.visibleTransmittance.toFixed(3))));
  }
  if (!isGlazingMaterial(mat)) return 0;
  if (mat.displayColorOnly && typeof mat.opacity === "number") return Math.max(0, Math.min(1, Number((1 - mat.opacity).toFixed(3))));
  const idLower = `${mat.id} ${mat.name}`.toLowerCase();
  if (/low[-_\s]?e|curtain/.test(idLower)) return 0.68;
  if (/frost|translucent|etched|spandrel/.test(idLower)) return 0.42;
  if (/clear/.test(idLower)) return 0.82;
  if (typeof mat.opacity === "number" && Number.isFinite(mat.opacity)) {
    return Math.max(0.25, Math.min(0.85, Number((1 - mat.opacity * 0.72).toFixed(3))));
  }
  return 0.72;
}

/**
 * Diffuse interior surface reflectance (`0.04 .. 0.92`) derived from a material's
 * explicit `kernel.material` `reflectance` (LRV) when authored, otherwise from its
 * library color, metalness, and glazing transmittance.
 */
export function materialDiffuseReflectance(mat: MaterialDef | null | undefined, fallback: number): number {
  if (!mat) return fallback;
  if (typeof mat.reflectance === "number" && Number.isFinite(mat.reflectance)) {
    return Math.max(0.04, Math.min(0.92, Number(mat.reflectance.toFixed(3))));
  }
  if (isGlazingMaterial(mat)) return 0.1;
  if (!materialStatesSurface(mat)) return fallback;
  const base = hexColorToLrv(mat.color, fallback);
  const metalFactor = typeof mat.metalness === "number" ? 1 - 0.25 * Math.max(0, Math.min(1, mat.metalness)) : 1;
  return Math.max(0.04, Math.min(0.92, Number((base * metalFactor).toFixed(3))));
}

/** Zero-allocation 2D ray-casting point-in-polygon test. */
export function pointInPolygon2D(px: number, py: number, poly: readonly Vec2[]): boolean {
  const n = poly.length;
  if (n < 3) return false;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i]!.x;
    const yi = poly[i]!.y;
    const xj = poly[j]!.x;
    const yj = poly[j]!.y;
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/** Exact 3D ray-segment `A -> A + R` vs AABB slab intersection test on `(EPS, 1 - EPS)`. */
export function rayIntersectsAabb(
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number,
  ax: number,
  ay: number,
  az: number,
  rx: number,
  ry: number,
  rz: number,
): boolean {
  let tMin = EPS;
  let tMax = 1 - EPS;

  if (Math.abs(rx) < 1e-9) {
    if (ax < minX || ax > maxX) return false;
  } else {
    let tx1 = (minX - ax) / rx;
    let tx2 = (maxX - ax) / rx;
    if (tx1 > tx2) {
      const tmp = tx1;
      tx1 = tx2;
      tx2 = tmp;
    }
    if (tx1 > tMin) tMin = tx1;
    if (tx2 < tMax) tMax = tx2;
    if (tMin > tMax) return false;
  }

  if (Math.abs(ry) < 1e-9) {
    if (ay < minY || ay > maxY) return false;
  } else {
    let ty1 = (minY - ay) / ry;
    let ty2 = (maxY - ay) / ry;
    if (ty1 > ty2) {
      const tmp = ty1;
      ty1 = ty2;
      ty2 = tmp;
    }
    if (ty1 > tMin) tMin = ty1;
    if (ty2 < tMax) tMax = ty2;
    if (tMin > tMax) return false;
  }

  if (Math.abs(rz) < 1e-9) {
    if (az < minZ || az > maxZ) return false;
  } else {
    let tz1 = (minZ - az) / rz;
    let tz2 = (maxZ - az) / rz;
    if (tz1 > tz2) {
      const tmp = tz1;
      tz1 = tz2;
      tz2 = tmp;
    }
    if (tz1 > tMin) tMin = tz1;
    if (tz2 < tMax) tMax = tz2;
    if (tMin > tMax) return false;
  }

  return tMax >= tMin;
}

// ---------------------------------------------------------------------------
// Internal helpers & dense/sparse 2D spatial grid
// ---------------------------------------------------------------------------

function cellCoord(mm: number): number {
  return Math.floor(mm / CELL_MM);
}

function sparseCellKey(cx: number, cy: number): number {
  return (cx + 10_000) * 20_001 + (cy + 10_000);
}

interface Grid2D<T> {
  readonly empty: boolean;
  readonly dense: (T[] | undefined)[] | null;
  readonly sparse: Map<number, T[]> | null;
  readonly minCx: number;
  readonly maxCx: number;
  readonly minCy: number;
  readonly maxCy: number;
  readonly height: number;
}

function buildGrid2D<T>(
  items: readonly T[],
  minXOf: (item: T) => number,
  maxXOf: (item: T) => number,
  minYOf: (item: T) => number,
  maxYOf: (item: T) => number,
): Grid2D<T> {
  if (items.length === 0) {
    return { empty: true, dense: null, sparse: null, minCx: 0, maxCx: -1, minCy: 0, maxCy: -1, height: 0 };
  }
  let minCx = Infinity;
  let maxCx = -Infinity;
  let minCy = Infinity;
  let maxCy = -Infinity;
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    const cx0 = cellCoord(minXOf(it));
    const cx1 = cellCoord(maxXOf(it));
    const cy0 = cellCoord(minYOf(it));
    const cy1 = cellCoord(maxYOf(it));
    if (cx0 < minCx) minCx = cx0;
    if (cx1 > maxCx) maxCx = cx1;
    if (cy0 < minCy) minCy = cy0;
    if (cy1 > maxCy) maxCy = cy1;
  }
  const width = maxCx - minCx + 1;
  const height = maxCy - minCy + 1;
  if (width > 0 && height > 0 && width * height <= MAX_DENSE_CELLS) {
    const dense = new Array<T[] | undefined>(width * height);
    for (let i = 0; i < items.length; i++) {
      const it = items[i]!;
      const cx0 = cellCoord(minXOf(it));
      const cx1 = cellCoord(maxXOf(it));
      const cy0 = cellCoord(minYOf(it));
      const cy1 = cellCoord(maxYOf(it));
      for (let cx = cx0; cx <= cx1; cx++) {
        const rowOff = (cx - minCx) * height;
        for (let cy = cy0; cy <= cy1; cy++) {
          const idx = rowOff + (cy - minCy);
          let bucket = dense[idx];
          if (!bucket) {
            bucket = [];
            dense[idx] = bucket;
          }
          bucket.push(it);
        }
      }
    }
    return { empty: false, dense, sparse: null, minCx, maxCx, minCy, maxCy, height };
  }

  const sparse = new Map<number, T[]>();
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    const cx0 = cellCoord(minXOf(it));
    const cx1 = cellCoord(maxXOf(it));
    const cy0 = cellCoord(minYOf(it));
    const cy1 = cellCoord(maxYOf(it));
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        const key = sparseCellKey(cx, cy);
        let bucket = sparse.get(key);
        if (!bucket) {
          bucket = [];
          sparse.set(key, bucket);
        }
        bucket.push(it);
      }
    }
  }
  return { empty: false, dense: null, sparse, minCx, maxCx, minCy, maxCy, height };
}

function gridBucket<T>(grid: Grid2D<T>, cx: number, cy: number): T[] | undefined {
  if (grid.empty) return undefined;
  if (grid.dense !== null) {
    if (cx < grid.minCx || cx > grid.maxCx || cy < grid.minCy || cy > grid.maxCy) return undefined;
    return grid.dense[(cx - grid.minCx) * grid.height + (cy - grid.minCy)];
  }
  return grid.sparse!.get(sparseCellKey(cx, cy));
}

function levelElevationMap(elements: Readonly<Record<string, BimElement>>): {
  readonly byId: ReadonlyMap<string, number>;
  readonly sorted: readonly Level[];
} {
  const byId = new Map<string, number>();
  const sorted: Level[] = [];
  for (const level of elementsOfKind(elements, "level")) {
    byId.set(level.id, level.elevationMm);
    sorted.push(level);
  }
  sorted.sort((a, b) => a.elevationMm - b.elevationMm);
  return { byId, sorted };
}

function resolveElementBaseZ(
  el: BimElement,
  levels: ReadonlyMap<string, number>,
  sortedLevels: readonly Level[],
): number {
  if ("placement" in el && el.placement && "levelId" in el.placement) {
    const base = levels.get(el.placement.levelId) ?? 0;
    const offset =
      "startOffsetMm" in el.placement
        ? el.placement.startOffsetMm
        : "offsetMm" in el.placement
          ? el.placement.offsetMm
          : 0;
    return base + offset;
  }
  const levelName = el.partition?.level;
  if (levelName) {
    const lvl = findLevelByName(sortedLevels, levelName);
    if (lvl) return lvl.elevationMm;
  }
  return 0;
}

function readSuffixedValue(
  values: Readonly<Record<string, unknown>> | undefined,
  suffix: string,
): unknown {
  if (!values) return undefined;
  if (suffix in values) return values[suffix];
  const dotSuffix = `.${suffix}`;
  for (const k of Object.keys(values)) {
    if (k.endsWith(dotSuffix)) return values[k];
  }
  return undefined;
}

function wallVisibleTransmittance(model: Pick<ModelState, "elements">, wall: Wall): number {
  const mat = resolveElementMaterial(model, wall);
  if (mat) {
    const t = materialVisibleTransmittance(mat);
    if (t > 0) return t;
    if (isGlazingMaterial(mat)) return 0.68;
  }
  const wt = wall.wallType.toLowerCase();
  if (/\b(curtain|storefront)\b/.test(wt)) return 0.68;
  if (/\b(glass|glazed|window\s*wall)\b/.test(wt)) return 0.78;
  const wallFn =
    readSuffixedValue(wall.values, "wall_function") ??
    readSuffixedValue(elementTypeOf(model.elements, wall)?.values, "wall_function");
  if (typeof wallFn === "string" && wallFn.toUpperCase() === "CURTAIN") return 0.68;
  return 0;
}

function openingVisibleTransmittance(model: Pick<ModelState, "elements">, opening: Opening): number {
  const t = String(opening.openingType).toLowerCase();
  if (PLAIN_OPENING_TYPES.includes(t)) return 1.0;
  if (t === "window" || t === "skylight") {
    const mat = resolveElementMaterial(model, opening);
    const mt = materialVisibleTransmittance(mat);
    return mt > 0 ? mt : 0.78;
  }
  const mat = resolveElementMaterial(model, opening);
  if (mat && isGlazingMaterial(mat)) return materialVisibleTransmittance(mat) || 0.72;
  return 0;
}

function wallRayTransmission(
  w: SpatialWallOccluder,
  ax: number,
  ay: number,
  az: number,
  rx: number,
  ry: number,
  rz: number,
): number {
  const denom = rx * w.dy - ry * w.dx;
  if (Math.abs(denom) < 1e-9) return 1;
  const qx = w.x0 - ax;
  const qy = w.y0 - ay;
  const t = (qx * w.dy - qy * w.dx) / denom;
  if (t <= EPS || t >= 1 - EPS) return 1;
  const u = (qx * ry - qy * rx) / denom;
  if (u < -EPS || u > 1 + EPS) return 1;

  const hitZ = az + t * rz;
  if (hitZ < w.zMin || hitZ > w.zMax) return 1;

  if (w.openings.length > 0) {
    const s = u * w.lengthMm;
    for (let i = 0; i < w.openings.length; i++) {
      const op = w.openings[i]!;
      if (s >= op.s0 && s <= op.s1 && hitZ >= op.z0 && hitZ <= op.z1) {
        return op.transmittance;
      }
    }
  }
  return w.transmittance;
}

/** True iff 2D segment `(px, py) -> (qx, qy)` strictly intersects wall segment `w` (between endpoints). */
function segmentStrictlyHitsWall2D(
  w: SpatialWallOccluder,
  px: number,
  py: number,
  qx: number,
  qy: number,
): boolean {
  const rx = qx - px;
  const ry = qy - py;
  const denom = rx * w.dy - ry * w.dx;
  if (Math.abs(denom) < 1e-9) return false;
  const ox = w.x0 - px;
  const oy = w.y0 - py;
  const t = (ox * w.dy - oy * w.dx) / denom;
  if (t <= EPS || t >= 1 - EPS) return false;
  const u = (ox * ry - oy * rx) / denom;
  return u >= 0 && u <= 1;
}

// ---------------------------------------------------------------------------
// Spatial Occlusion Index (revision-carried)
// ---------------------------------------------------------------------------

type Elements = ModelState["elements"];

const SPATIAL_OCCLUSION_CACHE = new WeakMap<Elements, SpatialOcclusionIndex>();

function affectsSpatialOcclusion(el: BimElement | undefined): boolean {
  if (!el) return false;
  const k = el.kind as string;
  return (
    k === "wall" ||
    k === "opening" ||
    k === "column" ||
    k === "slab" ||
    k === "ceiling" ||
    k === "level" ||
    k === "element_type" ||
    k === "part_type" ||
    k.endsWith(".roof")
  );
}

registerRevisionCarry("spatial.occlusion", (from, to, changedIds) => {
  const prev = SPATIAL_OCCLUSION_CACHE.get(from);
  if (!prev) return;
  for (let i = 0; i < changedIds.length; i++) {
    const id = changedIds[i]!;
    if (affectsSpatialOcclusion(from[id]) || affectsSpatialOcclusion(to[id])) {
      return;
    }
  }
  SPATIAL_OCCLUSION_CACHE.set(to, prev);
});

function buildSpatialOcclusionIndex(model: Pick<ModelState, "elements">): SpatialOcclusionIndex {
  const elements = model.elements;
  const { byId: levels, sorted: sortedLevels } = levelElevationMap(elements);

  // 1. Transparent/glazed openings grouped by host wall
  const openingsByWall = new Map<string, SpatialWallOpeningCutout[]>();
  for (const op of elementsOfKind(elements, "opening")) {
    const transmittance = openingVisibleTransmittance(model, op);
    if (transmittance <= 0) continue;
    const host = elements[op.hostId];
    if (!host || host.kind !== "wall") continue;
    const baseZ = resolveElementBaseZ(host, levels, sortedLevels);
    // The one sill every reader shares (instance, else type, else the default): the hole, 3D and energy read it too.
    const sillMm = openingSillMm(op, elements);
    const halfW = op.width * 0.5;
    const cutout: SpatialWallOpeningCutout = {
      s0: op.offset - halfW,
      s1: op.offset + halfW,
      z0: baseZ + sillMm,
      z1: baseZ + sillMm + op.height,
      transmittance,
    };
    const list = openingsByWall.get(host.id);
    if (list) list.push(cutout);
    else openingsByWall.set(host.id, [cutout]);
  }

  // 2. Walls
  const walls: SpatialWallOccluder[] = [];
  for (const wall of elementsOfKind(elements, "wall")) {
    const dx = wall.end.x - wall.start.x;
    const dy = wall.end.y - wall.start.y;
    const lengthMm = Math.hypot(dx, dy);
    if (lengthMm < 1) continue;
    const zMin = resolveElementBaseZ(wall, levels, sortedLevels);
    const zMax = zMin + Math.max(100, wall.height);
    const transmittance = wallVisibleTransmittance(model, wall);
    const openings = openingsByWall.get(wall.id) ?? [];
    walls.push({
      idx: walls.length,
      id: wall.id,
      x0: wall.start.x,
      y0: wall.start.y,
      x1: wall.end.x,
      y1: wall.end.y,
      dx,
      dy,
      lengthMm,
      zMin,
      zMax,
      minX: Math.min(wall.start.x, wall.end.x),
      maxX: Math.max(wall.start.x, wall.end.x),
      minY: Math.min(wall.start.y, wall.end.y),
      maxY: Math.max(wall.start.y, wall.end.y),
      transmittance,
      openings,
      isSolidOpaque: transmittance <= 0.01 && openings.length === 0,
    });
  }
  const wallGrid = buildGrid2D(
    walls,
    (w) => w.minX,
    (w) => w.maxX,
    (w) => w.minY,
    (w) => w.maxY,
  );

  // 3. Structural columns
  const columns: SpatialColumnOccluder[] = [];
  for (const col of elementsOfKind(elements, "column") as Iterable<Column>) {
    const zMin = resolveElementBaseZ(col, levels, sortedLevels);
    let zMax = zMin + 4000;
    if (col.placement && col.placement.kind === "line" && col.placement.topLevelId) {
      const topBase = levels.get(col.placement.topLevelId);
      if (topBase !== undefined) zMax = topBase + (col.placement.topOffsetMm ?? 0);
    } else {
      const nextLvl = sortedLevels.find((l) => l.elevationMm > zMin + 500);
      if (nextLvl) zMax = nextLvl.elevationMm;
    }
    const hw = Math.max(50, col.size.x * 0.5);
    const hd = Math.max(50, col.size.y * 0.5);
    columns.push({
      idx: columns.length,
      id: col.id,
      minX: col.position.x - hw,
      maxX: col.position.x + hw,
      minY: col.position.y - hd,
      maxY: col.position.y + hd,
      zMin,
      zMax,
    });
  }
  const colGrid = buildGrid2D(
    columns,
    (c) => c.minX,
    (c) => c.maxX,
    (c) => c.minY,
    (c) => c.maxY,
  );

  // 4. Floor slabs, ceilings, and roofs
  const slabs: SpatialSlabOccluder[] = [];
  for (const slab of elementsOfKind(elements, "slab") as Iterable<Slab>) {
    if (slab.outline.length < 3) continue;
    if (slab.partition?.discipline === "civil") continue;
    if (slab.id.startsWith("site-slab-") || (typeof slab.typeId === "string" && slab.typeId.startsWith("type-slab-civil"))) continue;
    const zTop = resolveElementBaseZ(slab, levels, sortedLevels);
    const zBottom = zTop - Math.max(50, slab.thickness);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < slab.outline.length; i++) {
      const p = slab.outline[i]!;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const holes: readonly (readonly Vec2[])[] =
      slab.placement && slab.placement.kind === "area" && slab.placement.holes ? slab.placement.holes : [];
    slabs.push({ id: slab.id, zBottom, zTop, minX, maxX, minY, maxY, outline: slab.outline, holes });
  }
  for (const ceil of elementsOfKind(elements, "ceiling") as Iterable<Ceiling>) {
    if (ceil.outline.length < 3 || isOpenToStructure(ceil)) continue;
    const baseZ = levels.get(ceil.levelId) ?? 0;
    const zBottom = baseZ + ceil.heightMm;
    const zTop = zBottom + 40;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < ceil.outline.length; i++) {
      const p = ceil.outline[i]!;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    slabs.push({
      id: ceil.id,
      zBottom,
      zTop,
      minX,
      maxX,
      minY,
      maxY,
      outline: ceil.outline,
      holes: ceil.holes ?? [],
      isCeiling: true,
    });
  }
  for (const el of Object.values(elements)) {
    const raw = el as unknown as {
      kind?: string;
      id?: string;
      levelId?: string;
      outline?: readonly Vec2[];
      thicknessMm?: number;
      baseOffsetMm?: number;
      slope?: { directionDeg: number; rise: number };
    };
    if (typeof raw.kind !== "string" || !raw.kind.endsWith(".roof") || !isReadonlyArray(raw.outline) || raw.outline.length < 3) continue;
    const baseZ = (raw.levelId ? levels.get(raw.levelId) : undefined) ?? resolveElementBaseZ(el, levels, sortedLevels);
    const zBase = baseZ + (typeof raw.baseOffsetMm === "number" ? raw.baseOffsetMm : 0);
    const thick = typeof raw.thicknessMm === "number" && raw.thicknessMm > 10 ? raw.thicknessMm : 200;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < raw.outline.length; i++) {
      const p = raw.outline[i]!;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const spanMm = Math.max(maxX - minX, maxY - minY);
    const riseExtra = raw.slope && Number.isFinite(raw.slope.rise) ? Math.abs(raw.slope.rise) * spanMm * 0.35 : 0;
    slabs.push({
      id: raw.id ?? el.id,
      zBottom: zBase - thick,
      zTop: zBase + riseExtra + thick,
      minX,
      maxX,
      minY,
      maxY,
      outline: raw.outline,
      holes: [],
    });
  }

  const wallStamp = new Uint32Array(walls.length);
  const colStamp = new Uint32Array(columns.length);
  let queryStamp = 0;

  function nextStamp(): number {
    queryStamp = (queryStamp + 1) >>> 0;
    if (queryStamp === 0) {
      wallStamp.fill(0);
      colStamp.fill(0);
      queryStamp = 1;
    }
    return queryStamp;
  }

  // Zero-allocation hoisted cell evaluator (avoids creating a closure per ray call)
  function evalCell(
    cx: number,
    cy: number,
    stamp: number,
    ax: number,
    ay: number,
    az: number,
    rx: number,
    ry: number,
    rz: number,
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    zLo: number,
    zHi: number,
    transmission: number,
  ): number {
    if (!wallGrid.empty) {
      const wBucket = gridBucket(wallGrid, cx, cy);
      if (wBucket) {
        for (let i = 0; i < wBucket.length; i++) {
          const w = wBucket[i]!;
          if (wallStamp[w.idx] === stamp) continue;
          wallStamp[w.idx] = stamp;
          if (w.maxX < minX || w.minX > maxX || w.maxY < minY || w.minY > maxY) continue;
          if (w.zMax < zLo || w.zMin > zHi) continue;
          const wt = wallRayTransmission(w, ax, ay, az, rx, ry, rz);
          if (wt <= 0.01) return 0;
          if (wt < 1) {
            transmission *= wt;
            if (transmission <= 0.01) return 0;
          }
        }
      }
    }
    if (!colGrid.empty) {
      const cBucket = gridBucket(colGrid, cx, cy);
      if (cBucket) {
        for (let i = 0; i < cBucket.length; i++) {
          const c = cBucket[i]!;
          if (colStamp[c.idx] === stamp) continue;
          colStamp[c.idx] = stamp;
          if (c.maxX < minX || c.minX > maxX || c.maxY < minY || c.minY > maxY) continue;
          if (c.zMax < zLo || c.zMin > zHi) continue;
          if (rayIntersectsAabb(c.minX, c.maxX, c.minY, c.maxY, c.zMin, c.zMax, ax, ay, az, rx, ry, rz)) {
            return 0;
          }
        }
      }
    }
    return transmission;
  }

  function rayTransmittance(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    options?: SpatialRayOptions,
  ): number {
    const rx = bx - ax;
    const ry = by - ay;
    const rz = bz - az;
    const minX = ax < bx ? ax : bx;
    const maxX = ax > bx ? ax : bx;
    const minY = ay < by ? ay : by;
    const maxY = ay > by ? ay : by;
    const zLo = az < bz ? az : bz;
    const zHi = az > bz ? az : bz;

    // 1. Intervening floor/roof slabs (and ceilings when `includeCeilings` is true)
    if (slabs.length > 0 && Math.abs(rz) > 1) {
      const includeCeilings = options?.includeCeilings ?? false;
      for (let si = 0; si < slabs.length; si++) {
        const s = slabs[si]!;
        if (s.isCeiling && !includeCeilings) continue;
        if (s.zTop <= zLo + 20 || s.zBottom >= zHi - 20) continue;
        const zMid = (s.zBottom + s.zTop) * 0.5;
        const t = (zMid - az) / rz;
        if (t <= EPS || t >= 1 - EPS) continue;
        const hx = ax + t * rx;
        const hy = ay + t * ry;
        if (hx < s.minX || hx > s.maxX || hy < s.minY || hy > s.maxY) continue;
        if (!pointInPolygon2D(hx, hy, s.outline)) continue;
        let inHole = false;
        for (let hi = 0; hi < s.holes.length; hi++) {
          if (pointInPolygon2D(hx, hy, s.holes[hi]!)) {
            inHole = true;
            break;
          }
        }
        if (!inHole) return 0;
      }
    }

    if (wallGrid.empty && colGrid.empty) return 1;

    const stamp = nextStamp();
    let transmission = 1;
    const startCx = cellCoord(ax);
    const startCy = cellCoord(ay);
    const endCx = cellCoord(bx);
    const endCy = cellCoord(by);
    const spanX = Math.abs(endCx - startCx);
    const spanY = Math.abs(endCy - startCy);

    if (spanX <= 1 && spanY <= 1) {
      const cx0 = startCx < endCx ? startCx : endCx;
      const cx1 = startCx > endCx ? startCx : endCx;
      const cy0 = startCy < endCy ? startCy : endCy;
      const cy1 = startCy > endCy ? startCy : endCy;
      for (let cx = cx0; cx <= cx1; cx++) {
        for (let cy = cy0; cy <= cy1; cy++) {
          transmission = evalCell(cx, cy, stamp, ax, ay, az, rx, ry, rz, minX, maxX, minY, maxY, zLo, zHi, transmission);
          if (transmission <= 0.01) return 0;
        }
      }
      return transmission;
    }

    // 2D Amanatides-Woo DDA grid traversal (O(L) cells)
    let cx = startCx;
    let cy = startCy;
    const stepX = rx >= 0 ? 1 : -1;
    const stepY = ry >= 0 ? 1 : -1;
    const absRx = Math.abs(rx);
    const absRy = Math.abs(ry);
    const tDeltaX = absRx > 1e-6 ? CELL_MM / absRx : Infinity;
    const tDeltaY = absRy > 1e-6 ? CELL_MM / absRy : Infinity;
    let tMaxX = absRx > 1e-6 ? ((rx > 0 ? (cx + 1) * CELL_MM : cx * CELL_MM) - ax) / rx : Infinity;
    let tMaxY = absRy > 1e-6 ? ((ry > 0 ? (cy + 1) * CELL_MM : cy * CELL_MM) - ay) / ry : Infinity;
    const maxSteps = spanX + spanY + 3;
    for (let step = 0; step < maxSteps; step++) {
      transmission = evalCell(cx, cy, stamp, ax, ay, az, rx, ry, rz, minX, maxX, minY, maxY, zLo, zHi, transmission);
      if (transmission <= 0.01) return 0;
      if (cx === endCx && cy === endCy) break;
      if (tMaxX < tMaxY) {
        if (tMaxX > 1 + EPS) break;
        tMaxX += tDeltaX;
        cx += stepX;
      } else {
        if (tMaxY > 1 + EPS) break;
        tMaxY += tDeltaY;
        cy += stepY;
      }
    }
    return transmission;
  }

  function isOccluded(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    options?: SpatialRayOptions,
  ): boolean {
    return rayTransmittance(ax, ay, az, bx, by, bz, options) <= 0.01;
  }

  function isPointInsideColumn(x: number, y: number, z: number): boolean {
    if (colGrid.empty) return false;
    const cBucket = gridBucket(colGrid, cellCoord(x), cellCoord(y));
    if (!cBucket) return false;
    for (let i = 0; i < cBucket.length; i++) {
      const c = cBucket[i]!;
      if (x >= c.minX && x <= c.maxX && y >= c.minY && y <= c.maxY && z >= c.zMin && z <= c.zMax) return true;
    }
    return false;
  }

  function checkBoxBlockedInCell(
    cx: number,
    cy: number,
    stamp: number,
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    fullZLo: number,
    fullZHi: number,
    px: number,
    py: number,
    midX: number,
    midY: number,
  ): boolean {
    const wBucket = gridBucket(wallGrid, cx, cy);
    if (!wBucket) return false;
    for (let i = 0; i < wBucket.length; i++) {
      const w = wBucket[i]!;
      if (wallStamp[w.idx] === stamp) continue;
      wallStamp[w.idx] = stamp;
      if (!w.isSolidOpaque) continue;
      // Wall must span the entire vertical envelope from source to region so every interpolated hitZ is inside [zMin, zMax].
      if (w.zMin > fullZLo || w.zMax < fullZHi) continue;
      if (!segmentStrictlyHitsWall2D(w, px, py, midX, midY)) continue;
      // Convexity theorem: if all 4 corners of the region AABB are strictly blocked by this same solid wall segment,
      // then every point inside the AABB is mathematically guaranteed 100% occluded from (px, py, pz).
      if (
        segmentStrictlyHitsWall2D(w, px, py, minX, minY) &&
        segmentStrictlyHitsWall2D(w, px, py, maxX, minY) &&
        segmentStrictlyHitsWall2D(w, px, py, maxX, maxY) &&
        segmentStrictlyHitsWall2D(w, px, py, minX, maxY)
      ) {
        return true;
      }
    }
    return false;
  }

  function isBoxOccludedFromPoint(
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    zLo: number,
    zHi: number,
    px: number,
    py: number,
    pz: number,
  ): boolean {
    if (wallGrid.empty) return false;
    // Source inside the 2D box cannot be separated by a wall outside the box
    if (px >= minX && px <= maxX && py >= minY && py <= maxY) return false;

    const fullZLo = Math.min(zLo, pz);
    const fullZHi = Math.max(zHi, pz);
    const midX = (minX + maxX) * 0.5;
    const midY = (minY + maxY) * 0.5;
    const rx = midX - px;
    const ry = midY - py;

    const stamp = nextStamp();
    const startCx = cellCoord(px);
    const startCy = cellCoord(py);
    const endCx = cellCoord(midX);
    const endCy = cellCoord(midY);
    const spanX = Math.abs(endCx - startCx);
    const spanY = Math.abs(endCy - startCy);

    if (spanX <= 1 && spanY <= 1) {
      const cx0 = startCx < endCx ? startCx : endCx;
      const cx1 = startCx > endCx ? startCx : endCx;
      const cy0 = startCy < endCy ? startCy : endCy;
      const cy1 = startCy > endCy ? startCy : endCy;
      for (let cx = cx0; cx <= cx1; cx++) {
        for (let cy = cy0; cy <= cy1; cy++) {
          if (checkBoxBlockedInCell(cx, cy, stamp, minX, maxX, minY, maxY, fullZLo, fullZHi, px, py, midX, midY)) {
            return true;
          }
        }
      }
      return false;
    }

    let cx = startCx;
    let cy = startCy;
    const stepX = rx >= 0 ? 1 : -1;
    const stepY = ry >= 0 ? 1 : -1;
    const absRx = Math.abs(rx);
    const absRy = Math.abs(ry);
    const tDeltaX = absRx > 1e-6 ? CELL_MM / absRx : Infinity;
    const tDeltaY = absRy > 1e-6 ? CELL_MM / absRy : Infinity;
    let tMaxX = absRx > 1e-6 ? ((rx > 0 ? (cx + 1) * CELL_MM : cx * CELL_MM) - px) / rx : Infinity;
    let tMaxY = absRy > 1e-6 ? ((ry > 0 ? (cy + 1) * CELL_MM : cy * CELL_MM) - py) / ry : Infinity;
    const maxSteps = spanX + spanY + 3;
    for (let step = 0; step < maxSteps; step++) {
      if (checkBoxBlockedInCell(cx, cy, stamp, minX, maxX, minY, maxY, fullZLo, fullZHi, px, py, midX, midY)) {
        return true;
      }
      if (cx === endCx && cy === endCy) break;
      if (tMaxX < tMaxY) {
        if (tMaxX > 1 + EPS) break;
        tMaxX += tDeltaX;
        cx += stepX;
      } else {
        if (tMaxY > 1 + EPS) break;
        tMaxY += tDeltaY;
        cy += stepY;
      }
    }
    return false;
  }

  return {
    walls,
    columns,
    slabs,
    rayTransmittance,
    isOccluded,
    isPointInsideColumn,
    isBoxOccludedFromPoint,
  };
}

/**
 * Retrieve (or build once and revision-carry) the 3D spatial occlusion
 * and visibility-culling index for `model`.
 */
export function spatialOcclusionOf(model: Pick<ModelState, "elements">): SpatialOcclusionIndex {
  const cached = SPATIAL_OCCLUSION_CACHE.get(model.elements);
  if (cached) return cached;
  const built = buildSpatialOcclusionIndex(model);
  SPATIAL_OCCLUSION_CACHE.set(model.elements, built);
  return built;
}

// ---------------------------------------------------------------------------
// Revision-carried Spatial Surface Index (for O(local) room material lookup)
// ---------------------------------------------------------------------------

export interface IndexedSurfaceSlab {
  readonly id: string;
  readonly zTop: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly outline: readonly Vec2[];
  readonly material: MaterialDef | null;
}

export interface IndexedSurfaceCeiling {
  readonly id: string;
  readonly levelId: string;
  readonly z: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly outline: readonly Vec2[];
  readonly material: MaterialDef | null;
}

export interface IndexedSurfaceWall {
  readonly idx: number;
  readonly id: string;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly lengthMm: number;
  readonly zMin: number;
  readonly zMax: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly material: MaterialDef | null;
  readonly isGlazed: boolean;
}

export interface SpatialSurfaceIndex {
  readonly slabs: readonly IndexedSurfaceSlab[];
  readonly ceilings: readonly IndexedSurfaceCeiling[];
  readonly walls: readonly IndexedSurfaceWall[];
  /** Query walls whose bounding box overlaps `[minX, maxX] x [minY, maxY]` in O(local cells). */
  queryWallsInBox(minX: number, maxX: number, minY: number, maxY: number): readonly IndexedSurfaceWall[];
}

const SPATIAL_SURFACE_CACHE = new WeakMap<Elements, SpatialSurfaceIndex>();

function affectsSpatialSurfaces(el: BimElement | undefined): boolean {
  if (!el) return false;
  const k = el.kind as string;
  return (
    k === "wall" ||
    k === "slab" ||
    k === "ceiling" ||
    k === "level" ||
    k === "element_type" ||
    k === "part_type"
  );
}

registerRevisionCarry("spatial.surfaces", (from, to, changedIds) => {
  const prev = SPATIAL_SURFACE_CACHE.get(from);
  if (!prev) return;
  for (let i = 0; i < changedIds.length; i++) {
    const id = changedIds[i]!;
    if (affectsSpatialSurfaces(from[id]) || affectsSpatialSurfaces(to[id])) {
      return;
    }
  }
  SPATIAL_SURFACE_CACHE.set(to, prev);
});

function buildSpatialSurfaceIndex(model: Pick<ModelState, "elements">): SpatialSurfaceIndex {
  const elements = model.elements;
  const { byId: levels, sorted: sortedLevels } = levelElevationMap(elements);

  const slabs: IndexedSurfaceSlab[] = [];
  for (const slab of elementsOfKind(elements, "slab") as Iterable<Slab>) {
    if (slab.outline.length < 3) continue;
    if (slab.partition?.discipline === "civil") continue;
    if (slab.id.startsWith("site-slab-") || (typeof slab.typeId === "string" && slab.typeId.startsWith("type-slab-civil"))) continue;
    const zTop = resolveElementBaseZ(slab, levels, sortedLevels);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < slab.outline.length; i++) {
      const p = slab.outline[i]!;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    slabs.push({
      id: slab.id,
      zTop,
      minX,
      maxX,
      minY,
      maxY,
      outline: slab.outline,
      material: resolveElementMaterial(model, slab),
    });
  }

  const ceilings: IndexedSurfaceCeiling[] = [];
  for (const clg of elementsOfKind(elements, "ceiling") as Iterable<Ceiling>) {
    if (clg.outline.length < 3) continue;
    const z = resolveElementBaseZ(clg, levels, sortedLevels);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < clg.outline.length; i++) {
      const p = clg.outline[i]!;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    ceilings.push({
      id: clg.id,
      levelId: clg.placement?.levelId ?? clg.levelId ?? "",
      z,
      minX,
      maxX,
      minY,
      maxY,
      outline: clg.outline,
      material: resolveElementMaterial(model, clg),
    });
  }

  const walls: IndexedSurfaceWall[] = [];
  for (const wall of elementsOfKind(elements, "wall")) {
    const zMin = resolveElementBaseZ(wall, levels, sortedLevels);
    const zMax = zMin + Math.max(100, wall.height);
    const lengthMm = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
    const mat = resolveElementMaterial(model, wall);
    const isGlazed =
      isGlazingMaterial(mat) ||
      wallVisibleTransmittance(model, wall) > 0 ||
      /\b(glass|glazed|curtain|storefront|window\s*wall)\b/i.test(wall.wallType);
    walls.push({
      idx: walls.length,
      id: wall.id,
      x0: wall.start.x,
      y0: wall.start.y,
      x1: wall.end.x,
      y1: wall.end.y,
      lengthMm,
      zMin,
      zMax,
      minX: Math.min(wall.start.x, wall.end.x),
      maxX: Math.max(wall.start.x, wall.end.x),
      minY: Math.min(wall.start.y, wall.end.y),
      maxY: Math.max(wall.start.y, wall.end.y),
      material: mat,
      isGlazed,
    });
  }

  const wallGrid = buildGrid2D(
    walls,
    (w) => w.minX,
    (w) => w.maxX,
    (w) => w.minY,
    (w) => w.maxY,
  );
  const stampArr = new Uint32Array(walls.length);
  let stampSeq = 0;

  function queryWallsInBox(minX: number, maxX: number, minY: number, maxY: number): readonly IndexedSurfaceWall[] {
    if (wallGrid.empty) return [];
    stampSeq = (stampSeq + 1) >>> 0;
    if (stampSeq === 0) {
      stampArr.fill(0);
      stampSeq = 1;
    }
    const stamp = stampSeq;
    const cx0 = cellCoord(minX);
    const cx1 = cellCoord(maxX);
    const cy0 = cellCoord(minY);
    const cy1 = cellCoord(maxY);
    const out: IndexedSurfaceWall[] = [];
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        const bucket = gridBucket(wallGrid, cx, cy);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const w = bucket[i]!;
          if (stampArr[w.idx] === stamp) continue;
          stampArr[w.idx] = stamp;
          if (w.maxX < minX || w.minX > maxX || w.maxY < minY || w.minY > maxY) continue;
          out.push(w);
        }
      }
    }
    return out;
  }

  return { slabs, ceilings, walls, queryWallsInBox };
}

/**
 * Retrieve (or build once and revision-carry) the spatial surface index
 * (slabs, ceilings, walls with resolved `kernel.material` optical properties)
 * for O(local) space envelope queries.
 */
export function spatialSurfaceIndexOf(model: Pick<ModelState, "elements">): SpatialSurfaceIndex {
  const cached = SPATIAL_SURFACE_CACHE.get(model.elements);
  if (cached) return cached;
  const built = buildSpatialSurfaceIndex(model);
  SPATIAL_SURFACE_CACHE.set(model.elements, built);
  return built;
}
