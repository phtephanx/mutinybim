/**
 * Independent school lighting minimum at 3 VA/ft², NEC 2020 Table 220.12.
 * Select only floor area served by this supply and subject to this row.
 * Compare to the lighting subtotal used in sizing. Do not add both loads.
 */
import { defineScript, electrical, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: {},
  run(ctx) {
    const area = units.of("area", 1000, "ft2");
    ctx.report("School general lighting", electrical.schoolLightingMinimum2020(area));
  },
});
