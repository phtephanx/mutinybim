// SPDX-License-Identifier: Apache-2.0
import { surfaceBoundPlacement } from "../placement/surface-bind";
import type { BimElement, Wall } from "../types";
import { surfaceFaceRow } from "./faces";
import { measureWallSurface, NO_JUNCTION, type WallJunctionWitness } from "./wall-junction-clearance";

export interface RoofJunctionWitness extends WallJunctionWitness {
  readonly wallTopMm: number;
}
export interface RoofJunctionClearance {
  readonly low: RoofJunctionWitness | null;
  readonly high: RoofJunctionWitness | null;
}

/** Compare the stored wall top to its named roof face over its authored outer footprint.
 * Roof cuts without authored plan domains and view-dependent geometry are outside this check.
 */
export function measureRoofJunctionClearance(elements: Readonly<Record<string, BimElement>>, wall: Wall, roof: BimElement): RoofJunctionClearance {
  const binding = surfaceBoundPlacement(wall)?.topSurface;
  if (binding?.elementId !== roof.id || (binding.to !== "roof" && binding.to !== "structure")) return NO_JUNCTION;
  const row = surfaceFaceRow(roof.kind);
  if (row?.role !== "roof") return NO_JUNCTION;
  const outline = row.footprint(roof, elements);
  if (!outline) return NO_JUNCTION;
  const face = binding.face ?? "underside";
  return measureWallSurface(elements, wall, {
    outline, offsetMm: binding.offsetMm ?? 0,
    facets: () => row.planarFacets?.(roof, elements),
    faceAt: point => row.faceAt(roof, elements, point)?.[face],
  }, "topMm", (at, wallTopMm) => ({ ...at, wallTopMm }));
}
