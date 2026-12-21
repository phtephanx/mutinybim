import type { Command } from "@permitzip/bim-kernel";

/**
 * Showcase sheet G-708: branch from a branch and merge branch into branch
 * (#1339). The demo server seeds a "Unified construction set" branch from
 * Main and a "Plumbing (condensate interface)" branch from it, each with its
 * own edit, so the walkthrough runs on real hosted branches. A third branch,
 * "Levels rework (per building)", removes a mezzanine the unified set drew a
 * wall on after it started: merging it is a conflict, never an orphan (#1402). A fourth,
 * "Facade rework (storefront)", changes the storefront wall the unified set pinned after
 * it started: the preview names the pinned wall (`locked_on_target`) before anyone
 * approves, and `ours` keeps the unified set's copy while the rest lands. The conflict
 * words name the branches, never Main (step 9). Main only
 * changes through the reviewed merge (`branches.proposeMerge`).
 */
export const SHOWCASE_UNIFIED_BRANCH = "Unified construction set";
export const SHOWCASE_TRADE_BRANCH = "Plumbing (condensate interface)";
/** #1402: a branch of the unified set that removes the demo mezzanine the unified set drew a wall on after it started. */
export const SHOWCASE_LEVELS_BRANCH = "Levels rework (per building)";
/** The demo level the levels branch removes; the unified set draws SHOWCASE_MEZZANINE_WALL on it after the fork. */
export const SHOWCASE_MEZZANINE_LEVEL = "lvl-g708-mezzanine";
export const SHOWCASE_MEZZANINE_WALL = "wall-g708-mezzanine";
/** A branch of the unified set that thickens the storefront wall and adds a canopy wall; the unified set pins the storefront wall after it starts. */
export const SHOWCASE_FACADE_BRANCH = "Facade rework (storefront)";
/** The unified set's storefront wall, pinned there (existing conditions, "Pinned by user") after the facade branch starts. */
export const SHOWCASE_STOREFRONT_WALL = "wall-g708-storefront";
/** The facade branch's new canopy wall: it lands when the storefront wall is kept with ours. */
export const SHOWCASE_CANOPY_WALL = "wall-g708-canopy";

/** Re-parent on merge (G-708 step 11): a branch the demo server merges into Main while a branch started from it is still open. */
export const SHOWCASE_MERGED_PARENT_BRANCH = "Ceiling grid (merged into Main)";
/** The open branch started from SHOWCASE_MERGED_PARENT_BRANCH before it merged: its work now goes to Main. */
export const SHOWCASE_MERGED_CHILD_BRANCH = "Ceiling heights (parent merged)";
/** The level the merged parent created; its open child raised it (a 10'-0" ceiling callout). */
export const SHOWCASE_CEILING_LEVEL = "lvl-g708-ceiling";

export function branchMergeIntoShowcaseCommands(): readonly Command[] {
  const sheetId = "sheet-g708-branch-merge-into";
  const paragraph = (text: string, bold = false) => ({ runs: [{ text, bold }] });
  return [
    {
      type: "create_sheet",
      sheetId,
      number: "G-708",
      name: "SCRIPT BRANCH MERGE",
      discipline: "general",
      group: "Coordination",
      sortOrder: 708,
      titleBlock: "ansi_b_mutinybim",
    },
    { type: "add_drawing_item", itemId: "g708-frame", ownerId: sheetId, shape: "rect", points: [{ x: 20, y: 20 }, { x: 336, y: 235 }] },
    { type: "add_drawing_item", itemId: "g708-hdr-rule", ownerId: sheetId, shape: "line", points: [{ x: 20, y: 37 }, { x: 336, y: 37 }] },
    {
      type: "create_text_note",
      itemId: "note-g708-branch-merge-into",
      ownerId: sheetId,
      at: { x: 28, y: 26 },
      width: 300,
      textSize: 3.9,
      paragraphs: [
        paragraph("SCRIPT BRANCH TO BRANCH MERGE  /  SYNTHETIC AND NOT ISSUED", true),
        paragraph(""),
        paragraph("INTEGRATE TRADES ON A SHARED BRANCH BEFORE MAIN", true),
        paragraph(`1. Run the branch-merge-into example (step "inspect"). "${SHOWCASE_TRADE_BRANCH}" lists "${SHOWCASE_UNIFIED_BRANCH}" as its parent.`),
        paragraph(`2. Step "fork" starts another trade branch from "${SHOWCASE_UNIFIED_BRANCH}" with branches.create(ctx, { name, from }).`),
        paragraph(`3. Step "merge" merges "${SHOWCASE_TRADE_BRANCH}" into "${SHOWCASE_UNIFIED_BRANCH}". The preview lists new, changed and removed records and any conflicts. Approval is required by default. The merge lands as one revision on the unified set with the same element ids.`),
        paragraph("4. A conflict (both branches changed the same field) comes back with the element's id, kind and name and each field. A short value is given whole; a long list comes as counts with a few added and removed ids, never three copies. Run again with resolutions: ours keeps the target, theirs takes the source."),
        paragraph("5. A second merge carries only the trade branch's newer changes. Step \"rebase\" pulls the unified set's changes into the trade branch."),
        paragraph("6. A merge into Main is refused: Main only changes through branches.proposeMerge, reviewed by the engineer of record. Main is not changed by any step on this sheet."),
        paragraph(`7. Merge "${SHOWCASE_LEVELS_BRANCH}" into "${SHOWCASE_UNIFIED_BRANCH}": it removes the G-708 mezzanine level, but the unified set drew a wall on it after the branch started. The preview is a conflict on the level with the wall's id in dependentIds, and nothing lands; ours keeps the level. A merge never leaves walls or slabs on a level that is gone.`),
        paragraph(`8. Merge "${SHOWCASE_FACADE_BRANCH}" into "${SHOWCASE_UNIFIED_BRANCH}": the unified set pinned the storefront wall the facade thickens. The preview names it as locked_on_target with who pinned it, since landing it would be refused. Unlock it there (building.unlock), or keep the unified set's copy with { elementId: "${SHOWCASE_STOREFRONT_WALL}", choose: "ours" }; the canopy wall still lands, and the answer reports which resolutions applied.`),
        paragraph(`9. Merge the other way, "${SHOWCASE_UNIFIED_BRANCH}" into "${SHOWCASE_LEVELS_BRANCH}": the unified set's mezzanine wall uses the level the levels branch removed. The conflict names "${SHOWCASE_LEVELS_BRANCH}" as the branch that removed it, never Main, and says to resolve it with ours, theirs or custom, then preview the merge again.`),
        paragraph("10. Branch approvals. Agent work asks for approval by default. On Main the owner can allow unattended edits, deletes, merges and rebases on verified development branches with branches.setApprovals. The preview says lands_without_approval. Main, sign-offs, exports and closing a branch still ask."),
        paragraph(`11. A branch whose parent merged into Main goes to Main. "${SHOWCASE_MERGED_CHILD_BRANCH}" was started from "${SHOWCASE_MERGED_PARENT_BRANCH}", which has since merged into Main. On it, step "onto-main" rebases it onto Main from where it started, so its raised ceiling level is kept and only a Main change to the same field would conflict; branches.proposeMerge proposes it into Main, before or after the rebase. A parent closed without merging keeps its children on it.`),
      ],
    },
  ];
}
