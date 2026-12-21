import { classifyLinkedOpening, isLinkedSpace, isLinkedWall, type LinkedOpeningKind } from "./linked-models";
import { DEFAULT_CUT_HEIGHT_MM } from "../documents";
import { round, roundVec } from "../geometry";
import { simpleRingSignedAreaMm2 } from "../placement/area-holes";
import { signedPolygonArea } from "../placement/area-pieces";
import { convexHullCcw, lineLikeOf } from "../reference-geometry/index-geometry";
import { linkedWallFrame, wallFaceFrame, wallFaceSideToward, wallStationOf, type LinkedWallHost } from "../spatial";
import type { Vec2 } from "../types";
import type { LinkedSurfaceElement, LinkedSurfaceSource } from "./surfaces-at";

/**
 * Pure spatial geometry primitives extracted from linked model sources
 * (`LinkedSurfaceSource[]`): walls, openings (doors, windows, voids), spaces,
 * and wall-face snapping using the kernel's native `wall_face` convention
 * (local +Y pointing outward from the finish face into the adjacent room).
 */

type FaceLine = { readonly start: Vec2; readonly end: Vec2 };

export interface LinkedWallSegment {
  readonly faces?: readonly FaceLine[];
  readonly linkedModelId: string;
  readonly linkedModelLabel: string;
  readonly globalId: string;
  /** The wall's name as the linked file gives it; its IFC class when the file (or the host's index) gives none. */
  readonly name: string;
  /** Its type's name, when the linked file names one. */
  readonly typeName?: string;
  /** IsExternal as the linked file states it. Absent: not stated, which is not "interior". */
  readonly isExternal?: boolean;
  /** ThermalTransmittance as the linked file states it, W/(m²·K). */
  readonly uValueWPerM2K?: number;
  readonly start: Vec2;
  readonly end: Vec2;
  readonly thicknessMm: number;
  readonly baseMm: number;
  readonly topMm: number;
  readonly lengthMm: number;
  readonly unitDir: Vec2;
  readonly normalLeft: Vec2;
}

export type { LinkedOpeningKind } from "./linked-models";

export interface LinkedOpening {
  /** Placement when distinct from the source model id, for matching this row to linked walls. */
  readonly linkedPlacementId?: string;
  readonly linkedModelId: string;
  readonly linkedModelLabel: string;
  readonly globalId: string;
  /** The opening's name as the linked file gives it; its IFC class when the file (or the host's index) gives none. */
  readonly name: string;
  /** Its type's name, when the linked file names one. */
  readonly typeName?: string;
  /** IsExternal as the linked file states it. Absent: not stated. */
  readonly isExternal?: boolean;
  /** ThermalTransmittance as the linked file states it, W/(m²·K). */
  readonly uValueWPerM2K?: number;
  /** Solar heat gain coefficient as the linked file states it, 0 to 1. */
  readonly shgc?: number;
  /** GlobalId of the linked wall it sits in, when one is known. */
  readonly hostGlobalId?: string;
  /** "ifc": the file relates them. "geometry": the wall whose plan box holds the opening's centre, a reading to check. */
  readonly hostSource?: "ifc" | "geometry";
  readonly openingKind: LinkedOpeningKind;
  readonly center: Vec2;
  readonly widthMm: number;
  readonly baseMm: number;
  readonly topMm: number;
  readonly box: readonly [number, number, number, number, number, number];
}

/**
 * Where a linked room's polygon and area came from. "mesh" (the body's faces
 * projected to plan), "profile", "boundary" and "outline" are the room's own
 * outline. "hull" and "bounding_box" can enclose floor outside the room.
 * Open: a host may name another source, and a reader keeps it.
 */
export type LinkedFootprintSource = "mesh" | "profile" | "boundary" | "outline" | "hull" | "bounding_box" | (string & {});

