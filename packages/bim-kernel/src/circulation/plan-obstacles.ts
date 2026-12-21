// SPDX-License-Identifier: Apache-2.0
/**
 * What stands in the way of someone moving across one level: the plan outline of
 * every body on that level that reaches into a height band above its floor.
 *
 * The outlines come from the same bodies the drawings and the 3D view use, so a
 * route sees what a person sees on screen:
 *  - a wall, column, run or part: its solid (`elementSolid`). A wall's solid is
 *    already cut at each opening, with the head piece above it, so a door is a gap
 *    while the band stays below its head and a window is not a gap below its sill;
 *  - a component (furniture, casework and the like): the body its class draws when
 *    an add-on draws one (which may sit wholly below the floor), else the box it is drawn as
 *    in 3D (`component-box.ts`), turned by its rotation.
 *
 * Every outline is convex. It is graded "exact" when it is the body's own plan
 * shape across the whole band (an upright prism, an upright box), and "outer" when
 * it is the plan hull of a body that is not upright (a sloped piece, a mesh): an
 * outer outline is never smaller than the body, so a passage it leaves open is open.
 * A component whose category has no height of its own is taken as filling the
 * whole band ("outer"). A body this read cannot take is listed in `unread`, never
 * dropped: a caller must not call a route clear while anything is unread.
 *
 * Openings are not obstacles: their gap is in the host wall's solid, and a leaf
 * opens. Elements on other levels are not read.
 */
import { componentBaseMm, componentHeightMm } from "../elements/component-box";
import { elementSolid, kindHasBody } from "../drawing/solids";
import { levelOf } from "../fields/providers/level-room";
import { componentPlanOutline, convexHullCcw } from "../geometry";
import { elementValues } from "../store";
import type { BimElement, ModelState, Vec2 } from "../types";

export interface PlanObstacle {
  /** The element's id, or the id a caller gave a declared zone. */
  readonly id: string;
  /** Convex, counter-clockwise, world millimetres. */
  readonly outline: readonly Vec2[];
  readonly grade: "exact" | "outer";
}

/** A door on the level: where its gap is in its host wall. */
export interface PlanOpening {
  readonly id: string;
  readonly mark: string;
  /** The middle of the gap on the wall's line. */
  readonly center: Vec2;
  /** Unit vector along the host wall. */
  readonly along: Vec2;
  /** The opening's width, mm (as stored: a nominal width, not a measured clear width). */
  readonly widthMm: number;
  /** The host wall's thickness, mm. */
  readonly depthMm: number;
}

export interface PlanObstacleRead {
  readonly levelId: string;
  /** The band read, world millimetres (the level's floor plus the band asked for). */
  readonly bandMm: { readonly bottom: number; readonly top: number };
  readonly obstacles: readonly PlanObstacle[];
  /** Elements on the level with a body this read could not take. */
  readonly unread: readonly string[];
  /** Doors whose host wall is on the level: their gaps are already open in the walls' outlines. */
  readonly openings: readonly PlanOpening[];
}

/** The band above a level's floor, in millimetres: `bottomMm` up to `topMm`. */
export interface HeightBand {
  readonly bottomMm: number;
  readonly topMm: number;
}

const EPS = 1e-6;

