/** On disposable Showcase, compare R-17 on E-101 before and after moving the wall start. */
import { building, defineScript, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    const wall = ctx.model.find("w-l1-studio-div");
    const part = ctx.model.find("rec-remap");
    if (wall?.kind !== "wall" || wall.start.x !== wall.end.x || wall.start.y >= wall.end.y ||
        part?.kind !== "part" || part.host?.kind !== "wall_face" || part.host.elementId !== wall.id) {
      ctx.report("Trim", "Open Showcase with the studio divider and R-17.");
      return;
    }
    ctx.note({ publicNote: "Extend the studio divider at its start and confirm the mounted box stays in place." });
    const at = { x: units.mm(wall.start.x), y: units.mm(wall.start.y - 100) };
    building.moveWallEnd(ctx, wall.id, "start", at, { disjoin: true });
    const next = ctx.model.find(part.id);
    if (next?.kind !== "part" || next.host?.kind !== "wall_face" || next.host.elementId !== wall.id ||
        next.position.x !== part.position.x || next.position.y !== part.position.y) {
      throw Error("R-17 did not stay in place on the studio divider.");
    }
    ctx.report("R-17 on E-101", {
      stationsMm: [part.host.stationMm, next.host.stationMm],
      positionsMm: [part.position, next.position],
    });
    ctx.label("Extend the studio divider 100 mm while keeping R-17 in place");
  },
});
