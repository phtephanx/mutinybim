/**
 * Camera interior enclosure detection and windowless-room lighting decoupling.
 *
 * Pure, indexed-lookup helpers (no full scans of `model.elements` and no Three.js
 * dependency) that determine whether the 3D camera is inside a modeled `Space`
 * and whether that space lacks exterior windows / glazed curtain walls so indoor
 * illumination stays calibrated across outdoor time-of-day presets.
 */
import {
  elementsOfKind,
  elementTypeValue,
  nextStoryLevel,
  normalizeLevelName,
  recordsOfKinds,
  resolveElementMaterial,
  spaceOutlines,
  type Level,
  type MaterialDef,
  type ModelState,
  type Opening,
  type Space,
  type Vec2,
  type Wall,
} from "@permitzip/bim-kernel";
import { MM } from "./coords";
import type { ScenePresetConfig } from "./scene-lighting";

export interface CameraEnclosureState {
  readonly enclosed: boolean;
  readonly windowless: boolean;
  readonly spaceId: string | null;
  readonly spaceName: string | null;
}

const UNENCLOSED: CameraEnclosureState = {
  enclosed: false,
  windowless: false,
  spaceId: null,
  spaceName: null,
};

const DEFAULT_CEILING_HEIGHT_MM = 4200;
const LEVEL_MATCH_TOL_MM = 500;
const BOUNDARY_PROXIMITY_MM = 600;
const MIN_WALL_BORDER_OVERLAP_MM = 200;
const GLAZED_WALL_TYPE_RE = /\b(curtain|storefront|glass|glazed|window\s*wall)\b/i;
const GLAZED_MATERIAL_RE = /\b(glass|glazing|storefront|curtain)\b/i;

interface OutlineBox {
  readonly outline: readonly Vec2[];
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly areaMm2: number;
}

interface IndexedSpace {
  readonly space: Space;
  readonly floorMm: number;
  readonly topMm: number;
  readonly outlines: readonly OutlineBox[];
  readonly totalAreaMm2: number;
  readonly boundaryWallIds: ReadonlySet<string>;
}

interface IndexedWindow {
  readonly position: Vec2;
  readonly floorMm: number;
  readonly hostWallId: string | null;
  readonly hostWall: Wall | null;
  readonly explicitExterior: boolean;
  readonly explicitInterior: boolean;
  readonly toleranceMm: number;
}

interface IndexedGlazedWall {
  readonly wall: Wall;
  readonly floorMm: number;
  readonly topMm: number;
  readonly toleranceMm: number;
}

interface EnclosureIndex {
  readonly spaces: readonly IndexedSpace[];
  readonly windows: readonly IndexedWindow[];
  readonly glazedWalls: readonly IndexedGlazedWall[];
  readonly windowlessCache: Map<string, boolean>;
}

const enclosureIndexCache = new WeakMap<ModelState["elements"], EnclosureIndex>();

function isGlazingMaterialDef(mat: MaterialDef | null | undefined): boolean {
  if (!mat) return false;
  if (mat.category === "glazing" || mat.pattern === "glass") return true;
  if (typeof mat.visibleTransmittance === "number" && mat.visibleTransmittance > 0.1) return true;
  if (typeof mat.transmission === "number" && mat.transmission > 0.1) return true;
  if (typeof mat.opacity === "number" && mat.opacity < 0.7) return true;
  // A display colour's name says nothing of what the surface is ("Glass wool board").
  return !mat.displayColorOnly && GLAZED_MATERIAL_RE.test(`${mat.id} ${mat.name}`);
}

function isGlazedOrCurtainWall(model: ModelState, wall: Wall): boolean {
  const rawFn = elementTypeValue(model.elements, wall, "architecture.wall_function");
  if (typeof rawFn === "string" && rawFn.trim().toUpperCase() === "CURTAIN") return true;
  if (GLAZED_WALL_TYPE_RE.test(wall.wallType)) return true;
  return isGlazingMaterialDef(resolveElementMaterial(model, wall));
}

