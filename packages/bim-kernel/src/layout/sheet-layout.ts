import { DEFAULT_UNIT_SYSTEM, paperSizeText, unitSystemOf, type UnitSystem } from "../display-units";
import { documentIndex, viewportAnchorSize, viewportFrameSize } from "../commands/views";
import { STANDARD_SCALES, PAPER_SIZES, sheetPaperSize, viewportHasTitle } from "../documents";
import { DEFAULT_ALIGNMENT_GUIDES, titleBlockDrawingArea } from "../drawing/title-block-definition";
import type { ModelState, Sheet, Vec2, ViewElement } from "../types";
import type { BatchCommand } from "../commands/batch";
import type { ViewCommand } from "../commands/views";
import type { Rect } from "../crop";

/**
 * Deterministic sheet layout: where viewports go and at what scale, so an
 * agent (or a person's "arrange" button) gets the same answer every time for
 * the same model. No search, no randomness: shelf packing in the order given,
 * or an aligned grid, inside the sheet's drawing area (inside the border, left
 * of the title block), with room under each frame for its view title.
 */

/** Border inset, mm (the drawn border sits 1/2" in). */
const BORDER_MM = 12.7;
/** Space under a frame for "1  VIEW NAME" and "SCALE: …". */
export const VIEW_TITLE_BAND_MM = 16;
const DEFAULT_GAP_MM = 12;

export interface LayoutItem {
  readonly viewportId: string;
  readonly viewId: string;
  readonly name: string;
  readonly isSchedule: boolean;
  /** False when the viewport prints no title (`title: "none"` or schedule); absent means true for non-schedules. */
  readonly hasTitle?: boolean;
  readonly scale: number;
  /** Frame size at `scale`, paper mm. */
  readonly size: Vec2;
}

export interface LayoutMove {
  readonly viewportId: string;
  readonly viewName: string;
  readonly center: Vec2;
  /** Present when the layout changed the viewport's scale to fit. */
  readonly scale?: number;
}

export interface SheetLayout {
  readonly area: Rect;
  readonly moves: readonly LayoutMove[];
  /** Viewports that don't fit even at the smallest allowed scale; left where they are. */
  readonly unplaced: readonly { readonly viewportId: string; readonly viewName: string; readonly reason: string }[];
}

export interface SheetLayoutOptions {
  readonly mode: "pack" | "grid";
  /** Grid only: columns (default: as many as fit the widest frame). */
  readonly columns?: number;
  readonly gapMm?: number;
  /** Change a view's scale to the largest standard one that fits the area (never larger than it is now). */
  readonly fitScales?: boolean;
  /** Smallest drawing allowed when fitting (largest scale number), e.g. 96 for 1/8" = 1'-0". */
  readonly minScale?: number;
  /** Viewport ids in the order to lay them out; absent: the sheet's view order. */
  readonly order?: readonly string[];
}

/** The printable frame inside the border, excluding the title strip. */
export function sheetDrawingBounds(sheet: Pick<Sheet, "props">): Rect {
  const row = sheet.props?.titleBlockRow;
  if (row) return titleBlockDrawingArea(row.definition);
  const paper = PAPER_SIZES[sheet.props?.titleBlock ?? "arch_d_mutinybim"];
  const titleBlockW = paper.x < 600 ? 70 : 100;
  return { min: { x: BORDER_MM, y: BORDER_MM }, max: { x: paper.x - BORDER_MM - titleBlockW, y: paper.y - BORDER_MM } };
}

/** Leave a 6 mm gap for viewport placement inside the printable frame. */
export function sheetDrawingArea(sheet: Pick<Sheet, "props">): Rect {
  const pad = 6;
  const area = sheetDrawingBounds(sheet);
  return { min: { x: area.min.x + pad, y: area.min.y + pad }, max: { x: area.max.x - pad, y: area.max.y - pad } };
}

/** Nonprinting paper coordinates, independent of sheet linework and review markups. */
export interface AlignmentGrid {
  readonly columns: readonly number[];
  readonly rows: readonly number[];
  readonly columnCenters: readonly number[];
  readonly rowCenters: readonly number[];
  readonly headerRows: readonly number[];
}

