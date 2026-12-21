import type { BimElement, Level, Wall } from "../types";
import type { ImportProduct } from "./types";

/**
 * The wall a door or window sits inside, when the file doesn't link it to one (no fill → opening → void chain).
 * A wall holds it when, on the same level, the middle of its body is inside the wall's body (along the wall, within
 * its thickness plus a little, and between its bottom and top), it leaves some of the wall beside it, and its own x axis, when the file gives one, runs along the wall. Exactly one
 * wall has to hold it; with none or several it stays linked with the reason. A wall that stays on the linked model
 * is only read from its box, to say so. Walls are found through a grid of plan cells, not by trying every wall.
 *
 * A piece with no size of its own (OverallWidth and OverallHeight unset) that stands against a door or window that
 * has one isn't looked for in a wall: it is part of that one's frame (a sub-frame, "stelkozijn", that some exporters
 * write as a door or window of its own), and becoming a second opening there would be a hole the file doesn't have.
 * It has to look like a frame: a slim strip, or one that goes round the sized door or window (or stands in the same
 * place). A full-size door beside a window is neither, and is looked for in a wall like any other.
 *
 * The model draws a door or window on the middle of its wall's thickness; it has no place of its own across the wall.
 * One whose own middle is in the wall's thickness, on either side of the wall's, still fills its hole there. One whose
 * middle is just outside the wall's faces goes in the wall only when its body reaches the wall's middle, where it is drawn
 * (a door in a thin wall whose handle or trim takes its box out of it). Any other would be drawn beside where the file has
 * it, so it stays linked as `STANDS_IN_FRONT`.
 *
 * A door or window that no wall holds may stand in the cavity of a two-leaf wall, its middle in neither leaf (ArchiCAD
 * writes the outer leaf as pieces round the window and the inner leaf as one wall). It always stays linked, however far its
 * body reaches into a leaf: drawn in the middle of one it would be off by more than half that leaf. Only the reason depends
 * on the wall it stands in front of: one on its level, parallel to it, its back face within `CAVITY_MM` of the wall's face,
 * its width inside the wall's length (leaving some beside it) and its middle between the wall's bottom and top, with
 * another leaf (whole or in pieces) on its other side. Its depth and place are read in the wall's own direction (from its
 * extrusions or traced mesh, or its box only when the wall runs along x or y). Hosting waits on a place across the wall (#927).
 */

/** How far the middle of a door or window may be outside a wall's faces and still be in it (frames stand proud). */
const ACROSS_TOLERANCE_MM = 25;
/**
 * A door or window leaves at least this much of its wall beside it, both sides together. One that would take more of
 * the wall's length isn't in that wall: the wall is its frame, or another part of the same window drawn as a wall.
 */
const WALL_LEFT_MM = 50;
/** How far off the wall's line its x axis may turn and still be lined up with it. */
const ALIGN_SIN = Math.sin((5 * Math.PI) / 180);
/** Plan cells of the grid walls are filed in. */
const CELL_MM = 2000;
/** A wall's box spanning more cells than this is kept aside and tried for every door (a huge or broken shape). */
const MAX_CELLS = 400;

export const NO_HOST_IN_FILE = "the file doesn't say which wall it is in";
export const LINKED_HOST = "the wall it is in stays on the linked model";
/** No wall on its level holds a door or window the file links to none. */
export const NO_WALL_HOLDS_IT = `${NO_HOST_IN_FILE}, and it isn't inside a wall on its level, lined up with it`;
/** Instead of `NO_HOST_IN_FILE` or `NO_WALL_HOLDS_IT`, for a door or window the file puts in a curtain wall (`ImportProduct.curtainWallId`). */
export const LINKED_CURTAIN_WALL = "it is part of a curtain wall, which stays on the linked model";
export const PART_OF_FRAME =
  "it has no size of its own and stands against a door or window that has one, so it is part of that one's frame, not a door or window by itself";

/** How far apart a size-less piece and the door or window it is part of may stand (a sill piece below a sill board). */
const FRAME_GAP_MM = 50;
/** A jamb is at most this wide in plan, and a sill or head at most this tall; a real door or window is larger. */
const FRAME_STRIP_MM = 200;

