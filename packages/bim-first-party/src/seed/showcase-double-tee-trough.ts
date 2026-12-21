// SPDX-License-Identifier: Apache-2.0
import type { Command, PartTypeDefinition } from "@permitzip/bim-kernel";
import { BLOCKOUTS_KEY, encodeBlockouts, type Blockout } from "@permitzip/bim-pack-structural";
import { showcasePrecastBeam } from "./showcase-precast";

/**
 * S-603: jet fans hung in a precast garage's double tee troughs. Two 12DT34
 * tees (catalogue section: 4 in. flange, stems 6 ft apart, 5 3/4 in. at the
 * bottom and 8 3/4 in. under the flange; typical PCI proportions, to confirm
 * against the precaster) span 40 ft with their tops on Level 2. Four
 * jet-fan-sized boxes (24 in. wide, 6 ft long, 18 in. high) hang from them:
 *
 * - JF-1 in DT-A's trough, between its stems, 3 in. under the flange;
 * - JF-2 in the joint trough between DT-A and DT-B (stem to stem), 3 in. under the flanges;
 * - JF-3 across DT-A's east stem: a hard clash;
 * - JF-4 under that stem, 3 in. below its bottom.
 *
 * 3 in. keeps each clear fan outside the 2 in. structure clearance, so the
 * soft check is quiet too. The tees bear 8 in. on two 8 in. bearing walls.
 * The clash check tests a precast tee by its section, flange and stems, so only
 * JF-3 is a hard clash. Before, a tee was a solid 12 ft x 34 in. box and all
 * three fans hung from it clashed.
 *
 * PC-6, an 18 in. precast column on its own pad footing, rises through the
 * joint between DT-A and DT-B 30 ft along and on up to the roof: one
 * continuous column, as a column added between girder lines to carry the
 * structure above is built. Each tee's flange is blocked out round it, 20 in.
 * long and 10 in. in from the flange edge (`struct.blockouts`, as
 * `building.setBeamBlockouts` stores it: DT-A's right side, DT-B's left), so
 * the structure check (`struct.member_clash`) reads no clash: the
 * blocked-out solids no longer overlap. The framing plan draws the notches.
 *
 * Synthetic, far from the campus and hidden in every other view.
 */

const FT = 304.8;
const IN = 25.4;
// East of the S-601 precast bay.
const X0 = 430_000;
const Y0 = 400_000;
const SPAN_FT = 40;
const H1 = Math.round(12 * FT);

export const DOUBLE_TEE_TROUGH_SHEET = "sheet-s603-double-tee-troughs";
export const DOUBLE_TEE_TROUGH_GROUP = "group-s603-double-tee-troughs";
/** The tees and the fans, by mark. */
export const DOUBLE_TEE_TROUGH_IDS = {
  tees: { "DT-A": "s603-dt-a", "DT-B": "s603-dt-b" },
  /** 8 in. bearing walls under the tees' ends. */
  walls: { "BW-1": "s603-bw-1", "BW-2": "s603-bw-2" },
  fans: { "JF-1": "s603-jf-1", "JF-2": "s603-jf-2", "JF-3": "s603-jf-3", "JF-4": "s603-jf-4" },
  /** The continuous column through the tees' joint, and its footing. */
  column: "s603-pc-5",
  footing: "s603-ftg-5",
} as const;
/** PC-6's place along the tees (ft), its size and the clear space round it inside each blockout (in.). */
export const DOUBLE_TEE_JOINT_COLUMN = { alongFt: 30, sizeIn: 18, clearIn: 1 } as const;
/** What the coordination check reports on the bay: JF-3 against DT-A, nothing else. */
export const DOUBLE_TEE_TROUGH_CLASHES: readonly (readonly [string, string])[] = [["DT-A", "JF-3"]];

const FLANGE = 4;
const FAN_W = 24;
const FAN_L = 72;
const FAN_H = 18;
const STEMS = 72;
/** Each clear fan's distance from the concrete, past the 2 in. structure clearance. */
const GAP = 3;
const DEPTH = 34;
const WALL = 8;

const JET_FAN_TYPE: PartTypeDefinition = {
  familyName: "Jet fan envelope", typeName: "24 x 18 x 72", category: "mechanical_equipment",
  typeParams: [], typeValues: {}, instanceParams: [], connectors: [], tagFields: ["mark"],
  geometry: [{ kind: "box", center: [0, 0, 0], size: [Math.round(FAN_W * IN), Math.round(FAN_L * IN), Math.round(FAN_H * IN)] }],
  symbol: [{ kind: "rect", center: [0, 0], size: [Math.round(FAN_W * IN), Math.round(FAN_L * IN)] }],
  source: { kind: "builtin", libraryVersion: "showcase" },
};

