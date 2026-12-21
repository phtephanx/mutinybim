// SPDX-License-Identifier: Apache-2.0
import { orientedExtrusionFrame, primitivePlanSymbol, type Command, type ModelState, type PartPrimitive, type PartTypeDefinition } from "@permitzip/bim-kernel";

/**
 * G-910: railings of many pieces keep each piece's shape.
 *
 * A railing is one part of separate pieces (posts, rails, balusters, glass):
 * each an upright prism or an outline pushed along its own direction
 * (`oriented_extrusion`), as a script makes them with `parts.pieceAlong`.
 * An IFC railing the file draws as separate solids comes in the same way,
 * every face checked; if one piece isn't exact the whole railing stays
 * linked, saying which. Here, on Level 1, two script-made railings (their
 * types say so: source `script`, key `railing-pieces`):
 *
 * - SR-1: a stair railing climbing 30 degrees over 3 m: two 50 mm posts, a
 *   50 mm rail on the slope and five balusters.
 * - BR-1: a balcony railing that turns a corner, placed at 30 degrees: three
 *   posts, a level top rail on each run and a glass panel on each run.
 *
 * Sheet G-910 holds a plan, a section along SR-1 (its rail on the slope)
 * and a section along BR-1's first run (its posts, rail and glass). Synthetic, in its own group, shown only on G-910.
 */

const FT = 304.8;
// 20 m east of G-909's parts on their side: outside G-909's clear zone (to x 367,000) and the rooftop units'
// (from x 430,000), with no other sheet's elements within 12 m.
export const RAILING_PIECES_X0 = 380_000;
export const RAILING_PIECES_Y0 = 330_000;
const X0 = RAILING_PIECES_X0;
const Y0 = RAILING_PIECES_Y0;
const at = (x: number, y: number) => ({ x: X0 + x, y: Y0 + y });

export const RAILING_PIECES_GROUP = "group-g910-railing-pieces";
export const RAILING_PIECES_SHEET = "sheet-g910";
export const RAILING_PIECES_PLAN_VIEW = "view-g910-plan";
export const RAILING_PIECES_STAIR_SECTION_VIEW = "view-g910-stair-section";
export const RAILING_PIECES_BALCONY_SECTION_VIEW = "view-g910-balcony-section";

type V3 = readonly [number, number, number];
const round = (n: number) => Math.round(n * 1e6) / 1e6 + 0;

/** A section `w` across and `h` up, centred on the line it is pushed along. */
const section = (w: number, h = w): [number, number][] => [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];

/**
 * A solid pushed from `a` to `b` with `outline` across it, as `parts.pieceAlong` makes one (and the importer stores
 * one): upright, its outline in plan; any other way, an `oriented_extrusion` in the frame its direction gives.
 */
function piece(a: V3, b: V3, outline: [number, number][], material?: string): PartPrimitive {
  const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const length = Math.hypot(...d);
  const axis: [number, number, number] = [d[0] / length, d[1] / length, d[2] / length].map((n) => Math.round(n * 1e9) / 1e9 + 0) as [number, number, number];
  const frame = orientedExtrusionFrame(axis);
  const mat = material ? { material } : {};
  if (!frame) return { kind: "extrusion", profile: outline.map(([u, v]) => [round(a[0] + u), round(a[1] + v)]), z: round(a[2]), height: round(length), ...mat };
  const dot = (p: V3, f: V3) => p[0] * f[0] + p[1] * f[1] + p[2] * f[2];
  const profile = outline.map(([u, v]): [number, number] => {
    const p: V3 = [a[0] + frame.y[0] * u + frame.z[0] * v, a[1] + frame.y[1] * u + frame.z[1] * v, a[2] + frame.y[2] * u + frame.z[2] * v];
    return [round(dot(p, frame.y)), round(dot(p, frame.z))];
  });
  return { kind: "oriented_extrusion", profile, z: round(dot(a, frame.x)), height: round(length), axis, ...mat };
}

