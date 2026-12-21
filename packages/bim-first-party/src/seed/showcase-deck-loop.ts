// SPDX-License-Identifier: Apache-2.0
import { type Command, type ScheduleDefinitionV2, type Vec2 } from "@permitzip/bim-kernel";
import { RAILING_KIND } from "@permitzip/bim-pack-architecture";

/**
 * A-1093: a raised deck read two ways a script gets wrong.
 *
 * - The deck slab has an open light well cut through it. A slab keeps its
 *   holes in `placement.holes`, not beside `outline`, so a total read from
 *   the outline alone counts the well as deck. `building.planArea` reads the
 *   outline with its holes: gross, hole and net area, the net being the
 *   slab's `qto.area` the schedule on the sheet shows.
 * - A picket railing runs all the way round the deck as one closed loop
 *   (`building.railing({ points, closed: true })`), and a glass guard runs
 *   round the light well the same way: one continuous railing each, one post
 *   at every corner, not one railing per side.
 *
 * The note on the sheet is worked out from the model. Synthetic, far from
 * the campus, in its own group shown only on A-1093.
 */
const FT = 304.8;
const IN = 25.4;
const X0 = 400_000;
const Y0 = -360_000;
// Whole feet land on tenths of a millimetre, the precision a railing path is stored to.
const at = (xFt: number, yFt: number): Vec2 => ({ x: X0 + xFt * FT, y: Y0 + yFt * FT });
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];

export const DECK_LOOP_GROUP = "group-a1093-deck-loop";
export const DECK_LOOP_VIEW = "view-a1093-deck-plan";
export const DECK_LOOP_AREA_VIEW = "view-a1093-deck-area";
export const DECK_LOOP_RAILINGS_VIEW = "view-a1093-deck-railings";
export const DECK_LOOP_SHEET = "sheet-a1093-deck-loop";
export const DECK_LOOP_IDS = { deck: "a1093-deck", fence: "a1093-rail-deck", wellGuard: "a1093-rail-well" } as const;

/** Deck 28 × 18 ft; light well 6 × 10 ft; deck top 30 in above Level 1. */
const DECK = rect(0, 0, 28, 18);
const WELL = rect(16, 4, 22, 14);
const DECK_TOP_MM = Math.round(30 * IN);

function railing(elementId: string, corners: readonly Vec2[], style: "picket" | "glass", mark: string): Command {
  return {
    type: "create_element",
    elementId,
    levelId: "L1",
    kind: RAILING_KIND,
    // A closed loop travels as its corners, the first not repeated: a polyline placement, as building.railing sends it.
    placement: { kind: "polyline", points: [...corners], closed: true },
    size: { heightMm: Math.round(42 * IN) },
    values: {
      "architecture.railing_style": style,
      "architecture.railing_height_mm": Math.round(42 * IN),
      "architecture.post_spacing_mm": Math.round(6 * FT),
      "architecture.base_offset_mm": DECK_TOP_MM,
      mark,
    },
  };
}

export const DECK_AREA_SCHEDULE: ScheduleDefinitionV2 = {
  name: "A-1093 DECK AREA",
  source: { kind: "classes", classes: ["arch.slab"], includeSubclasses: true },
  columns: [
    { id: "mark", kind: "field", path: "mark", heading: "MARK" },
    { id: "qto.area", kind: "field", path: "qto.area", heading: "AREA (LESS HOLES)", unit: "ft2" },
  ],
  filters: [{ path: "group_id", op: "equals", value: DECK_LOOP_GROUP }],
  sort: [{ path: "mark", direction: "asc" }],
  groups: [],
  grandTotals: false,
  itemize: true,
  presentation: { kind: "list" },
  display: { textSizeMm: 2.3, emptyText: "NONE" },
};

export const DECK_RAILING_SCHEDULE: ScheduleDefinitionV2 = {
  name: "A-1093 DECK RAILINGS",
  source: { kind: "classes", classes: ["arch.railing"], includeSubclasses: true },
  columns: [
    { id: "mark", kind: "field", path: "mark", heading: "MARK" },
    { id: "railing_style", kind: "field", path: "railing_style", heading: "STYLE" },
    { id: "length", kind: "field", path: "length", heading: "LENGTH" },
    { id: "railing_posts", kind: "field", path: "railing_posts", heading: "POSTS" },
  ],
  filters: [{ path: "group_id", op: "equals", value: DECK_LOOP_GROUP }],
  sort: [{ path: "mark", direction: "asc" }],
  groups: [],
  grandTotals: false,
  itemize: true,
  presentation: { kind: "list" },
  display: { textSizeMm: 2.3, emptyText: "NONE" },
};