function isWindowOpening(model: ModelState, opening: Opening): boolean {
  const t = String(opening.openingType).trim().toLowerCase();
  if (t === "window" || t === "skylight" || t === "glazing" || t === "curtain_wall") return true;
  if (t === "door") return false;
  return isGlazingMaterialDef(resolveElementMaterial(model, opening));
}

function buildLevelLookup(levels: readonly Level[]): {
  readonly byId: ReadonlyMap<string, Level>;
  readonly byExactName: ReadonlyMap<string, Level>;
  readonly byNormName: ReadonlyMap<string, Level>;
} {
  const byId = new Map<string, Level>();
  const byExactName = new Map<string, Level>();
  const byNormName = new Map<string, Level>();
  for (let i = 0; i < levels.length; i++) {
    const lvl = levels[i]!;
    byId.set(lvl.id, lvl);
    if (!byExactName.has(lvl.name)) byExactName.set(lvl.name, lvl);
    const norm = normalizeLevelName(lvl.name);
    if (norm && !byNormName.has(norm)) byNormName.set(norm, lvl);
  }
  return { byId, byExactName, byNormName };
}

function resolveFloorMm(
  lookup: ReturnType<typeof buildLevelLookup>,
  levelId: string | undefined,
  partitionLevel: string | undefined,
): number {
  if (levelId) {
    const byId = lookup.byId.get(levelId);
    if (byId) return byId.elevationMm;
  }
  if (partitionLevel) {
    const exact = lookup.byExactName.get(partitionLevel) ?? lookup.byId.get(partitionLevel);
    if (exact) return exact.elevationMm;
    const norm = lookup.byNormName.get(normalizeLevelName(partitionLevel));
    if (norm) return norm.elevationMm;
  }
  return 0;
}

function outlineAreaAbsMm2(poly: readonly Vec2[]): number {
  if (poly.length < 3) return 0;
  let sum = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const pi = poly[i]!;
    const pj = poly[j]!;
    sum += pj.x * pi.y - pi.x * pj.y;
  }
  return Math.abs(sum) * 0.5;
}

function makeOutlineBox(outline: readonly Vec2[]): OutlineBox | null {
  if (outline.length < 3) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < outline.length; i++) {
    const p = outline[i]!;
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  if (!Number.isFinite(minX)) return null;
  const areaMm2 = outlineAreaAbsMm2(outline);
  if (areaMm2 <= 1) return null;
  return { outline, minX, maxX, minY, maxY, areaMm2 };
}

/** 2D ray-casting point-in-polygon check in kernel plan millimetres. */
function pointInPolygon2d(px: number, py: number, poly: readonly Vec2[]): boolean {
  if (poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const pi = poly[i]!;
    const pj = poly[j]!;
    const yi = pi.y;
    const yj = pj.y;
    if ((yi > py) !== (yj > py)) {
      const xIntersect = ((pj.x - pi.x) * (py - yi)) / (yj - yi) + pi.x;
      if (px < xIntersect) inside = !inside;
    }
  }
  return inside;
}

function pointInsideOutlineBox(px: number, py: number, box: OutlineBox): boolean {
  if (px < box.minX || px > box.maxX || py < box.minY || py > box.maxY) return false;
  return pointInPolygon2d(px, py, box.outline);
}

function pointToSegmentDistMm(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function pointNearOutlineBoundary(px: number, py: number, box: OutlineBox, tolMm: number): boolean {
  if (px < box.minX - tolMm || px > box.maxX + tolMm || py < box.minY - tolMm || py > box.maxY + tolMm) {
    return false;
  }
  const poly = box.outline;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j]!;
    const b = poly[i]!;
    if (pointToSegmentDistMm(px, py, a.x, a.y, b.x, b.y) <= tolMm) return true;
  }
  return false;
}

