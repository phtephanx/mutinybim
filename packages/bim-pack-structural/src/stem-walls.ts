// SPDX-License-Identifier: Apache-2.0
import { clipPolygonToConvex, fineLengthText, lengthText, isLiveElement, pointInPolygon, signedPolygonArea, organizationOf, phaseCoversOverlap, type BimElement, type UnitSystem, type Vec2 } from "@permitzip/bim-kernel";
import { drawnFootingThicknessMm, footingPlanOutline, footingTopMm } from "./bodies";

/**
 * Structural concrete walls and stem walls.
 *
 * A structural wall is the kernel's own wall with a structural class, so plans, sections, joins, openings, quantities and
 * IFC all come from the wall engine. Nothing here draws or measures: this file plans the commands that place a wall over a
 * continuous footing and reads back whether the wall still agrees with that footing.
 *
 * The wall's base is bound to the footing's top (`baseSurface`, `kernel.surface_face`), so a moved footing top moves the
 * wall's base with it. A fixed wall keeps its own base elevation and only records the footing. The footing is never
 * written to by anything in this file.
 */

export const STRUCT_WALL_CLASS = "struct.wall";
export const STRUCT_STEM_WALL_CLASS = "struct.stem_wall";

export const WALL_MARK_KEY = "struct.wall_mark";
export const WALL_SUPPORT_KEY = "struct.wall_support_id";
export const WALL_SUPPORT_MODE_KEY = "struct.wall_support_mode";
export const WALL_ALIGNMENT_KEY = "struct.wall_alignment";
export const WALL_OFFSET_KEY = "struct.wall_offset_mm";
export const WALL_FC_KEY = "struct.wall_fc";
export const WALL_REINF_NOTES_KEY = "struct.wall_reinf_notes";
/** The kernel's concrete material, written to every structural wall so its body, hatch and takeoff say concrete. */
export const WALL_MATERIAL_ID = "architecture.concrete";

export type WallAlignment = "center" | "left" | "right";
export type WallSupportMode = "associative" | "fixed";
export type StructuralWallKind = "stem" | "structural";

type Elements = Readonly<Record<string, BimElement>>;

/** A footing is a component with the footing category or a footing class; a pile cap is not one a wall stands on. */
export function isWallFooting(el: BimElement | undefined): el is BimElement & { readonly kind: "component" } {
  if (!isLiveElement(el) || el.kind !== "component") return false;
  if (el.classId === "struct.pile_cap") return false;
  return el.category === "footing" || el.classId?.startsWith("struct.footing") === true;
}

/** A wall that carries a structural wall class. */
export function isStructuralWall(el: BimElement | undefined): el is BimElement & { readonly kind: "wall" } {
  return !!el && el.kind === "wall" && (el.classId === STRUCT_WALL_CLASS || el.classId === STRUCT_STEM_WALL_CLASS);
}

/** The item at an index the caller has already bounded; a missing one is a bug, not a value. */
function nth<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new RangeError(`no item at ${index}`);
  return item;
}

const EPS = 1e-6;
/** Plan positions are kept to 0.1 mm, as the kernel stores them. */
const r1 = (n: number): number => Math.round(n * 10) / 10;
const MIN_HEIGHT_MM = 25;
/** A footing is read as a straight run when its long side is at least this many times its short side. */
export const CONTINUOUS_ASPECT = 1.5;
const RIGHT_ANGLE_TOLERANCE = 0.01;
const ON_FOOTING_TOLERANCE_MM = 1;

export interface FootingRun {
  /** The footing's centreline, drawn toward +x (toward +y when the run is vertical). */
  readonly start: Vec2;
  readonly end: Vec2;
  /** The footing's width across the run, mm. */
  readonly widthMm: number;
  readonly lengthMm: number;
  readonly topMm: number;
  readonly levelId: string;
  /** Mm above that level the footing's top sits at. */
  readonly offsetMm: number;
}

/**
 * The straight run a continuous footing makes, or why it isn't one. A footing whose outline isn't a rectangle, or that is
 * nearly square, has no single obvious axis: the answer is a reason, never a guess.
 */