/** How far in front of a wall's face a door or window that no wall holds may stand and still be in its cavity. */
const CAVITY_MM = 150;
const CAVITY_LINKED_HOST = "the wall it stands in front of stays on the linked model";
/** Its wall is known, but its middle is in front of it, where the model can't draw it (a door or window has no depth of its own in its wall). */
const STANDS_IN_FRONT =
  "its middle is in front of its wall, not in it, and a door or window here is always drawn in the middle of its wall, so it would come in at the wrong depth";
/** A middle this close to a wall's face is on it, and a body that reaches the wall's middle by less only touches it: the file's own rounding. */
const TOUCH_MM = 1;

/** The wall a door or window is in, or why none: `linked` names the one wall it is in when that wall stays linked. */
export type HostFromShape =
  | { readonly sourceId: string; readonly wall: Wall }
  | { readonly reason: string; readonly linked?: string };

interface WallEntry {
  readonly product: ImportProduct;
  readonly level: Level | null;
}

export function hostFinder(
  walls: readonly ImportProduct[],
  level: (p: ImportProduct) => Level | null,
  converted: (sourceId: string) => BimElement | null,
  openings: readonly ImportProduct[] = [],
): (opening: ImportProduct) => HostFromShape {
  let sized: Map<string, ImportProduct[]> | null = null;
  let grid: Map<string, WallEntry[]> | null = null;
  const wide: WallEntry[] = [];
  const build = (): Map<string, WallEntry[]> => {
    const cells = new Map<string, WallEntry[]>();
    for (const product of walls) {
      const b = product.geometry.bounds;
      if (!b) continue;
      const entry = { product, level: level(product) };
      // A frame can stand proud of the wall, even in the next cell.
      const pad = ACROSS_TOLERANCE_MM;
      const x0 = Math.floor((b.min.x - pad) / CELL_MM);
      const x1 = Math.floor((b.max.x + pad) / CELL_MM);
      const y0 = Math.floor((b.min.y - pad) / CELL_MM);
      const y1 = Math.floor((b.max.y + pad) / CELL_MM);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_CELLS) {
        wide.push(entry);
        continue;
      }
      for (let i = x0; i <= x1; i++) for (let j = y0; j <= y1; j++) {
        const key = `${i},${j}`;
        const list = cells.get(key);
        if (list) list.push(entry);
        else cells.set(key, [entry]);
      }
    }
    return cells;
  };
  /** Why a door or window that no wall holds stays linked when it stands in front of a wall on its level; null: it doesn't. */
  const inFrontOf = (opening: ImportProduct, b: Box, own: Level): { readonly reason: string } | null => {
    grid ??= build();
    const x0 = Math.floor((b.min.x - CAVITY_SEARCH_MM) / CELL_MM);
    const x1 = Math.floor((b.max.x + CAVITY_SEARCH_MM) / CELL_MM);
    const y0 = Math.floor((b.min.y - CAVITY_SEARCH_MM) / CELL_MM);
    const y1 = Math.floor((b.max.y + CAVITY_SEARCH_MM) / CELL_MM);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_CELLS) return null;
    const near = new Set<WallEntry>(wide);
    for (let i = x0; i <= x1; i++) for (let j = y0; j <= y1; j++) for (const e of grid.get(`${i},${j}`) ?? []) near.add(e);
    const z = { min: b.min.z, max: b.max.z };
    const width = opening.overall.width ?? 0;
    const turn = turnOf(opening);
    /** Each such wall: whether it converted. */
    const fronts: boolean[] = [];
    for (const entry of near) {
      const { product, level: on } = entry;
      const w = product.geometry.bounds;
      const mid = (z.min + z.max) / 2;
      if (!w || on?.id !== own.id || mid < w.min.z || mid > w.max.z) continue;
      const record = converted(product.sourceId);
      const wall = record?.kind === "wall" ? record : null;
      const frame = wall ? frameOfWall(wall) : frameOfBox(w);
      const front = frame && standsInFront(frame, opening, width, turn);
      if (!frame || !front) continue;
      // Only in a cavity: a second leaf, or pieces of one, on its other side. A door hung in front of a plain room
      // wall (a barn door) isn't cut into it.
      const backed = [...near].some((o) => o !== entry && o.level?.id === own.id && behind(frame, front, z, o, converted));
      if (backed) fronts.push(wall !== null);
    }
    if (fronts.length === 0) return null;
    if (fronts.length > 1) return { reason: `${NO_HOST_IN_FILE}, and it stands in front of ${fronts.length} walls, so which one isn't clear` };
    return { reason: fronts[0] ? STANDS_IN_FRONT : CAVITY_LINKED_HOST };
  };
  return (opening) => {
    const b = opening.geometry.bounds;
    const own = level(opening);
    const none = { reason: NO_WALL_HOLDS_IT };
    if (!b || !own) return none;
    if (opening.overall.width === null && opening.overall.height === null) {
      sized ??= sizedCells(openings);
      if (partOfFrame(b, sized)) return { reason: PART_OF_FRAME };
    }
    const mid = { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2, z: (b.min.z + b.max.z) / 2 };
    grid ??= build();
    const near = [...(grid.get(`${Math.floor(mid.x / CELL_MM)},${Math.floor(mid.y / CELL_MM)}`) ?? []), ...wide];
    const holds: { sourceId: string; wall: Wall | null; place: "in" | "in_front" }[] = [];
    for (const { product, level: on } of near) {
      const w = product.geometry.bounds;
      if (!w || on?.id !== own.id) continue;
      if (mid.z < w.min.z || mid.z > w.max.z) continue;
      const record = converted(product.sourceId);
      if (record?.kind === "wall") {
        const place = placeInWall(record, opening);
        if (place) holds.push({ sourceId: product.sourceId, wall: record, place });
        continue;
      }
      // A wall that stays linked: only its box is known.
      const t = ACROSS_TOLERANCE_MM;
      if (mid.x < w.min.x - t || mid.x > w.max.x + t || mid.y < w.min.y - t || mid.y > w.max.y + t) continue;
      const alongX = w.max.x - w.min.x >= w.max.y - w.min.y;
      const length = alongX ? w.max.x - w.min.x : w.max.y - w.min.y;
      const extent = alongX ? b.max.x - b.min.x : b.max.y - b.min.y;
      if (extent < length - WALL_LEFT_MM) holds.push({ sourceId: product.sourceId, wall: null, place: "in" });
    }
    if (holds.length === 0) return inFrontOf(opening, b, own) ?? none;
    if (holds.length > 1) return { reason: `${NO_HOST_IN_FILE}, and it is inside ${holds.length} walls, so which one isn't clear` };
    const [one] = holds;
    if (!one) return none;
    if (!one.wall) return { reason: LINKED_HOST, linked: one.sourceId };
    return one.place === "in_front" ? { reason: STANDS_IN_FRONT } : { sourceId: one.sourceId, wall: one.wall };
  };
}

