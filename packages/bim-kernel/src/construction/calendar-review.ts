import { isReadonlyArray } from "../is-readonly-array";
import { isoDateOf } from "../project-parameters";

/** Identifies the exact source cut and place that supplied a term, event or holiday calendar. */
export interface CalendarSource {
  readonly documentId: string;
  readonly revision: string;
  readonly locator: string;
}

/** ISO weekday number: Monday = 1, Sunday = 7. */
export type CalendarWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface BusinessCalendar {
  readonly source: CalendarSource;
  /** Inclusive dates for which the declared holiday list is complete. */
  readonly from: string;
  readonly through: string;
  readonly nonworkingWeekdays: readonly CalendarWeekday[];
  readonly holidays: readonly string[];
}

export type CalendarAnchor =
  | { readonly kind: "date"; readonly date: string }
  | { readonly kind: "event"; readonly eventId: string };

export type CalendarTermRule =
  | { readonly kind: "fixed"; readonly date: string }
  | { readonly kind: "calendar-days"; readonly from: CalendarAnchor; readonly days: number }
  | { readonly kind: "business-days"; readonly from: CalendarAnchor; readonly days: number; readonly calendar: BusinessCalendar }
  | { readonly kind: "event"; readonly eventId: string }
  | { readonly kind: "estimate"; readonly earliest: string; readonly latest: string };

export interface AudienceCalendarTerm {
  readonly id: string;
  /** Exact receiving scope. There is no implicit inheritance or all-audiences entry. */
  readonly audience: string;
  readonly label: string;
  readonly terms: { readonly agreementId: string; readonly wording: string };
  readonly source: CalendarSource;
  readonly rule: CalendarTermRule;
}

/** A reported event occurrence, already scoped for this receiving audience. */
export interface AudienceCalendarEvent {
  readonly id: string;
  readonly audience: string;
  readonly date: string;
  readonly source: CalendarSource;
}

export interface AudienceCalendarInput {
  readonly audience: string;
  readonly terms: readonly AudienceCalendarTerm[];
  readonly events?: readonly AudienceCalendarEvent[];
}

export type CalendarTermOutcome =
  | { readonly status: "fixed" | "resolved"; readonly date: string }
  | { readonly status: "pending-event"; readonly eventId: string }
  | { readonly status: "outside-calendar" }
  | { readonly status: "estimated"; readonly earliest: string; readonly latest: string };

export type ReviewedCalendarTerm = Pick<AudienceCalendarTerm, "id" | "label" | "terms" | "source" | "rule"> & {
  readonly outcome: CalendarTermOutcome;
  /** Present only when this audience received the event used to determine the date. */
  readonly eventSource?: CalendarSource;
};

export interface AudienceCalendarReview {
  readonly audience: string;
  readonly dates: readonly ReviewedCalendarTerm[];
}

const DAY_MS = 86_400_000;
const MAX_OFFSET_DAYS = 3660;

function required(value: string, field: string): string {
  if (typeof value !== "string" || !value.trim() || value !== value.trim()) {
    throw new Error(`Enter a non-empty ${field} without extra spaces.`);
  }
  return value;
}

function readableText(value: string, field: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`Enter ${field}.`);
  return value;
}

function sourceOf(source: CalendarSource): CalendarSource {
  return {
    documentId: required(source?.documentId, "source document ID"),
    revision: required(source?.revision, "source revision"),
    locator: readableText(source?.locator, "a source location"),
  };
}

function dayOf(date: string): number {
  if (typeof date !== "string" || isoDateOf(date) !== date) {
    throw new Error("Enter a real date as YYYY-MM-DD.");
  }
  return Date.parse(date) / DAY_MS;
}

function dateOf(day: number): string {
  const date = new Date(day * DAY_MS).toISOString().slice(0, 10);
  if (isoDateOf(date) !== date) throw new Error("The date offset is outside the supported calendar years.");
  return date;
}

function relativeDays(days: number): number {
  if (!Number.isSafeInteger(days) || Math.abs(days) > MAX_OFFSET_DAYS) {
    throw new Error(`Enter a whole day offset between -${MAX_OFFSET_DAYS} and ${MAX_OFFSET_DAYS}.`);
  }
  return days;
}

function calendarOf(input: BusinessCalendar): BusinessCalendar {
  if (!input || typeof input !== "object") throw new Error("Supply an explicit calendar for business days.");
  const from = dayOf(input.from);
  const through = dayOf(input.through);
  if (from > through) throw new Error("The business calendar ends before it starts.");
  if (!isReadonlyArray(input.nonworkingWeekdays) || !isReadonlyArray(input.holidays)) {
    throw new Error("Supply the calendar's nonworking weekdays and holidays, even if neither list has entries.");
  }
  const nonworkingWeekdays = [...new Set(input.nonworkingWeekdays)].sort((a, b) => a - b);
  if (nonworkingWeekdays.some((day) => !Number.isInteger(day) || day < 1 || day > 7) || nonworkingWeekdays.length === 7) {
    throw new Error("Use ISO weekday numbers 1 to 7, and leave at least one weekday open.");
  }
  const holidays = [...new Set(input.holidays)].sort();
  for (const date of holidays) {
    const day = dayOf(date);
    if (day < from || day > through) throw new Error("A holiday falls outside this business calendar's declared years or dates.");
  }
  return { source: sourceOf(input.source), from: input.from, through: input.through, nonworkingWeekdays, holidays };
}

