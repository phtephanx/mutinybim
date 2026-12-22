// SPDX-License-Identifier: Apache-2.0
import type { Command, ModelState, ScheduleDefinitionV2 } from "@permitzip/bim-kernel";
import { qty, to } from "@permitzip/bim-units";
import { sectionDefinitionText, type WideFlangeDefinition } from "@permitzip/bim-pack-structural";

/**
 * S-533: steel members with wide-flange sections the catalogue lacks.
 *
 * Two columns and a beam take made-up sections given by name with their own
 * depth, flange, web, weight and source, as `building.column`,
 * `building.beam` and `building.setSection` send them (the
 * `own-wide-flange-section` example). OS-C2 is drawn W8X31 first and then
 * re-sectioned to OS-C1's section in place. The plan cuts the columns' own
 * I-shapes, the tags and the schedule name each section, and the steel weight
 * is length times the weight given. Before, a name the catalogue lacks was
 * refused, so such a member could only be drawn as something it isn't.
 *
 * Synthetic, far outside the campus, in its own group shown only on S-533.
 */

const FT = 304.8;
const X0 = 330_000;
const Y0 = 600_000;
const at = (x: number, y: number) => ({ x: X0 + x * FT, y: Y0 + y * FT });
const inch = (n: number) => qty("length", n, "in");

export const OWN_SECTION_GROUP = "group-s533-own-sections";
export const OWN_SECTION_SHEET = "sheet-s533";
export const OWN_SECTION_PLAN_VIEW = "view-s533-plan";
export const OWN_SECTION_FRAMING_VIEW = "view-s533-framing";
export const OWN_SECTION_ELEVATION_VIEW = "view-s533-section";
export const OWN_SECTION_SCHEDULE_VIEW = "view-s533-schedule";
export const OWN_SECTION_BEAM_TAG_STYLE = "ts-s533-beam";
export const OWN_SECTION_COLUMN_TAG_STYLE = "ts-s533-column";
export const OWN_SECTION_IDS = { "OS-C1": "s533-col-1", "OS-C2": "s533-col-2", "OS-B1": "s533-beam-1" } as const;

/** Made up for this sheet: no mill rolled either one. */
export const OWN_SECTIONS = {
  column: {
    name: "DW13X58", depth: inch(13), flangeWidth: inch(10), webThickness: inch(0.4), flangeThickness: inch(0.6),
    weight: qty("line_load", 58, "plf"), area: qty("area", 17.05, "in2"), ix: qty("second_moment_of_area", 524, "in4"), sx: qty("section_modulus", 80.6, "in3"),
    source: "Made-up demonstration section",
  },
  beam: {
    name: "DW15X39", depth: inch(15), flangeWidth: inch(7), webThickness: inch(0.3), flangeThickness: inch(0.5),
    weight: qty("line_load", 39, "plf"), source: "Made-up demonstration section, dimensions only",
  },
} as const satisfies Record<string, WideFlangeDefinition>;

/** The two values a member stores for a section of its own: its name and its dimensions. */
function sectionValues(def: WideFlangeDefinition) {
  const stored = sectionDefinitionText(def);
  if ("problem" in stored) throw new Error(stored.problem);
  return { "struct.section": def.name, "struct.section_definition": stored.text };
}
const mm = (q: WideFlangeDefinition["depth"]) => Math.round(to(q, "mm") * 10) / 10;
const box = (def: WideFlangeDefinition) => ({ widthMm: mm(def.flangeWidth), depthMm: mm(def.depth) });

