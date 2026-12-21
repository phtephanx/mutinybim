import { withModelPacks, withModelStatePacks } from "../packs/scope";
import { pushTo } from "../collections";
import { displayUnit, formatter, fromSI, pinnedForProfile, type DisplayOverride, type DisplayProfile, type Measure, type UnitCode } from "@permitzip/bim-units";
import type { Primitive } from "../drawing/sheet";
import type { Vec2 } from "../types";
import { scheduleColumnPin, type ScheduleColumnDef, type ScheduleDefinitionV2, type StaticScheduleAlign } from "./definition";
import { openScheduleWithFallback, ScheduleDefinitionError, scheduleProfile, type ScheduleEngineContext, type ScheduleModel } from "./engine/session";
import { SCHEDULE_VARIES_TEXT, type CellValue, type ColumnValues, type RowGroup, type RowSet, type RowSetColumn } from "./engine/types";
import { drawFormTable, formTable, type FormTable } from "./forms/layout";
import { builtinFormTemplate, formScheduleRow } from "./forms/evaluate";
import type { FormScheduleDefinition } from "./forms/types";
import { drawScheduleTable, layoutScheduleTable, type DocumentUrlResolver, type EvaluatedSchedule, type ScheduleRowStyle, type ScheduleTable } from "./schedule";

export interface SchedulePaperOptions {
  /** Host-neutral resolver for logical cut-sheet / document refs carried in schedule cells. */
  readonly resolveDocumentUrl?: DocumentUrlResolver;
}

/**
 * v2 schedules on paper (SCHEDULES-PLAN §5a, §5b). A list prints the engine's
 * rows through the same table layout as v1; an `expand` column prints as
 * indented child rows (`nested`), its count (`summary`) or not at all
 * (`hidden`); groups print a heading and a footer, the definition's grand
 * totals a last row. A form presentation prints through the form layout, so a
 * panel schedule read as v2 is the same drawing as the v1 form.
 */

export type ScheduleV2Paper = { readonly kind: "list"; readonly table: ScheduleTable; readonly columnIds?: readonly (string | null)[] } | { readonly kind: "form"; readonly table: FormTable };

const PAPER_CONTEXT: ScheduleEngineContext = { viewId: "paper", revision: 0 };

function hasBuiltinTemplate(kind: string): boolean {
  return formScheduleRow(kind)?.template !== undefined;
}

/** The form a form presentation prints: the model's copy, else the built-in template it names. Null: neither. */
export function scheduleV2Form(def: ScheduleDefinitionV2): FormScheduleDefinition | null {
  const p = def.presentation;
  if (p.kind !== "form") return null;
  if (p.form) return def.display.graphics && !p.form.graphics ? { ...p.form, graphics: def.display.graphics } : p.form;
  if (!hasBuiltinTemplate(p.template)) return null;
  return {
    kind: p.template,
    template: builtinFormTemplate(p.template),
    ...(def.source.kind === "related" ? { elementId: def.source.from } : {}),
    textSizeMm: def.display.textSizeMm,
    emptyText: def.display.emptyText,
    ...(def.display.graphics ? { graphics: def.display.graphics } : {}),
  };
}

interface PaperColumn {
  readonly heading: string;
  /** The definition column it prints (absent: one of an expand column's nested columns, sized by its text). */
  readonly columnId?: string;
  /** Field/parameter path (e.g. `"vendor.cut_sheet"`), else column id, for cut-sheet link detection. */
  readonly columnKey?: string;
  readonly widthMm?: number;
  readonly align?: StaticScheduleAlign;
  readonly hideWhenEmpty: boolean;
  /** The text of this column on an element row. */
  readonly item: (row: number) => string;
  /** For a nested sub-table column: which expand column and child column it prints. */
  readonly child?: { readonly expandId: string; readonly column: RowSetColumn };
  /** Footer / grand total text from a totals record. */
  readonly total?: (totals: ReadonlyMap<string, Measure | null>) => string;
}

function cellAt(col: ColumnValues | undefined, i: number): CellValue {
  if (!col) return null;
  if (col.type === "quantity") {
    const v = col.values[i] ?? Number.NaN;
    return Number.isNaN(v) ? null : v;
  }
  if (col.type === "boolean") {
    const v = col.values[i] ?? -1;
    return v === -1 ? null : v === 1;
  }
  return col.values[i] ?? null;
}

