/**
 * On Showcase use showcase=true to compare restrooms 102 and 202 and preview the 219 rejoin on A-103 without edits.
 * For an existing stale, unsplit room from walls, use a separate complete-read script:
 * building.editSpace(ctx, roomId, { retrace: true });
 * Run once on a synthetic test model, then approve and apply the setup.
 * Run again with review=true. The second run rehearses a saved room rejoin
 * and reports what would happen without creating a merge or changing a record.
 */
import { building, defineScript, units } from "@permitzip/bim-script";

const at = (x: number, y: number) => ({ x: units.m(x), y: units.m(y) });
const parentId = "demo-room-rejoin";
const west = "demo-room-west";
const east = "demo-room-east";

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: { showcase: { type: "boolean", label: "Review Showcase A-103 without edits", default: false },
    review: { type: "boolean", label: "Review the saved split", default: false } },
  run(ctx, { review, showcase }) {
    if (showcase) {
      for (const id of ["sp-102", "sp-202"]) ctx.report(id, building.previewSpaceDelete(ctx, id));
      ctx.report("219 rejoin, not applied", building.previewSpaceRejoin(ctx, { spaceId: "sp-219" }));
      return;
    }
    if (review) {
      ctx.report("Saved room rejoin, not applied", building.previewSpaceRejoin(ctx, { spaceId: parentId }));
      return;
    }
    const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    building.walls(ctx, { level, points: [at(0, 0), at(6, 0), at(6, 4), at(0, 4)], closed: true, thickness: units.mm(200), height: units.m(3) });
    // A stem wall ending at the floor cannot divide the office above.
    building.wall(ctx, { level, from: at(1, 0), to: at(1, 4), thickness: units.mm(250), base: { offset: units.mm(-500) }, height: units.mm(500) });
    building.spaceInWalls(ctx, { level, inside: at(2.5, 2), number: "R101", name: "Demo office", id: parentId });
    // The native command takes model millimetres. Convert explicitly at the command boundary.
    const linePoint = (x: number, y: number) => ({ x: units.in_(units.m(x), "mm"), y: units.in_(units.m(y), "mm") });
    ctx.edit({ type: "split_space", spaceId: parentId, childIds: [west, east], separatorId: "demo-room-separation",
      line: { start: linePoint(3, -0.2), end: linePoint(3, 4.2) } });
    building.ceiling(ctx, { level, space: west, id: "demo-west-ceiling",
      outline: [at(0.5, 0.5), at(2.5, 0.5), at(2.5, 3.5), at(0.5, 3.5)], height: units.m(2.6) });
    ctx.edit({ type: "create_zone", zoneId: "demo-east-zone", name: "Demo zone", purpose: "thermal", spaceIds: [east] });
    ctx.label("Draw the synthetic room split for the rejoin review");
    ctx.note({ publicNote: "Draw a synthetic room and split it in two, so a second run can review rejoining it." });
  },
});
