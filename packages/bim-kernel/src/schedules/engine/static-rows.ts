import { lengthLabelText } from "../../length-label";
import type { UnitSystem } from "../../display-units";
import type { Kind, Measure } from "@permitzip/bim-units";
import type {
  ScheduleColumnDef,
  ScheduleDefinitionV2,
  ScheduleFilter,
  StaticScheduleColumn,
  StaticScheduleRow,
  StaticScheduleSource,
} from "../definition";
import type { CellEditPlan, ScheduleCellEdit } from "./edit";
import type { ScheduleEngineContext, ScheduleSession } from "./session";
import {
  ScheduleDefinitionError,
  type CellValue,
  type ColumnId,
  type ColumnValues,
  type RowGroup,
  type RowKey,
  type RowPatch,
  type RowSet,
  type RowSetColumn,
  type ScheduleChange,
  type ScheduleProblem,
} from "./types";

/**
 * Evaluation engine for static custom tables (`source: { kind: "static", columns, rows }`).
 *
 * Keeps static tables on the single unified `ScheduleDefinitionV2` primitive so
 * paper layout, SVG/PDF rendering, virtualized grid display, and spreadsheet
 * export share one contract without a parallel table mechanism.
 */

const COLLATOR = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

type StaticStorage = "quantity" | "boolean" | "text";

interface StaticColumnPlan {
  readonly id: ColumnId;
  readonly key: string;
  readonly isCount: boolean;
  readonly storage: StaticStorage;
  readonly total: boolean;
  readonly out: RowSetColumn;
}

interface StaticInternalRow {
  readonly key: RowKey;
  readonly index: number;
  readonly cells: CellValue[];
  readonly sortKeys: readonly (number | string | null)[];
  readonly groupKeys: readonly string[];
}

interface StaticOutRow {
  readonly key: RowKey;
  readonly elementId: string;
  readonly elementIds: readonly string[];
  readonly cells: readonly CellValue[];
  readonly groupKeys: readonly string[];
}

/** Type guard for static-source `ScheduleDefinitionV2`. */
export function isStaticScheduleDefinition(
  definition: ScheduleDefinitionV2,
): definition is ScheduleDefinitionV2 & { readonly source: StaticScheduleSource } {
  return definition.source.kind === "static";
}

function inferStorage(rows: readonly StaticScheduleRow[], key: string): StaticStorage {
  let sawNumber = false;
  let sawBoolean = false;
  let sawText = false;
  for (const row of rows) {
    const v = row[key];
    if (v === undefined || v === null) continue;
    if (typeof v === "number" && Number.isFinite(v)) sawNumber = true;
    else if (typeof v === "boolean") sawBoolean = true;
    else sawText = true;
  }
  if (sawNumber && !sawBoolean && !sawText) return "quantity";
  if (sawBoolean && !sawNumber && !sawText) return "boolean";
  return "text";
}

function coerceCell(raw: CellValue | undefined, storage: StaticStorage): CellValue {
  if (raw === undefined || raw === null) return null;
  if (storage === "quantity") {
    return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
  }
  if (storage === "boolean") {
    return typeof raw === "boolean" ? raw : null;
  }
  if (typeof raw === "boolean") return raw ? "YES" : "NO";
  return String(raw);
}

function cellText(v: CellValue): string {
  if (v === null) return "";
  if (typeof v === "boolean") return v ? "YES" : "NO";
  return String(v);
}

function toColumnValues(storage: StaticStorage, kind: Kind | undefined, cells: readonly CellValue[]): ColumnValues {
  if (storage === "quantity") {
    const values = new Float64Array(cells.length);
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      values[i] = typeof c === "number" ? c : Number.NaN;
    }
    return { type: "quantity", kind: kind ?? "dimensionless", values };
  }
  if (storage === "boolean") {
    const values = new Int8Array(cells.length);
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      values[i] = c === true ? 1 : c === false ? 0 : -1;
    }
    return { type: "boolean", values };
  }
  return { type: "text", values: cells.map((c) => (c === null || c === undefined ? null : String(c))) };
}

function compareKeys(
  a: readonly (number | string | null)[],
  b: readonly (number | string | null)[],
  desc: readonly boolean[],
  groupDepth: number,
): number {
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? null;
    const y = b[i] ?? null;
    let cmp: number;
    if (typeof x === "number" && typeof y === "number") cmp = x - y;
    else cmp = COLLATOR.compare(x === null ? "" : String(x), y === null ? "" : String(y));
    // Numeric, case-insensitive collation can tie distinct group names (e.g. A1 and A01).
    if (cmp === 0 && i < groupDepth) {
      const left = String(x ?? "");
      const right = String(y ?? "");
      if (left !== right) cmp = left < right ? -1 : 1;
    }
    if (cmp !== 0) return desc[i] ? -cmp : cmp;
  }
  return 0;
}