/**
 * Resolves the display override for a schedule column under a display profile.
 * When a length column explicitly requests a unit matching the profile's feet-inches
 * base unit (e.g. `unit: "ft"`) or explicit decimal precision, switches to decimal format
 * so decimal-feet columns print e.g. `"2.00 ft"` / `"12.00 ft"` instead of staying feet-inches.
 */
export function columnDisplayOverride(
  column: RowSetColumn,
  def: ScheduleColumnDef | undefined,
  profile: DisplayProfile,
): DisplayOverride | undefined {
  const kind = column.quantityKind;
  if (!kind) return undefined;
  const base = profile.kinds[kind];
  // A unit pinned from the other system reads in its pair (a template's `ft` is `m` on a metric model).
  const pin = scheduleColumnPin(def, column.unit);
  const pinned = pin === undefined ? undefined : pinnedForProfile(pin, def?.precision, kind, profile);
  const explicitUnit = pinned?.unit;
  const unit = explicitUnit ?? (base ? undefined : column.unit);
  const explicitPrecision = pinned ? (pinned.precision ?? column.precision) : (def?.precision ?? column.precision);
  const wantsDecimalLength =
    kind === "length" &&
    ((explicitUnit !== undefined && base?.format === "feet_inches" && explicitUnit === base.unit) ||
      (explicitPrecision !== undefined && explicitPrecision.kind === "decimals"));
  const precision =
    explicitPrecision ??
    (wantsDecimalLength && base?.precision?.kind === "fraction" ? ({ kind: "decimals", digits: 2 } as const) : undefined);
  if (!unit && !precision && !wantsDecimalLength) return undefined;
  return {
    ...(unit ? { unit } : {}),
    ...(precision ? { precision } : {}),
    ...(wantsDecimalLength ? { format: "decimal" as const } : {}),
  };
}

/** The resolved display unit for a quantity column under `profile` and column overrides. */
export function scheduleColumnDisplayUnit(
  column: RowSetColumn,
  def: ScheduleColumnDef | undefined,
  profile: DisplayProfile,
): UnitCode | undefined {
  const kind = column.quantityKind;
  if (!kind) return undefined;
  return displayUnit(kind, profile, columnDisplayOverride(column, def, profile));
}

/** Converts a cell's stored SI quantity value into the column's resolved display unit number. */
export function scheduleColumnDisplayValue(
  column: RowSetColumn,
  def: ScheduleColumnDef | undefined,
  profile: DisplayProfile,
  value: CellValue,
): CellValue {
  if (typeof value !== "number" || !column.quantityKind) return value;
  const unit = scheduleColumnDisplayUnit(column, def, profile);
  return unit ? fromSI(value, unit) : value;
}

/** Formats one cell value using the exact same display profile and override used on paper. */
export function formatSchedulePaperCell(
  column: RowSetColumn,
  def: ScheduleColumnDef | undefined,
  profile: DisplayProfile,
  value: CellValue,
): string {
  return textOf(column, def, profile)(value);
}

/** A column's printed text: its own unit and precision when the definition sets them, else the profile's, else the field's unit. */
function textOf(column: RowSetColumn, def: ScheduleColumnDef | undefined, profile: DisplayProfile): (v: CellValue) => string {
  const kind = column.quantityKind;
  let format: ((si: number) => string) | null = null;
  if (kind) {
    format = formatter(kind, profile, columnDisplayOverride(column, def, profile));
  }
  return (v) => {
    if (v === null || v === "") return "";
    if (typeof v === "number") return format ? format(v) : String(v);
    if (typeof v === "boolean") return v ? "YES" : "NO";
    return v;
  };
}

