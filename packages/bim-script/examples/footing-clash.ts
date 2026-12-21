// SPDX-License-Identifier: Apache-2.0
/** Check a pipe through a footing. Preview on Showcase S-101 only, then discard the trial pipes. */
import { checks, defineScript, routes, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout", reads: { all: true }, parameters: {},
  run(ctx) {
    // At S-101 grid 2/B, F2B is 6 ft square from 8 to 28 in below Level 1.
    const pad = ctx.model.find("ftg-2b");
    if (pad?.kind !== "component") {
      ctx.report("Open Showcase", "Use S-101 footing F2B to try this check.");
      return;
    }
    ctx.note({ publicNote: "Compare two trial pipes against footing F2B on S-101." });
    // Stay one foot off the grid line to clear the existing kitchen drain.
    const trials = new Set<string>();
    const { ft } = units;
    for (const [id, inches] of [["test-inside", -18], ["test-below", -36]] as const) {
      const trial = routes.along(ctx, {
        id, level: "L1", domain: "pipe", size: routes.pipe(units.in(2), "copper"), height: units.in(inches),
        system: { id: "test-water", kind: "domestic_cold_water", name: "Trial water" },
        points: [{ x: ft(14), y: ft(14) }, { x: ft(22), y: ft(14) }],
      });
      trials.add(trial.segment(1));
    }
    const report = checks.clashReport(ctx, { types: ["hard"], scope: "all", ids: [pad.id], involving: true, includeLinked: false });
    const hits = report.findings?.map(f => f.elementIds) ?? [];
    const isTrial = (ids: readonly string[]) => ids.some(id => trials.has(id));
    ctx.report("S-101 F2B | trial pipe clashes", hits.filter(isTrial));
    ctx.report("S-101 F2B | existing clashes", hits.filter(ids => !isTrial(ids)));
    if (report.warning || report.turned_off?.length || report.not_checked?.length) {
      ctx.report("Check limitations", { warning: report.warning, disabled: report.turned_off, skipped: report.not_checked });
    }
    ctx.label("Discard this preview after checking the trial pipes against F2B");
  },
});
