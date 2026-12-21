/**
 * @jest-environment node
 *
 * The shared change summary marks a step as touching locks or sign-offs by
 * its command name or whole `_`-separated words, never by a substring:
 * "block" is not "lock" (#1418 review).
 */
import { isSignoffStep } from "@permitzip/bim-mcp";

describe("isSignoffStep: whole command words, never substrings", () => {
  it("does not mistake an ordinary sheet edit or a longer word for a sign-off", () => {
    for (const type of [
      "add_field_block", "edit_field_block", "create_sheet", "create_text_note", "add_drawing_item",
      "set_system_design", "assign_elements_to_group", "set_element_values", "delete_elements",
      // Hypothetical longer words that merely contain a guarded word.
      "unblock_door", "set_sealant_type", "set_signage_text", "add_tissue_box", "set_acceptance_criteria_note",
    ]) {
      expect([type, isSignoffStep(type)]).toEqual([type, false]);
    }
  });

  it("still marks every real lock, approval, sign-off, issue and accepted-finding step", () => {
    for (const type of [
      "lock_elements", "unlock_elements", "lock_category", "lock_group", "set_element_locks",
      "set_branch_approvals", "record_finding_disposition", "record_issued_artifact", "accept_derived_zone",
      "lineage_accept_back", "freeze_stage", "review_submittal",
      // Hypothetical steps named with a guarded whole word.
      "sign_off_sheet", "record_signoff", "seal_drawing", "approve_submittal", "retract_issue",
    ]) {
      expect([type, isSignoffStep(type)]).toEqual([type, true]);
    }
  });
});
