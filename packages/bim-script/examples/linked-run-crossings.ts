// SPDX-License-Identifier: Apache-2.0
// Inspect the hard clashes first. A bounds warning calls for a section check.
// A mesh crossing locates a face, without determining material depth or support.
import { checks, defineScript } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { all: true, linked: true },
  parameters: {},
  run(ctx) {
    const links = ctx.model.linkedModels().filter(m => m.source === "host" && m.elementCount > 0);
    if (!links.length) {
      ctx.report("Linked roof and slab crossings", "No linked geometry loaded. Attach an IFC and check its placement before running again.");
      return;
    }
    const report = checks.clashReport(ctx, { scope: "all", types: ["hard"], includeLinked: true, detail: "compact", maxFindings: 100 });
    ctx.report("Linked roof and slab crossings", {
      links, totalHard: report.total, shownHard: report.shown,
      warning: report.shown < report.total ? "Partial list. Narrow the check to the runs at the opening with ids and involving." : report.warning,
      findings: report.findings?.filter(f => f.linked?.some(link => ["IFCROOF", "IFCSLAB", "IFCSLABSTANDARDCASE", "IFCSLABELEMENTEDCASE"].includes(link.ifcClass.toUpperCase()))),
    });
  },
});
