import type { BimElement, ParamValue } from "@permitzip/bim-kernel";

/**
 * Values an architecture kind reads only when a record is made (its `create.make`), per kind. Stored later with
 * `set_element_values` they would change nothing the record draws or reports, so the model would say two things
 * (idea #255 in Mike's idea bank). They are refused instead, naming the edit that does work.
 *
 * Values the record reads every time it is drawn (a stair's `architecture.risers`, a railing's style and spacing)
 * are not here: a later edit to them applies.
 */
export const CREATION_ONLY_VALUES: Readonly<Record<string, readonly string[]>> = {
  "architecture.roof": [
    "architecture.roof_form",
    "architecture.slope_rise",
    "architecture.roof_slope_rise",
    "architecture.slope_direction_deg",
    "architecture.roof_slope_direction_deg",
    "architecture.base_offset_mm",
  ],
  "architecture.stair": ["architecture.top_level"],
  "architecture.railing": ["architecture.base_offset_mm"],
  "architecture.sweep": ["architecture.base_offset_mm", "architecture.sweep_path", "architecture.sweep_section"],
};

/**
 * The refusal for a `set_element_values` that sets a value `el`'s kind reads only when it is made, or null. Clearing
 * the value, or giving the value it already has, changes nothing and is let through.
 */
export function creationOnlyValueRefusal(el: BimElement, incoming: Readonly<Record<string, ParamValue | null>>, label: string): string | null {
  const keys = CREATION_ONLY_VALUES[el.kind];
  if (!keys) return null;
  const stored = (el as BimElement & { readonly values?: Readonly<Record<string, unknown>> }).values ?? {};
  for (const key of keys) {
    const next = incoming[key];
    if (next === undefined || next === null || next === stored[key]) continue;
    return `${key} is read only when a ${label} is made, so setting it now would store a value the ${label} never uses. To change it, delete the ${label} and make it again with ${key} set`;
  }
  return null;
}
