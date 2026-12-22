import { qty, to, unitAllowed, type Quantity, type UnitFor } from "@permitzip/bim-units";
import type { BimElement, ElementId, ElementKindItem, KindSolidShape, PlanGraphic, PlanGraphicsContext, SurfaceBoundsMm, SurfaceEvaluator, SurfaceProfilePiece, SurfaceSlope, Tilt, Vec2 } from "@permitzip/bim-kernel";
import { CIVIL_CLASS } from "./ids";
import { CIVIL_MATERIAL } from "./materials";
import { extractGradingContours } from "./contours";
import { duplicateTinFootprint } from "./tin-face-footprints";
import { civilViewElevationFrame } from "./vertical-datum";

/**
 * A grading TIN owned by the civil add-on.
 *
 * LandXML point order is northing, easting, elevation. Stored here the way
 * the model is drawn: easting is plan x (east), northing is plan y (north),
 * elevation is z. Lengths stay in the file's unit (`linearUnit`), wrapped as
 * bim-units quantities. The record on the model stores the same numbers as
 * plain fields because a pack parameter is only a number, a short string or
 * a flag (`ParamValue`, and a string stops at 400 characters), which cannot
 * hold a mesh. The open shape forms `civil.tin_vertices` and `civil.tin_faces`
 * are this add-on's; the kernel keeps them and does not interpret them.
 */

export const GRADING_SURFACE_KIND = CIVIL_CLASS.gradingSurface;

export const SURFACE_ROLES = ["existing", "proposed", "unassigned"] as const;
export type SurfaceRole = (typeof SURFACE_ROLES)[number];

export interface TinVertex {
  readonly id: string;
  readonly easting: Quantity<"length">;
  readonly northing: Quantity<"length">;
  readonly elevation: Quantity<"length">;
}

/** Corner indices into `points`. */
export interface TinFace {
  readonly a: number;
  readonly b: number;
  readonly c: number;
}

export interface GradingSurface {
  /** Element id once the surface is in a model; a slug until then. */
  readonly id: string;
  readonly name: string;
  readonly role: SurfaceRole;
  /** The unit the vertex numbers are written in. Always a bim-units length code. */
  readonly linearUnit: UnitFor<"length">;
  /**
   * The LandXML `linearUnit` token (`foot`, `meter`, `USSurveyFoot`, …).
   * US survey feet are converted to metres at import, because bim-units has
   * the international foot and not the survey foot; `linearUnit` is then `m`.
   */
  readonly sourceLinearUnit: string;
  readonly sourceNotice?: string;
  readonly points: readonly TinVertex[];
  readonly faces: readonly TinFace[];
}

export interface StoredTinPoint {
  readonly id: string;
  readonly easting: number;
  readonly northing: number;
  readonly elevation: number;
}

export interface StoredTinFace {
  readonly a: number;
  readonly b: number;
  readonly c: number;
}

export type DecodedSurface = { readonly ok: true; readonly surface: GradingSurface } | { readonly ok: false; readonly reason: string };

function isRole(value: unknown): value is SurfaceRole {
  return value === "existing" || value === "proposed" || value === "unassigned";
}

