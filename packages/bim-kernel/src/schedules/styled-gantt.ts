import { isReadonlyArray } from "../is-readonly-array";

export interface GanttHeaderConfirmation {
  readonly header: string;
  readonly start: string;
  /** A reviewer-supplied reference, not a verified signature. */
  readonly reviewRef: string;
}

export interface GanttHeaderConfirmations {
  readonly workbookSha256: string;
  readonly sheet: string;
  readonly period: "week" | "month";
  readonly headers: readonly GanttHeaderConfirmation[];
}

export interface StyledGanttLayout {
  readonly sheet: string;
  /** Inclusive body range containing only timeline columns, e.g. C7:J40. */
  readonly range: string;
  readonly labelColumn: string;
  readonly dateRow: number;
  readonly period: "week" | "month";
  /** An explicit interpretation, never a guess from the visual color. */
  readonly legend: readonly { readonly rgb: string; readonly label: string }[];
  readonly stageByRow?: Readonly<Record<string, string>>;
  /** Resolve only named unreadable header cells in this exact workbook. */
  readonly confirmedDates?: GanttHeaderConfirmations;
}

export type GanttCellValue = { readonly kind: "text" | "date" | "number"; readonly raw: string } | { readonly kind: "formula" | "unknown" | "blank" };
export type GanttCellFill = { readonly kind: "solid"; readonly rgb: string; readonly argb: string; readonly style: number } | { readonly kind: "unfilled" } | { readonly kind: "unsupported" | "inherited" | "conditional" | "merged"; readonly style?: number };

/** Host-read OOXML evidence. Scripts receive only this plain value, never a filename or archive reader. */
export interface StyledGanttEvidence {
  readonly format: "mutiny-styled-gantt-cells-v1";
  readonly workbookSha256: string;
  readonly byteLength: number;
  readonly sheet: string;
  readonly sheetPart: string;
  readonly dateSystem: "1900" | "1904";
  readonly scope: { readonly range: string; readonly labelColumn: number; readonly dateRow: number };
  readonly cells: Readonly<Record<string, { readonly value: GanttCellValue; readonly fill: GanttCellFill }>>;
}

type DatePeriod = { readonly start: string; readonly endExclusive: string };
type PeriodEvidence = { readonly status: "known"; readonly header: string; readonly reviewRef?: string } & DatePeriod
  | { readonly status: "unknown"; readonly header: string; readonly reason: "missing_date" | "unsupported_date" | "conflicting_date" };
type GanttConfidence = "explicit_fill_and_period" | "explicit_fill_and_confirmed_period";
type UnknownReason = "unfilled" | "unknown_color" | "unsupported_fill" | "inherited_fill" | "conditional_fill" | "merged_cell" | "unknown_period";

export type GanttCellReview = {
  readonly cell: string;
  readonly period: PeriodEvidence;
  readonly fill: GanttCellFill;
} & ({ readonly confidence: GanttConfidence; readonly label: string } | { readonly confidence: "unknown"; readonly reason: UnknownReason });

export interface GanttBand extends DatePeriod {
  readonly label: string;
  readonly rgb: string;
  readonly confidence: GanttConfidence;
  readonly sourceCells: readonly string[];
}

export interface StyledGanttReview {
  readonly format: "mutiny-styled-gantt-review-v1";
  readonly workbook: Omit<StyledGanttEvidence, "cells">;
  readonly layout: StyledGanttLayout;
  readonly rows: readonly { readonly row: number; readonly label: string | null; readonly labelCell: string; readonly stageId?: string; readonly periods: readonly GanttCellReview[]; readonly bands: readonly GanttBand[] }[];
}

const DAY = 86_400_000;
const MAX_EXCEL_ROW = 1_048_576;
const MAX_EXCEL_COL = 16_384;
const MAX_CELLS = 25_000;
const blank = { value: { kind: "blank" }, fill: { kind: "unfilled" } } as const;
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