/** Each member's mark, section, size and steel weight as the schedule prints them. */
export const OWN_SECTION_SCHEDULE: ScheduleDefinitionV2 = {
  name: "MEMBERS WITH THEIR OWN SECTIONS",
  source: { kind: "classes", classes: ["struct.column_steel", "struct.beam_steel"], includeSubclasses: true },
  columns: [
    { id: "mark", kind: "field", path: "mark", heading: "MARK" },
    { id: "section", kind: "field", path: "section", heading: "SECTION" },
    { id: "width", kind: "field", path: "width", heading: "WIDTH" },
    { id: "depth", kind: "field", path: "depth", heading: "DEPTH" },
    { id: "qto.mass", kind: "field", path: "qto.mass", heading: "STEEL", total: true },
  ],
  filters: [{ path: "group_id", op: "equals", value: OWN_SECTION_GROUP }],
  sort: [{ path: "mark", direction: "asc" }],
  groups: [],
  grandTotals: true,
  itemize: true,
  presentation: { kind: "list" },
  display: { textSizeMm: 2.3, emptyText: "NONE" },
};

/** The two columns and the beam. OS-C2 is drawn W8X31, then re-sectioned with the edit `building.setSection` sends. */
export function showcaseOwnSectionMembers(): readonly Command[] {
  const top = { topLevelId: "L2", topOffsetMm: -mm(OWN_SECTIONS.beam.depth) };
  const column = (id: string, x: number, values: Readonly<Record<string, string>>, size: { readonly widthMm: number; readonly depthMm: number }): Command => ({
    type: "create_element", elementId: id, levelId: "L1", kind: "column", classId: "struct.column_steel", material: "steel",
    placement: { kind: "point", position: at(x, 0) }, size, ...top, values,
  });
  return [
    column(OWN_SECTION_IDS["OS-C1"], 0, { ...sectionValues(OWN_SECTIONS.column), mark: "OS-C1" }, box(OWN_SECTIONS.column)),
    column(OWN_SECTION_IDS["OS-C2"], 20, { "struct.section": "W8X31", mark: "OS-C2" }, { widthMm: 203.2, depthMm: 203.2 }),
    {
      type: "create_element", elementId: OWN_SECTION_IDS["OS-B1"], levelId: "L2", kind: "beam", classId: "struct.beam_steel", label: OWN_SECTIONS.beam.name,
      placement: { kind: "line", start: at(0, 0), end: at(20, 0) }, size: box(OWN_SECTIONS.beam),
      values: { ...sectionValues(OWN_SECTIONS.beam), mark: "OS-B1" },
    },
    { type: "set_element_values", elementIds: [OWN_SECTION_IDS["OS-C2"]], values: { ...sectionValues(OWN_SECTIONS.column), "struct.flange_width": null } },
  ];
}

