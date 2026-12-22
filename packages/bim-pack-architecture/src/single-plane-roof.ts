// SPDX-License-Identifier: Apache-2.0
import { areaRingsProblem, isLiveElement, kindRowOf, tiltedZ, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { convexBoundary, type CutPlate } from "@permitzip/bim-lint";
import { asRoof, roofPlane, type RoofRecord } from "./kinds";

/** Bound per-pair checks on plate edges and their native openings. */
export const MAX_PLATE_CORNERS = 64;

/** Authored convex roof with verified native openings. Callers check hosted voids and class overrides. */
export function singlePlaneRoof(elements: ModelState["elements"], el: BimElement): (CutPlate & { roof: RoofRecord }) | null {
  const roof = asRoof(el);
  if (!roof || !kindRowOf(el.kind)?.solid || !(roof.thicknessMm > 0) || roof.form === "gable" || roof.form === "hip") return null;
  // The tolerant renderer ignores unrecognised fields. A verifier must not flatten them.
  if ((roof.form === "shed" && !roof.slope?.rise) || (roof.form === "flat" && roof.slope?.rise)
    || ("form" in el && el.form !== undefined && !roof.form)
    || ("slope" in el && el.slope !== undefined && !roof.slope)
    || ("baseOffsetMm" in el && el.baseOffsetMm !== undefined && !Number.isFinite(el.baseOffsetMm))) return null;
  if ("holes" in el && el.holes !== undefined && !Array.isArray(el.holes)) return null;
  if (roof.holes?.some(h => h.length > MAX_PLATE_CORNERS)) return null;
  const level = elements[roof.levelId];
  const outline = roof.outline.length <= MAX_PLATE_CORNERS && convexBoundary(roof.outline);
  if (!isLiveElement(level) || level.kind !== "level" || !Number.isFinite(level.elevationMm) || !outline) return null;
  // A verified opening stays strictly inside the roof, leaving its outer seams intact.
  if (roof.holes?.length && areaRingsProblem(outline, roof.holes)) return null;
  const plane = roofPlane(roof);
  const tilt = plane ? { at: plane.low, rise: plane.rise } : undefined;
  const z0 = level.elevationMm + roof.baseOffsetMm;
  const z1 = z0 + roof.thicknessMm;
  if (!outline.every(p => Number.isFinite(tiltedZ(z0, tilt, p)) && Number.isFinite(tiltedZ(z1, tilt, p)))) return null;
  return { roof, outline, holes: roof.holes, z0, z1, tilt };
}
