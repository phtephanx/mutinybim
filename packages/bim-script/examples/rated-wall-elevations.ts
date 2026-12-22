// SPDX-License-Identifier: Apache-2.0
/** On Showcase M-204 the branch rises above one wall and crosses another.
 * This read-only check returns one warning, at the ceiling-level barrier. */
import { checks, defineScript } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    const found = checks.clashes(ctx, {
      ids: ["m204-branch-s1"], onlyRules: ["duct-rated-crossing"], scope: "all", includeLinked: false,
    });
    ctx.report("M-204 rated crossings", found.map(f => ({ elements: f.elementIds, message: f.message })));
  },
});
