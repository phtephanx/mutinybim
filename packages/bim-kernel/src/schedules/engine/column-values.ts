import type { Kind } from "@permitzip/bim-units";
import type { CellValue, ColumnValues } from "./types";

/** Common conversion between schedule column storage and individual cells. */
export function cellAt(col: ColumnValues | undefined, i: number): CellValue {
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

export function toColumnValues(storage: ColumnValues["type"], kind: Kind | undefined, cells: readonly CellValue[]): ColumnValues {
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

export function rebuildColumn(col: ColumnValues, cells: readonly CellValue[]): ColumnValues {
  return toColumnValues(col.type, col.type === "quantity" ? col.kind : undefined, cells);
}
