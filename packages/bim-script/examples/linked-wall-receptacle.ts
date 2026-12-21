import { defineScript, equipment, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, linked: true, kinds: ["part", "part_type"] },
  parameters: {},
  run(ctx) {
    const level = ctx.model.ofKind("level")[0];
    const wall = level && ctx.model.linkedWalls({ levelId: level.id })[0];
    if (!level || !wall) {
      ctx.report("Linked wall", "Load a linked IFC with a wall on the first level.");
      return;
    }
    // The Showcase partition already has a receptacle at its midpoint.
    const at = { x: wall.start.x + (wall.end.x - wall.start.x) / 4, y: wall.start.y + (wall.end.y - wall.start.y) / 4 };
    const toward = { x: at.x + wall.normalLeft.x * 500, y: at.y + wall.normalLeft.y * 500 };
    ctx.note({ publicNote: "Seat the duplex on the room side of a linked partition." });
    const part = equipment.place(ctx, { level: level.id, type: "builtin:duplex-receptacle@1",
      at: { x: units.mm(at.x), y: units.mm(at.y) }, height: units.in(18) });
    const seats = equipment.hostOnLinkedWall(ctx, part.id, {
      linkedModelId: wall.linkedModelId, globalId: wall.globalId,
      toward: { x: units.mm(toward.x), y: units.mm(toward.y) }, maxDistance: units.mm(500),
    });
    ctx.report("Linked wall", seats);
  },
});