function passesStaticFilter(raw: CellValue, filter: ScheduleFilter): boolean {
  if (filter.op === "present") return raw !== null && raw !== "";
  if (filter.op === "absent") return raw === null || raw === "";
  const want = (filter.value ?? "").trim();
  if (typeof raw === "number") {
    const target = Number(want);
    if (Number.isFinite(target)) {
      if (filter.op === "greater_than") return raw > target;
      if (filter.op === "less_than") return raw < target;
      if (filter.op === "equals") return Math.abs(raw - target) <= 1e-9 * Math.max(1, Math.abs(target));
      if (filter.op === "not_equals") return Math.abs(raw - target) > 1e-9 * Math.max(1, Math.abs(target));
    }
  }
  const text = cellText(raw).toLowerCase();
  const w = want.toLowerCase();
  switch (filter.op) {
    case "equals":
      return text === w;
    case "not_equals":
      return text !== w;
    case "contains":
      return text.includes(w);
    case "greater_than":
      return COLLATOR.compare(text, w) > 0;
    case "less_than":
      return COLLATOR.compare(text, w) < 0;
  }
}

function planStaticSchedule(definition: ScheduleDefinitionV2): {
  readonly plans: readonly StaticColumnPlan[];
  readonly countColumn: number;
  readonly sourceByKey: ReadonlyMap<string, StaticScheduleColumn>;
  readonly problems: readonly ScheduleProblem[];
} {
  const problems: ScheduleProblem[] = [];
  if (!isStaticScheduleDefinition(definition)) {
    problems.push({ code: "unsupported_source", message: "Expected a static schedule source." });
    return { plans: [], countColumn: -1, sourceByKey: new Map(), problems };
  }

  const { columns: srcCols, rows } = definition.source;
  const sourceByKey = new Map<string, StaticScheduleColumn>();
  if (srcCols.length === 0) {
    problems.push({ code: "unsupported_source", message: "A static schedule needs at least one column." });
  }
  for (const sc of srcCols) {
    if (sourceByKey.has(sc.key)) {
      problems.push({ code: "duplicate_column", message: `Two static columns share the key "${sc.key}".`, columnId: sc.key });
    } else {
      sourceByKey.set(sc.key, sc);
    }
  }

  const effectiveCols: readonly ScheduleColumnDef[] =
    definition.columns.length > 0
      ? definition.columns
      : srcCols.map((sc) => ({
          id: sc.key,
          kind: "field" as const,
          path: sc.key,
          heading: sc.label,
          ...(sc.widthMm !== undefined ? { widthMm: sc.widthMm } : {}),
        }));

  const seenIds = new Set<string>();
  const plans: StaticColumnPlan[] = [];

  for (const col of effectiveCols) {
    if (seenIds.has(col.id)) {
      problems.push({ code: "duplicate_column", message: `Two columns are called "${col.id}".`, columnId: col.id });
      continue;
    }
    seenIds.add(col.id);

    if (col.kind !== "field" && col.kind !== "parameter") {
      problems.push({
        code: "unsupported_source",
        message: `Static tables support field columns only; "${col.heading ?? col.id}" is a ${col.kind} column.`,
        columnId: col.id,
      });
      continue;
    }

    const isCount = col.path === "count" && !sourceByKey.has("count");
    const srcCol = sourceByKey.get(col.path);
    if (!srcCol && !isCount) {
      problems.push({
        code: "unknown_field",
        message: `"${col.path}" isn't a column key in this static table.`,
        columnId: col.id,
      });
      continue;
    }

    const storage: StaticStorage = isCount ? "quantity" : inferStorage(rows, col.path);
    if (col.total && storage !== "quantity") {
      problems.push({
        code: "total_refused",
        message: `"${col.heading ?? srcCol?.label ?? col.id}" isn't numeric, so it can't have a total.`,
        columnId: col.id,
      });
      continue;
    }

    const quantityKind: Kind | undefined = isCount ? "count" : col.total ? "dimensionless" : undefined;
    const out: RowSetColumn = {
      id: col.id,
      heading: col.heading ?? srcCol?.label ?? (isCount ? "COUNT" : col.id),
      kind: col.kind,
      valueType: storage,
      ...(quantityKind !== undefined ? { quantityKind } : {}),
      ...(isCount ? { unit: "ea" as const } : {}),
      ...(col.precision !== undefined ? { precision: col.precision } : {}),
      ...(col.width !== undefined ? { width: col.width } : {}),
      writer: null,
      lockedReason: isCount
        ? "Each row counts once."
        : "Static table cells are edited on the schedule definition.",
      source: { kind: "field", label: srcCol?.label ?? col.path, target: col.path },
    };

    plans.push({
      id: col.id,
      key: col.path,
      isCount,
      storage,
      total: col.total === true,
      out,
    });
  }

  let countColumn = plans.findIndex((p) => p.isCount);
  if (!definition.itemize && countColumn < 0) {
    let countId = "count";
    if (seenIds.has(countId)) {
      countId = "__count";
      for (let n = 2; seenIds.has(countId); n++) countId = `__count_${n}`;
    }
    plans.push({
      id: countId,
      key: "count",
      isCount: true,
      storage: "quantity",
      total: false,
      out: {
        id: countId,
        heading: "COUNT",
        kind: "field",
        valueType: "quantity",
        quantityKind: "count",
        unit: "ea",
        writer: null,
        lockedReason: "Each row counts once.",
      },
    });
    countColumn = plans.length - 1;
  }

  const checkPath = (path: string) => {
    if (!sourceByKey.has(path) && path !== "count") {
      problems.push({ code: "unknown_field", message: `"${path}" isn't a column key in this static table.` });
    }
  };
  for (const f of definition.filters) checkPath(f.path);
  for (const s of definition.sort) checkPath(s.path);
  for (const g of definition.groups) checkPath(g.path);

  return { plans, countColumn, sourceByKey, problems };
}

