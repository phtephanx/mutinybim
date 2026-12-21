// SPDX-License-Identifier: Apache-2.0
import { referenceSurfaceContacts, type Command, type ModelState, type PartTypeDefinition, type Sketch } from "@permitzip/bim-kernel";

/**
 * G-909: parts on their side keep their own shape.
 *
 * A part type's extrusion (an outline pushed up) placed on its side lies
 * along the part's x, its outline the cross-section. The 3D view, sections,
 * clash and exports draw it as that shape, never the box around it. Here, on
 * Level 1:
 *
 * - LU-1: an L-shaped precast unit (a 600 mm foot and upstand, 150 mm
 *   thick, 2 m long) on its side, with a 2 in. pipe running along its open
 *   corner. The pipe is inside the unit's box but clear of the unit, so no
 *   clash is reported (before, its box clashed).
 * - SL-1, SL-2: a timber sleeper as an IFC prism lying level comes in: a
 *   trapezoid 260 mm at its foot, 220 mm at its top, 180 mm high and 2.6 m
 *   long, a generic model stood on its side. SL-2 is turned 30 degrees.
 * - TR-1: a rectangular transition, a loft from an 800 x 100 mm opening to a
 *   350 x 250 mm one 150 mm to one side, 600 mm long. Two sections with the
 *   same number of corners are joined corner to corner, so each of its four
 *   sides is one flat face: a trapezoid in the plan and in the long section.
 *
 * Sheet G-909 holds a plan, a section across the L and the sleepers looking
 * along them (each shows its own cross-section) and a section along their
 * length.
 * Synthetic, in its own group, shown only on G-909.
 */

const FT = 304.8;
const IN = 25.4;
// Between the footings of S-505 and the rooftop units of M-212, clear of both.
export const PARTS_ON_SIDE_X0 = 360_000;
export const PARTS_ON_SIDE_Y0 = 330_000;
const X0 = PARTS_ON_SIDE_X0;
const Y0 = PARTS_ON_SIDE_Y0;
const at = (x: number, y: number) => ({ x: X0 + x, y: Y0 + y });

export const PARTS_ON_SIDE_GROUP = "group-g909-parts-on-side";
export const PARTS_ON_SIDE_SHEET = "sheet-g909";
export const PARTS_ON_SIDE_PLAN_VIEW = "view-g909-plan";
export const PARTS_ON_SIDE_SECTION_VIEW = "view-g909-section";
export const PARTS_ON_SIDE_LONG_SECTION_VIEW = "view-g909-long-section";
const PIPE = "g909-pipe";
/** The corner pipe's system: kept off P-101's water riser diagram. */
export const PARTS_ON_SIDE_SYSTEM = "g909-dcw";

/** The L outline as its type stands: on its side, x is height above its base and y is across. */
const L_OUTLINE: [number, number][] = [[0, -300], [150, -300], [150, 150], [600, 150], [600, 300], [0, 300]];
/** The sleeper's cross-section, as the importer stores it: x its height above its foot, y across from its middle. */
const SLEEPER: [number, number][] = [[0, -130], [0, 130], [180, 110], [180, -110]];

export const PARTS_ON_SIDE_L_TYPE: PartTypeDefinition = {
  familyName: "Precast L unit", typeName: "600 x 600 x 150, 2 m", category: "generic",
  typeParams: [], typeValues: {}, instanceParams: [], connectors: [],
  geometry: [{ kind: "extrusion", profile: L_OUTLINE, z: 0, height: 2000, material: "architecture.concrete_slab" }],
  symbol: [{ kind: "polyline", points: L_OUTLINE, closed: true }],
  tagFields: ["mark"],
  source: { kind: "script", key: "showcase-g909" },
};

/** A generic model as the IFC importer makes one from a prism lying level: its upright extrusion, the part stood on its side. */
export const PARTS_ON_SIDE_SLEEPER_TYPE: PartTypeDefinition = {
  familyName: "Timber sleeper", typeName: "Timber sleeper", category: "generic",
  typeParams: [], typeValues: {}, instanceParams: [], connectors: [],
  geometry: [{ kind: "extrusion", profile: SLEEPER, z: 0, height: 2600 }],
  symbol: [{ kind: "polyline", points: SLEEPER, closed: true }],
  tagFields: ["mark"],
  source: { kind: "ifc", entity: "IfcBuildingElementProxy", typeName: "Timber sleeper", boundingBoxGeometry: true },
};

