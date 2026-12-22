import { isReadonlyArray } from "../is-readonly-array";
import { lengthLabelSchema, type LengthLabel } from "../length-label";
import { z } from "zod";
import { UNITS, type Precision, type UnitCode } from "@permitzip/bim-units";
import type { SheetTableGraphics } from "../drawing/table-graphics";
import { PART_CATEGORY_LABELS } from "../parts";
import type { FormScheduleDefinition } from "./forms/types";

/**
 * Schedule definitions, stored on a schedule view (`ViewProps.schedule`).
 *
 * v1 (`ScheduleDefinition`) is one hard-coded category with a flat list of
 * field keys. It still prints exactly as it always has (`schedule.ts`) and
 * reads into the v2 engine through `scheduleV1ToV2` (`engine/v1.ts`).
 *
 * v2 (`ScheduleDefinitionV2`, SCHEDULES-PLAN §5a) lists object classes from
 * the registry, related elements or a catalog, with typed columns: fields,
 * formulas, relationship aggregates, expandable sub-tables and shared
 * library parameters. Schedule types are templates, never enums.
 */

// ---------------------------------------------------------------- v1

/** What a v1 schedule lists: one part category, the native legacy kinds, or the set's sheets. */
export const SCHEDULE_CATEGORIES = [
  "mechanical_equipment",
  "air_terminal",
  "duct_accessory",
  "pipe_accessory",
  "plumbing_fixture",
  "electrical_equipment",
  "electrical_device",
  "lighting_fixture",
  "generic",
  "sheet_list",
  /** Routed duct segments: size, insulation, inside and outside size, airflow and velocity. */
  "duct",
  /** Routed pipe segments: system, size, material, insulation and outside size. */
  "pipe",
] as const;
export type ScheduleCategory = (typeof SCHEDULE_CATEGORIES)[number];

export const SCHEDULE_CATEGORY_LABELS: Readonly<Record<ScheduleCategory, string>> = {
  ...PART_CATEGORY_LABELS,
  sheet_list: "Sheet list",
  duct: "Duct",
  pipe: "Pipe",
};

export const SCHEDULE_FILTER_OPS = ["equals", "not_equals", "contains", "greater_than", "less_than"] as const;
export type ScheduleFilterOp = (typeof SCHEDULE_FILTER_OPS)[number];

export interface ScheduleColumn {
  /** Field key from `scheduleFields` (mark, family, type, level, cfm, a parameter name…). */
  readonly field: string;
  /** Column heading; absent: the field's label. */
  readonly heading?: string;
  /** Column width on paper, mm; absent: sized to its longest text. */
  readonly widthMm?: number;
}

export interface ScheduleDefinition {
  readonly category: ScheduleCategory;
  /** Title row; absent: the category's name. */
  readonly title?: string;
  readonly columns: readonly ScheduleColumn[];
  /** Applied in order; text compares case-insensitively, numbers numerically. */
  readonly sort?: readonly { readonly field: string; readonly descending?: boolean }[];
  /** All must hold. */
  readonly filters?: readonly { readonly field: string; readonly op: ScheduleFilterOp; readonly value: string }[];
  /** Only elements on this level (by name). Absent: every level. */
  readonly level?: string;
  /** Combine rows whose shown values all match, with a count column. */
  readonly itemize?: boolean;
  /** Text height of the rows, paper mm. Absent: 2.5 (3/32"). */
  readonly textSizeMm?: number;
  /** The row an empty schedule prints under its headings. Absent: "NONE"; "": headings only. */
  readonly emptyText?: string;
  /** Optional shared sheet table graphics overrides. */
  readonly graphics?: SheetTableGraphics;
}

// ---------------------------------------------------------------- v2 (§5a, §5b)

export type ScheduleColumnId = string;
export type ScheduleColumnKind = "field" | "formula" | "aggregate" | "expand" | "parameter";
/** How an `expand` sub-table prints: indented child rows, the parent row only, or not at all. */
export type ExpandPaper = "nested" | "summary" | "hidden";
export type AggregateFn = "sum" | "count" | "min" | "max" | "avg" | "list";

