// SPDX-License-Identifier: Apache-2.0
/** One native vector PDF in the requested order. This is a review print of the saved model. */
import { defineScript, documents } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { kinds: ["sheet"] },
  parameters: {},
  run(ctx) {
    const saved = ctx.model.ofKind("sheet");
    const pair = ["M-201", "M-101"];
    const sheets = pair.every(number => saved.some(s => s.number === number))
      ? pair : saved.slice(0, 2).map(s => s.id);
    if (sheets.length < 2) {
      ctx.report("Sheet set", "Save at least two sheets to try this example.");
      return;
    }
    documents.exportModel(ctx, { format: "pdf", scope: { sheets }, fileName: "Review.pdf" });
  },
});