/** A 60 mm bar rises across SL-1. Its box intersects the sleeper, its solid clears it. */
function slopingBar(): PartTypeDefinition {
  const ring = (id: string, plane: string, u: number, v: number): Sketch => ({
    id, name: id, plane,
    points: [{ id: "center", u, v }],
    entities: [{ id: "rim", kind: "circle", center: "center", radius: 30 }],
    constraints: [{ kind: "fix", point: "center", u, v }],
  });
  return {
    familyName: "Sloping bar", typeName: "60 mm", category: "generic",
    typeParams: [], typeValues: {}, instanceParams: [], connectors: [],
    geometry: [], symbol: [], tagFields: ["mark"], source: { kind: "script", key: "showcase-g909" },
    model: {
      schema: 2, id: "sloping-bar", planDisplay: "model", symbols: [], types: [],
      referencePlanes: [{ id: "end", name: "End", axis: "x", offset: 1900 }],
      sketches: [ring("a", "center_lr", 0, 0), ring("b", "end", 1800, 700)],
      profiles: ["a", "b"].map(id => ({ id, name: id, sketch: id, outer: { edges: ["rim"] } })),
      features: [{ kind: "loft", id: "bar", name: "Bar", operation: "join", profiles: ["a", "b"] }],
    },
  };
}

export const PARTS_ON_SIDE_TRANSITION = "g909-transition";
export const PARTS_ON_SIDE_TRANSITION_TYPE = "g909-transition-type";

/**
 * A transition along x between two rectangular openings of different
 * proportions, as the kit's `PartBuilder.transition` writes it: a loft of two
 * four-cornered sections, its inlet 300 mm behind the insertion point and its
 * outlet 300 mm in front, both centred 125 mm above its base.
 */
export function rectTransition(): PartTypeDefinition {
  const opening = (id: string, plane: string, width: number, height: number, across: number): Sketch => {
    const corners: [number, number][] = [[across - width / 2, 125 - height / 2], [across + width / 2, 125 - height / 2], [across + width / 2, 125 + height / 2], [across - width / 2, 125 + height / 2]];
    return {
      id, name: id, plane,
      points: corners.map(([u, v], i) => ({ id: `p${i + 1}`, u, v })),
      entities: corners.map((_, i) => ({ kind: "line", id: `e${i + 1}`, a: `p${i + 1}`, b: `p${((i + 1) % 4) + 1}` })),
      constraints: corners.map(([u, v], i) => ({ kind: "fix", point: `p${i + 1}`, u, v })),
    };
  };
  return {
    familyName: "Rectangular transition", typeName: "800 x 100 to 350 x 250", category: "generic",
    typeParams: [], typeValues: {}, instanceParams: [], connectors: [],
    geometry: [], symbol: [], tagFields: ["mark"], source: { kind: "script", key: "showcase-g909" },
    model: {
      schema: 2, id: "rect-transition", planDisplay: "model", symbols: [], types: [],
      referencePlanes: [{ id: "inlet", name: "Inlet", axis: "x", offset: -300 }, { id: "outlet", name: "Outlet", axis: "x", offset: 300 }],
      sketches: [opening("a", "inlet", 800, 100, 0), opening("b", "outlet", 350, 250, 150)],
      profiles: ["a", "b"].map(id => ({ id, name: id, sketch: id, outer: { edges: ["e1", "e2", "e3", "e4"] } })),
      features: [{ kind: "loft", id: "body", name: "Transition", operation: "join", profiles: ["a", "b"] }],
    },
  };
}

