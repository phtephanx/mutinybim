import { z } from "zod";

/**
 * Shared trade-neutral operating schedules (hourly, day-type, and seasonal
 * profiles). Consumed across simulation engines, demand diversity rollups,
 * equipment availability, and firm library templates.
 */

export const SCHEDULE_VALUE_TYPES = [
  "fraction",
  "temperature",
  "on_off",
  "control_type",
  "activity_level",
  "number",
] as const;
export type ScheduleValueType = (typeof SCHEDULE_VALUE_TYPES)[number];

export const SCHEDULE_DAY_TYPES = [
  "weekday",
  "saturday",
  "sunday",
  "holiday",
  "summer_design_day",
  "winter_design_day",
  "all_days",
  "all_other_days",
] as const;
export type ScheduleDayType = (typeof SCHEDULE_DAY_TYPES)[number];

export const schedulePeriodSchema = z
  .object({
    /** End hour in `(0, 24]` (e.g. `8` means up to 08:00; `24` means up to 24:00). */
    untilHour: z.number().int().min(0).max(24),
    /** Optional end minute in `[0, 59]`; must be `0` when `untilHour === 24`. */
    untilMinute: z.number().int().min(0).max(59).optional(),
    value: z.number().finite(),
  })
  .strict();

export type SchedulePeriod = z.infer<typeof schedulePeriodSchema>;

export const operatingScheduleRuleSchema = z
  .object({
    /** Inclusive end month `[1..12]` of this seasonal block (default `12`). */
    throughMonth: z.number().int().min(1).max(12).optional(),
    /** Inclusive end day `[1..31]` of this seasonal block (default `31`). */
    throughDay: z.number().int().min(1).max(31).optional(),
    dayTypes: z.array(z.enum(SCHEDULE_DAY_TYPES)).min(1).max(8),
    /** Explicit time-step periods sorted ascending and ending at 24:00. */
    periods: z.array(schedulePeriodSchema).min(1).max(96).optional(),
    /** Shorthand 24-element hourly array where index `h` covers `[h:00, (h+1):00)`. */
    hourly: z.array(z.number().finite()).length(24).optional(),
  })
  .strict();

export type OperatingScheduleRule = z.infer<typeof operatingScheduleRuleSchema>;

export const operatingScheduleSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    name: z.string().trim().min(1).max(160),
    valueType: z.enum(SCHEDULE_VALUE_TYPES),
    unit: z.string().trim().min(1).max(32).optional(),
    description: z.string().trim().max(400).optional(),
    /** Optional inclusive bounds enforced on rule values (defaults to `[0, 1]` for `fraction` and `on_off`). */
    minValue: z.number().finite().optional(),
    maxValue: z.number().finite().optional(),
    rules: z.array(operatingScheduleRuleSchema).min(1).max(64),
  })
  .strict();

export type OperatingSchedule = z.infer<typeof operatingScheduleSchema>;

function periodMinutes(p: SchedulePeriod): number {
  return p.untilHour * 60 + (p.untilMinute ?? 0);
}

/** Expands a rule's `periods` or 24-hour `hourly` shorthand into canonical sorted `SchedulePeriod[]`. */
export function resolveRulePeriods(rule: OperatingScheduleRule): readonly SchedulePeriod[] {
  if (rule.periods && rule.periods.length > 0) return rule.periods;
  if (rule.hourly && rule.hourly.length === 24) {
    const out: SchedulePeriod[] = [];
    for (let h = 0; h < 24; h += 1) {
      const val = rule.hourly[h]!;
      if (out.length > 0 && out[out.length - 1]!.value === val) {
        out[out.length - 1] = { untilHour: h + 1, untilMinute: 0, value: val };
      } else {
        out.push({ untilHour: h + 1, untilMinute: 0, value: val });
      }
    }
    return out;
  }
  return [];
}

function monthDayKey(month: number, day: number): number {
  return month * 100 + day;
}

/** Resolve the day once for callers working with a whole profile, including minute boundaries. */
export function operatingSchedulePeriods(
  schedule: OperatingSchedule,
  dayType: ScheduleDayType,
  monthDay: { readonly month: number; readonly day: number },
): readonly SchedulePeriod[] {
  const targetMd = monthDayKey(monthDay.month, monthDay.day);

  // Filter rules whose seasonal `throughMonth/throughDay` covers targetMd, taking the earliest matching seasonal block.
  const seasonalMatches = schedule.rules.filter(
    (r) => monthDayKey(r.throughMonth ?? 12, r.throughDay ?? 31) >= targetMd,
  );
  if (seasonalMatches.length === 0) return [];
  const earliestThrough = Math.min(
    ...seasonalMatches.map((r) => monthDayKey(r.throughMonth ?? 12, r.throughDay ?? 31)),
  );
  const blockRules = seasonalMatches.filter(
    (r) => monthDayKey(r.throughMonth ?? 12, r.throughDay ?? 31) === earliestThrough,
  );

  const matchRule =
    blockRules.find((r) => r.dayTypes.includes(dayType)) ??
    blockRules.find((r) => r.dayTypes.includes("all_days")) ??
    blockRules.find((r) => r.dayTypes.includes("all_other_days"));
  return matchRule ? resolveRulePeriods(matchRule) : [];
}

