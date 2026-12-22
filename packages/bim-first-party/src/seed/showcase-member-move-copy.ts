// SPDX-License-Identifier: Apache-2.0
import { asElementId, type Command, type ScheduleDefinitionV2 } from "@permitzip/bim-kernel";

/**
 * S-532: moving a whole bay, then copying it.
 *
 * Two columns, their footings and a girder are drawn, moved 8 ft north with
 * one `move_elements` (what dragging them in the plan sends), then copied
 * 24 ft north with one `copy_elements` (Copy and Paste). The footings are
 * anchored to the columns, so they follow the move without being picked, and
 * the copies are anchored to the copied columns. A copy starts with no mark;
 * the marks on the copies here were typed afterwards.
 *
 * Synthetic, far outside the campus, in its own group shown only on S-532.
 */

const FT = 304.8;
const SEAT_MM = 10 * FT;
const X0 = 520_000;
const Y0 = 520_000;
const at = (x: number, y: number) => ({ x: X0 + x * FT, y: Y0 + y * FT });

export const MEMBER_MOVE_GROUP = "group-s532-member-move";
export const MEMBER_MOVE_SHEET = "sheet-s532";
export const MEMBER_MOVE_PLAN_VIEW = "view-s532-plan";
export const MEMBER_MOVE_SCHEDULE_VIEW = "view-s532-schedule";
export const MEMBER_MOVE_IDS = { west: "s532-col-w", east: "s532-col-e", girder: "s532-girder", footingWest: "s532-ftg-w", footingEast: "s532-ftg-e" } as const;
export const MEMBER_COPY_IDS = { west: "s532-col-w2", east: "s532-col-e2", girder: "s532-girder2", footingWest: "s532-ftg-w2", footingEast: "s532-ftg-e2" } as const;

const SCHEDULE: ScheduleDefinitionV2 = {
  name: "GIRDERS AFTER MOVE AND COPY",
  source: { kind: "classes", classes: ["struct.beam"], includeSubclasses: true },
  columns: [
    { id: "mark", kind: "field", path: "mark", heading: "MARK" },
    { id: "qto.length", kind: "field", path: "qto.length", heading: "LENGTH", total: true },
  ],
  filters: [{ path: "group_id", op: "equals", value: MEMBER_MOVE_GROUP }],
  sort: [{ path: "mark", direction: "asc" }],
  groups: [],
  grandTotals: true,
  itemize: true,
  presentation: { kind: "list" },
  display: { textSizeMm: 3.5, emptyText: "NONE" },
};

/** The bay as first drawn, moved, then copied: the same three edits a person makes. */
export function showcaseMemberMoveCopy(): readonly Command[] {
  const ids = MEMBER_MOVE_IDS;
  const column = (elementId: string, mark: string, x: number): Command => ({
    type: "create_element", elementId, levelId: "L1", kind: "column", classId: "struct.column",
    placement: { kind: "point", position: at(x, 0) }, size: { widthMm: 406, depthMm: 406, heightMm: SEAT_MM }, values: { mark },
  });
  const footing = (elementId: string, x: number): Command => ({
    type: "create_element", elementId, levelId: "L1", kind: "component", classId: "struct.footing_pad", category: "footing", typeId: "type-ftg-5x5",
    placement: { kind: "point", position: at(x, 0) }, size: { widthMm: 1524, depthMm: 1524 },
  });
  const anchor = (elementId: string, columnId: string): Command => ({ type: "set_element_anchor", elementId: asElementId(elementId), anchor: { kind: "element", id: asElementId(columnId) } });
  return [
    column(ids.west, "MV-C1", 0),
    column(ids.east, "MV-C2", 20),
    { type: "create_element", elementId: ids.girder, levelId: "L1", kind: "beam", classId: "struct.beam", placement: { kind: "line", start: at(0, 0), end: at(20, 0) }, size: { widthMm: 305, depthMm: 610 }, values: { mark: "MV-G1" } },
    // Reference the underside on the column heads so all five members share the plan level.
    {
      type: "set_element_placement", elementId: ids.girder,
      placement: { kind: "line", levelId: "L1", start: at(0, 0), end: at(20, 0), startOffsetMm: SEAT_MM, endOffsetMm: SEAT_MM, lateral: "center", vertical: "bottom" },
    },
    footing(ids.footingWest, 0),
    footing(ids.footingEast, 20),
    anchor(ids.footingWest, ids.west),
    anchor(ids.footingEast, ids.east),
    // The footings aren't named: they follow their columns.
    { type: "move_elements", ids: [ids.west, ids.east, ids.girder].map(asElementId), delta: { x: 0, y: 8 * FT } },
    { type: "copy_elements", ids: Object.values(ids).map(asElementId), newIds: Object.values(MEMBER_COPY_IDS).map(asElementId), delta: { x: 0, y: 24 * FT } },
  ];
}

