// SPDX-License-Identifier: Apache-2.0
import { titleBlockRowSchema, type Command, type TitleBlockRow } from "@permitzip/bim-kernel";

/**
 * G-061: the sheet edits a script makes with the kit, drawn with the same
 * commands the helpers send (packages/bim-script/examples/sheet-layout-edits.ts):
 *
 * - `documents.place` then `documents.moveViewport` (`place_viewport`, then
 *   `move_viewport` 25 mm right and 45 mm DOWN: the sheet frame is paper mm
 *   from the top-left corner, y down, and a viewport's point is its centre);
 * - `documents.staticTable` then `documents.editStaticTable` (`create_view`,
 *   then one `set_view_properties` with the edited rows);
 * - `drafting.note` on the sheet (`create_text_note`, `at` its top-left corner);
 * - a custom title block strip, which `documents.inspectSheet` reports by its
 *   own name rather than the built-in ANSI B the sheet also stores.
 */
export const SHOWCASE_SHEET_SCRIPTING_SHEET_ID = "sheet-g061-sheet-scripting";

const SHEET = SHOWCASE_SHEET_SCRIPTING_SHEET_ID;
const PLAN = "view-g061-key-plan";
const TABLE = "view-g061-design-criteria";

export const showcaseSheetScriptingTitleBlock: TitleBlockRow = titleBlockRowSchema.parse({
  id: "showcase:title_block:sheet_scripting_strip",
  revision: 1,
  name: "Sheet Scripting Strip (ANSI B)",
  definition: {
    schema: 1,
    paperName: "ANSI B",
    paperMm: { x: 17 * 25.4, y: 11 * 25.4 },
    marginsMm: { top: 10, right: 10, bottom: 10, left: 12.7 },
    orientation: "right",
    stripWidthMm: 70,
    // Paper stays black on white.
    colors: { ink: "#000000", label: "#4D4D4D", accent: "#000000", tint: "#FFFFFF" },
    fonts: {
      display: { family: "Liberation Sans", weight: 700, file: "/mutinybim/fonts/LiberationSans-Bold.ttf", capHeight: 0.716 },
      displayBold: { family: "Liberation Sans", weight: 700, file: "/mutinybim/fonts/LiberationSans-Bold.ttf", capHeight: 0.716 },
      body: { family: "Liberation Sans", weight: 400, file: "/mutinybim/fonts/LiberationSans-Regular.ttf", capHeight: 0.716 },
    },
    lines: { borderMm: 0.7, dividerMm: 0.35, ruleMm: 0.18, accentRuleMm: 0.5 },
    slots: [
      {
        kind: "graphic",
        heightMm: 40,
        label: "Custom strip banner",
        lines: [{ x1: 4, y1: 12, x2: 66, y2: 12, weightMm: 0.35 }],
        texts: [
          { text: "CUSTOM TITLE BLOCK", x: 4, y: 8, capMm: 2.6, font: "displayBold", maxWidthMm: 62 },
          { field: "project_name", x: 4, y: 22, capMm: 2.2, font: "display", uppercase: true, maxWidthMm: 62 },
          { text: "documents.inspectSheet reports this strip", x: 4, y: 31, capMm: 1.6, font: "body", maxWidthMm: 62 },
        ],
      },
      { kind: "sheet_data", heightMm: 30 },
      {
        kind: "graphic",
        heightMm: 46,
        label: "Sheet number",
        texts: [
          { field: "sheet_title", x: 4, y: 8, capMm: 2.2, font: "display", uppercase: true, maxWidthMm: 62 },
          { template: "{sheet_number}", x: 35, y: 34, capMm: 10, anchor: "middle", font: "displayBold", maxWidthMm: 60 },
        ],
      },
    ],
  },
});

const placedAt = { x: 105, y: 95 };
const movedTo = { x: placedAt.x + 25, y: placedAt.y + 45 };

const criteria = (rows: readonly Readonly<Record<string, string>>[]) => ({
  name: "DESIGN CRITERIA (G-061)",
  source: {
    kind: "static" as const,
    columns: [
      { key: "item", label: "PARAMETER", align: "left" as const, widthMm: 40 },
      { key: "value", label: "BASIS", align: "left" as const, widthMm: 60 },
    ],
    rows: rows.map((r) => ({ ...r })),
  },
  columns: [
    { id: "item", kind: "field" as const, path: "item", heading: "PARAMETER", widthMm: 40 },
    { id: "value", kind: "field" as const, path: "value", heading: "BASIS", widthMm: 60 },
  ],
  filters: [],
  sort: [],
  groups: [],
  grandTotals: false,
  itemize: true,
  presentation: { kind: "list" as const },
  display: { textSizeMm: 2.5, emptyText: "—" },
});

