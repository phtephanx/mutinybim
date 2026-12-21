// SPDX-License-Identifier: Apache-2.0
import { withMovedLineEnd, type Command, type ModelState, type ScheduleDefinitionV2 } from "@permitzip/bim-kernel";

/**
 * S-522: stretching and shortening a beam from one end.
 *
 * A girder runs north-south. One joist is drawn short of it and one is
 * drawn long. The first joist is stretched to meet the girder, the second is
 * shortened back, each with the one edit that dragging the beam's end grip in
 * the plan sends (`set_element_placement` with the beam's own line and one
 * end changed; `building.moveBeamEnd` from a script). The other end, the
 * section, the end heights and the mark stay; the plan redraws and the
 * schedule reads the new lengths from the model. A meeting at the girder is
 * a coincidence of points only: no connection or support is recorded.
 *
 * Synthetic, far outside the campus, in its own group shown only on S-522.
 */

const FT = 304.8;
const X0 = 360_000;
const Y0 = 440_000;
const at = (x: number, y: number) => ({ x: X0 + x * FT, y: Y0 + y * FT });

export const BEAM_END_STRETCH_GROUP = "group-s522-beam-ends";
export const BEAM_END_STRETCH_SHEET = "sheet-s522";
export const BEAM_END_STRETCH_PLAN_VIEW = "view-s522-plan";
export const BEAM_END_STRETCH_SCHEDULE_VIEW = "view-s522-schedule";
export const BEAM_END_STRETCH_IDS = { girder: "s522-girder", short: "s522-joist-short", long: "s522-joist-long" } as const;

export const BEAM_END_STRETCH_SCHEDULE: ScheduleDefinitionV2 = {
  name: "BEAM LENGTHS AFTER END EDITS",
  source: { kind: "classes", classes: ["struct.beam"], includeSubclasses: true },
  columns: [
    { id: "mark", kind: "field", path: "mark", heading: "MARK" },
    { id: "qto.length", kind: "field", path: "qto.length", heading: "LENGTH", total: true },
  ],
  filters: [{ path: "group_id", op: "equals", value: BEAM_END_STRETCH_GROUP }],
  sort: [{ path: "mark", direction: "asc" }],
  groups: [],
  grandTotals: true,
  itemize: true,
  presentation: { kind: "list" },
  display: { textSizeMm: 3.5, emptyText: "NONE" },
};

/** The girder and the two joists as first drawn: one 6 ft short of the girder, one 8 ft past where it should end. */
export function showcaseBeamEndStretchMembers(): readonly Command[] {
  const beam = (id: string, mark: string, start: { x: number; y: number }, end: { x: number; y: number }, widthMm: number, depthMm: number): Command => ({
    type: "create_element", elementId: id, levelId: "L1", kind: "beam", classId: "struct.beam", placement: { kind: "line", start, end }, size: { widthMm, depthMm }, values: { mark },
  });
  return [
    beam(BEAM_END_STRETCH_IDS.girder, "EN-G1", at(20, -2), at(20, 22), 305, 610),
    beam(BEAM_END_STRETCH_IDS.short, "EN-J1", at(0, 4), at(14, 4), 152, 305),
    beam(BEAM_END_STRETCH_IDS.long, "EN-J2", at(0, 16), at(28, 16), 152, 305),
    {
      type: "set_element_placement", elementId: BEAM_END_STRETCH_IDS.short,
      placement: { kind: "line", levelId: "L1", start: at(0, 4), end: at(14, 4), startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "top", rollDeg: 30 },
    },
  ];
}

/** The two end edits a person makes by dragging the grips: EN-J1's end out to the girder, EN-J2's end back to it. */
export function showcaseBeamEndStretch(model: ModelState): readonly Command[] {
  const edit = (id: string, end: { x: number; y: number }): Command => {
    const el = model.elements[id];
    if (el?.kind !== "beam" || el.placement?.kind !== "line") throw new Error(`Showcase S-522 expects ${id} to be a straight beam`);
    const placement = withMovedLineEnd(el.placement, "end", end);
    if (typeof placement === "string") throw new Error(`Showcase S-522: ${placement}`);
    return { type: "set_element_placement", elementId: id, placement };
  };
  return [edit(BEAM_END_STRETCH_IDS.short, at(20, 4)), edit(BEAM_END_STRETCH_IDS.long, at(20, 16))];
}