/** The L unit, the two sleepers, the pipe in the L's open corner, the sloping bar and the transition. */
export function showcasePartsOnSide(): readonly Command[] {
  return [
    { type: "place_part", partId: "g909-bar", typeId: "g909-bar-type", partType: slopingBar(), levelId: "L1", position: at(500, 600), offsetMm: 160, mark: "B-1" },
    // East of the sleepers and clear of everything: its box is x 2800 to 3400, y 500 to 1300, 150 to 400 mm up.
    { type: "place_part", partId: PARTS_ON_SIDE_TRANSITION, typeId: PARTS_ON_SIDE_TRANSITION_TYPE, partType: rectTransition(), levelId: "L1", position: at(3100, 900), offsetMm: 150, mark: "TR-1" },
    { type: "place_part", partId: "g909-l-unit", typeId: "g909-l-type", partType: PARTS_ON_SIDE_L_TYPE, levelId: "L1", position: at(2000, 0), mount: "on_side", mark: "LU-1" },
    { type: "place_part", partId: "g909-sleeper-1", typeId: "g909-sleeper-type", partType: PARTS_ON_SIDE_SLEEPER_TYPE, levelId: "L1", position: at(2600, 1500), mount: "on_side", mark: "SL-1" },
    { type: "place_part", partId: "g909-sleeper-2", typeId: "g909-sleeper-type", levelId: "L1", position: at(2600, 3500), rotationDeg: 30, mount: "on_side", mark: "SL-2" },
    {
      type: "route_run",
      idPrefix: PIPE,
      levelId: "L1",
      domain: "pipe",
      size: { shape: "pipe", nominalMm: 2 * IN, material: "copper" },
      // In the L's open corner: on its middle line, 400 mm up; inside its box, clear of its foot and upstand.
      elevationMm: 400,
      system: { id: PARTS_ON_SIDE_SYSTEM, kind: "domestic_cold_water", name: "DCW (G-909)" },
      points: [at(200, 0), at(1800, 0)],
    },
    // A demonstration length of pipe: both ends capped, so it has no open end to report.
    { type: "trim_extend_runs", mode: "axis", primaryId: `${PIPE}-s1`, end: "start", byMm: 0, cap: true, idPrefix: "g909-cap-start" },
    { type: "trim_extend_runs", mode: "axis", primaryId: `${PIPE}-s1`, end: "end", byMm: 0, cap: true, idPrefix: "g909-cap-end" },
  ];
}

/** Check just the two inside faces of LU-1, as if supplied without thickness. */
function innerFaceCheck() {
  const pt = (x: number, y: number, z: number) => ({ ...at(x, y), z });
  const faces = [1, 2].flatMap(i => {
    const [za, ya] = L_OUTLINE[i]!;
    const [zb, yb] = L_OUTLINE[i + 1]!;
    const a = pt(0, ya, za), b = pt(2000, ya, za), c = pt(2000, yb, zb), d = pt(0, yb, zb);
    return [[a, b, c], [a, c, d]];
  });
  const hits = (y: number) => referenceSurfaceContacts({
    min: pt(950, y - 50, 350), max: pt(1050, y + 50, 450),
  }, faces).contacts.length;
  return `5. LU-1 INNER FACES ONLY. A 100 MM CUBE ON THE PIPE AXIS TOUCHES ${hits(0)} TRIANGLES. SHIFTED 150 MM TOWARD THE UPSTAND IT TOUCHES ${hits(150)}.`;
}

