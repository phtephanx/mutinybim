// SPDX-License-Identifier: Apache-2.0
// Set showcase to read the pair already drawn on A-102 and listed on A-103.
import { building, defineScript, documents, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["opening", "view", "wall", "element_type"] },
  parameters: { showcase: { type: "boolean", label: "Read the Showcase Door Schedule", default: false } },
  run(ctx, { showcase }) {
    let schedule = "Door Schedule";
    if (!showcase) {
      ctx.note({ publicNote: "Compare a cased passage and a pocket door on one sample wall." });
      const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
      const wall = building.wall(ctx, { level, from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(20), y: units.ft(0) },
        thickness: units.in(6), height: units.ft(9) });
      building.opening(ctx, { wall, along: units.ft(3), width: units.in(36), height: units.in(84), mark: "CO201" });
      building.door(ctx, { wall, along: units.ft(10), width: units.in(36), height: units.in(84), mark: "D201", pocket: true, operation: "sliding_right" });
      schedule = documents.schedule(ctx, { name: "Doors and cased openings", classes: ["arch.door", "arch.cased_opening"],
        columns: ["mark", "type", "width", "height", "swing"] });
    }
    const rows = documents.scheduleRows(ctx, schedule).rows.filter(row => row.cells.mark === "CO201" || row.cells.mark === "D201");
    ctx.report("Opening operations", rows.map(row => ({ mark: row.cells.mark, operation: row.cells.swing })));
  },
});
