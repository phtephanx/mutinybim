// SPDX-License-Identifier: Apache-2.0
import { OPENING_SILL_KEY, type Command } from "@permitzip/bim-kernel";
import { showcasePrecastBeam } from "./showcase-precast";

/**
 * S-601 (#1226): structure against structure on a precast bay. Two inverted-tee
 * girders (drawn as their 24 in. x 46 in. envelope) sit on four 34 x 34 in.
 * columns, two 12 ft double tees (12DT34 envelopes) sit 4 in. on the girders'
 * ledges, and a 3 in. topping is cast over them. `checks.clashReport({ types:
 * ["structure"] })` reports nothing here: every overlap is a joint and every
 * seat is longer than the larger of clear span / 180 and 3 in. The
 * precast-bearing-check example shows a 1 in. seat and a beam through a
 * column reported. A beam end on nothing is a warning under its own rule id
 * (`struct.beam_end_unsupported`): the S-202 ramp's spandrels show it.
 *
 * Phases: an existing 8 in. wall (EW-1) runs up through both tees at mid-span.
 * It is demolished in New Construction, the phase that sets the tees, so the
 * two never stand together and the structure check reports no clash
 * (`phasesCoexist`). The section draws it dashed. Keep it to a later phase and
 * both tees clash with it.
 *
 * Beam pocket, south of the bay: an IT42/24 girder (IT-3) bears on two 8 in.
 * walls at its ends and crosses CMU-1, an 8 in. CMU wall 1 ft taller than
 * it, at mid-length, through BP-1: a 36 in. pocket cut the wall's full height
 * (`building.wallOpening`). A PC24X36 column (PC-5) stands in the pocket under
 * the girder. The girder passes through the void and the column bears it, so
 * neither clashes with the wall; without the pocket `struct.member_clash`
 * reports IT-3 through CMU-1 (the beam-pocket-check example shows it).
 */

const FT = 304.8;
const IN = 25.4;

/** The precast bay's member ids (load-path and schedule tests leave them out: #1214). */
export const SHOWCASE_PRECAST_BAY_IDS = {
  columns: ["pc-col-1", "pc-col-2", "pc-col-3", "pc-col-4"],
  footings: ["pc-ftg-1", "pc-ftg-2", "pc-ftg-3", "pc-ftg-4"],
  girders: ["pc-it-1", "pc-it-2"],
  tees: ["pc-dt-1", "pc-dt-2"],
  edge: "pc-edge",
  topping: "pc-topping",
  /** Existing, demolished in New Construction: never stands with the tees. */
  existingWall: "pc-existing-wall",
  /** The beam pocket: IT-3 through CMU-1's pocket BP-1, PC-5 in it on PF-5, IT-3's ends on BW-3 and BW-4. */
  pocketGirder: "pc-bp-it-3",
  pocketWalls: ["pc-bp-cmu-1", "pc-bp-bw-3", "pc-bp-bw-4"],
  pocket: "pc-bp-pocket",
  pocketColumn: "pc-bp-col-5",
  pocketFooting: "pc-bp-ftg-5",
} as const;

export const SHOWCASE_PRECAST_GROUP = "group-s601-precast-bay";

/** Where IT-3 runs (ft from the bay's origin, south of it), and CMU-1's height: 1 ft over the girder's top on Level 2. */
const POCKET_Y_FT = -30;
const POCKET_WALL_FT = 13;

/** How far each tee sits on its girder's ledge. */
export const SHOWCASE_PRECAST_SEAT_IN = 4;

