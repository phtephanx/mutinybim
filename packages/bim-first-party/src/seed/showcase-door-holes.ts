// SPDX-License-Identifier: Apache-2.0
import { OPENING_CUT_KEYS, type Command } from "@permitzip/bim-kernel";

/**
 * A-1098: three doors of one size (930 × 2100) in one wall, each cutting a different hole: its own size; a hole
 * 57.5 mm past it each side and 90 mm above it, as a file can draw a leaf in a larger frame opening; and a hole off to
 * one side of it. The doors schedule the same; the wall, the plan and the elevation show each hole.
 */
export function showcaseDoorHoles(): readonly Command[] {
  const wallId = "showcase-door-hole-wall";
  const viewId = "view-a1098-door-holes";
  const planId = "view-a1098-door-holes-plan";
  const sheetId = "sheet-a1098-door-holes";
  const groupId = "group-a1098-door-holes";
  // Away from the campus plans and schedules, beside the sill witness (A-1076).
  const placed = (x: number, y: number) => ({ x: 250_000 + x, y: 275_000 + y });
  const door = (elementId: string, mark: string, s: number, values?: Record<string, number>): Command => ({
    type: "create_hosted", elementId, kind: "opening", openingType: "door", hostId: wallId,
    s, side: 1, mark, size: { widthMm: 930, heightMm: 2100 },
    ...(values ? { values } : {}),
  });
  const doors = ["showcase-door-hole-own", "showcase-door-hole-frame", "showcase-door-hole-side"];
  return [
    { type: "create_group", groupId, name: "A-1098 Door Holes", defaultVisibility: "hide" },
    {
      type: "create_element", elementId: wallId, kind: "wall", levelId: "L1",
      placement: { kind: "line", start: placed(0, 0), end: placed(7500, 0) },
      size: { heightMm: 2700, thicknessMm: 200 },
    },
    door(doors[0]!, "D-HOLE-A", 1500),
    door(doors[1]!, "D-HOLE-B", 3750, { [OPENING_CUT_KEYS.start]: 57.5, [OPENING_CUT_KEYS.end]: 57.5, [OPENING_CUT_KEYS.above]: 90 }),
    door(doors[2]!, "D-HOLE-C", 6000, { [OPENING_CUT_KEYS.start]: 20, [OPENING_CUT_KEYS.end]: 180 }),
    { type: "assign_elements_to_group", groupId, ids: [wallId, ...doors] },
    {
      type: "create_view", viewId, name: "Doors in holes larger than themselves", viewType: "elevation",
      crop: { min: { x: 300, y: -300 }, max: { x: 8200, y: 2800 } },
      props: {
        scale: 50, discipline: "architecture", groupDisplay: { [groupId]: "show" },
        section: { start: placed(-500, -1000), end: placed(8000, -1000), depthMm: 2000, direction: 1 },
      },
    },
    {
      type: "create_view", viewId: planId, name: "Doors in holes larger than themselves: plan", viewType: "floor_plan",
      crop: { min: placed(-200, -1100), max: placed(7700, 1100) },
      props: { level: "Level 1", scale: 50, discipline: "architecture", groupDisplay: { [groupId]: "show" } },
    },
    {
      type: "create_sheet", sheetId, number: "A-1098", name: "DOORS IN LARGER HOLES", discipline: "architecture",
      group: "Architectural", sortOrder: 1098, titleBlock: "ansi_b_mutinybim",
    },
    {
      type: "create_text_note", itemId: "note-a1098-door-holes", ownerId: sheetId, at: { x: 22, y: 20 },
      width: 310, textSize: 3.4,
      paragraphs: [
        { runs: [{ text: "ONE DOOR SIZE, THREE HOLES (mm)", bold: true }] },
        { runs: [{ text: "Hole A matches each door, 930 x 2100." }] },
        { runs: [{ text: "Hole B is 1045 x 2190, with 57.5 extra on each side and 90 above." }] },
        { runs: [{ text: "Hole C is 1130 x 2100, with 20 extra toward the wall's start and 180 toward its end." }] },
        { runs: [{ text: "Run opening-effective-sill to compare the three cuts with building.openingHole(ctx, id)." }] },
      ],
    },
    { type: "place_viewport", viewportId: "vp-a1098-door-holes", sheetId, viewId, center: { x: 175, y: 110 }, scale: 50, title: "none" },
    { type: "place_viewport", viewportId: "vp-a1098-door-holes-plan", sheetId, viewId: planId, center: { x: 175, y: 195 }, scale: 50, title: "none" },
  ];
}
