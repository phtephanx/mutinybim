// SPDX-License-Identifier: Apache-2.0
import type { Command, ModelState, ScheduleDefinitionV2 } from "@permitzip/bim-kernel";
import { to } from "@permitzip/bim-units";
import { precastSectionById } from "@permitzip/bim-pack-structural";

/**
 * S-507: a precast column and a precast beam re-sectioned in place.
 *
 * Two precast columns are drawn PC24X24 and an inverted tee IT32/20 spans
 * between them, as `building.column` / `building.beam` draw them. Then RS-C2
 * is re-sectioned to PC24X36 and the beam to IT42/24 with the one edit
 * `building.setSection` sends (`set_element_values` on `struct.section`, the
 * `column-resection` example). Each is redrawn from the catalogue in that
 * edit and keeps its id, mark and placement: RS-C2 prints 24 x 36 in. in the
 * plan beside RS-C1's 24 x 24, the section cuts the deeper tee, and the
 * schedule reads each member's section, size and concrete from the model.
 * Before, the section changed and the member stayed drawn at its old size.
 *
 * Synthetic, far outside the campus, in its own group shown only on S-507.
 */

const FT = 304.8;
const IN = 25.4;
const X0 = 330_000;
const Y0 = 440_000;
const at = (x: number, y: number) => ({ x: X0 + x * FT, y: Y0 + y * FT });
const PRECAST = "struct.precast_concrete";

export const COLUMN_RESECTION_GROUP = "group-s507-resection";
export const COLUMN_RESECTION_SHEET = "sheet-s507";
export const COLUMN_RESECTION_PLAN_VIEW = "view-s507-plan";
export const COLUMN_RESECTION_SECTION_VIEW = "view-s507-section";
export const COLUMN_RESECTION_SCHEDULE_VIEW = "view-s507-schedule";
export const COLUMN_RESECTION_BEAM_TAG_STYLE = "ts-s507-beam";
export const COLUMN_RESECTION_COLUMN_TAG_STYLE = "ts-s507-column";
export const COLUMN_RESECTION_IDS = { "RS-C1": "s507-col-rc1", "RS-C2": "s507-col-rc2", "RS-IT1": "s507-it1" } as const;

function box(section: string) {
  const row = precastSectionById(section);
  if (!row) throw new Error(`Missing precast catalogue section ${section}`);
  return { widthMm: to(row.width, "mm"), depthMm: to(row.depth, "mm") };
}

/** Each member's mark, section and size as the schedule prints them. */
export const COLUMN_RESECTION_SCHEDULE: ScheduleDefinitionV2 = {
  name: "RE-SECTIONED PRECAST MEMBERS",
  source: { kind: "classes", classes: ["struct.column_precast", "struct.beam_precast"], includeSubclasses: true },
  columns: [
    { id: "mark", kind: "field", path: "mark", heading: "MARK" },
    { id: "section", kind: "field", path: "section", heading: "SECTION" },
    { id: "width", kind: "field", path: "width", heading: "WIDTH" },
    { id: "depth", kind: "field", path: "depth", heading: "DEPTH" },
    { id: "qto.volume", kind: "field", path: "qto.volume", heading: "CONCRETE", total: true },
  ],
  filters: [{ path: "mark", op: "contains", value: "RS-" }],
  sort: [{ path: "mark", direction: "asc" }],
  groups: [],
  grandTotals: true,
  itemize: true,
  presentation: { kind: "list" },
  display: { textSizeMm: 2.3, emptyText: "NONE" },
};

/** The two columns and the tee as first drawn, all PC24X24 and IT32/20. */
export function showcaseColumnResectionMembers(): readonly Command[] {
  const column = (id: string, mark: string, x: number): Command => ({
    type: "create_element", elementId: id, levelId: "L1", kind: "column", classId: "struct.column_precast", material: "concrete",
    placement: { kind: "point", position: at(x, 0) }, size: box("PC24X24"), topLevelId: "L2", topOffsetMm: -42 * IN,
    values: { "struct.section": "PC24X24", "material.id": PRECAST, mark },
  });
  return [
    column(COLUMN_RESECTION_IDS["RS-C1"], "RS-C1", 0),
    column(COLUMN_RESECTION_IDS["RS-C2"], "RS-C2", 24),
    {
      type: "create_element", elementId: COLUMN_RESECTION_IDS["RS-IT1"], levelId: "L2", kind: "beam", classId: "struct.beam_precast", label: "IT32/20",
      placement: { kind: "line", start: at(0, 0), end: at(24, 0) }, size: box("IT32/20"),
      values: { "struct.section": "IT32/20", "material.id": PRECAST, mark: "RS-IT1" },
    },
  ];
}

/** The edits `building.setSection` sends: RS-C2 to PC24X36 and the tee to IT42/24, each redrawn in place. */
export function showcaseColumnResection(): readonly Command[] {
  return [
    { type: "set_element_values", elementIds: [COLUMN_RESECTION_IDS["RS-C2"]], values: { "struct.section": "PC24X36", "struct.flange_width": null } },
    { type: "set_element_values", elementIds: [COLUMN_RESECTION_IDS["RS-IT1"]], values: { "struct.section": "IT42/24", "struct.flange_width": null } },
  ];
}

