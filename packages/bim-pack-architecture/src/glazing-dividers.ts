import { FRAME_FACE_MM } from "./opening-dimensions";
import { lengthText, type UnitSystem } from "@permitzip/bim-kernel";

/** Centres within the clear glazing, measured up from the bottom and along the wall from its start. */
export interface GlazingDividers {
  readonly horizontal?: readonly number[];
  readonly vertical?: readonly number[];
}


export const STILE_MM = 60;
export const BOTTOM_RAIL_MM = 120;
export const DIVIDER_MM = 30;
export const MIN_PANE_MM = 20;
const MAX_PER_AXIS = 5; // Bound the grid to at most 36 panes per leaf.

function positions(axis: string, input: readonly number[] | undefined, span: number, units?: UnitSystem): readonly number[] {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > MAX_PER_AXIS) {
    throw new Error(`Use a list of up to ${MAX_PER_AXIS} ${axis} divider positions.`);
  }
  // Multiplying fractions by a span can round a pane just below the exact limit.
  const minimum = MIN_PANE_MM - 1e-6;
  let start = 0;
  for (const fraction of input) {
    if (!Number.isFinite(fraction) || fraction <= 0 || fraction >= 1) {
      throw new Error(`Enter ${axis} divider positions as fractions between 0 and 1, such as 0.5.`);
    }
    const centre = span * fraction;
    if (centre - DIVIDER_MM / 2 - start < minimum || span - centre - DIVIDER_MM / 2 < minimum) {
      throw new Error(`Order the ${axis} dividers from low to high and leave at least ${lengthText(MIN_PANE_MM, units, { round: "up" })} of glass beside each ${lengthText(DIVIDER_MM, units)} divider.`);
    }
    start = centre + DIVIDER_MM / 2;
  }
  return input;
}

function checked(layout: GlazingDividers, widthMm: number, heightMm: number, units?: UnitSystem): GlazingDividers {
  if (!layout || typeof layout !== "object" || Array.isArray(layout)
    || Object.keys(layout).some(key => key !== "horizontal" && key !== "vertical")) {
    throw new Error("Use horizontal or vertical lists of glazing divider positions.");
  }
  const width = widthMm - 2 * (FRAME_FACE_MM + STILE_MM);
  const height = heightMm - FRAME_FACE_MM - STILE_MM - BOTTOM_RAIL_MM;
  const horizontal = positions("horizontal", layout.horizontal, height, units);
  const vertical = positions("vertical", layout.vertical, width, units);
  if ((horizontal.length || vertical.length)
    && (!Number.isFinite(width) || !Number.isFinite(height) || Math.min(width, height) < MIN_PANE_MM)) {
    throw new Error("Enlarge the door to fit a divided glass pane inside its frame.");
  }
  return { ...(horizontal.length ? { horizontal } : {}), ...(vertical.length ? { vertical } : {}) };
}

/** The registered text parameter and its native IFC property carry the same compact JSON. */
export function encodeGlazingDividers(layout: GlazingDividers, widthMm: number, heightMm: number, units?: UnitSystem): string {
  return JSON.stringify(checked(layout, widthMm, heightMm, units));
}

/** Recheck on read. Imported data and a later resize must never produce overlapping or inverted solids. */
export function readGlazingDividers(value: unknown, widthMm: number, heightMm: number): GlazingDividers | null {
  if (typeof value !== "string" || value.length > 400) return null;
  try {
    return checked(JSON.parse(value), widthMm, heightMm);
  } catch {
    return null;
  }
}
