// SPDX-License-Identifier: Apache-2.0
import type { Command, ModelState } from "@permitzip/bim-kernel";

/**
 * S-520: footings that follow their columns and grid lines, with dimensions that follow the footings.
 *
 * A footing's position can follow an anchor (`set_element_anchor`; `building.anchor` in a script), kept apart from
 * what it is recorded as supporting (`set_element_supports`; `building.supports`). On this sheet, below Level 1:
 *
 * - X-F1 sits under column X-C1, anchored to it with an 18 in. eccentric offset toward the west property line.
 * - X-F2 is anchored to the intersection of grid lines X2 and XA; its column X-C2 stands there too.
 * - X-F3 is a combined footing under X-C3 and X-C4. It supports both columns and is anchored `free`, so moving
 *   one column does not drag it; its supports are a record, not a load path.
 *
 * Move X-C1 or a grid line in the editor and X-F1 or X-F2 go with it in the same edit; the dimensions on the plan
 * keep the grid, the column and the footing's sides and follow too. Synthetic, in its own group, shown only on S-520.
 */

const FT = 304.8;
const IN = 25.4;
const PLAN_SCALE = 48;
const PAPER_FT = FT / PLAN_SCALE;
// Keep the crop clear of the S-507 section cut, even when all its members are hidden.
const X0 = 390_000;
const Y0 = 430_000;
const at = (x: number, y: number) => ({ x: X0 + x * FT, y: Y0 + y * FT });

export const FOUNDATION_ANCHORS_GROUP = "group-s520-foundation-anchors";
export const EXCLUDE_FOUNDATION_ANCHORS = { path: "group_id", op: "not_equals", value: FOUNDATION_ANCHORS_GROUP } as const;
export const FOUNDATION_ANCHORS_SHEET = "sheet-s520";
export const FOUNDATION_ANCHORS_PLAN_VIEW = "view-s520-plan";
export const FOUNDATION_ANCHORS_IDS = {
  grids: ["x-g1", "x-g2", "x-g3", "x-gA", "x-gB"],
  columns: ["x-c1", "x-c2", "x-c3", "x-c4"],
  footings: ["x-f1", "x-f2", "x-f3"],
} as const;
export const FOUNDATION_ANCHORS_DIMENSIONS = ["x-dim-grid-f1", "x-dim-f1-width", "x-dim-c1-f1", "x-dim-f2-grid"] as const;

/** Grid lines, columns and three footings; the anchors and supports are set here too, so the model starts attached. */
export function showcaseFoundationAnchors(): readonly Command[] {
  const grid = (id: string, label: string, a: { x: number; y: number }, b: { x: number; y: number }): Command => ({ type: "create_element", elementId: id, levelId: "L1", kind: "grid", label, placement: { kind: "line", start: a, end: b } });
  const column = (id: string, mark: string, x: number, y: number): Command => ({
    type: "create_element", elementId: id, levelId: "L1", kind: "column", size: { widthMm: Math.round(16 * IN), depthMm: Math.round(16 * IN), heightMm: Math.round(12 * FT) }, placement: { kind: "point", position: at(x, y) }, values: { mark },
  });
  const footing = (id: string, mark: string, x: number, y: number, w: number, d: number, thicknessIn: number): Command => ({
    type: "create_element", elementId: id, levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", placement: { kind: "point", position: at(x, y) }, baseOffsetMm: Math.round(-8 * IN),
    size: { widthMm: Math.round(w * FT), depthMm: Math.round(d * FT) }, values: { mark, "material.id": "architecture.concrete_slab", "struct.footing_thickness_mm": Math.round(thicknessIn * IN) },
  });
  return [
    grid("x-g1", "X1", at(0, -8), at(0, 32)),
    grid("x-g2", "X2", at(24, -8), at(24, 32)),
    grid("x-g3", "X3", at(48, -8), at(48, 32)),
    grid("x-gA", "XA", at(-8, 0), at(56, 0)),
    grid("x-gB", "XB", at(-8, 24), at(56, 24)),
    column("x-c1", "X-C1", 0, 0),
    column("x-c2", "X-C2", 24, 0),
    column("x-c3", "X-C3", 48, 0),
    column("x-c4", "X-C4", 48, 24),
    footing("x-f1", "X-F1", 0, 0, 5, 5, 18),
    footing("x-f2", "X-F2", 24, 0, 5, 5, 18),
    footing("x-f3", "X-F3", 48, 12, 4, 30, 24),
    { type: "set_element_anchor", elementId: "x-f1", anchor: { kind: "element", id: "x-c1", dx: Math.round(-18 * IN) } },
    { type: "set_element_anchor", elementId: "x-f2", anchor: { kind: "grid_intersection", gridIds: ["x-g2", "x-gA"] } },
    { type: "set_element_anchor", elementId: "x-f3", anchor: { kind: "free" } },
    { type: "set_element_supports", elementId: "x-f1", supports: ["x-c1"] },
    { type: "set_element_supports", elementId: "x-f2", supports: ["x-c2"] },
    { type: "set_element_supports", elementId: "x-f3", supports: ["x-c3", "x-c4"] },
  ];
}