function businessDate(start: number, days: number, calendar: BusinessCalendar): number | undefined {
  const from = dayOf(calendar.from);
  const through = dayOf(calendar.through);
  const weekdays = new Set<number>(calendar.nonworkingWeekdays);
  const holidays = new Set(calendar.holidays.map(dayOf));
  if (start < from || start > through) return undefined;
  let at = start;
  let remaining = Math.abs(days);
  while (remaining > 0) {
    at += Math.sign(days);
    if (at < from || at > through) return undefined;
    // The epoch is Thursday (ISO 4). Handle dates preceding it without negative weekdays.
    const weekday = ((at + 3) % 7 + 7) % 7 + 1;
    if (!weekdays.has(weekday) && !holidays.has(at)) remaining--;
  }
  return at;
}

function reviewTerm(term: AudienceCalendarTerm, events: ReadonlyMap<string, AudienceCalendarEvent>): ReviewedCalendarTerm {
  const summary = {
    id: required(term.id, "date ID"),
    label: readableText(term.label, "a date label"),
    terms: { agreementId: required(term.terms?.agreementId, "agreement ID"), wording: readableText(term.terms?.wording, "the terms") },
    source: sourceOf(term.source),
  };
  const rule = term.rule;
  switch (rule?.kind) {
    case "fixed":
      dayOf(rule.date);
      return { ...summary, rule: { kind: rule.kind, date: rule.date }, outcome: { status: "fixed", date: rule.date } };
    case "estimate": {
      if (dayOf(rule.earliest) > dayOf(rule.latest)) throw new Error("An estimated window ends before it starts.");
      const { earliest, latest } = rule;
      return { ...summary, rule: { kind: rule.kind, earliest, latest }, outcome: { status: "estimated", earliest, latest } };
    }
    case "event": {
      const eventId = required(rule.eventId, "event ID");
      const event = events.get(eventId);
      return {
        ...summary, rule: { kind: rule.kind, eventId },
        ...(event ? { eventSource: event.source } : {}),
        outcome: event ? { status: "resolved", date: event.date } : { status: "pending-event", eventId },
      };
    }
    case "calendar-days":
    case "business-days": {
      const days = relativeDays(rule.days);
      const anchor = rule.from;
      if (anchor?.kind !== "date" && anchor?.kind !== "event") throw new Error("Choose a fixed date or a named event for the offset.");
      const calendar = rule.kind === "business-days" ? calendarOf(rule.calendar) : undefined;
      const from: CalendarAnchor = anchor.kind === "date"
        ? { kind: "date", date: anchor.date }
        : { kind: "event", eventId: required(anchor.eventId, "event ID") };
      const reviewedRule: CalendarTermRule = calendar ? { kind: "business-days", from, days, calendar } : { kind: "calendar-days", from, days };
      const event = from.kind === "event" ? events.get(from.eventId) : undefined;
      if (from.kind === "event" && !event) {
        return { ...summary, rule: reviewedRule, outcome: { status: "pending-event", eventId: from.eventId } };
      }
      const start = dayOf(from.kind === "date" ? from.date : event!.date);
      const day = calendar ? businessDate(start, days, calendar) : start + days;
      return {
        ...summary, rule: reviewedRule,
        ...(event ? { eventSource: event.source } : {}),
        outcome: day === undefined ? { status: "outside-calendar" } : { status: "resolved", date: dateOf(day) },
      };
    }
    default:
      throw new Error("Choose a fixed date, an explicit day offset, an event or an estimated window.");
  }
}

/**
 * Project only the terms and event records explicitly given to the receiving
 * audience; missing and out-of-scope events both read as pending. The anchor
 * is day zero in either direction. A zero offset does not move it to a
 * working day. This is report shaping, not an access-control decision.
 */
export function reviewAudienceDates(input: AudienceCalendarInput): AudienceCalendarReview {
  const audience = required(input.audience, "receiving audience ID");
  const events = new Map<string, AudienceCalendarEvent>();
  for (const event of input.events ?? []) {
    if (event.audience !== audience) continue;
    const id = required(event.id, "event ID");
    if (events.has(id)) throw new Error("This audience has more than one occurrence for an event; choose the source occurrence.");
    dayOf(event.date);
    events.set(id, { id, audience, date: event.date, source: sourceOf(event.source) });
  }
  const ids = new Set<string>();
  const dates: ReviewedCalendarTerm[] = [];
  for (const term of input.terms) {
    if (term.audience !== audience) continue;
    const result = reviewTerm(term, events);
    if (ids.has(result.id)) throw new Error("This audience has two terms with the same date ID; give each term its own ID.");
    ids.add(result.id);
    dates.push(result);
  }
  return { audience, dates };
}
