/**
 * Durations as people write them on ratings and schedules ("60 min", "1 h", "1-hour", "1-1/2 hr", "90-minute"),
 * read into minutes while keeping the text as written. A number with no unit is never guessed as hours or minutes:
 * it reads as `no_unit`, so "90" can't pass for 90 minutes or 90 hours.
 */

export type DurationReading =
  /** Read: the minutes, the text as written and the unit it was written in. */
  | { readonly s: "minutes"; readonly minutes: number; readonly source: string; readonly unit: "min" | "h" }
  /** A number with no unit (a bare cell or a numeric value): the number, not a duration. */
  | { readonly s: "no_unit"; readonly number: number; readonly source: string }
  /** Nothing written. */
  | { readonly s: "blank" }
  /** Text that doesn't read as a duration. */
  | { readonly s: "unreadable"; readonly source: string };

// A whole or decimal number, then an optional fraction ("1-1/2", "1 1/2", "1/2"), then an optional unit.
const DURATION = /^(?:(\d+(?:\.\d+)?|\.\d+)(?:(?:\s+|-)(\d+)\/(\d+))?|(\d+)\/(\d+))(?:\s*(?:-\s*)?(min|mins|minutes?|h|hr|hrs|hours?)\.?)?$/i;

/** One written duration in minutes, with the text kept. */
export function readDurationText(value: unknown): DurationReading {
  if (value === undefined || value === null) return { s: "blank" };
  if (typeof value === "number") return Number.isFinite(value) ? { s: "no_unit", number: value, source: String(value) } : { s: "unreadable", source: String(value) };
  // A structured cell may have no string conversion or even a field named toString.
  if (typeof value !== "string") return { s: "unreadable", source: typeof value === "object" ? "[object]" : String(value) };
  const source = value;
  const text = value.trim();
  if (text === "") return { s: "blank" };
  const m = DURATION.exec(text);
  if (!m) return { s: "unreadable", source };
  const den = Number(m[3] ?? m[5] ?? 1);
  if (!Number.isFinite(den) || den === 0 || (m[2] !== undefined && m[1]?.includes("."))) return { s: "unreadable", source };
  const number = m[4] !== undefined ? Number(m[4]) / den : Number(m[1]) + (m[2] !== undefined ? Number(m[2]) / den : 0);
  // A nonzero decimal too small to represent must not read as a zero-minute rating.
  if (!Number.isFinite(number) || (number === 0 && /[1-9]/.test(m[1] ?? ""))) return { s: "unreadable", source };
  const unit = m[6]?.toLowerCase();
  if (unit === undefined) return { s: "no_unit", number, source };
  const hours = unit.startsWith("h");
  const minutes = hours ? number * 60 : number;
  if (!Number.isFinite(minutes)) return { s: "unreadable", source };
  return { s: "minutes", minutes, source, unit: hours ? "h" : "min" };
}
