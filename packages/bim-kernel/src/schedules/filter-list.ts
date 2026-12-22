import { z } from "zod";
import type { ScheduleFilter, ScheduleListFilter } from "./definition";
import type { CellValue } from "./engine/types";

/** Older peers only understand a single text value per filter. */
export const SCHEDULES_LIST_FILTERS_FEATURE = "schedules:list_filters";

export function isListFilter(filter: ScheduleFilter): filter is ScheduleListFilter {
  return filter.op === "in" || filter.op === "not_in";
}

// Scripts can open a definition directly, bypassing the view command.
export const singleFilterValue = z.string({ error: 'This filter condition takes one value. To match several, use "in" or "not_in" with a list' }).max(120).optional();
export const listFilterValues = z
  .array(z.string().trim().min(1, "A filter's list can't hold a blank value. Use \"present\" or \"absent\" to filter on blanks").max(120), {
    error: 'The "in" and "not_in" filter conditions take a list of values, such as ["B-01", "B-02"]',
  })
  .min(1, 'The "in" and "not_in" filter conditions need at least one value')
  .max(100, "A filter can hold at most 100 values")
  .readonly();

export function filterValueProblem(filter: ScheduleFilter): string | null {
  const result = (isListFilter(filter) ? listFilterValues : singleFilterValue).safeParse(filter.value);
  return result.success ? null : result.error.issues[0]?.message ?? "Check this filter's value.";
}

function sameNumber(value: number, target: number): boolean {
  return Math.abs(value - target) <= 1e-9 * Math.max(1, Math.abs(target));
}

const COLLATOR = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
export type CellPredicate = (cell: CellValue) => boolean;

/**
 * Both model and static rows use the same comparisons. Convert numeric choices
 * to storage units once, never for each row. A text cell keeps leading zeroes.
 */
export function compileScheduleFilter(
  filter: ScheduleFilter,
  text: (cell: CellValue) => string,
  toStored: ((value: number) => number) | null,
): CellPredicate {
  if (filter.op === "present") return (cell) => cell !== null && cell !== "";
  if (filter.op === "absent") return (cell) => cell === null || cell === "";
  if (isListFilter(filter)) {
    const include = filter.op === "in";
    const texts = new Set(filter.value.map((v) => v.trim().toLowerCase()));
    const numbers: number[] = [];
    const words = new Set<string>();
    for (const choice of texts) {
      const n = Number(choice);
      if (toStored && Number.isFinite(n)) numbers.push(toStored(n));
      else words.add(choice);
    }
    return (cell) => {
      if (cell === null || cell === "") return !include;
      if (typeof cell !== "number" || !toStored) return texts.has(text(cell).toLowerCase()) === include;
      for (const target of numbers) if (sameNumber(cell, target)) return include;
      return (words.size > 0 && words.has(text(cell).toLowerCase())) === include;
    };
  }
  const { op } = filter;
  const want = (filter.value ?? "").trim();
  const word = want.toLowerCase();
  const n = Number(want);
  const target = toStored && Number.isFinite(n) && op !== "contains" ? toStored(n) : null;
  return (cell) => {
    if (typeof cell === "number" && target !== null) {
      if (op === "greater_than") return cell > target;
      if (op === "less_than") return cell < target;
      return sameNumber(cell, target) === (op === "equals");
    }
    const shown = text(cell).toLowerCase();
    switch (op) {
      case "equals": return shown === word;
      case "not_equals": return shown !== word;
      case "contains": return shown.includes(word);
      case "greater_than": return COLLATOR.compare(shown, word) > 0;
      case "less_than": return COLLATOR.compare(shown, word) < 0;
    }
  };
}
