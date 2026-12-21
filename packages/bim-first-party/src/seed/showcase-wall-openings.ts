// SPDX-License-Identifier: Apache-2.0
import { levelElevationOf, OPENING_SHAPE_KEY, OPENING_SILL_KEY, type Command, type ModelState, type PartTypeDefinition } from "@permitzip/bim-kernel";

const pt = (x: number, y: number) => ({ x, y });
const FT = 304.8;
const IN = 25.4;
// Far outside the campus, east of the M-209 elbow and M-210 connector examples.
const X0 = 460_000;
const Y0 = 250_000;

export const WALL_OPENINGS_SYSTEM_OA = "sys-m211-outside-air";
export const WALL_OPENINGS_SYSTEM_EA = "sys-m211-exhaust";
export const WALL_OPENINGS_SHEET = "sheet-m211";
export const WALL_OPENINGS_PLAN = "view-m211-wall-openings";
export const WALL_OPENINGS_ELEVATION = "view-m211-wall-openings-elev";
export const WALL_OPENINGS_WALL = "m211-ext-wall";
/** The 7" round opening the outside-air duct ends in, and the 13" x 9" louver opening the exhaust duct passes. */
export const WALL_OPENINGS_ROUND = "m211-oa-opening";
export const WALL_OPENINGS_LOUVER = "m211-louver-opening";
/** A packaged unit's wall plenum (a part, not a run) seated in a second louver opening. */
export const WALL_OPENINGS_PLENUM_OPENING = "m211-plenum-opening";
export const WALL_OPENINGS_PLENUM = "m211-plenum";
/** Duct id prefixes. */
export const WALL_OPENINGS_OA_DUCT = "m211-oa";
export const WALL_OPENINGS_EA_DUCT = "m211-ea";
/** The ducts' centreline above Level 1, as in a typical apartment unit's outside-air intake. */
export const WALL_OPENINGS_CENTRE_MM = Math.round(10.85 * FT);

const WALL_THICKNESS = Math.round(10 * IN);
const ROUND_ALONG = 5 * FT;
const LOUVER_ALONG = 12 * FT;
const PLENUM_ALONG = 17 * FT;

const PLENUM_TYPE: PartTypeDefinition = {
  familyName: "Packaged unit wall plenum", typeName: "15 x 11", category: "generic",
  typeParams: [], typeValues: {}, instanceParams: [], connectors: [], tagFields: ["mark"],
  geometry: [{ kind: "box", center: [0, 0, 0], size: [Math.round(15 * IN), Math.round(12 * IN), Math.round(11 * IN)] }],
  symbol: [{ kind: "rect", center: [0, 0], size: [Math.round(15 * IN), Math.round(12 * IN)] }],
  source: { kind: "builtin", libraryVersion: "showcase" },
};

/**
 * M-211: a 6" round outside-air duct that ends inside a layered exterior wall
 * at a 7" round opening (where its wall cap goes), and a 12" x 8" exhaust duct
 * through a 13" x 9" louver opening beside it, and a packaged unit's 15" x 11"
 * wall plenum seated in a 16" x 12" louver opening. Each opening is centred on
 * what passes it, so the coordination check lists the ducts as penetrations to
 * sleeve and seal and finds nothing against the plenum, not hard clashes. Synthetic, on its own systems, far outside the
 * campus and hidden in every other view.
 */
export function showcaseWallOpeningRuns(): readonly Command[] {
  const at = (along: number, y: number) => pt(X0 + along, Y0 + y);
  const sill = (heightMm: number) => WALL_OPENINGS_CENTRE_MM - heightMm / 2;
  const OA = { id: WALL_OPENINGS_SYSTEM_OA, kind: "outside_air" as const, name: "Outside Air (M-211 demo)" };
  const EA = { id: WALL_OPENINGS_SYSTEM_EA, kind: "exhaust_air" as const, name: "Exhaust (M-211 demo)" };
  return [
    // The Showcase's own layered exterior wall type (10" cedar rainscreen); its exterior face is to the north.
    {
      type: "create_element", elementId: WALL_OPENINGS_WALL, kind: "wall", levelId: "L1", typeId: "type-wall-cedar",
      placement: { kind: "line", start: at(0, 0), end: at(20 * FT, 0) },
      size: { thicknessMm: WALL_THICKNESS, heightMm: 12 * FT },
    },
    {
      type: "create_hosted", elementId: WALL_OPENINGS_ROUND, kind: "opening", openingType: "opening", mark: "OA-1", hostId: WALL_OPENINGS_WALL,
      s: ROUND_ALONG, side: 1, size: { widthMm: 7 * IN, heightMm: 7 * IN },
      values: { [OPENING_SHAPE_KEY]: "round", [OPENING_SILL_KEY]: sill(7 * IN) },
    },
    {
      type: "create_hosted", elementId: WALL_OPENINGS_LOUVER, kind: "opening", openingType: "opening", mark: "L-1", hostId: WALL_OPENINGS_WALL,
      s: LOUVER_ALONG, side: 1, size: { widthMm: 13 * IN, heightMm: 9 * IN },
      values: { [OPENING_SILL_KEY]: sill(9 * IN) },
    },
    {
      type: "create_hosted", elementId: WALL_OPENINGS_PLENUM_OPENING, kind: "opening", openingType: "opening", mark: "L-2", hostId: WALL_OPENINGS_WALL,
      s: PLENUM_ALONG, side: 1, size: { widthMm: 16 * IN, heightMm: 12 * IN },
      values: { [OPENING_SILL_KEY]: sill(12 * IN) },
    },
    // A box 15" wide, 12" deep (through the 10" wall and 2" into the room) and 11" tall, centred on the opening.
    { type: "place_part", partId: WALL_OPENINGS_PLENUM, typeId: "m211-wall-plenum-type", partType: PLENUM_TYPE, levelId: "L1", position: at(PLENUM_ALONG, -1 * IN), offsetMm: WALL_OPENINGS_CENTRE_MM, mark: "PTAC-1" },
    // Ends 2" past the wall line, inside the wall, where its wall cap goes.
    {
      type: "route_run", idPrefix: WALL_OPENINGS_OA_DUCT, levelId: "L1", domain: "duct", size: { shape: "round", diameter: 6 * IN }, system: OA,
      elevationMm: WALL_OPENINGS_CENTRE_MM, insulation: null,
      points: [at(ROUND_ALONG, -6 * FT), at(ROUND_ALONG, 2 * IN)],
    },
    // Passes the wall to the louver outside.
    {
      type: "route_run", idPrefix: WALL_OPENINGS_EA_DUCT, levelId: "L1", domain: "duct", size: { shape: "rect", width: 12 * IN, height: 8 * IN }, system: EA,
      elevationMm: WALL_OPENINGS_CENTRE_MM, insulation: null,
      points: [at(LOUVER_ALONG, -6 * FT), at(LOUVER_ALONG, 1 * FT)],
    },
  ];
}

