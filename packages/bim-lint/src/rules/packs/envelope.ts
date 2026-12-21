// SPDX-License-Identifier: Apache-2.0
import {
  MATERIAL_ID_KEY,
  MATERIAL_LAYER_SET_KEY,
  OPENING_SILL_KEY,
  allMaterials,
  boundaryFactsIn,
  boxOf,
  containsPoint,
  elementTypeValue,
  elementsOfKind,
  isBuildingStoryLevel,
  lengthText,
  materialIn,
  notClosedWords,
  resolveElementMaterial,
  selfIntersects,
  spaceLabel,
  spaceOutlines,
  unitSystemOf,
  wallBaseAtMm,
  wallBodyProfile,
  zoneBoundsOf,
  zoneSpaceIds,
  type BimElement,
  type Level,
  type ModelState,
  type Opening,
  type Slab,
  type Space,
  type Vec2,
  type Wall,
  type WallBodyPoint,
} from "@permitzip/bim-kernel";
import { clip, feet } from "../format";
import type { RuleContext, RuleDef } from "../registry";

/**
 * Building-envelope and space-convexity lint rules (#304):
 *
 * Every rule is `scope: "element"` with `WeakMap<ModelState["elements"], ...>`
 * caches for cross-element indexes so incremental edits remain O(1) after cache
 * warm and never trigger full-model scans per edited element.
 */

type Elements = ModelState["elements"];

const EPS = 1e-6;
/** Interior angles strictly above this threshold (degrees) count as reflex (non-convex) corners. */
const REFLEX_ANGLE_THRESHOLD_DEG = 180.5;
/** Geometry tolerance (mm) for opening bounds and overlap checks. */
const OPENING_TOL_MM = 1;
/** Default window sill height (mm) when neither `opening.sill_mm` nor `placement.offsetMm` is set. */
const DEFAULT_WINDOW_SILL_MM = 900;
/** Vertical tolerance (mm) when matching spaces above/below slabs. */
const SLAB_VERTICAL_TOL_MM = 250;

const THERMAL_U_KEYS = ["u_value", "thermal.u_value", "arch.u_value"] as const;
const THERMAL_R_KEYS = ["r_value", "thermal.r_value", "arch.r_value"] as const;
const THERMAL_SHGC_KEYS = ["shgc", "thermal.shgc", "arch.shgc"] as const;
const OPAQUE_THERMAL_KEYS = [...THERMAL_U_KEYS, ...THERMAL_R_KEYS] as const;
const OPENING_THERMAL_KEYS = [...THERMAL_U_KEYS, ...THERMAL_SHGC_KEYS, ...THERMAL_R_KEYS] as const;

// ---------------------------------------------------------------------------
// Reflex-corner detection (polygon convexity)

export interface ReflexCorner {
  /** Vertex index in the normalized CCW ring. */
  readonly index: number;
  /** Corner coordinates in model mm. */
  readonly point: Vec2;
  /** Interior angle in degrees (> 180.5°). */
  readonly interiorAngleDeg: number;
}

/**
 * Normalize a 2D plan polygon to CCW winding and return every reflex vertex
 * (cross product < -eps and interior angle > 180.5°).
 */
export function detectReflexCorners(outline: readonly Vec2[]): readonly ReflexCorner[] {
  const pts: Vec2[] = [];
  for (const p of outline) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const prev = pts[pts.length - 1];
    if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) < EPS) continue;
    pts.push(p);
  }
  if (pts.length > 1) {
    const first = pts[0] as Vec2;
    const last = pts[pts.length - 1] as Vec2;
    if (Math.hypot(first.x - last.x, first.y - last.y) < EPS) pts.pop();
  }
  if (pts.length < 3) return [];

  let twiceArea = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i] as Vec2;
    const b = pts[(i + 1) % pts.length] as Vec2;
    twiceArea += a.x * b.y - b.x * a.y;
  }
  if (Math.abs(twiceArea) < EPS) return [];
  if (twiceArea < 0) pts.reverse();

  const reflex: ReflexCorner[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n] as Vec2;
    const curr = pts[i] as Vec2;
    const next = pts[(i + 1) % n] as Vec2;
    const e1x = curr.x - prev.x;
    const e1y = curr.y - prev.y;
    const e2x = next.x - curr.x;
    const e2y = next.y - curr.y;
    const len1 = Math.hypot(e1x, e1y);
    const len2 = Math.hypot(e2x, e2y);
    if (len1 < EPS || len2 < EPS) continue;
    const cross = e1x * e2y - e1y * e2x;
    if (cross >= -EPS) continue;
    const dot = e1x * e2x + e1y * e2y;
    const turnDeg = (Math.atan2(-cross, dot) * 180) / Math.PI;
    const interiorAngleDeg = 180 + turnDeg;
    if (interiorAngleDeg > REFLEX_ANGLE_THRESHOLD_DEG) {
      reflex.push({
        index: i,
        point: curr,
        interiorAngleDeg: Math.round(interiorAngleDeg * 10) / 10,
      });
    }
  }
  return reflex;
}

