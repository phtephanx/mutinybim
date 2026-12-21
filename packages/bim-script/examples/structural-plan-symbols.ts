// SPDX-License-Identifier: Apache-2.0
// Structural plan symbols: a bare metal roof deck note, a composite deck note linked to a slab's own
// elevation, and a negative-moment note with two leaders. These are drafting notes. No deck, rib, slab
// design or reinforcing is modeled; every figure is what you state, and a missing one is left out.
import { building, defineScript, drafting, units } from "@permitzip/bim-script";

const at = (xFt: number, yFt: number) => ({ x: units.ft(3200 + xFt), y: units.ft(2400 + yFt) });

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["slab", "view", "drawing_item"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Compare manual notes with a deck note tied to a synthetic slab. All dimensions and reinforcement are illustrative." });
    const level = building.level(ctx, { id: "EXAMPLE-PLAN-SYMBOLS-L1", name: "Plan symbols example", elevation: units.ft(114) });
    const slab = building.floor(ctx, { id: "EXAMPLE-PLAN-SYMBOLS-SLAB", level, points: [at(0, 0), at(28, 0), at(28, 18), at(0, 18)], thickness: units.in(6) });
    const plan = drafting.view(ctx, { id: "EXAMPLE-PLAN-SYMBOLS-VIEW", name: "Plan symbols example", scale: 48 });

    // Bare metal roof deck: only the fields you give are written.
    drafting.structuralSymbol(ctx, { view: plan, kind: "bare_deck", at: at(4, 24), fields: { profile: "1.5WR", gauge: "22", deckType: 'TYPE "B"', reference: "S0.02" } });

    // Composite deck, note beside the circle. With `slab`, the TOSC line states that slab's own top elevation.
    const linked = drafting.structuralSymbol(ctx, {
      view: plan, kind: "composite_deck", at: at(4, 6), slab,
      fields: { topping: units.in(3), wwr: "6x6 W2.9xW2.9 WWF", profile: "3VL", gauge: "20", reference: "S0.01", instructions: "(TYP, UNO)" },
      options: { notePos: "right", leaderGap: units.mm(30), hatch: "vertical" },
    });

    // Composite deck, note above the circle on a short leader, written by hand: no slab behind it.
    drafting.structuralSymbol(ctx, { view: plan, kind: "composite_deck", at: at(36, 4), note: "TOSC EL = 114'-0\"\n3\" CONC SLAB REINF WITH 6x6 W2.1xW2.1 WWF ON 3VLI 20 GA MTL DECK", options: { notePos: "above", leaderGap: units.mm(6), hatch: "horizontal" } });

    // Negative-moment bars: two illustrative leaders, each with four symbolic top-bar marks.
    drafting.structuralSymbol(ctx, {
      view: plan, kind: "negative_moment", at: at(38.5, -12),
      fields: { barSize: "#3", barLength: units.ft(8), spacing: units.in(12), cover: units.in(1), location: "OVER EVERY GIRDER EXCEPT WHERE LONGER BARS ARE INDICATED" },
      options: { leader1X: -25, leader1Y: -16, leader2X: 25, leader2Y: -16 },
    });

    // Later: which linked notes no longer state their slab's elevation, and refresh only that line.
    const links = drafting.structuralSymbolLinks(ctx);
    ctx.report("Linked plan symbols", links);
    if (links.some((l) => l.itemId === linked && l.state === "stale")) drafting.refreshStructuralSymbol(ctx, linked);
    ctx.label("Place deck and reinforcement plan symbols, one linked to a slab's elevation");
  },
});
