import { roundBore } from "../placement/area-holes";
import { DEFAULT_UNIT_SYSTEM, lengthText, type UnitSystem } from "../display-units";
import { elementTypeValue } from "../elements/types";
import { lineJoinRow } from "../joins/contract";
import type { BimElement, Opening, Vec2 } from "../types";
import type { HostVoidRow } from "./contract";

/**
 * The kernel's own host void rows (`kernel.host_void` built-ins): a door,
 * window or plain opening cuts the element it sits in, with every add-on
 * off. Add-ons add theirs (a skylight in a roof).
 */

type Elements = Readonly<Record<string, BimElement>>;

/** Sill height above the host's base, mm (instance, else its type). Absent: 0 for a door, 900 for a window or anything else. */
export const OPENING_SILL_KEY = "opening.sill_mm";

/** The opening types that are a plain hole, nothing in it and no glass: light and air pass through as through air. */
export const PLAIN_OPENING_TYPES: readonly string[] = ["opening", "cased_opening"];
export const OPENING_SHAPE_KEY = "opening.shape";
const DEFAULT_SILL_MM = 900;

/** The line a host is drawn on, from its join row: any line-placed kind with joins can host an opening. */
export function hostLineOf(host: BimElement, elements: Elements): { readonly start: Vec2; readonly end: Vec2; readonly widthMm: number } | null {
  return lineJoinRow(host.kind)?.line(host, elements) ?? null;
}

type OpeningSource = { readonly kind: string; readonly openingType: string; readonly typeId?: string; readonly values?: Readonly<Record<string, unknown>> };

/** Effective sill above the host's base: instance, else type, else the door (0) or other opening (900 mm) default. */
function effectiveSillMm(el: OpeningSource, elements: Elements): number {
  const v = elementTypeValue(elements, el as BimElement, OPENING_SILL_KEY);
  if (typeof v === "number" && Number.isFinite(v) && v >= 0) return v;
  return el.openingType === "door" ? 0 : DEFAULT_SILL_MM;
}

export { effectiveSillMm as openingSillMm };

/**
 * Why an opening can't take this sill, or null: below the host's base, or
 * high enough that its head would stand above the top of the host. `what`
 * names it ("window W1"); `hostHeightMm` is null when the host has no height.
 */
export function openingSillProblem(what: string, sillMm: number, heightMm: number, hostName: string, hostHeightMm: number | null, units: UnitSystem = DEFAULT_UNIT_SYSTEM): string | null {
  if (!Number.isFinite(sillMm) || sillMm < 0) return `The ${what}'s sill height can't be below the bottom of ${hostName}; give 0 or more`;
  if (hostHeightMm !== null && sillMm + heightMm > hostHeightMm + 0.5) {
    const len = (mm: number) => lengthText(mm, units);
    return `The ${what} is ${len(heightMm)} tall, so a ${len(sillMm)} sill puts its head at ${len(sillMm + heightMm)}, above the top of ${hostName} (${len(hostHeightMm)}). Lower the sill or make the ${what} shorter`;
  }
  return null;
}

/**
 * The sill the host void will use, and why the resulting opening would not
 * fit. Always refuse an invalid explicit number. Create and sill-edit also
 * refuse newly authored non-length values; resize can read legacy values.
 */
export function openingWallFit(opening: OpeningSource, elements: Elements, options: {
  readonly what: string;
  readonly heightMm: number;
  readonly hostName: string;
  readonly hostHeightMm: number | null;
  readonly units: UnitSystem;
  readonly rejectNonLengthSill?: boolean;
}): { readonly sillMm: number; readonly problem: string | null } {
  const sillMm = effectiveSillMm(opening, elements);
  const authored = opening.values?.[OPENING_SILL_KEY];
  const { what, heightMm, hostName, hostHeightMm, units, rejectNonLengthSill } = options;
  const problem = rejectNonLengthSill && authored !== undefined && typeof authored !== "number"
    ? `The ${what}'s sill height is a length in mm`
    : openingSillProblem(what, typeof authored === "number" ? authored : sillMm, heightMm, hostName, hostHeightMm, units);
  return { sillMm, problem };
}

/**
 * How far the hole an opening cuts in its wall reaches past the opening itself, mm, on each side: toward the wall's
 * start and its end, below its bottom and above its head. A door or window is its own size; the hole around it can be
 * larger (a frame, a fitting gap, a lining the file draws). Each is 0 or more, so the hole always holds the opening;
 * absent, the hole is the opening's own size, as before. Instance values only: a type doesn't give them.
 */
export const OPENING_CUT_KEYS = {
  start: "opening.cut_start_mm",
  end: "opening.cut_end_mm",
  below: "opening.cut_below_mm",
  above: "opening.cut_above_mm",
} as const;

export type OpeningCutSide = keyof typeof OPENING_CUT_KEYS;

/** The hole's reach past the opening on each side, mm. */
export interface OpeningCut {
  readonly start: number;
  readonly end: number;
  readonly below: number;
  readonly above: number;
}