// ---------------------------------------------------------------------------
// WeakMap-cached per-revision indexes (O(1) lookup after warm)

const storyLevelsCache = new WeakMap<Elements, readonly Level[]>();

/** Building-story levels sorted ascending by elevation (mm). */
function buildingStoryLevelsOf(elements: Elements): readonly Level[] {
  let cached = storyLevelsCache.get(elements);
  if (cached) return cached;
  cached = elementsOfKind(elements, "level")
    .filter((lvl) => isBuildingStoryLevel(lvl))
    .sort((a, b) => a.elevationMm - b.elevationMm || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  storyLevelsCache.set(elements, cached);
  return cached;
}

const levelElevationByNameCache = new WeakMap<Elements, ReadonlyMap<string, number>>();

function levelElevationByNameOf(elements: Elements): ReadonlyMap<string, number> {
  let cached = levelElevationByNameCache.get(elements);
  if (cached) return cached;
  const map = new Map<string, number>();
  for (const lvl of elementsOfKind(elements, "level")) {
    map.set(lvl.name.trim().toLowerCase(), lvl.elevationMm);
  }
  levelElevationByNameCache.set(elements, map);
  return map;
}

const openingsByHostCache = new WeakMap<Elements, ReadonlyMap<string, readonly Opening[]>>();

function openingsByHostOf(elements: Elements): ReadonlyMap<string, readonly Opening[]> {
  let cached = openingsByHostCache.get(elements);
  if (cached) return cached;
  const grouped = new Map<string, Opening[]>();
  for (const op of elementsOfKind(elements, "opening")) {
    const list = grouped.get(op.hostId);
    if (list) list.push(op);
    else grouped.set(op.hostId, [op]);
  }
  openingsByHostCache.set(elements, grouped);
  return grouped;
}

interface ThermalZoneIndex {
  readonly hasThermalZones: boolean;
  readonly zonedSpaceIds: ReadonlySet<string>;
}

const thermalZoneCache = new WeakMap<Elements, ThermalZoneIndex>();

function thermalZoneIndexOf(elements: Elements): ThermalZoneIndex {
  let cached = thermalZoneCache.get(elements);
  if (cached) return cached;
  let hasThermalZones = false;
  const zonedSpaceIds = new Set<string>();
  const outlineZones: Array<{ readonly levelId: string; readonly outline: readonly Vec2[] }> = [];

  for (const zone of elementsOfKind(elements, "zone")) {
    if (zone.purpose !== "thermal") continue;
    hasThermalZones = true;
    const b = zoneBoundsOf(zone);
    if (b.kind === "spaces") {
      for (const sid of zoneSpaceIds(zone)) zonedSpaceIds.add(sid);
    } else if (b.kind === "outline" && b.outline.length >= 3) {
      outlineZones.push({ levelId: b.levelId, outline: b.outline });
    }
  }

  if (outlineZones.length > 0) {
    for (const space of elementsOfKind(elements, "space")) {
      if (zonedSpaceIds.has(space.id)) continue;
      const lvlId = spaceLevelIdOf(space);
      if (!lvlId) continue;
      const outlines = validSpaceOutlines(elements, space);
      if (outlines.length === 0) continue;
      const c = outlineCentroid(outlines[0] as readonly Vec2[]);
      if (outlineZones.some((z) => z.levelId === lvlId && containsPoint(z.outline, c))) {
        zonedSpaceIds.add(space.id);
      }
    }
  }

  cached = { hasThermalZones, zonedSpaceIds };
  thermalZoneCache.set(elements, cached);
  return cached;
}

interface ExteriorEnvelopeIndex {
  readonly exteriorWalls: ReadonlySet<string>;
  readonly exteriorOpenings: ReadonlySet<string>;
  readonly exteriorSlabs: ReadonlySet<string>;
}

const exteriorEnvelopeCache = new WeakMap<Elements, ExteriorEnvelopeIndex>();

function segmentsCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const o = (p: Vec2, q: Vec2, r: Vec2): number => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

function polygonsOverlapInPlan(a: readonly Vec2[], b: readonly Vec2[]): boolean {
  const ab = boxOf(a);
  const bb = boxOf(b);
  if (ab.maxX <= bb.minX + 1 || bb.maxX <= ab.minX + 1 || ab.maxY <= bb.minY + 1 || bb.maxY <= ab.minY + 1) {
    return false;
  }
  if (containsPoint(b, outlineCentroid(a)) || containsPoint(a, outlineCentroid(b))) return true;
  for (const p of a) if (containsPoint(b, p)) return true;
  for (const p of b) if (containsPoint(a, p)) return true;
  for (let i = 0; i < a.length; i++) {
    const p1 = a[i] as Vec2;
    const p2 = a[(i + 1) % a.length] as Vec2;
    if (containsPoint(b, { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 })) return true;
    for (let j = 0; j < b.length; j++) {
      const q1 = b[j] as Vec2;
      const q2 = b[(j + 1) % b.length] as Vec2;
      if (segmentsCross(p1, p2, q1, q2)) return true;
    }
  }
  return false;
}

function slabTopElevationMm(elements: Elements, slab: Slab): number {
  if (slab.placement?.kind === "area") {
    const lvl = elements[slab.placement.levelId];
    const base = lvl?.kind === "level" ? lvl.elevationMm : 0;
    return base + slab.placement.offsetMm;
  }
  if (slab.placement && "levelId" in slab.placement) {
    const lvl = elements[slab.placement.levelId];
    if (lvl?.kind === "level") return lvl.elevationMm;
  }
  const partLevel = slab.partition?.level?.trim().toLowerCase();
  if (partLevel) {
    const byName = levelElevationByNameOf(elements).get(partLevel);
    if (byName !== undefined) return byName;
  }
  return 0;
}

function spaceFloorElevationMm(elements: Elements, space: Space): number {
  const lvlId = spaceLevelIdOf(space);
  if (lvlId) {
    const lvl = elements[lvlId];
    if (lvl?.kind === "level") return lvl.elevationMm;
  }
  const partLevel = space.partition?.level?.trim().toLowerCase();
  if (partLevel) {
    const byName = levelElevationByNameOf(elements).get(partLevel);
    if (byName !== undefined) return byName;
  }
  return 0;
}

function exteriorEnvelopeIndexOf(elements: Elements): ExteriorEnvelopeIndex {
  let cached = exteriorEnvelopeCache.get(elements);
  if (cached) return cached;

  const exteriorWalls = new Set<string>();
  const exteriorOpenings = new Set<string>();
  const exteriorSlabs = new Set<string>();

  const spaces = elementsOfKind(elements, "space");
  const spaceFootprints: Array<{ readonly floorZ: number; readonly outlines: ReadonlyArray<readonly Vec2[]> }> = [];

  for (const space of spaces) {
    if (space.bounds.kind === "bounded") {
      for (const fact of boundaryFactsIn(elements, space)) {
        if (fact.virtual || fact.otherSide.kind !== "outside") continue;
        if (fact.elementKind === "wall") exteriorWalls.add(fact.elementId);
        for (const op of fact.openings) exteriorOpenings.add(op.elementId);
      }
    }
    const outlines = validSpaceOutlines(elements, space);
    if (outlines.length > 0) {
      spaceFootprints.push({ floorZ: spaceFloorElevationMm(elements, space), outlines });
    }
  }

  // Ensure every opening hosted in an exterior wall is indexed even if its geometry is out of bounds.
  if (exteriorWalls.size > 0) {
    for (const op of elementsOfKind(elements, "opening")) {
      if (exteriorWalls.has(op.hostId)) exteriorOpenings.add(op.id);
    }
  }

  // Ground slabs (spaces at/above only) and top/roof slabs (spaces below only) are exterior envelope slabs.
  if (spaceFootprints.length > 0) {
    for (const slab of elementsOfKind(elements, "slab")) {
      if (slab.outline.length < 3) continue;
      const slabZ = slabTopElevationMm(elements, slab);
      let hasSpaceAtOrAbove = false;
      let hasSpaceBelow = false;
      for (const sf of spaceFootprints) {
        if (!sf.outlines.some((o) => polygonsOverlapInPlan(slab.outline, o))) continue;
        if (sf.floorZ >= slabZ - SLAB_VERTICAL_TOL_MM) hasSpaceAtOrAbove = true;
        else hasSpaceBelow = true;
      }
      if (hasSpaceAtOrAbove !== hasSpaceBelow) {
        exteriorSlabs.add(slab.id);
      }
    }
  }

  cached = { exteriorWalls, exteriorOpenings, exteriorSlabs };
  exteriorEnvelopeCache.set(elements, cached);
  return cached;
}

// ---------------------------------------------------------------------------
// Shared geometry & lookup helpers

function spaceLevelIdOf(space: Space): string | undefined {
  return space.levelId ?? (space.bounds.kind === "bounded" ? space.bounds.levelId : undefined);
}

function validSpaceOutlines(elements: Elements, space: Space): Array<readonly Vec2[]> {
  return spaceOutlines(elements, space).filter((o) => o.length >= 3);
}

function outlineCentroid(outline: readonly Vec2[]): Vec2 {
  if (outline.length === 0) return { x: 0, y: 0 };
  let sx = 0;
  let sy = 0;
  for (const p of outline) {
    sx += p.x;
    sy += p.y;
  }
  return { x: sx / outline.length, y: sy / outline.length };
}

function levelNameOfElement(ctx: RuleContext, el: BimElement): string {
  const direct = ctx.levelNameOf(el);
  if (direct) return direct;
  if (el.kind === "space") {
    const lvlId = spaceLevelIdOf(el);
    const lvl = lvlId ? ctx.model.elements[lvlId] : undefined;
    return lvl?.kind === "level" ? lvl.name : "";
  }
  if ("placement" in el && el.placement && "levelId" in el.placement) {
    const lvl = ctx.model.elements[el.placement.levelId];
    if (lvl?.kind === "level") return lvl.name;
  }
  if (el.kind === "opening") {
    const host = ctx.model.elements[el.hostId];
    if (host) return levelNameOfElement(ctx, host);
  }
  return "";
}

function elevationOfElementMm(ctx: RuleContext, el: BimElement): number {
  if (el.kind === "space") return spaceFloorElevationMm(ctx.model.elements, el);
  if (el.kind === "slab") return slabTopElevationMm(ctx.model.elements, el);
  if (el.kind === "opening") {
    const host = ctx.model.elements[el.hostId];
    if (host) return elevationOfElementMm(ctx, host);
  }
  if ("placement" in el && el.placement && "levelId" in el.placement) {
    const lvl = ctx.model.elements[el.placement.levelId];
    if (lvl?.kind === "level") return lvl.elevationMm;
  }
  const name = levelNameOfElement(ctx, el);
  return name ? (ctx.elevationOfLevel(name) ?? 0) : 0;
}

function openingSillMm(elements: Elements, opening: Opening): number {
  const param = elementTypeValue(elements, opening, OPENING_SILL_KEY);
  if (typeof param === "number" && Number.isFinite(param)) return param;
  if (opening.placement && "offsetMm" in opening.placement && typeof opening.placement.offsetMm === "number" && Number.isFinite(opening.placement.offsetMm)) {
    return opening.placement.offsetMm;
  }
  return opening.openingType === "door" ? 0 : DEFAULT_WINDOW_SILL_MM;
}

function openingLabel(opening: Opening): string {
  const mark = opening.mark.trim();
  const kindWord = opening.openingType || "opening";
  return mark ? `${kindWord} ${mark}` : `${kindWord} ${opening.id}`;
}

function wallTopAtProfile(profile: readonly WallBodyPoint[], sMm: number): number {
  let stretch: readonly [WallBodyPoint, WallBodyPoint] | null = null;
  for (let i = 0; i + 1 < profile.length; i++) {
    const p = profile[i] as WallBodyPoint;
    const q = profile[i + 1] as WallBodyPoint;
    if (q.atMm - p.atMm < EPS) continue;
    stretch = [p, q];
    if (sMm <= q.atMm) break;
  }
  if (!stretch) return profile[0]?.topMm ?? 0;
  const [p, q] = stretch;
  const run = q.atMm - p.atMm;
  return p.topMm + ((q.topMm - p.topMm) / run) * (sMm - p.atMm);
}

/** Minimum wall top elevation (mm above the wall's level) across `[spanStartMm, spanEndMm]`, honoring `wall.bodyProfile`. */
function minWallTopOverSpanMm(wall: Wall, spanStartMm: number, spanEndMm: number): number {
  const profile = wallBodyProfile(wall);
  if (!profile || profile.length < 2) return wall.height;
  const wallLen = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
  const a = Math.max(0, Math.min(wallLen, spanStartMm));
  const b = Math.max(a, Math.min(wallLen, spanEndMm));
  let minTop = Math.min(wallTopAtProfile(profile, a), wallTopAtProfile(profile, b));
  for (const pt of profile) {
    if (pt.atMm > a && pt.atMm < b && pt.topMm < minTop) minTop = pt.topMm;
  }
  return minTop;
}

function worldPointAlongWall(wall: Wall, sMm: number): Vec2 {
  const len = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
  if (len < EPS) return wall.start;
  const t = sMm / len;
  return {
    x: wall.start.x + (wall.end.x - wall.start.x) * t,
    y: wall.start.y + (wall.end.y - wall.start.y) * t,
  };
}

function findLegacyThermalString(elements: Elements, el: BimElement, keys: readonly string[]): { readonly key: string; readonly value: string } | null {
  for (const key of keys) {
    const val = elementTypeValue(elements, el, key);
    if (typeof val === "string" && val.trim().length > 0) {
      return { key, value: val.trim() };
    }
  }
  return null;
}

function findPositiveNumber(elements: Elements, el: BimElement, keys: readonly string[]): number | null {
  for (const key of keys) {
    const val = elementTypeValue(elements, el, key);
    if (typeof val === "number" && Number.isFinite(val) && val > 0) return val;
  }
  return null;
}

function elementAtPoint(ctx: RuleContext, el: BimElement): { readonly level: string; readonly x_ft: number; readonly y_ft: number; readonly z_ft: number } {
  const level = levelNameOfElement(ctx, el);
  const zMm = elevationOfElementMm(ctx, el);
  if (el.kind === "wall") {
    return { level, x_ft: feet((el.start.x + el.end.x) / 2), y_ft: feet((el.start.y + el.end.y) / 2), z_ft: feet(zMm) };
  }
  if (el.kind === "slab") {
    const c = outlineCentroid(el.outline);
    return { level, x_ft: feet(c.x), y_ft: feet(c.y), z_ft: feet(zMm) };
  }
  if (el.kind === "opening") {
    const host = ctx.model.elements[el.hostId];
    const p = host?.kind === "wall" ? worldPointAlongWall(host, el.offset) : el.position;
    const sill = openingSillMm(ctx.model.elements, el);
    const base = host?.kind === "wall" ? wallBaseAtMm(host, el.offset) : 0;
    return { level, x_ft: feet(p.x), y_ft: feet(p.y), z_ft: feet(zMm + base + sill) };
  }
  if (el.kind === "space") {
    const outlines = validSpaceOutlines(ctx.model.elements, el);
    const c = outlines.length > 0 ? outlineCentroid(outlines[0] as readonly Vec2[]) : { x: 0, y: 0 };
    return { level, x_ft: feet(c.x), y_ft: feet(c.y), z_ft: feet(zMm) };
  }
  return { level, x_ft: 0, y_ft: 0, z_ft: feet(zMm) };
}

// ---------------------------------------------------------------------------
// Envelope lint rules (all scope: "element", pack: "coordination", version: 1)

export const envelopeRules: readonly RuleDef[] = [
  {
    id: "envelope-non-convex-space",
    version: 1,
    pack: "coordination",
    severity: "warning",
    title: "A space footprint has non-convex (reflex) corners that require splitting or FullExterior solar distribution",
    scope: "element",
    kinds: ["space"],
    run: (ctx, el) => {
      if (el.kind !== "space") return;
      const reflex: ReflexCorner[] = [];
      for (const outline of validSpaceOutlines(ctx.model.elements, el)) {
        for (const corner of detectReflexCorners(outline)) reflex.push(corner);
      }
      if (reflex.length === 0) return;
      const first = reflex[0] as ReflexCorner;
      const label = spaceLabel(el);
      const countWord = reflex.length === 1 ? "1 non-convex corner" : `${reflex.length} non-convex corners`;
      ctx.emit({
        rule: "envelope-non-convex-space",
        severity: "warning",
        elementIds: [el.id],
        at: {
          level: levelNameOfElement(ctx, el),
          x_ft: feet(first.point.x),
          y_ft: feet(first.point.y),
          z_ft: feet(elevationOfElementMm(ctx, el)),
        },
        message: clip(`${label} has ${countWord}; split with a space_separator or select FullExterior solar distribution for EnergyPlus`),
        fix: {
          tool: "bim_run_script",
          hint: "split the space into convex zones with a space_separator, or select FullExterior solar distribution",
        },
      });
    },
  },
  {
    id: "envelope-unclosed-space",
    version: 1,
    pack: "coordination",
    severity: "warning",
    title: "A space has no closed boundary outline for thermal or building-envelope analysis",
    scope: "element",
    kinds: ["space"],
    run: (ctx, el) => {
      if (el.kind !== "space") return;
      const level = levelNameOfElement(ctx, el);
      const zFt = feet(elevationOfElementMm(ctx, el));

      if (el.bounds.kind === "bounded" && el.bounds.open) {
        const { near, elementId } = el.bounds.open;
        const ids = elementId ? [el.id, elementId] : [el.id];
        ctx.emit({
          rule: "envelope-unclosed-space",
          severity: "warning",
          elementIds: ids,
          at: { level, x_ft: feet(near.x), y_ft: feet(near.y), z_ft: zFt },
          message: clip(notClosedWords(ctx.model.elements, el) ?? `${spaceLabel(el)} has an open wall boundary and is no longer closed`),
          fix: { tool: "bim_run_script", hint: "close the bounding walls around the space or add a space_separator" },
        });
        return;
      }

      if (el.bounds.kind === "none") {
        ctx.emit({
          rule: "envelope-unclosed-space",
          severity: "warning",
          elementIds: [el.id],
          at: { level, x_ft: 0, y_ft: 0, z_ft: zFt },
          message: clip(`${spaceLabel(el)} has no closed boundary outline for thermal/envelope analysis`),
          fix: { tool: "bim_run_script", hint: "draw a closed space outline or bound the space from its walls" },
        });
        return;
      }

      if (el.bounds.kind === "outline" && (el.bounds.outline.length < 3 || selfIntersects(el.bounds.outline))) {
        const first = el.bounds.outline[0] ?? { x: 0, y: 0 };
        const problem = el.bounds.outline.length < 3 ? "has fewer than 3 corners" : "crosses itself";
        ctx.emit({
          rule: "envelope-unclosed-space",
          severity: "warning",
          elementIds: [el.id],
          at: { level, x_ft: feet(first.x), y_ft: feet(first.y), z_ft: zFt },
          message: clip(`${spaceLabel(el)} outline ${problem} and cannot form a closed thermal boundary`),
          fix: { tool: "bim_run_script", hint: "replace the space outline with a simple closed polygon of at least 3 corners" },
        });
      }
    },
  },
  {
    id: "envelope-missing-space-height",
    version: 1,
    pack: "coordination",
    severity: "info",
    title: "A space has no ceiling or slab-to-slab height and no building story above it to infer vertical bounds",
    scope: "element",
    kinds: ["space"],
    reads: ["level"],
    run: (ctx, el) => {
      if (el.kind !== "space") return;
      const outlines = validSpaceOutlines(ctx.model.elements, el);
      if (outlines.length === 0) return;
      const hasCeiling = typeof el.ceilingHeightMm === "number" && Number.isFinite(el.ceilingHeightMm) && el.ceilingHeightMm > 0;
      const hasSlabToSlab = typeof el.slabToSlabMm === "number" && Number.isFinite(el.slabToSlabMm) && el.slabToSlabMm > 0;
      if (hasCeiling || hasSlabToSlab) return;

      const lvlId = spaceLevelIdOf(el);
      const lvl = lvlId ? ctx.model.elements[lvlId] : undefined;
      if (lvl?.kind === "level") {
        const stories = buildingStoryLevelsOf(ctx.model.elements);
        if (stories.some((s) => s.elevationMm > lvl.elevationMm + 1)) return;
      }

      const c = outlineCentroid(outlines[0] as readonly Vec2[]);
      ctx.emit({
        rule: "envelope-missing-space-height",
        severity: "info",
        elementIds: [el.id],
        at: {
          level: levelNameOfElement(ctx, el),
          x_ft: feet(c.x),
          y_ft: feet(c.y),
          z_ft: feet(elevationOfElementMm(ctx, el)),
        },
        message: clip(`${spaceLabel(el)} has no ceilingHeightMm or slabToSlabMm and no building story above; vertical bounds fall back to default`),
        fix: {
          tool: "bim_run_script",
          hint: "set ceilingHeightMm or slabToSlabMm on the space, or add the building story above it",
        },
      });
    },
  },
  {
    id: "envelope-missing-thermal-data",
    version: 1,
    pack: "coordination",
    severity: "warning",
    title: "An exterior wall, ground/top slab, or exterior opening is missing typed thermal assembly data",
    scope: "element",
    kinds: ["wall", "slab", "opening"],
    reads: ["space", "wall", "element_type", "zone"],
    available: (ctx) => {
      for (const el of elementsOfKind(ctx.model.elements, "space", "zone")) {
        if (el.kind === "space") return null;
        if (el.kind === "zone" && el.purpose === "thermal") return null;
      }
      return "No spaces or thermal zones in this model yet";
    },
    run: (ctx, el) => {
      const elements = ctx.model.elements;
      const env = exteriorEnvelopeIndexOf(elements);

      if (el.kind === "wall" || el.kind === "slab") {
        const isExterior = el.kind === "wall" ? env.exteriorWalls.has(el.id) : env.exteriorSlabs.has(el.id);
        if (!isExterior) return;
        const label = `exterior ${ctx.name(el.id)}`;
        const at = elementAtPoint(ctx, el);

        // Flag legacy text thermal values (e.g. "R-20", "U-0.28") explicitly so they are upgraded to typed values.
        const legacy = findLegacyThermalString(elements, el, OPAQUE_THERMAL_KEYS);
        if (legacy) {
          ctx.emit({
            rule: "envelope-missing-thermal-data",
            severity: "warning",
            elementIds: [el.id],
            at,
            message: clip(`${label} uses legacy text thermal value ${legacy.key}="${legacy.value}"; upgrade to a typed numeric quantity or material.layer_set`),
            fix: {
              tool: "bim_run_script",
              hint: `replace ${legacy.key}="${legacy.value}" with material.layer_set or a numeric u_value/r_value`,
            },
          });
          return;
        }

        const layerSetVal = elementTypeValue(elements, el, MATERIAL_LAYER_SET_KEY);
        const hasLayerSet = typeof layerSetVal === "string" && layerSetVal.trim().length > 0;
        const hasNumericThermal = findPositiveNumber(elements, el, OPAQUE_THERMAL_KEYS) !== null;
        const matIdVal = elementTypeValue(elements, el, MATERIAL_ID_KEY);
        const matId = typeof matIdVal === "string" && matIdVal.trim().length > 0 ? matIdVal.trim() : null;
        const mat = matId ? materialIn(elements, matId) : null;
        const hasMatConductivity = typeof mat?.thermalConductivityWPerMK === "number" && mat.thermalConductivityWPerMK > 0;

        if (hasLayerSet) {
          // If a material.id is also pinned and resolves to a material lacking conductivity (or is unknown when materials are registered), flag it.
          if (matId && !hasMatConductivity && (mat !== null || allMaterials().length > 0)) {
            ctx.emit({
              rule: "envelope-missing-thermal-data",
              severity: "warning",
              elementIds: [el.id],
              at,
              message: clip(`${label} material "${matId}" is missing thermal conductivity (thermalConductivityWPerMK)`),
              fix: {
                tool: "bim_run_script",
                hint: "assign a material with thermal conductivity or reference a thermal material.layer_set",
              },
            });
          }
          return;
        }

        if (hasNumericThermal || hasMatConductivity) return;

        const reason = matId
          ? `material "${matId}" has no registered thermal conductivity and material.layer_set is unset`
          : "is missing material.layer_set (and has no typed thermal conductivity or u_value/r_value)";
        ctx.emit({
          rule: "envelope-missing-thermal-data",
          severity: "warning",
          elementIds: [el.id],
          at,
          message: clip(`${label} ${reason}`),
          fix: {
            tool: "bim_run_script",
            hint: "set material.layer_set on the element or its element_type, or provide numeric u_value/r_value",
          },
        });
        return;
      }

      if (el.kind === "opening") {
        if (!env.exteriorOpenings.has(el.id)) return;
        const label = `exterior ${openingLabel(el)}`;
        const at = elementAtPoint(ctx, el);

        // Legacy text thermal values on glazing/doors must never be silently ignored.
        const legacy = findLegacyThermalString(elements, el, OPENING_THERMAL_KEYS);
        if (legacy) {
          ctx.emit({
            rule: "envelope-missing-thermal-data",
            severity: "warning",
            elementIds: [el.id],
            at,
            message: clip(`${label} has legacy text thermal value ${legacy.key}="${legacy.value}"; replace with a numeric quantity`),
            fix: {
              tool: "bim_run_script",
              hint: `replace legacy text ${legacy.key} with numeric u_value${el.openingType === "window" ? " and shgc" : ""}`,
            },
          });
          return;
        }

        const mat = resolveElementMaterial(ctx.model, el);
        const hasU =
          findPositiveNumber(elements, el, THERMAL_U_KEYS) !== null ||
          (typeof mat?.thermalConductivityWPerMK === "number" && mat.thermalConductivityWPerMK > 0);
        const shgcNum = findPositiveNumber(elements, el, THERMAL_SHGC_KEYS);
        const hasShgc =
          (shgcNum !== null && shgcNum <= 1) ||
          (typeof mat?.shgc === "number" && Number.isFinite(mat.shgc) && mat.shgc > 0 && mat.shgc <= 1);

        if (el.openingType === "window") {
          if (hasU && hasShgc) return;
          const missing = !hasU && !hasShgc ? "U-factor (u_value) and SHGC (shgc)" : !hasU ? "U-factor (u_value)" : "SHGC (shgc)";
          ctx.emit({
            rule: "envelope-missing-thermal-data",
            severity: "warning",
            elementIds: [el.id],
            at,
            message: clip(`${label} is missing numeric ${missing}`),
            fix: {
              tool: "bim_run_script",
              hint: "set numeric u_value and shgc on the window or its element_type, or assign a glazing material",
            },
          });
        } else if (el.openingType === "door") {
          const hasR = findPositiveNumber(elements, el, THERMAL_R_KEYS) !== null;
          if (hasU || hasR) return;
          ctx.emit({
            rule: "envelope-missing-thermal-data",
            severity: "warning",
            elementIds: [el.id],
            at,
            message: clip(`${label} is missing numeric U-factor (u_value)`),
            fix: {
              tool: "bim_run_script",
              hint: "set numeric u_value (or r_value) on the exterior door or its element_type",
            },
          });
        }
      }
    },
  },
  {
    id: "envelope-opening-geometry",
    version: 1,
    pack: "coordination",
    severity: "error",
    title: "A hosted opening extends outside its host wall bounds or overlaps a sibling opening on the same wall",
    scope: "element",
    kinds: ["opening"],
    reads: ["wall"],
    run: (ctx, el) => {
      if (el.kind !== "opening") return;
      const elements = ctx.model.elements;
      const host = elements[el.hostId];
      if (!host || host.kind !== "wall") return;

      const wallLenMm = Math.hypot(host.end.x - host.start.x, host.end.y - host.start.y);
      const halfW = el.width / 2;
      const spanStart = el.offset - halfW;
      const spanEnd = el.offset + halfW;
      const sill = openingSillMm(elements, el);
      const midBase = wallBaseAtMm(host, el.offset);
      const headZ = midBase + sill + el.height;
      const maxTopZ = minWallTopOverSpanMm(host, spanStart, spanEnd);

      const level = levelNameOfElement(ctx, el);
      const hostFloorMm = elevationOfElementMm(ctx, host);
      const opPos = worldPointAlongWall(host, el.offset);
      const opAt = { level, x_ft: feet(opPos.x), y_ft: feet(opPos.y), z_ft: feet(hostFloorMm + midBase + sill) };
      const opLabel = openingLabel(el);
      const hostLabel = ctx.name(host.id);

      const boundsProblems: string[] = [];
      const units = unitSystemOf(ctx.model);
      if (spanStart < -OPENING_TOL_MM || spanEnd > wallLenMm + OPENING_TOL_MM) {
        boundsProblems.push(`extends past ${hostLabel} ends (${lengthText(spanStart, units)}..${lengthText(spanEnd, units)} vs ${lengthText(wallLenMm, units)} wall)`);
      }
      if (sill < -OPENING_TOL_MM) {
        boundsProblems.push(`sill (${lengthText(sill, units)}) sits below ${hostLabel} base`);
      } else if (headZ > maxTopZ + OPENING_TOL_MM) {
        boundsProblems.push(`head (${lengthText(headZ, units)}) extends above ${hostLabel} top (${lengthText(maxTopZ, units)})`);
      }

      if (boundsProblems.length > 0) {
        ctx.emit({
          rule: "envelope-opening-geometry",
          severity: "error",
          elementIds: [el.id, host.id],
          at: opAt,
          message: clip(`${opLabel} ${boundsProblems.join(" and ")}`),
          fix: {
            tool: "bim_run_script",
            hint: "move or resize the opening so it fits within the host wall's length and height profile",
          },
        });
      }

      // Sibling opening overlap on the same host wall (2D [offset-w/2, offset+w/2] x [sill, sill+h]).
      const siblings = openingsByHostOf(elements).get(el.hostId);
      if (!siblings || siblings.length < 2) return;
      const lo1 = sill;
      const hi1 = sill + el.height;

      for (const other of siblings) {
        if (other.id === el.id) continue;
        const a2 = other.offset - other.width / 2;
        const b2 = other.offset + other.width / 2;
        const overlapX = Math.min(spanEnd, b2) - Math.max(spanStart, a2);
        if (overlapX <= OPENING_TOL_MM) continue;
        const lo2 = openingSillMm(elements, other);
        const hi2 = lo2 + other.height;
        const overlapZ = Math.min(hi1, hi2) - Math.max(lo1, lo2);
        if (overlapZ <= OPENING_TOL_MM) continue;

        const midS = (Math.max(spanStart, a2) + Math.min(spanEnd, b2)) / 2;
        const midPos = worldPointAlongWall(host, midS);
        const midZ = hostFloorMm + wallBaseAtMm(host, midS) + (Math.max(lo1, lo2) + Math.min(hi1, hi2)) / 2;
        ctx.emit({
          rule: "envelope-opening-geometry",
          severity: "error",
          elementIds: [el.id, other.id],
          at: { level, x_ft: feet(midPos.x), y_ft: feet(midPos.y), z_ft: feet(midZ) },
          message: clip(`${opLabel} and ${openingLabel(other)} overlap on ${hostLabel}`),
          fix: {
            tool: "bim_run_script",
            hint: "reposition or narrow one of the overlapping openings on the host wall",
          },
        });
      }
    },
  },
  {
    id: "envelope-missing-thermal-zone",
    version: 1,
    pack: "coordination",
    severity: "info",
    title: "A space is unassigned to any thermal zone or lacks a pinned SpaceUseRef inside a thermal zone",
    scope: "element",
    kinds: ["space"],
    reads: ["zone"],
    available: (ctx) => {
      for (const el of elementsOfKind(ctx.model.elements, "zone", "space")) {
        if (el.kind === "zone" && el.purpose === "thermal") return null;
        if (el.kind === "space" && el.bounds.kind !== "none") return null;
      }
      return "No thermal zones or drawn spaces in this model yet";
    },
    run: (ctx, el) => {
      if (el.kind !== "space") return;
      const tz = thermalZoneIndexOf(ctx.model.elements);
      if (!tz.hasThermalZones) return;

      const outlines = validSpaceOutlines(ctx.model.elements, el);
      const inThermalZone = tz.zonedSpaceIds.has(el.id);

      if (!inThermalZone) {
        if (outlines.length === 0) return;
        ctx.emit({
          rule: "envelope-missing-thermal-zone",
          severity: "info",
          elementIds: [el.id],
          at: elementAtPoint(ctx, el),
          message: clip(`${spaceLabel(el)} has a footprint but is not assigned to any thermal zone`),
          fix: {
            tool: "bim_run_script",
            hint: "add the space to a thermal zone (zone with purpose 'thermal')",
          },
        });
        return;
      }

      if (!el.use || !el.use.useId) {
        ctx.emit({
          rule: "envelope-missing-thermal-zone",
          severity: "info",
          elementIds: [el.id],
          at: elementAtPoint(ctx, el),
          message: clip(`${spaceLabel(el)} is in a thermal zone but has no pinned space use (SpaceUseRef)`),
          fix: {
            tool: "bim_run_script",
            hint: "assign a SpaceUseRef (use) to the space for occupancy, lighting, and equipment schedules",
          },
        });
      }
    },
  },
];