/** True when a wall segment runs along (not merely corner-touching) an edge of the space outline. */
function wallBordersOutlineBox(wall: Wall, box: OutlineBox, tolMm: number): boolean {
  const wMinX = Math.min(wall.start.x, wall.end.x);
  const wMaxX = Math.max(wall.start.x, wall.end.x);
  const wMinY = Math.min(wall.start.y, wall.end.y);
  const wMaxY = Math.max(wall.start.y, wall.end.y);
  if (wMaxX < box.minX - tolMm || wMinX > box.maxX + tolMm || wMaxY < box.minY - tolMm || wMinY > box.maxY + tolMm) {
    return false;
  }
  const wdx = wall.end.x - wall.start.x;
  const wdy = wall.end.y - wall.start.y;
  const wallLen = Math.hypot(wdx, wdy);
  if (wallLen <= 1e-6) return false;
  const wux = wdx / wallLen;
  const wuy = wdy / wallLen;

  const poly = box.outline;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j]!;
    const b = poly[i]!;
    const edx = b.x - a.x;
    const edy = b.y - a.y;
    const edgeLen = Math.hypot(edx, edy);
    if (edgeLen <= 1e-6) continue;
    const eux = edx / edgeLen;
    const euy = edy / edgeLen;

    // Require wall and boundary edge to be nearly parallel (within ~25 deg)
    const cosAngle = Math.abs(wux * eux + wuy * euy);
    if (cosAngle < 0.9) continue;

    // Project wall endpoints onto the edge line
    const t0 = (wall.start.x - a.x) * eux + (wall.start.y - a.y) * euy;
    const t1 = (wall.end.x - a.x) * eux + (wall.end.y - a.y) * euy;
    const lo = Math.max(0, Math.min(t0, t1));
    const hi = Math.min(edgeLen, Math.max(t0, t1));
    const minOverlap = Math.min(MIN_WALL_BORDER_OVERLAP_MM, 0.5 * Math.min(wallLen, edgeLen));
    if (hi - lo < minOverlap) continue;

    // Measure perpendicular distance from the overlapping wall midpoint to the edge
    const midEdgeT = (lo + hi) * 0.5;
    const edgeMidX = a.x + eux * midEdgeT;
    const edgeMidY = a.y + euy * midEdgeT;
    if (pointToSegmentDistMm(edgeMidX, edgeMidY, wall.start.x, wall.start.y, wall.end.x, wall.end.y) <= tolMm) {
      return true;
    }
  }
  return false;
}

function readAddonWindowPosition(raw: unknown): Vec2 | null {
  if (typeof raw !== "object" || raw === null) return null;
  const rec = raw as Record<string, unknown>;
  const pos = rec["position"];
  if (typeof pos === "object" && pos !== null) {
    const p = pos as Record<string, unknown>;
    if (typeof p["x"] === "number" && typeof p["y"] === "number" && Number.isFinite(p["x"]) && Number.isFinite(p["y"])) {
      return { x: p["x"], y: p["y"] };
    }
  }
  const start = rec["start"];
  const end = rec["end"];
  if (typeof start === "object" && start !== null && typeof end === "object" && end !== null) {
    const s = start as Record<string, unknown>;
    const e = end as Record<string, unknown>;
    if (
      typeof s["x"] === "number" &&
      typeof s["y"] === "number" &&
      typeof e["x"] === "number" &&
      typeof e["y"] === "number"
    ) {
      return { x: (s["x"] + e["x"]) * 0.5, y: (s["y"] + e["y"]) * 0.5 };
    }
  }
  return null;
}

