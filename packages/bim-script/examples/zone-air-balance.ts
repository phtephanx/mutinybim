// SPDX-License-Identifier: Apache-2.0
/**
 * Read the same zone as the RTU-1 Level 1 table on Showcase M-301.
 * Supply your own zone ID to review a kitchen or dining area. The calculation
 * detail lists makeup heat for that zone's contributors. A shared fan without
 * a zone split can leave the net unknown even when the building has a net.
 */
import { defineScript, mechanical } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { calc: ["mech.pressurization"] },
  parameters: {
    zoneId: { type: "text", label: "Thermal or ventilation zone ID", default: "zone-thermal-rtu1", maxLength: 200 },
  },
  run(ctx, { zoneId }) {
    const balance = mechanical.airBalance(ctx, { scope: "zone", zoneId });
    if (!balance.zones.length) {
      ctx.report("No matching zone", { zoneId, issues: balance.issues });
      return;
    }
    ctx.report("Zone air balance", balance.raw);
  },
});