/** Convex hull, counter-clockwise, no repeated or collinear points (monotone chain). */
export function convexHull2D(points: readonly Vec2[]): Vec2[] {
  return convexHullCcw(points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
}

/** Kinds the kernel itself builds a solid for (elementSolid), beyond kinds with a registered body. */
const KERNEL_SOLID_KINDS: ReadonlySet<string> = new Set(["wall", "column", "beam"]);

/** Whether a kind is expected to have a body: one without a solid is then unread, not empty. */
function expectsBody(el: BimElement): boolean {
  return kindHasBody(el.kind) || KERNEL_SOLID_KINDS.has(el.kind);
}

/**
 * The plan outlines of every body on `levelId` that reaches into `band` above the
 * level's floor. Reads the whole level once; call it once per check, not per route.
 */
export function planObstaclesInBand(model: ModelState, levelId: string, band: HeightBand): PlanObstacleRead {
  const level = model.elements[levelId];
  if (!level || level.kind !== "level") throw new Error(`No level ${levelId} in the model.`);
  if (!(Number.isFinite(band.bottomMm) && Number.isFinite(band.topMm) && band.topMm > band.bottomMm)) {
    throw new Error("A height band needs a finite bottom below a finite top.");
  }
  const floor = level.elevationMm;
  const bottom = floor + band.bottomMm, top = floor + band.topMm;
  const inBand = (lo: number, hi: number) => hi > bottom + EPS && lo < top - EPS;
  const obstacles: PlanObstacle[] = [];
  const unread: string[] = [];
  const openings: PlanOpening[] = [];

  for (const el of elementValues(model.elements)) {
    if (el.kind === "opening") {
      const host = model.elements[el.hostId];
      if (el.openingType !== "door" || host?.kind !== "wall" || ("deleted" in el && el.deleted)) continue;
      if (levelOf(model.elements, host)?.id !== levelId) continue;
      const L = Math.hypot(host.end.x - host.start.x, host.end.y - host.start.y);
      if (!(L > 0)) continue;
      const along = { x: (host.end.x - host.start.x) / L, y: (host.end.y - host.start.y) / L };
      const center = { x: host.start.x + along.x * el.offset, y: host.start.y + along.y * el.offset };
      openings.push({ id: el.id, mark: el.mark, center, along, widthMm: el.width, depthMm: host.thickness });
      continue;
    }
    if (el.kind === "level") continue;
    if ("deleted" in el && el.deleted) continue;
    if (levelOf(model.elements, el)?.id !== levelId) continue;

    // A body its class draws (an add-on's, which may sit below the floor) comes first, as in the 3D view.
    const solid = elementSolid(model, el, floor);
    if (!solid && el.kind === "component") {
      const outline = convexHull2D(componentPlanOutline(el));
      if (outline.length < 3) { unread.push(el.id); continue; }
      const height = componentHeightMm(el);
      // No height known: it may stand anywhere in the band, so it fills it.
      if (height === null) { obstacles.push({ id: el.id, outline, grade: "outer" }); continue; }
      const base = floor + componentBaseMm(el);
      if (inBand(base, base + height)) obstacles.push({ id: el.id, outline, grade: "exact" });
      continue;
    }
    if (!solid) {
      if (expectsBody(el)) unread.push(el.id);
      continue;
    }
    for (const piece of solid.pieces) {
      const ring = [...piece.r0, ...piece.r1];
      let lo = Infinity, hi = -Infinity;
      for (const p of ring) { lo = Math.min(lo, p.z); hi = Math.max(hi, p.z); }
      if (!inBand(lo, hi)) continue;
      const outline = convexHull2D(ring);
      if (outline.length < 3) continue; // a body with no plan area (a line) cannot narrow a passage below its own nothing
      const upright = piece.r0.length === piece.r1.length &&
        piece.r0.every((p, i) => Math.abs(p.x - piece.r1[i]!.x) < 1e-3 && Math.abs(p.y - piece.r1[i]!.y) < 1e-3);
      obstacles.push({ id: el.id, outline, grade: upright ? "exact" : "outer" });
    }
    const mesh = solid.mesh?.positions;
    if (mesh && mesh.length >= 9) {
      let lo = Infinity, hi = -Infinity;
      const pts: Vec2[] = [];
      for (let i = 0; i + 2 < mesh.length; i += 3) {
        lo = Math.min(lo, mesh[i + 2]!); hi = Math.max(hi, mesh[i + 2]!);
        pts.push({ x: mesh[i]!, y: mesh[i + 1]! });
      }
      if (inBand(lo, hi)) {
        const outline = convexHull2D(pts);
        if (outline.length >= 3) obstacles.push({ id: el.id, outline, grade: "outer" });
      }
    }
  }
  return { levelId, bandMm: { bottom, top }, obstacles, unread: unread.sort(), openings: openings.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) };
}

/** Whether two convex outlines overlap by more than `tolMm` (separating axes). */
function overlaps(a: readonly Vec2[], b: readonly Vec2[], tolMm: number): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!, q = poly[(i + 1) % poly.length]!;
      const len = Math.hypot(q.x - p.x, q.y - p.y);
      if (len < 1e-9) continue;
      const nx = -(q.y - p.y) / len, ny = (q.x - p.x) / len;
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const v of a) { const d = v.x * nx + v.y * ny; a0 = Math.min(a0, d); a1 = Math.max(a1, d); }
      for (const v of b) { const d = v.x * nx + v.y * ny; b0 = Math.min(b0, d); b1 = Math.max(b1, d); }
      if (Math.min(a1, b1) - Math.max(a0, b0) <= tolMm) return false;
    }
  }
  return true;
}

/** A door's opening in plan: its width along the wall by the wall's thickness plus `reachMm` past each face, counter-clockwise. */
export function openingOutline(o: PlanOpening, reachMm = 0): Vec2[] {
  const a = o.along, n = { x: -a.y, y: a.x }, h = o.widthMm / 2, d = o.depthMm / 2 + Math.max(0, reachMm);
  const at = (u: number, v: number): Vec2 => ({ x: o.center.x + a.x * u + n.x * v, y: o.center.y + a.y * u + n.y * v });
  return convexHull2D([at(-h, -d), at(h, -d), at(h, d), at(-h, d)]);
}

/**
 * The bodies standing in a doorway within the band read: each door with anything
 * overlapping its opening, carried `reachMm` past each face of the wall (the
 * approach a body passes through), by more than 1 mm, and what. The host wall's
 * pieces beside the gap only touch it, so they are not listed; its head over the
 * gap is, when the band reaches above the head (the door is too low for the band).
 */
export function doorwayObstructions(read: PlanObstacleRead, reachMm = 0): { readonly opening: string; readonly by: readonly string[] }[] {
  const out: { opening: string; by: string[] }[] = [];
  const boxes = read.obstacles.map((ob) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of ob.outline) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    return { ob, x0, y0, x1, y1 };
  });
  for (const o of read.openings) {
    const rect = openingOutline(o, reachMm);
    const rx0 = Math.min(...rect.map((p) => p.x)), rx1 = Math.max(...rect.map((p) => p.x)), ry0 = Math.min(...rect.map((p) => p.y)), ry1 = Math.max(...rect.map((p) => p.y));
    const near = boxes.filter((b) => b.ob.outline.length >= 3 && b.x0 < rx1 && b.x1 > rx0 && b.y0 < ry1 && b.y1 > ry0);
    const by = [...new Set(near.filter((b) => overlaps(rect, b.ob.outline, 1)).map((b) => b.ob.id))].sort();
    if (by.length) out.push({ opening: o.id, by });
  }
  return out;
}