/** The deck with its light well and the two closed railings. */
export function showcaseDeckLoop(): readonly Command[] {
  return [
    { type: "create_group", groupId: DECK_LOOP_GROUP, name: "A-1093 Deck Railing Loop and Net Area", description: "A raised deck with a light well, a closed railing round each; shown only on A-1093.", defaultVisibility: "hide" },
    {
      type: "create_element", elementId: DECK_LOOP_IDS.deck, kind: "slab", levelId: "L1", typeId: "type-slab-concrete",
      placement: { kind: "area", outline: DECK, holes: [[...WELL].reverse()] },
      baseOffsetMm: DECK_TOP_MM,
      size: { thicknessMm: Math.round(6 * IN) },
      values: { mark: "A1093 DECK" },
    },
    railing(DECK_LOOP_IDS.fence, DECK, "picket", "A1093 GR-1"),
    railing(DECK_LOOP_IDS.wellGuard, WELL, "glass", "A1093 GR-2"),
    { type: "assign_elements_to_group", groupId: DECK_LOOP_GROUP, ids: Object.values(DECK_LOOP_IDS) },
  ];
}

/** The live schedules own all measurements so changes and display units reach the sheet. */
export function showcaseDeckLoopSheet(): readonly Command[] {
  return [
    {
      type: "create_view", viewId: DECK_LOOP_VIEW, name: "Raised deck, light well and railing loops", viewType: "floor_plan",
      crop: { min: at(-4, -4), max: at(32, 22) },
      props: { level: "Level 1", discipline: "architecture", scale: 64, groupDisplay: { [DECK_LOOP_GROUP]: "show" } },
    },
    { type: "create_view", viewId: DECK_LOOP_AREA_VIEW, name: "A-1093 Deck Area", viewType: "schedule", props: { discipline: "architecture", scheduleV2: DECK_AREA_SCHEDULE } },
    { type: "create_view", viewId: DECK_LOOP_RAILINGS_VIEW, name: "A-1093 Deck Railings", viewType: "schedule", props: { discipline: "architecture", scheduleV2: DECK_RAILING_SCHEDULE } },
    {
      type: "create_sheet", sheetId: DECK_LOOP_SHEET, number: "A-1093", name: "DECK RAILINGS & NET AREA", discipline: "architecture",
      group: "Architectural", sortOrder: 1093, titleBlock: "ansi_b_mutinybim",
    },
    { type: "place_viewport", viewportId: "vp-a1093-plan", sheetId: DECK_LOOP_SHEET, viewId: DECK_LOOP_VIEW, center: { x: 112, y: 180 }, scale: 64, title: "none" },
    { type: "place_viewport", viewportId: "vp-a1093-deck-area", sheetId: DECK_LOOP_SHEET, viewId: DECK_LOOP_AREA_VIEW, center: { x: 263, y: 120 } },
    { type: "place_viewport", viewportId: "vp-a1093-railings", sheetId: DECK_LOOP_SHEET, viewId: DECK_LOOP_RAILINGS_VIEW, center: { x: 263, y: 165 } },
    {
      type: "create_text_note", itemId: "note-a1093-deck-loop", ownerId: DECK_LOOP_SHEET, at: { x: 19, y: 20 },
      width: 165, textSize: 2.5,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: NET SLAB AREA AND CLOSED RAILING LOOPS", bold: true }] },
        { runs: [{ text: "NET AREA", bold: true }] },
        { runs: [{ text: "The deck area schedule subtracts the light well from the outer footprint. The guard surrounds the opening, which stays clear through the deck." }] },
        { runs: [{ text: "In BIMScript, building.planArea reads the outline and openings together and reports gross, opening and net area." }] },
        { runs: [{ text: "CLOSED RAILINGS", bold: true }] },
        { runs: [{ text: "GR-1 follows the outside edge with pickets. GR-2 uses glass around the light well. The railing schedule includes the closing side and counts the first corner post once." }] },
        { runs: [{ text: "In BIMScript, use building.railing with closed: true or repeat the first point to close the path. Demonstration only. Do not use for construction." }] },
      ],
    },
  ];
}