/** The plan, the section and sheet G-909. Run after `showcasePartsOnSide`. */
export function showcasePartsOnSideSheet(model: ModelState): readonly Command[] {
  const ids = Object.keys(model.elements).filter((id) => id.startsWith("g909-") && model.elements[id]?.kind !== "part_type" && model.elements[id]?.kind !== "mep_system");
  const show = { [PARTS_ON_SIDE_GROUP]: "show" as const };
  return [
    { type: "create_group", groupId: PARTS_ON_SIDE_GROUP, name: "G-909 Parts on their side", description: "Parts laid on their side, drawn as their own shape; shown only on G-909.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: PARTS_ON_SIDE_GROUP },
    {
      type: "create_view",
      viewId: PARTS_ON_SIDE_PLAN_VIEW,
      name: "Parts on their side plan",
      viewType: "floor_plan",
      crop: { min: at(-1000, -1000), max: at(4000, 4500) },
      props: { level: "Level 1", scale: 24, discipline: "plumbing", groupDisplay: show },
    },
    {
      type: "create_view",
      viewId: PARTS_ON_SIDE_SECTION_VIEW,
      name: "Section looking along the parts",
      viewType: "section",
      crop: { min: { x: 0, y: -0.5 * FT }, max: { x: 5000, y: 3 * FT } },
      props: {
        scale: 12,
        discipline: "plumbing",
        groupDisplay: show,
        // South to north across all three at x = 1000 mm, looking west along them: each shows its own cross-section.
        section: { start: at(1000, -800), end: at(1000, 4000), depthMm: 3000, direction: 1, referencingViewId: PARTS_ON_SIDE_PLAN_VIEW },
      },
    },
    {
      type: "create_view",
      viewId: PARTS_ON_SIDE_LONG_SECTION_VIEW,
      name: "Section along the parts",
      viewType: "section",
      crop: { min: { x: 0, y: -0.5 * FT }, max: { x: 4000, y: 3 * FT } },
      props: {
        scale: 24,
        discipline: "plumbing",
        groupDisplay: show,
        // West to east, 700 mm south of the L's point, looking north: each part lying along its length.
        section: { start: at(-500, -700), end: at(3500, -700), depthMm: 4500, direction: 1, referencingViewId: PARTS_ON_SIDE_PLAN_VIEW },
      },
    },
    { type: "create_sheet", sheetId: PARTS_ON_SIDE_SHEET, number: "G-909", name: "PARTS ON THEIR SIDE", discipline: "general", group: "Coordination", sortOrder: 909 },
    { type: "place_viewport", viewportId: "vp-g909-plan", sheetId: PARTS_ON_SIDE_SHEET, viewId: PARTS_ON_SIDE_PLAN_VIEW, center: { x: 220, y: 290 } },
    { type: "place_viewport", viewportId: "vp-g909-long-section", sheetId: PARTS_ON_SIDE_SHEET, viewId: PARTS_ON_SIDE_LONG_SECTION_VIEW, center: { x: 220, y: 110 } },
    { type: "place_viewport", viewportId: "vp-g909-section", sheetId: PARTS_ON_SIDE_SHEET, viewId: PARTS_ON_SIDE_SECTION_VIEW, center: { x: 580, y: 290 } },
    {
      type: "create_text_note",
      itemId: "note-g909-basis",
      ownerId: PARTS_ON_SIDE_SHEET,
      at: { x: 450, y: 120 },
      width: 250,
      textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "PARTS ON THEIR SIDE", bold: true }] },
        { runs: [{ text: "1. A PART'S EXTRUSION LAID ON ITS SIDE LIES ALONG THE PART, ITS OUTLINE THE CROSS-SECTION. 3D, SECTIONS, CLASH AND EXPORTS USE THAT SHAPE, NOT ITS BOX." }] },
        { runs: [{ text: "2. LU-1: THE PIPE IN THE L'S OPEN CORNER IS INSIDE THE UNIT'S BOX BUT CLEAR OF THE UNIT, SO NO CLASH IS REPORTED." }] },
        { runs: [{ text: "3. SL-1, SL-2: AN IFC PRISM LYING LEVEL COMES IN AS A GENERIC MODEL ON ITS SIDE, EVERY FACE CHECKED. A TILTED OR SLANTED ONE STAYS LINKED." }] },
        { runs: [{ text: "4. B-1 RISES 700 MM ACROSS SL-1. THE BAR CLEARS THE SLEEPER EVEN THOUGH THEIR BOUNDING BOXES OVERLAP." }] },
        { runs: [{ text: innerFaceCheck() }] },
        { runs: [{ text: "6. TR-1 TAPERS FROM 800 x 100 TO 350 x 250 MM, 150 MM TO ONE SIDE. A LOFT OF TWO RECTANGLES IS JOINED CORNER TO CORNER: EACH OF ITS FOUR SIDES IS ONE FLAT FACE." }] },
        { runs: [{ text: "7. SYNTHETIC DEMONSTRATION PARTS, NOT FOR CONSTRUCTION." }] },
      ],
    },
  ];
}
