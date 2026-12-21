import { derivedZonesOfHost } from "./spaces/derived-zones";
import type { ModelState, Opening, Vec2 } from "./types";

/** A pack derives fixed rectangular zones using the same rule as authored spatial reservations. */
export const OPENING_KEEP_OUT_RULE = "opening.keep_out";

export function openingKeepOutZones(model: ModelState, opening: Opening) {
  return derivedZonesOfHost(model, opening, OPENING_KEEP_OUT_RULE).map(region => {
    const [a, b, c, d] = region.outline;
    if (!a || !b || !c || !d || region.outline.length !== 4) throw new Error("Expected a rectangular opening keep-out.");
    const corners: readonly [Vec2, Vec2, Vec2, Vec2] = [a, b, c, d];
    return { id: region.clearanceId, name: region.name, corners, bottomMm: region.bottomMm, topMm: region.topMm };
  });
}
