// SPDX-License-Identifier: Apache-2.0
import { elementsOfKind, flatSlabTopOffsetMm, openingSillMm, recordsOfKinds, slabIsSloped, unloadedMeshBoundsMm, type BimElement, type ModelState, type Slab, type Vec2 } from "@permitzip/bim-kernel";
import { elementShape, loftConvex, pointInPolygon, prismConvex, verticalSpan, type Aabb, type BodyRecord, type Convex, type P3 } from "@permitzip/bim-lint";
import { asStair, stairGeometry, stairLayout, STAIR_KIND, type StairLayout, type StairRecord } from "./kinds";
import { asRailing, railingSpec, RAILING_KIND } from "./railing";

/**
 * The model as the building-code checks read it: solids they can probe with
 * a vertical line (a deck's top, a beam's underside, a guard's top) and the
 * levels. One shape for both callers: a lint run reads the engine's own index
 * (`ctx.obstaclesNear`), a script reads the whole model. Stairs and railings
 * are add-on kinds the lint index has no body for, so both callers add them
 * from the same records here.
 *
 * Millimetres, world frame (plan x/y, z above project zero).
 */

type Elements = ModelState["elements"];

/** A wall opening in the wall's own frame: distance along the wall from its start, and absolute z. */
export interface WallHole {
  readonly from: number;
  readonly to: number;
  readonly zLo: number;
  readonly zHi: number;
}

export interface CodeSolid {
  /** Our element id, or `linked:<GlobalId>`. */
  readonly id: string;
  /** Element kind, or a linked element's kind ("slab", "beam", ...). */
  readonly kind: string;
  readonly box: Aabb;
  pieces(): readonly Convex[];
  /** Guard infill that lets air through (cable, picket or bar railing): open for ventilation, still a guard. */
  readonly airy?: boolean;
  /** A wall's line and its hosted openings, so a probe through a window or opening finds air. */
  readonly wall?: { readonly start: Vec2; readonly end: Vec2; readonly holes: readonly WallHole[] };
}

export interface CodeLevel {
  readonly id: string;
  readonly name: string;
  readonly elevationMm: number;
}

export interface CodeScene {
  readonly model: ModelState;
  /** Solids whose boxes meet `box`. */
  near(box: Aabb): readonly CodeSolid[];
  /** Levels, lowest first. */
  readonly levels: readonly CodeLevel[];
  /** Assumed grade under anything with no surface below it: the lowest level. */
  readonly gradeMm: number;
}

export interface Span {
  readonly solid: CodeSolid;
  readonly lo: number;
  readonly hi: number;
}

const STAIR_WAIST_MM = 215;
const RAILING_THICKNESS_MM = 50;
const AIRY_RAILINGS = new Set(["cable", "picket", "horizontal_bar"]);
const CELL_MM = 3000;

/** Kernel kinds the lint index builds a body for, which the code checks read. */
const SHAPED_KINDS = ["wall", "column", "beam", "slab", "part", "run_segment", "run_fitting", "opening"] as const;

/** A simple plan bucket grid for solids the lint index doesn't hold. */
class PlanGrid {
  private readonly cells = new Map<string, CodeSolid[]>();
  private readonly big: CodeSolid[] = [];
  add(solid: CodeSolid): void {
    const { min, max } = solid.box;
    const i0 = Math.floor(min.x / CELL_MM), i1 = Math.floor(max.x / CELL_MM);
    const j0 = Math.floor(min.y / CELL_MM), j1 = Math.floor(max.y / CELL_MM);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 4096) {
      this.big.push(solid);
      return;
    }
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const key = `${i},${j}`;
        const list = this.cells.get(key);
        if (list) list.push(solid);
        else this.cells.set(key, [solid]);
      }
    }
  }
  query(box: Aabb): CodeSolid[] {
    const out = new Set<CodeSolid>();
    const i0 = Math.floor(box.min.x / CELL_MM), i1 = Math.floor(box.max.x / CELL_MM);
    const j0 = Math.floor(box.min.y / CELL_MM), j1 = Math.floor(box.max.y / CELL_MM);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 65536) {
      for (const list of this.cells.values()) for (const s of list) if (overlaps(s.box, box)) out.add(s);
    } else {
      for (let i = i0; i <= i1; i++) {
        for (let j = j0; j <= j1; j++) {
          for (const s of this.cells.get(`${i},${j}`) ?? []) if (overlaps(s.box, box)) out.add(s);
        }
      }
    }
    for (const s of this.big) if (overlaps(s.box, box)) out.add(s);
    return [...out];
  }
}

