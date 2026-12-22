// SPDX-License-Identifier: Apache-2.0
// Inspect the controls on Showcase E-102 or review an existing electrical model.
// Check the control function and wiring before choosing a replacement.
import { checks, defineScript, parts } from "@permitzip/bim-script";

export default defineScript({
  kind: "report",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    const review = checks.clashReport(ctx, { scope: "all", onlyRules: ["lighting-control-plan-symbol"], maxFindings: 20 });
    ctx.report("Lighting controls missing plan symbols", {
      total: review.total, findings: review.findings, notChecked: review.not_checked, warning: review.warning,
    });
    ctx.report("Built-in lighting controls", parts.starterTypes(ctx, "lighting control").map(t => t.id));
  },
});
