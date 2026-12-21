// SPDX-License-Identifier: Apache-2.0
import { roundDamperType } from "@permitzip/bim-library";
import { insertPartOnRun, type Command, type ModelState } from "@permitzip/bim-kernel";

const pt = (x: number, y: number) => ({ x, y });
const FT = 304.8;
const IN = 25.4;
// Far outside the campus, east of the P-001 demos and clear of the G-439 proof crop.
const X0 = 310_000;
const Y0 = 250_000;

export const RISER_TAKEOFF_SYSTEM = "sys-m203-unit-exhaust";
export const RISER_TAKEOFF_RISER = "m203-ea-riser";
export const RISER_TAKEOFF_UNIT_1 = "m203-ea-unit-1";
export const RISER_TAKEOFF_UNIT_2 = "m203-ea-unit-2";
export const RISER_TAKEOFF_CORRIDOR = "m203-ea-corridor";
export const RISER_TAKEOFF_SHEET = "sheet-m203";
export const RISER_TAKEOFF_VIEW = "view-m203-riser-takeoffs";
export const RISER_TAKEOFF_VIEWPORT = "vp-m203-riser-takeoffs";
/** Branch height on the riser: 10'-0" above Level 1, in the plenum between the 9'-6" ceiling and the deck. */
export const RISER_TAKEOFF_HEIGHT_MM = Math.round(10 * FT);

/**
 * M-203 (#1247): an 8"x8" unit exhaust riser in a shaft with unit 1's bath
 * exhaust leaving its north face and unit 2's leaving its south face at the
 * same height, plus a corridor branch off its east face there. The branch
 * spacing applies between takeoffs on one face, so all three share a height.
 * The same layout as the `duct-riser-opposed-branches` example. Synthetic, on
 * its own system, far outside the campus and hidden in every other view.
 */
export function showcaseDuctRiserTakeoffRuns(): readonly Command[] {
  const system = { id: RISER_TAKEOFF_SYSTEM, kind: "exhaust_air" as const, name: "Unit Exhaust (M-203 demo)" };
  const off = (idPrefix: string, size: { shape: "rect"; width: number; height: number } | { shape: "round"; diameter: number }, to: { x: number; y: number }): Command => ({
    type: "route_run",
    idPrefix,
    levelId: "L1",
    domain: "duct",
    size,
    ...(size.shape === "round" && { fittings: { branch_round: { family: "duct.tap.bellmouth" } } }),
    elevationMm: RISER_TAKEOFF_HEIGHT_MM,
    system,
    from: { kind: "run_branch", segmentId: `${RISER_TAKEOFF_RISER}-s1` },
    points: [pt(X0, Y0), to],
    capEnd: true,
  });
  return [
    // Separate bullhead in the lower right. The main riser keeps its three takeoffs.
    { type: "route_run", idPrefix: "m203-ea-header", levelId: "L1", domain: "duct", size: { shape: "rect", width: 12 * IN, height: 12 * IN },
      elevationMm: RISER_TAKEOFF_HEIGHT_MM, system, points: [pt(X0 + 2 * FT, Y0 - 5 * FT), pt(X0 + 6 * FT, Y0 - 5 * FT)], capEnd: true },
    { type: "route_run", idPrefix: "m203-ea-bullhead", levelId: "L1", domain: "duct", size: { shape: "rect", width: 14 * IN, height: 10 * IN },
      elevationMm: RISER_TAKEOFF_HEIGHT_MM, system, from: { kind: "run_branch", segmentId: "m203-ea-header-s1" },
      fittings: { branch_rect: { family: "duct.tee.bullhead", params: { vanes: "double", collar_mm: 152.4 } } },
      points: [pt(X0 + 4 * FT, Y0 - 5 * FT), pt(X0 + 4 * FT, Y0 - 2 * FT)], capEnd: true },
    // Separate round sample at the left of the same plan. Both ends capped
    // downstream. This does not add another branch to the shaft riser.
    { type: "route_run", idPrefix: "m203-ea-round", levelId: "L1", domain: "duct", size: { shape: "round", diameter: 12 * IN }, elevationMm: RISER_TAKEOFF_HEIGHT_MM, system, points: [pt(X0 - 5 * FT, Y0 - 4 * FT), pt(X0 - 5 * FT, Y0 + 4 * FT)], capEnd: true },
    { type: "route_run", idPrefix: "m203-ea-saddle", levelId: "L1", domain: "duct", size: { shape: "round", diameter: 6 * IN }, elevationMm: RISER_TAKEOFF_HEIGHT_MM, system,
      from: { kind: "run_branch", segmentId: "m203-ea-round-s1" }, points: [pt(X0 - 5 * FT, Y0), pt(X0 - 2 * FT, Y0)], capEnd: true },
    { type: "route_run", idPrefix: RISER_TAKEOFF_RISER, levelId: "L1", domain: "duct", size: { shape: "rect", width: 8 * IN, height: 8 * IN }, elevationMm: Math.round(2 * FT), system, points: [pt(X0, Y0), { ...pt(X0, Y0), elevationMm: Math.round(11.5 * FT) }] },
    { type: "route_run", idPrefix: "m203-ea-vd-riser", levelId: "L1", domain: "duct", size: { shape: "round", diameter: 6 * IN }, elevationMm: 1500,
      system, points: [pt(X0 + 4 * FT, Y0 + 4 * FT), { ...pt(X0 + 4 * FT, Y0 + 4 * FT), elevationMm: 3500 }] },
    off(RISER_TAKEOFF_UNIT_1, { shape: "rect", width: 6 * IN, height: 4 * IN }, pt(X0, Y0 + 6 * FT)),
    off(RISER_TAKEOFF_UNIT_2, { shape: "rect", width: 4 * IN, height: 4 * IN }, pt(X0, Y0 - 6 * FT)),
    off(RISER_TAKEOFF_CORRIDOR, { shape: "round", diameter: 4 * IN }, pt(X0 + 6 * FT, Y0)),
  ];
}