export interface LinkedSpace {
  /** Source of polygon, holes and areaM2. */
  readonly footprintSource: LinkedFootprintSource;
  /** Placement when distinct from the source model id, for matching this row to linked walls. */
  readonly linkedPlacementId?: string;
  readonly linkedModelId: string;
  readonly linkedModelLabel: string;
  readonly globalId: string;
  /** The room's name (IfcSpace LongName, else Name); its IFC class when the file (or the host's index) gives none. */
  readonly name: string;
  /** The room's number or short tag (IfcSpace Name), when the linked file gives one. */
  readonly number?: string;
  /** Storey the linked file puts it on, when stated. */
  readonly storey?: string;
  /** Occupancy type as the linked file states it. */
  readonly occupancyType?: string;
  /** Number of occupants as the linked file states it. */
  readonly occupants?: number;
  /** IsExternal as the linked file states it. */
  readonly isExternal?: boolean;
  readonly box: readonly [number, number, number, number, number, number];
  /** Counter-clockwise outer ring. */
  readonly polygon: readonly Vec2[];
  /** Clockwise rings cut out of the polygon; areaM2 leaves them out. Only with a room's own outline. */
  readonly holes?: readonly (readonly Vec2[])[];
  readonly baseMm: number;
  readonly topMm: number;
  readonly areaM2: number;
}

export interface LinkedWallSnap {
  readonly host: LinkedWallHost;
  readonly wall: LinkedWallSegment;
  readonly pointOnFace: Vec2;
  readonly normal: Vec2;
  readonly rotationDeg: number;
  readonly distanceMm: number;
  readonly stationMm: number;
  readonly side: 1 | -1;
}

export interface LinkedExtractOptions {
  readonly cutZMm?: number;
  readonly elevationMm?: number;
  readonly toleranceMm?: number;
  readonly modelId?: string;
}

export interface LinkedOpeningExtractOptions extends LinkedExtractOptions {
  readonly kind?: LinkedOpeningKind;
}

export interface LinkedWallSnapOptions {
  readonly maxDistanceMm?: number;
  readonly preferRoomSidePoint?: Vec2;
}

const DEFAULT_LEVEL_TOLERANCE_MM = 150;
const DEFAULT_OPENING_SILL_MAX_MM = 2100;
const DEFAULT_SNAP_MAX_DISTANCE_MM = 600;

/** What the linked file states about an occurrence, passed through as written. Absent stays absent. */
function statedOf(el: LinkedSurfaceElement): Pick<LinkedWallSegment, "typeName" | "isExternal" | "uValueWPerM2K"> {
  return {
    ...(el.typeName ? { typeName: el.typeName } : {}),
    ...(typeof el.isExternal === "boolean" ? { isExternal: el.isExternal } : {}),
    ...(typeof el.uValueWPerM2K === "number" && Number.isFinite(el.uValueWPerM2K) && el.uValueWPerM2K > 0 ? { uValueWPerM2K: el.uValueWPerM2K } : {}),
  };
}

function hasFiniteBox(box: LinkedSurfaceElement["box"]): boolean {
  return box.length === 6 && box.every((n) => Number.isFinite(n));
}

function hullPointsOf(el: LinkedSurfaceElement): Vec2[] {
  const pts: Vec2[] = [];
  if (el.hull && el.hull.length >= 6) {
    for (let i = 0; i + 1 < el.hull.length; i += 2) {
      const x = el.hull[i] as number;
      const y = el.hull[i + 1] as number;
      if (Number.isFinite(x) && Number.isFinite(y)) pts.push({ x, y });
    }
  }
  return pts;
}

