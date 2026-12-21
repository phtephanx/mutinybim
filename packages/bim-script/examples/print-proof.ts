// SPDX-License-Identifier: Apache-2.0
/**
 * Print Proof: put a plan on a sheet, then check the printed sheet against the model.
 * A storage room drawn in the middle of an office prints its name and number on top of the
 * office's, so the proof reports two collisions. A separate sheet note crosses the left border.
 */
import { building, defineScript, documents, drafting, units } from "@permitzip/bim-script";

const square = (x: number, y: number, w: number) => [
  { x: units.ft(x), y: units.ft(y) }, { x: units.ft(x + w), y: units.ft(y) },
  { x: units.ft(x + w), y: units.ft(y + w) }, { x: units.ft(x), y: units.ft(y + w) },
];

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    ctx.label("Print a plan on a sheet and proof it against the model");
    ctx.note({ publicNote: "Print Proof locates overlapping room labels and a note that crosses the sheet border." });
    const level = building.level(ctx, { name: "Proof Level", elevation: units.ft(0) });
    building.space(ctx, { level, number: "101", name: "Office", outline: square(2, 2, 12) });
    building.space(ctx, { level, number: "102", name: "Storage", outline: square(6, 6, 4) });
    const plan = documents.planView(ctx, { level, name: "Proof Level - Plan", scale: 48 });
    const sheet = documents.sheet(ctx, { number: "A-901", name: "PRINT PROOF SAMPLE", discipline: "architecture" });
    documents.place(ctx, sheet, plan, { x: units.mm(300), y: units.mm(250) });
    // The built-in ARCH D border is 12.7 mm in. Keep the note clear of the plan.
    drafting.note(ctx, { view: sheet, at: { x: units.mm(8), y: units.mm(60) }, width: units.mm(120), text: "VERIFY CLEARANCES" });
    const proof = documents.proofSheet(ctx, sheet, { kinds: ["collision", "note_overhang"] });
    ctx.report(`Sheet ${proof.sheetNumber}: ${proof.counts.collision} label collision(s), ${proof.counts.note_overhang} note overhang(s)`, proof);
  },
});
