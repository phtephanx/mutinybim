/**
 * Print a single vector PDF from the saved Showcase M-101 plan and schedules.
 * On a different project use its first sheet. A project without sheets has
 * nothing to export. No model changes or issue marks are made.
 */
import { defineScript, documents } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { kinds: ["sheet"] },
  parameters: {},
  run(ctx) {
    const sheets = ctx.model.ofKind("sheet");
    const sheet = sheets.find(s => s.number === "M-101") ?? sheets[0];
    if (!sheet) {
      ctx.report("Sheet PDF", "Save a sheet before exporting a PDF.");
      return;
    }
    documents.exportModel(ctx, { format: "pdf", scope: { sheet: sheet.id } });
  },
});
