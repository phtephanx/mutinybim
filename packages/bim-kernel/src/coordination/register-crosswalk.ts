// SPDX-License-Identifier: Apache-2.0
/**
 * Join two registers of the same documents by identity (a door mark, a room number, an
 * equipment tag) and sort every row into agree, differ and one-side-only. Equal totals prove nothing: two
 * registers can hold the same count and still disagree door by door, so the join goes down to the row.
 * Neither register is the authority; every difference goes back to the sheet.
 *
 * Reads only the rows supplied by the caller.
 */
import { isReadonlyArray } from "../is-readonly-array";

/** One cell of a register row. Absent, null and blank text all mean "nothing written". */
export type RegisterCell = string | number | boolean | null | undefined;
export type RegisterRow = Readonly<Record<string, RegisterCell>>;

export interface RegisterSide {
  /** What the register is, for the summary ("model", "door schedule A-601"). Default "a" and "b". */
  readonly name?: string;
  readonly rows: readonly RegisterRow[];
}

export interface CompareRegistersSpec {
  readonly a: RegisterSide;
  readonly b: RegisterSide;
  /** The column (or columns, joined in order) that identify a row in both registers. */
  readonly key: string | readonly string[];
  /** The columns to compare. Default: every column both registers have, other than the key. */
  readonly fields?: readonly string[];
}

/** One cell that differs between the two registers, for one key. */
export interface RegisterDifference {
  readonly key: string;
  readonly field: string;
  /** The value in register a, as written; null when nothing is written. */
  readonly a: string | number | boolean | null;
  readonly b: string | number | boolean | null;
}

export interface RegisterComparison {
  /** The keys whose compared cells all agree. */
  readonly agree: readonly string[];
  /** The keys with at least one differing cell. */
  readonly differ: readonly string[];
  /** Every differing cell, by key, then field. */
  readonly differences: readonly RegisterDifference[];
  /** Keys only register a has, and only register b has. */
  readonly onlyA: readonly string[];
  readonly onlyB: readonly string[];
  /** Keys that appear more than once in one register; those rows are not joined, since the join can't tell which row is meant. */
  readonly duplicatesA: readonly string[];
  readonly duplicatesB: readonly string[];
  /** Rows with no key written; never joined. */
  readonly unkeyedA: number;
  readonly unkeyedB: number;
  /** The columns compared. */
  readonly fields: readonly string[];
  /** One plain sentence: the counts, with the register names. */
  readonly summary: string;
}

/** A cell as written, or null when nothing is: text is trimmed, so " D221 " and "D221" agree. */
function written(v: RegisterCell): string | number | boolean | null {
  if (v === undefined || v === null) return null;
  if (typeof v === "string") {
    const t = v.trim();
    return t === "" ? null : t;
  }
  return v;
}

/** Two written values agree when they are the same text; 20 and "20" agree, "20 A" and 20 don't. */
function same(x: string | number | boolean | null, y: string | number | boolean | null): boolean {
  if (x === null || y === null) return x === y;
  return String(x) === String(y);
}

function cell(row: RegisterRow, column: string): RegisterCell {
  return Object.prototype.hasOwnProperty.call(row, column) ? row[column] : undefined;
}

