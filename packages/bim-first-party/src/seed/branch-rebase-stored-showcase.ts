import type { Command, PartTypeDefinition } from "@permitzip/bim-kernel";

/**
 * Showcase sheet G-712: a branch rebase keeps a record the branch already
 * stores. The demo server seeds the branch "Access panels (stored material
 * name)" from Main with a part type whose body names its material by a
 * display name ("Aluminum"), as an older model server stored it before
 * material ids were checked. Saving that part type new is refused today.
 * Rebasing the branch onto Main after an unrelated Main change keeps the part
 * type exactly as stored and reports it as a warning; a record the rebase
 * changes is still checked and refused as before.
 */
export const SHOWCASE_STORED_BRANCH = "Access panels (stored material name)";

/** The part type the branch stores, and the display name its body names instead of a material id. */
export const SHOWCASE_STORED_TYPE = "showcase-ceiling-access-panel";
export const SHOWCASE_STORED_MATERIAL = "Aluminum";

/** The access panel type as the branch saves it (its body names no material until the older server's record replaces it). */
export const SHOWCASE_STORED_TYPE_DEFINITION: PartTypeDefinition = {
  familyName: "Ceiling Access Panel",
  typeName: "24 x 24 Hinged",
  category: "generic",
  source: { kind: "builtin", libraryVersion: "1" },
  typeParams: [],
  typeValues: {},
  instanceParams: [],
  connectors: [],
  geometry: [{ kind: "box", center: [0, 0, 13], size: [610, 610, 25] }],
  symbol: [{ kind: "rect", center: [0, 0], size: [610, 610], pen: "medium" }],
  tagFields: ["mark"],
};

export function branchRebaseStoredShowcaseCommands(): readonly Command[] {
  const sheetId = "sheet-g712-rebase-stored";
  const paragraph = (text: string, bold = false) => ({ runs: [{ text, bold }] });
  return [
    {
      type: "create_sheet",
      sheetId,
      number: "G-712",
      name: "REBASE STORED RECORDS",
      discipline: "general",
      group: "Coordination",
      sortOrder: 712,
      titleBlock: "ansi_b_mutinybim",
    },
    { type: "add_drawing_item", itemId: "g712-frame", ownerId: sheetId, shape: "rect", points: [{ x: 20, y: 20 }, { x: 336, y: 235 }] },
    { type: "add_drawing_item", itemId: "g712-hdr-rule", ownerId: sheetId, shape: "line", points: [{ x: 20, y: 40 }, { x: 336, y: 40 }] },
    {
      type: "create_text_note",
      itemId: "note-g712-rebase-stored",
      ownerId: sheetId,
      at: { x: 28, y: 26 },
      width: 300,
      textSize: 3.9,
      paragraphs: [
        paragraph("BRANCH REBASE KEEPS STORED RECORDS  /  SYNTHETIC AND NOT ISSUED", true),
        paragraph(""),
        paragraph("AN OLD RECORD THE REBASE NEVER CHANGES DOES NOT BLOCK IT", true),
        paragraph(`1. The branch "${SHOWCASE_STORED_BRANCH}" stores part type ${SHOWCASE_STORED_TYPE}. Its body names the material "${SHOWCASE_STORED_MATERIAL}", a display name an older server accepted. Saving it new is refused: name a material by its id.`),
        paragraph("2. On Main, change something unrelated, such as the branch approval rule (branches.setApprovals) or a level name."),
        paragraph("3. On the branch, run the branch-rebase-warnings example with step \"rebase\" (branches.rebase(ctx)). Approve the preview."),
        paragraph(`4. The result is saved with Main's change. Its warnings name ${SHOWCASE_STORED_TYPE} with the problem it already had; the part type stays exactly as stored.`),
        paragraph("5. A record the rebase changes, a conflict resolved to a stale value, or one Main's change breaks is still checked and refused as before. Fix the warned record on the branch, then propose the merge."),
        paragraph("Try a second copy from this branch (branches.create with from). Preview a rebase on the first branch. It names the child copy and stops before approval. Review the copy before merging or closing it."),
      ],
    },
  ];
}
