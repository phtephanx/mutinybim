// SPDX-License-Identifier: Apache-2.0
import { isPlumbLeg, round3, sub3, type RunPoint } from "@permitzip/bim-kernel";

type Basis = { readonly ratio: number; readonly source: string } | null;

// Allow only floating point roundoff in the dimensionless ratio, never a design tolerance.
function fallMeets(actual: number, target: number): boolean {
  return actual >= target || target - actual <= 32 * Number.EPSILON * Math.max(Math.abs(actual), Math.abs(target));
}

/** The invert difference equals the centreline difference on a constant-bore pipe. */
export function compareDrainFall(up: RunPoint, down: RunPoint, design: Basis, minimum: Basis) {
  // Stored coordinates are whole micrometres. Return the difference on that same grid
  // so a common elevation or plan offset cannot create a false shortage.
  const delta = round3(sub3(up, down));
  const planMm = Math.hypot(delta.x, delta.y);
  const modelledDropMm = delta.z;
  const modelledRatio = planMm === 0 || isPlumbLeg(delta) ? null : modelledDropMm / planMm;
  if (!Number.isFinite(planMm) || !Number.isFinite(modelledDropMm) || (modelledRatio !== null && !Number.isFinite(modelledRatio))) return null;
  return {
    planMm, modelledDropMm, modelledRatio, design, minimum,
    designAgainstMinimum: !design || !minimum ? "unknown" : fallMeets(design.ratio, minimum.ratio) ? "meets" : "short",
    modelAgainstDesign: !design || modelledRatio === null ? "unknown" : fallMeets(modelledRatio, design.ratio) ? "meets" : "short",
  } as const;
}
