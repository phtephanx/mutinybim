// SPDX-License-Identifier: Apache-2.0
import type { Command, PartTypeDefinition } from "@permitzip/bim-kernel";

/**
 * S-604: a building frame drawn as parts, classed as structure. A supplier's
 * frame often comes in as part types of category `generic`: columns, base
 * plates, rod bracing. The coordination check reads a generic part as a
 * service, so each column standing in its wall and each plate or rod bolted
 * to the next piece is a hard clash, as a duct through a wall would be.
 *
 * One 20 x 16 ft bay: four frame columns (FC-1 to FC-4) standing in two side
 * walls, a base plate under each (BP-1 to BP-4) and two roof-plane brace rods
 * crossing between the column tops (BR-1, BR-2). All ten are classed
 * `struct.framing_part` with `set_element_class` (what `equipment.setClass`
 * sends), so they draw under Structure and the check reads them as an
 * obstacle, as it reads a column or beam: no clash against the walls or
 * against each other. Two things are still reported:
 *
 * - SA-HIGH, a supply duct run through brace rod BR-1: a hard clash;
 * - FC-5, a fifth column of the same part type left unclassed in the south
 *   wall: a hard clash with that wall, as before.
 *
 * SA-LOW runs 3 ft under the rods and is clear. Synthetic, far from the
 * campus and hidden in every other view.
 */

const FT = 304.8;
const IN = 25.4;
// Far from every other sheet's example, past the placement checks' 200 ft reach: north of C-108's truck clearance
// strips (x 617 to 661 m, y up to 411 m), whose swept envelope would otherwise read this bay's slab as a building.
const X0 = 640_000;
const Y0 = 700_000;
const BAY_FT = 20;
const DEPTH_FT = 16;
const EAVE = Math.round(12 * FT);
/** The brace rods' underside, and SA-HIGH's centre. */
const ROD = Math.round(11 * FT);
const WALL = Math.round(8 * IN);

export const STRUCTURAL_FRAME_PARTS_SHEET = "sheet-s604-frame-parts";
export const STRUCTURAL_FRAME_PARTS_GROUP = "group-s604-frame-parts";
export const STRUCTURAL_FRAME_PARTS_CLASS = "struct.framing_part";
/** The bay's pieces, by mark. */
export const STRUCTURAL_FRAME_PARTS_IDS = {
  /** The frame, classed as structure. */
  frame: {
    "FC-1": "s604-fc-1", "FC-2": "s604-fc-2", "FC-3": "s604-fc-3", "FC-4": "s604-fc-4",
    "BP-1": "s604-bp-1", "BP-2": "s604-bp-2", "BP-3": "s604-bp-3", "BP-4": "s604-bp-4",
    "BR-1": "s604-br-1", "BR-2": "s604-br-2",
  },
  /** The same column type, left as it came in. */
  unclassed: { "FC-5": "s604-fc-5" },
  walls: { "W-1": "s604-w-1", "W-2": "s604-w-2" },
  slab: "s604-slab",
  ducts: { "SA-HIGH": "s604-sa-high-s1", "SA-LOW": "s604-sa-low-s1" },
} as const;
/** The two trial ducts' systems: runs with no equipment, kept off the building's air schematics. */
export const STRUCTURAL_FRAME_PARTS_SYSTEMS: readonly string[] = ["sys-s604-sa-high", "sys-s604-sa-low"];
/** What the coordination check reports on the bay, by mark: the duct through the rod and the unclassed column in its wall. */
export const STRUCTURAL_FRAME_PARTS_CLASHES: readonly (readonly [string, string])[] = [["BR-1", "SA-HIGH"], ["FC-5", "W-1"]];

// To a tenth of a millimetre: a 1 in. rod is 25.4 mm, not 25.
const mm = (v: number) => Math.round(v * 10) / 10;
const box = (x: number, y: number, z: number): PartTypeDefinition["geometry"] => [{ kind: "box", center: [0, 0, mm(z / 2)], size: [mm(x), mm(y), mm(z)] }];
/** A frame piece as a supplier's model brings it in: a plain box, category generic. */
const piece = (familyName: string, typeName: string, x: number, y: number, z: number): PartTypeDefinition => ({
  familyName, typeName, category: "generic",
  typeParams: [], typeValues: {}, instanceParams: [], connectors: [], tagFields: ["mark"],
  geometry: box(x, y, z),
  symbol: [{ kind: "rect", center: [0, 0], size: [mm(x), mm(y)] }],
  source: { kind: "builtin", libraryVersion: "showcase" },
});
const COLUMN_TYPE = piece("Frame column", "8 x 8 in.", 8 * IN, 8 * IN, EAVE);
const PLATE_TYPE = piece("Base plate", "14 x 14 x 3/4 in.", 14 * IN, 14 * IN, 0.75 * IN);
const ROD_TYPE = piece("Brace rod", "1 in. rod", Math.hypot(BAY_FT, DEPTH_FT) * FT, IN, IN);

