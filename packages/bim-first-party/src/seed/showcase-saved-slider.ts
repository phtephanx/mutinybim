// SPDX-License-Identifier: Apache-2.0
import { partDefinition, type Command, type PartTypeDefinition } from "@permitzip/bim-kernel";

const pt = (x: number, y: number) => ({ x, y });
const sheetId = "sheet-g440-saved-slider";
const viewId = "view-g440-saved-slider";
const groupId = "group-g440-saved-slider";
const guideId = "showcase-slider-guide";
const shuttleId = "showcase-slider-shuttle";
const postId = "showcase-slider-post";
const x = 250_000;
const y = 269_000;

function fixtureBox(
  typeName: string,
  width: number,
  depth: number,
  height: number,
  frame?: NonNullable<PartTypeDefinition["datumFrames"]>[number],
): PartTypeDefinition {
  return partDefinition("Synthetic transfer cell", {
    typeName, category: "generic",
    typeParams: [{ name: "width", label: "Width along travel", kind: "length", unit: "mm" }],
    typeValues: { width }, instanceParams: [], connectors: [],
    geometry: [{ kind: "box", center: [0, 0, 0], size: [{ param: "width" }, depth, height] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [{ param: "width" }, depth] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "straight-slider-proof-1" },
    ...(frame ? { datumFrames: [frame] } : {}),
  });
}

/** An isolated, optically hidden proof view. The travel checker still uses the complete model. */
export function showcaseSavedSliderSheet(): readonly Command[] {
  const guide = fixtureBox("Guide", 4000, 200, 100, { name: "Rail", originMm: [100, 0, 300], yawDeg: 0 });
  const shuttle = fixtureBox("Shuttle", 400, 100, 100, { name: "Shoe", originMm: [{ formula: "-width / 2" }, 0, 0], yawDeg: 0 });
  const post = fixtureBox("Movable post", 120, 80, 200);
  return [
    { type: "create_group", groupId, name: "G-440 Saved Slider Proof", description: "Synthetic transfer cell; show on proof sheet only.", defaultVisibility: "hide" },
    { type: "place_part", partId: guideId, typeId: `${guideId}-type`, partType: guide, levelId: "L1", position: pt(x, y), offsetMm: 50, mark: "RAIL-1" },
    { type: "place_part", partId: shuttleId, typeId: `${shuttleId}-type`, partType: shuttle, levelId: "L1", position: pt(x + 300, y), offsetMm: 350, mark: "SHUTTLE-1" },
    { type: "place_part", partId: postId, typeId: `${postId}-type`, partType: post, levelId: "L1", position: pt(x + 1700, y + 450), offsetMm: 350, mark: "POST-1" },
    { type: "assign_elements_to_group", ids: [guideId, shuttleId, postId], groupId },
    {
      type: "set_straight_slider",
      childId: shuttleId,
      attachment: {
        format: "mutiny.straight-slider.v1", parent: { partId: guideId, frame: "Rail" }, childFrame: "Shoe",
        from: { name: "Home", travelMm: 0 }, to: { name: "Transfer", travelMm: 2000 }, parked: "Home",
      },
    },
    {
      type: "create_view", viewId, name: "Saved slider in plan", viewType: "floor_plan",
      crop: { min: pt(x - 2350, y - 800), max: pt(x + 2700, y + 1100) },
      props: { level: "Level 1", discipline: "architecture", scale: 20, groupDisplay: { [groupId]: "show" } },
    },
    { type: "create_sheet", sheetId, number: "G-440", name: "SAVED SLIDER TRAVEL", discipline: "general", group: "Coordination", sortOrder: 8440, titleBlock: "ansi_b_mutinybim" },
    {
      type: "create_text_note", itemId: "note-g440-saved-slider", ownerId: sheetId,
      at: { x: 28, y: 20 }, width: 295, textSize: 3.2,
      paragraphs: [
        { runs: [{ text: "SYNTHETIC TRANSFER CELL", bold: true }] },
        { runs: [{ text: "Open the plan viewport and select SHUTTLE-1. Check travel in the Inspector. Move POST-1 450 mm toward the guide, then recheck. The saved slide does not authorize physical motion." }] },
      ],
    },
    { type: "place_viewport", viewportId: "vp-g440-saved-slider", sheetId, viewId, center: { x: 175, y: 130 }, scale: 20, title: "none" },
  ];
}
