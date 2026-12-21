// SPDX-License-Identifier: Apache-2.0
import type { Command } from "@permitzip/bim-kernel";

/**
 * A-1097: printed 3D views draw floors, roofs and ceilings. A two-storey
 * pavilion, 32 x 24 ft: walls on Level 1 and Level 2, a Level 2 floor that
 * overhangs the walls by 1 ft with a stair hole, a Level 1 ceiling, a gable
 * roof overhanging 2 ft, and an entry ramp rising 1 in 12. Two Level 1
 * partitions stand 10 ft tall: one under the floor, one under the stair hole.
 * The sheet prints the pavilion from the south-west and Level 2 cut 4 ft
 * above its floor, from above: the floor's edges and its stair hole print,
 * the partition under the floor is hidden and the one under the hole shows
 * through it. Synthetic, far outside the campus.
 */
const pt = (x: number, y: number) => ({ x, y });
const FT = 304.8;
const IN = 25.4;
/**
 * The pavilion's south-west corner, in mm. Clear of the campus DWG and well
 * past the placement checks' 200 ft reach from the S-603 bay (y up to 412 m),
 * so its floors and roof never count as the footprint of anything else.
 */
export const PRINTED_3D_FLOORS_ORIGIN = { x: 470_000, y: 560_000 } as const;
const X0 = PRINTED_3D_FLOORS_ORIGIN.x;
const Y0 = PRINTED_3D_FLOORS_ORIGIN.y;
const at = (xFt: number, yFt: number) => pt(Math.round(X0 + xFt * FT), Math.round(Y0 + yFt * FT));
const rect = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];
const mm = (ft: number) => Math.round(ft * FT);
/** An axis-aligned 3D crop box, in ft from the pavilion's south-west corner and up from Level 1. */
const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => ({
  center: { ...at((x0 + x1) / 2, (y0 + y1) / 2), z: mm((z0 + z1) / 2) },
  halfSize: { x: mm((x1 - x0) / 2), y: mm((y1 - y0) / 2), z: mm((z1 - z0) / 2) },
  rotationDeg: 0,
});

export const PRINTED_3D_FLOORS_SHEET = "sheet-a1097-printed-3d-floors";
export const PRINTED_3D_FLOORS_VIEWS = {
  whole: "view-a1097-pavilion-sw",
  cut: "view-a1097-level-2-cut",
} as const;
export const PRINTED_3D_FLOORS_IDS = {
  floor: "a1097-floor-l2",
  roof: "a1097-roof",
  ceiling: "a1097-ceiling-l1",
  ramp: "a1097-ramp",
  underFloor: "a1097-partition-under-floor",
  underHole: "a1097-partition-under-hole",
} as const;
const GROUP = "group-a1097-printed-3d-floors";
const W = 32;
const D = 24;
/** The stair hole in the Level 2 floor, in ft from the pavilion's south-west corner. */
export const PRINTED_3D_FLOORS_STAIR_HOLE = { x0: 21, y0: 13, x1: 29, y1: 21 } as const;

const wallIds = (level: string) => [0, 1, 2, 3].map((i) => `a1097-wall-${level.toLowerCase()}-${i}`);

/** Every element of the pavilion. */
export function printed3dFloorsElementIds(): string[] {
  return [...wallIds("L1"), ...wallIds("L2"), ...Object.values(PRINTED_3D_FLOORS_IDS)];
}

/** The pavilion: walls, the Level 2 floor with its stair hole, the Level 1 ceiling, the gable roof, the ramp and two partitions. */
export function showcasePrinted3dFloors(): readonly Command[] {
  const corners = rect(0, 0, W, D);
  // Each storey's walls run up to the next level: the gable ends stay open under the roof.
  const walls = (level: "L1" | "L2", heightFt: number): Command[] => wallIds(level).map((elementId, i) => ({
    type: "create_element", elementId, kind: "wall", levelId: level,
    placement: { kind: "line", start: corners[i]!, end: corners[(i + 1) % 4]! },
    size: { heightMm: mm(heightFt), thicknessMm: Math.round(8 * IN) }, values: { "architecture.is_external": true },
  }));
  const hole = PRINTED_3D_FLOORS_STAIR_HOLE;
  return [
    { type: "create_group", groupId: GROUP, name: "A-1097 Printed 3D Floors", description: "A pavilion whose floors, roof and ceiling print in 3D; shown only on A-1097.", defaultVisibility: "hide" },
    // A gable roof on the Roof level, overhanging 2 ft, its ridge running east-west 3 ft 6 in above the eaves.
    {
      type: "create_element", elementId: PRINTED_3D_FLOORS_IDS.roof, kind: "architecture.roof", levelId: "ROOF",
      placement: { kind: "area", outline: rect(-2, -2, W + 2, D + 2) },
      size: { thicknessMm: Math.round(10 * IN) },
      values: { "architecture.assembly_name": "A-1097 pavilion roof (gable)", "architecture.roof_form": "gable", "architecture.slope_direction_deg": 90, "architecture.slope_rise": 0.25 },
    },
    ...walls("L1", 12),
    ...walls("L2", 10),
    {
      type: "create_element", elementId: PRINTED_3D_FLOORS_IDS.floor, kind: "slab", levelId: "L2", typeId: "type-slab-concrete",
      placement: { kind: "area", outline: rect(-1, -1, W + 1, D + 1), holes: [rect(hole.x0, hole.y0, hole.x1, hole.y1)] },
      size: { thicknessMm: Math.round(8 * IN) },
    },
    { type: "create_ceiling", ceilings: [{ ceilingId: PRINTED_3D_FLOORS_IDS.ceiling, levelId: "L1", heightMm: mm(9), form: "flat", outline: rect(1, 1, 15, D - 1) }] },
    // An entry ramp against the south wall, rising 1 in 12 to the north, 12 ft long.
    {
      type: "create_element", elementId: PRINTED_3D_FLOORS_IDS.ramp, kind: "slab", levelId: "L1",
      placement: { kind: "area", outline: rect(10, -12, 16, 0), slope: { directionDeg: 90, rise: 1 / 12 } },
      size: { thicknessMm: Math.round(6 * IN) },
    },
    // Two 10 ft Level 1 partitions: one under the Level 2 floor, one under its stair hole.
    { type: "create_element", elementId: PRINTED_3D_FLOORS_IDS.underFloor, kind: "wall", levelId: "L1", placement: { kind: "line", start: at(17, 3), end: at(17, 11) }, size: { heightMm: mm(10), thicknessMm: Math.round(5 * IN) } },
    { type: "create_element", elementId: PRINTED_3D_FLOORS_IDS.underHole, kind: "wall", levelId: "L1", placement: { kind: "line", start: at(hole.x0 + 1, (hole.y0 + hole.y1) / 2), end: at(hole.x1 - 1, (hole.y0 + hole.y1) / 2) }, size: { heightMm: mm(10), thicknessMm: Math.round(5 * IN) } },
  ];
}

