import { fineLengthText, metricStockSizeText, type UnitSystem } from "../display-units";
import type { Component, ComponentCategory, KNOWN_COMPONENT_CATEGORIES } from "../types";

/**
 * The box a component is drawn as in 3D, from its plan size and, for a piece that
 * stands on its base (furniture, casework), its own height.
 *
 * A component without a stored height is drawn as it always was: the category's
 * height from its level's floor. One with a stored height (the importer writes the
 * file's, a person types one) is the box it states: from its base offset, that tall.
 * The 3D view, the mesh export and IFC export read a stored height and base here.
 * A piece with no stored height keeps each reader's old height, as before: the 3D
 * view and IFC export use the category's height below, the mesh export 900 mm.
 */

/**
 * Only categories with a box need a size. All other registered or future categories have no box here; a class
 * may draw one instead (a footing's body is its class's, from its thickness field, never a height of its own).
 */
const BOXES = {
  furniture: { heightMm: 760, standing: true },
  casework: { heightMm: 900, standing: true },
  ceiling: { heightMm: 20, standing: false },
  floor_finish: { heightMm: 10, standing: false },
} as const satisfies Partial<Record<(typeof KNOWN_COMPONENT_CATEGORIES)[number], { heightMm: number; standing: boolean }>>;

const defaults = new Map<string, number>();
const standing = new Set<string>();
for (const [category, box] of Object.entries(BOXES)) {
  defaults.set(category, box.heightMm);
  if (box.standing) standing.add(category);
}

/** The categories that stand on their base and keep their own height. */
export const STANDING_COMPONENT_CATEGORIES: ReadonlySet<string> = standing;

/** The tallest stored height a reader takes, mm: what `create_element` and `set_element_placement` accept. */
export const COMPONENT_HEIGHT_MAX_MM = 100_000;

/**
 * A typed or given height as stored, mm: rounded to 0.1 mm. Null when it rounds to
 * 0 or less, which a reader would take as no height at all; callers refuse it.
 */
export function roundedComponentHeightMm(mm: number): number | null {
  const h = Math.round(mm * 10) / 10;
  return h > 0 ? h : null;
}

/** A refused input is below storage precision. Don't round it up to a valid inch value in the message. */
export function componentHeightRefusal(name: string, mm: number, units: UnitSystem): string {
  const input = units === "metric" ? metricStockSizeText(mm) : "the entered height";
  return `${name} needs a height of at least ${fineLengthText(0.1, units)} after rounding. Here ${input} rounds to 0.`;
}

/** Whether a component of this category keeps a height of its own. */
export function keepsOwnHeight(category: ComponentCategory): boolean {
  return STANDING_COMPONENT_CATEGORIES.has(category);
}

/** A stored height a reader draws: a finite number above 0 and at most 100 m. Anything else (a newer peer's, a broken file's) is not one. */
export function storedComponentHeightMm(el: Pick<Component, "category"> & { readonly height?: unknown }): number | null {
  const h = el.height;
  return keepsOwnHeight(el.category) && typeof h === "number" && Number.isFinite(h) && h > 0 && h <= COMPONENT_HEIGHT_MAX_MM ? h : null;
}

/** The height the component is drawn at, mm: its own, else its category's; null when its category isn't drawn in 3D yet. */
export function componentHeightMm(el: Pick<Component, "category"> & { readonly height?: unknown }): number | null {
  return storedComponentHeightMm(el) ?? defaults.get(el.category) ?? null;
}

/**
 * How far above its level's floor a standing component's box starts, mm: its point
 * placement's offset when it stores a height of its own, else 0 (as it was always
 * drawn). A non-finite offset is read as 0.
 */
export function componentBaseMm(el: Pick<Component, "category" | "placement"> & { readonly height?: unknown }): number {
  if (storedComponentHeightMm(el) === null) return 0;
  const p = el.placement;
  return p?.kind === "point" && Number.isFinite(p.offsetMm) ? p.offsetMm : 0;
}

/** The component box's world elevations in mm, measured from its own level, not the level being reviewed. */
export function componentBoxSpanMm(el: Component, levelElevationMm: number): { bottomMm: number; topMm: number } | null {
  const height = componentHeightMm(el);
  if (height === null || !Number.isFinite(levelElevationMm)) return null;
  const bottomMm = levelElevationMm + componentBaseMm(el);
  return { bottomMm, topMm: bottomMm + height };
}
