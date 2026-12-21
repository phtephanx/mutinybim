// SPDX-License-Identifier: Apache-2.0
// Review static working and service spaces in section, including Showcase M-201.
// A remaining linked depth is a bounds overlap, not measured material thickness.
import { checks, defineScript } from "@permitzip/bim-script";

export default defineScript({
  kind: "report",
  reads: { all: true, linked: true },
  parameters: {},
  run(ctx) {
    const links = ctx.model.linkedModels().filter(m => m.source === "host" && m.elementCount > 0);
    const report = checks.clashReport(ctx, {
      scope: "all", onlyRules: ["clearance-intrusion"], includeLinked: true, detail: "compact", maxFindings: 12,
    });
    ctx.report("Clearance review", {
      scope: links.length
        ? "Linked depths measure bounds overlap. Check actual surfaces in section. Only closed roof and slab faces can rule out static zone overlaps."
        : "No linked geometry loaded. Linked clearances remain unverified.",
      total: report.total, shown: report.shown, findings: report.findings,
      notChecked: report.not_checked, turnedOff: report.turned_off, warning: report.warning,
      partial: report.shown < report.total,
    });
  },
});