export function showcasePrecastBearing(): readonly Command[] {
  const groupId = SHOWCASE_PRECAST_GROUP;
  const sheetId = "sheet-s601-precast-bearing";
  const planId = "view-s601-precast-plan";
  const sectionId = "view-s601-precast-section";
  // Isolated from the campus plans and schedules.
  const at = (x: number, y: number) => ({ x: Math.round(400_000 + x * FT), y: Math.round(400_000 + y * FT) });
  const ids = SHOWCASE_PRECAST_BAY_IDS;
  const seat = SHOWCASE_PRECAST_SEAT_IN / 12;
  // A stored note is literal text. Keep its nominal dimensions readable after a model unit change.
  const dual = (inches: number) => `${inches} [${(inches * IN).toFixed(1)}]`;
  const corners: readonly (readonly [number, number])[] = [[0, 0], [30, 0], [0, 40], [30, 40]];
  const columns: Command[] = corners.flatMap(([x, y], i) => [
    {
      type: "create_element", elementId: ids.footings[i]!, levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad",
      placement: { kind: "point", position: at(x, y) }, baseOffsetMm: -Math.round(8 * IN),
      size: { widthMm: Math.round(7 * FT), depthMm: Math.round(7 * FT) }, values: { mark: `PF-${i + 1}` },
    },
    {
      type: "create_element", elementId: ids.columns[i]!, levelId: "L1", kind: "column", material: "concrete",
      placement: { kind: "point", position: at(x, y) }, size: { widthMm: Math.round(34 * IN), depthMm: Math.round(34 * IN) },
      topLevelId: "L2", values: { mark: `PC-${i + 1}` },
    },
  ]);
  const beam = (elementId: string, mark: string, from: readonly [number, number], to: readonly [number, number], widthIn: number, depthIn: number): Command => ({
    type: "create_element", elementId, levelId: "L2", kind: "beam", label: mark,
    placement: { kind: "line", start: at(from[0], from[1]), end: at(to[0], to[1]) },
    size: { widthMm: Math.round(widthIn * IN), depthMm: Math.round(depthIn * IN) }, values: { mark },
  });
  const pocketMembers = [ids.pocketGirder, ...ids.pocketWalls, ids.pocket, ids.pocketColumn, ids.pocketFooting];
  const members = [...ids.footings, ...ids.columns, ...ids.girders, ...ids.tees, ids.edge, ids.topping, ids.existingWall, ...pocketMembers];
  const pocketSectionId = "view-s601-pocket-section";
  /** A wall along y at `x` ft, `heightMm` tall, from `y0` to `y1` ft. */
  const wall = (elementId: string, mark: string, x: number, y0: number, y1: number, heightMm: number): Command => ({
    type: "create_element", elementId, levelId: "L1", kind: "wall", label: mark,
    placement: { kind: "line", start: at(x, y0), end: at(x, y1) },
    size: { thicknessMm: Math.round(8 * IN), heightMm }, values: { mark },
  });
  const soffit = Math.round(12 * FT - 42 * IN);
  const pocketHeight = Math.round(POCKET_WALL_FT * FT);
  const pocket: readonly Command[] = [
    // IT-3's ends sit the bearing walls' full 8 in.: their outer faces are its ends.
    showcasePrecastBeam(ids.pocketGirder, "IT42/24", "IT-3", at(0, POCKET_Y_FT), at(30, POCKET_Y_FT)),
    wall(ids.pocketWalls[1], "BW-3", 4 / 12, POCKET_Y_FT - 6, POCKET_Y_FT + 6, soffit),
    wall(ids.pocketWalls[2], "BW-4", 30 - 4 / 12, POCKET_Y_FT - 6, POCKET_Y_FT + 6, soffit),
    wall(ids.pocketWalls[0], "CMU-1", 15, POCKET_Y_FT - 12, POCKET_Y_FT + 12, pocketHeight),
    // 36 in. wide, the wall's full height, centred on IT-3: the girder's 36 in. bottom flange and PC-5 pass through it.
    {
      type: "create_hosted", elementId: ids.pocket, kind: "opening", openingType: "opening", mark: "BP-1", hostId: ids.pocketWalls[0],
      s: Math.round(12 * FT), side: 1, size: { widthMm: Math.round(36 * IN), heightMm: pocketHeight }, values: { [OPENING_SILL_KEY]: 0 },
    },
    {
      type: "create_element", elementId: ids.pocketFooting, levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad",
      placement: { kind: "point", position: at(15, POCKET_Y_FT) }, baseOffsetMm: -Math.round(8 * IN),
      size: { widthMm: Math.round(7 * FT), depthMm: Math.round(7 * FT) }, values: { mark: "PF-5" },
    },
    // 36 in. along the wall, 24 in. across it: it fills the pocket's width.
    {
      type: "create_element", elementId: ids.pocketColumn, levelId: "L1", kind: "column", classId: "struct.column_precast", material: "concrete",
      placement: { kind: "point", position: at(15, POCKET_Y_FT) }, size: { widthMm: Math.round(24 * IN), depthMm: Math.round(36 * IN) },
      topLevelId: "L2", topOffsetMm: -Math.round(42 * IN), values: { "struct.section": "PC24X36", "material.id": "struct.precast_concrete", mark: "PC-5" },
    },
  ];
  return [
    { type: "create_group", groupId, name: "S-601 Precast Bay", defaultVisibility: "hide" },
    ...columns,
    beam(ids.girders[0], "IT-1", [0, 0], [30, 0], 24, 46),
    beam(ids.girders[1], "IT-2", [0, 40], [30, 40], 24, 46),
    // E-1 drops 12 in. between the girders. Its plumb cuts butt both faces with zero bearing.
    {
      type: "create_element", elementId: ids.edge, levelId: "L2", kind: "beam", label: "E-1",
      placement: { kind: "line", start: at(2, 1), end: at(2, 39) }, endOffsetMm: -Math.round(FT),
      size: { widthMm: Math.round(12 * IN), depthMm: Math.round(18 * IN) }, values: { mark: "E-1" },
    },
    // The girder's face is 12 in. off its line; each tee starts `seat` inside it.
    beam(ids.tees[0], "DT-1", [9, 1 - seat], [9, 39 + seat], 144, 34),
    beam(ids.tees[1], "DT-2", [21, 1 - seat], [21, 39 + seat], 144, 34),
    {
      type: "create_element", elementId: ids.topping, levelId: "L2", kind: "slab", label: "CIP topping",
      placement: { kind: "area", outline: [at(3, 0), at(27, 0), at(27, 40), at(3, 40)] },
      size: { thicknessMm: Math.round(3 * IN) }, values: { mark: "TOPPING" },
    },
    // Past both tees' edges and clear of the columns, and taller than the tees, so only the phases keep it quiet.
    {
      type: "create_element", elementId: ids.existingWall, levelId: "L1", kind: "wall", label: "EW-1 existing wall",
      placement: { kind: "line", start: at(-4, 20), end: at(34, 20) },
      size: { thicknessMm: Math.round(8 * IN), heightMm: Math.round(16 * FT) }, values: { mark: "EW-1" },
    },
    { type: "set_element_phases", ids: [ids.existingWall], phaseCreated: "phase-existing", phaseDemolished: "phase-new" },
    ...pocket,
    { type: "assign_elements_to_group", groupId, ids: members },
    {
      type: "create_view", viewId: planId, name: "Precast Bearing Bay Framing Plan", viewType: "floor_plan",
      crop: { min: at(-6, -6), max: at(36, 46) },
      props: { level: "Level 2", scale: 48, discipline: "structure", groupDisplay: { [groupId]: "show" } },
    },
    {
      type: "create_view", viewId: sectionId, name: "Section Through DT-1 at IT-1 and IT-2", viewType: "section",
      crop: { min: { x: -2 * FT, y: -3 * FT }, max: { x: 48 * FT, y: 18 * FT } },
      props: {
        scale: 48, discipline: "structure", groupDisplay: { [groupId]: "show" },
        section: { start: at(9, -3), end: at(9, 43), depthMm: Math.round(8 * FT), direction: 1 },
      },
    },
    // Along CMU-1's west face, looking east at it: IT-3 cut in front, BP-1 and PC-5 under the girder behind.
    {
      type: "create_view", viewId: pocketSectionId, name: "Beam Pocket BP-1 in CMU-1 at IT-3", viewType: "section",
      crop: { min: { x: -1 * FT, y: -2 * FT }, max: { x: 25 * FT, y: 15 * FT } },
      props: {
        scale: 48, discipline: "structure", groupDisplay: { [groupId]: "show" },
        section: { start: at(13, POCKET_Y_FT - 12), end: at(13, POCKET_Y_FT + 12), depthMm: Math.round(4 * FT), direction: -1 },
      },
    },
    {
      type: "create_sheet", sheetId, number: "S-601", name: "PRECAST BEARING & MEMBER COORDINATION", discipline: "structure",
      group: "Structural", sortOrder: 360,
    },
    { type: "place_viewport", viewportId: "vp-s601-plan", sheetId, viewId: planId, center: { x: 240, y: 290 } },
    { type: "place_viewport", viewportId: "vp-s601-section", sheetId, viewId: sectionId, center: { x: 600, y: 190 } },
    { type: "place_viewport", viewportId: "vp-s601-pocket", sheetId, viewId: pocketSectionId, center: { x: 600, y: 480 } },
    {
      type: "create_text_note", itemId: "note-s601-checks", ownerId: sheetId, at: { x: 470, y: 330 }, width: 260, textSize: 2.4,
      paragraphs: [
        { runs: [{ text: "STRUCTURE AGAINST STRUCTURE    NOMINAL DIMENSIONS IN INCHES [MM]", bold: true }] },
        { runs: [{ text: "1. MEMBER CLASH (struct.member_clash): BEAMS, COLUMNS AND WALLS OVERLAPPING AWAY FROM A JOINT, AND A BEAM ABOVE ITS SLAB. SEATS, FRAMED ENDS AND THE TOPPING OVER THE TEES ARE JOINTS." }] },
        { runs: [{ text: `2. BEARING (struct.bearing_length). DT-1 AND DT-2 SIT ${dual(SHOWCASE_PRECAST_SEAT_IN)} ON THE IT LEDGES. IT-1 AND IT-2 SIT ${dual(17)} ON THE COLUMNS. THE SLOPED WEST EDGE BEAM E-1 FRAMES FLUSH INTO BOTH GIRDERS. ITS PLUMB ENDS HAVE NO SEAT.` }] },
        { runs: [{ text: `THIS EXAMPLE CHECKS THE GREATER OF CLEAR SPAN/180 AND ${dual(3)} (ACI 318-19 16.2.6.2). THE VIEW SHOWS ENVELOPES. VERIFY STEM AND PAD CONTACT, TOLERANCES AND CAPACITY SEPARATELY.` }] },
        { runs: [{ text: "3. FREE END (struct.beam_end_unsupported): VERIFY THE SEAT, CONNECTION OR CANTILEVER AT EACH FLAGGED END (S-202 RAMP SPANDRELS SP-N AND SP-S). A NEARBY STRUCTURAL PART ALONE CANNOT CONFIRM BEARING." }] },
        { runs: [{ text: `4. RUN checks.clashReport(ctx, { types: ["structure"] }) TO CHECK THIS BAY. THE precast-bearing-check EXAMPLE SHOWS A ${dual(1)} SEAT AND A BEAM THROUGH A COLUMN. COMPARE THE TRIAL STEEL TUBE ON C-6 IN THAT EXAMPLE. VERIFY ITS CONNECTION SEPARATELY FROM THE PRECAST LIMIT.` }] },
        { runs: [{ text: "5. PHASES: EXISTING WALL EW-1 (DASHED IN THE SECTION) IS DEMOLISHED IN NEW CONSTRUCTION, BEFORE THE TEES ARE SET, SO IT IS NOT A CLASH. TEMPORARY WORK BUILT AND REMOVED IN ONE PHASE CAN STILL CLASH WITH NEW WORK IN THAT PHASE." }] },
        { runs: [{ text: `6. BEAM POCKET: IT-3 PASSES CMU-1 THROUGH POCKET BP-1, ${dual(36)} WIDE AND THE WALL'S FULL HEIGHT (building.wallOpening), AND PC-5 STANDS IN IT UNDER THE GIRDER. NEITHER CLASHES WITH THE WALL. A POCKET TOO SMALL FOR THE LEDGE STILL CLASHES AND SAYS SO (beam-pocket-check EXAMPLE).` }] },
      ],
    },
  ];
}