/** Decode the same explicit JSON layout at both the file and script boundaries. */
export function readStyledGanttLayout(value: unknown): StyledGanttLayout {
  if (!object(value) || typeof value.sheet !== "string" || typeof value.range !== "string" || typeof value.labelColumn !== "string"
    || typeof value.dateRow !== "number" || (value.period !== "week" && value.period !== "month") || !Array.isArray(value.legend)) {
    throw new Error("Supply a JSON layout with sheet, range, labelColumn, dateRow, period and a legend of RGB values with labels.");
  }
  const expected = new Set(["sheet", "range", "labelColumn", "dateRow", "period", "legend", "stageByRow", "confirmedDates"]);
  if (Object.keys(value).some((key) => !expected.has(key))) throw new Error("The Gantt layout has an unknown setting.");
  const legend = value.legend.map((item: unknown) => {
    if (!object(item) || typeof item.rgb !== "string" || typeof item.label !== "string") throw new Error("Each legend entry needs an rgb string and a label string.");
    return { rgb: item.rgb, label: item.label };
  });
  let stageByRow: Record<string, string> | undefined;
  if (value.stageByRow !== undefined) {
    if (!object(value.stageByRow)) throw new Error("Stage links must map selected row numbers to explicit stage IDs.");
    stageByRow = Object.fromEntries(Object.entries(value.stageByRow).map(([row, id]) => {
      if (typeof id !== "string") throw new Error("Stage links must map selected row numbers to explicit stage IDs.");
      return [row, id];
    }));
  }
  const confirmedDates = value.confirmedDates === undefined ? undefined : readHeaderConfirmations(value.confirmedDates);
  return { sheet: value.sheet, range: value.range, labelColumn: value.labelColumn, dateRow: value.dateRow, period: value.period, legend,
    ...(stageByRow ? { stageByRow } : {}), ...(confirmedDates ? { confirmedDates } : {}) };
}

function readHeaderConfirmations(value: unknown): GanttHeaderConfirmations {
  if (!object(value) || typeof value.workbookSha256 !== "string" || !/^sha256:[a-f0-9]{64}$/.test(value.workbookSha256) ||
    typeof value.sheet !== "string" || (value.period !== "week" && value.period !== "month") ||
    !Array.isArray(value.headers) || value.headers.length < 1 || value.headers.length > MAX_EXCEL_COL) {
    throw new Error("Provide reviewed dates for one exact workbook hash, sheet and period.");
  }
  const headers = value.headers.map((entry: unknown): GanttHeaderConfirmation => {
    if (!object(entry) || typeof entry.header !== "string" || typeof entry.start !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(entry.start) || typeof entry.reviewRef !== "string" ||
      !entry.reviewRef || entry.reviewRef.trim() !== entry.reviewRef || entry.reviewRef.length > 240 || /\p{Cc}/u.test(entry.reviewRef)) {
      throw new Error("Each confirmed date needs an exact header cell, ISO date and review reference.");
    }
    return { header: entry.header, start: entry.start, reviewRef: entry.reviewRef };
  });
  return { workbookSha256: value.workbookSha256, sheet: value.sheet, period: value.period, headers };
}

/** Read exported evidence structurally. This does not reverify the original digest without the workbook. */
export function readStyledGanttCells(data: unknown): StyledGanttEvidence {
  if (!object(data) || data.format !== "mutiny-styled-gantt-cells-v1" || typeof data.workbookSha256 !== "string" || typeof data.byteLength !== "number"
    || typeof data.sheet !== "string" || typeof data.sheetPart !== "string" || !(data.dateSystem === "1900" || data.dateSystem === "1904")
    || !object(data.scope) || typeof data.scope.range !== "string" || typeof data.scope.labelColumn !== "number" || typeof data.scope.dateRow !== "number"
    || !object(data.cells)) throw new Error("Supply the workbook cell evidence JSON produced by --evidence, not a review report.");
  const cells: Record<string, { readonly value: GanttCellValue; readonly fill: GanttCellFill }> = {};
  const entries = Object.entries(data.cells);
  if (entries.length > MAX_CELLS + MAX_EXCEL_COL * 2) throw new Error("The workbook evidence contains too many cells.");
  for (const [address, entry] of entries) {
    const position = ganttCellPosition(address);
    if (!position || ganttCellAddress(position.column, position.row) !== address || !object(entry) || !object(entry.value) || !object(entry.fill)) throw new Error("A workbook evidence cell has an invalid address or shape.");
    const { value, fill } = entry;
    let read: GanttCellValue;
    if ((value.kind === "text" || value.kind === "date" || value.kind === "number") && typeof value.raw === "string") read = { kind: value.kind, raw: value.raw };
    else if (value.kind === "formula" || value.kind === "unknown" || value.kind === "blank") read = { kind: value.kind };
    else throw new Error(`Evidence for ${address} has an invalid cell value.`);
    let color: GanttCellFill;
    if (fill.kind === "solid" && typeof fill.argb === "string" && /^(?:00|FF)[\dA-F]{6}$/.test(fill.argb) && fill.rgb === fill.argb.slice(2)
      && typeof fill.style === "number" && Number.isSafeInteger(fill.style) && fill.style >= 0) color = { kind: "solid", rgb: fill.argb.slice(2), argb: fill.argb, style: fill.style };
    else if (fill.kind === "unfilled") color = { kind: "unfilled" };
    else if (fill.kind === "unsupported" || fill.kind === "inherited" || fill.kind === "conditional" || fill.kind === "merged") {
      color = { kind: fill.kind, ...(typeof fill.style === "number" && Number.isSafeInteger(fill.style) && fill.style >= 0 ? { style: fill.style } : {}) };
    } else throw new Error(`Evidence for ${address} has an invalid fill.`);
    cells[address] = { value: read, fill: color };
  }
  const { workbookSha256, byteLength, sheet, sheetPart, dateSystem, scope } = data;
  return { format: "mutiny-styled-gantt-cells-v1", workbookSha256, byteLength, sheet, sheetPart, dateSystem, scope: { range: scope.range as string, labelColumn: scope.labelColumn as number, dateRow: scope.dateRow as number }, cells };
}

