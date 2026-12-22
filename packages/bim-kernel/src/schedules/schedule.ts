import { emForCapHeight, textWidth } from "../annotation/text-layout";
import { elementsOfKind, recordsOfKinds } from "../store";
import { elementKindTable, type ElementKindTable } from "../registry/element-kind-point";
import type { BimElement, ModelState, Vec2 } from "../types";
import type { Primitive } from "../drawing/sheet";
import {
  pushTableFillRect,
  pushTableOuterBorder,
  resolveTableDividerPen,
  resolveTableHeaderGrey,
  type SheetTableBorder,
  type SheetTableDivider,
  type SheetTableGraphics,
  type SheetTableHeaderFill,
  type SheetTableTitleAlign,
} from "../drawing/table-graphics";
import { isRelationshipField } from "../fields/resolver";
import type { ScheduleCategory, ScheduleColumn, ScheduleDefinition } from "../documents";
import { SCHEDULE_CATEGORY_LABELS, type StaticScheduleAlign } from "./definition";
import { BASE_FIELDS, DUCT_FIELDS, elementRecord, isDeleted, lastRevision, PANEL_FIELDS, PIPE_FIELDS, POWERED_FIELDS, SHEET_FIELDS, withRelationshipFields, type RecordModel, type Record_ } from "./records";
import { formatScheduleCell, isCutSheetColumn, parseScheduleCellLink, type DocumentUrlResolver, type ScheduleCellLinkOptions } from "./cell-links";

export {
  formatScheduleCell,
  isCutSheetColumn,
  isUnsafeUriScheme,
  parseScheduleCellLink,
  resolveScheduleHref,
  sanitizeScheduleHref,
  type DocumentUrlResolver,
  type FormattedScheduleCell,
  type ParsedScheduleCellLink,
  type ScheduleCellLinkOptions,
} from "./cell-links";

/**
 * Model-driven schedules: a table of one category's elements (or the set's
 * sheets), evaluated from the model at the revision it is drawn from. Nothing
 * is stored but the definition, so a schedule on a sheet always prints what the
 * model says. The table's paper size is its "window" (scale 1), so a schedule
 * view places, follows and prints through the same viewport path as any view.
 */


const ROW_TEXT_MM = 2.5;
const PAD_MM = 1.5;
const MIN_COL_MM = 12;
const MAX_COL_MM = 120;
/** Text widths come from the note font's metrics; the printed Helvetica runs a few percent wider. */
const WIDTH_SAFETY = 1.08;
/** One comparer for every sort: building one per comparison is most of a large schedule's cost. */
const COLLATOR = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

export interface ScheduleField {
  readonly key: string;
  readonly label: string;
}

/** How a printed row reads: an element, a sub-row under it, a group heading spanning the table, a group footer or the grand total. */
export type ScheduleRowStyle = "item" | "child" | "group" | "footer" | "total";

export interface EvaluatedSchedule {
  readonly title: string;
  readonly headings: readonly string[];
  readonly rows: readonly (readonly string[])[];
  /** The element ids behind each row (combined rows list every one). */
  readonly elementIds: readonly (readonly string[])[];
  /** Per row; absent: every row is an element row (v1 schedules). */
  readonly rowStyles?: readonly ScheduleRowStyle[];
  /** Field path or column key per printed column (used to recognize explicit cut-sheet / document link columns). */
  readonly columnKeys?: readonly (string | null)[];
  /** Body cell alignment in printed column order. Defaults to centered. */
  readonly columnAlignments?: readonly StaticScheduleAlign[];
}

/** What every schedule of an element record reads, each category listed from the kind index on first read. */
interface ScheduleIndex {
  readonly levels: ReadonlyMap<string, string>;
  readonly partTypes: readonly Extract<BimElement, { kind: "part_type" }>[];
  /** Elements that can appear in a schedule of this category: the category's own kinds in model order, then its parts in model order. */
  category(c: ScheduleCategory): readonly BimElement[];
}

const indexes = new WeakMap<object, ScheduleIndex>();

/** The non-part elements a category lists. */
function categoryKinds(elements: ModelState["elements"], c: ScheduleCategory, table: ElementKindTable): BimElement[] {
  switch (c) {
    case "sheet_list":
      return elementsOfKind(elements, "sheet").filter((el) => !el.deleted);
    case "duct":
      return elementsOfKind(elements, "run_segment").filter((el) => el.domain === "duct");
    case "pipe":
      return elementsOfKind(elements, "run_segment").filter((el) => el.domain === "pipe");
    default:
      return recordsOfKinds(elements, listedKinds(c, table));
  }
}

