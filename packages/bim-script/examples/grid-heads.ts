// SPDX-License-Identifier: Apache-2.0
// Grid heads: grids drawn close together get their bubbles jogged apart on the plan, automatically.
// The grid lines never move. Only the drawing changes: a slanted leader runs from the end of each line
// to its displaced bubble, and the same model at the same scale always prints the same jogs. A head can be
// placed by hand (a sideways offset in paper millimetres, so it holds when the scale changes) and the
// automatic layout then leaves it alone. Nothing here is a design value; the grids are synthetic.
import { building, defineScript, documents, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["grid", "view"] },
  parameters: {},
  notes: { publicNote: "Draw four closely spaced synthetic grids on a plan, let the plan jog the overlapping bubbles, then place one head by hand." },
  run(ctx) {
    const level = building.level(ctx, { id: "EXAMPLE-GRID-L1", name: "Grid heads example", elevation: units.ft(0) });
    // Grids 18 inches apart: at 1/8" = 1'-0" their bubbles would sit on top of each other.
    const names = ["I.3", "I.4", "J", "K"];
    names.forEach((label, i) => {
      building.grid(ctx, { level, label, from: { x: units.in(18 * i), y: units.ft(-6) }, to: { x: units.in(18 * i), y: units.ft(26) } });
    });
    const plan = documents.planView(ctx, { level, name: "Grid heads plan", scale: 96 });
    // Move the K head further out by hand. The other three stay automatic and re-space around it.
    documents.gridHeads(ctx, plan, { place: [{ grid: "K", end: "start", offset: units.mm(-18) }] });
    ctx.report("Grid heads", { note: "I.3, I.4, J and K are 18 inches apart. The plan jogs their bubbles apart; K is placed by hand. The grid positions, names and dimensions are unchanged. Use documents.gridHeads with clear: 'all' to return every head to automatic jogging." });
    ctx.label("Draw close grids, jog their heads and place one by hand");
  },
});
