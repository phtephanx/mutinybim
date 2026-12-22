// SPDX-License-Identifier: Apache-2.0
import { levelElevationOf, type Command, type ModelState } from "@permitzip/bim-kernel";

const pt = (x: number, y: number) => ({ x, y });
const FT = 304.8;
const IN = 25.4;
// Far outside the campus, east of the P-106 vent dead leg.
const X0 = 290_000;
const Y0 = 274_000;

const RISER_DATUM_GROUP = "group-m204-riser-datum";
export const EXCLUDE_RISER_DATUM = { path: "group_id", op: "not_equals", value: RISER_DATUM_GROUP } as const;
export const RISER_DATUM_SYSTEM = "sys-m204-riser-datum";
/** The supply riser: a 12" round duct on Level 1 rising through the L1 Ceiling datum and Level 2. */
export const RISER_DATUM_PREFIX = "m204-sa";
export const RISER_DATUM_BRANCH = "m204-branch";
export const RISER_DATUM_SHEET = "sheet-m204";
export const RISER_BRANCH_SECTION = "view-m204-branch-section";
export const RISER_DATUM_PLAN = "view-m204-riser-datum";
export const RISER_DATUM_ELEVATION = "view-m204-riser-datum-elev";
/** The datum the riser passes (Showcase's "L1 Ceiling", a datum, not a story). */
export const RISER_DATUM_LEVEL = "L1_CLG";
/** How far above the datum the branch is tapped. */
export const RISER_DATUM_TAP_ABOVE_MM = 6 * IN;

const SA = { id: RISER_DATUM_SYSTEM, kind: "supply_air" as const, name: "Riser datum demo" };
const round = (inches: number) => ({ shape: "round" as const, diameter: inches * IN });

/**
 * M-204 (#1251): a 12" supply riser on Level 1 at 7 ft rises through the L1
 * Ceiling datum and Level 2 to 4 ft above Level 2, then runs on east. A riser
 * is cut only at building stories, so it runs through the ceiling datum as one
 * piece and an 8" branch is tapped 6" above the datum line. Synthetic, on its
 * own system, far outside the campus and hidden in every other view.
 */
export function showcaseRiserDatumRuns(model: ModelState): readonly Command[] {
  const top = levelElevationOf(model.elements, "L2") + 4 * FT;
  const at = pt(X0, Y0);
  return [
    {
      type: "route_run", idPrefix: RISER_DATUM_PREFIX, levelId: "L1", domain: "duct", size: round(12), system: SA, elevationMm: 7 * FT, riseStyle: "vertical",
      // Bare duct: the demo is about where the riser is cut, and its fittings export with bodies (an insulated fitting's covering doesn't yet).
      insulation: null,
      points: [pt(X0 - 10 * FT, Y0), at, { ...at, elevationMm: top }, pt(X0 + 10 * FT, Y0)],
    },
    // The open end belongs to the ceiling datum. The riser through it belongs to Level 1.
    // The branch passes through a low barrier based at the ceiling datum
    // and above a short wall on Level 1. Both intersect its plan line.
    ...[
      { id: "m204-barrier", levelId: RISER_DATUM_LEVEL, y: 3, height: 2 },
      { id: "m204-low-wall", levelId: "L1", y: 6, height: 7 },
    ].map(({ id, levelId, y, height }): Command => ({
      type: "create_element", kind: "wall", elementId: id, levelId,
      placement: { kind: "line", start: pt(X0 - 2 * FT, Y0 + y * FT), end: pt(X0 + 2 * FT, Y0 + y * FT) },
      size: { heightMm: Math.round(height * FT), thicknessMm: 100 }, values: { "arch.fire_resistance": 1 },
    })),
    // The riser's first plumb piece runs from 7 ft up to Level 2, through the datum.
    {
      type: "route_run", idPrefix: RISER_DATUM_BRANCH, levelId: RISER_DATUM_LEVEL, domain: "duct", size: round(8), system: SA, elevationMm: RISER_DATUM_TAP_ABOVE_MM, insulation: null,
      points: [pt(X0, Y0 + 4 * FT), pt(X0, Y0 + 8 * FT)],
    },
    {
      type: "connect_into", idPrefix: "m204-tap", into: `${RISER_DATUM_PREFIX}-s2`,
      from: [{ elementId: `${RISER_DATUM_BRANCH}-s1`, port: "start" }],
    },
  ];
}