/** The add-on kinds whose rows list their records under schedule category `c` (`scheduleCategory` with `scheduleListing`), in row order. */
function listedKinds(c: ScheduleCategory, table: ElementKindTable): readonly string[] {
  return table.kinds.filter((kind) => {
    const row = table.row(kind);
    return row?.scheduleListing !== undefined && row.scheduleCategory === c;
  });
}

function scheduleIndex(model: Pick<ModelState, "elements">): ScheduleIndex {
  const cached = indexes.get(model.elements);
  if (cached) return cached;
  const elements = model.elements;
  const levels = new Map<string, string>();
  for (const el of elementsOfKind(elements, "level")) levels.set(el.id, el.name);
  const partTypes = elementsOfKind(elements, "part_type");
  // Which kinds a category lists is the set in force's, so the lists are kept per kind table.
  const listsByTable = new WeakMap<ElementKindTable, Map<ScheduleCategory, readonly BimElement[]>>();
  const built: ScheduleIndex = {
    levels,
    partTypes,
    category: (c) => {
      const table = elementKindTable();
      let lists = listsByTable.get(table);
      if (!lists) listsByTable.set(table, (lists = new Map<ScheduleCategory, readonly BimElement[]>()));
      const known = lists.get(c);
      if (known) return known;
      const out = categoryKinds(elements, c, table);
      for (const part of elementsOfKind(elements, "part")) {
        const type = elements[part.typeId];
        if (type?.kind === "part_type" && type.definition.category === c) out.push(part);
      }
      lists.set(c, out);
      return out;
    },
  };
  indexes.set(model.elements, built);
  return built;
}

function records(model: RecordModel, def: ScheduleDefinition): Record_[] {
  const index = scheduleIndex(model);
  const candidates = index.category(def.category);
  const out: Record_[] = [];
  if (def.category === "sheet_list") {
    for (const el of candidates) {
      if (el.kind !== "sheet") continue;
      const rev = lastRevision(el.props?.revisions);
      out.push({
        ids: [el.id],
        values: { number: el.number, name: el.title, revision: rev?.number ?? "", revision_date: rev?.date ?? "", revision_description: rev?.description ?? "" },
        numbers: {},
      });
    }
    return out;
  }
  const wantedLevel = def.level?.trim().toLowerCase();
  const paths = relationshipPaths(def);
  for (const el of candidates) {
    if (isDeleted(el)) continue;
    const base = elementRecord(model, el, index.levels);
    if (!base) continue;
    if (wantedLevel && (base.values.level ?? "").trim().toLowerCase() !== wantedLevel) continue;
    out.push(paths.length > 0 && (el.kind === "part" || el.kind === "service_link") ? withRelationshipFields(model, el.id, base, paths) : base);
  }
  return out;
}

/** Fields the definition reads through connections (circuit, panel, voltage_phase, feeder.source.name…). */
function relationshipPaths(def: ScheduleDefinition): string[] {
  const fields = [...def.columns.map((c) => c.field), ...(def.sort ?? []).map((s) => s.field), ...(def.filters ?? []).map((f) => f.field)];
  return [...new Set(fields.filter(isRelationshipField))];
}

/** Fields a schedule of this category can show, from what the model holds now. */
export function scheduleFields(model: Pick<ModelState, "elements">, category: ScheduleCategory): ScheduleField[] {
  if (category === "sheet_list") return Object.entries(SHEET_FIELDS).map(([key, label]) => ({ key, label }));
  if (category === "duct") return [...Object.entries(BASE_FIELDS), ...Object.entries(DUCT_FIELDS)].map(([key, label]) => ({ key, label }));
  if (category === "pipe") return [...Object.entries(BASE_FIELDS), ...Object.entries(PIPE_FIELDS)].map(([key, label]) => ({ key, label }));
  const out = new Map<string, string>(Object.entries(BASE_FIELDS));
  if (category === "mechanical_equipment" || category === "air_terminal") out.set("cfm", "CFM");
  let powered = false;
  for (const el of scheduleIndex(model).partTypes) {
    if (el.definition.category !== category) continue;
    if (el.definition.connectors?.some((c) => c.domain === "electrical")) powered = true;
    for (const p of [...el.definition.typeParams, ...el.definition.instanceParams]) {
      if (!out.has(p.name)) out.set(p.name, (p.label || p.name).toUpperCase());
    }
  }
  // Parts with a power connector: the live electrical fields, read through their circuit (these replace a typed "circuit" parameter).
  if (powered) for (const [key, label] of Object.entries(category === "electrical_equipment" ? PANEL_FIELDS : POWERED_FIELDS)) out.set(key, label);
  return [...out].map(([key, label]) => ({ key, label }));
}