export function ganttCellAddress(column: number, row: number): string {
  let name = "";
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name;
  return `${name}${row}`;
}

function columnOf(text: string): number {
  return /^[A-Z]{1,3}$/.test(text) ? [...text].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) : 0;
}

export function ganttCellPosition(text: string): { readonly column: number; readonly row: number } | null {
  const parsed = /^(\$?[A-Z]{1,3})(\$?[1-9]\d{0,6})$/i.exec(text);
  if (!parsed) return null;
  const column = columnOf(parsed[1]!.replace("$", "").toUpperCase());
  const row = Number(parsed[2]!.replace("$", ""));
  return column <= MAX_EXCEL_COL && row <= MAX_EXCEL_ROW ? { column, row } : null;
}

export function ganttRangeBounds(text: string): { readonly firstColumn: number; readonly lastColumn: number; readonly firstRow: number; readonly lastRow: number } | null {
  const endpoints = text.split(":");
  if (endpoints.length > 2) return null;
  const from = ganttCellPosition(endpoints[0] ?? "");
  const to = ganttCellPosition(endpoints[1] ?? endpoints[0] ?? "");
  if (!from || !to || from.column > to.column || from.row > to.row) return null;
  return { firstColumn: from.column, lastColumn: to.column, firstRow: from.row, lastRow: to.row };
}

