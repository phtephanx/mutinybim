// SPDX-License-Identifier: Apache-2.0
// @sheet-values G-025
// Remove the ASSUMED comment to see a warning in the check and preview.
// Add another sheet number to the marker to look for a missing read.
import { defineScript } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { kinds: ["sheet"] },
  parameters: {},
  run(ctx) {
    const cover = ctx.model.ofKind("sheet").find(s => s.number === "G-025");
    if (!cover) {
      ctx.report("Sheet values", "Open Showcase to read the G-025 cover.");
      return;
    }
    const marginMm = 28; // ASSUMED: left margin carried over from the draft
    ctx.report("Sheet values", { sheet: cover.number, name: cover.title, marginMm, source: "ASSUMED draft margin" });
  },
});