function compareValues(a: Record_, b: Record_, field: string): number {
  const na = a.numbers[field];
  const nb = b.numbers[field];
  if (na !== undefined && nb !== undefined) return na - nb;
  return COLLATOR.compare(a.values[field] ?? "", b.values[field] ?? "");
}

function passes(rec: Record_, filter: NonNullable<ScheduleDefinition["filters"]>[number]): boolean {
  const text = (rec.values[filter.field] ?? "").toLowerCase();
  const want = filter.value.toLowerCase();
  const n = rec.numbers[filter.field];
  const wantN = Number(filter.value);
  switch (filter.op) {
    case "equals":
      return text === want;
    case "not_equals":
      return text !== want;
    case "contains":
      return text.includes(want);
    case "greater_than":
      return n !== undefined && Number.isFinite(wantN) ? n > wantN : COLLATOR.compare(text, want) > 0;
    case "less_than":
      return n !== undefined && Number.isFinite(wantN) ? n < wantN : COLLATOR.compare(text, want) < 0;
  }
}

function headingFor(col: ScheduleColumn, fields: ReadonlyMap<string, string>): string {
  return (col.heading ?? fields.get(col.field) ?? col.field.replace(/_/g, " ").toUpperCase()).trim();
}

/** The schedule's rows as they print, at this model state. */
export function evaluateSchedule(model: RecordModel, def: ScheduleDefinition): EvaluatedSchedule {
  const fields = new Map(scheduleFields(model, def.category).map((f) => [f.key, f.label]));
  let recs = records(model, def).filter((r) => (def.filters ?? []).every((f) => passes(r, f)));
  const sort = def.sort && def.sort.length > 0 ? def.sort : [{ field: def.category === "sheet_list" ? "number" : "mark" }];
  recs = [...recs].sort((a, b) => {
    for (const s of sort) {
      const c = compareValues(a, b, s.field);
      if (c !== 0) return "descending" in s && s.descending ? -c : c;
    }
    return 0;
  });
  const shown = def.columns.filter((c) => c.field !== "count");
  const rows: string[][] = [];
  const ids: string[][] = [];
  if (def.itemize === false) {
    const groups = new Map<string, { cells: string[]; ids: string[] }>();
    for (const r of recs) {
      const cells = shown.map((c) => r.values[c.field] ?? "");
      const key = JSON.stringify(cells);
      const g = groups.get(key);
      if (g) g.ids.push(...r.ids);
      else groups.set(key, { cells, ids: [...r.ids] });
    }
    for (const g of groups.values()) {
      rows.push(def.columns.map((c) => (c.field === "count" ? String(g.ids.length) : (g.cells[shown.indexOf(c)] ?? ""))));
      ids.push(g.ids);
    }
  } else {
    for (const r of recs) {
      rows.push(def.columns.map((c) => (c.field === "count" ? "1" : (r.values[c.field] ?? ""))));
      ids.push([...r.ids]);
    }
  }
  const headings = def.columns.map((c) => headingFor(c, fields));
  const columnKeys: (string | null)[] = def.columns.map((c) => c.field);
  if (def.itemize === false && !def.columns.some((c) => c.field === "count")) {
    headings.push("COUNT");
    columnKeys.push(null);
    rows.forEach((row, i) => row.push(String(ids[i]?.length ?? 0)));
  }
  return { title: (def.title ?? SCHEDULE_CATEGORY_LABELS[def.category]).toUpperCase(), headings, rows, elementIds: ids, columnKeys };
}

/** What an empty schedule prints under its headings: "NONE" unless the definition says otherwise ("" for nothing). */
export function scheduleEmptyRow(emptyText: string | undefined): string | null {
  const text = (emptyText ?? "NONE").trim();
  return text ? text.toUpperCase() : null;
}