function boxFootprint(box: readonly [number, number, number, number, number, number]): Vec2[] {
  const [x0, y0, , x1, y1] = box;
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

function minAreaRect(outline: readonly Vec2[]): {
  readonly start: Vec2;
  readonly end: Vec2;
  readonly lengthMm: number;
  readonly thicknessMm: number;
} | null {
  if (outline.length < 3) return null;
  let best: {
    area: number;
    ux: number;
    uy: number;
    minU: number;
    maxU: number;
    minV: number;
    maxV: number;
  } | null = null;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i] as Vec2;
    const b = outline[(i + 1) % outline.length] as Vec2;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1e-6) continue;
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const p of outline) {
      const u = p.x * ux + p.y * uy;
      const v = -p.x * uy + p.y * ux;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const area = (maxU - minU) * (maxV - minV);
    if (!best || area < best.area) {
      best = { area, ux, uy, minU, maxU, minV, maxV };
    }
  }
  if (!best) return null;
  let { ux, uy, minU, maxU, minV, maxV } = best;
  if (maxV - minV > maxU - minU) {
    [ux, uy] = [-uy, ux];
    [minU, maxU, minV, maxV] = [minV, maxV, -maxU, -minU];
  }
  const lengthMm = maxU - minU;
  const thicknessMm = maxV - minV;
  if (lengthMm <= 1e-3) return null;
  const midV = (minV + maxV) / 2;
  const at = (u: number, v: number): Vec2 => ({
    x: u * ux - v * uy,
    y: u * uy + v * ux,
  });
  return {
    start: at(minU, midV),
    end: at(maxU, midV),
    lengthMm,
    thicknessMm: Math.max(0, thicknessMm),
  };
}

function matchesElevation(
  baseMm: number,
  topMm: number,
  elevationMm: number | undefined,
  toleranceMm: number | undefined,
  openingMode: boolean,
): boolean {
  if (elevationMm === undefined) return true;
  if (toleranceMm !== undefined) {
    return elevationMm >= baseMm - toleranceMm && elevationMm <= topMm + toleranceMm;
  }
  if (openingMode) {
    // An opening belongs to a storey at `elevationMm` when its sill sits within normal
    // sill height above the floor (or the elevation falls inside the opening itself) and
    // its head rises strictly above the floor plane.
    if (elevationMm >= baseMm - DEFAULT_LEVEL_TOLERANCE_MM && elevationMm <= topMm + DEFAULT_LEVEL_TOLERANCE_MM) {
      return topMm > elevationMm + 1 || topMm - baseMm <= DEFAULT_LEVEL_TOLERANCE_MM;
    }
    return baseMm >= elevationMm - DEFAULT_LEVEL_TOLERANCE_MM && baseMm <= elevationMm + DEFAULT_OPENING_SILL_MAX_MM && topMm > elevationMm + 1;
  }
  // Default storey match: starts at or below the queried elevation (+ tolerance) and rises
  // into that storey (excludes lower-storey walls whose top ends exactly at the upper floor).
  if (baseMm > elevationMm + DEFAULT_LEVEL_TOLERANCE_MM) return false;
  if (topMm - baseMm <= DEFAULT_LEVEL_TOLERANCE_MM) {
    return Math.abs(baseMm - elevationMm) <= DEFAULT_LEVEL_TOLERANCE_MM;
  }
  return topMm > elevationMm + 1;
}

/**
 * Extract wall centerlines, thicknesses, and local frames from linked model sources.
 * Uses minimum-area bounding rectangles over each element's plan hull (falling back to
 * its axis-aligned box) so rotated and angled walls preserve exact orientation.
 */
