// SPDX-License-Identifier: Apache-2.0
import { lengthLabelText, type Command, type LengthLabel } from "@permitzip/bim-kernel";
import { showcasePrecastBeam } from "./showcase-precast";

/**
 * A-202: partition heads under the structure above. Six 4 7/8 in. partitions
 * stand on Level 1 under a strip of Level 2 framing, and the coordination
 * check (`checks.clashes({ types: ["junctions"] })`, rule
 * `wall-top-structure-gap`) says which of them stop short of it:
 *
 * - P-1, tied to Level 2 at -10 in. under an 8 in. slab: a 2 in. slot. Reported.
 * - P-2, the same wall with its top attached to the structure above: it meets the slab.
 * - P-3, tied to Level 2 at -10 in. under a flat roof built up from Level 2: a 10 in. slot. Reported.
 * - P-4, tied to Level 2 at -10 in. in the trough of a 12DT34 tee under a 3 in. topping: under the tee's flange, not short.
 * - P-5, tied to Level 2 at -10 in. under a shaft opening in the slab: nothing over it.
 * - P-6, a 42 in. pony wall under the slab: more than 2 ft under it, a deliberate low wall.
 *
 * The tee bears 8 in. on two bearing walls, as on S-603. Synthetic, far from
 * the campus and hidden in every other view.
 */

const FT = 304.8;
const IN = 25.4;
const X0 = 500_000;
const Y0 = 460_000;
/** Level 2, as the Showcase draws it. */
const H1 = Math.round(12 * FT);
const LENGTH_FT = 12;
const PARTITION = Math.round(4.875 * IN);
const SLAB = Math.round(8 * IN);
const ROOF = Math.round(10 * IN);
const LOW_WALL = Math.round(42 * IN);
const TOPPING = Math.round(3 * IN);
const TEE_DEPTH_IN = 34;
const BEARING_WALL = Math.round(8 * IN);

export const WALL_HEAD_GAP_SHEET = "sheet-a202-wall-heads";
export const WALL_HEAD_GAP_GROUP = "group-a202-wall-heads";
/** The partitions by mark, and the structure over them. */
export const WALL_HEAD_GAP_IDS = {
  walls: { "P-1": "a202-p1", "P-2": "a202-p2", "P-3": "a202-p3", "P-4": "a202-p4", "P-5": "a202-p5", "P-6": "a202-p6" },
  bearing: { "BW-1": "a202-bw1", "BW-2": "a202-bw2" },
  slab: "a202-slab",
  shaftSlab: "a202-shaft-slab",
  roof: "a202-roof",
  topping: "a202-topping",
  tee: "a202-dt",
} as const;
/** What the check reports on the strip: each partition with the structure it stops short of, and the slot. */
export const WALL_HEAD_GAP_FINDINGS: readonly (readonly [wall: string, structure: string, gapIn: number])[] = [
  ["P-1", WALL_HEAD_GAP_IDS.slab, 2],
  ["P-3", WALL_HEAD_GAP_IDS.roof, 10],
];

const at = (xFt: number, yFt: number) => ({ x: Math.round(X0 + xFt * FT), y: Math.round(Y0 + yFt * FT) });
const rect = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];