class StaticScheduleSession implements ScheduleSession {
  private revision: number;
  private readonly plans: readonly StaticColumnPlan[];
  private readonly out: readonly StaticOutRow[];
  private readonly groups: readonly RowGroup[];
  private readonly totals: ReadonlyMap<ColumnId, Measure | null>;

  constructor(
    readonly definition: ScheduleDefinitionV2 & { readonly source: StaticScheduleSource },
    private readonly viewId: string,
    revision: number,
    units?: UnitSystem,
  ) {
    this.revision = revision;
    const { plans, countColumn, sourceByKey, problems } = planStaticSchedule(definition);
    if (problems.length > 0) throw new ScheduleDefinitionError(problems);
    this.plans = plans;

    const groupPaths = definition.groups.map((g) => g.path);
    // A group's rows must be contiguous to print one header and subtotal.
    const sortSpecs = [
      ...groupPaths.map((path) => definition.sort.find((s) => s.path === path) ?? { path, direction: "asc" as const }),
      ...definition.sort.filter((s) => !groupPaths.includes(s.path)),
    ];
    const desc = sortSpecs.map((s) => s.direction === "desc");

    const rows: StaticInternalRow[] = [];
    const srcRows = definition.source.rows;
    for (let idx = 0; idx < srcRows.length; idx++) {
      const rawRow = srcRows[idx] ?? {};
      // Resolve before filtering and grouping so grid, print and export share the same label.
      const value = (key: string): CellValue => {
        if (key === "count" && !sourceByKey.has(key)) return 1;
        const raw = rawRow[key] ?? null;
        return raw && typeof raw === "object" ? lengthLabelText(raw, units) : raw;
      };
      let ok = true;
      for (const f of definition.filters) {
        const val = value(f.path);
        if (!passesStaticFilter(val, f)) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;

      const cells = plans.map((p) => (p.isCount ? 1 : coerceCell(value(p.key), p.storage)));
      const sortKeys = sortSpecs.map((s) => {
        const v = value(s.path);
        return typeof v === "number" ? v : v === null ? null : typeof v === "boolean" ? (v ? "YES" : "NO") : String(v);
      });
      const groupKeys = groupPaths.map((p) => {
        const v = value(p);
        return cellText(v);
      });
      rows.push({ key: `static:${idx}`, index: idx, cells, sortKeys, groupKeys });
    }

    rows.sort((a, b) => compareKeys(a.sortKeys, b.sortKeys, desc, groupPaths.length) || a.index - b.index);

    let out: StaticOutRow[];
    if (definition.itemize) {
      out = rows.map((r) => ({
        key: r.key,
        elementId: r.key,
        elementIds: [r.key],
        cells: r.cells,
        groupKeys: r.groupKeys,
      }));
    } else {
      const byShown = new Map<string, { first: StaticInternalRow; ids: string[] }>();
      for (const r of rows) {
        // A hidden group field still partitions otherwise identical printed cells.
        const shown = JSON.stringify([r.groupKeys, plans.map((_p, i) => (i === countColumn ? "" : cellText(r.cells[i] ?? null)))]);
        const existing = byShown.get(shown);
        if (existing) existing.ids.push(r.key);
        else byShown.set(shown, { first: r, ids: [r.key] });
      }
      out = [...byShown.values()].map((g) => {
        const cells = [...g.first.cells];
        if (countColumn >= 0) cells[countColumn] = g.ids.length;
        return {
          key: `combined:${g.ids[0]}`,
          elementId: g.first.key,
          elementIds: g.ids,
          cells,
          groupKeys: g.first.groupKeys,
        };
      });
    }
    this.out = out;

    const computeTotals = (start: number, count: number): Map<ColumnId, Measure | null> => {
      const accMap = new Map<ColumnId, Measure | null>();
      plans.forEach((p, i) => {
        if (!p.total) return;
        let acc: number | null = null;
        for (let k = start; k < start + count; k++) {
          const row = out[k];
          if (!row) continue;
          const v = row.cells[i];
          if (typeof v === "number" && Number.isFinite(v)) {
            const weight = definition.itemize || i === countColumn ? 1 : row.elementIds.length;
            acc = (acc ?? 0) + v * weight;
          }
        }
        accMap.set(p.id, acc === null ? null : { kind: p.out.quantityKind ?? "dimensionless", value: acc });
      });
      return accMap;
    };

    const groups: RowGroup[] = [];
    for (let depth = 0; depth < definition.groups.length; depth++) {
      const g = definition.groups[depth];
      if (!g) continue;
      const heading = sourceByKey.get(g.path)?.label ?? g.path.toUpperCase();
      let start = 0;
      for (let k = 1; k <= out.length; k++) {
        const prev = out[k - 1];
        const at = out[k];
        const same =
          at !== undefined &&
          prev !== undefined &&
          at.groupKeys.slice(0, depth + 1).every((value, i) => value === prev.groupKeys[i]);
        if (same) continue;
        const first = out[start];
        if (first) {
          const totals = g.totals ? Object.fromEntries(computeTotals(start, k - start)) : undefined;
          groups.push({
            key: JSON.stringify(first.groupKeys.slice(0, depth + 1)),
            depth,
            label: `${heading}: ${first.groupKeys[depth] || "(none)"}`,
            start,
            count: k - start,
            ...(totals ? { totals } : {}),
          });
        }
        start = k;
      }
    }
    this.groups = groups.sort((a, b) => a.start - b.start || a.depth - b.depth);
    this.totals = definition.grandTotals ? computeTotals(0, out.length) : new Map();
  }

  private slice(rows: readonly StaticOutRow[], window: RowSet["window"] | null): RowSet {
    const values = new Map<ColumnId, ColumnValues>();
    this.plans.forEach((p, i) => {
      values.set(
        p.id,
        toColumnValues(
          p.storage,
          p.out.quantityKind,
          rows.map((r) => r.cells[i] ?? null),
        ),
      );
    });
    return {
      viewId: this.viewId,
      revision: this.revision,
      columns: this.plans.map((p) => p.out),
      rowCount: rows.length,
      rowKeys: rows.map((r) => r.key),
      elementIds: rows.map((r) => r.elementId),
      values,
      children: new Map(),
      ...(this.definition.grandTotals ? { totals: new Map(this.totals) } : {}),
      ...(this.definition.groups.length > 0 ? { groups: this.groups } : {}),
      ...(this.definition.itemize ? {} : { rowElementIds: rows.map((r) => r.elementIds) }),
      ...(window ? { window } : {}),
    };
  }

  rows(): RowSet {
    return this.slice(this.out, null);
  }

  window(offset: number, count: number): RowSet {
    const start = Math.max(0, Math.min(Math.floor(offset), this.out.length));
    const end = Math.max(start, Math.min(this.out.length, start + Math.max(0, Math.floor(count))));
    return this.slice(this.out.slice(start, end), { offset: start, totalRows: this.out.length });
  }

  apply(change: ScheduleChange): RowPatch {
    const fromRevision = this.revision;
    this.revision = change.revision;
    return {
      viewId: this.viewId,
      fromRevision,
      toRevision: this.revision,
      upserts: [],
      removes: [],
    };
  }

  explain(_rowKey: RowKey, _columnId: ColumnId): string | null {
    return null;
  }

  planEdit(_edit: ScheduleCellEdit): CellEditPlan {
    return { ok: false, reason: "Edit static table cells directly on the schedule definition." };
  }
}

/** Validate a static `ScheduleDefinitionV2` without throwing. */
export function validateStaticScheduleDefinition(definition: ScheduleDefinitionV2): readonly ScheduleProblem[] {
  return planStaticSchedule(definition).problems;
}

/** Open a static custom table as a standard `ScheduleSession`. */
export function openStaticSchedule(definition: ScheduleDefinitionV2, ctx: ScheduleEngineContext, units?: UnitSystem): ScheduleSession {
  if (!isStaticScheduleDefinition(definition)) {
    throw new ScheduleDefinitionError([{ code: "unsupported_source", message: "Expected a static schedule source." }]);
  }
  return new StaticScheduleSession(definition, ctx.viewId, ctx.revision, units);
}

/** Evaluate a static custom table directly into a `RowSet`. */
export function buildStaticRowSet(definition: ScheduleDefinitionV2, ctx: ScheduleEngineContext): RowSet {
  return openStaticSchedule(definition, ctx).rows();
}