function paperColumns(rows: RowSet, def: ScheduleDefinitionV2, profile: DisplayProfile): PaperColumn[] {
  const staticColumns =
    def.source.kind === "static"
      ? new Map(def.source.columns.map((sc) => [sc.key, sc] as const))
      : null;
  const out: PaperColumn[] = [];
  for (const column of rows.columns) {
    const d = def.columns.find((c) => c.id === column.id);
    const columnKey = d && "path" in d && d.path ? d.path : column.id;
    const source = staticColumns?.get(columnKey);
    const widthMm = d?.widthMm ?? source?.widthMm;
    const base = {
      columnId: column.id, columnKey, hideWhenEmpty: d?.hideWhenEmpty === true,
      ...(widthMm === undefined ? {} : { widthMm }),
      ...(source?.align ? { align: source.align } : {}),
    };
    if (column.kind === "expand") {
      const paper = d?.kind === "expand" ? d.paper : "nested";
      if (paper === "hidden") continue;
      const sets = rows.children.get(column.id);
      if (paper === "summary") {
        out.push({ ...base, heading: column.heading, item: (i) => String(sets?.get(rows.rowKeys[i] ?? "")?.rowCount ?? 0) });
        continue;
      }
      for (const child of column.childColumns ?? []) {
        out.push({ hideWhenEmpty: base.hideWhenEmpty, heading: `${column.heading} ${child.heading}`, item: () => "", child: { expandId: column.id, column: child } });
      }
      continue;
    }
    const text = textOf(column, d, profile);
    const values = rows.values.get(column.id);
    const varying = rows.varying?.get(column.id);
    const kind = column.quantityKind;
    out.push({
      ...base,
      heading: column.heading,
      item: (i) => {
        const key = rows.rowKeys[i];
        if (key !== undefined && varying?.has(key)) return SCHEDULE_VARIES_TEXT;
        return text(cellAt(values, i));
      },
      ...(d?.total && kind
        ? {
            total: (totals: ReadonlyMap<string, Measure | null>) => {
              const m = totals.get(column.id);
              return m ? text(m.value) : "";
            },
          }
        : {}),
    });
  }
  return out;
}

export interface EvaluatedScheduleV2 extends EvaluatedSchedule {
  /** Fixed paper widths by printed column (the definition's `widthMm`). */
  readonly widthsMm: readonly (number | undefined)[];
  /** The definition column each printed column comes from; null for an expand column's nested columns. */
  readonly columnIds: readonly (string | null)[];
}

/** Engine rows as printed rows: element rows, nested sub-rows, group headings and footers, the grand total. */
export function evaluateScheduleV2(rows: RowSet, def: ScheduleDefinitionV2, unitSystem?: "imperial" | "metric"): EvaluatedScheduleV2 {
  const profile = scheduleProfile(def, unitSystem);
  const all = paperColumns(rows, def, profile);
  // Hide-when-empty looks at element rows only (a total alone doesn't keep a column).
  const columns = all.filter((c) => {
    if (!c.hideWhenEmpty) return true;
    if (c.child) return rowsHaveChildren(rows, c.child.expandId);
    for (let i = 0; i < rows.rowCount; i++) if (c.item(i) !== "") return true;
    return false;
  });
  const nestedIds = [...new Set(columns.flatMap((c) => (c.child ? [c.child.expandId] : [])))];

  const printed: string[][] = [];
  const ids: (readonly string[])[] = [];
  const styles: ScheduleRowStyle[] = [];
  const push = (cells: string[], style: ScheduleRowStyle, elementIds: readonly string[]): void => {
    printed.push(cells);
    styles.push(style);
    ids.push(elementIds);
  };
  const totalRow = (label: string, totals: ReadonlyMap<string, Measure | null>, style: ScheduleRowStyle): void => {
    const cells = columns.map((c) => (c.total ? c.total(totals) : ""));
    const labelAt = columns.findIndex((c) => !c.total);
    if (labelAt >= 0) cells[labelAt] = label;
    push(cells, style, []);
  };

  const starts = new Map<number, RowGroup[]>();
  const ends = new Map<number, RowGroup[]>();
  for (const g of rows.groups ?? []) {
    pushTo(starts, g.start, g);
    const last = g.start + g.count - 1;
    pushTo(ends, last, g);
  }

  for (let i = 0; i < rows.rowCount; i++) {
    for (const g of [...(starts.get(i) ?? [])].sort((a, b) => a.depth - b.depth)) {
      if (def.groups[g.depth]?.header) push([g.label.toUpperCase()], "group", []);
    }
    const key = rows.rowKeys[i] ?? "";
    push(
      columns.map((c) => c.item(i)),
      "item",
      rows.rowElementIds?.[i] ?? [rows.elementIds[i] ?? key],
    );
    for (const expandId of nestedIds) {
      const set = rows.children.get(expandId)?.get(key);
      if (!set) continue;
      const childText = new Map(columns.flatMap((c) => (c.child?.expandId === expandId ? [[c, textOf(c.child.column, undefined, profile)] as const] : [])));
      for (let k = 0; k < set.rowCount; k++) {
        const cells = columns.map((c) => {
          const text = childText.get(c);
          if (!text || !c.child) return "";
          return text(cellAt(set.values.get(c.child.column.id), k));
        });
        const first = cells.findIndex((t) => t !== "");
        if (first >= 0) cells[first] = `› ${cells[first]}`;
        push(cells, "child", [set.elementIds[k] ?? set.rowKeys[k] ?? ""]);
      }
    }
    for (const g of [...(ends.get(i) ?? [])].sort((a, b) => b.depth - a.depth)) {
      if (!def.groups[g.depth]?.footer) continue;
      if (g.totals) totalRow("TOTAL", new Map(Object.entries(g.totals)), "footer");
      else totalRow(`${g.count} ${g.count === 1 ? "ITEM" : "ITEMS"}`, new Map(), "footer");
    }
  }
  if (rows.totals && rows.rowCount > 0) totalRow("GRAND TOTAL", rows.totals, "total");

  return {
    title: def.name.toUpperCase(),
    headings: columns.map((c) => c.heading.trim()),
    rows: printed,
    elementIds: ids,
    rowStyles: styles,
    widthsMm: columns.map((c) => c.widthMm),
    ...(def.source.kind === "static" ? { columnAlignments: columns.map((c) => c.align ?? "center") } : {}),
    columnIds: columns.map((c) => (c.child ? null : (c.columnId ?? null))),
    columnKeys: columns.map((c) => (c.child ? null : (c.columnKey ?? c.columnId ?? null))),
  };
}

