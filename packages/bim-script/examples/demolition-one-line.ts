// SPDX-License-Identifier: Apache-2.0
// Run with npm run example -- demolition-one-line
import { defineScript, documents, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { kinds: ["sheet", "view"] },
  notes: { publicNote: "Draw the meter and both panel feeds scheduled for removal." },
  parameters: {},
  run(ctx) {
    const view = documents.oneLine(ctx, {
      name: "Service removal",
      diagram: {
        demolition: true,
        title: "REMOVE EXISTING SERVICE",
        roots: [{
          id: "meter", kind: "meter", name: "M-1",
          children: ["A", "B"].map(id => ({
            id, kind: "panelboard", name: "Panel " + id,
            feeder: { device: "breaker", device_label: "100A / 2P" },
          })),
        }],
      },
    });
    const sheet = documents.sheet(ctx, { number: "ED-601", name: "Service demolition" });
    documents.place(ctx, sheet, view, { x: units.mm(400), y: units.mm(300) }, 1);
    ctx.report("Demolition one-line", { sheet, view });
  },
});
