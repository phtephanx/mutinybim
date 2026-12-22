import type { FilterOp, ScheduleFilter, ScheduleListFilter } from "./contracts";

/** What a condition compares with: nothing, one value, or a list of them. */
type FilterTakes = "none" | "one" | "many";

/** The filter conditions in the words people read, in menu order. */
export const FILTER_OPS: readonly { readonly value: FilterOp; readonly label: string; readonly takes: FilterTakes }[] = [
  { value: "equals", label: "is", takes: "one" },
  { value: "not_equals", label: "is not", takes: "one" },
  { value: "in", label: "is one of", takes: "many" },
  { value: "not_in", label: "is not one of", takes: "many" },
  { value: "contains", label: "contains", takes: "one" },
  { value: "greater_than", label: "is more than", takes: "one" },
  { value: "less_than", label: "is less than", takes: "one" },
  { value: "present", label: "has a value", takes: "none" },
  { value: "absent", label: "is empty", takes: "none" },
];

export function isListFilter(filter: ScheduleFilter): filter is ScheduleListFilter {
  return filter.op === "in" || filter.op === "not_in";
}

/** The same filter under another condition, keeping what was typed: one value starts a list, a list gives its first value. */
export function withFilterOp(filter: ScheduleFilter, op: FilterOp): ScheduleFilter {
  const { path } = filter;
  if (op === "in" || op === "not_in") return { path, op, value: isListFilter(filter) ? filter.value : filter.value?.trim() ? [filter.value] : [] };
  const value = isListFilter(filter) ? filter.value.find((v) => v.trim() !== "") : filter.value;
  return value === undefined ? { path, op } : { path, op, value };
}

/** A list filter without blank lines, stray spaces or repeats; any other filter unchanged. */
export function tidyFilter(filter: ScheduleFilter): ScheduleFilter {
  return isListFilter(filter) ? { ...filter, value: [...new Set(filter.value.map((v) => v.trim()).filter((v) => v !== ""))] } : filter;
}

/** "is one of B-01, B-02": a filter as a sentence after its field's name. */
export function filterWords(filter: ScheduleFilter): string {
  const label = FILTER_OPS.find((o) => o.value === filter.op)?.label ?? filter.op.replace(/_/g, " ");
  const value = isListFilter(filter) ? filter.value.map((v) => v.includes(",") ? JSON.stringify(v) : v).join(", ") : (filter.value ?? "");
  return value ? `${label} ${value}` : label;
}
