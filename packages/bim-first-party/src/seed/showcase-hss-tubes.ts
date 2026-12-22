// SPDX-License-Identifier: Apache-2.0
import { hollowRectangleSection, type Command, type ModelState, type ScheduleDefinitionV2 } from "@permitzip/bim-kernel";

/**
 * S-510: square and rectangular steel tubes (HSS) drawn hollow.
 *
 * A beam or column can carry a void (`sectionHole`) inside its own section
 * outline. It is drawn hollow in 3D, cut as a ring in plans and sections,
 * clashes as a ring and measures by its net area. Here, on Level 1, tops 10 ft
 * up:
 *
 * - HT-B1: an 8 x 4 in. tube with a 1/4 in. wall, 12 ft: 828 in3.
 * - HT-B2: a solid 8 x 4 in. bar beside it, 12 ft: 4,608 in3.
 * - HT-C1: a 6 x 6 in. tube column with a 3/8 in. wall, 10 ft.
 * - HT-C2: an 8 x 4 in. tube column, 1/4 in. wall, turned 30 degrees, 10 ft.
 *
 * Sheet S-510 holds a plan (the columns cut as rings), a section across both
 * beams (the tube is a ring, the bar is full) and a HSS TUBE TAKEOFF schedule.
 * Corners are square and the wall is the nominal one: drawn shape, not a
 * tabulated property, and engineering choices a licensed engineer confirms.
 *
 * Synthetic, in its own group, shown only on S-510.
 */

const FT = 304.8;
const IN = 25.4;
const X0 = 780_000;
const Y0 = 400_000;
const at = (x: number, y: number) => ({ x: X0 + x * FT, y: Y0 + y * FT });

export const HSS_TUBES_GROUP = "group-s510-hss-tubes";
export const HSS_TUBES_SHEET = "sheet-s510";
export const HSS_TUBES_PLAN_VIEW = "view-s510-plan";
export const HSS_TUBES_SECTION_VIEW = "view-s510-section";
export const HSS_TUBES_SCHEDULE_VIEW = "view-s510-takeoff";
export const HSS_TUBE_IDS = { tubeBeam: "s510-tube-beam", bar: "s510-bar", squareColumn: "s510-square-column", rectColumn: "s510-rect-column" } as const;

function tube(width: number, depth: number, wall: number, verticalDatum: "top" | "center") {
  const profile = hollowRectangleSection({ widthMm: width * IN, depthMm: depth * IN, wallMm: wall * IN, verticalDatum });
  if (!profile) throw new Error("Invalid S-510 section dimensions");
  return profile;
}

export const HSS8X4X1_4_BEAM = tube(4, 8, 0.25, "top");
export const HSS6X6X3_8_COLUMN = tube(6, 6, 0.375, "center");
export const HSS8X4X1_4_COLUMN = tube(4, 8, 0.25, "center");

/** The four members by mark. */
export const HSS_TUBE_TAKEOFF: ScheduleDefinitionV2 = {
  name: "HSS TUBE TAKEOFF",
  source: { kind: "classes", classes: ["struct.beam", "struct.column"], includeSubclasses: true },
  columns: [
    { id: "mark", kind: "field", path: "mark", heading: "MARK" },
    { id: "qto.length", kind: "field", path: "qto.length", heading: "LENGTH" },
    { id: "qto.volume", kind: "field", path: "qto.volume", heading: "STEEL", total: true },
  ],
  filters: [{ path: "group_id", op: "equals", value: HSS_TUBES_GROUP }],
  sort: [{ path: "mark", direction: "asc" }],
  groups: [],
  grandTotals: true,
  itemize: true,
  presentation: { kind: "list" },
  display: { textSizeMm: 2.3, emptyText: "—" },
};

/** The four members on Level 1. */
export function showcaseHssTubes(): readonly Command[] {
  const top = Math.round(10 * FT);
  return [
    { type: "create_element", elementId: HSS_TUBE_IDS.tubeBeam, levelId: "L1", kind: "beam", classId: "struct.beam_steel", label: "HSS8X4X1/4", placement: { kind: "line", start: at(0, 0), end: at(12, 0) }, baseOffsetMm: top, sectionOutline: [...HSS8X4X1_4_BEAM.outline], sectionHole: [...HSS8X4X1_4_BEAM.sectionHole], values: { mark: "HT-B1" } },
    { type: "create_element", elementId: HSS_TUBE_IDS.bar, levelId: "L1", kind: "beam", classId: "struct.beam_steel", label: "8x4 bar", placement: { kind: "line", start: at(0, 6), end: at(12, 6) }, baseOffsetMm: top, sectionOutline: [...HSS8X4X1_4_BEAM.outline], values: { mark: "HT-B2" } },
    { type: "create_element", elementId: HSS_TUBE_IDS.squareColumn, levelId: "L1", kind: "column", classId: "struct.column_steel", material: "steel", placement: { kind: "point", position: at(20, 0) }, size: { heightMm: top }, sectionOutline: [...HSS6X6X3_8_COLUMN.outline], sectionHole: [...HSS6X6X3_8_COLUMN.sectionHole], values: { mark: "HT-C1" } },
    { type: "create_element", elementId: HSS_TUBE_IDS.rectColumn, levelId: "L1", kind: "column", classId: "struct.column_steel", material: "steel", placement: { kind: "point", position: at(20, 6), rotationDeg: 30 }, size: { heightMm: top }, sectionOutline: [...HSS8X4X1_4_COLUMN.outline], sectionHole: [...HSS8X4X1_4_COLUMN.sectionHole], values: { mark: "HT-C2" } },
  ];
}