/** A-1097's group, two 3D views, sheet and note. Run after `showcasePrinted3dFloors`. */
export function showcasePrinted3dFloorsSheet(): readonly Command[] {
  const groupId = GROUP;
  const show = { discipline: "architecture", detailLevel: "fine", groupDisplay: { [groupId]: "show" } } as const;
  const cutTop = 12 + 4;
  return [
    { type: "assign_elements_to_group", ids: printed3dFloorsElementIds(), groupId },
    // The pavilion, its ramp and its roof's ridge (22 ft eaves + 3 ft 6 in rise).
    { type: "create_3d_view", viewId: PRINTED_3D_FLOORS_VIEWS.whole, name: "Pavilion from the south-west", cropBox: box(-3, -13, -1, W + 3, D + 3, 27), lookFrom: "south_west", projection: "orthographic", showCropBox: false },
    { type: "set_view_properties", viewId: PRINTED_3D_FLOORS_VIEWS.whole, props: show },
    {
      type: "create_3d_view", viewId: PRINTED_3D_FLOORS_VIEWS.cut, name: "Level 2 cut 4 ft above its floor, from above",
      cropBox: box(-3, -3, -1, W + 3, D + 3, cutTop),
      lookFrom: "top", projection: "orthographic", showCropBox: false,
    },
    { type: "set_view_properties", viewId: PRINTED_3D_FLOORS_VIEWS.cut, props: show },
    { type: "create_sheet", sheetId: PRINTED_3D_FLOORS_SHEET, number: "A-1097", name: "3D FLOORS, ROOFS, CEILINGS", discipline: "architecture", group: "Architectural", sortOrder: 1097, titleBlock: "ansi_b_mutinybim" },
    { type: "place_viewport", viewportId: "vp-a1097-pavilion-sw", sheetId: PRINTED_3D_FLOORS_SHEET, viewId: PRINTED_3D_FLOORS_VIEWS.whole, center: { x: 262, y: 92 }, scale: 128 },
    { type: "place_viewport", viewportId: "vp-a1097-level-2-cut", sheetId: PRINTED_3D_FLOORS_SHEET, viewId: PRINTED_3D_FLOORS_VIEWS.cut, center: { x: 262, y: 212 }, scale: 128 },
    {
      type: "create_text_note",
      itemId: "note-a1097-printed-3d-floors",
      ownerId: PRINTED_3D_FLOORS_SHEET,
      at: { x: 19, y: 20 },
      width: 160,
      textSize: 2.5,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: PRINTED 3D VIEWS DRAW FLOORS, ROOFS AND CEILINGS", bold: true }] },
        { runs: [{ text: "A printed (hidden-line) 3D view draws floor slabs, roofs and ceilings as solids, as the live 3D view does. Their edges print, and they hide what is behind them. A floor with a hole or an L-shaped outline prints as one body, and a ramp prints along its slope." }] },
        { runs: [{ text: "READ IT ON THE SHEET", bold: true }] },
        { runs: [{ text: "1. From the south-west: the Level 2 floor's edge runs 1 ft outside the walls, the gable roof overhangs 2 ft, and the entry ramp rises 1 in 12 to the south wall." }] },
        { runs: [{ text: "2. Level 2 cut 4 ft above its floor, from above: the floor and its 8 x 8 ft stair hole print. The Level 1 partition under the hole shows through it; the partition under the floor and the Level 1 ceiling are hidden." }] },
        { runs: [{ text: "Run it: documents.renderView(ctx, \"view-a1097-level-2-cut\") prints the cut view; documents.view3d makes a 3D view of your own that prints the same way." }] },
      ],
    },
  ];
}