/** The two plans, the section, the schedule and sheet S-533. Run after `showcaseOwnSectionMembers`. */
export function showcaseOwnSectionSheet(model: ModelState): readonly Command[] {
  const ids = Object.values(OWN_SECTION_IDS).filter((id) => model.elements[id] !== undefined);
  const show = { [OWN_SECTION_GROUP]: "show" as const };
  return [
    { type: "create_group", groupId: OWN_SECTION_GROUP, name: "S-533 Own sections", description: "Steel members with sections the catalogue lacks, shown only on S-533.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: OWN_SECTION_GROUP },
    {
      type: "create_view",
      viewId: OWN_SECTION_PLAN_VIEW,
      name: "Columns OS-C1 and OS-C2",
      viewType: "floor_plan",
      crop: { min: at(-6, -6), max: at(26, 6) },
      props: { level: "Level 1", scale: 48, discipline: "structure", detailLevel: "fine", groupDisplay: show },
    },
    {
      type: "create_view",
      viewId: OWN_SECTION_FRAMING_VIEW,
      name: "Framing of beam OS-B1",
      viewType: "floor_plan",
      crop: { min: at(-6, -6), max: at(26, 6) },
      props: { level: "Level 2", scale: 48, discipline: "structure", detailLevel: "fine", groupDisplay: show },
    },
    {
      type: "create_view",
      viewId: OWN_SECTION_ELEVATION_VIEW,
      name: "Section along beam OS-B1",
      viewType: "section",
      crop: { min: { x: 0, y: -1 * FT }, max: { x: 32 * FT, y: 16 * FT } },
      props: {
        scale: 48,
        discipline: "structure",
        groupDisplay: show,
        // West to east along the columns and the beam, looking north.
        section: { start: at(-6, -3), end: at(26, -3), depthMm: 6 * FT, direction: 1, referencingViewId: OWN_SECTION_PLAN_VIEW, showInDisciplines: ["structure"] },
      },
    },
    { type: "create_tag_style", styleId: OWN_SECTION_BEAM_TAG_STYLE, name: "S-533 beam size", lines: ["{struct.section}"], appliesTo: ["beam"], box: "none" },
    { type: "create_tag_style", styleId: OWN_SECTION_COLUMN_TAG_STYLE, name: "S-533 column mark and size", lines: ["{mark}", "{struct.section}"], appliesTo: ["column"], box: "none" },
    { type: "add_drawing_item", itemId: "tag-s533-b1", ownerId: OWN_SECTION_FRAMING_VIEW, shape: "tag", points: [at(10, 1.5)], tag: { elementId: OWN_SECTION_IDS["OS-B1"], template: "auto", leader: false, styleId: OWN_SECTION_BEAM_TAG_STYLE } },
    { type: "add_drawing_item", itemId: "tag-s533-c2", ownerId: OWN_SECTION_PLAN_VIEW, shape: "tag", points: [at(20, 2.5)], tag: { elementId: OWN_SECTION_IDS["OS-C2"], template: "auto", leader: false, styleId: OWN_SECTION_COLUMN_TAG_STYLE } },
    { type: "create_view", viewId: OWN_SECTION_SCHEDULE_VIEW, name: "Members With Their Own Sections", viewType: "schedule", props: { discipline: "structure", scheduleV2: OWN_SECTION_SCHEDULE } },
    { type: "create_sheet", sheetId: OWN_SECTION_SHEET, number: "S-533", name: "STEEL WITH ITS OWN SECTIONS", discipline: "structure", group: "Structural", sortOrder: 377 },
    { type: "place_viewport", viewportId: "vp-s533-plan", sheetId: OWN_SECTION_SHEET, viewId: OWN_SECTION_PLAN_VIEW, center: { x: 220, y: 300 } },
    { type: "place_viewport", viewportId: "vp-s533-framing", sheetId: OWN_SECTION_SHEET, viewId: OWN_SECTION_FRAMING_VIEW, center: { x: 220, y: 430 } },
    { type: "place_viewport", viewportId: "vp-s533-section", sheetId: OWN_SECTION_SHEET, viewId: OWN_SECTION_ELEVATION_VIEW, center: { x: 220, y: 130 } },
    { type: "place_viewport", viewportId: "vp-s533-schedule", sheetId: OWN_SECTION_SHEET, viewId: OWN_SECTION_SCHEDULE_VIEW, center: { x: 580, y: 300 } },
    {
      type: "create_text_note",
      itemId: "note-s533-basis",
      ownerId: OWN_SECTION_SHEET,
      at: { x: 450, y: 440 },
      width: 250,
      textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "A SECTION THE CATALOGUE LACKS", bold: true }] },
        { runs: [{ text: "1. EACH SECTION WAS GIVEN TO BUILDING.COLUMN, BUILDING.BEAM OR BUILDING.SETSECTION BY NAME WITH ITS OWN DEPTH, FLANGE, WEB, WEIGHT AND SOURCE. OS-C2 WAS DRAWN W8X31 AND RE-SECTIONED." }] },
        { runs: [{ text: "2. THE SHAPE DRAWN, THE TAG, THE SCHEDULE, THE STEEL WEIGHT AND THE IFC FILE ALL READ THAT ONE RECORD." }] },
        { runs: [{ text: "3. NO MOMENT OF INERTIA WAS GIVEN FOR DW15X39. ONCE OS-B1 HAS AN ELASTIC MODULUS, THE LOAD PATH LEAVES ITS DEFLECTION OUT AND NAMES THE MISSING VALUE." }] },
        { runs: [{ text: "4. UNVERIFIED EXAMPLE. DW13X58 AND DW15X39 ARE MADE UP. DO NOT USE FOR DESIGN OR CONSTRUCTION." }] },
      ],
    },
  ];
}