function keyOf(row: RegisterRow, keys: readonly string[]): string | null {
  const parts: string[] = [];
  for (const k of keys) {
    const v = written(cell(row, k));
    if (v === null) return null;
    parts.push(keys.length === 1 ? String(v) : String(v).replace(/\\/g, "\\\\").replace(/\//g, "\\/"));
  }
  return parts.join(" / ");
}

function index(rows: readonly RegisterRow[], keys: readonly string[]): { byKey: Map<string, RegisterRow>; duplicates: Set<string>; unkeyed: number } {
  const byKey = new Map<string, RegisterRow>();
  const dup = new Set<string>();
  let unkeyed = 0;
  for (const row of rows) {
    const k = keyOf(row, keys);
    if (k === null) unkeyed++;
    else if (byKey.has(k)) dup.add(k);
    else byKey.set(k, row);
  }
  for (const k of dup) byKey.delete(k);
  return { byKey, duplicates: dup, unkeyed };
}

function columns(rows: readonly RegisterRow[]): Set<string> {
  const out = new Set<string>();
  for (const row of rows) for (const k of Object.keys(row)) out.add(k);
  return out;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function compareRegisters(spec: CompareRegistersSpec): RegisterComparison {
  for (const label of ["a", "b"] as const) {
    const side = spec?.[label];
    if (!side || !isReadonlyArray(side.rows)) throw new TypeError("Each register needs an array of rows.");
    if (side.name !== undefined && typeof side.name !== "string") throw new TypeError("A register name must be text.");
    for (const [i, row] of side.rows.entries()) {
      if (!row || typeof row !== "object" || Array.isArray(row)) throw new TypeError(`Register ${label} row ${i + 1} must be a record.`);
      for (const [field, value] of Object.entries(row)) {
        if (value == null || typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) continue;
        throw new TypeError(`Register ${label} row ${i + 1}, ${field} must be text, a finite number, a boolean or blank.`);
      }
    }
  }
  const keys = typeof spec.key === "string" ? [spec.key] : isReadonlyArray(spec.key) ? [...spec.key] : [];
  if (keys.length === 0 || keys.some((k) => typeof k !== "string" || k.trim() === "")) throw new TypeError("A comparison needs key columns that name a row in both registers.");
  const a = index(spec.a.rows, keys);
  const b = index(spec.b.rows, keys);
  let fields: string[];
  if (spec.fields !== undefined) {
    if (!isReadonlyArray(spec.fields) || [...spec.fields].some((f) => typeof f !== "string" || !f.trim() || keys.includes(f))) {
      throw new TypeError("Compare non-key columns in fields.");
    }
    fields = [...new Set(spec.fields)];
  } else {
    const inB = columns(spec.b.rows);
    fields = [...columns(spec.a.rows)].filter((c) => inB.has(c) && !keys.includes(c)).sort();
  }
  const agree: string[] = [];
  const differ: string[] = [];
  const differences: RegisterDifference[] = [];
  const onlyA: string[] = [];
  for (const [k, rowA] of [...a.byKey].sort(([x], [y]) => x < y ? -1 : x > y ? 1 : 0)) {
    const rowB = b.byKey.get(k);
    if (rowB === undefined) {
      if (!b.duplicates.has(k)) onlyA.push(k);
      continue;
    }
    let differs = false;
    if (fields.length === 0 || !fields.some((f) => Object.hasOwn(rowA, f) || Object.hasOwn(rowB, f))) {
      throw new TypeError("No comparable cells for " + k + ". Supply a non-key column from the registers.");
    }
    for (const f of fields) {
      const x = written(cell(rowA, f));
      const y = written(cell(rowB, f));
      if (!same(x, y)) {
        differs = true;
        differences.push({ key: k, field: f, a: x, b: y });
      }
    }
    (differs ? differ : agree).push(k);
  }
  const onlyB = [...b.byKey.keys()].filter((k) => !a.byKey.has(k) && !a.duplicates.has(k)).sort();
  const nameA = spec.a.name?.trim() || "a";
  const nameB = spec.b.name?.trim() || "b";
  const parts = [`${agree.length} agree`, `${differ.length} differ`, `${onlyA.length} only in ${nameA}`, `${onlyB.length} only in ${nameB}`];
  const dupCount = a.duplicates.size + b.duplicates.size;
  if (dupCount > 0) parts.push(`${plural(dupCount, "key")} repeated in one register, not joined`);
  const unkeyed = a.unkeyed + b.unkeyed;
  if (unkeyed > 0) parts.push(`${plural(unkeyed, "row")} with no ${keys.join(" / ")}, not joined`);
  const summary = `${nameA} against ${nameB} by ${keys.join(" / ")}: ${parts.join(", ")}.${differ.length + onlyA.length + onlyB.length + dupCount + unkeyed > 0 ? " Check each against the sheet: neither register is the authority." : ""}`;
  return { agree, differ, differences, onlyA, onlyB, duplicatesA: [...a.duplicates].sort(), duplicatesB: [...b.duplicates].sort(), unkeyedA: a.unkeyed, unkeyedB: b.unkeyed, fields, summary };
}
