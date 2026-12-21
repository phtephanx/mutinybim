// SPDX-License-Identifier: Apache-2.0
import type { Command, ModelState, RunSize } from "@permitzip/bim-kernel";

const pt = (x: number, y: number) => ({ x, y });
const FT = 304.8;
const IN = 25.4;
// Far outside the campus, east of the M-208 change-height trees.
const X0 = 420_000;
const Y0 = 250_000;

export const SHORT_LEG_OA_SYSTEM = "sys-m209-short-leg-oa";
export const SHORT_LEG_SA_SYSTEM = "sys-m209-short-leg-sa";
export const SHORT_LEG_SHEET = "sheet-m209";
export const SHORT_LEG_VIEW = "view-m209-short-leg";
export const SHORT_LEG_VIEWPORT = "vp-m209-short-leg";
export const SHORT_LEG_GROUP = "group-m209-short-leg";
/** The 9 ft height every jog runs at, above Level 1. */
export const SHORT_LEG_HEIGHT_MM = Math.round(9 * FT);

export const SHORT_LEG_ROUND: RunSize = { shape: "round", diameter: Math.round(10 * IN) };
export const SHORT_LEG_RECT: RunSize = { shape: "rect", width: Math.round(14 * IN), height: Math.round(10 * IN) };

const OA = { id: SHORT_LEG_OA_SYSTEM, kind: "outside_air" as const, name: "Outside Air (M-209 demo)" };
const SA = { id: SHORT_LEG_SA_SYSTEM, kind: "supply_air" as const, name: "Supply Air (M-209 demo)" };

/**
 * One jog per run: east 6 ft, a level leg north of `legIn`, then east 6 ft.
 * `elbow` is what the route's refusal named for that leg (`fittings.<slot>`),
 * so each run is the command an agent sends after reading it.
 */
export interface ShortLegJog {
  readonly prefix: string;
  readonly size: RunSize;
  readonly legIn: number;
  readonly slot: "elbow_round" | "elbow_rect";
  readonly elbow: { readonly family: string; readonly params?: Readonly<Record<string, number>> };
  readonly at: { readonly x: number; readonly y: number };
}

/**
 * M-209: four short jogs on Level 1, each two elbows on a leg too short for
 * the system's default elbow. The route refused each with the default and
 * named the gentlest elbow that fits; these routes name it. Round outside
 * air: a 10" duct on r/D 1.5 gored elbows needs 2'-6"; a 24" leg takes a
 * smooth elbow at r/D 1, a 16" leg one at r/D 0.75. Rectangular supply: a
 * 14"x10" duct on r/W 1 radius elbows needs 2'-4"; a 24" leg takes r/W 0.75,
 * a 20" leg turning vanes. None is an unvaned mitred elbow, which a short leg
 * is offered only as a last resort. Synthetic, on their own systems, far
 * outside the campus and hidden in every other view.
 */
export const SHORT_LEG_JOGS: readonly ShortLegJog[] = [
  { prefix: "m209-oa-a", size: SHORT_LEG_ROUND, legIn: 24, slot: "elbow_round", elbow: { family: "duct.elbow.round_smooth", params: { r_over_w: 1 } }, at: pt(X0, Y0) },
  { prefix: "m209-oa-b", size: SHORT_LEG_ROUND, legIn: 16, slot: "elbow_round", elbow: { family: "duct.elbow.round_smooth", params: { r_over_w: 0.75 } }, at: pt(X0 + 16 * FT, Y0) },
  { prefix: "m209-sa-c", size: SHORT_LEG_RECT, legIn: 24, slot: "elbow_rect", elbow: { family: "duct.elbow.radius", params: { r_over_w: 0.75 } }, at: pt(X0, Y0 - 8 * FT) },
  { prefix: "m209-sa-d", size: SHORT_LEG_RECT, legIn: 20, slot: "elbow_rect", elbow: { family: "duct.elbow.mitred_vanes" }, at: pt(X0 + 16 * FT, Y0 - 8 * FT) },
];