/** Mean value in each clock hour. A half-hour shift contributes half its
 * value, even when it starts and stops between two hourly observations. */
export function hourlyScheduleMeans(periods: readonly SchedulePeriod[]): readonly number[] {
  if (!periods.length) return [];
  const means = Array<number>(24).fill(0);
  let start = 0;
  for (const [index, period] of periods.entries()) {
    const end = index === periods.length - 1 ? 1440 : Math.min(1440, periodMinutes(period));
    while (start < end) {
      const hour = Math.floor(start / 60);
      const next = Math.min(end, (hour + 1) * 60);
      means[hour] = (means[hour] ?? 0) + period.value * ((next - start) / 60);
      start = next;
    }
  }
  return means;
}

/**
 * Evaluates an `OperatingSchedule` at a given `dayType`, fractional `hourOfDay`
 * in `[0, 24)`, and optional `{ month, day }` (defaults to `{ month: 7, day: 21 }`).
 */
export function evaluateOperatingSchedule(
  schedule: OperatingSchedule,
  dayType: ScheduleDayType,
  hourOfDay: number,
  monthDay: { readonly month: number; readonly day: number } = { month: 7, day: 21 },
): number | null {
  if (!Number.isFinite(hourOfDay) || hourOfDay < 0 || hourOfDay > 24) return null;
  const minuteOfDay = hourOfDay === 24 ? 24 * 60 : Math.floor(hourOfDay * 60);
  const periods = operatingSchedulePeriods(schedule, dayType, monthDay);
  if (periods.length === 0) return null;
  for (const p of periods) {
    const endMin = periodMinutes(p);
    if (minuteOfDay < endMin || (minuteOfDay === 24 * 60 && endMin === 24 * 60)) {
      return p.value;
    }
  }
  return periods[periods.length - 1]!.value;
}

/** Validates an `OperatingSchedule` for missing periods, non-monotonic times, and value bounds. */
export function operatingScheduleIssues(schedule: OperatingSchedule): string[] {
  const issues: string[] = [];
  const defaultMin = schedule.valueType === "fraction" || schedule.valueType === "on_off" ? 0 : undefined;
  const defaultMax = schedule.valueType === "fraction" || schedule.valueType === "on_off" ? 1 : undefined;
  const minVal = schedule.minValue ?? defaultMin;
  const maxVal = schedule.maxValue ?? defaultMax;
  if (minVal !== undefined && maxVal !== undefined && minVal > maxVal) {
    issues.push("minValue cannot exceed maxValue.");
  }

  for (const [idx, rule] of schedule.rules.entries()) {
    if (!rule.periods && !rule.hourly) {
      issues.push(`Rule ${idx + 1} must specify either periods or a 24-element hourly array.`);
      continue;
    }
    if (rule.periods && rule.hourly) {
      issues.push(`Rule ${idx + 1} must specify periods or hourly, not both.`);
    }
    const periods = resolveRulePeriods(rule);
    let prevMin = 0;
    for (const [pIdx, p] of periods.entries()) {
      if (p.untilHour === 24 && (p.untilMinute ?? 0) !== 0) {
        issues.push(`Rule ${idx + 1} period ${pIdx + 1}: minute must be 0 when untilHour is 24.`);
      }
      const mins = periodMinutes(p);
      if (mins <= prevMin) {
        issues.push(`Rule ${idx + 1} period ${pIdx + 1}: times must strictly increase.`);
      }
      prevMin = mins;
      if (minVal !== undefined && p.value < minVal) {
        issues.push(`Rule ${idx + 1} period ${pIdx + 1}: value ${p.value} is below minimum ${minVal}.`);
      }
      if (maxVal !== undefined && p.value > maxVal) {
        issues.push(`Rule ${idx + 1} period ${pIdx + 1}: value ${p.value} exceeds maximum ${maxVal}.`);
      }
      if (schedule.valueType === "on_off" && p.value !== 0 && p.value !== 1) {
        issues.push(`Rule ${idx + 1} period ${pIdx + 1}: on_off schedule values must be 0 or 1.`);
      }
    }
    if (periods.length > 0 && prevMin !== 24 * 60) {
      issues.push(`Rule ${idx + 1} must end at 24:00 (ends at ${Math.floor(prevMin / 60)}:${String(prevMin % 60).padStart(2, "0")}).`);
    }
  }
  return issues;
}