/** An upright post `w` square, `h` tall, from (x, y, z). */
const post = (x: number, y: number, z: number, w: number, h: number) => piece([x, y, z], [x, y, z + h], section(w));

const RISE = Math.tan(Math.PI / 6);
const GLASS: [number, number][] = [[-6, 0], [6, 0], [6, 900], [-6, 900]];
const STAIR: PartPrimitive[] = [
  post(0, 0, 0, 50, 1000),
  post(3000, 0, 3000 * RISE, 50, 1000),
  piece([0, 0, 1000], [3000, 0, 1000 + 3000 * RISE], section(50)),
  ...[500, 1000, 1500, 2000, 2500].map((x) => post(x, 0, x * RISE, 20, 950)),
];

const BALCONY: PartPrimitive[] = [
  post(0, 0, 0, 50, 1100),
  post(2400, 0, 0, 50, 1100),
  post(2400, 1600, 0, 50, 1100),
  // A level top rail on each run, 60 wide and 40 deep, its top at 1,100.
  piece([-25, 0, 1080], [2425, 0, 1080], section(60, 40)),
  piece([2400, -25, 1080], [2400, 1625, 1080], section(60, 40)),
  // A glass panel on each run, 12 thick, 100 up to 1,000 (its section from the line it is pushed along: across it, then up).
  piece([50, 0, 100], [2350, 0, 100], GLASS, "architecture.curtain_wall_glass"),
  piece([2400, 50, 100], [2400, 1550, 100], GLASS, "architecture.curtain_wall_glass"),
];

function railingType(typeName: string, geometry: PartPrimitive[]): PartTypeDefinition {
  return {
    familyName: "Steel railing", typeName, category: "generic",
    typeParams: [], typeValues: {}, instanceParams: [], connectors: [],
    geometry,
    // Each piece's plan outline.
    symbol: geometry.map(primitivePlanSymbol),
    tagFields: ["mark"],
    // Made the way the railing-pieces example script makes them, and saying so.
    source: { kind: "script", key: "railing-pieces" },
  };
}

export const RAILING_PIECES_STAIR_TYPE = railingType("Stair railing, 30 degrees", STAIR);
export const RAILING_PIECES_BALCONY_TYPE = railingType("Balcony railing, glass", BALCONY);

/** SR-1 and BR-1. */
export function showcaseRailingPieces(): readonly Command[] {
  return [
    { type: "place_part", partId: "g910-stair-railing", typeId: "g910-stair-type", partType: RAILING_PIECES_STAIR_TYPE, levelId: "L1", position: at(0, 0), mark: "SR-1" },
    { type: "place_part", partId: "g910-balcony-railing", typeId: "g910-balcony-type", partType: RAILING_PIECES_BALCONY_TYPE, levelId: "L1", position: at(500, 1500), rotationDeg: 30, mark: "BR-1" },
  ];
}

