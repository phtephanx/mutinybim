// SPDX-License-Identifier: Apache-2.0
/** Preview only on Showcase M-212. Discard the trial runs after checking the wing roof. */
import { checks, defineScript, routes, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout", reads: { all: true }, parameters: {},
  run(ctx) {
    const roof = ctx.model.find("m209-roof-wing");
    if (!roof) {
      ctx.report("Open Showcase", "Use the wing roof on M-212 for this check.");
      return;
    }
    ctx.note({ publicNote: "Compare a duct crossing the wing roof with one clear below it." });
    // M-212's flat roof starts at the ROOF datum and is 10 inches thick.
    const trials = new Set<string>();
    for (const [id, inches] of [["trial-crossing", 5], ["trial-below", -24]] as const) {
      const run = routes.along(ctx, {
        id, level: "ROOF", domain: "duct", size: routes.rect(units.in(20), units.in(12)), height: units.in(inches),
        system: { id: "trial-supply", kind: "supply_air", name: "Trial supply" },
        points: [442000, 449000].map(x => ({ x: units.mm(x), y: units.mm(331500) })),
      });
      trials.add(run.segment(1));
    }
    const report = checks.clashReport(ctx, { types: ["hard"], scope: "all", ids: [roof.id], involving: true, includeLinked: false });
    const hits = report.findings?.filter(f => f.elementIds.some(id => trials.has(id))) ?? [];
    ctx.report("M-212 trial roof clashes", hits.map(f => f.elementIds));
    if (report.warning || report.turned_off?.length || report.not_checked?.length) {
      ctx.report("Check limitations", { warning: report.warning, disabled: report.turned_off, skipped: report.not_checked });
    }
    ctx.label("Discard this preview after checking the two trial ducts");
  },
});