/** The plan with its dimensions and sheet S-520. Run after `showcaseFoundationAnchors`. */
export function showcaseFoundationAnchorsSheet(model: ModelState): readonly Command[] {
  const ids = [...FOUNDATION_ANCHORS_IDS.grids, ...FOUNDATION_ANCHORS_IDS.columns, ...FOUNDATION_ANCHORS_IDS.footings].filter((id) => model.elements[id] !== undefined);
  const dim = (itemId: string, a: { x: number; y: number }, b: { x: number; y: number }, refs: readonly [{ elementId: string; anchor: string }, { elementId: string; anchor: string }], direction: "horizontal" | "vertical", offsetMm: number): Command => ({
    type: "add_drawing_item", itemId, ownerId: FOUNDATION_ANCHORS_PLAN_VIEW, shape: "dimension", points: [a, b], dim: { kind: "linear", direction, refs: [...refs], offsetMm },
  } as Command);
  return [
    { type: "create_group", groupId: FOUNDATION_ANCHORS_GROUP, name: "S-520 Foundation anchors", description: "Footings that follow their anchors, shown only on S-520.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: FOUNDATION_ANCHORS_GROUP },
    {
      type: "create_view",
      viewId: FOUNDATION_ANCHORS_PLAN_VIEW,
      name: "Anchored footings plan",
      viewType: "floor_plan",
      crop: { min: at(-14, -14), max: at(62, 36) },
      props: { level: "Level 1", scale: PLAN_SCALE, discipline: "structure", groupDisplay: { [FOUNDATION_ANCHORS_GROUP]: "show" as const } },
    },
    // Grid X1 to X-F1's centre; X-F1's own width; X-C1's west face to X-F1's west edge; X-F2's south face to XA.
    dim("x-dim-grid-f1", at(0, 8), at(-1.5, 8), [{ elementId: "x-g1", anchor: "mid" }, { elementId: "x-f1", anchor: "center" }], "horizontal", 4 * PAPER_FT),
    dim("x-dim-f1-width", at(-4, -4.5), at(1, -4.5), [{ elementId: "x-f1", anchor: "edge_minx" }, { elementId: "x-f1", anchor: "edge_maxx" }], "horizontal", 4.5 * PAPER_FT),
    dim("x-dim-c1-f1", at(-4, 4.5), at(-0.7, 4.5), [{ elementId: "x-f1", anchor: "edge_minx" }, { elementId: "x-c1", anchor: "edge_minx" }], "horizontal", -4.5 * PAPER_FT),
    dim("x-dim-f2-grid", at(19.5, -2.5), at(19.5, 0), [{ elementId: "x-f2", anchor: "edge_miny" }, { elementId: "x-gA", anchor: "mid" }], "vertical", 4.5 * PAPER_FT),
    { type: "create_sheet", sheetId: FOUNDATION_ANCHORS_SHEET, number: "S-520", name: "ANCHORED FOOTINGS, GRIDS AND DIMENSIONS", discipline: "structure", group: "Structural", sortOrder: 365 },
    { type: "place_viewport", viewportId: "vp-s520-plan", sheetId: FOUNDATION_ANCHORS_SHEET, viewId: FOUNDATION_ANCHORS_PLAN_VIEW, center: { x: 350, y: 205 } },
    {
      type: "create_text_note",
      itemId: "note-s520-basis",
      ownerId: FOUNDATION_ANCHORS_SHEET,
      at: { x: 40, y: 400 },
      width: 480,
      textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "ANCHORED FOOTING BASIS", bold: true }] },
        { runs: [{ text: "1. AN ANCHOR IS PLACEMENT: X-F1 FOLLOWS COLUMN X-C1 WITH AN 18 IN. OFFSET TOWARD THE WEST PROPERTY LINE; X-F2 FOLLOWS THE X2/XA GRID INTERSECTION. MOVE THE COLUMN OR A GRID LINE AND THE FOOTING GOES WITH IT, IN THE SAME EDIT." }] },
        { runs: [{ text: "2. SUPPORTS ARE A RECORD: X-F3 IS RECORDED AS SUPPORTING X-C3 AND X-C4 AND IS ANCHORED FREE, SO IT DOES NOT FOLLOW EITHER. NO LOAD IS DERIVED FROM A SUPPORT RECORD." }] },
        { runs: [{ text: "3. DIMENSIONS KEEP THE ELEMENT AND THE POINT ON IT (CENTRE, SIDE), NOT A NUMBER." }] },
        { runs: [{ text: "4. SYNTHETIC DEMONSTRATION FOOTINGS, NOT FOR CONSTRUCTION." }] },
      ],
    },
  ];
}
