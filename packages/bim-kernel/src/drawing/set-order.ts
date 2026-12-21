import { listDisciplines } from "../disciplines/registry";
import { activePackSet } from "../packs/scope";
import type { Sheet } from "../types";

/** Discipline designators in the order a set binds them (National CAD Standard order), unknown prefixes last. */
const DISCIPLINE_ORDER = ["G", "H", "V", "B", "C", "L", "S", "A", "I", "Q", "F", "FP", "P", "D", "M", "E", "T", "R", "X", "Z", "O"];

function designator(number: string): string {
  return /^[A-Za-z]+/.exec(number)?.[0]?.toUpperCase() ?? "";
}

/** One collator, built once: a comparer per comparison was most of a 30k-row sort. Digit runs compare by value, so S-9 comes before S-10. */
const NATURAL = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** Resolve aliases once per active set. A registered secondary designator binds with its first standard prefix. */
function sheetPrefixes() {
  const set = activePackSet();
  return set.memo("kernel.sheet#prefixes", () => {
    const ranks = new Map(DISCIPLINE_ORDER.map((prefix, i) => [prefix, i]));
    const owners = new Map<string, string>();
    let longest = 0;
    for (const row of listDisciplines(set)) {
      const prefixes = (row.sheetPrefixes ?? []).map((raw) => raw.trim().toUpperCase()).filter(Boolean);
      const primary = prefixes.find((prefix) => DISCIPLINE_ORDER.includes(prefix));
      const rank = primary === undefined ? undefined : ranks.get(primary);
      for (const prefix of prefixes) {
        if (owners.has(prefix)) continue;
        owners.set(prefix, row.id);
        longest = Math.max(longest, prefix.length);
        if (typeof rank === "number" && !ranks.has(prefix)) ranks.set(prefix, rank);
      }
    }
    return { ranks, owners, longest };
  });
}

/** Use the longest registered prefix for the browser heading and new sheet suggestions. */
export function suggestSheetDiscipline(number: string): string | null {
  const letters = designator(number.trim());
  const { owners, longest } = sheetPrefixes();
  for (let size = Math.min(letters.length, longest); size > 0; size--) {
    const owner = owners.get(letters.slice(0, size));
    if (owner !== undefined) return owner;
  }
  return null;
}

type Ordered = { readonly number: string; readonly id?: string; readonly sheetId?: string };
type ReportSheet = Ordered & { readonly sortOrder: number | null };

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The one order sheets are listed in, wherever a person sees a list of sheets: discipline designator in binding order
 * (G, C, S, A, ... unknown prefixes last, then alphabetically), then the number's digit runs by value (S-001, S-9, S-10,
 * S-100, S-101, S-101A, S-102), then the number as typed so `S-1` and `S-001` keep a fixed order, then the id so equal
 * numbers (an imported duplicate) never swap between renders. A sheet with no number sorts after every numbered one.
 * It reads the number only: it never renumbers, and it ignores `props.sortOrder`.
 */
export function compareSheetNumbers(a: Ordered, b: Ordered): number {
  const an = a.number.trim();
  const bn = b.number.trim();
  if ((an === "") !== (bn === "")) return an === "" ? 1 : -1;
  const da = designator(an);
  const db = designator(bn);
  if (da !== db) {
    const { ranks } = sheetPrefixes();
    return (ranks.get(da) ?? DISCIPLINE_ORDER.length) - (ranks.get(db) ?? DISCIPLINE_ORDER.length) || compareText(da, db);
  }
  return NATURAL.compare(an, bn) || compareText(an, bn) || compareText(a.id ?? a.sheetId ?? "", b.id ?? b.sheetId ?? "");
}

/** Reports honor an explicit rank first, even above 9999. Ties and unranked rows follow the printed set. */
export function compareSheetReportOrder(a: ReportSheet, b: ReportSheet): number {
  if (a.sortOrder === null && b.sortOrder !== null) return 1;
  if (a.sortOrder !== null && b.sortOrder === null) return -1;
  return (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || compareSheetNumbers(a, b);
}

/** Sheets in natural number order (a new array). The printer, the sheet browser and every sheet picker share it, so a person's sheet list is the page order. */
export function sheetsByNumber<T extends Ordered>(sheets: readonly T[]): T[] {
  return [...sheets].sort(compareSheetNumbers);
}

/** Sheets in binding order: by discipline designator, then sheet number (numerically). */
export function setOrder<T extends Pick<Sheet, "number"> & { readonly id?: string }>(sheets: readonly T[]): T[] {
  return sheetsByNumber(sheets);
}
