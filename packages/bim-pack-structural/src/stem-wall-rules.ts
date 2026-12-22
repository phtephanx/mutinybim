// SPDX-License-Identifier: Apache-2.0
import { unitSystemOf } from "@permitzip/bim-kernel";
import type { RuleDef, SurfaceFaceRow } from "@permitzip/bim-pack/runtime";
import { drawnFootingThicknessMm, footingPlanOutline, footingTopMm } from "./bodies";
import { isStructuralWall, isWallFooting, wallSupportStatus } from "./stem-walls";

/**
 * A continuous footing offers its top to a wall that stands on it (`kernel.surface_face`). The kernel's one row for
 * `component` answers only for footings: every other component offers no face and no outline, so nothing else on a level
 * is read as something to stand on or run up to.
 */
export const FOOTING_SURFACE_FACE_ROW: SurfaceFaceRow = {
  kind: "component",
  label: "Footing",
  role: "structure",
  bindingOnly: true,
  footprint: (el) => (isWallFooting(el) ? footingPlanOutline(el) : null),
  faceAt(el, elements) {
    if (!isWallFooting(el)) return null;
    const top = footingTopMm(elements, el);
    if (top === null) return null;
    return { top, underside: top - (drawnFootingThicknessMm(elements, el) ?? 0) };
  },
};

export const STEM_WALL_SUPPORT_RULE_ID = "struct.stem_wall_support";

/** A structural wall whose footing is gone, isn't a footing, has moved out from under it, or no longer carries the wall's base. */
export function stemWallSupportRule(pack: string): RuleDef {
  return {
    id: STEM_WALL_SUPPORT_RULE_ID,
    version: 1,
    pack,
    severity: "warning",
    title: "Structural wall that no longer sits on its footing",
    scope: "element",
    kinds: ["wall"],
    // A footing deleted, moved, lifted or reshaped changes the answer for a wall nowhere near the edit.
    reads: ["component", "level", "element_type", "organization"],
    run(ctx, el) {
      if (!isStructuralWall(el) || el.placement?.kind !== "line") return;
      const status = wallSupportStatus(ctx.model.elements, el, unitSystemOf(ctx.model));
      if (status.state === "ok" || status.state === "unlinked") return;
      const start = el.placement.start;
      ctx.emit({
        rule: STEM_WALL_SUPPORT_RULE_ID,
        severity: "warning",
        elementIds: status.footingId && ctx.model.elements[status.footingId] ? [el.id, status.footingId] : [el.id],
        at: { level: ctx.levelNameOf(el), x_ft: start.x / 304.8, y_ft: start.y / 304.8, z_ft: 0 },
        message: status.message.slice(0, 220),
      });
    },
  };
}
