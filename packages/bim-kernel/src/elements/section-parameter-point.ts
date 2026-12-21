import { defineExtensionPoint } from "../packs/contract";
import { activePackSet } from "../packs/scope";
import type { PackSet } from "../packs/set";
import type { ParamValue } from "../types";

/**
 * Section parameters (contract 1.14.0, `kernel.section_parameter` v1).
 *
 * A pack parameter that names the cross-section a column or beam is drawn
 * with (`struct.section`). When `set_element_values` gives a column or beam a
 * new value for it, the kernel asks the row what that section is and redraws
 * the member from the answer in the same edit: a column's plan size, a beam's
 * width, depth and section name. The member keeps its id, placement, mark,
 * phase and stage, and the value and the drawn member can't disagree. Words
 * from the row refuse the value (a section the catalogue lacks, or one this
 * member or its class can't take). A cleared value leaves the member drawn
 * as it is. Element types are not redrawn: a type's value is read through.
 *
 * Code only (a function the kernel calls), so a data add-on can't contribute one.
 */

/** The member a section is being set on, as it will be stored. */
export interface SectionParameterInput {
  readonly kind: "column" | "beam";
  readonly classId: string | undefined;
  /** The value being set (never null: a clear is not asked). */
  readonly value: ParamValue;
  /** The member's values after the edit (its other values, a double tee's flange width). */
  readonly values: Readonly<Record<string, ParamValue>>;
  /** The member in words, for a refusal ("column C1"). */
  readonly name: string;
}

/** What the member is drawn as with that section. */
export interface SectionParameterResult {
  /** The section's designation as stored ("PC24X36"). */
  readonly name: string;
  /** Overall width across the member (a column: across its x), mm. */
  readonly widthMm: number;
  /** Overall depth (a column: across its y), mm. */
  readonly depthMm: number;
}

export interface SectionParameterRow {
  /** The pack parameter (`<pack>.<name>`) that names the section. One row per key. */
  readonly key: string;
  readonly label: string;
  /** The section the value names, or a refusal in words that lists what the member can take. */
  readonly resolve: (input: SectionParameterInput) => SectionParameterResult | string;
}

export const SECTION_PARAMETER_POINT = defineExtensionPoint<SectionParameterRow>({
  id: "kernel.section_parameter",
  version: 1,
  label: "Section parameters",
  idOf: (row) => row.key,
});

/** Problems with section parameter rows (pack conformance), in words. */
export function sectionParameterRowProblems(rows: readonly SectionParameterRow[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.key)) out.push(`section parameter ${row.key} is declared twice`);
    seen.add(row.key);
    if (row.label.trim().length === 0) out.push(`section parameter ${row.key} has no label`);
    if (typeof row.resolve !== "function") out.push(`section parameter ${row.key}: resolve must be a function`);
  }
  return out;
}

const tables = new WeakMap<PackSet, ReadonlyMap<string, SectionParameterRow>>();

/** The row for a parameter key in the active pack set, if a pack declares one. */
export function sectionParameterFor(key: string, set: PackSet = activePackSet()): SectionParameterRow | undefined {
  let table = tables.get(set);
  if (!table) {
    table = new Map(set.items(SECTION_PARAMETER_POINT).map((r) => [r.key, r] as const));
    tables.set(set, table);
  }
  return table.get(key);
}