/** A conditional highlight: a boolean formula over the row (`{load} > 0.8 * {capacity_a}`) with the reason shown in a tooltip. */
export interface ColumnHighlight {
  readonly when: string;
  readonly tone: "warning" | "danger";
  readonly reason: string;
}

interface ColumnDefBase {
  readonly id: ScheduleColumnId;
  /** Absent: the field's label. `{unit}` names the unit the cells show: `LENGTH ({unit})` prints `LENGTH (FT)` or `LENGTH (M)`. */
  readonly heading?: string;
  /**
   * Display unit, overriding the profile for this column. A unit from the
   * other system than the profile's reads in its pair, with `precision`
   * moved to match: a template's `ft` at 2 places prints `m` at 3 on a
   * metric model (`unitForProfile`, `precisionForUnit` in bim-units).
   */
  readonly unit?: UnitCode;
  readonly precision?: Precision;
  /** Show a total in group footers and the grand total. Refused when the kind or relationship can't add. */
  readonly total?: boolean;
  readonly hideWhenEmpty?: boolean;
  /** Grid width, px (per-person widths live in the host's prefs). */
  readonly width?: number;
  /** Paper width, mm. Absent: sized to its longest text. */
  readonly widthMm?: number;
  readonly highlights?: readonly ColumnHighlight[];
}

export type ScheduleColumnDef =
  | (ColumnDefBase & { readonly kind: "field"; readonly path: string })
  | (ColumnDefBase & { readonly kind: "parameter"; readonly path: string })
  | (ColumnDefBase & { readonly kind: "formula"; readonly expression: string; readonly calculation?: string })
  | (ColumnDefBase & { readonly kind: "aggregate"; readonly fn: AggregateFn; readonly relationship: string; readonly path?: string })
  | (ColumnDefBase & { readonly kind: "expand"; readonly relationship: string; readonly columns: readonly string[]; readonly paper: ExpandPaper });

/** Narrows any source to part of the building. Absent fields: no limit. */
export interface ScheduleScope {
  /** Level names, matched case-insensitively. */
  readonly levels?: readonly string[];
  readonly systems?: readonly string[];
  readonly zones?: readonly string[];
  readonly rooms?: readonly string[];
  readonly phase?: string;
  /** Include read-only rows from linked models that carry property sets. */
  readonly links?: boolean;
}

export type StaticScheduleAlign = "left" | "center" | "right";
export type StaticScheduleCellValue = string | number | boolean | LengthLabel | null;

export interface StaticScheduleColumn {
  readonly key: string;
  readonly label: string;
  readonly align?: StaticScheduleAlign;
  readonly widthMm?: number;
}

export type StaticScheduleRow = Readonly<Record<string, StaticScheduleCellValue>>;

export interface StaticScheduleSource {
  readonly kind: "static";
  readonly columns: readonly StaticScheduleColumn[];
  readonly rows: readonly StaticScheduleRow[];
}

/** A static table column's paper width bounds, mm (the same as a list schedule column's stored `widthMm`). */
export const STATIC_TABLE_COLUMN_MIN_MM = 8;
export const STATIC_TABLE_COLUMN_MAX_MM = 200;

export const staticScheduleColumnSchema = z
  .object({
    key: z.string().trim().min(1).max(80),
    label: z.string().trim().min(1).max(120),
    align: z.enum(["left", "center", "right"]).optional(),
    widthMm: z.number().finite().min(STATIC_TABLE_COLUMN_MIN_MM).max(STATIC_TABLE_COLUMN_MAX_MM).optional(),
  })
  .strict();