export function footingRun(elements: Elements, footing: BimElement, units: UnitSystem = "metric"): FootingRun | { readonly reason: string } {
  if (!isWallFooting(footing)) return { reason: `${footing.id} is not a footing, so a wall can't be placed on it` };
  const place = footing.placement;
  if (place?.kind !== "point") return { reason: `Footing ${footing.id} has no position on a level` };
  const top = footingTopMm(elements, footing);
  if (top === null) return { reason: `Footing ${footing.id} is not on a level in this model, so its top elevation is unknown` };
  const outline = footingPlanOutline(footing);
  if (!outline || outline.length !== 4) return { reason: `Footing ${footing.id} is not a straight rectangle; give the wall's start and end points to place it on this footing` };
  const edge = (i: number): Vec2 => ({ x: nth(outline, (i + 1) % 4).x - nth(outline, i).x, y: nth(outline, (i + 1) % 4).y - nth(outline, i).y });
  const e = [edge(0), edge(1), edge(2), edge(3)];
  const len = e.map((v) => Math.hypot(v.x, v.y));
  if (len.some((l) => l < EPS)) return { reason: `Footing ${footing.id} has a zero-length side` };
  for (let i = 0; i < 4; i++) {
    const a = nth(e, i);
    const b = nth(e, (i + 1) % 4);
    if (Math.abs(a.x * b.x + a.y * b.y) / (nth(len, i) * nth(len, (i + 1) % 4)) > RIGHT_ANGLE_TOLERANCE) return { reason: `Footing ${footing.id} is not a rectangle; give the wall's start and end points to place it on this footing` };
  }
  const longIsEven = (nth(len, 0) + nth(len, 2)) >= (nth(len, 1) + nth(len, 3));
  const lengthMm = (longIsEven ? nth(len, 0) + nth(len, 2) : nth(len, 1) + nth(len, 3)) / 2;
  const widthMm = (longIsEven ? nth(len, 1) + nth(len, 3) : nth(len, 0) + nth(len, 2)) / 2;
  if (lengthMm < widthMm * CONTINUOUS_ASPECT) return { reason: `Footing ${footing.id} is ${fineLengthText(lengthMm, units)} by ${fineLengthText(widthMm, units)}, which is closer to a pad than a continuous footing; give the wall's start and end points to say which way it runs` };
  // Midpoints of the two short sides make the centreline.
  const shortAt = longIsEven ? [1, 3] : [0, 2];
  const mid = (i: number): Vec2 => ({ x: (nth(outline, i).x + nth(outline, (i + 1) % 4).x) / 2, y: (nth(outline, i).y + nth(outline, (i + 1) % 4).y) / 2 });
  let a = mid(nth(shortAt, 0));
  let b = mid(nth(shortAt, 1));
  if (b.x < a.x - EPS || (Math.abs(b.x - a.x) <= 1e-3 && b.y < a.y)) [a, b] = [b, a];
  return { start: a, end: b, widthMm, lengthMm, topMm: top, levelId: place.levelId, offsetMm: place.offsetMm };
}

/** Whether a plan point is over the footing's outline (its edge counts). */
export function overFooting(outline: readonly Vec2[], p: Vec2, toleranceMm = ON_FOOTING_TOLERANCE_MM): boolean {
  return pointInPolygon(p, outline, toleranceMm);
}

/** Test the whole bearing strip, including concave cuts between the ends. Use
 * local coordinates so the area comparison stays precise on a large site. */
function supported(outline: readonly Vec2[], start: Vec2, end: Vec2, thickness: number): boolean {
  const dx = end.x - start.x, dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  if (!(length > EPS && thickness > 0)) return false;
  const local = outline.map(({x, y}) => ({
    x: ((x - start.x) * dx + (y - start.y) * dy) / length,
    y: ((y - start.y) * dx - (x - start.x) * dy) / length,
  }));
  const trim = Math.min(ON_FOOTING_TOLERANCE_MM, length / 4, thickness / 4);
  const h = thickness / 2 - trim;
  const patch = clipPolygonToConvex(local, [
    { x: trim, y: -h }, { x: length - trim, y: -h }, { x: length - trim, y: h }, { x: trim, y: h },
  ]);
  return Math.abs(signedPolygonArea(patch)) + EPS >= (length - trim * 2) * 2 * h;
}

export interface StemWallInput {
  readonly wallId: string;
  readonly footingId: string;
  readonly thicknessMm: number;
  /** Give the height, or the top elevation (model mm above project zero), not both. */
  readonly heightMm?: number;
  readonly topElevationMm?: number;
  /** Where the wall sits across the footing. Absent: center. Not with `from` and `to`, which say where the wall runs. */
  readonly alignment?: WallAlignment;
  /**
   * Where the wall's centerline sits across the footing, in mm from the footing's centerline: positive toward the left of the
   * footing's own direction (north of an east-running footing, west of a north-running one), negative toward the right. Any
   * value that keeps the whole wall over the footing. Instead of `alignment`, not with it and not with `from` and `to`.
   */
  readonly offsetMm?: number;
  /** Absent: the footing's own long axis end to end. With `to`: this stretch instead, which must lie over the footing. */
  readonly from?: Vec2;
  readonly to?: Vec2;
  /** Absent: associative. */
  readonly mode?: WallSupportMode;
  readonly kind?: StructuralWallKind;
  readonly mark?: string;
  /** psi, as the engineer states it. */
  readonly fcPsi?: number;
  readonly reinforcementNotes?: string;
  readonly label?: string;
  readonly extraValues?: Readonly<Record<string, string | number | boolean>>;
}