/** The sheet, its elevation and plan, and its note, with every piece kept to those views. Run after `showcaseRiserDatumRuns`. */
export function showcaseRiserDatumSheet(model: ModelState): readonly Command[] {
  const groupId = RISER_DATUM_GROUP;
  const ids = Object.values(model.elements)
    .filter((el) => (el.kind === "run_segment" || el.kind === "run_fitting" || el.kind === "wall") && /^m204-/.test(el.id))
    .map((el) => el.id);
  return [
    { type: "create_group", groupId, name: "M-204 Riser Through a Datum", description: "A supply riser cut only at building stories, with a branch tapped just above the L1 Ceiling datum; shown only on M-204.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId },
    // Looking north at the riser: one piece through the L1 Ceiling datum line, the branch just above it, the cut at Level 2.
    {
      type: "create_view",
      viewId: RISER_DATUM_ELEVATION,
      name: "Supply riser through the ceiling datum, looking north",
      viewType: "elevation",
      // Along the section line from its start (the riser is 12 ft along), and heights above project zero.
      crop: { min: pt(0, levelElevationOf(model.elements, "L1") + 5 * FT), max: pt(24 * FT, levelElevationOf(model.elements, "ROOF") + 2 * FT) },
      props: {
        scale: 24,
        discipline: "mechanical",
        groupDisplay: { [groupId]: "show" },
        section: { start: pt(X0 - 12 * FT, Y0 - 4 * FT), end: pt(X0 + 12 * FT, Y0 - 4 * FT), depthMm: Math.round(14 * FT), direction: 1 },
      },
    },
    // Look along the walls so the short wall and the barrier no longer overlap in projection.
    {
      type: "create_view",
      viewId: RISER_BRANCH_SECTION,
      name: "Branch at rated walls, looking west",
      viewType: "elevation",
      crop: { min: pt(0, levelElevationOf(model.elements, "L1") - FT), max: pt(14 * FT, levelElevationOf(model.elements, "L2") + FT) },
      props: {
        scale: 24,
        discipline: "mechanical",
        groupDisplay: { [groupId]: "show" },
        section: { start: pt(X0 + FT, Y0 - 3 * FT), end: pt(X0 + FT, Y0 + 11 * FT), depthMm: Math.round(2 * FT), direction: 1 },
      },
    },
    {
      type: "create_view",
      viewId: RISER_DATUM_PLAN,
      name: "Supply riser and branch",
      viewType: "floor_plan",
      crop: { min: pt(X0 - 12 * FT, Y0 - 3 * FT), max: pt(X0 + 12 * FT, Y0 + 10 * FT) },
      props: { level: "Level 1", discipline: "mechanical", scale: 24, showLineCodes: false, groupDisplay: { [groupId]: "show" } },
    },
    ...[
      { id: "riser", element: `${RISER_DATUM_PREFIX}-s1`, at: pt(X0 - 6 * FT, Y0 - 2 * FT), t: 0.5 },
      { id: "branch", element: `${RISER_DATUM_BRANCH}-s1`, at: pt(X0 + 2.5 * FT, Y0 + 6 * FT), t: 0.6 },
    ].map(({ id, element, at, t }): Command => ({
      type: "add_drawing_item", itemId: `tag-m204-${id}`, ownerId: RISER_DATUM_PLAN, shape: "tag", points: [at],
      tag: { elementId: element, template: "duct_size", leader: true, anchorT: t, mask: true },
    })),
    { type: "create_sheet", sheetId: RISER_DATUM_SHEET, number: "M-204", name: "SUPPLY RISER THROUGH A DATUM LEVEL", discipline: "mechanical", group: "Mechanical", sortOrder: 406 },
    { type: "place_viewport", viewportId: "vp-m204-riser-datum-elev", sheetId: RISER_DATUM_SHEET, viewId: RISER_DATUM_ELEVATION, center: { x: 330, y: 260 }, scale: 24 },
    { type: "place_viewport", viewportId: "vp-m204-riser-datum", sheetId: RISER_DATUM_SHEET, viewId: RISER_DATUM_PLAN, center: { x: 330, y: 470 }, scale: 24 },
    { type: "place_viewport", viewportId: "vp-m204-branch-section", sheetId: RISER_DATUM_SHEET, viewId: RISER_BRANCH_SECTION, center: { x: 620, y: 300 }, scale: 24 },
    {
      type: "create_text_note",
      itemId: "note-m204-riser-datum",
      ownerId: RISER_DATUM_SHEET,
      at: { x: 45, y: 55 },
      width: 520,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: SUPPLY RISER THROUGH A DATUM LEVEL (ELEVATIONS AND PLAN BELOW)", bold: true }] },
        { runs: [{ text: "A 12\" round supply riser on Level 1 rises from 7 ft through the L1 Ceiling datum and Level 2. A riser is cut only where it passes a building story, so it is one piece from 7 ft up to Level 2 and a second piece above, each filed under the floor it runs through." }] },
        { runs: [{ text: "The 8\" branch is tapped 6\" above the L1 Ceiling datum line. Before #1251 every level line cut the riser, and the takeoff end clearance (11 13/16\") kept branches about a foot clear of each datum. A branch still keeps that clearance from the cut at Level 2." }] },
        { runs: [{ text: "Run rated-wall-elevations. The branch crosses the barrier on L1 Ceiling and clears the 7 ft wall on Level 1. Only the barrier needs a crossing review." }] },
        { runs: [{ text: "Preview wall-rating-metadata. The temporary shaft wall needs rating data. The barrier here has a rating field." }] },
        { runs: [{ text: "Datums read from their names (ceiling, roof, U.S./B.O./T.O., TOS, BOS, beam, joist, truss, bearing) or from building.setBuildingStory, which also marks a datum-named level a story. The riser-datum-taps script demonstrates both." }] },
      ],
    },
  ];
}