/** The plan, the section, the schedule and sheet S-507. Run after `showcaseColumnResection`. */
export function showcaseColumnResectionSheet(model: ModelState): readonly Command[] {
  const ids = Object.values(COLUMN_RESECTION_IDS).filter((id) => model.elements[id] !== undefined);
  const show = { [COLUMN_RESECTION_GROUP]: "show" as const };
  return [
    { type: "create_group", groupId: COLUMN_RESECTION_GROUP, name: "S-507 Re-sectioned members", description: "A precast column and beam re-sectioned in place, shown only on S-507.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: COLUMN_RESECTION_GROUP },
    {
      type: "create_view",
      viewId: COLUMN_RESECTION_PLAN_VIEW,
      name: "Re-sectioned columns plan",
      viewType: "floor_plan",
      crop: { min: at(-6, -6), max: at(30, 6) },
      props: { level: "Level 1", scale: 48, discipline: "structure", detailLevel: "fine", groupDisplay: show },
    },
    {
      type: "create_view",
      viewId: COLUMN_RESECTION_SECTION_VIEW,
      name: "Section along the re-sectioned tee",
      viewType: "section",
      crop: { min: { x: 0, y: -1 * FT }, max: { x: 36 * FT, y: 16 * FT } },
      props: {
        scale: 48,
        discipline: "structure",
        groupDisplay: show,
        // West to east along the columns and the tee, looking north.
        section: { start: at(-6, -3), end: at(30, -3), depthMm: 6 * FT, direction: 1, referencingViewId: COLUMN_RESECTION_PLAN_VIEW, showInDisciplines: ["structure"] },
      },
    },
    // Structural tag styles: the re-sectioned tee and column are tagged with their section; a camber would follow the tee's, none is set, so nothing prints for it.
    { type: "create_tag_style", styleId: COLUMN_RESECTION_BEAM_TAG_STYLE, name: "S-507 beam size", lines: ['{struct.section}[ C={struct.camber}"]'], appliesTo: ["beam"], box: "none" },
    { type: "create_tag_style", styleId: COLUMN_RESECTION_COLUMN_TAG_STYLE, name: "S-507 column mark and size", lines: ["{mark}", "{struct.section}"], appliesTo: ["column"], box: "none" },
    { type: "add_drawing_item", itemId: "tag-s507-it1", ownerId: COLUMN_RESECTION_PLAN_VIEW, shape: "tag", points: [at(12, 3)], tag: { elementId: COLUMN_RESECTION_IDS["RS-IT1"], template: "auto", leader: false, styleId: COLUMN_RESECTION_BEAM_TAG_STYLE } },
    { type: "add_drawing_item", itemId: "tag-s507-c2", ownerId: COLUMN_RESECTION_PLAN_VIEW, shape: "tag", points: [at(24, 4)], tag: { elementId: COLUMN_RESECTION_IDS["RS-C2"], template: "auto", leader: false, styleId: COLUMN_RESECTION_COLUMN_TAG_STYLE } },
    { type: "create_view", viewId: COLUMN_RESECTION_SCHEDULE_VIEW, name: "Re-sectioned Precast Members", viewType: "schedule", props: { discipline: "structure", scheduleV2: COLUMN_RESECTION_SCHEDULE } },
    { type: "create_sheet", sheetId: COLUMN_RESECTION_SHEET, number: "S-507", name: "PRECAST MEMBERS RE-SECTIONED IN PLACE", discipline: "structure", group: "Structural", sortOrder: 361.5 },
    { type: "place_viewport", viewportId: "vp-s507-plan", sheetId: COLUMN_RESECTION_SHEET, viewId: COLUMN_RESECTION_PLAN_VIEW, center: { x: 220, y: 300 } },
    { type: "place_viewport", viewportId: "vp-s507-section", sheetId: COLUMN_RESECTION_SHEET, viewId: COLUMN_RESECTION_SECTION_VIEW, center: { x: 220, y: 130 } },
    { type: "place_viewport", viewportId: "vp-s507-schedule", sheetId: COLUMN_RESECTION_SHEET, viewId: COLUMN_RESECTION_SCHEDULE_VIEW, center: { x: 580, y: 300 } },
    {
      type: "create_text_note",
      itemId: "note-s507-basis",
      ownerId: COLUMN_RESECTION_SHEET,
      at: { x: 450, y: 440 },
      width: 250,
      textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "RE-SECTIONING A MEMBER", bold: true }] },
        { runs: [{ text: "1. RS-C1 AND RS-C2 WERE DRAWN PC24X24 AND RS-IT1 IT32/20. RS-C2 WAS THEN RE-SECTIONED TO PC24X36 AND RS-IT1 TO IT42/24 WITH BUILDING.SETSECTION." }] },
        { runs: [{ text: "2. A RE-SECTIONED MEMBER IS REDRAWN FROM THE CATALOGUE IN THE SAME EDIT AND KEEPS ITS ID, MARK, PLACEMENT, PHASE AND STAGE: ITS SECTION, SIZE AND CONCRETE ALWAYS AGREE." }] },
        { runs: [{ text: "3. A SECTION THE CATALOGUE LACKS, A BEAM SECTION ON A COLUMN, OR STEEL ON A PRECAST MEMBER IS REFUSED IN WORDS LISTING WHAT IT CAN TAKE." }] },
        { runs: [{ text: "4. SYNTHETIC DEMONSTRATION MEMBERS, NOT FOR CONSTRUCTION." }] },
      ],
    },
  ];
}