export interface PlannedWall {
  readonly wallId: string;
  readonly command: Record<string, unknown>;
}

export type Plan<T> = ({ readonly ok: true } & T) | { readonly ok: false; readonly reason: string };

function wallValues(input: Pick<StemWallInput, "mark" | "fcPsi" | "reinforcementNotes" | "alignment" | "offsetMm" | "extraValues">, footingId: string, mode: WallSupportMode, alignment: WallAlignment | "offset" | null): Record<string, string | number | boolean> {
  const values: Record<string, string | number | boolean> = {
    "material.id": WALL_MATERIAL_ID,
    [WALL_SUPPORT_KEY]: footingId,
    [WALL_SUPPORT_MODE_KEY]: mode,
    ...input.extraValues,
  };
  if (alignment) values[WALL_ALIGNMENT_KEY] = alignment;
  if (alignment === "offset" && input.offsetMm !== undefined) values[WALL_OFFSET_KEY] = r1(input.offsetMm);
  if (input.mark !== undefined && input.mark.trim() !== "") values[WALL_MARK_KEY] = input.mark.trim();
  if (input.fcPsi !== undefined) values[WALL_FC_KEY] = input.fcPsi;
  if (input.reinforcementNotes !== undefined && input.reinforcementNotes.trim() !== "") values[WALL_REINF_NOTES_KEY] = input.reinforcementNotes.trim();
  return values;
}

function checkSizes(input: StemWallInput, units: UnitSystem): string | null {
  if (!(input.thicknessMm > 0) || !Number.isFinite(input.thicknessMm)) return "Give the wall a positive thickness";
  if (input.heightMm !== undefined && input.topElevationMm !== undefined) return "Give the wall either a height or a top elevation, not both";
  if (input.heightMm === undefined && input.topElevationMm === undefined) return "Give the wall a height or a top elevation; none is assumed";
  if (input.heightMm !== undefined && !(input.heightMm >= MIN_HEIGHT_MM)) return `The wall's height must be at least ${lengthText(MIN_HEIGHT_MM, units, { round: "up" })}`;
  if ((input.from === undefined) !== (input.to === undefined)) return "Give both ends of the wall (from and to), or neither to run it along the footing";
  if (input.from !== undefined && input.alignment !== undefined) return "The ends you gave already say where the wall sits across the footing; leave alignment out";
  if (input.offsetMm !== undefined && !Number.isFinite(input.offsetMm)) return "Give a finite offset";
  if (input.offsetMm !== undefined && input.alignment !== undefined) return "Give the wall an alignment or an offset from the footing's centerline, not both";
  if (input.offsetMm !== undefined && input.from !== undefined) return "The ends you gave already say where the wall sits across the footing; leave the offset out";
  return null;
}

/** The centreline a wall takes on a footing with these inputs, or why none. Shared by the single wall and the perimeter plans. */
function centreline(elements: Elements, footing: BimElement, input: StemWallInput, units: UnitSystem): Plan<{ readonly start: Vec2; readonly end: Vec2; readonly run: FootingRun | null; readonly alignment: WallAlignment | "offset" | null }> {
  if (input.from !== undefined && input.to !== undefined) {
    const outline = footingPlanOutline(footing);
    const top = footingTopMm(elements, footing);
    if (!outline || top === null) return { ok: false, reason: `Footing ${footing.id} has no outline or level to place a wall on` };
    for (const p of [input.from, input.to]) {
      if (!overFooting(outline, p)) return { ok: false, reason: `The wall's end at (${fineLengthText(p.x, units)}, ${fineLengthText(p.y, units)}) isn't over footing ${footing.id}` };
    }
    if (Math.hypot(input.to.x - input.from.x, input.to.y - input.from.y) < 1) return { ok: false, reason: "The wall has no length" };
    return { ok: true, start: input.from, end: input.to, run: null, alignment: null };
  }
  const run = footingRun(elements, footing, units);
  if ("reason" in run) return { ok: false, reason: run.reason };
  const t = input.thicknessMm;
  if (t > run.widthMm + 0.5) return { ok: false, reason: `A ${fineLengthText(t, units)} wall is wider than the ${fineLengthText(run.widthMm, units)} footing ${footing.id}; the footing is never resized for a wall` };
  const alignment: WallAlignment | "offset" = input.offsetMm !== undefined ? "offset" : (input.alignment ?? "center");
  const shift = acrossShift(run, t, input.alignment ?? "center", input.offsetMm, units);
  if (typeof shift === "string") return { ok: false, reason: `${shift} (footing ${footing.id})` };
  const ux = (run.end.x - run.start.x) / run.lengthMm;
  const uy = (run.end.y - run.start.y) / run.lengthMm;
  const nx = -uy * shift;
  const ny = ux * shift;
  return { ok: true, start: { x: r1(run.start.x + nx), y: r1(run.start.y + ny) }, end: { x: r1(run.end.x + nx), y: r1(run.end.y + ny) }, run, alignment };
}