function isLengthUnit(value: unknown): value is UnitFor<"length"> {
  return typeof value === "string" && unitAllowed("length", value);
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function decodePoint(value: unknown, index: number): StoredTinPoint | string {
  if (typeof value !== "object" || value === null) return `point ${index + 1} isn't a point`;
  const p = value as { id?: unknown; easting?: unknown; northing?: unknown; elevation?: unknown };
  if (typeof p.id !== "string" || p.id.trim() === "") return `point ${index + 1} has no id`;
  if (!finite(p.easting) || !finite(p.northing) || !finite(p.elevation)) return `point ${p.id} needs a finite easting, northing and elevation`;
  return { id: p.id, easting: p.easting, northing: p.northing, elevation: p.elevation };
}

function decodeFace(value: unknown, index: number, pointCount: number): StoredTinFace | string {
  if (typeof value !== "object" || value === null) return `face ${index + 1} isn't a triangle`;
  const f = value as { a?: unknown; b?: unknown; c?: unknown };
  const corners = [f.a, f.b, f.c];
  if (!corners.every((n) => typeof n === "number" && Number.isInteger(n))) return `face ${index + 1} needs three point indexes`;
  const [a, b, c] = corners as [number, number, number];
  if (a < 0 || b < 0 || c < 0 || a >= pointCount || b >= pointCount || c >= pointCount) return `face ${index + 1} names a point that isn't in the surface`;
  return { a, b, c };
}

/** Read a stored grading-surface record. Anything it can't use is a reason, in words. */
export function decodeGradingRecord(record: object): DecodedSurface {
  const raw = record as {
    id?: unknown;
    kind?: unknown;
    name?: unknown;
    role?: unknown;
    linearUnit?: unknown;
    sourceLinearUnit?: unknown;
    sourceNotice?: unknown;
    points?: unknown;
    faces?: unknown;
  };
  if (raw.kind !== undefined && raw.kind !== GRADING_SURFACE_KIND) return { ok: false, reason: `${String(raw.kind)} isn't a grading surface` };
  if (typeof raw.id !== "string" || raw.id.trim() === "") return { ok: false, reason: "This grading surface has no id" };
  if (typeof raw.name !== "string" || raw.name.trim() === "") return { ok: false, reason: `${raw.id} has no name` };
  if (!isRole(raw.role)) return { ok: false, reason: `${raw.name} needs a role of existing, proposed or unassigned` };
  if (!isLengthUnit(raw.linearUnit)) return { ok: false, reason: `${raw.name} needs a length unit (ft, m, …)` };
  if (!Array.isArray(raw.points) || raw.points.length < 3) return { ok: false, reason: `${raw.name} needs at least three points` };
  if (!Array.isArray(raw.faces) || raw.faces.length < 1) return { ok: false, reason: `${raw.name} needs at least one triangle` };
  const points: StoredTinPoint[] = [];
  for (let i = 0; i < raw.points.length; i++) {
    const p = decodePoint(raw.points[i], i);
    if (typeof p === "string") return { ok: false, reason: `${raw.name}: ${p}` };
    points.push(p);
  }
  const faces: StoredTinFace[] = [];
  for (let i = 0; i < raw.faces.length; i++) {
    const f = decodeFace(raw.faces[i], i, points.length);
    if (typeof f === "string") return { ok: false, reason: `${raw.name}: ${f}` };
    faces.push(f);
  }
  const duplicate = duplicateTinFootprint(points, faces);
  if (duplicate) return { ok: false, reason: `${raw.name}: ${duplicate}` };
  const unit = raw.linearUnit;
  const source = typeof raw.sourceLinearUnit === "string" && raw.sourceLinearUnit.trim() !== "" ? raw.sourceLinearUnit : unit;
  return {
    ok: true,
    surface: {
      id: raw.id,
      name: raw.name,
      role: raw.role,
      linearUnit: unit,
      sourceLinearUnit: source,
      ...(typeof raw.sourceNotice === "string" ? { sourceNotice: raw.sourceNotice } : {}),
      points: points.map((p) => ({
        id: p.id,
        easting: qty("length", p.easting, unit),
        northing: qty("length", p.northing, unit),
        elevation: qty("length", p.elevation, unit),
      })),
      faces,
    },
  };
}

function storedPoint(unit: UnitFor<"length">, p: TinVertex): StoredTinPoint {
  return { id: p.id, easting: to(p.easting, unit), northing: to(p.northing, unit), elevation: to(p.elevation, unit) };
}

/**
 * The element a host stores. Lengths are in `surface.linearUnit`, not millimetres.
 *
 * The kind is not merged into `AddOnElementTypes`. Doing that puts it on
 * `ElementKind`, and the kernel's `ELEMENT_KINDS` list is exhaustive
 * (`MissingKind extends never` in `registry/element-kinds.ts`), so the merge
 * does not compile without a kernel edit. The kernel keeps a stored record of
 * a kind it doesn't name (`elementKindsInForce`); this cast is that boundary.
 */
export function gradingSurfaceRecord(
  id: ElementId,
  surface: GradingSurface,
  level?: { readonly levelId: string; readonly levelName: string },
): BimElement {
  const unit = surface.linearUnit;
  const record = {
    id,
    kind: GRADING_SURFACE_KIND,
    version: 0,
    authoredRev: {},
    ...(level ? { levelId: level.levelId, partition: { level: level.levelName, zone: "Z1", discipline: "civil" } } : {}),
    classId: CIVIL_CLASS.gradingSurface,
    name: surface.name,
    role: surface.role,
    linearUnit: unit,
    sourceLinearUnit: surface.sourceLinearUnit,
    ...(surface.sourceNotice ? { sourceNotice: surface.sourceNotice } : {}),
    points: surface.points.map((p) => storedPoint(unit, p)),
    faces: surface.faces.map((f) => ({ a: f.a, b: f.b, c: f.c })),
  };
  return record as unknown as BimElement;
}

export interface GradingModel {
  readonly surfaces: readonly GradingSurface[];
  readonly problems: readonly string[];
}

/** Every grading surface in a model. A record of the kind that doesn't read is listed, not dropped silently. */
export function readGradingSurfaces(elements: Readonly<Record<string, BimElement>>): GradingModel {
  const surfaces: GradingSurface[] = [];
  const problems: string[] = [];
  for (const el of Object.values(elements)) {
    // Compared as text: the kind is not one of `ElementKind` (see `gradingSurfaceRecord`).
    if (String(el.kind) !== GRADING_SURFACE_KIND) continue;
    const decoded = decodeGradingRecord(el);
    if (decoded.ok) surfaces.push(decoded.surface);
    else problems.push(decoded.reason);
  }
  return { surfaces, problems };
}

interface PointMm {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface GradingSurfaceStats {
  readonly vertexCount: number;
  readonly faceCount: number;
  readonly planAreaM2: number;
  readonly minElevationMm: number;
  readonly maxElevationMm: number;
  readonly centroidMm: Vec2;
}

function surfacePointsMm(surface: GradingSurface): PointMm[] {
  return surface.points.map((p) => ({
    x: to(p.easting, "mm"),
    y: to(p.northing, "mm"),
    z: to(p.elevation, "mm"),
  }));
}

/** Plan area, elevation bounds, counts and centroid of a decoded grading surface. */
export function gradingSurfaceStats(surface: GradingSurface): GradingSurfaceStats | null {
  const pts = surfacePointsMm(surface);
  if (pts.length === 0) return null;
  let east = 0;
  let north = 0;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of pts) {
    east += p.x;
    north += p.y;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  let areaMm2 = 0;
  for (const f of surface.faces) {
    const a = pts[f.a];
    const b = pts[f.b];
    const c = pts[f.c];
    if (!a || !b || !c) continue;
    areaMm2 += Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
  }
  return {
    vertexCount: pts.length,
    faceCount: surface.faces.length,
    planAreaM2: areaMm2 / 1_000_000,
    minElevationMm: minZ,
    maxElevationMm: maxZ,
    centroidMm: { x: east / pts.length, y: north / pts.length },
  };
}

function centroidMm(el: BimElement): Vec2 | null {
  const decoded = decodeGradingRecord(el);
  if (!decoded.ok) return null;
  return gradingSurfaceStats(decoded.surface)?.centroidMm ?? null;
}

const TERRAIN_BASE_DEPTH_MM = 300;
const DEGENERATE_AREA_MM2 = 1;

function trianglePlane(a: PointMm, b: PointMm, c: PointMm): { readonly z1: number; readonly tilt1: Tilt } | null {
  const ux = b.x - a.x;
  const uy = b.y - a.y;
  const vx = c.x - a.x;
  const vy = c.y - a.y;
  const det = ux * vy - uy * vx;
  if (Math.abs(det) <= DEGENERATE_AREA_MM2) return null;
  const dz1 = b.z - a.z;
  const dz2 = c.z - a.z;
  const riseX = (dz1 * vy - dz2 * uy) / det;
  const riseY = (ux * dz2 - vx * dz1) / det;
  return {
    z1: a.z,
    tilt1: { at: { x: a.x, y: a.y }, rise: { x: riseX, y: riseY } },
  };
}

/**
 * The surface as a 3D solid. Interactive 3D views (`whole === false`) emit an
 * indexed triangle mesh (`form: "mesh"`) so large site TINs render in WebGL
 * without a per-prism face cap, hiding existing grade when a proposed one is
 * loaded so they don't Z-fight. Export (`whole === true`) emits one closed
 * tilted prism per triangle down to a flat base below the lowest point so IFC
 * consumers receive closed watertight shells (and swept solids on level pads).
 */
function gradingSolid(el: BimElement, elements: Readonly<Record<string, BimElement>>, whole = false): KindSolidShape | null {
  const decoded = decodeGradingRecord(el);
  if (!decoded.ok) return null;
  const surface = decoded.surface;
  // When both existing and proposed TINs are loaded, draw proposed in 3D so the two meshes don't Z-fight.
  if (surface.role === "existing" && !whole) {
    const hasProposed = Object.values(elements).some((other) => {
      if (other.id === el.id || String(other.kind) !== GRADING_SURFACE_KIND) return false;
      const d = decodeGradingRecord(other);
      return d.ok && d.surface.role === "proposed";
    });
    if (hasProposed) return null;
  }
  const pts = surfacePointsMm(surface);
  if (pts.length === 0 || surface.faces.length === 0) return null;
  if (whole) {
    let minZ = Infinity;
    for (const p of pts) if (p.z < minZ) minZ = p.z;
    if (!Number.isFinite(minZ)) return null;
    const z0 = minZ - TERRAIN_BASE_DEPTH_MM;
    const blocks: { readonly outline: readonly Vec2[]; readonly z0: number; readonly z1: number; readonly tilt1: Tilt }[] = [];
    for (const f of surface.faces) {
      const a = pts[f.a];
      const b = pts[f.b];
      const c = pts[f.c];
      if (!a || !b || !c) continue;
      const plane = trianglePlane(a, b, c);
      if (!plane) continue;
      blocks.push({
        outline: [{ x: a.x, y: a.y }, { x: b.x, y: b.y }, { x: c.x, y: c.y }],
        z0,
        z1: plane.z1,
        tilt1: plane.tilt1,
      });
    }
    if (blocks.length === 0) return null;
    return { form: "prisms", blocks, category: "structure", role: "architecture" };
  }
  const positionsMm: number[] = [];
  const uvs: number[] = [];
  const UV_TILE_MM = 10_000; // 10 m repeating world-scale terrain UVs
  for (const p of pts) {
    positionsMm.push(p.x, p.y, p.z);
    uvs.push(p.x / UV_TILE_MM, p.y / UV_TILE_MM);
  }
  const indices: number[] = [];
  for (const f of surface.faces) {
    const a = pts[f.a];
    const b = pts[f.b];
    const c = pts[f.c];
    if (!a || !b || !c) continue;
    const det = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (Math.abs(det) <= DEGENERATE_AREA_MM2) continue;
    // Counter-clockwise winding in XY so surface normals point upward (+Z).
    if (det > 0) indices.push(f.a, f.b, f.c);
    else indices.push(f.a, f.c, f.b);
  }
  if (indices.length === 0) return null;
  return {
    form: "mesh",
    positionsMm,
    indices,
    uvs,
    materialId: CIVIL_MATERIAL.turfLawn,
    category: "structure",
    role: "architecture",
  };
}

interface IndexedTinTri {
  /** Place in the file: the first triangle wins where two overlap. */
  readonly order: number;
  readonly ax: number;
  readonly ay: number;
  readonly az: number;
  readonly bx: number;
  readonly by: number;
  readonly bz: number;
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  readonly det: number;
  readonly riseX: number;
  readonly riseY: number;
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/** How much of each corner of a triangle a point takes; below zero is outside. */
type Weights = readonly [number, number, number];

/** Along a line, less than this between two faces is rounding, as it is to the kernel's cover check. */
const SEAM_MM = 2;
/** Faces a rounding error apart agree on the height to within this; a real step differs by more. */
const SAME_HEIGHT_MM = 1;

const heightAlong = (p: SurfaceProfilePiece, atMm: number): number =>
  p.fromElevationMm + ((atMm - p.fromMm) / (p.toMm - p.fromMm)) * (p.toElevationMm - p.fromElevationMm);

/**
 * What a face adds where the line runs along its edge, within rounding of it:
 * all of it where another face there has a different height, so the step reads
 * as conflicting ground; else only the stretches no other face covers.
 */
function edgeStretches(wide: SurfaceProfilePiece, pieces: readonly SurfaceProfilePiece[]): readonly SurfaceProfilePiece[] {
  const out: SurfaceProfilePiece[] = [];
  let reachedMm = wide.fromMm;
  const fillTo = (mm: number): void => {
    if (mm - reachedMm > SEAM_MM) out.push({ fromMm: reachedMm, toMm: mm, fromElevationMm: heightAlong(wide, reachedMm), toElevationMm: heightAlong(wide, mm) });
  };
  for (const p of [...pieces].sort((x, y) => x.fromMm - y.fromMm)) {
    const from = Math.max(p.fromMm, wide.fromMm);
    const to = Math.min(p.toMm, wide.toMm);
    if (to <= from) continue;
    const differs = (mm: number): boolean => Math.abs(heightAlong(p, mm) - heightAlong(wide, mm)) > SAME_HEIGHT_MM;
    if (to - from > SEAM_MM && (differs(from) || differs(to))) return [wide];
    fillTo(from);
    reachedMm = Math.max(reachedMm, to);
  }
  fillTo(wide.toMm);
  return out;
}

interface GradingEvaluator extends SurfaceEvaluator {
  facesIn(box: SurfaceBoundsMm): readonly IndexedTinTri[];
}

// Records are replaced on edit. Use their identity, not the surface ID, so
// the kernel's sampler and Civil's face queries share the same triangle grid.
const gradingIndexes = new WeakMap<BimElement, GradingEvaluator>();

/**
 * Spatially-indexed `SurfaceEvaluator` for a `civil.grading_surface` TIN:
 * answers `elevationAt(xMm, yMm)` and `slopeAt(xMm, yMm)` in O(1) average time
 * via a uniform 2D triangle grid, powering kernel `querySurfaceElevation`,
 * `sampleSurfaceAlongPath`, and `"terrain"` surface binding. `profileAlong`
 * cuts the triangles under a line, for `surfaceProfileAlong`.
 */
export function gradingSurfaceQuery(el: BimElement): GradingEvaluator | null {
  const cached = gradingIndexes.get(el);
  if (cached) return cached;
  const result = buildGradingIndex(el);
  if (result) gradingIndexes.set(el, result);
  return result;
}

function buildGradingIndex(el: BimElement): GradingEvaluator | null {
  const decoded = decodeGradingRecord(el);
  if (!decoded.ok) return null;
  const pts = surfacePointsMm(decoded.surface);
  if (pts.length === 0 || decoded.surface.faces.length === 0) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const tris: IndexedTinTri[] = [];
  for (const f of decoded.surface.faces) {
    const a = pts[f.a];
    const b = pts[f.b];
    const c = pts[f.c];
    if (!a || !b || !c) continue;
    const ux = b.x - a.x;
    const uy = b.y - a.y;
    const vx = c.x - a.x;
    const vy = c.y - a.y;
    const det = ux * vy - uy * vx;
    if (Math.abs(det) <= DEGENERATE_AREA_MM2) continue;
    const dz1 = b.z - a.z;
    const dz2 = c.z - a.z;
    const riseX = (dz1 * vy - dz2 * uy) / det;
    const riseY = (ux * dz2 - vx * dz1) / det;
    const tMinX = Math.min(a.x, b.x, c.x);
    const tMinY = Math.min(a.y, b.y, c.y);
    const tMaxX = Math.max(a.x, b.x, c.x);
    const tMaxY = Math.max(a.y, b.y, c.y);
    if (tMinX < minX) minX = tMinX;
    if (tMinY < minY) minY = tMinY;
    if (tMaxX > maxX) maxX = tMaxX;
    if (tMaxY > maxY) maxY = tMaxY;
    tris.push({ order: tris.length, ax: a.x, ay: a.y, az: a.z, bx: b.x, by: b.y, bz: b.z, cx: c.x, cy: c.y, cz: c.z, det, riseX, riseY, minX: tMinX, minY: tMinY, maxX: tMaxX, maxY: tMaxY });
  }
  if (tris.length === 0 || !Number.isFinite(minX)) return null;

  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const gridN = Math.max(1, Math.min(64, Math.ceil(Math.sqrt(tris.length))));
  const cellW = spanX / gridN;
  const cellH = spanY / gridN;
  const cells = new Map<number, IndexedTinTri[]>();
  const clampCell = (v: number): number => Math.max(0, Math.min(gridN - 1, v));
  for (const t of tris) {
    const ix0 = clampCell(Math.floor((t.minX - minX) / cellW));
    const ix1 = clampCell(Math.floor((t.maxX - minX) / cellW));
    const iy0 = clampCell(Math.floor((t.minY - minY) / cellH));
    const iy1 = clampCell(Math.floor((t.maxY - minY) / cellH));
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iy = iy0; iy <= iy1; iy++) {
        const key = iy * gridN + ix;
        const bucket = cells.get(key);
        if (bucket) bucket.push(t);
        else cells.set(key, [t]);
      }
    }
  }

  const BARY_EPS = -1e-6;
  const hitTriangle = (xMm: number, yMm: number): { readonly tri: IndexedTinTri; readonly zMm: number } | null => {
    if (xMm < minX - 1e-3 || xMm > maxX + 1e-3 || yMm < minY - 1e-3 || yMm > maxY + 1e-3) return null;
    const ix = clampCell(Math.floor((xMm - minX) / cellW));
    const iy = clampCell(Math.floor((yMm - minY) / cellH));
    const bucket = cells.get(iy * gridN + ix);
    if (!bucket) return null;
    for (const t of bucket) {
      if (xMm < t.minX - 1e-3 || xMm > t.maxX + 1e-3 || yMm < t.minY - 1e-3 || yMm > t.maxY + 1e-3) continue;
      const px = xMm - t.ax;
      const py = yMm - t.ay;
      const u = (px * (t.cy - t.ay) - py * (t.cx - t.ax)) / t.det;
      const v = ((t.bx - t.ax) * py - (t.by - t.ay) * px) / t.det;
      if (u >= BARY_EPS && v >= BARY_EPS && u + v <= 1 - BARY_EPS) {
        const zMm = t.az + u * (t.bz - t.az) + v * (t.cz - t.az);
        return { tri: t, zMm };
      }
    }
    return null;
  };

  /** The triangles the line from `a` to `b` can touch, from the grid cells it passes, in file order. */
  const trianglesAlong = (a: Vec2, b: Vec2): readonly IndexedTinTri[] => {
    const pad = 1e-3;
    const column = (x: number): number => clampCell(Math.floor((x - minX) / cellW));
    const row = (y: number): number => clampCell(Math.floor((y - minY) / cellH));
    const [west, east] = a.x <= b.x ? [a, b] : [b, a];
    const dx = east.x - west.x;
    const dy = east.y - west.y;
    const lengthMm = Math.hypot(dx, dy);
    const aside = (x: number, y: number): number => dx * (y - west.y) - dy * (x - west.x);
    const found = new Set<IndexedTinTri>();
    for (let ix = column(west.x - pad); ix <= column(east.x + pad); ix++) {
      const yAt = (x: number): number => west.y + Math.max(0, Math.min(1, (x - west.x) / dx)) * dy;
      const y0 = dx > pad ? yAt(minX + ix * cellW - pad) : west.y;
      const y1 = dx > pad ? yAt(minX + (ix + 1) * cellW + pad) : east.y;
      for (let iy = row(Math.min(y0, y1) - pad); iy <= row(Math.max(y0, y1) + pad); iy++) {
        for (const t of cells.get(iy * gridN + ix) ?? []) {
          const slack = -BARY_EPS * (t.maxX - t.minX + t.maxY - t.minY) * lengthMm;
          const da = aside(t.ax, t.ay), db = aside(t.bx, t.by), dc = aside(t.cx, t.cy);
          if ((da > slack && db > slack && dc > slack) || (da < -slack && db < -slack && dc < -slack)) continue;
          found.add(t);
        }
      }
    }
    return [...found].sort((p, q) => p.order - q.order);
  };

  const weights = (t: IndexedTinTri, p: Vec2): Weights => {
    const u = ((p.x - t.ax) * (t.cy - t.ay) - (p.y - t.ay) * (t.cx - t.ax)) / t.det;
    const v = ((t.bx - t.ax) * (p.y - t.ay) - (t.by - t.ay) * (p.x - t.ax)) / t.det;
    return [u, v, 1 - u - v];
  };

  /** The part of the line over one triangle, whose edges give way by `edge`. */
  const cutTriangle = (t: IndexedTinTri, atA: Weights, atB: Weights, lengthMm: number, edge: number): SurfaceProfilePiece | null => {
    let from = 0;
    let to = 1;
    for (const [p, q] of [[atA[0], atB[0]], [atA[1], atB[1]], [atA[2], atB[2]]] as const) {
      if (p < edge && q < edge) return null;
      if (p < edge) from = Math.max(from, (edge - p) / (q - p));
      else if (q < edge) to = Math.min(to, (edge - p) / (q - p));
    }
    if (from >= to) return null;
    const low = Math.min(t.az, t.bz, t.cz);
    const high = Math.max(t.az, t.bz, t.cz);
    const zAt = (f: number): number =>
      Math.max(low, Math.min(high, t.az + (atA[0] + f * (atB[0] - atA[0])) * (t.bz - t.az) + (atA[1] + f * (atB[1] - atA[1])) * (t.cz - t.az)));
    return { fromMm: from * lengthMm, toMm: to * lengthMm, fromElevationMm: zAt(from), toElevationMm: zAt(to) };
  };

  const bounds: SurfaceBoundsMm = { minX, minY, maxX, maxY };
  return {
    boundsMm: () => bounds,
    facesIn(box) {
      // Return each candidate once, in the same order as point evaluation.
      const hits = new Set<IndexedTinTri>();
      const ix1 = clampCell(Math.floor((box.maxX - minX) / cellW));
      const iy1 = clampCell(Math.floor((box.maxY - minY) / cellH));
      for (let iy = clampCell(Math.floor((box.minY - minY) / cellH)); iy <= iy1; iy++) {
        for (let ix = clampCell(Math.floor((box.minX - minX) / cellW)); ix <= ix1; ix++) {
          for (const t of cells.get(iy * gridN + ix) ?? []) {
            if (t.minX <= box.maxX && t.maxX >= box.minX && t.minY <= box.maxY && t.maxY >= box.minY) hits.add(t);
          }
        }
      }
      return [...hits].sort((a, b) => a.order - b.order);
    },
    profileAlong: (a, b) => {
      const lengthMm = Math.hypot(b.x - a.x, b.y - a.y);
      // Neighbours meet at their shared edge. If both gave way there, every change of slope would read as conflicting ground.
      const pieces: SurfaceProfilePiece[] = [];
      const alongEdge: SurfaceProfilePiece[] = [];
      for (const t of trianglesAlong(a, b)) {
        const atA = weights(t, a);
        const atB = weights(t, b);
        const inside = cutTriangle(t, atA, atB, lengthMm, 0);
        if (inside) pieces.push(inside);
        const wide = cutTriangle(t, atA, atB, lengthMm, BARY_EPS);
        if (wide && wide.toMm - wide.fromMm - (inside ? inside.toMm - inside.fromMm : 0) > SEAM_MM) alongEdge.push(wide);
      }
      for (const wide of alongEdge) pieces.push(...edgeStretches(wide, pieces));
      return pieces;
    },
    elevationAt: (xMm, yMm) => hitTriangle(xMm, yMm)?.zMm ?? null,
    slopeAt: (xMm, yMm): SurfaceSlope | null => {
      const hit = hitTriangle(xMm, yMm);
      if (!hit) return null;
      const { riseX, riseY } = hit.tri;
      return { riseX, riseY, magnitude: Math.hypot(riseX, riseY) };
    },
  };
}

function gradingPlanGraphics(el: BimElement, ctx: PlanGraphicsContext): readonly PlanGraphic[] | null {
  // Draw site grading contours on civil/site/general plans only; keep architectural/structural/MEP sheets clean.
  if (ctx.lookingUp) return [];
  if (ctx.discipline !== undefined && ctx.discipline !== "civil" && ctx.discipline !== "site") return [];
  const decoded = decodeGradingRecord(el);
  if (!decoded.ok) return null;
  // Choose contour levels in the same frame used for the view's spot elevations.
  const frame = civilViewElevationFrame(ctx.elements, ctx.viewHints?.civilSite);
  return extractGradingContours(decoded.surface, {
    ...(ctx.unitSystem !== undefined ? { units: ctx.unitSystem } : {}),
    ...(frame.offsetMm !== 0 ? { elevationOffsetMm: frame.offsetMm } : {}),
  });
}

function gradingBoundsOutline(el: BimElement): readonly Vec2[] | null {
  const decoded = decodeGradingRecord(el);
  if (!decoded.ok) return null;
  const pts = surfacePointsMm(decoded.surface);
  if (pts.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY },
  ];
}