/** Boundaries include the outer edges so an item can span any number of cells. */
export function sheetAlignmentGuides(sheet: Pick<Sheet, "props">): AlignmentGrid | null {
  if (!sheet.props?.showAlignmentGuides) return null;
  const grid = sheet.props.titleBlockRow?.definition.alignmentGuides ?? DEFAULT_ALIGNMENT_GUIDES;
  const { min, max } = sheetDrawingArea(sheet);
  if (max.x <= min.x || max.y <= min.y) return null;
  function axis(start: number, end: number, count: number, centers: boolean) {
    if (centers && !grid.centerlines) return [];
    return Array.from({ length: count + (centers ? 0 : 1) }, (_, i) => start + (i + (centers ? 0.5 : 0)) * (end - start) / count);
  }
  const rows = axis(min.y, max.y, grid.rows, false);
  const offset = grid.headerOffsetMm;
  // A short row never borrows the next row’s header when the paper changes.
  const headerRows = offset && offset < (max.y - min.y) / grid.rows ? rows.slice(0, -1).map(y => y + offset) : [];
  return {
    columns: axis(min.x, max.x, grid.columns, false), rows, headerRows,
    columnCenters: axis(min.x, max.x, grid.columns, true), rowCenters: axis(min.y, max.y, grid.rows, true),
  };
}

/** Snap the closest edge or centre per axis. Return the adjusted travel, preserving size. */
export function snapSheetDelta(grid: AlignmentGrid | null, box: Rect, delta: Vec2, reachMm: number): Vec2 {
  if (!grid) return delta;
  function snap(axis: "x" | "y", targets: readonly number[]) {
    const d = delta[axis];
    const anchors = [box.min[axis], box.max[axis], (box.min[axis] + box.max[axis]) / 2];
    let best = Infinity;
    for (const target of targets) for (const anchor of anchors) {
      const gap = target - anchor - d;
      if (Math.abs(gap) < Math.abs(best)) best = gap;
    }
    return Math.abs(best) <= reachMm ? d + best : d;
  }
  return { x: snap("x", [...grid.columns, ...grid.columnCenters]), y: snap("y", [...grid.rows, ...grid.rowCenters, ...grid.headerRows]) };
}

/** A viewport whose frame runs past its sheet's drawing area, in words an agent or a person can act on. */
export interface ViewportOverhang {
  readonly viewportId: string;
  readonly viewId: string;
  readonly sheetId: string;
  readonly message: string;
}

/** Frames this close to the drawing area's edge (paper mm) still count as inside it. */
export const OVERHANG_TOLERANCE_MM = 0.5;


/** The overhang of a frame (top-left `min`, paper mm) on `sheet`, or null when it sits inside the drawing area. */
export function frameOverhang(sheet: Sheet, view: Pick<ViewElement, "id" | "name" | "props">, viewportId: string, min: Vec2, size: Vec2, units: UnitSystem = DEFAULT_UNIT_SYSTEM): ViewportOverhang | null {
  const area = sheetDrawingArea(sheet);
  const t = OVERHANG_TOLERANCE_MM;
  if (min.x >= area.min.x - t && min.y >= area.min.y - t && min.x + size.x <= area.max.x + t && min.y + size.y <= area.max.y + t) return null;
  const paper = sheetPaperSize(sheet);
  const remedy = view.props?.diagram ? "Move it, change what it draws (hints: orientation, hidden, roots), or use a bigger title block." : "Move it, resize it (crop), use a smaller scale, or a bigger title block.";
  return {
    viewportId,
    viewId: view.id,
    sheetId: sheet.id,
    message: `Viewport "${view.name}" on sheet ${sheet.number} is ${paperSizeText(size.x, size.y, units)} and runs past the sheet's drawing area (inside the border, left of the title block: ${paperSizeText(area.max.x - area.min.x, area.max.y - area.min.y, units)} on a ${paperSizeText(paper.x, paper.y, units)} sheet), so part of it falls outside the border or under the title block. ${remedy}`,
  };
}

/** Viewports among `ids` whose stored frame (centre and size) runs past their sheet's drawing area. No model scan: what an edit just set. */
export function storedViewportOverhangs(model: Pick<ModelState, "elements"> & { readonly settings?: ModelState["settings"] }, ids: readonly string[]): ViewportOverhang[] {
  const out: ViewportOverhang[] = [];
  for (const id of ids) {
    const vp = model.elements[id];
    if (vp?.kind !== "viewport" || vp.deleted) continue;
    const sheet = model.elements[vp.sheetId];
    const view = model.elements[vp.viewId];
    if (sheet?.kind !== "sheet" || sheet.deleted || view?.kind !== "view" || view.deleted) continue;
    const size = viewportAnchorSize(vp, view);
    const found = frameOverhang(sheet, view, vp.id, { x: vp.center.x - size.x / 2, y: vp.center.y - size.y / 2 }, size, unitSystemOf(model));
    if (found) out.push(found);
  }
  return out;
}

