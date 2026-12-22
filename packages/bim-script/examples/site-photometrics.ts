/**
 * Read the site lighting status using the same grid as Showcase C-105.
 * On a blank model the expected result is NOT CHECKED. The issues explain
 * what to add before the calculation can assess the site.
 */
import { defineScript, electrical, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, calc: ["electrical.photometrics_site"] },
  parameters: {},
  run(ctx) {
    const result = electrical.runExteriorPhotometrics(ctx, { gridSpacing: units.ft(6) });
    if (!result.ok) throw new Error(result.reason);
    ctx.report("Site photometrics", {
      status: result.run.values.find((v) => v.key === "status")?.value,
      issues: result.run.issues.map((issue) => issue.message),
    });
  },
});
