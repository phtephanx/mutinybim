// SPDX-License-Identifier: Apache-2.0
import type { Command, ModelState, ScheduleDefinitionV2, SectionPoint } from "@permitzip/bim-kernel";

/**
 * S-506: steel members drawn with their own cross-section (#923).
 *
 * A beam or column can carry its own section outline: one closed outline with
 * no holes, as an IFC file gives a rolled angle, a channel or an I. It is
 * drawn in 3D, cut in plans and sections and measured as that outline, and
 * stays where it is drawn relative to the member's line or point. Here, on
 * Level 1, its tops 10 ft up:
 *
 * - SO-L1: an L4x3x3/8 angle hung from its heel on the line, 12 ft.
 * - SO-B1: a W12X26 drawn from its real section (no fillets), naming its
 *   catalogue section, 20 ft: the takeoff has its weight.
 * - SO-C1: an H column 10 x 10 in., turned 30°, 10 ft.
 * - SO-C2: a cruciform column 12 x 12 in. drawn 2 in. off its point.
 *
 * Sheet S-506 holds a plan (the columns cut as their outlines), a section
 * across both beams (the angle off its line, the I on it) and an OWN-SECTION
 * STEEL TAKEOFF schedule.
 *
 * Synthetic, in its own group, shown only on S-506.
 */

const FT = 304.8;
const IN = 25.4;
const X0 = 330_000;
const Y0 = 400_000;
const at = (x: number, y: number) => ({ x: X0 + x * FT, y: Y0 + y * FT });
const p = (x: number, y: number): SectionPoint => ({ x: Math.round(x * IN * 100) / 100, y: Math.round(y * IN * 100) / 100 });

export const SECTION_OUTLINES_GROUP = "group-s506-section-outlines";
export const SECTION_OUTLINES_SHEET = "sheet-s506";
export const SECTION_OUTLINES_PLAN_VIEW = "view-s506-plan";
export const SECTION_OUTLINES_SECTION_VIEW = "view-s506-section";
export const SECTION_OUTLINES_SCHEDULE_VIEW = "view-s506-takeoff";
export const SECTION_OUTLINE_IDS = { angle: "s506-angle", wide: "s506-w12", h: "s506-h", cross: "s506-cross" } as const;

/** An L4x3x3/8 across its line: x to its left, y up, its heel on the line at the top. */
export const S506_ANGLE: readonly SectionPoint[] = [p(0, 0), p(0, -4), p(0.375, -4), p(0.375, -0.375), p(3, -0.375), p(3, 0)];

/** A W12X26 from its catalogue dimensions, centred across its line, its top at 0. */
export const S506_W12X26: readonly SectionPoint[] = (() => {
  const [b, d, tw, tf] = [6.49, 12.2, 0.23, 0.38];
  return [
    p(-b / 2, -d), p(b / 2, -d), p(b / 2, -d + tf), p(tw / 2, -d + tf), p(tw / 2, -tf), p(b / 2, -tf),
    p(b / 2, 0), p(-b / 2, 0), p(-b / 2, -tf), p(-tw / 2, -tf), p(-tw / 2, -d + tf), p(-b / 2, -d + tf),
  ];
})();

/** An H in plan, 10 x 10 in., web 0.5, flanges 0.75. */
export const S506_H: readonly SectionPoint[] = [
  p(-5, -5), p(5, -5), p(5, -4.25), p(0.25, -4.25), p(0.25, 4.25), p(5, 4.25),
  p(5, 5), p(-5, 5), p(-5, 4.25), p(-0.25, 4.25), p(-0.25, -4.25), p(-5, -4.25),
];

/** A cruciform 12 x 12 in. of 1 in. plates, drawn 2 in. east of its point. */
export const S506_CROSS: readonly SectionPoint[] = [
  p(1.5, -6), p(2.5, -6), p(2.5, -0.5), p(8, -0.5), p(8, 0.5), p(2.5, 0.5),
  p(2.5, 6), p(1.5, 6), p(1.5, 0.5), p(-4, 0.5), p(-4, -0.5), p(1.5, -0.5),
];

/** The four members, by mark. */
export const OWN_SECTION_TAKEOFF: ScheduleDefinitionV2 = {
  name: "OWN-SECTION STEEL TAKEOFF",
  source: { kind: "classes", classes: ["struct.beam", "struct.column"], includeSubclasses: true },
  columns: [
    { id: "mark", kind: "field", path: "mark", heading: "MARK" },
    { id: "qto.length", kind: "field", path: "qto.length", heading: "LENGTH" },
    { id: "qto.volume", kind: "field", path: "qto.volume", heading: "STEEL", total: true },
    { id: "qto.mass", kind: "field", path: "qto.mass", heading: "WEIGHT" },
  ],
  filters: [{ path: "mark", op: "contains", value: "SO-" }],
  sort: [{ path: "mark", direction: "asc" }],
  groups: [],
  grandTotals: true,
  itemize: true,
  presentation: { kind: "list" },
  display: { textSizeMm: 2.3, emptyText: "—" },
};