/** The sheet, its elevation and plan, and its note, with every piece kept to those views. Run after `showcaseWallOpeningRuns`. */
export function showcaseWallOpeningSheet(model: ModelState): readonly Command[] {
  const groupId = "group-m211-wall-openings";
  const ids = Object.values(model.elements)
    .filter((el) => /^m211-/.test(el.id) && el.kind !== "part_type")
    .map((el) => el.id);
  const l1 = levelElevationOf(model.elements, "L1");
  return [
    { type: "create_group", groupId, name: "M-211 Ducts Through Wall Openings", description: "An outside-air duct ending in a round wall opening, an exhaust duct through a louver opening and a unit's wall plenum in another; shown only on M-211.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId },
    // Looking north from inside the unit at the wall: both openings with their ducts centred in them.
    {
      type: "create_view",
      viewId: WALL_OPENINGS_ELEVATION,
      name: "Exterior wall openings, looking north",
      viewType: "elevation",
      crop: { min: pt(2 * FT, l1 + 8 * FT), max: pt(21 * FT, l1 + 13 * FT) },
      props: {
        scale: 12,
        discipline: "mechanical",
        groupDisplay: { [groupId]: "show" },
        section: { start: pt(X0 - 2 * FT, Y0 - 2 * FT), end: pt(X0 + 22 * FT, Y0 - 2 * FT), depthMm: Math.round(3 * FT), direction: 1 },
      },
    },
    {
      type: "create_view",
      viewId: WALL_OPENINGS_PLAN,
      name: "Ducts through the exterior wall",
      viewType: "floor_plan",
      crop: { min: pt(X0, Y0 - 7 * FT), max: pt(X0 + 19 * FT, Y0 + 2 * FT) },
      props: { level: "Level 1", discipline: "mechanical", scale: 24, showLineCodes: false, groupDisplay: { [groupId]: "show" } },
    },
    { type: "create_sheet", sheetId: WALL_OPENINGS_SHEET, number: "M-211", name: "DUCTS THROUGH WALL OPENINGS", discipline: "mechanical", group: "Mechanical", sortOrder: 413 },
    { type: "place_viewport", viewportId: "vp-m211-wall-openings-elev", sheetId: WALL_OPENINGS_SHEET, viewId: WALL_OPENINGS_ELEVATION, center: { x: 330, y: 270 }, scale: 12 },
    { type: "place_viewport", viewportId: "vp-m211-wall-openings", sheetId: WALL_OPENINGS_SHEET, viewId: WALL_OPENINGS_PLAN, center: { x: 330, y: 470 }, scale: 24 },
    {
      type: "create_text_note",
      itemId: "note-m211-wall-openings",
      ownerId: WALL_OPENINGS_SHEET,
      at: { x: 45, y: 55 },
      width: 520,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: DUCTS THROUGH WALL OPENINGS (ELEVATION AND PLAN BELOW)", bold: true }] },
        { runs: [{ text: "A 10\" layered exterior wall. Left: a 6\" round outside-air duct ends inside the wall at a 7\" round opening OA-1, where its wall cap goes. Right: a 12\"x8\" exhaust duct passes through a 13\"x9\" louver opening L-1. Far right: a packaged unit's 15\"x11\" wall plenum PTAC-1 seated in a 16\"x12\" louver opening L-2. All are centred 10'-10 1/4\" above the floor." }] },
        { runs: [{ text: "Each duct stays inside its opening, so the coordination check lists it as a penetration to sleeve and seal, not a hard clash; the plenum in its opening meets no wall at all. A duct that stands outside its opening is still a hard clash, and the message says whether the opening is too small or off-centre. The duct-through-wall-opening script shows both." }] },
      ],
    },
  ];
}