/** An upright inline part on the separate round riser in the northeast corner. */
export function showcaseRiserDamper(model: ModelState): readonly Command[] {
  const riser = model.elements["m203-ea-vd-riser-s1"];
  if (riser?.kind !== "run_segment") throw new Error("Create the M-203 round riser before inserting VD-203.");
  const damper = roundDamperType("volume", 6 * IN, "exhaust_air", 1);
  const plan = insertPartOnRun(model, {
    runId: riser.id, atMm: 1000, partDefinitionId: damper.typeId, partType: damper.definition,
    idPrefix: "m203-ea-vd", mark: "VD-203",
  });
  if ("refused" in plan) throw new Error(plan.refused);
  return plan;
}

/** The group, plan view, sheet and note. Run after `showcaseDuctRiserTakeoffRuns`. */
export function showcaseDuctRiserTakeoffSheet(model: ModelState): readonly Command[] {
  const groupId = "group-m203-riser-takeoffs";
  const ids = Object.values(model.elements)
    .filter((el) => (el.kind === "run_segment" || el.kind === "run_fitting" || el.kind === "part") && /^m203-ea-/.test(el.id))
    .map((el) => el.id);
  return [
    { type: "create_group", groupId, name: "M-203 Riser Takeoffs", description: "A shaft exhaust riser with opposed unit branches at one height; shown only on M-203.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId },
    {
      type: "create_view",
      viewId: RISER_TAKEOFF_VIEW,
      name: "Shaft riser takeoffs",
      viewType: "floor_plan",
      crop: { min: pt(X0 - 7 * FT, Y0 - 7 * FT), max: pt(X0 + 7 * FT, Y0 + 7 * FT) },
      props: { level: "Level 1", discipline: "mechanical", scale: 24, detailLevel: "fine", showLineCodes: false, groupDisplay: { [groupId]: "show" } },
    },
    { type: "create_sheet", sheetId: RISER_TAKEOFF_SHEET, number: "M-203", name: "SHAFT RISER TAKEOFFS", discipline: "mechanical", group: "Mechanical", sortOrder: 403 },
    { type: "place_viewport", viewportId: RISER_TAKEOFF_VIEWPORT, sheetId: RISER_TAKEOFF_SHEET, viewId: RISER_TAKEOFF_VIEW, center: { x: 330, y: 300 }, scale: 24 },
    {
      type: "create_text_note",
      itemId: "note-m203-riser-takeoffs",
      ownerId: RISER_TAKEOFF_SHEET,
      at: { x: 45, y: 55 },
      width: 520,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: OPPOSED TAKEOFFS ON A SHAFT RISER (PLAN BELOW)", bold: true }] },
        { runs: [{ text: "Left sample. The conical tap seats on a round main twice the branch diameter. Inspect the curved edge in 3D with the M-203 group visible. See the round-duct-saddle example." }] },
        { runs: [{ text: "The two bath exhaust branches leave opposite faces of the square shaft riser at the same height above the ceiling. Unit 1 connects on the north and Unit 2 on the south. On the east face the bellmouth entry is twice the diameter of the round corridor branch. See the plan for branch sizes." }] },
        { runs: [{ text: "The model's minimum branch spacing applies on the same face. Branches on adjacent faces can share a height if they clear the corner. Opposed side takeoffs on a level main trigger the duct-opposed-takeoffs warning." }] },
        { runs: [{ text: "The round riser at upper right carries VD-203. See mechanical.placeDamper in vertical-round-damper. The separate bullhead at lower right shows two banks of double-wall vanes in fine detail." }] },
        { runs: [{ text: "Check each rim against the riser face with duct-tap-overhang. All three fit across the riser. See the duct-tap-fit script for an oversized rim." }] },
        { runs: [{ text: "Script: routes.branch from the riser segment, as the duct-riser-opposed-branches example does." }] },
      ],
    },
  ];
}
