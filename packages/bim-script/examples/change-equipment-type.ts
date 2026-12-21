/**
 * Change a placed part's type.
 *
 * P2 starts as a fused disconnect. Changing its type to a main-breaker
 * panelboard keeps the same part, in the same place, with the same mark.
 * The panelboard type brings its own parameters, its own 3D body, and the
 * single-line symbol a panelboard draws.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- change-equipment-type`.
 */
import { defineScript, units, building, equipment } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const placed = equipment.place(ctx, {
      level,
      type: "builtin:disconnect-fused-60-480@1",
      at: { x: units.ft(8), y: units.ft(4) },
      mark: "P2",
      values: { panel_name: "P2" },
    });
    equipment.changeType(ctx, { parts: placed.id, type: "builtin:panelboard-225-mcb@3" });
    ctx.label("P2 is a panelboard");
  },
});
