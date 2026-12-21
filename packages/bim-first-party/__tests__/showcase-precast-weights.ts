// SPDX-License-Identifier: Apache-2.0
// S-601 models only rectangular envelopes. None of these eight members has a
// catalogue weight. A new warning elsewhere must still fail the Showcase checks.
const S601_WEIGHT_WARNINGS = ["IT-1", "IT-2", "DT-1", "DT-2", "PC-1", "PC-2", "PC-3", "PC-4"].map(
  (mark) => `${mark}'s section "${mark.startsWith("PC-") ? "" : mark}" isn't in the catalogue, so its own weight isn't counted`,
).sort();

// S-506's own-section steel (#923): the angle and the two columns name no catalogue section, so the load path, which
// weighs a member by its catalogue section, can't weigh them. (Their takeoff measures them by their outline.)
const S506_WEIGHT_WARNINGS = [
  `SO-C1's section "" isn't in the catalogue, so its own weight isn't counted`,
  `SO-C2's section "" isn't in the catalogue, so its own weight isn't counted`,
  `SO-L1's section "L4X3X3/8" isn't in the catalogue, so its own weight isn't counted`,
];

/** S-508's timber frame (#1513) is the same: plain posts and beams with no catalogue section. */
const S508_WEIGHT_WARNINGS: readonly string[] = [
  ...[1, 2, 3, 4].map((n) => `TB-${n}'s section "TB-${n}" isn't in the catalogue, so its own weight isn't counted`),
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `TP-${n}'s section "" isn't in the catalogue, so its own weight isn't counted`),
];

/** S-520's four plain concrete columns (anchored footings) carry no catalogue section either. */
const S520_WEIGHT_WARNINGS: readonly string[] = [1, 2, 3, 4].map((n) => `X-C${n}'s section "" isn't in the catalogue, so its own weight isn't counted`);

/** S-522 uses three plain rectangular beams to demonstrate grip edits, with no catalogue weight. */
const S522_WEIGHT_WARNINGS = ["EN-G1", "EN-J1", "EN-J2"].map(
  (mark) => `${mark}'s section "Beam" isn't in the catalogue, so its own weight isn't counted`,
);

/** Every weight the load path says it leaves out on the Showcase, sorted. */
export const SHOWCASE_WEIGHT_WARNINGS: readonly string[] = [...S601_WEIGHT_WARNINGS, ...S506_WEIGHT_WARNINGS, ...S508_WEIGHT_WARNINGS, ...S520_WEIGHT_WARNINGS, ...S522_WEIGHT_WARNINGS].sort();
