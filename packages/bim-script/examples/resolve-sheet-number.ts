// SPDX-License-Identifier: Apache-2.0
import { defineScript, documents } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  notes: { publicNote: "Demonstrate sheet lookup with two temporary sheets." },
  run(ctx) {
    const title = documents.sheet(ctx, { number: "DEMO-A", name: "DEMO-B" });
    const number = documents.sheet(ctx, { number: "DEMO-B", name: "Number wins" });
    const selected = documents.renderSheet(ctx, " demo-b ");
    ctx.report("Sheet number before title", { title, number, selected: selected.targetId });
  },
});
