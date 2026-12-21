// SPDX-License-Identifier: Apache-2.0
/**
 * Print Proof: put a plan on a sheet, then check the printed sheet against the model.
 * A storage room drawn in the middle of an office prints its name and number on top of the
 * office's, so the proof reports two collisions. A separate sheet note crosses the left border.
 * The proof also gives the sheet's print hash: keep it with the checked page to tell later which pages changed.
 */
import { building, defineScript, documents, drafting, units } from "@permitzip/bim-script";

// Keep the example clear of existing Showcase labels and crop to just these rooms.
const at = (x: number, y: number) => ({ x: units.ft(2100 + x), y: units.ft(1400 + y) });
const square = (x: number, y: number, w: number) => [
  at(x, y), at(x + w, y), at(x + w, y + w), at(x, y + w),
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
    const plan = documents.planView(ctx, { level, name: "Proof Level - Plan", scale: 48, crop: { from: at(0, 0), to: at(16, 16) } });
    const sheet = documents.sheet(ctx, { number: "A-901", name: "PRINT PROOF SAMPLE", discipline: "architecture" });
    documents.place(ctx, sheet, plan, { x: units.mm(300), y: units.mm(250) });
    // The built-in ARCH D border is 12.7 mm in. Keep the note clear of the plan.
    drafting.note(ctx, { view: sheet, at: { x: units.mm(8), y: units.mm(60) }, width: units.mm(120), text: "VERIFY CLEARANCES" });
    const proof = documents.proofSheet(ctx, sheet, { kinds: ["collision", "note_overhang"] });
    ctx.report(`Sheet ${proof.sheetNumber}: ${proof.counts.collision} label collision(s), ${proof.counts.note_overhang} note overhang(s)`, proof);
    // The hash covers the native drawing. Check linked backgrounds, host-supplied pictures and the finished PDF separately.
    const first = documents.pageRevisionSet([], [proof]);
    ctx.report("Page register", first);
    ctx.report("Recheck", documents.pageRevisionSet(first.latest, [documents.proofSheet(ctx, sheet)]));
    ctx.report(`Sheet ${proof.sheetNumber} print hash`, proof.printHash);
  },
});
