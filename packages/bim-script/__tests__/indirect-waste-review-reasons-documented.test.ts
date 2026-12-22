/**
 * @jest-environment node
 *
 * plumbing.reviewIndirectWaste returns reason codes. verify_direction in
 * particular said nothing about what to verify, and no reference text listed
 * any of the codes. The reference now names each one and says what
 * verify_direction means, and the type documents the field.
 *
 * Fails on the old reference: it listed none of the codes.
 */
import { KIT_ENTRIES } from "../src/reference";

const REASONS = ["outside_opening", "at_or_below_rim", "below_minimum", "above_maximum", "verify_direction"];

describe("plumbing.reviewIndirectWaste reasons are documented", () => {
  const entry = KIT_ENTRIES.find((e) => e.name === "plumbing.reviewIndirectWaste");

  it("the reference names every reason the review can return", () => {
    expect(entry).toBeDefined();
    for (const reason of REASONS) expect(entry?.summary).toContain(reason);
  });

  it("says what verify_direction means and that nothing waives it", () => {
    expect(entry?.summary).toMatch(/verify_direction \(the selected end is not a plumb drop: it is level, rises or leans/);
    expect(entry?.summary).toMatch(/never clears a review and no option waives it/);
  });
});