/** The doors and windows that give their size, filed by the plan cells their box (and the frame gap) touches. */
function sizedCells(openings: readonly ImportProduct[]): Map<string, ImportProduct[]> {
  const cells = new Map<string, ImportProduct[]>();
  for (const p of openings) {
    const b = p.geometry.bounds;
    if (!b || (p.overall.width === null && p.overall.height === null)) continue;
    const x0 = Math.floor((b.min.x - FRAME_GAP_MM) / CELL_MM);
    const x1 = Math.floor((b.max.x + FRAME_GAP_MM) / CELL_MM);
    const y0 = Math.floor((b.min.y - FRAME_GAP_MM) / CELL_MM);
    const y1 = Math.floor((b.max.y + FRAME_GAP_MM) / CELL_MM);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_CELLS) continue;
    for (let i = x0; i <= x1; i++) for (let j = y0; j <= y1; j++) {
      const key = `${i},${j}`;
      const list = cells.get(key);
      if (list) list.push(p);
      else cells.set(key, [p]);
    }
  }
  return cells;
}

/**
 * Whether a box is part of the frame of a door or window that gives its size: it touches that one's box, or comes
 * within the frame gap of it, and is a slim strip or has its middle in that box (or that one's middle in it).
 */
function partOfFrame(box: Box, cells: ReadonlyMap<string, readonly ImportProduct[]>): boolean {
  const g = FRAME_GAP_MM;
  const strip = box.max.z - box.min.z <= FRAME_STRIP_MM || Math.max(box.max.x - box.min.x, box.max.y - box.min.y) <= FRAME_STRIP_MM;
  const touches = (p: ImportProduct): boolean => {
    const o = p.geometry.bounds;
    return !!o && box.min.x <= o.max.x + g && o.min.x <= box.max.x + g && box.min.y <= o.max.y + g && o.min.y <= box.max.y + g && box.min.z <= o.max.z + g && o.min.z <= box.max.z + g
      && (strip || holdsMiddle(o, box) || holdsMiddle(box, o));
  };
  // A jamb's edge can touch a padded frame in the cell next to the jamb's centre.
  const x0 = Math.floor(box.min.x / CELL_MM);
  const x1 = Math.floor(box.max.x / CELL_MM);
  const y0 = Math.floor(box.min.y / CELL_MM);
  const y1 = Math.floor(box.max.y / CELL_MM);
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_CELLS) {
    const x = Math.floor((box.min.x + box.max.x) / 2 / CELL_MM);
    const y = Math.floor((box.min.y + box.max.y) / 2 / CELL_MM);
    return cells.get(`${x},${y}`)?.some(touches) ?? false;
  }
  for (let dx = 0; dx <= x1 - x0; dx++) for (let dy = 0; dy <= y1 - y0; dy++) {
    if (cells.get(`${x0 + dx},${y0 + dy}`)?.some(touches)) return true;
  }
  return false;
}