export interface ScheduleTable {
  readonly evaluated: EvaluatedSchedule;
  /** The row printed in place of rows when there are none (null: headings only). */
  readonly placeholder: string | null;
  readonly columnWidths: readonly number[];
  /** Each heading as it prints: one line, or two when it is wider than its column. */
  readonly headingLines: readonly (readonly string[])[];
  /** The heading row's height (taller when a heading wraps). */
  readonly headingHeight: number;
  readonly titleHeight: number;
  readonly rowHeight: number;
  /** Per-row height (expands cleanly when any cell wraps to multiple lines; same as `rowHeight` for single-line rows). */
  readonly rowHeights: readonly number[];
  /** Pre-wrapped lines per [row][column] so printed schedules never truncate text with an ellipsis. */
  readonly cellLines: readonly (readonly (readonly string[])[])[];
  /** Sanitized URL or logical document ref per [row][column], resolved during layout. */
  readonly cellHrefs?: readonly (readonly (string | undefined)[])[];
  readonly textSize: number;
  /** Optional shared sheet table graphics overrides. */
  readonly graphics?: SheetTableGraphics;
  /** Pre-wrapped footer note lines rendered below the table / grand totals. */
  readonly footerNoteLines?: readonly (readonly string[])[];
  /** Total height occupied by the footer notes block (paper mm). */
  readonly footerNotesHeight?: number;
  /** Paper mm. */
  readonly size: Vec2;
}

function measure(text: string, size: number, bold: boolean): number {
  return textWidth(bold ? "bold" : "regular", text, emForCapHeight(size)) * WIDTH_SAFETY;
}

/** Most lines a heading wraps to. */
const HEADING_LINES = 2;
/** Maximum lines a wrapped body cell expands to so every printed specification remains complete and readable. */
const MAX_CELL_LINES = 5;