function band(item: Pick<LayoutItem, "isSchedule" | "hasTitle">): number {
  return item.isSchedule || item.hasTitle === false ? 0 : VIEW_TITLE_BAND_MM;
}

/** The largest standard drawing (smallest scale number, not larger than `current`) whose frame fits `room`. */
export function fitScale(
  model: ModelState,
  view: ViewElement,
  current: number,
  room: Vec2,
  minScale = 192,
  titleBandMm = VIEW_TITLE_BAND_MM,
): number | null {
  const candidates = STANDARD_SCALES.map((s) => s.scale).filter((s) => s >= current && s <= Math.max(minScale, current)).sort((a, b) => a - b);
  for (const s of candidates) {
    const size = viewportFrameSize(model, view, s);
    if (size.x <= room.x && size.y + titleBandMm <= room.y) return s;
  }
  return null;
}

function items(model: ModelState, sheet: Sheet, order: readonly string[] | undefined): LayoutItem[] {
  const vps = documentIndex(model).viewportsBySheet.get(sheet.id) ?? [];
  const out: LayoutItem[] = [];
  for (const vp of vps) {
    const view = model.elements[vp.viewId];
    if (view?.kind !== "view" || view.deleted) continue;
    const isSchedule = view.viewType === "schedule";
    out.push({
      viewportId: vp.id,
      viewId: view.id,
      name: view.name,
      isSchedule,
      hasTitle: !isSchedule && viewportHasTitle(vp.title),
      scale: vp.scale,
      size: viewportFrameSize(model, view, vp.scale),
    });
  }
  const rank = (i: LayoutItem) => {
    const explicit = order?.indexOf(i.viewportId) ?? -1;
    return explicit >= 0 ? explicit : 10_000 + sheet.viewIds.findIndex((v) => v === i.viewId);
  };
  return out.sort((a, b) => rank(a) - rank(b));
}