type Box = NonNullable<ImportProduct["geometry"]["bounds"]>;

/** Whether the middle of `inner` is in `outer`, give or take the frame gap. */
function holdsMiddle(outer: Box, inner: Box): boolean {
  return (["x", "y", "z"] as const).every((k) => {
    const mid = (inner.min[k] + inner.max[k]) / 2;
    return mid >= outer.min[k] - FRAME_GAP_MM && mid <= outer.max[k] + FRAME_GAP_MM;
  });
}

type Turn = { readonly x: number; readonly y: number };

/** A wall's line in plan: from `o` along `u` for `length`, `thickness` across it (`n` is `u` turned left). */
interface Frame {
  readonly o: Turn;
  readonly u: Turn;
  readonly length: number;
  readonly thickness: number;
}

/** Where a shape lies in a wall's frame: `a` along the wall from its start, `c` across it (signed, left positive). */
interface Span {
  readonly aLo: number;
  readonly aHi: number;
  readonly cLo: number;
  readonly cHi: number;
}

function frameOfWall(wall: Wall): Frame | null {
  const dx = wall.end.x - wall.start.x;
  const dy = wall.end.y - wall.start.y;
  const length = Math.hypot(dx, dy);
  return length > 0 ? { o: wall.start, u: { x: dx / length, y: dy / length }, length, thickness: wall.thickness } : null;
}

/** A wall that stays linked, read from its box: it runs along the box's longer side. */
function frameOfBox(b: Box): Frame {
  const alongX = b.max.x - b.min.x >= b.max.y - b.min.y;
  return alongX
    ? { o: { x: b.min.x, y: (b.min.y + b.max.y) / 2 }, u: { x: 1, y: 0 }, length: b.max.x - b.min.x, thickness: b.max.y - b.min.y }
    : { o: { x: (b.min.x + b.max.x) / 2, y: b.min.y }, u: { x: 0, y: 1 }, length: b.max.y - b.min.y, thickness: b.max.x - b.min.x };
}

/** Whether a frame runs along x or y, so a box's corners give a shape's true span in it. */
function square(f: Frame): boolean {
  return Math.abs(f.u.x) <= ALIGN_SIN || Math.abs(f.u.y) <= ALIGN_SIN;
}

/**
 * A product's span in a frame, from its own shape (its extrusions' faces), else from its box's corners when the frame
 * runs along x or y. Null otherwise: a turned box's corners would make a turned door look deep and near.
 */
function spanIn(f: Frame, p: ImportProduct): Span | null {
  const ex = p.geometry.extrusions;
  let points: readonly Turn[];
  if (ex.length > 0) points = ex.flatMap((e) => [...e.base, ...e.base.map((q) => ({ x: q.x + e.along.x, y: q.y + e.along.y }))]);
  else {
    const b = p.geometry.bounds;
    if (!b || !square(f)) return null;
    points = [b.min, b.max, { x: b.min.x, y: b.max.y }, { x: b.max.x, y: b.min.y }];
  }
  return spanOf(f, [points]);
}

/**
 * Project the whole traced mesh in the wall frame for both hosting and cutting the opening. Even a
 * small turn can make the world box reach the wall centre or fill a gap the actual frame misses.
 */
