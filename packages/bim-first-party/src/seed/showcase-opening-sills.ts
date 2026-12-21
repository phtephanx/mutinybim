// SPDX-License-Identifier: Apache-2.0
import { OPENING_SILL_KEY, type Command } from "@permitzip/bim-kernel";

export function showcaseOpeningSills(): readonly Command[] {
  const wallId = "showcase-sill-wall";
  const typeId = "showcase-window-sill-type";
  const viewId = "view-a1076-opening-sills";
  const sheetId = "sheet-a1076-opening-sills";
  const groupId = "group-a1076-opening-sills";
  // Isolate the witness from campus plans and schedules.
  const placed = (x: number, y: number) => ({ x: 250_000 + x, y: 260_000 + y });
  const window = (elementId: string, mark: string, s: number, heightMm: number, windowTypeId?: string, sillMm?: number): Command => ({
    type: "create_hosted", elementId, kind: "opening", openingType: "window", hostId: wallId,
    s, side: 1, mark, size: { widthMm: 900, heightMm },
    ...(windowTypeId ? { typeId: windowTypeId } : {}),
    ...(sillMm !== undefined ? { values: { [OPENING_SILL_KEY]: sillMm } } : {}),
  });
  return [
    { type: "create_group", groupId, name: "A-1076 Window Sill Fit", defaultVisibility: "hide" },
    {
      type: "create_element", elementId: wallId, kind: "wall", levelId: "L1",
      placement: { kind: "line", start: placed(0, 0), end: placed(6000, 0) },
      size: { heightMm: 2700, thicknessMm: 200 },
    },
    { type: "create_element_type", typeId, name: "Showcase window: 1100 mm sill", forKinds: ["opening"], values: { [OPENING_SILL_KEY]: 1100 } },
    window("showcase-sill-default", "W-SILL-A", 1500, 1700),
    window("showcase-sill-inherited", "W-SILL-B", 4500, 1500, typeId),
    // Its own sill over the type's 1100 mm, under opening.sill_mm: the one key the hole, 3D, energy and daylight read.
    window("showcase-sill-own", "W-SILL-C", 3000, 1000, typeId, 1500),
    { type: "assign_elements_to_group", groupId, ids: [wallId, "showcase-sill-default", "showcase-sill-inherited", "showcase-sill-own"] },
    {
      type: "create_view", viewId, name: "Default and inherited window sills", viewType: "elevation",
      crop: { min: { x: 0, y: -400 }, max: { x: 7000, y: 3100 } },
      props: {
        scale: 25, discipline: "architecture", groupDisplay: { [groupId]: "show" },
        section: { start: placed(-500, -1000), end: placed(6500, -1000), depthMm: 2000, direction: 1 },
      },
    },
    {
      type: "create_sheet", sheetId, number: "A-1076", name: "WINDOW SILL FIT", discipline: "architecture",
      group: "Architectural", sortOrder: 1076, titleBlock: "ansi_b_mutinybim",
    },
    {
      type: "create_text_note", itemId: "note-a1076-opening-sills", ownerId: sheetId, at: { x: 22, y: 20 },
      width: 310, textSize: 3.4,
      paragraphs: [
        { runs: [{ text: "NO INSTANCE SILL OVERRIDE", bold: true }] },
        { runs: [{ text: "Left: 900 mm default + 1700 mm window. Right: 1100 mm type sill + 1500 mm window. Both heads are 2600 mm on a 2700 mm wall." }] },
        { runs: [{ text: "Try the opening-effective-sill script. A third window with the same type and 1650 mm height is refused: its head would be 2750 mm." }] },
        { runs: [{ text: "OWN SILL", bold: true }] },
        { runs: [{ text: "Middle: the same type with its own 1500 mm sill (opening.sill_mm) + 1000 mm window, head 2500 mm. The hole, 3D, energy model and daylight all read this one sill; a value under any other key, such as architecture.sill_height, is no sill." }] },
      ],
    },
    { type: "place_viewport", viewportId: "vp-a1076-opening-sills", sheetId, viewId, center: { x: 178, y: 145 }, scale: 25, title: "none" },
  ];
}