/** The plan, the schedule and sheet S-532. Run after `showcaseMemberMoveCopy`. */
export function showcaseMemberMoveCopySheet(): readonly Command[] {
  const ids = [...Object.values(MEMBER_MOVE_IDS), ...Object.values(MEMBER_COPY_IDS)].map(asElementId);
  const show = { [MEMBER_MOVE_GROUP]: "show" as const };
  const mark = (elementId: string, x: number, y: number): Command => ({
    type: "add_drawing_item", itemId: `tag-${elementId}`, ownerId: MEMBER_MOVE_PLAN_VIEW,
    shape: "tag", points: [at(x, y)], tag: { elementId, template: "mark", leader: false, mask: true },
  });
  const remark = (id: string, value: string): Command => ({ type: "set_element_values", elementIds: [asElementId(id)], values: { mark: value } });
  return [
    remark(MEMBER_COPY_IDS.west, "MV-C3"),
    remark(MEMBER_COPY_IDS.east, "MV-C4"),
    remark(MEMBER_COPY_IDS.girder, "MV-G2"),
    { type: "create_group", groupId: MEMBER_MOVE_GROUP, name: "S-532 Move and copy members", description: "A bay moved and copied whole, shown only on S-532.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: MEMBER_MOVE_GROUP },
    {
      type: "create_view",
      viewId: MEMBER_MOVE_PLAN_VIEW,
      name: "Move and copy plan",
      viewType: "floor_plan",
      crop: { min: at(-6, -5), max: at(28, 38) },
      props: { level: "Level 1", scale: 32, discipline: "structure", detailLevel: "fine", groupDisplay: show },
    },
    mark(MEMBER_MOVE_IDS.girder, 10, 10),
    mark(MEMBER_COPY_IDS.girder, 10, 34),
    mark(MEMBER_MOVE_IDS.west, -4, 11),
    mark(MEMBER_MOVE_IDS.east, 24, 11),
    mark(MEMBER_COPY_IDS.west, -4, 35),
    mark(MEMBER_COPY_IDS.east, 24, 35),
    { type: "create_view", viewId: MEMBER_MOVE_SCHEDULE_VIEW, name: "Girders After Move And Copy", viewType: "schedule", props: { discipline: "structure", scheduleV2: SCHEDULE } },
    { type: "create_sheet", sheetId: MEMBER_MOVE_SHEET, number: "S-532", name: "MEMBERS MOVED AND COPIED", discipline: "structure", group: "Structural", sortOrder: 376 },
    { type: "place_viewport", viewportId: "vp-s532-plan", sheetId: MEMBER_MOVE_SHEET, viewId: MEMBER_MOVE_PLAN_VIEW, center: { x: 245, y: 290 } },
    { type: "place_viewport", viewportId: "vp-s532-schedule", sheetId: MEMBER_MOVE_SHEET, viewId: MEMBER_MOVE_SCHEDULE_VIEW, center: { x: 615, y: 200 } },
    {
      type: "create_text_note",
      itemId: "note-s532-basis",
      ownerId: MEMBER_MOVE_SHEET,
      at: { x: 495, y: 345 },
      width: 250,
      textSize: 3,
      paragraphs: [
        { runs: [{ text: "MOVING AND COPYING WHOLE MEMBERS", bold: true }] },
        { runs: [{ text: "1. TWO COLUMNS AND A GIRDER WERE DRAWN AND MOVED 8 FT NORTH IN ONE EDIT (DRAG THEM, OR BUILDING.MOVEMEMBERS). THE FOOTINGS ARE ANCHORED TO THE COLUMNS AND FOLLOWED." }] },
        { runs: [{ text: "2. THE BAY WAS THEN COPIED 24 FT NORTH (COPY AND PASTE, OR BUILDING.COPYMEMBERS). COPIES KEEP SIZE AND LENGTH, START WITH NO MARK AND WERE MARKED AFTERWARDS." }] },
        { runs: [{ text: "3. A GIRDER MEETING A COLUMN IS A COINCIDENCE OF POINTS. NO CONNECTION OR LOAD PATH IS RECORDED." }] },
        { runs: [{ text: "4. SYNTHETIC DEMONSTRATION MEMBERS, NOT FOR CONSTRUCTION." }] },
      ],
    },
  ];
}
