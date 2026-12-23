// SPDX-License-Identifier: Apache-2.0
/**
 * npm run example -- floor-finish-guard --showcase
 * A-101's paver apron covers this independently specified strip on Level 1.
 * This example proposes a project requirement. Review it before applying.
 * For an intentional border, stage the finish edits first and include only
 * the reviewed strip in confirmedExclusions on that same proposal.
 */
import { checks, defineScript, units } from "@permitzip/bim-script";

const point = (x: number, y: number) => ({ x: units.mm(x), y: units.mm(y) });

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    if (!ctx.model.find("slab-l1-apron")) {
      ctx.report("Floor finish", "Choose the intended room or zone, phase and finish pieces before confirming coverage.");
      return;
    }
    ctx.label("Confirm coverage of the A-101 paver strip");
    ctx.note({ publicNote: "Keep the 3 m² south strip of the A-101 paver apron covered in the new phase." });
    checks.confirmFloorFinishCoverage(ctx, {
      confirmed: true, phaseId: "phase-new", finishIds: ["slab-l1-apron"],
      target: { zone: { levelId: "L1", outline: [
        point(6000, -1676), point(9000, -1676), point(9000, -676), point(6000, -676),
      ] } },
    });
  },
});