export function extractLinkedWalls(
  sources: readonly LinkedSurfaceSource[],
  opts: LinkedExtractOptions = {},
): readonly LinkedWallSegment[] {
  const out: LinkedWallSegment[] = [];
  for (const source of sources) {
    if (opts.modelId !== undefined && source.modelId !== opts.modelId && source.linkId !== opts.modelId) continue;
    for (const el of source.elements) {
      if (!isLinkedWall(el) || !hasFiniteBox(el.box)) continue;
      const [x0, y0, z0, x1, y1, z1] = el.box;
      if (opts.cutZMm !== undefined) {
        if (opts.cutZMm <= z0 || opts.cutZMm >= z1) continue;
      } else if (!matchesElevation(z0, z1, opts.elevationMm, opts.toleranceMm, false)) continue;
      const target = opts.cutZMm ?? (opts.elevationMm === undefined ? undefined : opts.elevationMm + DEFAULT_CUT_HEIGHT_MM);
      const cut = target === undefined ? el.wallCuts?.[0] : el.wallCuts?.find(c => Math.abs(c.zMm - target) < 0.1)
        ?? (opts.cutZMm === undefined && el.wallCuts?.length === 1 ? el.wallCuts[0] : undefined);
      if (opts.cutZMm !== undefined && !cut) continue;
      const rawPts = hullPointsOf(cut ? { ...el, hull: cut.segments } : el);
      const hull = rawPts.length >= 3 ? convexHullCcw(rawPts) : [];
      const outline = hull.length >= 3 ? hull : boxFootprint(el.box);
      const lineLike = lineLikeOf(outline);
      let start: Vec2;
      let end: Vec2;
      let thicknessMm: number;
      if (lineLike) {
        start = lineLike.axis.start;
        end = lineLike.axis.end;
        thicknessMm = lineLike.widthMm;
      } else {
        const rect = minAreaRect(outline);
        if (rect) {
          start = rect.start;
          end = rect.end;
          thicknessMm = rect.thicknessMm;
        } else {
          const dx = x1 - x0;
          const dy = y1 - y0;
          if (dx >= dy) {
            const cy = (y0 + y1) / 2;
            start = { x: x0, y: cy };
            end = { x: x1, y: cy };
            thicknessMm = dy;
          } else {
            const cx = (x0 + x1) / 2;
            start = { x: cx, y: y0 };
            end = { x: cx, y: y1 };
            thicknessMm = dx;
          }
        }
      }
      // A door at the end of a wall shortens the cut without moving the wall.
      // Use the full mesh for stationing, but keep the exact cut for finish faces.
      // A world-aligned box only supplies a reliable span for cardinal walls.
      if (cut) {
        const length = Math.hypot(end.x - start.x, end.y - start.y);
        if (length <= 1e-3) continue;
        const ux = (end.x - start.x) / length, uy = (end.y - start.y) / length;
        const footprint = hullPointsOf(el);
        if (!footprint.length && (Math.abs(ux) < 1e-8 || Math.abs(uy) < 1e-8)) footprint.push(...boxFootprint(el.box));
        let lo = 0, hi = length;
        for (const point of footprint) {
          const at = (point.x - start.x) * ux + (point.y - start.y) * uy;
          lo = Math.min(lo, at);
          hi = Math.max(hi, at);
        }
        end = { x: start.x + hi * ux, y: start.y + hi * uy };
        start = { x: start.x + lo * ux, y: start.y + lo * uy };
      }
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const lengthMm = Math.hypot(dx, dy);
      if (lengthMm <= 1e-3) continue;
      const ux = dx / lengthMm;
      const uy = dy / lengthMm;
      const wall: LinkedWallSegment = {
        linkedModelId: source.linkId ?? source.modelId,
        linkedModelLabel: source.label,
        globalId: el.globalId,
        name: el.name || el.ifcClass,
        ...statedOf(el),
        ...(lineLike ? { faces: lineLike.faces } : {}),
        start: roundVec(start),
        end: roundVec(end),
        thicknessMm: round(Math.max(1, thicknessMm)),
        baseMm: round(z0),
        topMm: round(z1),
        lengthMm: round(lengthMm),
        unitDir: { x: round(ux, 6), y: round(uy, 6) },
        normalLeft: { x: round(-uy, 6), y: round(ux, 6) },
      };
      out.push(cut ? linkedWallAtCut(wall, cut.segments) : wall);
    }
  }
  return out;
}

/** Long axis and thickness of a linked footprint in world coordinates. The
 * convex plan hull carries orientation. A box alone supplies cardinal axes only. */
