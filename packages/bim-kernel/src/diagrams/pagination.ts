import { oneLineItemsExtent, type OneLineItem, type OneLineTextLine } from "../layout/one-line";
import type { Vec2 } from "../types";

/**
 * What every diagram that splits across sheets, or prints a title and notes,
 * shares: how many sheets a wide diagram takes (`sheetCount`, else from
 * `maxWidthMm`), which sheet a `sheetIndex` names, how a row of measured
 * pieces is cut into balanced slices, what a continuation callout says, and
 * where the title and the numbered notes block print. A layout decides only
 * what it cuts (a bus's children, the stations along a line); the rules here
 * are the same for every diagram kind, so two kinds can't disagree about
 * "SHEET 2 OF 3".
 */

/** The most sheets one diagram splits across (the hints schema's limit). */
export const DIAGRAM_MAX_SHEETS = 20;

/** The label a sheet goes by on continuation callouts: its own number (`sheetNumbers`, 1-based order), else its index. */
export function diagramSheetLabel(index1Based: number, sheetNumbers?: readonly string[]): string {
  const custom = sheetNumbers?.[index1Based - 1]?.trim();
  return custom && custom.length > 0 ? custom : String(index1Based);
}

/**
 * How many sheets a diagram `totalWidthMm` wide is split across: `sheetCount`
 * when given, else as many `maxWidthMm` wide sheets as it takes (one when it
 * fits or no width is given). Always 1 to `DIAGRAM_MAX_SHEETS`.
 */
export function diagramSheetCount(totalWidthMm: number, opts: { readonly sheetCount?: number; readonly maxWidthMm?: number }): number {
  if (opts.sheetCount !== undefined) return Math.max(1, Math.min(DIAGRAM_MAX_SHEETS, Math.floor(opts.sheetCount)));
  if (opts.maxWidthMm !== undefined && Number.isFinite(opts.maxWidthMm) && opts.maxWidthMm > 0) {
    return totalWidthMm <= opts.maxWidthMm ? 1 : Math.max(2, Math.min(DIAGRAM_MAX_SHEETS, Math.ceil(totalWidthMm / Math.max(80, opts.maxWidthMm))));
  }
  return 1;
}

/** The sheet a `sheetIndex` hint names among `count` sheets: 1-based, absent the first, past the end the last. */
export function diagramSheetIndex(sheetIndex: number | undefined, count: number): number {
  return Math.max(1, Math.min(Math.max(1, count), Math.floor(sheetIndex ?? 1)));
}

/** Whether the hints ask for one sheet of a split diagram (a sheet index, or more than one sheet). */
export function diagramWantsSheets(opts: { readonly sheetIndex?: number; readonly sheetCount?: number }): boolean {
  return opts.sheetIndex !== undefined || (opts.sheetCount !== undefined && opts.sheetCount > 1);
}

/** Partition `items` with measured widths into `count` contiguous, non-empty, width-balanced slices in O(N). */
export function partitionBalanced<T>(items: readonly T[], widths: readonly number[], count: number): T[][] {
  const n = items.length;
  const k = Math.max(1, Math.min(count, n));
  const out: T[][] = [];
  let remainingWidth = widths.reduce((sum, w) => sum + w, 0);
  let idx = 0;
  for (let s = 0; s < k; s++) {
    const sheetsLeft = k - s;
    if (sheetsLeft === 1) {
      out.push(items.slice(idx));
      break;
    }
    const target = remainingWidth / sheetsLeft;
    const maxEnd = n - (sheetsLeft - 1);
    const slice: T[] = [];
    let acc = 0;
    while (idx < maxEnd) {
      const w = widths[idx] ?? 0;
      if (slice.length > 0 && acc + w > target) {
        // Pick whichever cut (before vs after this item) is closer to the balanced target width.
        if (Math.abs(acc + w - target) > Math.abs(target - acc)) break;
      }
      const item = items[idx];
      if (item !== undefined) slice.push(item);
      acc += w;
      idx += 1;
      if (acc >= target) break;
    }
    if (slice.length === 0 && idx < maxEnd) {
      const item = items[idx];
      if (item !== undefined) slice.push(item);
      acc += widths[idx] ?? 0;
      idx += 1;
    }
    remainingWidth = Math.max(0, remainingWidth - acc);
    out.push(slice);
  }
  return out;
}

