import type { DimSpec } from "./annotations";

/** Turn a detail's measurement with its geometry, both at insertion and in
 * the modify tools. A linear dimension always projects onto a paper axis,
 * including when the horizontal default was omitted. Paper y increases down. */
export function transformDetailDimension(dim: DimSpec, degrees: number, scale: number): DimSpec | string {
  if (dim.textOverride && Math.abs(scale - 1) > 1e-9) return "A dimension has fixed text. Place it at scale 1 or remove the override.";
  if (dim.kind !== "linear" || !degrees) return dim;
  const turns = Math.round(degrees / 90);
  if (Math.abs(degrees - turns * 90) > 1e-9) return "A horizontal or vertical dimension needs a multiple of 90 degrees. Use an aligned dimension for another angle.";
  const quarter = ((turns % 4) + 4) % 4;
  if (quarter === 0) return dim;
  const vertical = dim.direction === "vertical";
  const reverse = quarter === 2 || (vertical ? quarter === 3 : quarter === 1);
  return { ...dim, direction: vertical !== (quarter % 2 === 1) ? "vertical" : "horizontal", offsetMm: reverse ? -dim.offsetMm : dim.offsetMm };
}