export function overlaps(a: Aabb, b: Aabb): boolean {
  return a.min.x <= b.max.x && a.max.x >= b.min.x && a.min.y <= b.max.y && a.max.y >= b.min.y && a.min.z <= b.max.z && a.max.z >= b.min.z;
}

function boxOf(points: readonly P3[]): Aabb {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (const p of points) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.z < z0) z0 = p.z;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
    if (p.z > z1) z1 = p.z;
  }
  return { min: { x: x0, y: y0, z: z0 }, max: { x: x1, y: y1, z: z1 } };
}

export function levelsOf(elements: Elements): CodeLevel[] {
  const out: CodeLevel[] = [];
  for (const el of elementsOfKind(elements, "level")) {
    if (Number.isFinite(el.elevationMm)) out.push({ id: el.id, name: el.name, elevationMm: el.elevationMm });
  }
  return out.sort((a, b) => a.elevationMm - b.elevationMm || (a.id < b.id ? -1 : 1));
}

/** A stair's resolved flights and landings, or null when it has nowhere to rise to. */
export function resolvedStair(elements: Elements, stair: StairRecord): { readonly layout: StairLayout; readonly topLevelId: string } | null {
  const geometry = stairGeometry(stair, elements);
  const base = elements[stair.levelId];
  if (!geometry || base?.kind !== "level" || !(stair.widthMm > 0) || !(geometry.runMm > 0)) return null;
  return { layout: stairLayout(stair, geometry, base.elevationMm), topLevelId: geometry.topLevelId };
}

/** A flight as one solid: from its soffit to the line through its nosings. */
function flightPiece(f: StairLayout["flights"][number]): Convex {
  const slope = f.treadMm > 0 ? f.riserMm / f.treadMm : 0;
  const at = (d: number, side: number, z: number): P3 => ({
    x: f.start.x + f.u.x * d + f.n.x * (f.widthMm / 2) * side,
    y: f.start.y + f.u.y * d + f.n.y * (f.widthMm / 2) * side,
    z,
  });
  const top = (d: number) => f.z0 + f.riserMm + d * slope;
  const bottom = (d: number) => f.z0 + d * slope - STAIR_WAIST_MM;
  const ring = (d: number) => [at(d, 1, bottom(d)), at(d, -1, bottom(d)), at(d, -1, top(d)), at(d, 1, top(d))];
  return loftConvex(ring(0), ring(f.runMm));
}

function stairSolid(elements: Elements, el: BimElement): CodeSolid | null {
  const stair = asStair(el);
  const resolved = stair && resolvedStair(elements, stair);
  if (!resolved) return null;
  const pieces = [
    ...resolved.layout.flights.map(flightPiece),
    ...resolved.layout.landings.map((l) => prismConvex(l.outline, l.zBot, l.zTop)),
  ];
  return { id: el.id, kind: STAIR_KIND, box: boxOf(pieces.flatMap((p) => p.points)), pieces: () => pieces };
}

function railingSolid(elements: Elements, el: BimElement): CodeSolid | null {
  const railing = asRailing(el);
  if (!railing) return null;
  const level = elements[railing.levelId];
  if (level?.kind !== "level") return null;
  const spec = railingSpec(railing, elements);
  const z0 = level.elevationMm + spec.baseOffsetMm;
  const z1 = z0 + spec.heightMm;
  const half = RAILING_THICKNESS_MM / 2;
  const pieces: Convex[] = [];
  for (let i = 0; i + 1 < spec.path.length; i++) {
    const a = spec.path[i] as Vec2, b = spec.path[i + 1] as Vec2;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1) continue;
    const nx = (-(b.y - a.y) / len) * half, ny = ((b.x - a.x) / len) * half;
    pieces.push(prismConvex([{ x: a.x + nx, y: a.y + ny }, { x: b.x + nx, y: b.y + ny }, { x: b.x - nx, y: b.y - ny }, { x: a.x - nx, y: a.y - ny }], z0, z1));
  }
  if (pieces.length === 0 || !(spec.heightMm > 0)) return null;
  return { id: el.id, kind: RAILING_KIND, box: boxOf(pieces.flatMap((p) => p.points)), pieces: () => pieces, airy: AIRY_RAILINGS.has(spec.style) };
}

/**
 * Open holes hosted in each wall, in the wall's frame. A door or window
 * fills its hole (glazing and leaves stop a fall and the wind); a plain
 * opening leaves it open.
 */