/** What a continuation callout says: where the line comes from, or where it carries on. */
export function diagramContinuationText(direction: "from" | "on", sheetLabel: string): string {
  return direction === "from" ? `CONT. FROM SHEET ${sheetLabel}` : `CONT. ON SHEET ${sheetLabel}`;
}

/** A split diagram's title on one of its sheets ("POWER ONE-LINE (SHEET 2 OF 3)"); an unsplit diagram keeps its title as given. */
export function diagramSheetTitle(title: string | undefined, sheetIndex: number, sheetCount: number): string | undefined {
  if (!title) return undefined;
  return sheetCount > 1 ? `${title} (SHEET ${sheetIndex} OF ${sheetCount})` : title;
}

/** Notes print once, on a split diagram's last sheet. */
export function diagramSheetNotes(notes: readonly string[] | undefined, sheetIndex: number, sheetCount: number): readonly string[] | undefined {
  return notes && notes.length > 0 && sheetIndex === sheetCount ? notes : undefined;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

export interface DiagramTitleNotes {
  readonly title?: string;
  readonly notes?: readonly string[];
  /** The least width of the title's text box, mm. Default 100. */
  readonly titleMinWidthMm?: number;
  /** The least width of the notes block, mm. Default 120. */
  readonly notesMinWidthMm?: number;
  /** A fitted diagram: neither block is wider than this. */
  readonly maxWidthMm?: number;
}

/** The numbered notes block as it prints: NOTES: then "1. …", upper case. */
export function diagramNotesLines(notes: readonly string[]): OneLineTextLine[] {
  return [{ text: "NOTES:", bold: true }, ...notes.map((n, i) => ({ text: `${i + 1}. ${n.toUpperCase()}` }))];
}

/**
 * The title (bold, upper case, 10 mm over what is drawn, node `title`) and the
 * numbered notes block (8 mm under it, node `notes`) of a diagram whose drawn
 * items have `extent`. Both start at the drawing's left edge and are moved by
 * hand through `textOffsets` like any other block of diagram text.
 */
export function diagramTitleAndNotesItems(extent: { readonly min: Vec2; readonly max: Vec2 }, opts: DiagramTitleNotes): OneLineItem[] {
  const out: OneLineItem[] = [];
  const width = extent.max.x - extent.min.x;
  const cap = (w: number) => (opts.maxWidthMm !== undefined && opts.maxWidthMm > 0 ? Math.min(w, Math.max(width, opts.maxWidthMm)) : w);
  if (opts.title) {
    out.push({ shape: "text", at: { x: extent.min.x, y: r2(extent.max.y + 10) }, widthMm: cap(Math.max(opts.titleMinWidthMm ?? 100, width)), lines: [{ text: opts.title.toUpperCase(), bold: true }], nodeId: "title", role: "note" });
  }
  if (opts.notes && opts.notes.length > 0) {
    out.push({ shape: "text", at: { x: extent.min.x, y: r2(extent.min.y - 8) }, widthMm: cap(Math.max(opts.notesMinWidthMm ?? 120, width)), lines: diagramNotesLines(opts.notes), nodeId: "notes", role: "note" });
  }
  return out;
}

/** Add the title and notes of `opts` to `items`, placed against what `items` already draws. */
export function appendDiagramTitleAndNotes(items: OneLineItem[], opts: DiagramTitleNotes): void {
  if (!opts.title && !(opts.notes && opts.notes.length > 0)) return;
  items.push(...diagramTitleAndNotesItems(oneLineItemsExtent(items), opts));
}