/** Word-wrap already-formatted cell text into lines fitting `width`, never truncating unless a single unbroken token exceeds the column. */
function wrapCellText(shown: string, width: number, size: number, bold: boolean, maxLines = MAX_CELL_LINES, padMm = PAD_MM): string[] {
  const room = width - padMm * 2 + 0.01;
  if (!shown || measure(shown, size, bold) <= room) return [shown];
  const words = shown.split(/\s+/).filter(Boolean);
  if (words.length <= 1) return [shown];
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (line && measure(next, size, bold) > room && lines.length < maxLines - 1) {
      lines.push(line);
      line = w;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** A heading broken at spaces to fit its column, at most HEADING_LINES lines (the last may still be too wide). */
function wrapHeading(heading: string, width: number, size: number, padMm = PAD_MM): string[] {
  return wrapCellText(heading, width, size, true, HEADING_LINES, padMm);
}

/** Headings that still don't fit their column after wrapping, in plain words (empty: every heading fits). */
export function scheduleHeadingsCut(model: RecordModel, def: ScheduleDefinition): string[] {
  const table = scheduleTable(model, def);
  const padMm = table.graphics?.cellPaddingMm ?? PAD_MM;
  const out: string[] = [];
  table.headingLines.forEach((lines, i) => {
    const w = table.columnWidths[i] ?? MIN_COL_MM;
    const widest = Math.max(...lines.map((l) => measure(l, table.textSize, true)));
    if (widest > w - padMm * 2) out.push(`"${table.evaluated.headings[i] ?? ""}" needs a column about ${Math.ceil(((widest + padMm * 2) / 25.4) * 100) / 100} in wide (it is ${Math.round((w / 25.4) * 100) / 100} in), so it prints cut off`);
  });
  return out;
}

/** Column widths and the table's paper size (the smallest a viewport frame may be is 1 in a side). */
export function scheduleTable(model: RecordModel, def: ScheduleDefinition, opts?: Pick<ScheduleTableOptions, "resolveDocumentUrl">): ScheduleTable {
  return layoutScheduleTable(evaluateSchedule(model, def), {
    textSizeMm: def.textSizeMm,
    emptyText: def.emptyText,
    widthsMm: def.columns.map((c) => c.widthMm),
    ...(def.graphics ? { graphics: def.graphics } : {}),
    ...(opts?.resolveDocumentUrl ? { resolveDocumentUrl: opts.resolveDocumentUrl } : {}),
  });
}

export interface ScheduleTableOptions {
  /** Row text height, paper mm. Absent: 2.5. */
  readonly textSizeMm?: number;
  /** See `scheduleEmptyRow`. */
  readonly emptyText?: string;
  /** Fixed paper widths by printed column; absent entries size to their longest text. */
  readonly widthsMm?: readonly (number | undefined)[];
  /** Host-neutral resolver for logical cut-sheet / document refs carried in schedule cells. */
  readonly resolveDocumentUrl?: DocumentUrlResolver;
  /** Optional shared sheet table graphics overrides. */
  readonly graphics?: SheetTableGraphics;
  /** Optional general notes rendered below the table / grand totals. */
  readonly footerNotes?: readonly string[];
}

/** Lay out evaluated rows as a printed table (v1 and v2 schedules share it). */
export function layoutScheduleTable(evaluated: EvaluatedSchedule, opts: ScheduleTableOptions): ScheduleTable {
  const g = opts.graphics;
  const textSize = g?.textSizeMm ?? opts.textSizeMm ?? ROW_TEXT_MM;
  const padMm = g?.cellPaddingMm !== undefined ? Math.max(0.4, Math.min(6, g.cellPaddingMm)) : PAD_MM;
  const rowHeight = Math.max(4, textSize * 2.6 + Math.max(0, padMm - PAD_MM) * 0.8);
  const titleHeight = rowHeight * 1.3;
  const resolveDocumentUrl = opts.resolveDocumentUrl;
  const cutSheetCols = evaluated.headings.map((heading, j) => isCutSheetColumn(evaluated.columnKeys?.[j], heading));
  const colLinkOpts: ScheduleCellLinkOptions[] = evaluated.headings.map((heading, j) => ({
    columnKey: evaluated.columnKeys?.[j],
    heading,
    resolveDocumentUrl,
    isCutSheetCol: cutSheetCols[j],
  }));
  // Format each body cell once so column measurement, line wrapping, and link href emission stay in lockstep.
  // Fast-path ordinary non-link cells without allocating per-cell options or wrapper objects.
  const formattedRows = new Array<readonly string[]>(evaluated.rows.length);
  let sparseHrefs: ((string | undefined)[] | undefined)[] | null = null;
  for (let r = 0; r < evaluated.rows.length; r++) {
    const cells = evaluated.rows[r]!;
    const style = evaluated.rowStyles?.[r];
    if (style === "group") {
      formattedRows[r] = [cells.join("")];
      continue;
    }
    let rowTexts: string[] | null = null;
    let rowHrefs: (string | undefined)[] | null = null;
    for (let j = 0; j < cells.length; j++) {
      const cell = cells[j]!;
      if (!cutSheetCols[j] && !cell.includes(":") && !cell.includes("|") && !cell.includes("](")) {
        continue;
      }
      const fmt = formatScheduleCell(cell, colLinkOpts[j]);
      if (fmt.text !== cell) {
        if (!rowTexts) rowTexts = cells.slice();
        rowTexts[j] = fmt.text;
      }
      if (fmt.href !== undefined) {
        if (!rowHrefs) rowHrefs = new Array(cells.length);
        rowHrefs[j] = fmt.href;
      }
    }
    formattedRows[r] = rowTexts ?? cells;
    if (rowHrefs) {
      if (!sparseHrefs) sparseHrefs = new Array(evaluated.rows.length);
      sparseHrefs[r] = rowHrefs;
    }
  }
  const columnWidths = evaluated.headings.map((heading, i) => {
    const fixed = opts.widthsMm?.[i];
    if (fixed !== undefined) return fixed;
    // Most cells repeat (types, levels); measure each distinct value once.
    const seen = new Set<string>();
    let longest = measure(heading, textSize, true);
    for (let r = 0; r < formattedRows.length; r++) {
      const style = evaluated.rowStyles?.[r];
      if (style === "group") continue;
      const bold = style === "footer" || style === "total";
      const display = formattedRows[r]?.[i] ?? "";
      const key = bold ? `\u0001${display}` : display;
      if (seen.has(key)) continue;
      seen.add(key);
      longest = Math.max(longest, measure(display, textSize, bold));
    }
    return Math.min(MAX_COL_MM, Math.max(MIN_COL_MM, longest + padMm * 2));
  });
  const titleWidth = measure(evaluated.title, textSize * 1.2, true) + padMm * 2;
  let width = Math.max(25.4, titleWidth, columnWidths.reduce((a, b) => a + b, 0));
  if (g?.maxWidthMm !== undefined && width > g.maxWidthMm) {
    width = Math.max(25.4, g.maxWidthMm);
  }
  // Spread or scale columns to match the final table width cleanly.
  const sum = columnWidths.reduce((a, b) => a + b, 0);
  const widths = sum > 0 && Math.abs(sum - width) > 0.01 ? columnWidths.map((w) => (w * width) / sum) : columnWidths;
  const placeholder = evaluated.rows.length === 0 ? scheduleEmptyRow(opts.emptyText) : null;
  const headingLines = evaluated.headings.map((h, i) => wrapHeading(h, widths[i] ?? MIN_COL_MM, textSize, padMm));
  const lineCount = Math.max(1, ...headingLines.map((l) => l.length));
  const headingHeight = rowHeight + (lineCount - 1) * textSize * 1.4;
  const lead = textSize * 1.38;
  const cellLines = new Array<string[][]>(formattedRows.length);
  const cellHrefs: (string | undefined)[][] = sparseHrefs
    ? formattedRows.map((_, r) => sparseHrefs![r] ?? [])
    : [];
  const rowHeights = new Array<number>(formattedRows.length);
  for (let r = 0; r < formattedRows.length; r++) {
    const formatted = formattedRows[r]!;
    const style = evaluated.rowStyles?.[r];
    if (style === "group") {
      const wrapped = wrapCellText(formatted[0] ?? "", width, textSize, true, MAX_CELL_LINES, padMm);
      cellLines[r] = [wrapped];
      rowHeights[r] = rowHeight + (wrapped.length - 1) * lead;
      continue;
    }
    const bold = style === "footer" || style === "total";
    const rowWrapped = new Array<string[]>(formatted.length);
    let maxL = 1;
    for (let j = 0; j < formatted.length; j++) {
      const lines = wrapCellText(formatted[j]!, widths[j] ?? MIN_COL_MM, textSize, bold, MAX_CELL_LINES, padMm);
      rowWrapped[j] = lines;
      if (lines.length > maxL) maxL = lines.length;
    }
    cellLines[r] = rowWrapped;
    rowHeights[r] = rowHeight + (maxL - 1) * lead;
  }
  const bodyH = rowHeights.length > 0 ? rowHeights.reduce((a, b) => a + b, 0) : placeholder ? rowHeight : 0;
  const rawFooterNotes = (opts.footerNotes ?? []).map((n) => n.trim()).filter((n) => n.length > 0);
  const noteSize = Math.max(1.8, textSize * 0.9);
  const noteLead = noteSize * 1.45;
  const footerNoteLines = rawFooterNotes.length > 0 ? rawFooterNotes.map((note) => wrapCellText(note, width, noteSize, false, 12, padMm)) : undefined;
  const footerNotesHeight = footerNoteLines
    ? padMm + footerNoteLines.reduce((acc, lines) => acc + lines.length * noteLead, 0) + Math.max(0, footerNoteLines.length - 1) * (noteSize * 0.4) + padMm
    : 0;
  const height = Math.max(25.4, titleHeight + headingHeight + bodyH + footerNotesHeight);
  return {
    evaluated,
    placeholder,
    headingLines,
    headingHeight,
    columnWidths: widths,
    titleHeight,
    rowHeight,
    rowHeights,
    cellLines,
    cellHrefs,
    textSize,
    ...(g ? { graphics: g } : {}),
    ...(footerNoteLines ? { footerNoteLines, footerNotesHeight } : {}),
    size: { x: Math.round(width * 100) / 100, y: Math.round(height * 100) / 100 },
  };
}

/** Clip a single line to its column as a final guard for unbroken tokens. */
function fit(text: string, width: number, size: number, bold: boolean, padMm = PAD_MM): string {
  if (measure(text, size, bold) <= width - padMm * 2 + 0.01) return text;
  let out = text;
  while (out.length > 1 && measure(`${out}…`, size, bold) > width - padMm * 2 + 0.01) out = out.slice(0, -1);
  return `${out}…`;
}

/** Draw the table with its top-left corner at `topLeft` (paper mm). */
export function drawScheduleTable(prims: Primitive[], table: ScheduleTable, topLeft: Vec2): void {
  const { evaluated, placeholder, headingLines, headingHeight, columnWidths, titleHeight, rowHeight, rowHeights, cellLines, cellHrefs, textSize, graphics } = table;
  const border: SheetTableBorder = graphics?.border ?? "box";
  const rowDivider: SheetTableDivider = graphics?.rowDivider ?? "hairline";
  const columnDivider: SheetTableDivider = graphics?.columnDivider ?? "hairline";
  const headerFill: SheetTableHeaderFill = graphics?.headerFill ?? "none";
  const zebraStripe = graphics?.zebraStripe === true;
  const titleAlign: SheetTableTitleAlign = graphics?.titleAlign ?? "center";
  const padMm = graphics?.cellPaddingMm !== undefined ? Math.max(0.4, Math.min(6, graphics.cellPaddingMm)) : PAD_MM;
  const rowPen = resolveTableDividerPen(rowDivider);
  const colPen = resolveTableDividerPen(columnDivider);
  const titleGrey = resolveTableHeaderGrey(headerFill, "title");
  const hdrGrey = resolveTableHeaderGrey(headerFill, "header");
  const groupGrey = resolveTableHeaderGrey(headerFill, "group");

  const width = columnWidths.reduce((a, b) => a + b, 0);
  const x0 = topLeft.x;
  const y0 = topLeft.y;
  const gridTop = y0 + titleHeight;
  const bodyTop = gridTop + headingHeight;
  const totalBodyH = rowHeights.reduce((a, b) => a + b, 0);
  const columnsBottom = bodyTop + totalBodyH;
  const bottom = columnsBottom + (placeholder ? rowHeight : 0);

  if (titleGrey !== null) pushTableFillRect(prims, x0, y0, width, titleHeight, titleGrey);
  if (hdrGrey !== null) pushTableFillRect(prims, x0, gridTop, width, headingHeight, hdrGrey);

  const titleAnchor = titleAlign === "left" ? "start" : "middle";
  const titleX = titleAlign === "left" ? x0 + padMm : x0 + width / 2;
  prims.push({ kind: "text", at: { x: titleX, y: y0 + titleHeight * 0.68 }, text: evaluated.title, size: textSize * 1.2, anchor: titleAnchor, bold: true });
  if (border !== "none" || rowDivider !== "none") {
    prims.push({ kind: "line", a: { x: x0, y: gridTop }, b: { x: x0 + width, y: gridTop }, pen: "medium" });
  }
  let hx = x0;
  headingLines.forEach((lines, j) => {
    const w = columnWidths[j] ?? MIN_COL_MM;
    const lead = textSize * 1.4;
    const first = gridTop + headingHeight / 2 + textSize / 2 - ((lines.length - 1) * lead) / 2;
    lines.forEach((line, k) => prims.push({ kind: "text", at: { x: hx + w / 2, y: first + k * lead }, text: fit(line, w, textSize, true, padMm), size: textSize, anchor: "middle", bold: true }));
    hx += w;
  });
  const styles = evaluated.rowStyles;
  const lead = textSize * 1.38;
  const rowTops: number[] = [];
  let ry = bodyTop;
  let itemRowIdx = 0;
  evaluated.rows.forEach((cells, r) => {
    const y = ry;
    rowTops.push(y);
    const rh = rowHeights[r] ?? rowHeight;
    ry += rh;
    const style = styles?.[r];
    const strong = style === "group" || style === "footer" || style === "total";
    if (style === "group") {
      if (groupGrey !== null) pushTableFillRect(prims, x0, y, width, rh, groupGrey);
    } else if (zebraStripe && !strong && itemRowIdx % 2 === 1) {
      pushTableFillRect(prims, x0, y, width, rh, 0.975);
    }
    if (!strong) itemRowIdx++;

    if (r === 0 || strong) {
      if (border !== "none" || rowDivider !== "none") {
        prims.push({ kind: "line", a: { x: x0, y }, b: { x: x0 + width, y }, pen: "medium" });
      }
    } else if (rowPen) {
      prims.push({ kind: "line", a: { x: x0, y }, b: { x: x0 + width, y }, pen: rowPen });
    }
    if (style === "group") {
      const lines = cellLines[r]?.[0] ?? [cells.join("")];
      const first = y + rh / 2 + textSize / 2 - ((lines.length - 1) * lead) / 2;
      lines.forEach((line, k) => prims.push({ kind: "text", at: { x: x0 + padMm, y: first + k * lead }, text: fit(line, width, textSize, true, padMm), size: textSize, anchor: "start", bold: true }));
      return;
    }
    const bold = style === "footer" || style === "total";
    let x = x0;
    cells.forEach((cell, j) => {
      const w = columnWidths[j] ?? MIN_COL_MM;
      const align = evaluated.columnAlignments?.[j];
      const anchor = align === "left" ? "start" : align === "right" ? "end" : "middle";
      const textX = align === "left" ? x + padMm : align === "right" ? x + w - padMm : x + w / 2;
      const href = cellHrefs ? cellHrefs[r]?.[j] : parseScheduleCellLink(cell, { columnKey: evaluated.columnKeys?.[j], heading: evaluated.headings[j] })?.href;
      const lines = cellLines[r]?.[j] ?? [formatScheduleCell(cell, { columnKey: evaluated.columnKeys?.[j], heading: evaluated.headings[j] }).text];
      const first = y + rh / 2 + textSize / 2 - ((lines.length - 1) * lead) / 2;
      lines.forEach((line, k) => {
        if (!line) return;
        prims.push({
          kind: "text",
          at: { x: textX, y: first + k * lead },
          text: fit(line, w, textSize, bold, padMm),
          size: textSize,
          anchor,
          bold,
          ...(href ? { href } : {}),
        });
      });
      x += w;
    });
  });
  if (placeholder) {
    if (border !== "none" || rowDivider !== "none") {
      prims.push({ kind: "line", a: { x: x0, y: columnsBottom }, b: { x: x0 + width, y: columnsBottom }, pen: "medium" });
    }
    prims.push({ kind: "text", at: { x: x0 + width / 2, y: columnsBottom + rowHeight / 2 + textSize / 2 }, text: fit(placeholder, width, textSize, false, padMm), size: textSize, anchor: "middle", bold: false });
  }
  // Column rules run from the headings down, broken by group headings (which span the table).
  if (colPen) {
    const spans: (readonly [number, number])[] = [];
    if (!styles) spans.push([gridTop, columnsBottom]);
    else {
      let from = gridTop;
      styles.forEach((style, r) => {
        if (style !== "group") return;
        const y = rowTops[r] ?? bodyTop;
        const rh = rowHeights[r] ?? rowHeight;
        if (y > from) spans.push([from, y]);
        from = y + rh;
      });
      if (columnsBottom > from) spans.push([from, columnsBottom]);
    }
    let x = x0;
    for (const w of columnWidths.slice(0, -1)) {
      x += w;
      for (const [a, b] of spans) prims.push({ kind: "line", a: { x, y: a }, b: { x, y: b }, pen: colPen });
    }
  }
  // The frame straddles the edge. Paint it after row fills so they cannot cover its inner half.
  pushTableOuterBorder(prims, x0, y0, width, bottom - y0, border, { pen: "wide", headerBottomY: bodyTop });
  const footerLines = table.footerNoteLines;
  const footerH = table.footerNotesHeight ?? 0;
  if (footerLines && footerLines.length > 0 && footerH > 0) {
    if (border === "box") {
      prims.push({ kind: "line", a: { x: x0, y: bottom }, b: { x: x0, y: bottom + footerH }, pen: "wide" });
      prims.push({ kind: "line", a: { x: x0 + width, y: bottom }, b: { x: x0 + width, y: bottom + footerH }, pen: "wide" });
      prims.push({ kind: "line", a: { x: x0, y: bottom + footerH }, b: { x: x0 + width, y: bottom + footerH }, pen: "wide" });
    }
    const noteSize = Math.max(1.8, textSize * 0.9);
    const noteLead = noteSize * 1.45;
    let ny = bottom + padMm + noteSize;
    footerLines.forEach((lines, idx) => {
      for (const line of lines) {
        if (line) {
          prims.push({
            kind: "text",
            at: { x: x0 + padMm, y: ny },
            text: fit(line, width, noteSize, false, padMm),
            size: noteSize,
            anchor: "start",
            bold: false,
          });
        }
        ny += noteLead;
      }
      if (idx < footerLines.length - 1) ny += noteSize * 0.4;
    });
  }
}
