// SPDX-License-Identifier: Apache-2.0
import { builtinPartType, type Command, type ModelState } from "@permitzip/bim-kernel";

const pt = (x: number, y: number) => ({ x, y });
const FT = 304.8;
const IN = 25.4;
// Far outside the campus, east of the P-105 double fittings.
const X0 = 315_000;
const Y0 = 250_000;
const pvc = (inches: number) => ({ shape: "pipe" as const, nominalMm: inches * IN, material: "pvc" as const });

export const CLOSET_BEND_SYSTEM = "sys-p107-closet-bend";
export const CLOSET_BEND_VENT_SYSTEM = "sys-p107-closet-bend-vent";
export const CLOSET_BEND_SHEET = "sheet-p107";
export const CLOSET_BEND_VIEW = "view-p107-closet-bend";
export const CLOSET_BEND_VIEWPORT = "vp-p107-closet-bend";
export const CLOSET_BEND_GROUP = "group-p107-closet-bend";
/** WC-1A: a 16 in. leg on a closet bend. WC-1B: the same closet with a 22 in. leg, which two default long sweeps need. */
export const CLOSET_BEND_WC = "p107-wc-1a";
export const CLOSET_BEND_WC_LONG = "p107-wc-1b";
export const CLOSET_BEND_RUN = "p107-wc-1a-waste";
export const CLOSET_BEND_RUN_LONG = "p107-wc-1b-waste";
/** The level leg of WC-1A, in inches: two long sweeps need 1'-8 13/16" of it, so `route_run` refuses it without the closet bend. */
export const CLOSET_BEND_LEG_IN = 16;
const LONG_LEG_IN = 22;

const SYSTEM = { id: CLOSET_BEND_SYSTEM, kind: "sanitary" as const, name: "Closet bend demo" };
const VENT = { id: CLOSET_BEND_VENT_SYSTEM, kind: "vent" as const, name: "Closet bend demo vent" };
// The floor-mounted closet's waste is 150 mm behind its centre (builtin:water-closet-floor@1).
const WASTE_DX = -150;

/**
 * P-107 (#1253): a water closet's 3" PVC waste drops 2 ft below the floor,
 * turns level, runs 16 in. and turns again. The system's long sweep for the
 * drop-to-level turn and the level turn need 1'-8 13/16" of that leg, so the
 * route is refused, naming the family and the shorter one that fits. WC-1A
 * names a closet bend for the drop (`fittings.drain_turn_vh`), the same
 * command a script sends with `routes.along`; WC-1B shows the 22 in. leg two
 * long sweeps need. Synthetic, on its own system, far outside the campus and
 * hidden in every other view.
 */
export function showcaseClosetBendRuns(): readonly Command[] {
  const wc = builtinPartType("builtin:water-closet-floor@1");
  if (!wc) throw new Error("The starter library has no floor-mounted water closet");
  const closet = (partId: string, x: number, mark: string): Command => ({
    type: "place_part", partId, typeId: wc.id, partType: wc.definition, levelId: "L1", position: pt(x, Y0), offsetMm: 0, rotationDeg: 0, mark,
  });
  const waste = (idPrefix: string, partId: string, x: number, legIn: number, extra: Partial<Extract<Command, { type: "route_run" }>> = {}): Command => ({
    type: "route_run",
    idPrefix,
    levelId: "L1",
    domain: "pipe",
    size: pvc(3),
    elevationMm: Math.round(-2 * FT),
    system: SYSTEM,
    from: { kind: "part", partId, connectorId: "waste" },
    points: [
      pt(x + WASTE_DX, Y0 - Math.round(legIn * IN)),
      pt(x + WASTE_DX + Math.round(4 * FT), Y0 - Math.round(legIn * IN)),
      pt(x + WASTE_DX + Math.round(4 * FT), Y0 - Math.round(legIn * IN) - Math.round(3 * FT)),
    ],
    capEnd: true,
    ...extra,
  });
  const wcLongX = X0 + Math.round(7 * FT);
  return [
    closet(CLOSET_BEND_WC, X0, "WC-1A"),
    waste(CLOSET_BEND_RUN, CLOSET_BEND_WC, X0, CLOSET_BEND_LEG_IN, { fittings: { drain_turn_vh: { family: "dwv.closet_bend" } } }),
    closet(CLOSET_BEND_WC_LONG, wcLongX, "WC-1B"),
    waste(CLOSET_BEND_RUN_LONG, CLOSET_BEND_WC_LONG, wcLongX, LONG_LEG_IN),
  ];
}