export function openingMeshSpan(geometry: ImportProduct["geometry"], o: Turn, u: Turn): Span | null {
  const evidence = geometry.boxEvidence;
  return typeof evidence === "object" ? spanOf({ o, u }, evidence.faces) : null;
}

/** A door's or window's full span. A partial read (e.g. a sill or handle) cannot stand for the whole frame. */
function bodySpan(f: Frame, p: ImportProduct): Span | null {
  return openingMeshSpan(p.geometry, f.o, f.u) ?? spanIn(f, p.geometry.unread ? { ...p, geometry: { ...p.geometry, extrusions: [] } } : p);
}

function spanOf(f: Pick<Frame, "o" | "u">, faces: readonly (readonly Turn[])[]): Span | null {
  let aLo = Infinity;
  let aHi = -Infinity;
  let cLo = Infinity;
  let cHi = -Infinity;
  for (const face of faces) for (const q of face) {
    const a = (q.x - f.o.x) * f.u.x + (q.y - f.o.y) * f.u.y;
    const c = -(q.x - f.o.x) * f.u.y + (q.y - f.o.y) * f.u.x;
    aLo = Math.min(aLo, a);
    aHi = Math.max(aHi, a);
    cLo = Math.min(cLo, c);
    cHi = Math.max(cHi, c);
  }
  return aLo === Infinity ? null : { aLo, aHi, cLo, cHi };
}

/**
 * How a door or window stands in front of a wall: parallel to it (its x axis, when known, and its own shape longer
 * along the wall than across), its middle outside the wall's body, its width (`width`, or its shape when larger) inside
 * the wall's length leaving some beside it, its back face within `CAVITY_MM` of the wall's face (or in the wall).
 * `side` is the side it stands on (+1 left). Null when it doesn't.
 */
function standsInFront(f: Frame, p: ImportProduct, width: number, turn: Turn | null): { readonly side: 1 | -1; readonly span: Span } | null {
  if (turn && !alignedWith(turn, f.u.x, f.u.y)) return null;
  const span = bodySpan(f, p);
  if (!span) return null;
  const extent = span.aHi - span.aLo;
  if (extent <= span.cHi - span.cLo) return null;
  const w = Math.max(extent, width);
  const along = (span.aLo + span.aHi) / 2;
  if (along - w / 2 < -1 || along + w / 2 > f.length + 1 || w >= f.length - WALL_LEFT_MM) return null;
  const across = (span.cLo + span.cHi) / 2;
  // Its middle in the wall's body: the wall holds it, or it is turned or too wide for it; either way not a cavity.
  if (Math.abs(across) <= f.thickness / 2 + ACROSS_TOLERANCE_MM) return null;
  const side = across > 0 ? 1 : -1;
  const gap = side > 0 ? span.cLo - f.thickness / 2 : -f.thickness / 2 - span.cHi;
  return gap <= CAVITY_MM ? { side, span } : null;
}

/** The way a door's or window's own x axis runs in plan, when the file gives it an upright placement. */
function turnOf(opening: ImportProduct): Turn | null {
  return opening.placement && Math.abs(opening.placement.zAxis.z) > 0.99 ? opening.placement.xAxis : null;
}

/**
 * Where a door or window the file links to no wall is in this converted wall, in plan: `in` it, where the wall takes it;
 * `in_front` of its face, where it stays linked; or null, not in it at all. The finder and a wall written in pieces
 * (`gapsAreOpenings`) both ask this, of the wall as it is stored, so a gap never closes over a door that then stays linked.
 */
export function placeInWall(wall: Wall, opening: ImportProduct): "in" | "in_front" | null {
  const b = opening.geometry.bounds;
  if (!b || !inWall(wall, b, turnOf(opening))) return null;
  return besideWall(wall, opening) ? "in_front" : "in";
}

/**
 * Whether a door or window would be drawn beside where the file has it: its middle is outside the wall's faces and its
 * body doesn't reach the wall's middle. False when its depth can't be read (only a world box in a wall at an angle).
 */
function besideWall(wall: Wall, opening: ImportProduct): boolean {
  const f = frameOfWall(wall);
  const span = f && bodySpan(f, opening);
  if (!span || Math.abs(span.cLo + span.cHi) / 2 <= f.thickness / 2 + TOUCH_MM) return false;
  return span.cLo > -TOUCH_MM || span.cHi < TOUCH_MM;
}

