// SPDX-License-Identifier: Apache-2.0
/** Apply on a disposable model. Check verification.evidence against the saved revision. */
import { defineScript, documents } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { kinds: ["sheet"] },
  parameters: { largeEdit: { type: "boolean", label: "Try a partial read with 60 numbered notes", default: false } },
  run(ctx, values) {
    const itemId = "note-saved-edit-exercise";
    const ownerId = ctx.model.ofKind("sheet").find(sheet => sheet.id === "sheet-g025-title")?.id
      ?? documents.sheet(ctx, { number: "QA-125", name: "Saved edit exercise", discipline: "general" });
    if (values.largeEdit) {
      ctx.note({ publicNote: "Compare the numbered notes on the reopened sheet with the IDs the agent checked." });
      ctx.label("Add 60 numbered notes for a partial read");
      for (let n = 1; n <= 60; n++) {
        const number = String(n).padStart(2, "0");
        ctx.edit({ type: "create_text_note", itemId: itemId + "-" + number, ownerId,
          at: { x: 28 + 5 * (n - 1), y: 189 }, width: 5, textSize: 2.4,
          paragraphs: [{ runs: [{ text: number }] }] });
      }
      ctx.report("Check after saving", { ownerId, notes: 60, expected: "Partial read. Reopen the sheet and check notes 01 through 60." });
      return;
    }
    ctx.note({ publicNote: "Place a draft note so reviewers can compare the approved edit with the independently reopened sheet." });
    ctx.label("Add one draft note for independent readback");
    ctx.edit({ type: "create_text_note", itemId, ownerId, at: { x: 28, y: 189 }, width: 290,
      paragraphs: [{ runs: [{ text: "Draft note for the saved edit exercise." }] }] });
    ctx.report("Expected note", { itemId, ownerId });
  },
});