/** The level pieces of a closet's drain past its second turn: 4 ft east (`east`), then 3 ft south (`south`). */
function runOn(model: ModelState, prefix: string, which: "east" | "south"): ModelState["elements"][string] & { kind: "run_segment" } {
  const piece = Object.values(model.elements).find((el): el is ModelState["elements"][string] & { kind: "run_segment" } =>
    el.kind === "run_segment" && el.id.startsWith(`${prefix}-s`) && Math.abs(el.start.z - el.end.z) < 0.2 * FT &&
    (which === "east" ? Math.abs(el.end.x - el.start.x) > 2 * FT : Math.abs(el.end.y - el.start.y) > 2 * FT));
  if (!piece) throw new Error(`${prefix} has no ${which} piece past its second turn`);
  return piece;
}

/**
 * A cleanout on each closet's drain 16 in. past its second turn, within 3 ft
 * of both level turns (each takes the drain past 45° in all, IPC 708.1.4),
 * and a 2" dry vent off the top of the last piece, rising open to 8 ft.
 * Each pipe hosts one of them. Run after `showcaseClosetBendRuns`.
 */
export function showcaseClosetBendVents(model: ModelState): readonly Command[] {
  return [CLOSET_BEND_RUN, CLOSET_BEND_RUN_LONG].flatMap((prefix): Command[] => {
    const east = runOn(model, prefix, "east");
    const south = runOn(model, prefix, "south");
    const at = pt((south.start.x + south.end.x) / 2, (south.start.y + south.end.y) / 2);
    return [
      { type: "place_run_accessory", accessoryId: `${prefix}-co`, segmentId: east.id, atMm: Math.round(16 * IN), family: "dwv.cleanout_wye" },
      {
        type: "route_run", idPrefix: `${prefix}-vent`, levelId: "L1", domain: "pipe", size: pvc(2), system: VENT, elevationMm: Math.round(8 * FT),
        from: { kind: "run_branch", segmentId: south.id, face: "top" }, points: [{ ...at, elevationMm: Math.round(8 * FT) }],
      },
    ];
  });
}

