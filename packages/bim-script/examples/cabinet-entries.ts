// SPDX-License-Identifier: Apache-2.0
/** Model spare entries on a pull box. Each entry is a separate route end.
 * In Showcase, inspect the two rows on panel HP-1 on sheet E-101.
 * This example uses synthetic dimensions. Check actual enclosure and hub spacing.
 */
import { defineScript, parts, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "part",
  reads: {},
  parameters: {},
  run(ctx) {
    const mm = units.mm;
    const box = parts.part("Pull box", { type: "Three rows of twelve", category: "electrical_equipment" });
    box.box({ length: mm(600), width: mm(200), height: mm(300) });
    for (let i = 0; i < 36; i++) {
      const x = mm((i % 12 - 5.5) * 45);
      const y = mm((Math.floor(i / 12) - 1) * 55);
      box.cylinder({ diameter: mm(32), height: mm(12) }, { x, y, base: mm(300) });
      box.connector("top", {
        id: "entry" + (i + 1), label: "Spare entry " + (i + 1),
        domain: "electrical", systemKind: "power", role: "passthrough", openAsDesigned: true,
        shape: "round", diameter: units.in(0.75), offset: [x, y],
      }, "body");
    }
    ctx.parts.define("demo.pull_box_36", box.build());
  },
});