function rowsHaveChildren(rows: RowSet, expandId: string): boolean {
  for (const set of rows.children.get(expandId)?.values() ?? []) if (set.rowCount > 0) return true;
  return false;
}

/** A definition that can't build prints its problems instead of rows, so a broken schedule is never a blank box. */
function problemTable(def: ScheduleDefinitionV2, messages: readonly string[]): ScheduleTable {
  return layoutScheduleTable(
    { title: def.name.toUpperCase(), headings: ["THIS SCHEDULE CAN'T PRINT"], rows: messages.map((m) => [m]), elementIds: messages.map(() => []) },
    { textSizeMm: def.display.textSizeMm },
  );
}

/**
 * Rows to print. Anything that builds over the given registry prints exactly
 * as before. A native v2 schedule refused only because it names trade
 * provider fields (the Loads list, Not placed yet) builds over the registry
 * with every field provider, as the model server's grid opens it. Never a v1
 * schedule: its bare column names keep their v1 reading.
 */
function buildPaperRows(model: ScheduleModel, def: ScheduleDefinitionV2, ctx: ScheduleEngineContext): RowSet {
  return openScheduleWithFallback(model, def, ctx).rows();
}

/** The schedule as it prints, at this model state. */
export function scheduleV2Paper(model: ScheduleModel, def: ScheduleDefinitionV2, ctx: ScheduleEngineContext = PAPER_CONTEXT, opts?: SchedulePaperOptions): ScheduleV2Paper {
  // Sizing and direct paper reads also run outside a sheet scene. A model
  // slice without an identity keeps the caller's active providers.
  const render = () => scheduleV2PaperInScope(model, def, ctx, opts);
  const { modelId, settings, connections, elements } = model;
  if (!modelId) return render();
  return settings && connections
    ? withModelStatePacks({ modelId, settings, connections, elements }, render)
    : withModelPacks(modelId, render);
}