/** The group, view, tags, viewport and note on P-107. Run after `showcaseClosetBendVents`. */
export function showcaseClosetBendSheet(model: ModelState): readonly Command[] {
  const ids = [
    CLOSET_BEND_WC,
    CLOSET_BEND_WC_LONG,
    ...Object.values(model.elements)
      .filter((el) => (el.kind === "run_segment" || el.kind === "run_fitting") && el.id.startsWith("p107-"))
      .map((el) => el.id),
  ];
  const level = (prefix: string) => runOn(model, prefix, "east").id;
  return [
    { type: "create_group", groupId: CLOSET_BEND_GROUP, name: "P-107 Closet Bend", description: "A water closet's waste on a closet bend, shown only on P-107.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: CLOSET_BEND_GROUP },
    { type: "create_sheet", sheetId: CLOSET_BEND_SHEET, number: "P-107", name: "WATER CLOSET WASTE ON A CLOSET BEND", discipline: "plumbing", group: "Plumbing", sortOrder: 607 },
    {
      type: "create_view",
      viewId: CLOSET_BEND_VIEW,
      name: "Closet bend",
      viewType: "floor_plan",
      crop: { min: pt(X0 - 3 * FT, Y0 - 5.5 * FT), max: pt(X0 + 13 * FT, Y0 + 2.5 * FT) },
      props: { level: "Level 1", discipline: "plumbing", scale: 12, viewBottomMm: Math.round(-3 * FT), viewDepthMm: Math.round(1 * FT), showLineCodes: false, groupDisplay: { [CLOSET_BEND_GROUP]: "show" } },
    },
    ...[
      { id: "wc-1a", element: level(CLOSET_BEND_RUN), at: pt(X0 + 2.6 * FT, Y0 - 3 * FT) },
      { id: "wc-1b", element: level(CLOSET_BEND_RUN_LONG), at: pt(X0 + 9.6 * FT, Y0 - 3.5 * FT) },
    ].map(({ id, element, at }): Command => ({
      type: "add_drawing_item", itemId: `tag-p107-${id}`, ownerId: CLOSET_BEND_VIEW, shape: "tag", points: [at],
      tag: { elementId: element, template: "fields", fields: ["pipe.size", "pipe.slope"], leader: true, anchorT: 0.6, mask: true },
    })),
    ...[
      { id: "mark-1a", element: CLOSET_BEND_WC, at: pt(X0 - 2.2 * FT, Y0 + 1.6 * FT) },
      { id: "mark-1b", element: CLOSET_BEND_WC_LONG, at: pt(X0 + 4.8 * FT, Y0 + 1.6 * FT) },
    ].map(({ id, element, at }): Command => ({
      type: "add_drawing_item", itemId: `tag-p107-${id}`, ownerId: CLOSET_BEND_VIEW, shape: "tag", points: [at],
      tag: { elementId: element, template: "mark", leader: true, mask: true },
    })),
    { type: "place_viewport", viewportId: CLOSET_BEND_VIEWPORT, sheetId: CLOSET_BEND_SHEET, viewId: CLOSET_BEND_VIEW, center: { x: 300, y: 380 }, scale: 12 },
    // WC-1A close up: the closet bend under the outlet, the 16 in. leg and the long sweep at the level turn.
    {
      type: "create_view",
      viewId: `${CLOSET_BEND_VIEW}-wc-1a`,
      name: "WC-1A closet bend, enlarged",
      viewType: "floor_plan",
      crop: { min: pt(X0 - 1.5 * FT, Y0 - 2.2 * FT), max: pt(X0 + 1.6 * FT, Y0 + 1.4 * FT) },
      props: { level: "Level 1", discipline: "plumbing", scale: 4, viewBottomMm: Math.round(-3 * FT), viewDepthMm: Math.round(1 * FT), showLineCodes: false, groupDisplay: { [CLOSET_BEND_GROUP]: "show" } },
    },
    { type: "place_viewport", viewportId: `${CLOSET_BEND_VIEWPORT}-wc-1a`, sheetId: CLOSET_BEND_SHEET, viewId: `${CLOSET_BEND_VIEW}-wc-1a`, center: { x: 640, y: 380 }, scale: 4 },
    {
      type: "create_text_note",
      itemId: "note-p107-closet-bend",
      ownerId: CLOSET_BEND_SHEET,
      at: { x: 45, y: 55 },
      width: 560,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: WATER CLOSET WASTE ON A CLOSET BEND (PLAN BELOW)", bold: true }] },
        { runs: [{ text: "Each 3\" PVC waste drops from its closet's outlet to 2 ft below the floor, turns level and turns again. A cleanout sits 16 in. past the second turn, and a 2\" dry vent rises off the drain after it turns south. The drains end capped and show the fitting take-outs only." }] },
        { runs: [{ text: `1. WC-1A (LEFT). The level leg is ${CLOSET_BEND_LEG_IN} in. The system's long sweep at each turn would need 1'-8 13/16" of it, so the route is refused: "the two elbows there need 1'-8 13/16" (1/4 bend, long sweep). Move the point or pick a shorter fitting: fittings: { drain_turn_vh: { family: "dwv.quarter_bend_short_sweep" } } (1/4 bend, short sweep) leaves room." This route names a closet bend for the drop instead (fittings: { drain_turn_vh: { family: "dwv.closet_bend" } }). The level turn keeps the long sweep, because a 3" short sweep or 1/4 bend isn't made for a level change of direction.` }] },
        { runs: [{ text: `2. WC-1B (RIGHT). The same closet on the default long sweeps needs a ${LONG_LEG_IN} in. leg.` }] },
        { runs: [{ text: "A fittings slot the run doesn't fill, such as elbow_round on pipe, is refused with the slots it takes (routes.fittingSlots) rather than ignored. On a drain, pipe_elbow_90 names one family for every 90° turn it is made for. In a script, a family's id alone is shorthand for { family }: fittings: { drain_turn_vh: \"dwv.closet_bend\" }. The wc-closet-bend example script makes WC-1A." }] },
      ],
    },
  ];
}