/** How far past a door's or window's ends and top and bottom a second leaf's piece may stop and still back it. */
const BACKING_REACH_MM = 100;
// A turned wall can project both gaps onto one grid axis. The wall-frame checks still bound each gap separately.
const CAVITY_SEARCH_MM = Math.hypot(CAVITY_MM, BACKING_REACH_MM);

/**
 * Whether another wall stands on a door's or window's far side from its wall, as the other leaf of a cavity: parallel,
 * reaching at least to its middle and starting within `CAVITY_MM` of its front face, beside or round it (its ends,
 * bottom or top within `BACKING_REACH_MM`): the outer leaf, whole or in pieces round it.
 */
function behind(
  f: Frame,
  front: { readonly side: 1 | -1; readonly span: Span },
  z: { readonly min: number; readonly max: number },
  other: WallEntry,
  converted: (sourceId: string) => BimElement | null,
): boolean {
  const b = other.product.geometry.bounds;
  if (!b || b.max.z < z.min - BACKING_REACH_MM || b.min.z > z.max + BACKING_REACH_MM) return false;
  const record = converted(other.product.sourceId);
  let q: Span | null;
  if (record?.kind === "wall") {
    const g = frameOfWall(record);
    if (!g || Math.abs(g.u.x * f.u.y - g.u.y * f.u.x) > ALIGN_SIN) return false;
    const n = { x: (-g.u.y * g.thickness) / 2, y: (g.u.x * g.thickness) / 2 };
    const end = { x: g.o.x + g.u.x * g.length, y: g.o.y + g.u.y * g.length };
    q = spanOf(f, [[
      { x: g.o.x + n.x, y: g.o.y + n.y }, { x: g.o.x - n.x, y: g.o.y - n.y },
      { x: end.x + n.x, y: end.y + n.y }, { x: end.x - n.x, y: end.y - n.y },
    ]]);
  } else {
    q = spanIn(f, other.product);
    if (q && q.aHi - q.aLo <= q.cHi - q.cLo) return false;
  }
  if (!q) return false;
  const { span, side } = front;
  // Across, measured away from the wall: the window from `near` to `far`, the other wall from `lo` to `hi`.
  const [near, far] = side > 0 ? [span.cLo, span.cHi] : [-span.cHi, -span.cLo];
  const [lo, hi] = side > 0 ? [q.cLo, q.cHi] : [-q.cHi, -q.cLo];
  if (hi < (near + far) / 2 || lo > far + CAVITY_MM) return false;
  return q.aHi >= span.aLo - BACKING_REACH_MM && q.aLo <= span.aHi + BACKING_REACH_MM;
}

function alignedWith(turn: Turn, ux: number, uy: number): boolean {
  const size = Math.hypot(turn.x, turn.y);
  return size > 0 && Math.abs(turn.x * uy - turn.y * ux) / size <= ALIGN_SIN;
}

/** Whether a box's middle (with its turn, when known) is inside a converted wall's body, short of its whole length, and lined up with it. */
function inWall(wall: Wall, box: NonNullable<ImportProduct["geometry"]["bounds"]>, turn: { readonly x: number; readonly y: number } | null): boolean {
  const at = { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2 };
  const dx = wall.end.x - wall.start.x;
  const dy = wall.end.y - wall.start.y;
  const length = Math.hypot(dx, dy);
  if (!(length > 0)) return false;
  const ux = dx / length;
  const uy = dy / length;
  const along = (at.x - wall.start.x) * ux + (at.y - wall.start.y) * uy;
  const across = Math.abs(-(at.x - wall.start.x) * uy + (at.y - wall.start.y) * ux);
  if (along < 0 || along > length || across > wall.thickness / 2 + ACROSS_TOLERANCE_MM) return false;
  const extent = Math.abs((box.max.x - box.min.x) * ux) + Math.abs((box.max.y - box.min.y) * uy);
  if (extent >= length - WALL_LEFT_MM) return false;
  if (!turn) return true;
  const size = Math.hypot(turn.x, turn.y);
  return size > 0 && Math.abs(turn.x * uy - turn.y * ux) / size <= ALIGN_SIN;
}
