import type { HssForm, SteelFamily } from "./properties";
import { STEEL_FAMILIES } from "./properties";

/**
 * Shape designations: normalising what a drawing or a person types, and
 * reading the facts a designation carries (a double angle's spacing and
 * configuration, an HSS's form).
 */

/** "w16x26", "W16×26", " W16 X 26 " → "W16X26". Case and spacing are not part of a designation. */
export function normalizeDesignation(name: string): string {
  return name.replace(/×/g, "X").replace(/\s+/g, "").toUpperCase();
}

export function isSteelFamily(s: string): s is SteelFamily {
  return (STEEL_FAMILIES as readonly string[]).includes(s);
}

/** "1-3/8" → 1.375; "3/8" → 0.375; "2.5" → 2.5; null when the text is none of these. */
export function parseInches(text: string): number | null {
  const mixed = /^(\d+)-(\d+)\/(\d+)$/.exec(text);
  if (mixed) {
    const denominator = Number(mixed[3]);
    const value = Number(mixed[1]) + Number(mixed[2]) / denominator;
    return denominator > 0 && Number.isFinite(value) ? value : null;
  }
  const frac = /^(\d+)\/(\d+)$/.exec(text);
  if (frac) {
    const denominator = Number(frac[2]);
    const value = Number(frac[1]) / denominator;
    return denominator > 0 && Number.isFinite(value) ? value : null;
  }
  const value = /^\d+(\.\d+)?$/.test(text) ? Number(text) : Number.NaN;
  return Number.isFinite(value) ? value : null;
}

export type DoubleAngleConfiguration = "equal_legs" | "long_legs_back_to_back" | "short_legs_back_to_back";

export interface DoubleAngleDesignation {
  /** First and second leg lengths, inches, as the designation writes them. */
  readonly leg1In: number;
  readonly leg2In: number;
  readonly thicknessIn: number;
  /** Back-to-back spacing between the angles, inches; 0 when the designation states none (the angles touch). */
  readonly spacingIn: number;
  /** Whether the designation states the spacing. A label without one is the zero-spacing listing. */
  readonly spacingStated: boolean;
  readonly configuration: DoubleAngleConfiguration;
}

const LEN = String.raw`(\d+(?:\.\d+)?(?:-\d+\/\d+)?|\d+\/\d+)`;
const DOUBLE_ANGLE = new RegExp(`^2L${LEN}X${LEN}X${LEN}(?:X${LEN})?(LLBB|SLBB)?$`);
const SINGLE_ANGLE = new RegExp(`^L${LEN}X${LEN}X${LEN}$`);

export interface AngleDesignation {
  readonly family: "L" | "2L";
  /** The designation writes the longer leg first; equal legs are allowed. */
  readonly leg1: number;
  readonly leg2: number;
  readonly thickness: number;
  /** An omitted 2L spacing denotes touching angles (zero). */
  readonly spacing: number;
  readonly spacingStated: boolean;
  readonly orientation: "LLBB" | "SLBB" | null;
  readonly tokens: {
    readonly leg1: string;
    readonly leg2: string;
    readonly thickness: string;
    readonly spacing?: string;
  };
}

/** Parses an inch or millimetre L/2L label; the caller supplies the unit system. */
export function parseAngleDesignation(designation: string): AngleDesignation | null {
  const normalized = normalizeDesignation(designation);
  const isDouble = normalized.startsWith("2L");
  const match = (isDouble ? DOUBLE_ANGLE : SINGLE_ANGLE).exec(normalized);
  if (!match) return null;
  const [, leg1Text, leg2Text, thicknessText, spacingText, suffix] = match;
  const leg1 = parseInches(leg1Text ?? "");
  const leg2 = parseInches(leg2Text ?? "");
  const thickness = parseInches(thicknessText ?? "");
  const spacing = spacingText === undefined ? 0 : parseInches(spacingText);
  if (
    leg1 === null || leg2 === null || thickness === null || spacing === null ||
    leg1 <= 0 || leg2 <= 0 || thickness <= 0 || spacing < 0 || leg1 < leg2
  ) return null;

  const equalLegs = leg1 === leg2;
  if ((!isDouble && suffix !== undefined) || (isDouble && equalLegs && suffix) || (isDouble && !equalLegs && !suffix)) return null;

  return {
    family: isDouble ? "2L" : "L",
    leg1,
    leg2,
    thickness,
    spacing,
    spacingStated: spacingText !== undefined,
    orientation: suffix === "LLBB" || suffix === "SLBB" ? suffix : null,
    tokens: {
      leg1: leg1Text ?? "",
      leg2: leg2Text ?? "",
      thickness: thicknessText ?? "",
      ...(spacingText === undefined ? {} : { spacing: spacingText }),
    },
  };
}

/**
 * Reads a double-angle designation ("2L4X4X1/4X3/8", "2L8X6X1X3/4LLBB").
 * Equal legs carry no orientation suffix; unequal legs always carry LLBB
 * (long legs back to back) or SLBB (short legs back to back). Null when the
 * text is not a well-formed double-angle designation.
 */
export function parseDoubleAngle(designation: string): DoubleAngleDesignation | null {
  const parsed = parseAngleDesignation(designation);
  if (!parsed || parsed.family !== "2L") return null;
  return {
    leg1In: parsed.leg1,
    leg2In: parsed.leg2,
    thicknessIn: parsed.thickness,
    spacingIn: parsed.spacing,
    spacingStated: parsed.spacingStated,
    configuration: parsed.leg1 === parsed.leg2 ? "equal_legs" : parsed.orientation === "LLBB" ? "long_legs_back_to_back" : "short_legs_back_to_back",
  };
}

/** The form of an HSS from which dimensions it carries: an outside diameter is round; equal overall depth and width is square. */
export function hssFormOf(dims: { readonly OD?: number; readonly Ht?: number; readonly B?: number }): HssForm | null {
  if (dims.OD !== undefined) return dims.Ht === undefined && dims.B === undefined ? "round" : null;
  if (dims.Ht === undefined || dims.B === undefined) return null;
  return dims.Ht === dims.B ? "square" : "rectangular";
}