export function showcaseDoubleTeeTroughs(): readonly Command[] {
  const at = (xIn: number, yFt: number) => ({ x: Math.round(X0 + xIn * IN), y: Math.round(Y0 + yFt * FT) });
  const ids = DOUBLE_TEE_TROUGH_IDS;
  // As `building.beam` draws a `section: "12DT34"` tee, its top on Level 2.
  const col = DOUBLE_TEE_JOINT_COLUMN;
  // Each tee's flange blocked out round PC-6: looking north along the tees, the joint is DT-A's right and DT-B's left.
  const blockout = (side: Blockout["side"]): Blockout => ({ alongMm: col.alongFt * FT, side, lengthMm: (col.sizeIn + 2 * col.clearIn) * IN, depthMm: (col.sizeIn / 2 + col.clearIn) * IN });
  const tee = (mark: keyof typeof ids.tees, xIn: number): Command => {
    const cmd = showcasePrecastBeam(ids.tees[mark], "12DT34", mark, at(xIn, 0), at(xIn, SPAN_FT));
    if (cmd.type !== "create_element") throw new Error("showcase: a precast beam is created");
    return { ...cmd, values: { ...cmd.values, [BLOCKOUTS_KEY]: encodeBlockouts([blockout(mark === "DT-A" ? "right" : "left")]) } };
  };
  /** A fan hung from Level 2: `xIn` its centre across the tees, `dropIn` its top under the tee tops. */
  const fan = (mark: keyof typeof ids.fans, xIn: number, dropIn: number): Command => ({
    type: "place_part", partId: ids.fans[mark], typeId: "s603-jet-fan-type", partType: JET_FAN_TYPE, levelId: "L1",
    position: at(xIn, SPAN_FT / 2), offsetMm: Math.round(H1 - (dropIn + FAN_H / 2) * IN), mark,
  });
  const planId = "view-s603-plan";
  const sectionId = "view-s603-section";
  const detailId = "view-s603-blockout";
  const sheetId = DOUBLE_TEE_TROUGH_SHEET;
  const groupId = DOUBLE_TEE_TROUGH_GROUP;
  // The tees' ends sit on the walls' tops, flush with their outer faces.
  const wall = (mark: keyof typeof ids.walls, yFt: number, side: 1 | -1): Command => ({
    type: "create_element", elementId: ids.walls[mark], levelId: "L1", kind: "wall", label: mark,
    placement: { kind: "line", start: { x: at(-72, 0).x, y: at(0, yFt).y + side * Math.round((WALL / 2) * IN) }, end: { x: at(216, 0).x, y: at(0, yFt).y + side * Math.round((WALL / 2) * IN) } },
    size: { thicknessMm: Math.round(WALL * IN), heightMm: Math.round(H1 - DEPTH * IN) }, values: { mark },
  });
  return [
    tee("DT-A", 0),
    tee("DT-B", 144),
    wall("BW-1", 0, 1),
    wall("BW-2", SPAN_FT, -1),
    fan("JF-1", 0, FLANGE + GAP),
    fan("JF-2", STEMS, FLANGE + GAP),
    fan("JF-3", STEMS / 2, FLANGE + GAP),
    fan("JF-4", STEMS / 2, DEPTH + GAP),
    // PC-6 on its pad, from Level 1 straight up through the tees' joint to the roof.
    {
      type: "create_element", elementId: ids.footing, levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad",
      placement: { kind: "point", position: at(STEMS, col.alongFt) }, size: { widthMm: Math.round(5 * FT), depthMm: Math.round(5 * FT) },
      values: { "struct.footing_thickness_mm": Math.round(18 * IN), mark: "F-5" },
    },
    {
      type: "create_element", elementId: ids.column, levelId: "L1", kind: "column", classId: "struct.column_precast", material: "concrete",
      placement: { kind: "point", position: at(STEMS, col.alongFt) }, size: { widthMm: Math.round(col.sizeIn * IN), depthMm: Math.round(col.sizeIn * IN) },
      topLevelId: "ROOF", values: { "struct.section": "PC18X18", "material.id": "struct.precast_concrete", mark: "PC-6" },
    },
    { type: "create_group", groupId, name: "S-603 Double Tee Troughs", description: "Two 12DT34 tees and four jet fan envelopes hung in, across and under their stems; shown only on S-603.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", groupId, ids: [...Object.values(ids.tees), ...Object.values(ids.walls), ...Object.values(ids.fans), ids.footing, ids.column] },
    // The Level 2 framing plan: both tees with their stems dashed below and the section cut.
    {
      type: "create_view", viewId: planId, name: "Double Tee Framing Plan", viewType: "floor_plan",
      crop: { min: at(-84, -3), max: at(228, SPAN_FT + 3) },
      props: { level: "Level 2", scale: 48, discipline: "structure", groupDisplay: { [groupId]: "show" } },
    },
    // At framing-plan scale the two pens use up the 1 in. gap. A closer
    // view of the same joint shows the clearance on all four sides.
    {
      type: "create_view", viewId: detailId, name: "PC-6 Joint Blockout Plan", viewType: "floor_plan",
      crop: { min: at(STEMS - 46, col.alongFt - 3), max: at(STEMS + 46, col.alongFt + 3) },
      props: { level: "Level 2", scale: 8, discipline: "structure", groupDisplay: { [groupId]: "show" } },
    },
    // Across the tees at mid-span, looking north: the flanges, the four stems and the fans.
    {
      type: "create_view", viewId: sectionId, name: "Section Across DT-A and DT-B at Mid-Span", viewType: "section",
      crop: { min: { x: -2 * FT, y: H1 - 6 * FT }, max: { x: 28 * FT, y: H1 + 2 * FT } },
      props: {
        scale: 24, discipline: "structure", groupDisplay: { [groupId]: "show" },
        section: { start: at(-84, SPAN_FT / 2 - 4), end: at(276, SPAN_FT / 2 - 4), depthMm: Math.round(8 * FT), direction: 1 },
      },
    },
    { type: "create_sheet", sheetId, number: "S-603", name: "DOUBLE TEE TROUGHS: CLASH BY SECTION", discipline: "structure", group: "Structural", sortOrder: 362 },
    { type: "place_viewport", viewportId: "vp-s603-section", sheetId, viewId: sectionId, center: { x: 250, y: 170 } },
    { type: "place_viewport", viewportId: "vp-s603-plan", sheetId, viewId: planId, center: { x: 250, y: 420 } },
    { type: "place_viewport", viewportId: "vp-s603-blockout", sheetId, viewId: detailId, center: { x: 600, y: 385 } },
    {
      type: "create_text_note", itemId: "note-s603-troughs", ownerId: sheetId, at: { x: 450, y: 80 }, width: 300, textSize: 2.4,
      paragraphs: [
        { runs: [{ text: "JET FANS IN DOUBLE TEE TROUGHS", bold: true }] },
        { runs: [{ text: "DT-A AND DT-B: 12DT34, 4\" FLANGE, STEMS 6'-0\" APART, 5 3/4\" AT THE BOTTOM AND 8 3/4\" UNDER THE FLANGE. TYPICAL PCI DESIGN HANDBOOK PROPORTIONS: CONFIRM AGAINST THE PRECASTER'S SHOP DRAWINGS." }] },
        { runs: [{ text: "JF-1 TO JF-4: JET FAN ENVELOPES 24\" WIDE, 18\" HIGH, 6'-0\" LONG. THE TEES BEAR 8\" ON WALLS BW-1 AND BW-2." }] },
        { runs: [{ text: "CLASH CHECK (checks.clashes, HARD): THE TEES ARE TESTED BY THEIR SECTION, FLANGE AND STEMS, NOT A 12'-0\" x 34\" BOX.", bold: true }] },
        { runs: [{ text: "JF-1, IN DT-A'S TROUGH 3\" UNDER THE FLANGE: CLEAR." }] },
        { runs: [{ text: "JF-2, IN THE JOINT TROUGH BETWEEN DT-A AND DT-B 3\" UNDER THE FLANGES: CLEAR." }] },
        { runs: [{ text: "JF-3, ACROSS DT-A'S EAST STEM: HARD CLASH." }] },
        { runs: [{ text: "JF-4, UNDER DT-A'S EAST STEM 3\" BELOW IT: CLEAR." }] },
        { runs: [{ text: "FRAMING PLAN 2 SHOWS THE TEES FROM LEVEL 2 WITH THEIR STEMS DASHED; THE FANS HANG BELOW AND ARE SHOWN IN SECTION 1." }] },
        { runs: [{ text: "PC-6: A CONTINUOUS 18\" PRECAST COLUMN THROUGH THE JOINT BETWEEN DT-A AND DT-B, 30'-0\" ALONG, TO THE ROOF. EACH TEE'S FLANGE IS BLOCKED OUT 20\" x 10\" ROUND IT (1\" CLEAR), SEE FRAMING PLAN 2 AND ENLARGED PLAN 3.", bold: true }] },
        { runs: [{ text: "STRUCTURE CHECK (struct.member_clash): NO CLASH, THE BLOCKED-OUT TEES NO LONGER OVERLAP THE COLUMN. THROUGH WHOLE TEES IT WOULD CLASH WITH EACH. THE double-tee-column-blockout SCRIPT EXAMPLE (building.setBeamBlockouts) RUNS THE SAME CHECK." }] },
        { runs: [{ text: "THE double-tee-trough-clashes SCRIPT EXAMPLE RUNS THE SAME CHECK. A PLAIN RECTANGULAR BEAM IS STILL TESTED AS ITS BOX. 3\" IS PAST THE CHECK'S 2\" STRUCTURE CLEARANCE, SO NO CLEARANCE WARNING EITHER." }] },
      ],
    },
  ];
}
