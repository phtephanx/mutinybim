// SPDX-License-Identifier: Apache-2.0
import { building, defineScript, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["ceiling", "element_type"] },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    const p = (x: number, y: number) => ({ x: units.mm(250_000 + x), y: units.mm(260_000 + y) });
    const room = (x: number) => [p(x, 0), p(x + 4000, 0), p(x + 4000, 3000), p(x, 3000)];
    // A ceiling's height is its underside; its thickness grows up from there.
    building.ceiling(ctx, { level, outline: room(0), height: units.mm(2700), thickness: units.mm(52), material: "architecture.act_ceiling" });
    // No thickness: drawn 20 mm thick, as before.
    const gypsum = building.ceiling(ctx, { level, outline: room(5000), height: units.mm(2700), material: "architecture.gypsum_partition" });
    // Make the gypsum ceiling two layers of board; its underside stays at 2,700 mm.
    building.setCeilingThickness(ctx, gypsum, units.mm(32));
    // This room receives a dashed boundary on the reflected ceiling plan and no ceiling board in 3D.
    building.ceiling(ctx, { level, outline: room(10_000), height: units.mm(3500), form: "open_to_structure" });
    ctx.note({ publicNote: "Draw an acoustic tile ceiling 52 mm thick, and give a gypsum ceiling its own 32 mm thickness with its underside kept in place." });
    ctx.label("Ceilings at their own thickness");
  },
});
