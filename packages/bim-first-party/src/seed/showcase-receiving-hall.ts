import { partDefinition, type Command, type ModelState } from "@permitzip/bim-kernel";

export const SHOWCASE_RECEIVING_HALL = {
  sheetId: "sheet-g059-receiving-hall",
  viewId: "view-g059-receiving-hall",
  ids: { load: "review-load", bollard: "review-bollard", guide: "review-guide", duct: "review-duct" },
  levelId: "L1",
} as const;

const { sheetId, viewId, ids, levelId } = SHOWCASE_RECEIVING_HALL;
const boxType = (name: string, size: [number, number, number]) => partDefinition("Receiving Hall Review", {
  typeName: name, category: "generic",
  typeParams: [], typeValues: {}, instanceParams: [], connectors: [],
  geometry: [{ kind: "box" as const, center: [0, 0, size[2] / 2] as [number, number, number], size }],
  symbol: [{ kind: "rect" as const, center: [0, 0] as [number, number], size: [size[0], size[1]] as [number, number] }],
  tagFields: ["mark"], source: { kind: "builtin" as const, libraryVersion: "showcase" },
});

/** G-059 is a real, editable lint review on an otherwise clear part of the Showcase model. */
export function showcaseReceivingHall(model: ModelState): readonly Command[] {
  if (model.elements[levelId]?.kind !== "level") throw new Error(`Receiving Hall needs the Showcase level ${levelId}`);
  const groupId = "group-g059-receiving-hall";
  const note = (key: string, x: number, y: number, width: number, size: number, title: string, text = ""): Command => ({
    type: "create_text_note", itemId: "note-g059-" + key, ownerId: sheetId, at: { x, y },
    width, textSize: size, paragraphs: [
      { runs: [{ text: title, bold: true }] }, ...(text ? [{ runs: [{ text }] }] : []),
    ],
  });
  return [
    { type: "create_group", groupId, name: "G-059 Receiving Hall Review", description: "A load envelope and three obstructions for the Receiving Hall review.", defaultVisibility: "show" },
    { type: "place_part", partId: ids.load, typeId: "review.fixed-load-envelope", partType: boxType("Fixed load envelope · 2,200 × 3,100", [2200, 12000, 3100]), levelId, position: { x: 180000, y: 120000 }, mark: "LOAD-01" },
    { type: "place_part", partId: ids.bollard, typeId: "review.apron-bollard", partType: boxType("Apron bollard", [360, 360, 1320]), levelId, position: { x: 180300, y: 116000 }, mark: "B-01" },
    { type: "place_part", partId: ids.guide, typeId: "review.west-guide", partType: boxType("West guide", [520, 520, 4380]), levelId, position: { x: 179100, y: 120000 }, mark: "G-01" },
    { type: "place_part", partId: ids.duct, typeId: "review.supply-duct", partType: boxType("Supply duct · underside 2,840", [4400, 1250, 620]), levelId, position: { x: 180000, y: 124000 }, offsetMm: 2840, mark: "D-01" },
    { type: "assign_elements_to_group", groupId, ids: [ids.load, ids.bollard, ids.guide, ids.duct] },
    { type: "create_view", viewId, name: "Receiving hall · clash review", viewType: "floor_plan", crop: { min: { x: 175500, y: 113000 }, max: { x: 184500, y: 127000 } }, props: { discipline: "general", level: levelId, phaseId: "phase-new" } },
    { type: "create_sheet", sheetId, number: "G-059", name: "RECEIVING HALL", discipline: "general", group: "Coordination", sortOrder: 817, titleBlock: "ansi_b_mutinybim" },
    { type: "place_viewport", viewportId: "vp-g059-review", viewId, sheetId, center: { x: 95, y: 130 }, scale: 75, title: "none" },
    note("plan", 35, 24, 119, 3.4, "01    /    LOAD ENVELOPE", "Plan   ·   2,200 wide   ×   3,100 high"),
    note("title", 172, 24, 165, 4.9, "Clear the receiving hall"),
    note("intro", 172, 39, 158, 3.1, "THREE CLASHES    /    ONE FIXED ENVELOPE", "In Checklist, open Checks and filter for LOAD-01. Choose Inspect decision on a hard clash. Start at B-01 and read up the plan."),
    note("duct", 172, 78, 154, 3.5, "03    /    D-01      Raise the duct", "Lift it 650 mm. The underside rises from 2,840 to 3,490 mm, leaving 390 mm above the load."),
    note("guide", 172, 126, 154, 3.5, "02    /    G-01      Shift the guide", "Move the west guide 720 mm west. Its inner face clears the side of the envelope by 260 mm."),
    note("bollard", 172, 174, 154, 3.5, "01    /    B-01      Move the bollard", "Move the apron bollard 1,050 mm east. The envelope now clears it by 70 mm."),
    note("script", 35, 234, 121, 3, "DESIGN STUDY    /    mm", "Static volume for clash review"),
    note("replay", 188, 227, 143, 3.1, "REPLAY THE REVIEW", "Run the inspect-decision example on a fresh Showcase to preview the three edits and four camera paths."),
  ];
}
