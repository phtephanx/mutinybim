import { elementTypeValue, OPENING_SILL_KEY, starterElementType, type BimElement } from "@permitzip/bim-kernel";

/** Nominal dimensions in mm for both the drawn and solid leaves. */
export const FRAME_FACE_MM = 50;
export const LEAF_MM = 45;
export const LEAF_GAP_MM = 3;

/** Both the solid tracks and their dashed plan centre lines stand just outside the door. */
export const SECTIONAL_TRACK_WIDTH_MM = 50;

export function sectionalBackroomMm(el: BimElement, elements: Readonly<Record<string, BimElement>>): number {
  const depth = elementTypeValue(elements, el, "architecture.keep_out_backroom_mm");
  return typeof depth === "number" && Number.isFinite(depth) && depth > 0 ? depth : 2200;
}

/** Author a floor-level passage only when the type supplies no sill.
 * Existing records keep the kernel's original sill and replay semantics. */
export function newCasedOpeningValues(elements: Readonly<Record<string, BimElement>>, typeId?: string): Record<string, number> | undefined {
  if (typeId) {
    const type = elements[typeId];
    const values = type?.kind === "element_type" ? type.values : starterElementType(typeId)?.values;
    if (values?.[OPENING_SILL_KEY] !== undefined) return undefined;
  }
  return { [OPENING_SILL_KEY]: 0 };
}