/** The route for one jog; without `withElbow`, on the system's default elbows (which the kernel refuses for these legs). */
export function shortLegJogRoute(jog: ShortLegJog, withElbow = true): Extract<Command, { type: "route_run" }> {
  const { x, y } = jog.at;
  const leg = Math.round(jog.legIn * IN);
  return {
    type: "route_run",
    idPrefix: jog.prefix,
    levelId: "L1",
    domain: "duct",
    size: jog.size,
    system: jog.size.shape === "round" ? OA : SA,
    elevationMm: SHORT_LEG_HEIGHT_MM,
    insulation: null,
    points: [pt(x, y), pt(x + Math.round(6 * FT), y), pt(x + Math.round(6 * FT), y + leg), pt(x + Math.round(12 * FT), y + leg)],
    ...(withElbow ? { fittings: { [jog.slot]: jog.elbow } } : {}),
  };
}

export function showcaseShortLegRuns(): readonly Command[] {
  return SHORT_LEG_JOGS.map((jog) => shortLegJogRoute(jog));
}

/** The group, view, size tags, viewport and note on M-209. Run after `showcaseShortLegRuns`. */
export function showcaseShortLegSheet(model: ModelState): readonly Command[] {
  const ids = Object.values(model.elements)
    .filter((el) => (el.kind === "run_segment" || el.kind === "run_fitting") && el.id.startsWith("m209-"))
    .map((el) => el.id);
  return [
    { type: "create_group", groupId: SHORT_LEG_GROUP, name: "M-209 Short Leg Elbows", description: "Short duct jogs on the gentlest elbow that fits; shown only on M-209.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: SHORT_LEG_GROUP },
    { type: "create_sheet", sheetId: SHORT_LEG_SHEET, number: "M-209", name: "SHORT DUCT LEGS: SMOOTH ELBOWS FIRST", discipline: "mechanical", group: "Mechanical", sortOrder: 411 },
    {
      type: "create_view",
      viewId: SHORT_LEG_VIEW,
      name: "Short duct legs",
      viewType: "floor_plan",
      crop: { min: pt(X0 - 3 * FT, Y0 - 11 * FT), max: pt(X0 + 31 * FT, Y0 + 5 * FT) },
      props: { level: "Level 1", discipline: "mechanical", scale: 24, showLineCodes: false, groupDisplay: { [SHORT_LEG_GROUP]: "show" } },
    },
    ...SHORT_LEG_JOGS.map(({ prefix, at }): Command => ({
      type: "add_drawing_item", itemId: `tag-${prefix}`, ownerId: SHORT_LEG_VIEW, shape: "tag", points: [pt(at.x + 3 * FT, at.y - 1.6 * FT)],
      tag: { elementId: `${prefix}-s1`, template: "duct_size", leader: true, anchorT: 0.5, mask: true },
    })),
    { type: "place_viewport", viewportId: SHORT_LEG_VIEWPORT, sheetId: SHORT_LEG_SHEET, viewId: SHORT_LEG_VIEW, center: { x: 330, y: 300 }, scale: 24 },
    {
      type: "create_text_note",
      itemId: "note-m209-short-leg",
      ownerId: SHORT_LEG_SHEET,
      at: { x: 45, y: 55 },
      width: 560,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: SHORT DUCT LEGS TAKE THE GENTLEST ELBOW THAT FITS (PLAN BELOW)", bold: true }] },
        { runs: [{ text: "Each jog turns twice on a level leg too short for its system's default elbows, so the route is refused with the default and names the gentlest elbow that leaves room. Each route here names that elbow (fittings: { elbow_round | elbow_rect: { family, params } })." }] },
        { runs: [{ text: "TOP LEFT (A): 10\" round outside air, 24 in. leg. Two r/D 1.5 gored elbows need 2'-6\"; the refusal names a smooth round elbow at r/D 1. TOP RIGHT (B): the same duct on a 16 in. leg takes r/D 0.75." }] },
        { runs: [{ text: "BOTTOM LEFT (C): 14\"x10\" supply, 24 in. leg. Two r/W 1 radius elbows need 2'-4\"; the refusal names the radius elbow at r/W 0.75. BOTTOM RIGHT (D): the same duct on a 20 in. leg takes turning vanes." }] },
        { runs: [{ text: "On a 12 in. leg, none of the listed smooth or gored elbows fit. An unvaned mitred elbow is a last resort. Check actual pressure loss. A route or swap that makes one says so in its result and in the script preview. The short-leg-elbows example script makes jog A." }] },
      ],
    },
  ];
}
