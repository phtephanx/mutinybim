// SPDX-License-Identifier: Apache-2.0
/**
 * Run with npm run example -- gutter-coverage --showcase
 * A-106 shows two 5800 mm channels along the 11887 mm south eave.
 * Distances start at the west corner. The same 287 mm break is
 * checked first as a gap and then as an intentional exclusion.
 */
import { checks, defineScript, units } from "@permitzip/bim-script";

const { mm } = units;

export default defineScript({
  kind: "layout",
  reads: { levels: true, ids: ["roof-west-shed", "type-roof-standing-seam", "gutter-west", "gutter-east"] },
  parameters: {},
  run(ctx) {
    const spec = {
      roofId: "roof-west-shed", facetIndex: 0,
      eave: { start: { x: mm(-762), y: mm(-762) }, end: { x: mm(11125), y: mm(-762) } },
      gutterIds: ["gutter-west", "gutter-east"],
      alignmentTolerance: mm(1), elevationTolerance: mm(1), gapTolerance: mm(1),
    };
    ctx.report("South eave", checks.gutterCoverage(ctx, spec));
    ctx.report("With a planned break", checks.gutterCoverage(ctx, {
      ...spec, exclusions: [{ from: mm(5800), to: mm(6087) }],
    }));
  },
});