function rgbOf(text: string): string {
  const rgb = text.toUpperCase().replace(/^#/, "");
  if (!/^[\dA-F]{6}$/.test(rgb)) throw new Error("Name each legend color as an exact six-digit RGB value.");
  return rgb;
}

export function styledGanttSelection(layout: StyledGanttLayout) {
  const bounds = ganttRangeBounds(layout.range);
  const labelColumn = columnOf(layout.labelColumn.trim().toUpperCase());
  if (!bounds || !labelColumn || labelColumn > MAX_EXCEL_COL || (labelColumn >= bounds.firstColumn && labelColumn <= bounds.lastColumn)
    || !Number.isSafeInteger(layout.dateRow) || layout.dateRow < 1 || layout.dateRow >= bounds.firstRow || !layout.sheet.trim()) throw new Error("Name the sheet, a timeline body range, a separate label column and a date row above the range.");
  if (layout.period !== "week" && layout.period !== "month") throw new Error("Choose week or month columns explicitly.");
  if ((bounds.lastColumn - bounds.firstColumn + 1) * (bounds.lastRow - bounds.firstRow + 1) > MAX_CELLS) throw new Error(`Select at most ${MAX_CELLS} timeline cells per review.`);
  const legend = new Map<string, string>();
  if (!isReadonlyArray(layout.legend) || !layout.legend.length || layout.legend.length > 128) throw new Error("Supply a legend for the colors this sheet uses.");
  for (const swatch of layout.legend) {
    const rgb = rgbOf(swatch.rgb);
    const label = swatch.label.trim();
    if (!label || legend.has(rgb)) throw new Error("Each legend color must have exactly one named meaning.");
    legend.set(rgb, label);
  }
  for (const [row, stageId] of Object.entries(layout.stageByRow ?? {})) {
    if (!/^[1-9]\d{0,6}$/.test(row) || Number(row) < bounds.firstRow || Number(row) > bounds.lastRow || !stageId.trim()) throw new Error("Stage links must name a selected row and an explicit stage ID.");
  }
  const range = `${ganttCellAddress(bounds.firstColumn, bounds.firstRow)}:${ganttCellAddress(bounds.lastColumn, bounds.lastRow)}`;
  return { ...bounds, labelColumn, legend, scope: { range, labelColumn, dateRow: layout.dateRow } };
}

function iso(ms: number): string | null {
  if (!Number.isFinite(ms)) return null;
  const date = new Date(ms);
  return date.getUTCFullYear() >= 1900 && date.getUTCFullYear() <= 9999 ? date.toISOString().slice(0, 10) : null;
}

function dateOf(cell: GanttCellValue, dateSystem: StyledGanttEvidence["dateSystem"], period: StyledGanttLayout["period"]): string | null {
  if (cell.kind === "number") {
    if (!/^\d+(?:\.0+)?$/.test(cell.raw.trim())) return null;
    const serial = Number(cell.raw);
    if (!Number.isSafeInteger(serial) || serial > 2_958_465 || (dateSystem === "1900" && (serial < 1 || serial === 60))) return null;
    const start = dateSystem === "1904" ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 31);
    const read = iso(start + (serial - (dateSystem === "1900" && serial > 60 ? 1 : 0)) * DAY);
    return read && (period === "week" || read.endsWith("-01")) ? read : null;
  }
  if (cell.kind !== "text" && cell.kind !== "date") return null;
  const match = /^(\d{4})-(\d{2})(?:-(\d{2})(?:T00:00:00(?:\.0+)?Z)?)?$/.exec(cell.raw.trim());
  if (!match || (period === "week" && !match[3]) || (period === "month" && match[3] && match[3] !== "01")) return null;
  const expected = `${match[1]}-${match[2]}-${match[3] ?? "01"}`;
  return iso(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3] ?? "01"))) === expected ? expected : null;
}

function moved(date: string, count: number, period: StyledGanttLayout["period"]): string | null {
  const [year, month, day] = date.split("-").map(Number);
  return period === "week" ? iso(Date.UTC(year!, month! - 1, day!) + count * 7 * DAY) : iso(Date.UTC(year!, month! - 1 + count, 1));
}