/** The G-061 sheet: a moved key plan, an edited static table and a note on the sheet frame. */
export function showcaseSheetScripting(): readonly Command[] {
  return [
    {
      type: "create_sheet",
      sheetId: SHEET,
      number: "G-061",
      name: "SHEET SCRIPTING - LAYOUT EDITS",
      discipline: "general",
      group: "Coordination",
      titleBlock: "ansi_b_mutinybim",
      titleBlockRow: showcaseSheetScriptingTitleBlock,
      fields: { project_name: "Synthetic sheet scripting review" },
    },
    {
      type: "create_view",
      viewId: PLAN,
      name: "Level 1 - Key Plan (G-061)",
      viewType: "floor_plan",
      crop: { min: { x: 0, y: 0 }, max: { x: 18288, y: 9144 } },
      // A key plan: walls and openings only, no labels.
      props: {
        level: "Level 1",
        scale: 96,
        discipline: "architecture",
        hiddenCategories: ["tags", "dimensions", "opening_tags", "run_labels", "part_marks", "space_labels", "explicit_tags", "grids", "rooms",
          "duct", "duct_fitting", "pipe", "air_terminal", "equipment", "insulation", "electrical_devices", "lighting_fixtures", "electrical_equipment"],
      },
    },
    // documents.place(ctx, sheet, plan, { x: 105 mm, y: 95 mm }, 96): the plan's centre.
    { type: "place_viewport", viewportId: "vp-g061-key-plan", sheetId: SHEET, viewId: PLAN, center: placedAt, scale: 96 },
    // documents.moveViewport(ctx, vp, { by: { x: 25 mm, y: 45 mm } }): right and DOWN the sheet.
    { type: "move_viewport", viewportId: "vp-g061-key-plan", center: movedTo },
    // documents.staticTable(...), then documents.editStaticTable(...): Energy Code updated by a cell match,
    // the draft row removed, Occupancy added after the first row, in one set_view_properties.
    {
      type: "create_view",
      viewId: TABLE,
      name: "DESIGN CRITERIA (G-061)",
      viewType: "schedule",
      props: {
        discipline: "general",
        scheduleV2: criteria([
          { item: "Climate Zone", value: "4A" },
          { item: "Energy Code", value: "IECC 2018" },
          { item: "Draft row", value: "remove" },
        ]),
      },
    },
    {
      type: "set_view_properties",
      viewId: TABLE,
      props: {
        scheduleV2: criteria([
          { item: "Climate Zone", value: "4A" },
          { item: "Occupancy", value: "B (business)" },
          { item: "Energy Code", value: "IECC 2021" },
        ]),
      },
    },
    { type: "place_viewport", viewportId: "vp-g061-design-criteria", sheetId: SHEET, viewId: TABLE, center: { x: 280, y: 60 } },
    // drafting.note(ctx, { view: sheet, at: { x: 238 mm, y: 150 mm }, ... }): the note box's top-left corner.
    {
      type: "create_text_note",
      itemId: "note-g061-sheet-frame",
      ownerId: SHEET,
      at: { x: 238, y: 150 },
      width: 105,
      textSize: 2.4,
      paragraphs: [
        { runs: [{ text: "THE SHEET FRAME", bold: true }] },
        { runs: [{ text: "Paper mm from the sheet's TOP-LEFT corner, x right, y DOWN." }] },
        { runs: [{ text: `Key plan placed at its centre (${placedAt.x}, ${placedAt.y}), then documents.moveViewport by (25, 45): now (${movedTo.x}, ${movedTo.y}), lower on the sheet.` }] },
        { runs: [{ text: "Design criteria rows edited with documents.editStaticTable." }] },
        { runs: [{ text: "This note: drafting.note on the sheet, at its top-left corner (238, 150)." }] },
        { runs: [{ text: "Try the sheet-layout-edits example." }] },
      ],
    },
  ];
}