const NO_CUT: OpeningCut = { start: 0, end: 0, below: 0, above: 0 };

const CUT_SIDES = Object.keys(OPENING_CUT_KEYS) as OpeningCutSide[];

function cutMm(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;
}

export function roundOpening(el: OpeningSource, elements: Elements): boolean {
  return el.openingType === "opening" && elementTypeValue(elements, el as BimElement, OPENING_SHAPE_KEY) === "round";
}

/** Effective extensions of the cut. A round bore ignores stored rectangular extensions, including on moves. */
export function openingCutOf(el: OpeningSource, elements: Elements = {}): OpeningCut {
  const v = el.values;
  if (!v || !CUT_SIDES.some((s) => v[OPENING_CUT_KEYS[s]] !== undefined) || roundOpening(el, elements)) return NO_CUT;
  return { start: cutMm(v[OPENING_CUT_KEYS.start]), end: cutMm(v[OPENING_CUT_KEYS.end]), below: cutMm(v[OPENING_CUT_KEYS.below]), above: cutMm(v[OPENING_CUT_KEYS.above]) };
}

export function hasOpeningCut(el: OpeningSource, elements: Elements): boolean {
  const c = openingCutOf(el, elements);
  return c.start + c.end + c.below + c.above > 0;
}

/** Why these values can't be a hole's reach, or null: each given one must be a length of 0 or more (null clears it). */
export function openingCutValuesProblem(what: string, values: Readonly<Record<string, unknown>>): string | null {
  for (const side of CUT_SIDES) {
    const v = values[OPENING_CUT_KEYS[side]];
    if (v === undefined || v === null) continue;
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) {
      return `${OPENING_CUT_KEYS[side]} is how far the hole around the ${what} reaches past it ${side === "start" ? "toward the wall's start" : side === "end" ? "toward the wall's end" : side === "below" ? "below its bottom" : "above its head"}: a length in mm, 0 or more`;
    }
  }
  return null;
}

/**
 * The hole an opening cuts, in its host's elevation: `a..b` along the wall from its start, `lo..hi` above the host's
 * base. `width`, `height` and `sillMm` default to the opening's own (pass the new ones to check an edit).
 */
export function openingHoleSpan(el: Opening, elements: Elements, size: { readonly width?: number; readonly height?: number; readonly sillMm?: number; readonly offset?: number } = {}): { readonly a: number; readonly b: number; readonly lo: number; readonly hi: number } {
  const cut = openingCutOf(el, elements);
  const w = size.width ?? el.width;
  const at = size.offset ?? el.offset;
  const lo = size.sillMm ?? effectiveSillMm(el, elements);
  return { a: at - w / 2 - cut.start, b: at + w / 2 + cut.end, lo: lo - cut.below, hi: lo + (size.height ?? el.height) + cut.above };
}

/**
 * Why the hole around an opening doesn't fit its wall, or null: it can't run past either end of the wall or below
 * the wall's base. `len` is the wall's length.
 */
export function openingHoleProblem(what: string, hole: { readonly a: number; readonly b: number; readonly lo: number }, len: number, units: UnitSystem = DEFAULT_UNIT_SYSTEM): string | null {
  // Within 0.5 mm: a hole the file lines up with the wall's end comes in to the nearest 0.1 mm.
  if (hole.a < -0.5 || hole.b > len + 0.5) return `The hole around the ${what} would run past the end of its wall (${lengthText(len, units)} long); move it along the wall or make the hole smaller`;
  if (hole.lo < -0.5) return `The hole around the ${what} would reach below the bottom of its wall; lower its reach below, or raise the sill`;
  return null;
}

/** Walls, and any kind with a line join row (a curtain wall), host openings. */
export const OPENING_VOID_ROW: HostVoidRow = {
  kind: "opening",
  label: "Opening",
  hostKinds: ["wall"],
  voidOf(el, host, elements) {
    if (el.kind !== "opening" || el.hostId !== host.id || !hostLineOf(host, elements)) return null;
    const w = Math.max(0, el.width);
    const h = Math.max(0, el.height);
    if (w === 0 || h === 0) return null;
    if (roundOpening(el, elements)) {
      const sill = effectiveSillMm(el, elements);
      const profile = roundBore({ x: el.offset, y: sill + h / 2 }, Math.min(w, h));
      return { elementId: el.id, hostId: host.id, profile, role: "open" };
    }
    // The hole can reach past the opening on each side (a frame or fitting gap the file draws).
    const { a, b, lo, hi } = openingHoleSpan(el, elements);
    const profile = [{ x: a, y: lo }, { x: b, y: lo }, { x: b, y: hi }, { x: a, y: hi }];
    const filled = el.openingType === "door" || el.openingType === "window";
    return { elementId: el.id, hostId: host.id, profile, role: filled ? "fill" : "open" };
  },
};

export const KERNEL_HOST_VOID_ROWS: readonly HostVoidRow[] = [OPENING_VOID_ROW];