function getEnclosureIndex(model: ModelState): EnclosureIndex {
  const cached = enclosureIndexCache.get(model.elements);
  if (cached) return cached;

  const levels = elementsOfKind(model.elements, "level");
  const levelLookup = buildLevelLookup(levels);

  const rawSpaces = elementsOfKind(model.elements, "space");
  const spaces: IndexedSpace[] = [];
  for (let i = 0; i < rawSpaces.length; i++) {
    const space = rawSpaces[i]!;
    const rawOutlines = spaceOutlines(model.elements, space);
    const outlines: OutlineBox[] = [];
    let totalAreaMm2 = 0;
    for (let k = 0; k < rawOutlines.length; k++) {
      const box = makeOutlineBox(rawOutlines[k]!);
      if (box) {
        outlines.push(box);
        totalAreaMm2 += box.areaMm2;
      }
    }
    if (outlines.length === 0) continue;

    const boundLevelId = space.bounds.kind === "bounded" ? space.bounds.levelId : undefined;
    const floorMm = resolveFloorMm(levelLookup, space.levelId ?? boundLevelId, space.partition?.level);
    const nextLevel = nextStoryLevel(levels, floorMm);
    const storyHeightMm =
      nextLevel && nextLevel.elevationMm > floorMm
        ? nextLevel.elevationMm - floorMm
        : DEFAULT_CEILING_HEIGHT_MM;
    const heightMm =
      typeof space.ceilingHeightMm === "number" && Number.isFinite(space.ceilingHeightMm) && space.ceilingHeightMm > 0
        ? space.ceilingHeightMm
        : typeof space.slabToSlabMm === "number" && Number.isFinite(space.slabToSlabMm) && space.slabToSlabMm > 0
          ? space.slabToSlabMm
          : storyHeightMm;

    const boundaryWallIds = new Set<string>();
    if (space.bounds.kind === "bounded") {
      for (let b = 0; b < space.bounds.boundary.length; b++) {
        boundaryWallIds.add(space.bounds.boundary[b]!.elementId);
      }
    }

    spaces.push({
      space,
      floorMm,
      topMm: floorMm + heightMm,
      outlines,
      totalAreaMm2,
      boundaryWallIds,
    });
  }

  const rawWalls = elementsOfKind(model.elements, "wall");
  const wallById = new Map<string, Wall>();
  const glazedWalls: IndexedGlazedWall[] = [];
  for (let i = 0; i < rawWalls.length; i++) {
    const wall = rawWalls[i]!;
    wallById.set(wall.id, wall);
    if (isGlazedOrCurtainWall(model, wall)) {
      const floorMm = resolveFloorMm(levelLookup, undefined, wall.partition?.level);
      const wallHeight = Number.isFinite(wall.height) && wall.height > 0 ? wall.height : DEFAULT_CEILING_HEIGHT_MM;
      glazedWalls.push({
        wall,
        floorMm,
        topMm: floorMm + wallHeight,
        toleranceMm: Math.max(wall.thickness, BOUNDARY_PROXIMITY_MM),
      });
    }
  }

  const windows: IndexedWindow[] = [];
  const rawOpenings = elementsOfKind(model.elements, "opening");
  for (let i = 0; i < rawOpenings.length; i++) {
    const opening = rawOpenings[i]!;
    if (!isWindowOpening(model, opening)) continue;
    const hostWall = wallById.get(opening.hostId) ?? null;
    const rawWallFn = hostWall ? elementTypeValue(model.elements, hostWall, "architecture.wall_function") : undefined;
    const wallFn = typeof rawWallFn === "string" ? rawWallFn.trim().toUpperCase() : "";
    const wallTypeLower = hostWall ? hostWall.wallType.toLowerCase() : "";
    const explicitExterior =
      wallFn === "EXTERIOR" ||
      wallFn === "CURTAIN" ||
      /\bexterior\b/.test(wallTypeLower);
    const explicitInterior =
      wallFn === "INTERIOR" ||
      (!explicitExterior && /\binterior\b/.test(wallTypeLower));
    const floorMm = resolveFloorMm(
      levelLookup,
      undefined,
      opening.partition?.level ?? hostWall?.partition?.level,
    );
    windows.push({
      position: opening.position,
      floorMm,
      hostWallId: opening.hostId,
      hostWall,
      explicitExterior,
      explicitInterior,
      toleranceMm: Math.max(hostWall ? hostWall.thickness : 0, BOUNDARY_PROXIMITY_MM),
    });
  }

  // Also check any add-on elements registered under kind "window" through the same chunk index.
  const addonWindows = recordsOfKinds(model.elements, ["window"]);
  for (let i = 0; i < addonWindows.length; i++) {
    const rec = addonWindows[i]!;
    const pos = readAddonWindowPosition(rec);
    if (!pos) continue;
    const floorMm = resolveFloorMm(levelLookup, undefined, rec.partition?.level);
    windows.push({
      position: pos,
      floorMm,
      hostWallId: null,
      hostWall: null,
      explicitExterior: false,
      explicitInterior: false,
      toleranceMm: BOUNDARY_PROXIMITY_MM,
    });
  }

  const index: EnclosureIndex = { spaces, windows, glazedWalls, windowlessCache: new Map() };
  enclosureIndexCache.set(model.elements, index);
  return index;
}