/** The plan, the two sections and sheet G-910. Run after `showcaseRailingPieces`. */
export function showcaseRailingPiecesSheet(model: ModelState): readonly Command[] {
  const ids = Object.keys(model.elements).filter((id) => id.startsWith("g910-") && model.elements[id]?.kind === "part");
  const show = { [RAILING_PIECES_GROUP]: "show" as const };
  return [
    { type: "create_group", groupId: RAILING_PIECES_GROUP, name: "G-910 Railings of many pieces", description: "Script-made railings of separate exact pieces, as an IFC railing of several solids also comes in; shown only on G-910.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: RAILING_PIECES_GROUP },
    {
      type: "create_view",
      viewId: RAILING_PIECES_PLAN_VIEW,
      name: "Railings of many pieces plan",
      viewType: "floor_plan",
      crop: { min: at(-800, -800), max: at(3800, 4200) },
      props: { level: "Level 1", scale: 24, discipline: "architecture", groupDisplay: show },
    },
    {
      type: "create_view",
      viewId: RAILING_PIECES_STAIR_SECTION_VIEW,
      name: "Section along the stair railing",
      viewType: "section",
      crop: { min: { x: 0, y: -0.5 * FT }, max: { x: 4000, y: 10 * FT } },
      props: {
        scale: 24,
        discipline: "architecture",
        groupDisplay: show,
        // West to east, 400 mm south of SR-1, looking north: its posts, balusters and the rail on its slope.
        section: { start: at(-500, -400), end: at(3500, -400), depthMm: 800, direction: 1, referencingViewId: RAILING_PIECES_PLAN_VIEW },
      },
    },
    {
      type: "create_view",
      viewId: RAILING_PIECES_BALCONY_SECTION_VIEW,
      name: "Section along the balcony railing",
      viewType: "section",
      crop: { min: { x: 0, y: -0.5 * FT }, max: { x: 3500, y: 5 * FT } },
      props: {
        scale: 24,
        discipline: "architecture",
        groupDisplay: show,
        // Along BR-1's first run (30 degrees round from east), 400 mm out from it, looking back at it: its posts, its
        // rail and its glass panel, the turned pieces drawn where they are, and the second run going away.
        section: { start: at(267, 904), end: at(3298, 2654), depthMm: 800, direction: 1, referencingViewId: RAILING_PIECES_PLAN_VIEW },
      },
    },
    { type: "create_sheet", sheetId: RAILING_PIECES_SHEET, number: "G-910", name: "RAILINGS OF MANY PIECES", discipline: "general", group: "Coordination", sortOrder: 910 },
    { type: "place_viewport", viewportId: "vp-g910-plan", sheetId: RAILING_PIECES_SHEET, viewId: RAILING_PIECES_PLAN_VIEW, center: { x: 220, y: 330 } },
    { type: "place_viewport", viewportId: "vp-g910-stair-section", sheetId: RAILING_PIECES_SHEET, viewId: RAILING_PIECES_STAIR_SECTION_VIEW, center: { x: 220, y: 110 } },
    { type: "place_viewport", viewportId: "vp-g910-balcony-section", sheetId: RAILING_PIECES_SHEET, viewId: RAILING_PIECES_BALCONY_SECTION_VIEW, center: { x: 580, y: 330 } },
    {
      type: "create_text_note",
      itemId: "note-g910-basis",
      ownerId: RAILING_PIECES_SHEET,
      at: { x: 450, y: 120 },
      width: 250,
      textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "RAILINGS OF MANY PIECES", bold: true }] },
        { runs: [{ text: "1. EACH RAILING IS ONE PART OF ITS SEPARATE PIECES, MADE BY A SCRIPT (PARTS.PIECEALONG): UPRIGHT PRISMS, AND OUTLINES PUSHED ALONG THEIR OWN DIRECTION (A LEVEL OR SLOPED RAIL). AN IFC RAILING DRAWN AS SEPARATE SOLIDS COMES IN THE SAME WAY, EVERY FACE CHECKED, AND EVERY SUCH RAILING IS WRITTEN TO IFC PIECE BY PIECE." }] },
        { runs: [{ text: "2. SR-1: THE RAIL KEEPS ITS 30 DEGREE SLOPE. BR-1: BOTH RUNS OF A RAILING THAT TURNS A CORNER, PLACED AT 30 DEGREES." }] },
        { runs: [{ text: "3. IF ONE PIECE ISN'T EXACT (A BENT RAIL DRAWN AS ONE SOLID, A SWEPT TUBE), THE WHOLE RAILING STAYS LINKED AND SAYS WHICH. A GUARDRAIL STAYS LINKED AS BEFORE." }] },
        { runs: [{ text: "4. SYNTHETIC DEMONSTRATION RAILINGS, NOT FOR CONSTRUCTION." }] },
      ],
    },
  ];
}