/** How far a wall's centerline sits from its footing's centerline (positive to the left), or why that can't be. */
function acrossShift(run: FootingRun, thicknessMm: number, alignment: WallAlignment, offsetMm: number | undefined, units: UnitSystem): number | string {
  const room = run.widthMm / 2 - thicknessMm / 2;
  if (offsetMm === undefined) return alignment === "center" ? 0 : (alignment === "left" ? 1 : -1) * room;
  if (Math.abs(offsetMm) > room + 0.5) {
    return `An offset of ${fineLengthText(offsetMm, units)} puts a ${fineLengthText(thicknessMm, units)} wall past the edge of a ${fineLengthText(run.widthMm, units)} footing; the most it can be offset is ${fineLengthText(room, units)} either way`;
  }
  return offsetMm;
}

function heightOver(input: StemWallInput, topMm: number, units: UnitSystem): Plan<{ readonly heightMm: number }> {
  if (input.heightMm !== undefined) return { ok: true, heightMm: input.heightMm };
  const h = (input.topElevationMm as number) - topMm;
  if (!(h >= MIN_HEIGHT_MM)) return { ok: false, reason: `A top elevation of ${fineLengthText(input.topElevationMm as number, units)} leaves ${fineLengthText(h, units)} over the footing top at ${fineLengthText(topMm, units)}; the top has to be above the footing` };
  return { ok: true, heightMm: r1(h) };
}

/** The create command for one wall over one footing, with its centreline already chosen. */
function wallCommand(elements: Elements, footing: BimElement, input: StemWallInput, start: Vec2, end: Vec2, alignment: WallAlignment | "offset" | null, units: UnitSystem): Plan<{ readonly command: Record<string, unknown> }> {
  const place = footing.kind === "component" ? footing.placement : undefined;
  if (place?.kind !== "point") return { ok: false, reason: `Footing ${footing.id} has no position on a level` };
  const topMm = footingTopMm(elements, footing);
  if (topMm === null) return { ok: false, reason: `Footing ${footing.id} is not on a level in this model` };
  const level = elements[place.levelId];
  if (level?.kind !== "level") return { ok: false, reason: `Footing ${footing.id}'s level isn't in this model` };
  const outline = footingPlanOutline(footing);
  if (!outline || !supported(outline, start, end, input.thicknessMm)) {
    return { ok: false, reason: `The full wall width must be over footing ${footing.id} along its length. Check its ends, alignment and the footing outline.` };
  }
  const h = heightOver(input, topMm, units);
  if (!h.ok) return h;
  const mode = input.mode ?? "associative";
  const kind = input.kind ?? "stem";
  const command: Record<string, unknown> = {
    type: "create_element",
    elementId: input.wallId,
    levelId: place.levelId,
    kind: "wall",
    classId: kind === "stem" ? STRUCT_STEM_WALL_CLASS : STRUCT_WALL_CLASS,
    placement: { kind: "line", start, end },
    size: { thicknessMm: input.thicknessMm, heightMm: h.heightMm },
    values: wallValues(input, footing.id, mode, alignment),
    ...(input.label ? { label: input.label } : {}),
    ...(mode === "associative" ? { baseSurface: { to: "floor", elementId: footing.id, face: "top" } } : { baseOffsetMm: r1(topMm - level.elevationMm) }),
  };
  return { ok: true, command };
}

/**
 * Plan one structural wall or stem wall over a footing. The wall runs along the footing's long axis (or between the two
 * points given), its base at the footing's top, its thickness and height as given. Nothing is written to the footing.
 */
