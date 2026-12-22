import { defineScript, documents, drafting, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { kinds: ["sheet", "drawing_item"] },
  parameters: {},
  run(ctx) {
    const { mm } = units;
    const titleBlockRow = documents.titleBlockDefinition({
      // Permanent printed rules are independent of the nonprinting guide grid.
      borderStyles: { left: "dashed", top: "hidden", right: "hidden", bottom: "hidden", strip: "dashed" },
      alignmentGuides: { columns: 4, rows: 3, centerlines: true },
      slots: [{ kind: "revisions" }, { kind: "sheet_id", heightMm: 30, titleCapMm: 3, numberCapMm: 9 }],
    });
    const sheet = documents.sheet(ctx, { number: "G-GRID", name: "Layout", titleBlockRow, showAlignmentGuides: true });
    const grid = documents.alignmentGuides(ctx, sheet);
    if (!grid) throw new Error("Show alignment guides on the sheet.");
    const x = grid.columns[1]!;
    drafting.note(ctx, { view: sheet, at: { x: mm(x), y: mm(grid.rows[1]!) }, width: mm(grid.columns[3]! - x), text: "TWO COLUMN NOTE" });
    ctx.report("Column boundaries", grid.columns);
    ctx.note({ publicNote: "Demonstrate the sheet layout on a synthetic example." });
    ctx.label("Place a note across two columns");
  },
});
