import type { Command } from "@permitzip/bim-kernel";

/**
 * Showcase sheet G-711: automated checks on a merge proposal, like CI on a
 * pull request. The demo server seeds the branch "Merge checks demo (CRAH
 * relocation)" from Main with edits a reviewer should hear about before
 * reading it: a second CRAH placed on top of CRAH-1 (a clash) and a new sheet
 * whose client line can't fit its title block (a Print Proof error).
 * Proposing it with `branches.proposeMerge` runs the checks and attaches them
 * to the proposal; Propose merge in the editor shows the same checks. Target
 * branch rules can require passing checks before merging.
 */
export const SHOWCASE_CHECKS_BRANCH = "Merge checks demo (CRAH relocation)";

/** The duplicate CRAH the checks branch places over CRAH-1, and the sheet it adds. */
export const SHOWCASE_CHECKS_PART = "dc-crah-1-relocated";
export const SHOWCASE_CHECKS_SHEET = "sheet-m711-crah-relocation";

export function mergeChecksShowcaseCommands(): readonly Command[] {
  const sheetId = "sheet-g711-merge-checks";
  const paragraph = (text: string, bold = false) => ({ runs: [{ text, bold }] });
  return [
    {
      type: "create_sheet",
      sheetId,
      number: "G-711",
      name: "MERGE PROPOSAL CHECKS",
      discipline: "general",
      group: "Coordination",
      sortOrder: 711,
      titleBlock: "ansi_b_mutinybim",
    },
    { type: "add_drawing_item", itemId: "g711-frame", ownerId: sheetId, shape: "rect", points: [{ x: 20, y: 20 }, { x: 336, y: 235 }] },
    { type: "add_drawing_item", itemId: "g711-hdr-rule", ownerId: sheetId, shape: "line", points: [{ x: 20, y: 36 }, { x: 336, y: 36 }] },
    {
      type: "create_text_note",
      itemId: "note-g711-merge-checks",
      ownerId: sheetId,
      at: { x: 28, y: 26 },
      width: 300,
      textSize: 3.9,
      paragraphs: [
        paragraph("AUTOMATED CHECKS ON A MERGE PROPOSAL  /  SYNTHETIC AND NOT ISSUED", true),
        paragraph(""),
        paragraph("LIKE CI ON A PULL REQUEST: THE REVIEWER SEES THE FINDINGS FIRST", true),
        paragraph(`1. Switch to the branch "${SHOWCASE_CHECKS_BRANCH}". It overlaps CRAH-1, revises eight sheets and adds M-711 with an oversized client line.`),
        paragraph("2. Open Propose merge to Main. In Automated checks, verify a clash and nine sheets checked. Print Proof on the ninth sheet, M-711, catches the title block error after the first eight sheets."),
        paragraph("3. Run branches.proposeMerge(ctx) with the merge-proposal-checks example, step \"propose\". On hosted MutinyBIM, inspect proposal.check_results.top for the M-711 error. The preview submits nothing. A person approves each apply."),
        paragraph("4. Check the source revision and comparison revisions in Automated checks and each branch’s proposal.checks.scope in branches.list(ctx). Only the source is checked. Rebase and refresh to include target changes."),
        paragraph("5. If the target requires passing checks, fix errors before merging. The hosted branch author or owner can run step \"propose\" again to refresh a stale pull request. Check the discussion version and both revisions before approving the refresh."),
        paragraph("6. On a disposable branch, move a viewport over a sheet edge. Preview the merge and find its sheet in Print Proof. Remove a wall opening around a duct and check the wall for a new clash."),
        paragraph("7. On a hosted model, inspect mergePolicy in the model-pull-requests example. Under Pull requests, the owner can use Branch rules to allow owner merges or name merge admins for a destination. Required reviews and checks still apply."),
        paragraph("8. Preview resolve-sheet-number. DEMO-B renders by number even when another sheet has that title."),
      ],
    },
  ];
}