function wallHoles(elements: Elements): Map<string, WallHole[]> {
  const out = new Map<string, WallHole[]>();
  for (const el of elementsOfKind(elements, "opening")) {
    if (el.openingType === "door" || el.openingType === "window") continue;
    const host = elements[el.hostId];
    if (host?.kind !== "wall" || !(el.width > 0) || !(el.height > 0)) continue;
    // Heights above the wall's own base; `withHoles` lifts them onto the wall.
    const sill = openingSillMm(el, elements);
    const hole = { from: el.offset - el.width / 2, to: el.offset + el.width / 2, zLo: sill, zHi: sill + el.height };
    const list = out.get(host.id);
    if (list) list.push(hole);
    else out.set(host.id, [hole]);
  }
  return out;
}

function withHoles(solid: CodeSolid, el: BimElement | undefined, holes: Map<string, WallHole[]>): CodeSolid {
  if (el?.kind !== "wall") return solid;
  const list = holes.get(el.id);
  if (!list || list.length === 0) return solid;
  const base = solid.box.min.z;
  const moved = list.map((h) => ({ ...h, zLo: h.zLo + base, zHi: h.zHi + base }));
  return { ...solid, wall: { start: el.start, end: el.end, holes: moved } };
}

/** Stairs and railings: the add-on solids the lint index holds no body for. */
function addOnSolids(elements: Elements, onSkipped?: (el: BimElement) => void): PlanGrid {
  const grid = new PlanGrid();
  for (const el of recordsOfKinds(elements, [STAIR_KIND, RAILING_KIND])) {
    const kind = String(el.kind);
    const solid = kind === STAIR_KIND ? stairSolid(elements, el) : kind === RAILING_KIND ? railingSolid(elements, el) : null;
    if (solid) grid.add(solid);
    else onSkipped?.(el);
  }
  return grid;
}

function sceneOf(model: ModelState, kernelNear: (box: Aabb) => readonly CodeSolid[], onSkipped?: (el: BimElement) => void): CodeScene {
  const levels = levelsOf(model.elements);
  const extras = addOnSolids(model.elements, onSkipped);
  return {
    model,
    levels,
    gradeMm: levels[0]?.elevationMm ?? 0,
    near: (box) => [...kernelNear(box), ...extras.query(box)],
  };
}

/** A script checking for an absence of solids can inspect bodies skipped by the index. */
export function modelScene(model: ModelState, onSkipped?: (el: BimElement) => void): CodeScene {
  const elements = model.elements;
  const holes = wallHoles(elements);
  const levelZ = new Map<string, number>();
  for (const l of levelsOf(elements)) levelZ.set(l.name.trim().toLowerCase(), l.elevationMm);
  const grid = new PlanGrid();
  for (const el of recordsOfKinds(elements, SHAPED_KINDS)) {
    let shape;
    try {
      shape = elementShape(elements, el, (name) => levelZ.get(name.trim().toLowerCase()) ?? null);
    } catch {
      shape = null;
    }
    if (!shape) {
      // For absence checks only, keep the recorded enclosure of an unloaded
      // mesh as uncertainty in its own neighbourhood, never as a solid.
      const box = onSkipped && el.kind === "part" && unloadedMeshBoundsMm(model, el);
      if (box) grid.add({ id: el.id, kind: el.kind, box, pieces: () => [] });
      else onSkipped?.(el);
      continue;
    }
    const pieces = shape.pieces;
    let cached: readonly Convex[] | null = null;
    grid.add(withHoles({ id: el.id, kind: el.kind, box: shape.box, pieces: () => (cached ??= safePieces(pieces)) }, el, holes));
  }
  return sceneOf(model, (box) => grid.query(box), onSkipped);
}

/** A lint run's scene: the engine's own index for kernel bodies and linked obstacles. */
export function lintScene(model: ModelState, obstaclesNear: (box: Aabb) => readonly BodyRecord[]): CodeScene {
  const elements = model.elements;
  let holes: Map<string, WallHole[]> | null = null;
  const solids = new Map<string, CodeSolid>();
  return sceneOf(model, (box) => obstaclesNear(box).flatMap((b): CodeSolid[] => {
    const id = b.elementId ?? (b.linked ? `linked:${b.linked.globalId}` : b.key);
    const known = solids.get(id);
    if (known) return [known];
    const el = b.elementId ? elements[b.elementId] : undefined;
    const kind = el?.kind ?? b.linkedKind ?? "other";
    let cached: readonly Convex[] | null = null;
    const base: CodeSolid = { id, kind, box: b.box, pieces: () => (cached ??= safePieces(() => b.pieces())) };
    const solid = el?.kind === "wall" ? withHoles(base, el, (holes ??= wallHoles(elements))) : base;
    solids.set(id, solid);
    return [solid];
  }));
}