export function planStemWall(elements: Elements, input: StemWallInput, units: UnitSystem = "metric"): Plan<{ readonly wallId: string; readonly command: Record<string, unknown>; readonly heightMm: number }> {
  const bad = checkSizes(input, units);
  if (bad) return { ok: false, reason: bad };
  const footing = elements[input.footingId];
  if (!footing) return { ok: false, reason: `Footing ${input.footingId} isn't in this model` };
  if (!isWallFooting(footing)) return { ok: false, reason: `${input.footingId} is not a footing` };
  if (elements[input.wallId]) return { ok: false, reason: `${input.wallId} already exists; choose another wall id` };
  const line = centreline(elements, footing, input, units);
  if (!line.ok) return line;
  const made = wallCommand(elements, footing, input, line.start, line.end, line.alignment, units);
  if (!made.ok) return made;
  const size = made.command.size as { heightMm: number };
  return { ok: true, wallId: input.wallId, command: made.command, heightMm: size.heightMm };
}

export interface PerimeterInput extends Omit<StemWallInput, "wallId" | "footingId" | "from" | "to" | "alignment"> {
  /** The footings in order around the run. Consecutive footings meet at a corner; the first and last too when `closed`. */
  readonly footingIds: readonly string[];
  readonly closed?: boolean;
  /** Walls are `<idPrefix>-1`, `<idPrefix>-2`…. */
  readonly idPrefix: string;
  /** One alignment for the whole run. Absent: center. */
  readonly alignment?: WallAlignment;
}

function intersect(a: { start: Vec2; end: Vec2 }, b: { start: Vec2; end: Vec2 }): Vec2 | null {
  const d1 = { x: a.end.x - a.start.x, y: a.end.y - a.start.y };
  const d2 = { x: b.end.x - b.start.x, y: b.end.y - b.start.y };
  const den = d1.x * d2.y - d1.y * d2.x;
  if (Math.abs(den) < 1e-9 * Math.hypot(d1.x, d1.y) * Math.hypot(d2.x, d2.y)) return null;
  const t = ((b.start.x - a.start.x) * d2.y - (b.start.y - a.start.y) * d2.x) / den;
  return { x: r1(a.start.x + t * d1.x), y: r1(a.start.y + t * d1.y) };
}

/**
 * Plan a connected run of walls over consecutive continuous footings. Each wall's centreline is its footing's, offset for
 * the alignment; neighbours end at the point their centrelines cross, so a corner is one shared point and the kernel joins
 * the walls there (one mitred corner, no volume counted twice). Each wall keeps its own footing as its support.
 */
export function planStemWallPerimeter(elements: Elements, input: PerimeterInput, units: UnitSystem = "metric"): Plan<{ readonly walls: readonly PlannedWall[] }> {
  const n = input.footingIds.length;
  if (n < 1) return { ok: false, reason: "Name at least one footing" };
  if (input.closed && n < 3) return { ok: false, reason: "A closed run needs at least three footings" };
  const sizing = checkSizes({ ...input, wallId: "x", footingId: "x" }, units);
  if (sizing) return { ok: false, reason: sizing };
  const lines: { start: Vec2; end: Vec2; alignment: WallAlignment | "offset" | null; footing: BimElement }[] = [];
  for (const [i, id] of input.footingIds.entries()) {
    const footing = elements[id];
    if (!footing) return { ok: false, reason: `Footing ${id} isn't in this model` };
    if (!isWallFooting(footing)) return { ok: false, reason: `${id} is not a footing` };
    const line = centreline(elements, footing, { ...input, wallId: `${input.idPrefix}-${i + 1}`, footingId: id }, units);
    if (!line.ok) return line;
    lines.push({ start: line.start, end: line.end, alignment: line.alignment, footing });
  }
  // Orient every line to run on from the one before it: a footing's own direction is only canonical, not continuous.
  const oriented = lines.map((l) => ({ ...l }));
  if (n > 1) {
    const dist = (p: Vec2, q: Vec2) => Math.hypot(p.x - q.x, p.y - q.y);
    // Try both ends of the first line as its start and keep the orientation that makes the run chain up; the kernel needs neighbours' ends to meet.
    const chain = (flipFirst: boolean) => {
      const out = lines.map((l) => ({ ...l }));
      if (flipFirst) [nth(out, 0).start, nth(out, 0).end] = [nth(out, 0).end, nth(out, 0).start];
      let cost = 0;
      for (let i = 1; i < n; i++) {
        const prev = nth(out, i - 1);
        const cur = nth(out, i);
        if (dist(prev.end, cur.end) < dist(prev.end, cur.start)) [cur.start, cur.end] = [cur.end, cur.start];
        cost += dist(prev.end, cur.start);
      }
      return { out, cost };
    };
    const a = chain(false);
    const b = chain(true);
    const best = b.cost < a.cost ? b : a;
    best.out.forEach((l, i) => (oriented[i] = l));
  }
  const corner = (i: number, j: number): Vec2 | null => intersect(nth(oriented, i), nth(oriented, j));
  const pts: { start: Vec2; end: Vec2 }[] = [];
  for (let i = 0; i < n; i++) {
    const line = nth(oriented, i);
    const prev = i > 0 ? i - 1 : input.closed ? n - 1 : -1;
    const next = i < n - 1 ? i + 1 : input.closed ? 0 : -1;
    const start = prev >= 0 ? corner(prev, i) : line.start;
    const end = next >= 0 ? corner(i, next) : line.end;
    if (!start || !end) return { ok: false, reason: `Footings ${input.footingIds[prev >= 0 && !start ? prev : next]} and ${input.footingIds[i]} are parallel, so they make no corner; they cannot be one connected run` };
    pts.push({ start, end });
  }
  const walls: PlannedWall[] = [];
  for (let i = 0; i < n; i++) {
    const footing = nth(oriented, i).footing;
    const made = wallCommand(elements, footing, { ...input, wallId: `${input.idPrefix}-${i + 1}`, footingId: footing.id }, nth(pts, i).start, nth(pts, i).end, nth(oriented, i).alignment, units);
    if (!made.ok) return made;
    walls.push({ wallId: `${input.idPrefix}-${i + 1}`, command: made.command });
  }
  return { ok: true, walls };
}

