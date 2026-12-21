// SPDX-License-Identifier: Apache-2.0
import { lengthText, levelElevationOf, takeoffRimFit, unitSystemOf } from "@permitzip/bim-kernel";
import { clip, feet, type RuleDef } from "@permitzip/bim-lint";

export const tapRimRule: RuleDef = {
  id: "duct-tap-overhang",
  version: 1,
  pack: "systems",
  severity: "error",
  title: "A takeoff rim projects beyond its duct",
  scope: "element",
  kinds: ["run_fitting"],
  // Without the host or its system defaults a named check can miss the overhang.
  partialModelReadIssue(_model, scope) {
    const missing = ["run_fitting", "run_segment", "mep_system", "level"].filter(kind => !scope.holdsAll(kind));
    return missing.length ? `To check takeoff rims, include ${missing.join(", ")} in reads.kinds or set reads.all to true.` : null;
  },
  run(ctx, el) {
    if (el.kind !== "run_fitting" || el.domain !== "duct" || !el.host) return;
    const fit = takeoffRimFit(ctx.model.elements, el);
    // Match the half-millimetre contact tolerance used for adjacent takeoffs.
    if (!fit || fit.marginMm >= -0.5) return;
    const units = unitSystemOf(ctx.model.settings);
    const { x, y, z } = el.ports[0]!.position;
    ctx.emit({
      rule: "duct-tap-overhang",
      severity: "error",
      elementIds: [el.id, el.host.segmentId],
      at: { level: ctx.levelNameOf(el), x_ft: feet(x), y_ft: feet(y), z_ft: feet(z + levelElevationOf(ctx.model.elements, el.levelId)) },
      message: clip(`The ${lengthText(fit.rimMm, units)} takeoff rim extends past the ${lengthText(fit.hostMm, units)} duct profile. Check the fitting family, offset or host size.`),
    });
  },
};