/** The four members on Level 1. */
export function showcaseSectionOutlines(): readonly Command[] {
  const top = Math.round(10 * FT);
  return [
    { type: "create_element", elementId: SECTION_OUTLINE_IDS.angle, levelId: "L1", kind: "beam", classId: "struct.beam_steel", label: "L4X3X3/8", placement: { kind: "line", start: at(0, 0), end: at(12, 0) }, baseOffsetMm: top, sectionOutline: [...S506_ANGLE], values: { mark: "SO-L1" } },
    { type: "create_element", elementId: SECTION_OUTLINE_IDS.wide, levelId: "L1", kind: "beam", classId: "struct.beam_steel", label: "W12X26", placement: { kind: "line", start: at(0, 6), end: at(20, 6) }, baseOffsetMm: top, sectionOutline: [...S506_W12X26], values: { mark: "SO-B1", "struct.section": "W12X26" } },
    { type: "create_element", elementId: SECTION_OUTLINE_IDS.h, levelId: "L1", kind: "column", classId: "struct.column_steel", material: "steel", placement: { kind: "point", position: at(26, 0), rotationDeg: 30 }, size: { heightMm: top }, sectionOutline: [...S506_H], values: { mark: "SO-C1" } },
    { type: "create_element", elementId: SECTION_OUTLINE_IDS.cross, levelId: "L1", kind: "column", classId: "struct.column_steel", material: "steel", placement: { kind: "point", position: at(26, 6) }, size: { heightMm: top }, sectionOutline: [...S506_CROSS], values: { mark: "SO-C2" } },
  ];
}

/** The plan, the section, the schedule and sheet S-506. Run after `showcaseSectionOutlines`. */
export function showcaseSectionOutlinesSheet(model: ModelState): readonly Command[] {
  const ids = Object.values(SECTION_OUTLINE_IDS).filter((id) => model.elements[id] !== undefined);
  const show = { [SECTION_OUTLINES_GROUP]: "show" as const };
  return [
    { type: "create_group", groupId: SECTION_OUTLINES_GROUP, name: "S-506 Own-section steel", description: "Steel members drawn with their own cross-section, shown only on S-506.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: SECTION_OUTLINES_GROUP },
    {
      type: "create_view",
      viewId: SECTION_OUTLINES_PLAN_VIEW,
      name: "Own-section steel plan",
      viewType: "floor_plan",
      crop: { min: at(-4, -4), max: at(30, 10) },
      props: { level: "Level 1", scale: 48, discipline: "structure", groupDisplay: show },
    },
    {
      type: "create_view",
      viewId: SECTION_OUTLINES_SECTION_VIEW,
      name: "Section across the beams",
      viewType: "section",
      crop: { min: { x: 0, y: 8 * FT }, max: { x: 9 * FT, y: 10.5 * FT } },
      props: {
        scale: 12,
        discipline: "structure",
        groupDisplay: show,
        // South to north across both beams at 6 ft along, looking east: the angle hangs off its line, the I sits on it.
        section: { start: at(6, -2), end: at(6, 8), depthMm: 1 * FT, direction: -1, referencingViewId: SECTION_OUTLINES_PLAN_VIEW, showInDisciplines: ["structure"] },
      },
    },
    { type: "create_view", viewId: SECTION_OUTLINES_SCHEDULE_VIEW, name: "Own-Section Steel Takeoff", viewType: "schedule", props: { discipline: "structure", scheduleV2: OWN_SECTION_TAKEOFF } },
    { type: "create_sheet", sheetId: SECTION_OUTLINES_SHEET, number: "S-506", name: "STEEL MEMBERS WITH THEIR OWN SECTIONS", discipline: "structure", group: "Structural", sortOrder: 362 },
    { type: "place_viewport", viewportId: "vp-s506-plan", sheetId: SECTION_OUTLINES_SHEET, viewId: SECTION_OUTLINES_PLAN_VIEW, center: { x: 230, y: 300 } },
    { type: "place_viewport", viewportId: "vp-s506-section", sheetId: SECTION_OUTLINES_SHEET, viewId: SECTION_OUTLINES_SECTION_VIEW, center: { x: 230, y: 110 } },
    { type: "place_viewport", viewportId: "vp-s506-schedule", sheetId: SECTION_OUTLINES_SHEET, viewId: SECTION_OUTLINES_SCHEDULE_VIEW, center: { x: 600, y: 300 } },
    {
      type: "create_text_note",
      itemId: "note-s506-basis",
      ownerId: SECTION_OUTLINES_SHEET,
      at: { x: 470, y: 160 },
      width: 250,
      textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "OWN-SECTION STEEL BASIS", bold: true }] },
        { runs: [{ text: "1. EACH MEMBER IS DRAWN, CUT AND MEASURED AS ITS OWN SECTION OUTLINE, WHERE IT IS DRAWN AGAINST ITS LINE OR POINT. ITS OUTER BOX IS ITS WIDTH AND DEPTH." }] },
        { runs: [{ text: "2. STEEL VOLUME IS THE OUTLINE'S AREA × LENGTH. WEIGHT IS GIVEN ONLY FOR A MEMBER THAT NAMES A CATALOGUE SECTION OF THE SAME SIZE (SO-B1)." }] },
        { runs: [{ text: "3. A STEEL BEAM OR COLUMN FROM AN IFC FILE WHOSE SECTION IS ONE CLOSED OUTLINE COMES IN THIS WAY. HOLLOW, NOTCHED OR SLOPED MEMBERS STAY LINKED." }] },
        { runs: [{ text: "4. SYNTHETIC DEMONSTRATION MEMBERS, NOT FOR CONSTRUCTION." }] },
      ],
    },
  ];
}