export function showcaseWallHeadGap(): readonly Command[] {
  const ids = WALL_HEAD_GAP_IDS;
  const w = ids.walls;
  /** A partition running north at `xFt`, 12 ft long. */
  const partition = (mark: keyof typeof w, xFt: number, top: { topLevelId: string; topOffsetMm: number } | { topSurface: { to: "structure" } } | { heightMm: number }): Command => ({
    type: "create_element", elementId: w[mark], levelId: "L1", kind: "wall", values: { mark },
    placement: { kind: "line", start: at(xFt, 0), end: at(xFt, LENGTH_FT) },
    ...("heightMm" in top ? { size: { thicknessMm: PARTITION, heightMm: top.heightMm } } : { ...top, size: { thicknessMm: PARTITION } }),
  });
  const tied = { topLevelId: "L2", topOffsetMm: Math.round(-10 * IN) };
  // The tee runs north at x = 28 ft, its top under the 3 in. topping; its stems are 3 ft either side.
  const teeX = 28;
  const span = LENGTH_FT + 4;
  const bearingTop = H1 - TOPPING - Math.round(TEE_DEPTH_IN * IN);
  const bearing = (mark: keyof typeof ids.bearing, yFt: number, side: 1 | -1): Command => ({
    type: "create_element", elementId: ids.bearing[mark], levelId: "L1", kind: "wall", values: { mark },
    placement: { kind: "line", start: { x: at(teeX - 6, 0).x, y: at(0, yFt).y + side * Math.round(BEARING_WALL / 2) }, end: { x: at(teeX + 6, 0).x, y: at(0, yFt).y + side * Math.round(BEARING_WALL / 2) } },
    size: { thicknessMm: BEARING_WALL, heightMm: bearingTop },
  });
  const planId = "view-a202-plan";
  const sectionId = "view-a202-section";
  const sheetId = WALL_HEAD_GAP_SHEET;
  // Measured captions follow the model's display units, including after a
  // saved unit change. Use the same rounded dimensions as the geometry.
  const caption = (key: string, y: number, prefix: string, mm?: number, suffix = ""): Command => {
    const label: LengthLabel | undefined = mm === undefined ? undefined : { kind: "length", prefix, mm, suffix, units: "imperial" };
    return {
      type: "add_drawing_item", itemId: `note-a202-${key}`, ownerId: sheetId, shape: "text", points: [{ x: 450, y }], textSize: 3,
      ...(label ? { text: lengthLabelText(label), lengthLabel: label } : { text: prefix }),
    };
  };
  const groupId = WALL_HEAD_GAP_GROUP;
  const members = [...Object.values(w), ...Object.values(ids.bearing), ids.slab, ids.shaftSlab, ids.roof, ids.topping, ids.tee];
  return [
    // Level 2 slab over P-1, P-2 and P-6; a flat roof over P-3; a topping on a double tee over P-4; a slab with a shaft over P-5.
    { type: "create_element", elementId: ids.slab, levelId: "L2", kind: "slab", values: { mark: "S-1" }, placement: { kind: "area", outline: rect(-2, -2, 10, LENGTH_FT + 2) }, size: { thicknessMm: SLAB } },
    { type: "create_element", elementId: ids.roof, levelId: "L2", kind: "architecture.roof", values: { mark: "R-1", "architecture.roof_form": "flat" }, placement: { kind: "area", outline: rect(12, -2, 20, LENGTH_FT + 2) }, size: { thicknessMm: ROOF } },
    { type: "create_element", elementId: ids.topping, levelId: "L2", kind: "slab", values: { mark: "S-2" }, placement: { kind: "area", outline: rect(teeX - 6, -2, teeX + 6, span - 2) }, size: { thicknessMm: TOPPING } },
    showcasePrecastBeam(ids.tee, "12DT34", "DT-1", at(teeX, -2), at(teeX, span - 2), -TOPPING),
    bearing("BW-1", -2, 1),
    bearing("BW-2", span - 2, -1),
    {
      type: "create_element", elementId: ids.shaftSlab, levelId: "L2", kind: "slab", values: { mark: "S-3" },
      placement: { kind: "area", outline: rect(36, -2, 44, LENGTH_FT + 2), holes: [rect(38, -1, 42, LENGTH_FT + 1).reverse()] }, size: { thicknessMm: SLAB },
    },
    partition("P-1", 0, tied),
    partition("P-2", 4, { topSurface: { to: "structure" } }),
    partition("P-6", 8, { heightMm: LOW_WALL }),
    partition("P-3", 16, tied),
    partition("P-4", teeX, tied),
    partition("P-5", 40, tied),
    { type: "create_group", groupId, name: "A-202 Partition Heads", description: "Six partitions under a slab, a flat roof, a double tee and a shaft, checked for a top short of the structure above; shown only on A-202.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", groupId, ids: members },
    {
      type: "create_view", viewId: planId, name: "Partition Heads Plan", viewType: "floor_plan",
      crop: { min: at(-4, -4), max: at(46, span) },
      props: { level: "Level 1", scale: 96, discipline: "architecture", groupDisplay: { [groupId]: "show" } },
    },
    // Across all six partitions at mid-length, looking north.
    {
      type: "create_view", viewId: sectionId, name: "Section Across the Partition Heads", viewType: "section",
      crop: { min: { x: -4 * FT, y: -1 * FT }, max: { x: 50 * FT, y: H1 + 3 * FT } },
      props: {
        scale: 48, discipline: "architecture", groupDisplay: { [groupId]: "show" },
        section: { start: at(-4, LENGTH_FT / 2), end: at(46, LENGTH_FT / 2), depthMm: Math.round(4 * FT), direction: 1 },
      },
    },
    { type: "create_sheet", sheetId, number: "A-202", name: "PARTITION HEADS UNDER THE STRUCTURE ABOVE", discipline: "architecture", group: "Architectural", sortOrder: 202 },
    { type: "place_viewport", viewportId: "vp-a202-section", sheetId, viewId: sectionId, center: { x: 250, y: 170 } },
    { type: "place_viewport", viewportId: "vp-a202-plan", sheetId, viewId: planId, center: { x: 250, y: 420 } },
    {
      type: "create_text_note", itemId: "note-a202-heads", ownerId: sheetId, at: { x: 450, y: 80 }, width: 300, textSize: 3,
      paragraphs: [
        { runs: [{ text: "PARTITION HEADS UNDER THE STRUCTURE ABOVE", bold: true, size: 4.5 }] },
        { runs: [{ text: "Read the six partitions from left to right in section. P-1 and P-3 stop short of the structure above. Review the intended joint before attaching either wall." }] },
      ],
    },
    caption("p1", 116, "P-1   WARNING   ", -tied.topOffsetMm - SLAB, " SHORT OF SLAB S-1. CHECK THE WALL HEAD."),
    caption("p2", 128, "P-2   TOP ATTACHED TO THE UNDERSIDE OF SLAB S-1."),
    caption("p6", 140, "P-6   LOW WALL   ", LOW_WALL, " HIGH. GAP EXCEEDS THE CHECK RANGE."),
    caption("p3", 152, "P-3   WARNING   ", -tied.topOffsetMm, " SHORT OF ROOF R-1. CHECK THE WALL HEAD."),
    caption("p4", 164, "P-4   UNDER THE TEE'S FLANGE. THE TOPPING IS NOT THE NEXT SURFACE."),
    caption("p5", 176, "P-5   BELOW THE SHAFT OPENING IN SLAB S-3. NO SLAB OVERHEAD."),
    {
      type: "create_text_note", itemId: "note-a202-method", ownerId: sheetId, at: { x: 450, y: 198 }, width: 250, textSize: 2.8,
      paragraphs: [
        { runs: [{ text: "COORDINATION CHECK", bold: true }] },
        { runs: [{ text: "The wall-top-structure-gap rule checks unattached tops against flat slabs and roofs. Set the project fit-up allowance and low-wall limit with min_gap_in and max_gap_in. These limits are project settings." }] },
        { runs: [{ text: "The BIMScript example wall-top-structure-gap runs checks.clashes for junctions, then attaches two wall tops as shown at P-2." }] },
      ],
    },
  ];
}