/**
 * How a wall stands against the footing it records:
 * - `unlinked`: no footing recorded (a structural wall need not have one);
 * - `ok`: the wall stands on the footing top as recorded;
 * - `moved`: a fixed wall, and the footing's top is no longer where the wall's base is;
 * - `stale`: an associative wall whose base no longer follows the footing;
 * - `off_footing`: the wall's line leaves the footing's outline;
 * - `broken`: the recorded footing is gone;
 * - `incompatible`: the recorded element is not a footing.
 */
export type SupportState = "unlinked" | "ok" | "moved" | "stale" | "off_footing" | "broken" | "incompatible";

export interface SupportStatus {
  readonly state: SupportState;
  readonly footingId: string | null;
  readonly mode: WallSupportMode | null;
  /** In words, for the Inspector and the lint. Empty when the wall is fine. */
  readonly message: string;
  readonly wallBaseMm: number | null;
  readonly footingTopMm: number | null;
}

const BASE_TOLERANCE_MM = 1;

function wallBaseMm(elements: Elements, wall: BimElement): number | null {
  if (wall.kind !== "wall" || wall.placement?.kind !== "line") return null;
  const level = elements[wall.placement.levelId];
  return level?.kind === "level" ? level.elevationMm + wall.placement.startOffsetMm : null;
}

function valueOf(el: BimElement, key: string): unknown {
  return "values" in el && el.values ? (el.values as Readonly<Record<string, unknown>>)[key] : undefined;
}

/** A later footing or one removed while the wall still stands cannot support its full life. */
function phaseIssue(elements: Elements, wall: BimElement, footing: BimElement): string | null {
  const ids = [wall.phaseCreated, wall.phaseDemolished, footing.phaseCreated, footing.phaseDemolished];
  if (!ids.some(Boolean)) return null;
  const org = organizationOf({ elements, connections: [] });
  if (ids.some((id) => id && !org.phaseIndex.has(id))) return "Read the wall and footing phases before checking support.";
  return phaseCoversOverlap(org, footing, wall) ? null : `Footing ${footing.id} does not exist for the whole life of wall ${wall.id}. Check creation and demolition phases.`;
}

