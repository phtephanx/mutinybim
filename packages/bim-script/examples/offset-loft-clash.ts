// SPDX-License-Identifier: Apache-2.0
/** Check a sloping bar over a sleeper. Both occupy the same box near the crossing. */
import { checks, defineScript } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    const ids = ["g909-bar", "g909-sleeper-1"];
    const missing = ids.filter(id => !ctx.model.ofKind("part").some(p => p.id === id));
    if (missing.length) {
      ctx.report("Open Showcase to check these parts", missing);
      return;
    }
    const report = checks.clashReport(ctx, { scope: "all", ids, involving: true, types: ["hard"] });
    ctx.report("G-909 bar and sleeper", { ids, clashes: report.total, pairs: report.findings?.map(f => f.elementIds) });
  },
});