/**
 * The grading surface as an element kind. The mesh is the shape; `solid`
 * renders the proposed terrain TIN in 3D via tilted triangle prisms, and
 * `planGraphics` draws boundary and contour linework on civil/site plans.
 * `newForOlderPeers` because no older peer stores it.
 */
export const GRADING_SURFACE_KIND_ROW: ElementKindItem = {
  kind: GRADING_SURFACE_KIND,
  label: "Grading surface",
  nature: "physical",
  classId: CIVIL_CLASS.gradingSurface,
  upgrade: { newForOlderPeers: true },
  shape: {
    fields: [
      { name: "levelId", form: "text", optional: true },
      { name: "name", form: "text", authored: true },
      { name: "role", form: "text", authored: true },
      { name: "linearUnit", form: "text", authored: true },
      { name: "sourceLinearUnit", form: "text", optional: true },
      { name: "sourceNotice", form: "text", optional: true },
      { name: "points", form: "civil.tin_vertices", authored: true },
      { name: "faces", form: "civil.tin_faces", authored: true },
    ],
    accepts: (record) => decodeGradingRecord(record).ok,
    points: (el) => {
      const at = centroidMm(el);
      return at ? [at] : [];
    },
  },
  anchor: (el) => centroidMm(el),
  read: (record) => {
    const decoded = decodeGradingRecord(record);
    return decoded.ok ? { ok: true } : { ok: false, reason: decoded.reason };
  },
  tagText: (el) => {
    const decoded = decodeGradingRecord(el);
    return decoded.ok ? `${decoded.surface.name} (${decoded.surface.role})` : null;
  },
  pickShape: (el) => {
    const outline = gradingBoundsOutline(el);
    return outline ? { form: "outline", points: outline, background: true } : null;
  },
  planGraphics: (el, ctx) => gradingPlanGraphics(el, ctx),
  solid: (el, ctx) => gradingSolid(el, ctx.elements, ctx.whole === true),
  surfaceQuery: (el) => gradingSurfaceQuery(el),
};
