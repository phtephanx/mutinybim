// SPDX-License-Identifier: Apache-2.0
/** The trial stays local. Only the retained edits reach the normal approval preview. */
import { building, defineScript, equipment, parts, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    ctx.label("Mount a sample pull station on a short demonstration wall");
    ctx.note({ publicNote: "Check the device origin and retain only the second placement." });
    const mm = units.mm;
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Trial level", elevation: mm(0) });
    const wall = building.wall(ctx, { level, from: { x: mm(-8000), y: mm(-8000) }, to: { x: mm(-6000), y: mm(-8000) },
      thickness: mm(150), height: mm(2600) });
    const device = parts.part("Sample pull station", { type: "Training box", category: "electrical_device", hosting: "wall_face" });
    // The local origin touches the finish face. Local +Y points into the room.
    device.box({ length: mm(110), width: mm(60), height: mm(140) }, { y: mm(30) });
    const definition = device.build();
    const mount = (along: number) => equipment.place(ctx, { level, type: "sample.pull-station", definition,
      height: mm(1100), onWall: { wall, along: mm(along), side: 1 } });
    ctx.history.begin();
    const trial = mount(350);
    ctx.history.commit();
    ctx.history.undo();
    const kept = mount(1200);
    ctx.report("Wall device trial", { wall, discarded: trial.id, kept: kept.id, stationMm: 1200 });
  },
});