/** Read a structural wall against its footing. A wall that is not structural reads `unlinked`. */
export function wallSupportStatus(elements: Elements, wall: BimElement, units: UnitSystem = "metric"): SupportStatus {
  const none = (state: SupportState, message = "", footingId: string | null = null, mode: WallSupportMode | null = null): SupportStatus => ({ state, footingId, mode, message, wallBaseMm: null, footingTopMm: null });
  if (!isStructuralWall(wall)) return none("unlinked");
  const id = valueOf(wall, WALL_SUPPORT_KEY);
  if (typeof id !== "string" || id === "") return none("unlinked");
  const rawMode = valueOf(wall, WALL_SUPPORT_MODE_KEY);
  const mode: WallSupportMode = rawMode === "fixed" ? "fixed" : "associative";
  const footing = elements[id];
  const label = typeof valueOf(wall, WALL_MARK_KEY) === "string" ? `Wall ${valueOf(wall, WALL_MARK_KEY)}` : `Wall ${wall.id}`;
  if (!isLiveElement(footing)) return none("broken", `${label} was placed on footing ${id}, which is no longer in the model. The wall stays where it was; choose another footing or mark it fixed.`, id, mode);
  if (!isWallFooting(footing)) return none("incompatible", `${label} records ${id} as its footing, but that is a ${footing.kind.replace(/_/g, " ")}, not a footing.`, id, mode);
  const issue = phaseIssue(elements, wall, footing);
  if (issue) return none("incompatible", issue, id, mode);
  const top = footingTopMm(elements, footing);
  const base = wallBaseMm(elements, wall);
  const outline = footingPlanOutline(footing);
  const bound = wall.placement?.kind === "line" ? wall.placement.baseSurface : undefined;
  const result = (state: SupportState, message: string): SupportStatus => ({ state, footingId: id, mode, message, wallBaseMm: base, footingTopMm: top });
  if (top === null || base === null) return result("incompatible", `${label}'s footing ${id} or level can't be read, so the base can't be checked.`);
  if (!outline || wall.placement?.kind !== "line") return result("incompatible", `${label} or footing ${id} has no usable outline. Verify its geometry.`);
  if (mode === "fixed" && bound) return result("stale", `${label} is marked fixed but follows a surface. Set its support again.`);
  if (mode === "associative" && (bound?.elementId !== id || bound.to !== "floor" || bound.face !== "top")) return result("stale", `${label} is marked associative on footing ${id}, but its base isn't bound to that footing's top any more. Re-associate it, or mark it fixed.`);
  const endBase = base + (wall.placement.endOffsetMm - wall.placement.startOffsetMm);
  const worst = Math.abs(base - top) >= Math.abs(endBase - top) ? base : endBase;
  if (Math.abs(worst - top) > BASE_TOLERANCE_MM) {
    const by = worst - top;
    const gap = fineLengthText(Math.abs(by), units);
    return result(mode === "fixed" ? "moved" : "stale", mode === "fixed"
      ? `${label} is fixed with its base ${gap} ${by > 0 ? "above" : "below"} the top of footing ${id}. Re-seat it on the footing, or leave it if that is intended.`
      : `${label}'s base is ${gap} ${by > 0 ? "above" : "below"} the top of footing ${id}; it should follow the footing. Re-associate it.`);
  }
  if (!supported(outline, wall.placement.start, wall.placement.end, wall.thickness)) {
    return result("off_footing", `${label} runs past footing ${id}. Check both ends and the full width of the wall.`);
  }
  return result("ok", "");
}

/** Planner results that only change the wall, never the footing. */
export function planWallSupport(elements: Elements, wallId: string, footingId: string | null, mode: WallSupportMode): Plan<{ readonly commands: readonly Record<string, unknown>[] }> {
  const wall = elements[wallId];
  if (!isStructuralWall(wall)) return { ok: false, reason: `${wallId} is not a structural wall or stem wall` };
  if (wall.placement?.kind !== "line") return { ok: false, reason: `${wallId} has no line to stand on a footing` };
  const level = elements[wall.placement.levelId];
  if (level?.kind !== "level") return { ok: false, reason: `${wallId}'s level isn't in this model` };
  if (footingId === null) {
    // Disassociate: keep the wall exactly where it stands, drop the footing record.
    const { baseSurface: _bound, ...rest } = wall.placement;
    return { ok: true, commands: [
      { type: "set_element_placement", elementId: wallId, placement: rest },
      { type: "set_element_values", elementIds: [wallId], values: { [WALL_SUPPORT_KEY]: null, [WALL_SUPPORT_MODE_KEY]: null, [WALL_ALIGNMENT_KEY]: null, [WALL_OFFSET_KEY]: null } },
    ] };
  }
  const footing = elements[footingId];
  if (!footing) return { ok: false, reason: `Footing ${footingId} isn't in this model` };
  if (!isWallFooting(footing)) return { ok: false, reason: `${footingId} is not a footing` };
  const issue = phaseIssue(elements, wall, footing);
  if (issue) return { ok: false, reason: issue };
  const outline = footingPlanOutline(footing);
  const top = footingTopMm(elements, footing);
  if (!outline || top === null) return { ok: false, reason: `Footing ${footingId} has no outline or level to stand on` };
  if (!supported(outline, wall.placement.start, wall.placement.end, wall.thickness)) {
    return { ok: false, reason: `The full wall width isn't over footing ${footingId}. Check both ends and alignment.` };
  }
  const { baseSurface: _old, ...rest } = wall.placement;
  const placement = mode === "associative"
    ? { ...rest, baseSurface: { to: "floor", elementId: footingId, face: "top" } }
    : { ...rest, startOffsetMm: r1(top - level.elevationMm), endOffsetMm: r1(top - level.elevationMm) };
  return { ok: true, commands: [
    { type: "set_element_placement", elementId: wallId, placement },
    { type: "set_element_values", elementIds: [wallId], values: { [WALL_SUPPORT_KEY]: footingId, [WALL_SUPPORT_MODE_KEY]: mode, ...(valueOf(wall, WALL_SUPPORT_KEY) !== footingId ? { [WALL_ALIGNMENT_KEY]: null, [WALL_OFFSET_KEY]: null } : {}) } },
  ] };
}