export function linkedPlanFrame(el: LinkedSurfaceElement): {
  readonly center: Vec2;
  readonly unitDir: Vec2;
  readonly lengthMm: number;
  readonly thicknessMm: number;
} | null {
  if (!hasFiniteBox(el.box)) return null;
  const raw = hullPointsOf(el);
  const hull = raw.length >= 3 ? convexHullCcw(raw) : [];
  const rect = minAreaRect(hull.length >= 3 ? hull : boxFootprint(el.box));
  if (!rect) return null;
  const { start, end, lengthMm, thicknessMm } = rect;
  return {
    center: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
    unitDir: { x: (end.x - start.x) / lengthMm, y: (end.y - start.y) / lengthMm },
    lengthMm,
    thicknessMm,
  };
}

/** Extract doors, windows, and wall openings from linked model sources. */
export function extractLinkedOpenings(
  sources: readonly LinkedSurfaceSource[],
  opts: LinkedOpeningExtractOptions = {},
): readonly LinkedOpening[] {
  const out: LinkedOpening[] = [];
  for (const source of sources) {
    if (opts.modelId !== undefined && source.modelId !== opts.modelId) continue;
    let hostAt: ReturnType<typeof wallHostIndex> | undefined;
    for (const el of source.elements) {
      const openingKind = classifyLinkedOpening(el);
      if (!openingKind || !hasFiniteBox(el.box)) continue;
      if (opts.kind !== undefined && openingKind !== opts.kind) continue;
      const [x0, y0, z0, x1, y1, z1] = el.box;
      if (!matchesElevation(z0, z1, opts.elevationMm, opts.toleranceMm, true)) continue;
      const frame = linkedPlanFrame(el);
      const widthMm = frame?.lengthMm ?? Math.max(x1 - x0, y1 - y0);
      const center = frame?.center ?? { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
      // The file's own relation wins. Without one, the wall round the opening is a reading, and says so.
      const found = el.hostGlobalId ? undefined : (hostAt ??= wallHostIndex(source.elements))(center, z0, z1);
      out.push({
        linkedModelId: source.modelId,
        ...(source.linkId && source.linkId !== source.modelId ? { linkedPlacementId: source.linkId } : {}),
        linkedModelLabel: source.label,
        globalId: el.globalId,
        name: el.name || el.ifcClass,
        ...statedOf(el),
        ...(typeof el.shgc === "number" && el.shgc >= 0 && el.shgc <= 1 ? { shgc: el.shgc } : {}),
        ...(el.hostGlobalId ? { hostGlobalId: el.hostGlobalId, hostSource: "ifc" as const } : found ? { hostGlobalId: found, hostSource: "geometry" as const } : {}),
        openingKind,
        center: roundVec(center),
        widthMm: round(Math.max(0, widthMm)),
        baseMm: round(z0),
        topMm: round(z1),
        box: el.box,
      });
    }
  }
  return out;
}

const HOST_CELL_MM = 2000;
const HOST_REACH_MM = 50;
/** A wall longer than this many cells is kept aside and checked on every ask rather than written into each cell. */
const HOST_WIDE_CELLS = 256;

/**
 * Finds the wall an opening sits in from plan boxes: built once per source and
 * only when an opening does not name its host. Walls go into a plan grid, so an
 * ask reads one cell. Of the walls whose box (and plan hull, when the host sent
 * one) holds the centre and whose height overlaps, the one with the smallest
 * plan box wins: the tightest fit, not the longest wall passing by.
 */
function wallHostIndex(elements: readonly LinkedSurfaceElement[]): (center: Vec2, z0: number, z1: number) => string | undefined {
  const cells = new Map<string, LinkedSurfaceElement[]>();
  const wide: LinkedSurfaceElement[] = [];
  for (const el of elements) {
    if (!isLinkedWall(el) || !hasFiniteBox(el.box)) continue;
    const [x0, y0, , x1, y1] = el.box;
    const i0 = Math.floor((x0 - HOST_REACH_MM) / HOST_CELL_MM), i1 = Math.floor((x1 + HOST_REACH_MM) / HOST_CELL_MM);
    const j0 = Math.floor((y0 - HOST_REACH_MM) / HOST_CELL_MM), j1 = Math.floor((y1 + HOST_REACH_MM) / HOST_CELL_MM);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > HOST_WIDE_CELLS) { wide.push(el); continue; }
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const key = `${i},${j}`;
      const list = cells.get(key);
      if (list) list.push(el);
      else cells.set(key, [el]);
    }
  }
  const holds = (el: LinkedSurfaceElement, p: Vec2, z0: number, z1: number): boolean => {
    const [x0, y0, w0, x1, y1, w1] = el.box;
    if (p.x < x0 - HOST_REACH_MM || p.x > x1 + HOST_REACH_MM || p.y < y0 - HOST_REACH_MM || p.y > y1 + HOST_REACH_MM) return false;
    if (Math.min(z1, w1) - Math.max(z0, w0) <= 0) return false;
    const raw = hullPointsOf(el);
    const hull = raw.length >= 3 ? convexHullCcw(raw) : [];
    for (let i = 0; i < hull.length && hull.length >= 3; i++) {
      const a = hull[i] as Vec2, b = hull[(i + 1) % hull.length] as Vec2;
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      // Counter-clockwise: a point more than the reach to the right of an edge is outside.
      if (length > 1e-6 && ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / length < -HOST_REACH_MM) return false;
    }
    return true;
  };
  return (center, z0, z1) => {
    let best: LinkedSurfaceElement | undefined, bestArea = Infinity;
    const near = cells.get(`${Math.floor(center.x / HOST_CELL_MM)},${Math.floor(center.y / HOST_CELL_MM)}`) ?? [];
    for (const list of [near, wide]) for (const el of list) {
      if (!holds(el, center, z0, z1)) continue;
      const area = (el.box[3] - el.box[0]) * (el.box[4] - el.box[1]);
      if (area < bestArea) { best = el; bestArea = area; }
    }
    return best?.globalId;
  };
}