/** Read planned bars with their exact evidence and unknowns. Never returns model commands or observations. */
export function reviewStyledGantt(evidence: StyledGanttEvidence, layout: StyledGanttLayout): StyledGanttReview {
  const selected = styledGanttSelection(layout);
  if (evidence.format !== "mutiny-styled-gantt-cells-v1" || layout.sheet !== evidence.sheet || !/^sha256:[a-f0-9]{64}$/.test(evidence.workbookSha256) || !Number.isSafeInteger(evidence.byteLength) || evidence.byteLength < 1
    || !evidence.sheetPart || !["1900", "1904"].includes(evidence.dateSystem)) throw new Error("The workbook evidence must name the selected sheet, date system and exact original bytes.");
  if (evidence.scope?.range !== selected.scope.range || evidence.scope.labelColumn !== selected.scope.labelColumn || evidence.scope.dateRow !== selected.scope.dateRow) throw new Error("The layout does not match the retained workbook cell range, labels or date row.");

  const { firstColumn, lastColumn, firstRow, lastRow, labelColumn, legend } = selected;
  const confirmedDates = layout.confirmedDates === undefined ? undefined : readHeaderConfirmations(layout.confirmedDates);
  const confirmed = new Map<string, GanttHeaderConfirmation>();
  if (confirmedDates) {
    if (confirmedDates.workbookSha256 !== evidence.workbookSha256 || confirmedDates.sheet !== evidence.sheet || confirmedDates.period !== layout.period) {
      throw new Error("Confirmed dates must name this exact workbook revision, sheet and period.");
    }
    for (const entry of confirmedDates.headers) {
      const pos = ganttCellPosition(entry.header);
      if (!pos || ganttCellAddress(pos.column, pos.row) !== entry.header || pos.row !== layout.dateRow ||
        pos.column < firstColumn || pos.column > lastColumn || confirmed.has(entry.header)) {
        throw new Error("Name each selected header cell at most once in the confirmed dates.");
      }
      if (!dateOf({ kind: "text", raw: entry.start }, evidence.dateSystem, layout.period) || !moved(entry.start, 1, layout.period)) {
        throw new Error("A confirmed date must start a valid period on the selected axis.");
      }
      if (!Object.hasOwn(evidence.cells, entry.header)) throw new Error("The confirmed date must retain the original header cell evidence.");
      confirmed.set(entry.header, entry);
    }
  }
  const columns = Array.from({ length: lastColumn - firstColumn + 1 }, (_, index) => {
    const column = firstColumn + index;
    const header = ganttCellAddress(column, layout.dateRow);
    const cell = evidence.cells[header] ?? blank;
    const date = cell.fill.kind === "merged" ? null : dateOf(cell.value, evidence.dateSystem, layout.period);
    const confirmation = confirmed.get(header);
    if (date && confirmation) throw new Error(`The readable workbook date in ${header} cannot be replaced by a confirmation.`);
    return { column, header, date: date ?? confirmation?.start ?? null, confirmation,
      missing: cell.value.kind === "blank" && cell.fill.kind !== "merged" };
  });
  const conflicts = new Set<number>();
  let last: (typeof columns)[number] | undefined;
  for (const candidate of columns) {
    if (!candidate.date) continue;
    if (last?.date && moved(last.date, candidate.column - last.column, layout.period) !== candidate.date) {
      conflicts.add(last.column);
      conflicts.add(candidate.column);
    }
    last = candidate;
  }
  function periodOf(column: (typeof columns)[number]): PeriodEvidence {
    const { header, date } = column;
    if (conflicts.has(column.column)) return { header, status: "unknown", reason: "conflicting_date" };
    const endExclusive = date ? moved(date, 1, layout.period) : null;
    if (!date || !endExclusive) return { header, status: "unknown", reason: column.missing ? "missing_date" : "unsupported_date" };
    return { header, status: "known", start: date, endExclusive,
      ...(column.confirmation ? { reviewRef: column.confirmation.reviewRef } : {}) };
  }

  const rows = [];
  for (let row = firstRow; row <= lastRow; row++) {
    const labelCell = ganttCellAddress(labelColumn, row);
    const value = evidence.cells[labelCell]?.value;
    const label = value?.kind === "text" || value?.kind === "number" ? value.raw.trim() || null : null;
    const periods: GanttCellReview[] = [];
    const bands: { -readonly [K in keyof GanttBand]: K extends "sourceCells" ? string[] : GanttBand[K] }[] = [];
    for (const column of columns) {
      const cell = ganttCellAddress(column.column, row);
      const period = periodOf(column);
      const fill = evidence.cells[cell]?.fill ?? blank.fill;
      const name = fill.kind === "solid" ? legend.get(fill.rgb) : undefined;
      if (fill.kind === "solid" && name && period.status === "known") {
        const confidence: GanttConfidence = period.reviewRef ? "explicit_fill_and_confirmed_period" : "explicit_fill_and_period";
        periods.push({ cell, period, fill, confidence, label: name });
        const prior = bands.at(-1);
        if (prior?.endExclusive === period.start && prior.rgb === fill.rgb && prior.confidence === confidence && prior.sourceCells.at(-1) === ganttCellAddress(column.column - 1, row)) {
          prior.endExclusive = period.endExclusive;
          prior.sourceCells.push(cell);
        } else bands.push({ label: name, rgb: fill.rgb, confidence, start: period.start, endExclusive: period.endExclusive, sourceCells: [cell] });
      } else {
        const reason: UnknownReason = fill.kind === "solid" ? name ? "unknown_period" : "unknown_color"
          : fill.kind === "unfilled" ? "unfilled" : fill.kind === "merged" ? "merged_cell" : `${fill.kind}_fill`;
        periods.push({ cell, period, fill, confidence: "unknown", reason });
      }
    }
    const stageId = layout.stageByRow?.[String(row)];
    rows.push({ row, label, labelCell, ...(stageId ? { stageId } : {}), periods, bands });
  }
  const { cells: _cells, ...workbook } = evidence;
  return { format: "mutiny-styled-gantt-review-v1", workbook, layout: { ...layout, ...(confirmedDates ? { confirmedDates } : {}), legend: [...legend].map(([rgb, label]) => ({ rgb, label })) }, rows };
}