function scheduleV2PaperInScope(model: ScheduleModel, def: ScheduleDefinitionV2, ctx: ScheduleEngineContext, opts?: SchedulePaperOptions): ScheduleV2Paper {
  if (def.presentation.kind === "form") {
    const form = scheduleV2Form(def);
    if (!form) return { kind: "list", table: problemTable(def, [`There is no form template called "${def.presentation.template}".`]) };
    const extraNotes = def.footerNotes?.map((n) => n.trim()).filter((n) => n.length > 0) ?? [];
    const formWithNotes =
      extraNotes.length > 0
        ? {
            ...form,
            template: {
              ...form.template,
              notes: [
                ...form.template.notes,
                ...extraNotes.map((text, i) => ({ mark: String(form.template.notes.length + i + 1), text })),
              ],
            },
          }
        : form;
    return { kind: "form", table: formTable(model, formWithNotes, opts) };
  }
  let rows: RowSet;
  try {
    rows = buildPaperRows(model, def, ctx);
  } catch (err) {
    if (err instanceof ScheduleDefinitionError) {
      console.error("[scheduleV2Paper] definition refused; printing its problems", { name: def.name, problems: err.problems });
      return { kind: "list", table: problemTable(def, err.problems.map((p) => p.message)) };
    }
    throw err;
  }
  const evaluated = evaluateScheduleV2(rows, def, model.settings?.unitSystem);
  return {
    kind: "list",
    table: layoutScheduleTable(evaluated, {
      textSizeMm: def.display.textSizeMm,
      emptyText: def.display.emptyText,
      widthsMm: evaluated.widthsMm,
      ...(def.display.graphics ? { graphics: def.display.graphics } : {}),
      ...(def.footerNotes && def.footerNotes.length > 0 ? { footerNotes: def.footerNotes } : {}),
      ...(opts?.resolveDocumentUrl ? { resolveDocumentUrl: opts.resolveDocumentUrl } : {}),
    }),
    columnIds: evaluated.columnIds,
  };
}

export function scheduleV2Size(paper: ScheduleV2Paper): Vec2 {
  return paper.table.size;
}

/** Draw with the top-left corner at `topLeft` (paper mm). */
export function drawScheduleV2(prims: Primitive[], paper: ScheduleV2Paper, topLeft: Vec2): void {
  if (paper.kind === "form") drawFormTable(prims, paper.table, topLeft);
  else drawScheduleTable(prims, paper.table, topLeft);
}

/** Paper-space hit/overlay box for one data cell in a laid-out list schedule (paper mm). */
export interface SchedulePaperCellBox {
  readonly rowIndex: number;
  readonly colIndex: number;
  readonly columnId: string;
  readonly xMm: number;
  readonly yMm: number;
  readonly widthMm: number;
  readonly heightMm: number;
}

/**
 * Paper-space bounding boxes (mm) for every data cell in a laid-out list
 * schedule, sharing the exact same row/column geometry as `drawScheduleTable`
 * so sheet-level inline editors align 1:1 with SVG and PDF rendering.
 */
export function schedulePaperCellBoxes(
  layout: ScheduleV2Paper | ScheduleTable,
  topLeft: Vec2 = { x: 0, y: 0 },
): readonly SchedulePaperCellBox[] {
  let table: ScheduleTable;
  let columnIds: readonly (string | null)[] | undefined;
  if ("kind" in layout) {
    if (layout.kind !== "list") return [];
    table = layout.table;
    columnIds = layout.columnIds;
  } else {
    table = layout;
    columnIds = layout.evaluated.columnKeys;
  }
  const x0 = topLeft.x;
  const y0 = topLeft.y;
  const bodyTop = y0 + table.titleHeight + table.headingHeight;
  const styles = table.evaluated.rowStyles;
  const boxes: SchedulePaperCellBox[] = [];
  let ry = bodyTop;
  let itemRowIndex = 0;

  for (let r = 0; r < table.evaluated.rows.length; r++) {
    const y = ry;
    const rh = table.rowHeights[r] ?? table.rowHeight;
    ry += rh;
    const style = styles?.[r];
    if (style !== undefined && style !== "item") continue;
    let x = x0;
    for (let j = 0; j < table.columnWidths.length; j++) {
      const w = table.columnWidths[j] ?? 12;
      const columnId = columnIds?.[j] ?? table.evaluated.columnKeys?.[j] ?? String(j);
      boxes.push({
        rowIndex: itemRowIndex,
        colIndex: j,
        columnId,
        xMm: x,
        yMm: y,
        widthMm: w,
        heightMm: rh,
      });
      x += w;
    }
    itemRowIndex++;
  }
  return boxes;
}