function ringOf(flat: readonly number[] | undefined): Vec2[] | null {
  if (!flat || flat.length < 6 || flat.length % 2 !== 0) return null;
  const ring: Vec2[] = [];
  for (let i = 0; i < flat.length; i += 2) {
    const x = flat[i] as number, y = flat[i + 1] as number;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    ring.push(roundVec({ x, y }));
  }
  return ring;
}

/** The room's own outline as the host sent it, holes and all, or null when any ring of it is unusable. */
function ownFootprint(el: LinkedSurfaceElement): Pick<LinkedSpace, "footprintSource" | "polygon" | "holes" | "areaM2"> | null {
  const polygon = ringOf(el.footprint);
  if (!polygon) return null;
  const signed = simpleRingSignedAreaMm2(polygon);
  if (signed === null) return null;
  if (signed < 0) polygon.reverse();
  let areaMm2 = Math.abs(signed);
  const holes: Vec2[][] = [];
  for (const flat of el.footprintHoles ?? []) {
    const hole = ringOf(flat);
    const cut = hole && simpleRingSignedAreaMm2(hole);
    // One unreadable hole would overstate the floor; the whole outline goes rather than part of it.
    if (!hole || cut === null) return null;
    if (cut > 0) hole.reverse();
    holes.push(hole);
    areaMm2 -= Math.abs(cut);
  }
  if (!(areaMm2 > 0)) return null;
  return {
    footprintSource: el.footprintSource?.trim() || "outline",
    polygon,
    ...(holes.length ? { holes } : {}),
    areaM2: round(areaMm2 / 1_000_000, 4),
  };
}

/** Validate the points the script will actually receive. Dropping one bad pair
 * must not turn an incomplete boundary into a different, plausible room. */
function spaceFootprint(el: LinkedSurfaceElement): Pick<LinkedSpace, "footprintSource" | "polygon" | "holes" | "areaM2"> | null {
  const own = ownFootprint(el);
  if (own) return own;
  const points = hullPointsOf(el);
  if (points.length >= 3 && points.length * 2 === el.hull?.length) {
    const polygon = points.map(roundVec);
    const signed = simpleRingSignedAreaMm2(polygon);
    if (signed !== null) {
      if (signed < 0) polygon.reverse();
      return { footprintSource: "hull", polygon, areaM2: round(Math.abs(signed) / 1_000_000, 4) };
    }
  }
  const polygon = boxFootprint(el.box).map(roundVec);
  const areaMm2 = signedPolygonArea(polygon);
  if (!(areaMm2 > 0) || !Number.isFinite(areaMm2)) return null;
  return { footprintSource: "bounding_box", polygon, areaM2: round(areaMm2 / 1_000_000, 4) };
}

