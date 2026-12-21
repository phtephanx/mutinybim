// SPDX-License-Identifier: Apache-2.0
import { building, defineScript, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "opening", "element_type"] },
  parameters: {},
  run(ctx) {
    // A-1076 and A-1098 already contain these walls in Showcase. Read them in place so a preview never doubles the quantities.
    if (ctx.model.find("showcase-sill-wall") || ctx.model.find("showcase-door-hole-wall")) {
      for (const id of ["showcase-sill-default", "showcase-sill-inherited", "showcase-sill-own", "showcase-door-hole-own", "showcase-door-hole-frame", "showcase-door-hole-side"]) {
        const opening = ctx.model.find(id);
        if (opening?.kind === "opening") ctx.report(opening.mark || id, building.openingHole(ctx, id));
      }
      return;
    }
    const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    const p = (x: number) => ({ x: units.mm(250_000 + x), y: units.mm(260_000) });
    const wall = building.wall(ctx, { level, from: p(0), to: p(6000), height: units.mm(2700), thickness: units.mm(200) });
    const typeId = ctx.id("demo-inherited-sill");
    ctx.edit({
      type: "create_element_type", typeId, name: "Demo window: 1100 mm sill",
      forKinds: ["opening"], values: { "opening.sill_mm": 1100 },
    });
    const spec = { wall, width: units.mm(900) };
    const fallback = building.window(ctx, { ...spec, id: "demo-sill-default", along: units.mm(1500), height: units.mm(1700) });
    const inherited = building.window(ctx, { ...spec, id: "demo-sill-inherited", typeId, along: units.mm(3000), height: units.mm(1500) });
    // Its own sill over the type's: stored as opening.sill_mm, the one sill the hole, 3D, energy and daylight read.
    // A sill under any other key (values: { "architecture.sill_height": ... }) is refused.
    const ownSill = building.window(ctx, { ...spec, id: "demo-sill-own", typeId, along: units.mm(4500), height: units.mm(1000) });
    building.setOpeningSill(ctx, ownSill, units.mm(1500));
    for (const id of [fallback, inherited, ownSill]) ctx.report(`Sill of ${id} (mm)`, building.openingSill(ctx, id));
    // To see the refusal, change the inherited window height from 1500 to 1650 mm.
    // The script stops without offering any edits: 1100 + 1650 > 2700 mm.

    // The hole an opening cuts can also be larger than the opening itself: three 930 x 2100 doors in a second wall.
    const q = (x: number) => ({ x: units.mm(250_000 + x), y: units.mm(275_000) });
    const doors = building.wall(ctx, { level, from: q(0), to: q(7500), height: units.mm(2700), thickness: units.mm(200) });
    const leaf = { wall: doors, width: units.mm(930), height: units.mm(2100) };
    // A: the hole is the door's own size.
    const own = building.door(ctx, { ...leaf, id: "demo-hole-own", along: units.mm(1500), mark: "D-HOLE-A" });
    // B: a 930 leaf in a 1045 x 2190 frame opening, as an imported file can draw it. The door keeps its size.
    const framed = building.door(ctx, {
      ...leaf, id: "demo-hole-frame", along: units.mm(3750), mark: "D-HOLE-B",
      hole: { start: units.mm(57.5), end: units.mm(57.5), above: units.mm(90) },
    });
    // C: a hole off to one side, set after the door is drawn.
    const side = building.door(ctx, { ...leaf, id: "demo-hole-side", along: units.mm(6000), mark: "D-HOLE-C" });
    building.setOpeningHole(ctx, side, { start: units.mm(20), end: units.mm(180) });
    for (const id of [own, framed, side]) ctx.report(`Hole of ${id}`, building.openingHole(ctx, id));
    // A hole that runs past the wall's end, below its base or into a neighbour's hole is refused, like a sill that
    // puts the head above the wall.
    ctx.note({ publicNote: "Show how a default, inherited or own window sill changes wall fit, and doors cutting holes larger than themselves." });
    ctx.label("Fit windows using their default or inherited sill");
  },
});
