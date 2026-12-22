/**
 * Add finite measurements in one unit. Missing data or numeric overflow
 * makes the result unknown. As usual, an empty sum is zero. The caller
 * decides whether an empty collection is meaningful in its model.
 *
 * Neumaier's compensated sum restores the small remainder lost at each
 * addition, including when the next addend is larger than the running sum.
 * Keep rounding for display out of subsequent comparisons.
 */
export function completeSum(values: Iterable<number | null | undefined>): number | null {
  let total = 0;
  let correction = 0;
  for (const value of values) {
    if (value == null || !Number.isFinite(value)) return null;
    const next = total + value;
    if (!Number.isFinite(next)) return null;
    correction += Math.abs(total) >= Math.abs(value) ? (total - next) + value : (value - next) + total;
    total = next;
  }
  const sum = total + correction;
  return Number.isFinite(sum) ? sum : null;
}