function pointInAnySpaceOnFloor(index: EnclosureIndex, px: number, py: number, floorMm: number): boolean {
  for (let i = 0; i < index.spaces.length; i++) {
    const entry = index.spaces[i]!;
    if (Math.abs(entry.floorMm - floorMm) > LEVEL_MATCH_TOL_MM) continue;
    for (let k = 0; k < entry.outlines.length; k++) {
      if (pointInsideOutlineBox(px, py, entry.outlines[k]!)) return true;
    }
  }
  return false;
}

function isExteriorWindow(index: EnclosureIndex, win: IndexedWindow): boolean {
  if (win.explicitExterior) return true;
  const host = win.hostWall;
  if (host) {
    const dx = host.end.x - host.start.x;
    const dy = host.end.y - host.start.y;
    const len = Math.hypot(dx, dy);
    if (len > 1e-6) {
      const nx = -dy / len;
      const ny = dx / len;
      const probeDist = Math.max(host.thickness, 300) + 200;
      const sideAInside = pointInAnySpaceOnFloor(
        index,
        win.position.x + nx * probeDist,
        win.position.y + ny * probeDist,
        win.floorMm,
      );
      const sideBInside = pointInAnySpaceOnFloor(
        index,
        win.position.x - nx * probeDist,
        win.position.y - ny * probeDist,
        win.floorMm,
      );
      // Both sides lie inside modeled spaces => interior borrowed-light window.
      if (sideAInside && sideBInside) return false;
      // One side opens to unmodeled exterior => exterior daylight window.
      if (sideAInside !== sideBInside) return !win.explicitInterior;
    }
  }
  return !win.explicitInterior;
}

function spaceIsWindowless(index: EnclosureIndex, target: IndexedSpace): boolean {
  const cached = index.windowlessCache.get(target.space.id);
  if (cached !== undefined) return cached;
  let windowless = true;
  // 1. Check exterior window elements near the space's boundary.
  for (let i = 0; i < index.windows.length; i++) {
    const win = index.windows[i]!;
    if (Math.abs(win.floorMm - target.floorMm) > LEVEL_MATCH_TOL_MM) continue;
    const hostedOnBoundary = win.hostWallId !== null && target.boundaryWallIds.has(win.hostWallId);
    const nearBoundary =
      hostedOnBoundary ||
      target.outlines.some((box) => pointNearOutlineBoundary(win.position.x, win.position.y, box, win.toleranceMm));
    if (!nearBoundary) continue;
    if (isExteriorWindow(index, win)) {
      windowless = false;
      break;
    }
  }

  // 2. Check curtain-wall / glazed walls bordering the space.
  if (windowless) {
    for (let i = 0; i < index.glazedWalls.length; i++) {
      const gw = index.glazedWalls[i]!;
      if (gw.topMm <= target.floorMm || gw.floorMm >= target.topMm) continue;
      if (target.boundaryWallIds.has(gw.wall.id)) {
        windowless = false;
        break;
      }
      if (target.outlines.some((box) => wallBordersOutlineBox(gw.wall, box, gw.toleranceMm))) {
        windowless = false;
        break;
      }
    }
  }

  index.windowlessCache.set(target.space.id, windowless);
  return windowless;
}

