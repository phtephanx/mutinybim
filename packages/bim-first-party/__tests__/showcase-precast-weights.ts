// SPDX-License-Identifier: Apache-2.0
// S-601 models only rectangular envelopes. None of these nine members has a
// catalogue weight. A new warning elsewhere must still fail the Showcase checks.
const S601_WEIGHT_WARNINGS = ["IT-1", "IT-2", "DT-1", "DT-2", "E-1", "PC-1", "PC-2", "PC-3", "PC-4"].map(
  (mark) => `${mark}'s section "${mark.startsWith("PC-") ? "" : mark}" isn't in the catalogue, so its own weight isn't counted`,
).sort();

// S-506's own-section steel (#923): the angle and the two columns name no catalogue section, so the load path, which
// weighs a member by its catalogue section, can't weigh them. (Their takeoff measures them by their outline.)
const S506_WEIGHT_WARNINGS = [
  `SO-C1's section "" isn't in the catalogue, so its own weight isn't counted`,
  `SO-C2's section "" isn't in the catalogue, so its own weight isn't counted`,
  `SO-L1's section "L4X3X3/8" isn't in the catalogue, so its own weight isn't counted`,
];

/**
 * S-510's tubes name no catalogue section, so the load path, which weighs a member by its catalogue section, can't weigh
 * them: HSS self-weight is not counted yet. (Their takeoff measures them by their net outline.)
 */
const S510_WEIGHT_WARNINGS = [
  `HT-B1's section "HSS8X4X1/4" isn't in the catalogue, so its own weight isn't counted`,
  `HT-B2's section "8x4 bar" isn't in the catalogue, so its own weight isn't counted`,
  `HT-C1's section "" isn't in the catalogue, so its own weight isn't counted`,
  `HT-C2's section "" isn't in the catalogue, so its own weight isn't counted`,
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

/** S-529's HSS8X8X1/2 column: the steel catalogue lists wide flanges only, so the tube's own weight isn't counted. */
const S529_WEIGHT_WARNINGS = [`C529's section "HSS8X8X1/2" isn't in the catalogue, so its own weight isn't counted`];

/** S-532 copies plain rectangular sections. Neither bay has a catalogue self-weight. */
const S532_WEIGHT_WARNINGS = [
  ...[1, 2].map((n) => `MV-G${n}'s section "Beam" isn't in the catalogue, so its own weight isn't counted`),
  ...[1, 2, 3, 4].map((n) => `MV-C${n}'s section "" isn't in the catalogue, so its own weight isn't counted`),
];


// S-522 intentionally ends both joists at the girder without specifying
// support. Neither the crossing nor the editing demonstration transfers load.
const S522_SUPPORT_WARNINGS = ["EN-J1", "EN-J2"].map(
  (mark) => `${mark}'s end meets EN-G1, but a crossing alone is not support. Set struct.end_support to the girder id only if the connection is confirmed.`,
);

/** S-602's conceptual steel states no catalogue section, on purpose. */
const S602_WEIGHT_WARNINGS = [
  ...["SG-1", "SG-2", "SB-1", "SB-2"].map((mark) => `${mark}'s section "${mark}" isn't in the catalogue, so its own weight isn't counted`),
  ...["SC-1", "SC-2", "SC-3", "SC-4"].map((mark) => `${mark}'s section "" isn't in the catalogue, so its own weight isn't counted`),
];

/** Every reported problem, so missing warnings and unexpected ones both fail. */
export const SHOWCASE_LOAD_PATH_WARNINGS: readonly string[] = [
  ...S602_WEIGHT_WARNINGS, ...S601_WEIGHT_WARNINGS, ...S506_WEIGHT_WARNINGS, ...S510_WEIGHT_WARNINGS, ...S508_WEIGHT_WARNINGS,
  ...S520_WEIGHT_WARNINGS, ...S522_WEIGHT_WARNINGS, ...S522_SUPPORT_WARNINGS, ...S529_WEIGHT_WARNINGS, ...S532_WEIGHT_WARNINGS,

].sort();