export function showcaseStructuralFrameParts(): readonly Command[] {
  const at = (xFt: number, yFt: number) => ({ x: Math.round(X0 + xFt * FT), y: Math.round(Y0 + yFt * FT) });
  const ids = STRUCTURAL_FRAME_PARTS_IDS;
  const all = { ...ids.frame, ...ids.unclassed };
  const part = (mark: keyof typeof all, typeId: string, partType: PartTypeDefinition, xFt: number, yFt: number, more: { offsetMm?: number; rotationDeg?: number } = {}): Command => ({
    type: "place_part", partId: all[mark], typeId, partType, levelId: "L1", position: at(xFt, yFt), mark, ...more,
  });
  const column = (mark: keyof typeof all, xFt: number, yFt: number) => part(mark, "s604-frame-column", COLUMN_TYPE, xFt, yFt);
  const plate = (mark: keyof typeof all, xFt: number, yFt: number) => part(mark, "s604-frame-base-plate", PLATE_TYPE, xFt, yFt);
  // Roof-plane X bracing: each rod turned onto its diagonal between the column tops.
  const turn = (Math.atan2(DEPTH_FT, BAY_FT) * 180) / Math.PI;
  const rod = (mark: keyof typeof all, rotationDeg: number) => part(mark, "s604-frame-brace-rod", ROD_TYPE, BAY_FT / 2, DEPTH_FT / 2, { offsetMm: ROD, rotationDeg });
  const wall = (mark: keyof typeof ids.walls, yFt: number): Command => ({
    type: "create_element", elementId: ids.walls[mark], levelId: "L1", kind: "wall", label: mark, values: { mark },
    placement: { kind: "line", start: at(-2, yFt), end: at(BAY_FT + 2, yFt) }, size: { thicknessMm: WALL, heightMm: EAVE },
  });
  // Across BR-1's line, 4 ft in from the south wall.
  const duct = (mark: keyof typeof ids.ducts, elevationMm: number): Command => ({
    type: "route_run", idPrefix: ids.ducts[mark].replace(/-s1$/, ""), levelId: "L1", domain: "duct",
    size: { shape: "rect", width: Math.round(16 * IN), height: Math.round(12 * IN) }, elevationMm,
    system: { id: STRUCTURAL_FRAME_PARTS_SYSTEMS[mark === "SA-HIGH" ? 0 : 1]!, kind: "supply_air", name: mark }, insulation: null,
    points: [at(2, 4), at(8, 4)],
  });
  const planId = "view-s604-plan";
  const sectionId = "view-s604-section";
  const sheetId = STRUCTURAL_FRAME_PARTS_SHEET;
  const groupId = STRUCTURAL_FRAME_PARTS_GROUP;
  return [
    { type: "create_element", elementId: ids.slab, levelId: "L1", kind: "slab", values: { mark: "S-1" }, placement: { kind: "area", outline: [at(-2, -2), at(BAY_FT + 2, -2), at(BAY_FT + 2, DEPTH_FT + 2), at(-2, DEPTH_FT + 2)] }, size: { thicknessMm: Math.round(6 * IN) } },
    wall("W-1", 0),
    wall("W-2", DEPTH_FT),
    column("FC-1", 0, 0),
    column("FC-2", BAY_FT, 0),
    column("FC-3", 0, DEPTH_FT),
    column("FC-4", BAY_FT, DEPTH_FT),
    plate("BP-1", 0, 0),
    plate("BP-2", BAY_FT, 0),
    plate("BP-3", 0, DEPTH_FT),
    plate("BP-4", BAY_FT, DEPTH_FT),
    rod("BR-1", turn),
    rod("BR-2", -turn),
    // The same column type at mid-length of the south wall, left unclassed.
    column("FC-5", BAY_FT / 2, 0),
    duct("SA-HIGH", ROD),
    duct("SA-LOW", ROD - Math.round(3 * FT)),
    // Say what the frame is: one class, read by the view category, the class list and the clash check.
    { type: "set_element_class", elementIds: Object.values(ids.frame), classId: STRUCTURAL_FRAME_PARTS_CLASS },
    { type: "create_group", groupId, name: "S-604 Frame Drawn As Parts", description: "A frame bay of generic parts classed as structure, its two side walls and two trial ducts; shown only on S-604.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", groupId, ids: [ids.slab, ...Object.values(ids.walls), ...Object.values(all), ...Object.values(ids.ducts)] },
    {
      type: "create_view", viewId: planId, name: "Frame Bay Plan", viewType: "floor_plan",
      crop: { min: at(-5, -5), max: at(BAY_FT + 5, DEPTH_FT + 5) },
      props: { level: "Level 1", scale: 48, discipline: "structure", groupDisplay: { [groupId]: "show" } },
    },
    // Along the ducts, 4 ft in from the south wall, looking north: the rods at the column tops and both ducts.
    {
      type: "create_view", viewId: sectionId, name: "Section Along the Ducts, Looking North", viewType: "section",
      crop: { min: { x: -2 * FT, y: -2 * FT }, max: { x: (BAY_FT + 6) * FT, y: EAVE + 2 * FT } },
      props: {
        scale: 48, discipline: "structure", groupDisplay: { [groupId]: "show" },
        section: { start: at(-4, 3), end: at(BAY_FT + 4, 3), depthMm: Math.round((DEPTH_FT + 1) * FT), direction: 1 },
      },
    },
    { type: "create_sheet", sheetId, number: "S-604", name: "FRAME DRAWN AS PARTS: CLASH CHECK", discipline: "structure", group: "Structural", sortOrder: 363 },
    { type: "place_viewport", viewportId: "vp-s604-section", sheetId, viewId: sectionId, center: { x: 230, y: 170 } },
    { type: "place_viewport", viewportId: "vp-s604-plan", sheetId, viewId: planId, center: { x: 230, y: 400 } },
    {
      type: "create_text_note", itemId: "note-s604-frame-parts", ownerId: sheetId, at: { x: 450, y: 80 }, width: 300, textSize: 2.4,
      paragraphs: [
        { runs: [{ text: "A FRAME DRAWN AS PARTS IS STRUCTURE", bold: true }] },
        { runs: [{ text: "FC-1 TO FC-4: 8\" x 8\" FRAME COLUMNS STANDING IN WALLS W-1 AND W-2. BP-1 TO BP-4: 14\" x 14\" x 3/4\" BASE PLATES. BR-1, BR-2: 1\" BRACE RODS CROSSING BETWEEN THE COLUMN TOPS. ALL ARE PART TYPES OF CATEGORY GENERIC, AS A SUPPLIER'S FRAME MODEL BRINGS THEM IN." }] },
        { runs: [{ text: "THE TEN PIECES ARE CLASSED struct.framing_part (equipment.setClass IN A SCRIPT). THEY DRAW UNDER STRUCTURE, AND THE CLASH CHECK READS THEM AS IT READS A COLUMN OR BEAM: SOMETHING SERVICES MUST MISS, THAT STARTS NO CLASH OF ITS OWN." }] },
        { runs: [{ text: "CLASH CHECK (checks.clashes, HARD):", bold: true }] },
        { runs: [{ text: "FC-1 TO FC-4 AND BP-1 TO BP-4 IN WALLS W-1 AND W-2: CLEAR." }] },
        { runs: [{ text: "COLUMN ON PLATE, ROD TO COLUMN, ROD ACROSS ROD: NOT REPORTED." }] },
        { runs: [{ text: "SA-HIGH, A 16\" x 12\" SUPPLY DUCT THROUGH BRACE ROD BR-1: HARD CLASH." }] },
        { runs: [{ text: "SA-LOW, THE SAME DUCT 3'-0\" LOWER: CLEAR." }] },
        { runs: [{ text: "FC-5, THE SAME COLUMN TYPE LEFT UNCLASSED IN W-1: HARD CLASH WITH THE WALL, AS EVERY PIECE WAS BEFORE IT WAS CLASSED." }] },
        { runs: [{ text: "UNCLASSED, THIS BAY REPORTS 22 HARD CLASHES, 12 OF THEM AGAINST ITS OWN WALLS. THE structural-frame-parts SCRIPT EXAMPLE RUNS BOTH CHECKS." }] },
        { runs: [{ text: "NOT CHECKED: FRAME PIECE AGAINST FRAME PIECE. A PART HAS NO AXIS OR ENDS TO TELL A JOINT FROM A CLASH; REVIEW A PART FRAME'S CONNECTIONS AGAINST THE SUPPLIER'S DRAWINGS." }] },
      ],
    },
  ];
}