/** Extract room/space footprints and areas from linked model sources. */
export function extractLinkedSpaces(
  sources: readonly LinkedSurfaceSource[],
  opts: LinkedExtractOptions = {},
): readonly LinkedSpace[] {
  const out: LinkedSpace[] = [];
  for (const source of sources) {
    if (opts.modelId !== undefined && source.modelId !== opts.modelId) continue;
    for (const el of source.elements) {
      if (!isLinkedSpace(el) || !hasFiniteBox(el.box)) continue;
      const [x0, y0, z0, x1, y1, z1] = el.box;
      if (x1 <= x0 || y1 <= y0 || z1 < z0) continue;
      if (!matchesElevation(z0, z1, opts.elevationMm, opts.toleranceMm, false)) continue;
      const baseMm = round(z0);
      const topMm = round(z1);
      if (!Number.isFinite(baseMm) || !Number.isFinite(topMm)) continue;
      const footprint = spaceFootprint(el);
      if (!footprint || footprint.areaM2 <= 0) continue;
      out.push({
        linkedModelId: source.modelId,
        ...(source.linkId && source.linkId !== source.modelId ? { linkedPlacementId: source.linkId } : {}),
        linkedModelLabel: source.label,
        globalId: el.globalId,
        name: el.name || el.ifcClass,
        ...(el.number ? { number: el.number } : {}),
        ...(el.storey ? { storey: el.storey } : {}),
        ...(el.occupancyType ? { occupancyType: el.occupancyType } : {}),
        ...(typeof el.occupants === "number" && Number.isFinite(el.occupants) && el.occupants >= 0 ? { occupants: el.occupants } : {}),
        ...(typeof el.isExternal === "boolean" ? { isExternal: el.isExternal } : {}),
        box: el.box,
        ...footprint,
        baseMm,
        topMm,
      });
    }
  }
  return out;
}

/** Clip the rendered exterior lines to the wall span. Shared material joints and
 * transverse end caps are not finish faces. Segments can stop at openings. */
export function linkedWallAtCut(wall: LinkedWallSegment, segments: readonly number[]): LinkedWallSegment {
  const faces: FaceLine[] = [];
  const { start, unitDir: u, normalLeft: n } = wall;
  for (let i = 0; i + 3 < segments.length; i += 4) {
    const x = segments[i]!, y = segments[i + 1]!;
    const dx = segments[i + 2]! - x, dy = segments[i + 3]! - y;
    const along = dx * u.x + dy * u.y;
    if (Math.abs(along) < 0.01 || Math.abs(dx * n.x + dy * n.y) > Math.abs(along) * 0.1) continue;
    const a = (x - start.x) * u.x + (y - start.y) * u.y;
    const lo = Math.max(0, Math.min(a, a + along));
    const hi = Math.min(wall.lengthMm, Math.max(a, a + along));
    if (hi - lo < 0.01) continue;
    const at = (station: number) => ({ x: x + dx * (station - a) / along, y: y + dy * (station - a) / along });
    const offset = (p: Vec2) => (p.x - start.x) * n.x + (p.y - start.y) * n.y;
    const first = at(lo), last = at(hi);
    if (Math.max(Math.abs(offset(first)), Math.abs(offset(last))) > wall.thicknessMm / 2 + 2) continue;
    faces.push({ start: first, end: last });
  }
  return { ...wall, faces };
}

function finishFaces(wall: LinkedWallSegment): readonly FaceLine[] {
  if (wall.faces) return wall.faces;
  const axis = { ...wall, thickness: wall.thicknessMm };
  return ([1, -1] as const).map(side => ({
    start: wallFaceFrame(axis, 0, side).position,
    end: wallFaceFrame(axis, wall.lengthMm, side).position,
  }));
}