/** The plan, the schedule and sheet S-522. Run after `showcaseBeamEndStretch`. */
export function showcaseBeamEndStretchSheet(model: ModelState): readonly Command[] {
  const ids = Object.values(BEAM_END_STRETCH_IDS).filter((id) => model.elements[id] !== undefined);
  const show = { [BEAM_END_STRETCH_GROUP]: "show" as const };
  const mark = (elementId: string, x: number, y: number): Command => ({
    type: "add_drawing_item", itemId: `tag-${elementId}`, ownerId: BEAM_END_STRETCH_PLAN_VIEW,
    shape: "tag", points: [at(x, y)], tag: { elementId, template: "mark", leader: false, mask: true },
  });
  return [
    { type: "create_group", groupId: BEAM_END_STRETCH_GROUP, name: "S-522 Beam end edits", description: "Beams stretched and shortened from one end, shown only on S-522.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: BEAM_END_STRETCH_GROUP },
    {
      type: "create_view",
      viewId: BEAM_END_STRETCH_PLAN_VIEW,
      name: "Beam end edits plan",
      viewType: "floor_plan",
      crop: { min: at(-3, -5), max: at(28, 25) },
      props: { level: "Level 1", scale: 24, discipline: "structure", detailLevel: "fine", groupDisplay: show },
    },
    {
      type: "create_view", viewId: "view-s522-roll", name: "EN-J1 after stretching", viewType: "section",
      crop: { min: { x: 0, y: -2 * FT }, max: { x: 4 * FT, y: FT } },
      props: {
        scale: 10, discipline: "structure", groupDisplay: show,
        section: { start: at(17, 2), end: at(17, 6), depthMm: FT, direction: -1, referencingViewId: BEAM_END_STRETCH_PLAN_VIEW, showInDisciplines: ["structure"] },
      },
    },
    mark(BEAM_END_STRETCH_IDS.short, 10, 5.5),
    mark(BEAM_END_STRETCH_IDS.long, 10, 17.5),
    mark(BEAM_END_STRETCH_IDS.girder, 23, 10),
    { type: "create_view", viewId: BEAM_END_STRETCH_SCHEDULE_VIEW, name: "Beam Lengths After End Edits", viewType: "schedule", props: { discipline: "structure", scheduleV2: BEAM_END_STRETCH_SCHEDULE } },
    { type: "create_sheet", sheetId: BEAM_END_STRETCH_SHEET, number: "S-522", name: "BEAM ENDS STRETCHED AND SHORTENED", discipline: "structure", group: "Structural", sortOrder: 366.5 },
    { type: "place_viewport", viewportId: "vp-s522-plan", sheetId: BEAM_END_STRETCH_SHEET, viewId: BEAM_END_STRETCH_PLAN_VIEW, center: { x: 245, y: 290 } },
    { type: "place_viewport", viewportId: "vp-s522-roll", sheetId: BEAM_END_STRETCH_SHEET, viewId: "view-s522-roll", center: { x: 615, y: 104 } },
    { type: "place_viewport", viewportId: "vp-s522-schedule", sheetId: BEAM_END_STRETCH_SHEET, viewId: BEAM_END_STRETCH_SCHEDULE_VIEW, center: { x: 615, y: 240 } },
    {
      type: "create_text_note",
      itemId: "note-s522-basis",
      ownerId: BEAM_END_STRETCH_SHEET,
      at: { x: 495, y: 345 },
      width: 250,
      textSize: 3,
      paragraphs: [
        { runs: [{ text: "DRAGGING A BEAM'S END", bold: true }] },
        { runs: [{ text: "1. EN-J1 WAS DRAWN 6 FT SHORT OF THE GIRDER AND EN-J2 8 FT PAST IT. EACH WAS EDITED BY ITS END ONLY, LIKE DRAGGING THE END GRIP IN THE PLAN OR BUILDING.MOVEBEAMEND IN A SCRIPT." }] },
        { runs: [{ text: "2. THE OTHER END, SECTION, END HEIGHTS AND MARK DO NOT CHANGE. THE CUT THROUGH THE EXTENSION SHOWS EN-J1 STILL ROLLED 30 DEGREES ABOUT ITS TOP LINE." }] },
        { runs: [{ text: "3. MEETING THE GIRDER IS A COINCIDENCE OF POINTS. NO CONNECTION, SUPPORT OR LOAD PATH IS RECORDED." }] },
        { runs: [{ text: "4. SYNTHETIC DEMONSTRATION MEMBERS, NOT FOR CONSTRUCTION." }] },
      ],
    },
  ];
}
