// SPDX-License-Identifier: Apache-2.0
import { building, defineScript, documents, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["grid", "view"] },
  parameters: {},
  run(ctx) {
    ctx.label("Separate two overlapping grid heads on one plan");
    ctx.note({ publicNote: "Keep the two grid axes 20 mm apart and separate their heads for printing." });
    const mm = units.mm;
    const level = building.level(ctx, { name: "Level 1", elevation: mm(0) });
    const grid = (label: string, x: number) => building.grid(ctx, {
      level, label, from: { x: mm(x), y: mm(0) }, to: { x: mm(x), y: mm(12000) },
    });
    const left = grid("J1", 50000);
    const right = grid("J2", 50020);
    const plan = documents.planView(ctx, { level, name: "Grid layout", scale: 96 });
    // Positive is to your right looking from the grid's start toward its end.
    // Supply the whole offset map for the plan. An empty map resets the heads.
    documents.setView(ctx, plan, { gridHeadOffsets: { [left]: mm(-6), [right]: mm(6) } });
    ctx.report("Grid layout", { plan, left, right });
  },
});
