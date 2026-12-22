import type { Command } from "@permitzip/bim-kernel";

/**
 * Showcase sheet G-705: what an assistant's edit really does, read on the
 * approval. The apply-consequences example stages a rework of the print room
 * (room 105 on A-101) under a label that says less than it does; the preview
 * and the approval list the move and the delete anyway. Guidance only: the
 * sheet changes nothing in the model.
 */
export function approvalConsequencesShowcaseCommands(): readonly Command[] {
  const sheetId = "sheet-g705-approval-consequences";
  const paragraph = (text: string, bold = false) => ({ runs: [{ text, bold }] });
  return [
    {
      type: "create_sheet",
      sheetId,
      number: "G-705",
      name: "AI EDIT CONSEQUENCES",
      discipline: "general",
      group: "Coordination",
      sortOrder: 705,
      titleBlock: "ansi_b_mutinybim",
    },
    { type: "add_drawing_item", itemId: "g705-frame", ownerId: sheetId, shape: "rect", points: [{ x: 20, y: 20 }, { x: 336, y: 235 }] },
    { type: "add_drawing_item", itemId: "g705-hdr-rule", ownerId: sheetId, shape: "line", points: [{ x: 20, y: 40 }, { x: 336, y: 40 }] },
    {
      type: "create_text_note",
      itemId: "note-g705-approval-consequences",
      ownerId: sheetId,
      at: { x: 28, y: 26 },
      width: 300,
      textSize: 3.9,
      paragraphs: [
        paragraph("WHAT AN ASSISTANT'S EDIT REALLY DOES  /  SYNTHETIC AND NOT ISSUED", true),
        paragraph(""),
        paragraph("READ THE CONSEQUENCES, NOT THE LABEL", true),
        paragraph("1. Run the apply-consequences example on this Showcase with showcase on. It is labelled \"Tidy the print room\"."),
        paragraph("2. The preview's consequences list DELETES first: wall w-l1-print-s and its door D106 (room 105, A-101)."),
        paragraph("3. The move of wall w-l1-print-w shows under Moves, reshapes or resizes, with its start and end before and after."),
        paragraph("4. The approval shows the label as the agent's description and these consequences under it, flagged Deletes."),
        paragraph("5. Decline it. Nothing changes: the print room keeps both walls and door D106."),
        paragraph(""),
        paragraph("The consequences come from the staged steps and the model diff. A script reads the same with ctx.consequences()."),
      ],
    },
  ];
}