/** The plan, the section, the schedule and sheet S-510. Run after `showcaseHssTubes`. */
export function showcaseHssTubesSheet(model: ModelState): readonly Command[] {
  const ids = Object.values(HSS_TUBE_IDS).filter((id) => model.elements[id] !== undefined);
  const show = { [HSS_TUBES_GROUP]: "show" as const };
  return [
    { type: "create_group", groupId: HSS_TUBES_GROUP, name: "S-510 HSS tubes", description: "Square and rectangular steel tubes drawn hollow, shown only on S-510.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: HSS_TUBES_GROUP },
    { type: "create_view", viewId: HSS_TUBES_PLAN_VIEW, name: "HSS tubes plan", viewType: "floor_plan", crop: { min: at(-4, -4), max: at(26, 10) }, props: { level: "Level 1", scale: 48, discipline: "structure", groupDisplay: show } },
    {
      type: "create_view",
      viewId: HSS_TUBES_SECTION_VIEW,
      name: "Section across the tube and the bar",
      viewType: "section",
      crop: { min: { x: 0, y: 8 * FT }, max: { x: 9 * FT, y: 10.5 * FT } },
      props: {
        scale: 12,
        discipline: "structure",
        groupDisplay: show,
        // South to north across both beams at 6 ft along, looking east: the tube is a ring, the bar is solid.
        section: { start: at(6, -2), end: at(6, 8), depthMm: 1 * FT, direction: -1, referencingViewId: HSS_TUBES_PLAN_VIEW, showInDisciplines: ["structure"] },
      },
    },
    { type: "create_view", viewId: HSS_TUBES_SCHEDULE_VIEW, name: "HSS Tube Takeoff", viewType: "schedule", props: { discipline: "structure", scheduleV2: HSS_TUBE_TAKEOFF } },
    { type: "create_sheet", sheetId: HSS_TUBES_SHEET, number: "S-510", name: "HSS TUBES DRAWN HOLLOW", discipline: "structure", group: "Structural", sortOrder: 363 },
    { type: "place_viewport", viewportId: "vp-s510-plan", sheetId: HSS_TUBES_SHEET, viewId: HSS_TUBES_PLAN_VIEW, center: { x: 230, y: 300 } },
    { type: "place_viewport", viewportId: "vp-s510-section", sheetId: HSS_TUBES_SHEET, viewId: HSS_TUBES_SECTION_VIEW, center: { x: 230, y: 110 } },
    { type: "place_viewport", viewportId: "vp-s510-schedule", sheetId: HSS_TUBES_SHEET, viewId: HSS_TUBES_SCHEDULE_VIEW, center: { x: 600, y: 300 } },
    {
      type: "create_text_note",
      itemId: "note-s510-basis",
      ownerId: HSS_TUBES_SHEET,
      at: { x: 470, y: 160 },
      width: 250,
      textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "HSS TUBE BASIS", bold: true }] },
        { runs: [{ text: "1. EACH TUBE IS ITS OUTSIDE OUTLINE WITH A VOID INSIDE IT. IT IS DRAWN HOLLOW, CUT AS A RING AND MEASURED BY ITS NET AREA × LENGTH." }] },
        { runs: [{ text: "2. CORNERS ARE SQUARE AND THE WALL IS THE NOMINAL WALL. A ROLLED TUBE'S ROUNDED CORNERS ARE NOT DRAWN, AND DESIGN WALL THICKNESS AND CAPACITY DEPEND ON THE PRODUCT STANDARD." }] },
        { runs: [{ text: "3. NO WEIGHT IS GIVEN: THESE MEMBERS NAME NO CATALOGUE SECTION." }] },
        { runs: [{ text: "4. SYNTHETIC DEMONSTRATION MEMBERS, NOT FOR CONSTRUCTION." }] },
      ],
    },
  ];
}