/** The footing's thickness and top, for the Inspector's read-out. */
export function footingFacts(elements: Elements, footing: BimElement): { readonly topMm: number; readonly thicknessMm: number } | null {
  const top = footingTopMm(elements, footing);
  return top === null ? null : { topMm: top, thicknessMm: drawnFootingThicknessMm(elements, footing) ?? 0 };
}

/**
 * Move an existing wall across its footing: to center, to a footing edge, or to any offset from the footing's centerline
 * that keeps the whole wall over the footing. Its extents along the footing and its base are kept. Neighbouring walls at a
 * corner are not touched, so a corner moved this way is no longer a shared point until the run is planned again.
 */
export function planWallAlignment(elements: Elements, wallId: string, to: { readonly alignment?: WallAlignment; readonly offsetMm?: number }, units: UnitSystem = "metric"): Plan<{ readonly commands: readonly Record<string, unknown>[] }> {
  const wall = elements[wallId];
  if (!isStructuralWall(wall)) return { ok: false, reason: `${wallId} is not a structural wall or stem wall` };
  if (wall.placement?.kind !== "line") return { ok: false, reason: `${wallId} has no line to move` };
  if (to.alignment !== undefined && to.offsetMm !== undefined) return { ok: false, reason: "Give an alignment or an offset from the footing's centerline, not both" };
  if (to.alignment === undefined && to.offsetMm === undefined) return { ok: false, reason: "Give an alignment or an offset" };
  const footingId = valueOf(wall, WALL_SUPPORT_KEY);
  const footing = typeof footingId === "string" ? elements[footingId] : undefined;
  if (!footing) return { ok: false, reason: `${wallId} has no footing in the model to be aligned on; stand it on one first` };
  const run = footingRun(elements, footing, units);
  if ("reason" in run) return { ok: false, reason: run.reason };
  const issue = phaseIssue(elements, wall, footing);
  if (issue) return { ok: false, reason: issue };
  if (to.offsetMm !== undefined && !Number.isFinite(to.offsetMm)) return { ok: false, reason: "Give a finite offset." };
  const shift = acrossShift(run, wall.thickness, to.alignment ?? "center", to.offsetMm, units);
  if (typeof shift === "string") return { ok: false, reason: `${shift} (footing ${footing.id})` };
  const ux = (run.end.x - run.start.x) / run.lengthMm;
  const uy = (run.end.y - run.start.y) / run.lengthMm;
  const across = (p: Vec2): Vec2 => {
    const along = (p.x - run.start.x) * ux + (p.y - run.start.y) * uy;
    return { x: r1(run.start.x + along * ux - uy * shift), y: r1(run.start.y + along * uy + ux * shift) };
  };
  const { start, end, ...rest } = wall.placement;
  const outline = footingPlanOutline(footing);
  const alignedStart = across(start), alignedEnd = across(end);
  const delta = Math.hypot((alignedStart.x - start.x) - (alignedEnd.x - end.x), (alignedStart.y - start.y) - (alignedEnd.y - end.y));
  if (delta > ON_FOOTING_TOLERANCE_MM) return { ok: false, reason: "A skewed wall cannot be shifted across a footing without changing its length. Set its ends explicitly." };
  if (!outline || !supported(outline, alignedStart, alignedEnd, wall.thickness)) return { ok: false, reason: "The full wall width must stay over the footing along its length." };
  const label: WallAlignment | "offset" = to.offsetMm !== undefined ? "offset" : (to.alignment ?? "center");
  return { ok: true, commands: [
    { type: "set_element_placement", elementId: wallId, placement: { ...rest, start: alignedStart, end: alignedEnd } },
    { type: "set_element_values", elementIds: [wallId], values: { [WALL_ALIGNMENT_KEY]: label, [WALL_OFFSET_KEY]: to.offsetMm !== undefined ? r1(to.offsetMm) : null } },
  ] };
}
