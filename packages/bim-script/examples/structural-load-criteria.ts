// SPDX-License-Identifier: Apache-2.0
/**
 * Read project-level Structural gravity criteria and the recorded ASCE 7
 * Code of Record, when configured. Values remain stored project criteria;
 * this script does not apply them to loads or analysis.
 *
 * Run it on the Showcase model with `npm run example -- structural-load-criteria --showcase`.
 */
import { defineScript, structural } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["service_catalog", "determination", "slab", "architecture.roof"] },
  parameters: {},
  run(ctx) {
    const criteria = structural.loadCriteria(ctx);
    ctx.report("Structural load criteria and recorded loading standard", criteria);
  },
});
