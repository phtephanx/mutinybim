// SPDX-License-Identifier: Apache-2.0
import type { Command } from "@permitzip/bim-kernel";

const FT = 304.8;
const IN = 25.4;
const groupId = "group-s605-secondary-girder";
export const EXCLUDE_SECONDARY_GIRDER = { path: "group_id", op: "not_equals", value: groupId } as const;
const X0 = 500_000;
const Y0 = 500_000;

const at = (x: number, y: number) => ({ x: Math.round(X0 + x * FT), y: Math.round(Y0 + y * FT) });

/** A small isolated S-605 bay: two secondary beams frame into one girder by explicit instance support ids. */
export function showcaseSecondaryGirder(): readonly Command[] {
  const sheetId = "sheet-s605-secondary-girder";
  const viewId = "view-s605-secondary-girder";
  const columns = [
    ["C-G1", 0, 0], ["C-G2", 30, 0], ["C-B1", 10, 20], ["C-B2", 20, 20],
  ] as const;
  const structuralSupports: Command[] = columns.flatMap(([mark, x, y]): Command[] => [
    {
      type: "create_element", elementId: `s605-f-${mark}`, levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad",
      placement: { kind: "point", position: at(x, y) }, baseOffsetMm: -Math.round(12 * IN),
      size: { widthMm: Math.round(4 * FT), depthMm: Math.round(4 * FT) }, values: { mark: `F-${mark}` },
    },
    {
      type: "create_element", elementId: `s605-c-${mark}`, levelId: "L1", kind: "column", classId: "struct.column_steel", material: "steel",
      placement: { kind: "point", position: at(x, y) }, topLevelId: "L2",
      size: { widthMm: Math.round(8 * IN), depthMm: Math.round(8 * IN) }, values: { mark, "struct.section": "W8X31", "struct.grade": "A992" },
    },
  ]);
  const beam = (id: string, mark: string, start: readonly [number, number], end: readonly [number, number], values: Readonly<Record<string, string | number>> = {}): Command => ({
    type: "create_element", elementId: id, levelId: "L2", kind: "beam", classId: "struct.beam_steel", label: "W16X26",
    placement: { kind: "line", start: at(start[0], start[1]), end: at(end[0], end[1]) },
    values: { mark, "struct.section": "W16X26", "struct.grade": "A992", "struct.elastic_modulus": 29_000, ...values },
  });
  const members = ["s605-beam-g1", "s605-beam-b1", "s605-beam-b2", ...columns.map(([mark]) => `s605-c-${mark}`), ...columns.map(([mark]) => `s605-f-${mark}`), "s605-deck"];
  return [
    { type: "create_group", groupId, name: "S-605 Secondary Beam and Girder", defaultVisibility: "hide" },
    ...structuralSupports,
    beam("s605-beam-g1", "G1", [0, 0], [30, 0]),
    beam("s605-beam-b1", "B1", [10, 0], [10, 20], { "struct.start_support": "s605-beam-g1" }),
    beam("s605-beam-b2", "B2", [20, 0], [20, 20], { "struct.start_support": "s605-beam-g1" }),
    {
      type: "create_element", elementId: "s605-deck", levelId: "L2", kind: "slab", classId: "struct.floor_deck",
      placement: { kind: "area", outline: [at(0, 0), at(30, 0), at(30, 20), at(0, 20)], spanDirectionDeg: 0 },
      size: { thicknessMm: Math.round(6 * IN) }, values: { mark: "D-1", "struct.occupancy": "office_space" },
    },
    { type: "assign_elements_to_group", groupId, ids: members },
    {
      type: "create_view", viewId, name: "Secondary Beam and Girder Load Path", viewType: "floor_plan",
      crop: { min: at(-5, -5), max: at(35, 25) },
      props: { level: "Level 2", scale: 32, discipline: "structure", groupDisplay: { [groupId]: "show" } },
    },
    // Identify the members in the note with their live marks, even when all three have the same section.
    ...([["b1", 10, 15], ["b2", 20, 15], ["g1", 6, 0]] as const).map(([id, x, y]): Command => ({
      type: "add_drawing_item", itemId: `tag-s605-${id}`, ownerId: viewId, shape: "tag", points: [at(x, y)],
      tag: { elementId: `s605-beam-${id}`, template: "fields", fields: ["mark", "struct.section"], leader: false, mask: true },
    })),
    { type: "create_sheet", sheetId, number: "S-605", name: "SECONDARY BEAM REACTIONS INTO GIRDERS", discipline: "structure", group: "Structural", sortOrder: 364 },
    { type: "place_viewport", viewportId: "vp-s605-secondary-girder", sheetId, viewId, center: { x: 245, y: 250 } },
    {
      type: "create_text_note", itemId: "note-s605-secondary-girder", ownerId: sheetId, at: { x: 460, y: 120 }, width: 210, textSize: 2.6,
      paragraphs: [
        { runs: [{ text: "SECONDARY BEAMS FRAME INTO G1", bold: true }] },
        { runs: [{ text: "B1 AND B2 NAME G1 IN THEIR INSTANCE-LEVEL struct.start_support VALUE. THE CONNECTION IS EXPLICIT; A PLAN CROSSING ALONE DOES NOT MAKE A SUPPORT." }] },
        { runs: [{ text: "THE STRUCTURAL GRAVITY LOAD PATH ANALYZES B1 AND B2 FIRST, THEN ADDS EACH END REACTION TO G1 AS A POINT LOAD AT ITS PROJECTED STATION. G1'S END REACTIONS CONTINUE TO THE SUPPORTING COLUMNS AND FOOTINGS." }] },
        { runs: [{ text: "MEMBER SELF-WEIGHT AND OFFICE LIVE LOAD ONLY. NO DECK OR FOOTING SELF-WEIGHT. SIMPLE SPANS." }] },
        { runs: [{ text: "NO LRFD/ASD COMBINATIONS OR FRAME ANALYSIS." }] },
        { runs: [{ text: "RUN THE secondary-beam-girder-load-path SCRIPT FOR THE CALCULATED REACTION VALUES." }] },
      ],
    },
  ];
}