function safePieces(read: () => readonly Convex[]): readonly Convex[] {
  try {
    return read();
  } catch {
    return [];
  }
}

/** Where a vertical line at (x, y) passes through a solid, as intervals (a wall's opening splits its span). */
export function solidSpans(solid: CodeSolid, x: number, y: number): { lo: number; hi: number }[] {
  const out: { lo: number; hi: number }[] = [];
  for (const piece of solid.pieces()) {
    const s = verticalSpan(piece, x, y, 0.5);
    if (s) out.push({ lo: s.lo, hi: s.hi });
  }
  const wall = solid.wall;
  if (!wall || out.length === 0) return out;
  const dx = wall.end.x - wall.start.x, dy = wall.end.y - wall.start.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return out;
  const along = ((x - wall.start.x) * dx + (y - wall.start.y) * dy) / len;
  let spans = out;
  for (const h of wall.holes) {
    if (along < h.from || along > h.to) continue;
    spans = spans.flatMap((s) => {
      if (h.zHi <= s.lo || h.zLo >= s.hi) return [s];
      const parts: { lo: number; hi: number }[] = [];
      if (h.zLo > s.lo) parts.push({ lo: s.lo, hi: h.zLo });
      if (h.zHi < s.hi) parts.push({ lo: h.zHi, hi: s.hi });
      return parts;
    });
  }
  return spans;
}

/** Every solid a vertical line at (x, y) passes through between `zMin` and `zMax`. */
export function spansAt(scene: CodeScene, x: number, y: number, zMin: number, zMax: number, keep?: (solid: CodeSolid) => boolean): Span[] {
  const box: Aabb = { min: { x: x - 1, y: y - 1, z: zMin }, max: { x: x + 1, y: y + 1, z: zMax } };
  const out: Span[] = [];
  for (const solid of scene.near(box)) {
    if (keep && !keep(solid)) continue;
    for (const s of solidSpans(solid, x, y)) {
      if (s.hi < zMin || s.lo > zMax) continue;
      out.push({ solid, lo: s.lo, hi: s.hi });
    }
  }
  return out;
}

/** A native slab's top and plan rings, or null when it isn't a flat, placed slab. */
/** A flat slab's top, mm. Null for a sloped slab (a ramp): these checks measure flat floors only. */
export function slabTop(elements: Elements, slab: Slab): number | null {
  if (slabIsSloped(slab)) return null;
  const levelId = slab.placement?.kind === "area" ? slab.placement.levelId : undefined;
  const level = levelId ? elements[levelId] : undefined;
  if (level?.kind !== "level") return null;
  const top = level.elevationMm + flatSlabTopOffsetMm(slab);
  return Number.isFinite(top) ? top : null;
}

export function slabRings(slab: Slab): { readonly outline: readonly Vec2[]; readonly holes: readonly (readonly Vec2[])[] } {
  const holes = slab.placement?.kind === "area" ? (slab.placement.holes ?? []).filter((h) => h.length >= 3) : [];
  return { outline: slab.outline, holes };
}

export function insideSlab(slab: Slab, x: number, y: number): boolean {
  const { outline, holes } = slabRings(slab);
  return pointInPolygon(x, y, outline) && !holes.some((h) => pointInPolygon(x, y, h));
}

export function signedArea(ring: readonly Vec2[]): number {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i] as Vec2, b = ring[(i + 1) % ring.length] as Vec2;
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

/** The edges of a slab's rings, each with the unit normal pointing away from the slab's material. */
export function slabEdges(slab: Slab): { readonly a: Vec2; readonly b: Vec2; readonly out: Vec2; readonly ring: "outline" | "hole"; readonly index: number }[] {
  const { outline, holes } = slabRings(slab);
  const edges: { a: Vec2; b: Vec2; out: Vec2; ring: "outline" | "hole"; index: number }[] = [];
  const add = (ring: readonly Vec2[], kind: "outline" | "hole") => {
    // Counter-clockwise outline: material is on the left, so away is the right-hand normal. A hole is the reverse.
    const ccw = signedArea(ring) > 0;
    const sign = (kind === "outline") === ccw ? 1 : -1;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i] as Vec2, b = ring[(i + 1) % ring.length] as Vec2;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 50) continue;
      edges.push({ a, b, out: { x: (sign * (b.y - a.y)) / len, y: (sign * -(b.x - a.x)) / len }, ring: kind, index: edges.length });
    }
  };
  add(outline, "outline");
  for (const h of holes) add(h, "hole");
  return edges;
}