/** Lay out every viewport on a sheet. Pure: returns the moves; the caller sends them as one batch. */
export function layoutSheet(model: ModelState, sheetId: string, opts: SheetLayoutOptions): SheetLayout {
  const sheet = model.elements[sheetId];
  if (sheet?.kind !== "sheet" || sheet.deleted) throw new Error(`Sheet ${sheetId} does not exist`);
  const area = sheetDrawingArea(sheet);
  const room = { x: area.max.x - area.min.x, y: area.max.y - area.min.y };
  const gap = opts.gapMm ?? DEFAULT_GAP_MM;
  const unplaced: Array<{ viewportId: string; viewName: string; reason: string }> = [];
  const placed: LayoutItem[] = [];
  const all = items(model, sheet, opts.order);
  const originalScale = new Map(all.map((i) => [i.viewportId, i.scale]));
  for (const item of all) {
    let it = item;
    const tooBig = it.size.x > room.x || it.size.y + band(it) > room.y;
    const view = model.elements[it.viewId];
    // A live diagram, like a schedule, prints at its own size: no scale to fit.
    const ownSize = it.isSchedule || (view?.kind === "view" && Boolean(view.props?.diagram));
    if (tooBig && opts.fitScales && !ownSize && view?.kind === "view") {
      const s = fitScale(model, view, it.scale, room, opts.minScale, band(it));
      if (s !== null) it = { ...it, scale: s, size: viewportFrameSize(model, view, s) };
    }
    if (it.size.x > room.x || it.size.y + band(it) > room.y) {
      const remedy = ownSize && !it.isSchedule ? "A live diagram prints at its own size: change what it draws (hints: orientation, hidden, roots), or use a bigger title block." : "Use a smaller scale, crop it tighter, or a bigger title block.";
      unplaced.push({ viewportId: it.viewportId, viewName: it.name, reason: `Its frame (${paperSizeText(it.size.x, it.size.y, unitSystemOf(model))}) is bigger than the sheet's drawing area (${paperSizeText(room.x, room.y, unitSystemOf(model))}). ${remedy}` });
      continue;
    }
    placed.push(it);
  }
  const centers = opts.mode === "grid" ? grid(placed, area, gap, opts.columns) : pack(placed, area, gap);
  const moves: LayoutMove[] = [];
  placed.forEach((it, i) => {
    const center = centers[i];
    if (!center) {
      unplaced.push({ viewportId: it.viewportId, viewName: it.name, reason: "There is no room left on the sheet for it. Move it to another sheet or use a smaller scale." });
      return;
    }
    moves.push({ viewportId: it.viewportId, viewName: it.name, center, ...(originalScale.get(it.viewportId) !== it.scale ? { scale: it.scale } : {}) });
  });
  return { area, moves, unplaced };
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** Shelves left to right, top to bottom; each shelf as tall as its tallest frame. Null where nothing fits. */
function pack(list: readonly LayoutItem[], area: Rect, gap: number): Array<Vec2 | null> {
  const only = list.length === 1 ? list[0] : undefined;
  if (only) {
    // One drawing on a sheet sits in the middle of the drawing area, its title under it.
    const h = only.size.y + band(only);
    return [{ x: round2((area.min.x + area.max.x) / 2), y: round2((area.min.y + area.max.y) / 2 - h / 2 + only.size.y / 2) }];
  }
  const out: Array<Vec2 | null> = [];
  let x = area.min.x;
  let y = area.min.y;
  let shelf = 0;
  for (const it of list) {
    const h = it.size.y + band(it);
    if (x > area.min.x && x + it.size.x > area.max.x) {
      x = area.min.x;
      y += shelf + gap;
      shelf = 0;
    }
    if (y + h > area.max.y || x + it.size.x > area.max.x) {
      out.push(null);
      continue;
    }
    out.push({ x: round2(x + it.size.x / 2), y: round2(y + it.size.y / 2) });
    x += it.size.x + gap;
    shelf = Math.max(shelf, h);
  }
  return out;
}

/** An aligned grid: equal column widths and row heights (the largest frame in each), frames centred in their cells. */
function grid(list: readonly LayoutItem[], area: Rect, gap: number, wantColumns: number | undefined): Array<Vec2 | null> {
  if (list.length === 0) return [];
  const cellW = Math.max(...list.map((i) => i.size.x));
  const cellH = Math.max(...list.map((i) => i.size.y + band(i)));
  const fitColumns = Math.max(1, Math.floor((area.max.x - area.min.x + gap) / (cellW + gap)));
  const columns = Math.max(1, Math.min(wantColumns ?? fitColumns, fitColumns, list.length));
  return list.map((it, i) => {
    const col = i % columns;
    const row = Math.floor(i / columns);
    const top = area.min.y + row * (cellH + gap);
    if (top + cellH > area.max.y + 1e-6) return null;
    const left = area.min.x + col * (cellW + gap);
    return { x: round2(left + cellW / 2), y: round2(top + (cellH - band(it)) / 2) };
  });
}

/** Paper mm: a viewport this close to its laid-out spot is already there. */
const SAME_SPOT_MM = 0.01;

/**
 * Where every viewport on a sheet goes, as one batch of viewport moves (and
 * scale changes) for the ones not already there. Null command: nothing
 * moves. The Views & Sheets Arrange, an agent's bim_auto_layout_sheet and a
 * script's documents.packSheet send this same edit.
 */
export function sheetLayoutCommand(model: ModelState, sheetId: string, opts: Parameters<typeof layoutSheet>[2]) {
  const planned = layoutSheet(model, sheetId, opts);
  const layout = {
    ...planned,
    moves: planned.moves.filter((m) => {
      const vp = model.elements[m.viewportId];
      if (vp?.kind !== "viewport") return true;
      const moved = Math.hypot(vp.center.x - m.center.x, vp.center.y - m.center.y) > SAME_SPOT_MM;
      return moved || (m.scale !== undefined && m.scale !== vp.scale);
    }),
  };
  const steps: ViewCommand[] = [];
  for (const m of layout.moves) {
    if (m.scale !== undefined) steps.push({ type: "set_viewport_scale", viewportId: m.viewportId, scale: m.scale });
    steps.push({ type: "move_viewport", viewportId: m.viewportId, center: m.center });
  }
  const command: BatchCommand | null = steps.length > 0 ? { type: "batch_documents", label: `Lay out ${layout.moves.length} view${layout.moves.length === 1 ? "" : "s"}`, commands: steps } : null;
  return { layout, command };
}