export const staticScheduleCellValueSchema = z.union([
  lengthLabelSchema,
  z.string().max(2000),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);

export const staticScheduleRowSchema = z.record(z.string().min(1).max(80), staticScheduleCellValueSchema);

export const staticScheduleSourceSchema = z
  .object({
    kind: z.literal("static"),
    columns: z.array(staticScheduleColumnSchema).min(1).max(60).readonly(),
    rows: z.array(staticScheduleRowSchema).max(2000).readonly(),
  })
  .strict();

export type ScheduleSource =
  | { readonly kind: "classes"; readonly classes: readonly string[]; readonly includeSubclasses: boolean; readonly scope?: ScheduleScope }
  | { readonly kind: "related"; readonly from: string; readonly relationship: string; readonly depth?: number }
  | { readonly kind: "catalog"; readonly catalog: string }
  | StaticScheduleSource;

/** The conditions that take one value, or none (`present`, `absent`). */
export const SCHEDULE_VALUE_FILTER_OPS = ["equals", "not_equals", "contains", "greater_than", "less_than", "present", "absent"] as const;
/** The conditions that take a list of values. */
export const SCHEDULE_LIST_FILTER_OPS = ["in", "not_in"] as const;
export type FilterOp = (typeof SCHEDULE_VALUE_FILTER_OPS)[number] | (typeof SCHEDULE_LIST_FILTER_OPS)[number];

export interface ScheduleValueFilter {
  readonly path: string;
  readonly op: (typeof SCHEDULE_VALUE_FILTER_OPS)[number];
  readonly value?: string;
}

/** `in`: the field is any of the values. `not_in`: it is none of them (a blank field is none of them, as with `not_equals`). */
export interface ScheduleListFilter {
  readonly path: string;
  readonly op: (typeof SCHEDULE_LIST_FILTER_OPS)[number];
  readonly value: readonly string[];
}

export type ScheduleFilter = ScheduleValueFilter | ScheduleListFilter;

export interface ScheduleSort {
  readonly path: string;
  readonly direction: "asc" | "desc";
}

export interface ScheduleGroup {
  readonly path: string;
  readonly header: boolean;
  readonly footer: boolean;
  readonly totals: boolean;
}

/**
 * A library item a schedule uses, copied into the model so prints never change behind its back (§3a).
 * The same header as `@permitzip/bim-library`'s `LibraryPin`, with the item's body as `body`
 * (the host checks the content hash with `checkPin`; the kernel never asks a library).
 */
export interface SchedulePin {
  readonly id: string;
  /** Library item type. `formula`: a named calculation (`PZ.GasDemandBtuh`) the schedule's formulas may call. */
  readonly type?: string;
  readonly revision: number;
  readonly contentHash: string;
  /** The item as pinned. A calculation: `{ key, expression, params?, result }`; its expression names params bare (`input_mbh`), and braces (`{cfm}`) mean a field of the row. */
  readonly body: unknown;
}

const FILTER_OP_ALIASES: Readonly<Record<string, FilterOp>> = {
  eq: "equals",
  "=": "equals",
  "==": "equals",
  is: "equals",
  ne: "not_equals",
  neq: "not_equals",
  "!=": "not_equals",
  "<>": "not_equals",
  gt: "greater_than",
  ">": "greater_than",
  lt: "less_than",
  "<": "less_than",
  one_of: "in",
  any_of: "in",
  is_one_of: "in",
  "not in": "not_in",
  nin: "not_in",
  none_of: "not_in",
  not_one_of: "not_in",
  is_not_one_of: "not_in",
  exists: "present",
  not_empty: "present",
  is_not_empty: "present",
  not_null: "present",
  empty: "absent",
  is_empty: "absent",
  is_null: "absent",
  missing: "absent",
};

/** Normalize common operator aliases (eq/!=/>/exists/empty) onto canonical `FilterOp`. */
export function normalizeScheduleFilterOp(op: unknown): unknown {
  if (typeof op !== "string") return op;
  const trimmed = op.trim().toLowerCase();
  return FILTER_OP_ALIASES[trimmed] ?? op;
}

/**
 * Normalize agent- and shorthand-authored `scheduleV2` objects into canonical
 * `ScheduleDefinitionV2` shape before schema validation:
 * - maps shorthand `field` -> `path` (and `header` -> `heading`, default `id`/`kind`) on columns, filters, sort, and groups;
 * - defaults omitted group flags (`header: true, footer: false, totals: false`);
 * - promotes optional `groups[].direction` (`"asc" | "desc"`) into `sort` when not already sorted on that path;
 * - maps filter operator aliases (`eq`, `!=`, `exists`, `empty`, …) onto `FilterOp`;
 * - maps `{ kind: "aggregate", fn: "count" }` without a `relationship` onto `{ kind: "field", path: "count" }`.
 */
export function normalizeScheduleDefinitionV2(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const rec = raw as Record<string, unknown>;
  const next: Record<string, unknown> = { ...rec };

  const usedColIds = new Set<string>();
  const allocColId = (path: string): string => {
    const base = path.replace(/[^A-Za-z0-9_]+/g, "_").slice(0, 80) || "column";
    let id = base;
    for (let n = 2; usedColIds.has(id); n++) id = `${base}_${n}`;
    usedColIds.add(id);
    return id;
  };

  if (
    rec.source &&
    typeof rec.source === "object" &&
    !Array.isArray(rec.source) &&
    (rec.source as Record<string, unknown>).kind === "static" &&
    Array.isArray((rec.source as Record<string, unknown>).columns) &&
    (!Array.isArray(rec.columns) || rec.columns.length === 0)
  ) {
    const srcCols = (rec.source as { columns: unknown[] }).columns;
    next.columns = srcCols.flatMap((rawCol) => {
      if (!rawCol || typeof rawCol !== "object" || Array.isArray(rawCol)) return [];
      const sc = rawCol as Record<string, unknown>;
      if (typeof sc.key !== "string" || !sc.key.trim()) return [];
      const key = sc.key.trim();
      const label = typeof sc.label === "string" && sc.label.trim() ? sc.label.trim() : key;
      return [
        {
          id: allocColId(key),
          kind: "field",
          path: key,
          heading: label,
          ...(typeof sc.widthMm === "number" ? { widthMm: sc.widthMm } : {}),
        },
      ];
    });
  } else if (isReadonlyArray(rec.columns)) {
    next.columns = rec.columns.map((col) => {
      if (!col || typeof col !== "object" || Array.isArray(col)) return col;
      const c = { ...(col as Record<string, unknown>) };
      if (typeof c.path !== "string" && typeof c.field === "string") {
        c.path = c.field;
        delete c.field;
      }
      if (c.heading === undefined && typeof c.header === "string") {
        c.heading = c.header;
        delete c.header;
      }
      if (c.kind === "aggregate" && c.fn === "count" && (c.relationship === undefined || c.relationship === "")) {
        delete c.fn;
        delete c.relationship;
        c.kind = "field";
        c.path = typeof c.path === "string" && c.path.trim() ? c.path : "count";
      }
      if (c.kind === undefined && typeof c.path === "string") {
        c.kind = "field";
      }
      if ((typeof c.id !== "string" || !c.id.trim()) && typeof c.path === "string") {
        c.id = allocColId(c.path);
      } else if (typeof c.id === "string") {
        usedColIds.add(c.id);
      }
      return c;
    });
  }

  if (isReadonlyArray(rec.filters)) {
    next.filters = rec.filters.map((f) => {
      if (!f || typeof f !== "object" || Array.isArray(f)) return f;
      const fr = { ...(f as Record<string, unknown>) };
      if (typeof fr.path !== "string" && typeof fr.field === "string") {
        fr.path = fr.field;
        delete fr.field;
      }
      return { ...fr, op: normalizeScheduleFilterOp(fr.op) };
    });
  }

  if (isReadonlyArray(rec.sort)) {
    next.sort = rec.sort.map((s) => {
      if (!s || typeof s !== "object" || Array.isArray(s)) return s;
      const sr = { ...(s as Record<string, unknown>) };
      if (typeof sr.path !== "string" && typeof sr.field === "string") {
        sr.path = sr.field;
        delete sr.field;
      }
      return sr;
    });
  }

  const promotedSort: Array<{ path: string; direction: "asc" | "desc" }> = [];
  if (isReadonlyArray(rec.groups)) {
    next.groups = rec.groups.map((g) => {
      if (typeof g === "string") {
        return { path: g, header: true, footer: false, totals: false };
      }
      if (!g || typeof g !== "object" || Array.isArray(g)) return g;
      const gr = g as Record<string, unknown>;
      const rest: Record<string, unknown> = { ...gr };
      if (typeof rest.path !== "string" && typeof rest.field === "string") {
        rest.path = rest.field;
        delete rest.field;
      }
      if ((gr.direction === "asc" || gr.direction === "desc") && typeof rest.path === "string") {
        promotedSort.push({ path: rest.path, direction: gr.direction });
      }
      delete rest.direction;
      return {
        ...rest,
        header: gr.header === undefined ? true : gr.header,
        footer: gr.footer === undefined ? false : gr.footer,
        totals: gr.totals === undefined ? false : gr.totals,
      };
    });
  }

  if (promotedSort.length > 0) {
    const existingSort = isReadonlyArray(next.sort) ? [...next.sort] : [];
    const existingPaths = new Set(
      existingSort
        .map((s) => (s && typeof s === "object" && "path" in s && typeof s.path === "string" ? s.path : null))
        .filter((p): p is string => p !== null),
    );
    const additions = promotedSort.filter((s) => !existingPaths.has(s.path));
    if (additions.length > 0) next.sort = [...additions, ...existingSort];
  }

  return next;
}

/** How the schedule prints: a list of rows, or a form (panel slot grid, feeder schedule…) laid out by a template. */
export type SchedulePresentation =
  | { readonly kind: "list" }
  | {
      readonly kind: "form";
      /** Built-in form kind (`panel`, `feeder`…) or a firm template key. */
      readonly template: string;
      /** The model's own copy of the form (template, bound equipment, rules). Absent: the built-in template for `template`. */
      readonly form?: FormScheduleDefinition;
    };

export const SCHEDULE_AUTO_COUNT_FEATURE = "schedules:auto_count";

export interface ScheduleDefinitionV2 {
  readonly name: string;
  readonly source: ScheduleSource;
  readonly columns: readonly ScheduleColumnDef[];
  readonly filters: readonly ScheduleFilter[];
  readonly sort: readonly ScheduleSort[];
  readonly groups: readonly ScheduleGroup[];
  readonly grandTotals: boolean;
  /** False: rows whose shown values all match combine into one, with a count. */
  readonly itemize: boolean;
  /** False omits the automatic Count on combined rows. Explicit count fields are always kept. */
  readonly showAutoCount?: boolean;
  readonly presentation: SchedulePresentation;
  readonly display: { readonly profile?: string; readonly textSizeMm: number; readonly emptyText: string; readonly graphics?: SheetTableGraphics };
  readonly pins?: readonly SchedulePin[];
  /** Optional general notes rendered below the table / grand totals on sheets. */
  readonly footerNotes?: readonly string[];
}

/**
 * An old field column may pin its unit only in the heading ("WIDTH (FT)").
 * Accept only a final parenthesized symbol matching the field's storage unit.
 * Never guess from a name, free text or a different quantity's symbol.
 */
export function scheduleColumnPin(def: ScheduleColumnDef | undefined, fieldUnit: UnitCode | undefined): UnitCode | undefined {
  if (def?.unit !== undefined || !fieldUnit || !def?.heading) return def?.unit;
  const symbol = UNITS[fieldUnit]?.symbol.toUpperCase();
  return symbol && def.heading.trimEnd().endsWith(`(${symbol})`) ? fieldUnit : undefined;
}
