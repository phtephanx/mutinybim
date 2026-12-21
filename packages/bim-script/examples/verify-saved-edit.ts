// SPDX-License-Identifier: Apache-2.0
/** Apply on a disposable model. Check verification.evidence against the saved revision. */
import { defineScript, documents } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { kinds: ["sheet"] },
  parameters: {},
  run(ctx) {
    const itemId = "note-saved-edit-exercise";
    const ownerId = ctx.model.ofKind("sheet").find(sheet => sheet.id === "sheet-g025-title")?.id
      ?? documents.sheet(ctx, { number: "QA-125", name: "Saved edit exercise", discipline: "general" });
    ctx.note({ publicNote: "Place a draft note so reviewers can compare the approved edit with the independently reopened sheet." });
    ctx.label("Add one draft note for independent readback");
    ctx.edit({ type: "create_text_note", itemId, ownerId, at: { x: 28, y: 189 }, width: 290,
      paragraphs: [{ runs: [{ text: "Draft note for the saved edit exercise." }] }] });
    ctx.report("Expected note", { itemId, ownerId });
  },
});
