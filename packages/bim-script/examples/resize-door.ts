// Set showcase to true on a disposable Showcase. Review D102 on the A-103 door schedule.
import { building, defineScript, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["opening", "wall", "element_type"] },
  parameters: { showcase: { type: "boolean", label: "Use D102 on Showcase", default: false } },
  run(ctx, { showcase }) {
    if (!showcase) {
      const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
      const walls = building.walls(ctx, { level, points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(18), y: units.ft(0) }],
        thickness: units.in(6), height: units.ft(9) });
      const id = building.door(ctx, { wall: walls.element(1), along: units.ft(6), width: units.in(36), mark: "X102" });
      building.resizeOpening(ctx, id, { width: units.in(40) });
      ctx.report("Review X102", { id });
      return;
    }
    const door = ctx.model.get("d-102");
    if (door.kind !== "opening" || door.openingType !== "door" || door.mark !== "D102")
      throw new Error("Choose the Showcase with door D102.");
    ctx.note({ publicNote: "Demonstrate an in-place door size change on the A-103 schedule." });
    building.resizeOpening(ctx, door.id, { width: units.in(40) });
    ctx.report("Review D102", { id: door.id, host: door.hostId, fromMm: door.width, toMm: 1016 });
  },
});