/**
 * Determine whether the 3D camera (in Three.js scene metres `[sx, sy, sz]`) sits
 * inside any modeled `Space` and whether that space is windowless.
 */
export function detectCameraInteriorEnclosure(
  model: ModelState | null | undefined,
  cameraPosScene: readonly [number, number, number],
): CameraEnclosureState {
  if (!model) return UNENCLOSED;
  const [sx, sy, sz] = cameraPosScene;
  if (!Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(sz)) return UNENCLOSED;

  // Inverse of `kernelToScene(x, y, elevMm) = [x * MM, elevMm * MM, -y * MM]`
  const camX = sx / MM;
  const camY = -sz / MM;
  const camZ = sy / MM;

  const index = getEnclosureIndex(model);
  if (index.spaces.length === 0) return UNENCLOSED;

  // Prefer the smallest-area containing space when nested/overlapping spaces exist.
  let matched: IndexedSpace | null = null;
  for (let i = 0; i < index.spaces.length; i++) {
    const entry = index.spaces[i]!;
    if (camZ < entry.floorMm || camZ > entry.topMm) continue;
    let inside = false;
    for (let k = 0; k < entry.outlines.length; k++) {
      if (pointInsideOutlineBox(camX, camY, entry.outlines[k]!)) {
        inside = true;
        break;
      }
    }
    if (!inside) continue;
    if (!matched || entry.totalAreaMm2 < matched.totalAreaMm2) {
      matched = entry;
    }
  }

  if (!matched) return UNENCLOSED;

  const nameTrimmed = matched.space.name.trim();
  const numberTrimmed = matched.space.number.trim();
  const spaceName = nameTrimmed !== "" ? nameTrimmed : numberTrimmed !== "" ? numberTrimmed : null;

  return {
    enclosed: true,
    windowless: spaceIsWindowless(index, matched),
    spaceId: matched.space.id,
    spaceName,
  };
}

/**
 * Adjust a `ScenePresetConfig` for the camera's interior enclosure state:
 * - Windowless enclosed interior: decouple interior illumination from outdoor
 *   dusk/night/dawn sky drops while blocking outdoor sun leak and preserving
 *   `sunShadows` (and respecting emergency `blackoutOnly` darkness).
 * - Daylit enclosed interior: gently boost `emitterFactor` so interior fixtures
 *   stay visible alongside daylight.
 * - Unenclosed / exterior camera: return `config` unchanged.
 */
export function applyInteriorEnclosureLighting(
  config: ScenePresetConfig,
  enclosure: CameraEnclosureState,
): ScenePresetConfig {
  if (!enclosure.enclosed) return config;

  if (enclosure.windowless) {
    if (config.blackoutOnly) {
      const clampedSun = Math.min(config.sunIntensity, 0.12);
      if (clampedSun === config.sunIntensity) return config;
      return {
        ...config,
        sunIntensity: clampedSun,
      };
    }

    const neutralInteriorPalette =
      config.mood !== "day"
        ? {
            hemiSkyHex: 0xf4f2ec,
            hemiGroundHex: 0x7c7a76,
            fillColorHex: 0xeae7e0,
          }
        : {};

    return {
      ...config,
      ...neutralInteriorPalette,
      hemiIntensity: Math.max(config.hemiIntensity, 0.62),
      fillIntensity: Math.max(config.fillIntensity, 0.42),
      envIntensity: Math.max(config.envIntensity, 0.45),
      sunIntensity: Math.min(config.sunIntensity, 0.12),
      exposure: Math.max(config.exposure, 1.0),
      emitterFactor: Math.max(config.emitterFactor, 1.25),
      sunShadows: config.sunShadows,
    };
  }

  if (config.blackoutOnly) return config;

  const boostedEmitter = Math.max(config.emitterFactor, 0.75);
  if (boostedEmitter === config.emitterFactor) return config;
  return {
    ...config,
    emitterFactor: boostedEmitter,
  };
}
