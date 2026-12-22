/** @jest-environment node */
import { completeSum } from "../src/math/complete-sum";

describe("completeSum", () => {
  it("preserves small repeated quantities and cancellation", () => {
    expect(completeSum(Array<number>(10_001).fill(0.005))).toBe(50.005);
    expect(completeSum([1e16, 1, -1e16])).toBe(1);
    expect(completeSum([1, 1e16, -1e16])).toBe(1);
  });

  it("distinguishes zero and empty sums from invalid or incomplete input", () => {
    expect(completeSum([])).toBe(0);
    expect(completeSum([1, 0])).toBe(1);
    for (const value of [null, undefined, Infinity, -Infinity, NaN]) {
      expect(completeSum([1, value])).toBeNull();
    }
    expect(completeSum([Number.MAX_VALUE, Number.MAX_VALUE])).toBeNull();
  });
});