/** Snap to actual oriented finish lines. Station is measured from the start of
 * the selected segment, so the host can be replayed without the IFC loaded. */
export function snapToLinkedWallFace(
  point: Vec2,
  walls: readonly LinkedWallSegment[],
  opts: LinkedWallSnapOptions = {},
): LinkedWallSnap | null {
  let best: LinkedWallSnap | null = null;
  let limit = opts.maxDistanceMm ?? DEFAULT_SNAP_MAX_DISTANCE_MM;
  for (const wall of walls) {
    const preferred = opts.preferRoomSidePoint && wallFaceSideToward(wall, opts.preferRoomSidePoint);
    for (const face of finishFaces(wall)) {
      let { start, end } = face;
      if ((end.x - start.x) * wall.unitDir.x + (end.y - start.y) * wall.unitDir.y < 0) [start, end] = [end, start];
      const side = wallFaceSideToward(wall, { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 });
      if (preferred && side !== preferred) continue;
      const { stationMm } = wallStationOf({ start, end, thickness: 0 }, point);
      const host: LinkedWallHost = { kind: "linked_wall_face", linkedModelId: wall.linkedModelId, globalId: wall.globalId, start, end, stationMm, side,
        wallAxis: { start: wall.start, end: wall.end } };
      const frame = linkedWallFrame(host);
      const distance = Math.hypot(point.x - frame.position.x, point.y - frame.position.y);
      if (distance > limit || (best && distance === limit)) continue;
      limit = distance;
      best = { wall, host, pointOnFace: frame.position, normal: { x: round(frame.normal.x, 6), y: round(frame.normal.y, 6) },
        rotationDeg: frame.rotationDeg, distanceMm: round(distance), stationMm, side };
    }
  }
  return best;
}

/** Rebind at the same station on an updated link. A missing wall stays unresolved. */
export function resolveLinkedWallHost(host: LinkedWallHost, walls: readonly LinkedWallSegment[]): LinkedWallHost | null {
  const wall = walls.find(w => w.linkedModelId === host.linkedModelId && w.globalId === host.globalId);
  if (!wall) return null;
  const old = linkedWallFrame({ ...host, faceOffsetMm: 0 });
  const axis = host.wallAxis;
  const u = wallFaceFrame({ ...wall, thickness: 0 }, 0, 1).tangent;
  const project = (p: Vec2) => (p.x - wall.start.x) * u.x + (p.y - wall.start.y) * u.y;
  // Older snapshots lack an axis. Project their saved world point rather than
  // interpreting a distance from a jamb as a distance from the wall origin.
  let target = project(old.position);
  if (axis) {
    const previous = wallFaceFrame({ ...axis, thickness: 0 }, 0, 1).tangent;
    const station = (old.position.x - axis.start.x) * previous.x + (old.position.y - axis.start.y) * previous.y;
    target = previous.x * u.x + previous.y * u.y < 0 ? wall.lengthMm - station : station;
  }
  const side = old.normal.x * -u.y + old.normal.y * u.x >= 0 ? 1 : -1;
  // Intersect the station with the same side. Nearest-point snapping would
  // silently slide the device to the jamb if the new cut contains a gap.
  for (const face of finishFaces(wall)) {
    let { start, end } = face;
    if (project(start) > project(end)) [start, end] = [end, start];
    const lo = project(start), hi = project(end);
    if (hi <= lo || target < lo - 0.002 || target > hi + 0.002) continue;
    if (wallFaceSideToward(wall, { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }) !== side) continue;
    const fraction = Math.min(1, Math.max(0, (target - lo) / (hi - lo)));
    const stationMm = round(fraction * Math.hypot(end.x - start.x, end.y - start.y));
    return { ...host, start, end, stationMm, side, wallAxis: { start: wall.start, end: wall.end } };
  }
  return null;
}
