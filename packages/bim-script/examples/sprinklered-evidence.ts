// SPDX-License-Identifier: Apache-2.0
/** Station 0 is a synthetic review exercise. Printed notes capture the current decision. */
import { building, checks, defineScript, documents, drafting } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { kinds: ["determination", "sheet"], ids: ["note-station-0-sprinkler-review"] },
  parameters: {},
  run(ctx) {
    const sheetId = "sheet-station-0-sprinkler-review";
    const itemId = "note-station-0-sprinkler-review";
    const sheet = ctx.model.find(sheetId);
    const note = ctx.model.find(itemId);
    if (sheet || note) {
      if (sheet?.kind !== "sheet" || sheet.number !== "G-165" || note?.kind !== "drawing_item" || note.ownerId !== sheetId) {
        throw new Error("Check the Station 0 sheet and note before refreshing the example.");
      }
    } else if (checks.sprinklered(ctx).status === "missing") {
      building.setSprinklered(ctx, {
        sprinklered: true, state: "specified", source: "Station 0 specification FP-01",
        decidedBy: "Sample reviewer", reasoning: "The design calls for sprinklers. Field evidence is pending.",
      });
    }
    const review = checks.sprinklered(ctx, ["Area review assumption", "Egress review assumption"]);
    ctx.report("Sprinkler evidence", review);
    ctx.label("Print the sprinkler evidence on two Station 0 review notes");
    ctx.note({ publicNote: "Carry the current evidence stage into the synthetic code review." });
    const paragraphs = [
      { runs: [{ text: "STATION 0 • DESIGN ASSUMPTIONS", bold: true }] },
      ...review.notes.map((note) => ({ runs: [{ text: note.printed }] })),
      { runs: [{ text: "Evidence source — " + (review.source ?? "Pending review") }] },
      { runs: [{ text: "This snapshot records an assumption. It does not establish compliance." }] },
    ];
    if (note) {
      drafting.editNote(ctx, { note: itemId, paragraphs });
    } else {
      documents.sheet(ctx, { id: sheetId, number: "G-165", name: "STATION 0 CODE REVIEW", discipline: "general" });
      ctx.edit({ type: "create_text_note", itemId, ownerId: sheetId, at: { x: 41, y: 58 }, width: 650, paragraphs });
    }
  },
});
