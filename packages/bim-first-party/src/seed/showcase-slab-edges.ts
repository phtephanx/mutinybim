// SPDX-License-Identifier: Apache-2.0
import type { Command, ModelState, ScheduleDefinitionV2 } from "@permitzip/bim-kernel";

/**
 * S-514: turned-down and thickened slab edges (`building.slabEdge`).
 *
 * Two synthetic slabs below Level 1's own edge conditions, each a slab whose
 * thickness and outline are what they always were, with concrete hung below
 * its underside along some of its edges:
 *
 * - ET-1: an L-shaped floor, 40 x 30 ft with a 24 x 14 ft notch, 6 in. thick.
 *   ts1 turns down its south and east edges round a convex corner (12 x 24 in.);
 *   ts2 the two edges round the notch's reflex corner (10 x 20 in.); ts3 its
 *   west edge, tapering from 12 in. to 6 in. over 24 in. Runs that meet end on
 *   the corner's mitre, so no concrete is counted twice.
 * - ET-2: a 24 x 16 ft slab 8 in. thick, turned down round its perimeter in two
 *   runs: three edges rectangular (8 x 18 in.) and one tapering from 8 to 4 in.
 *
 * Sheet S-514 holds the plan (turned-down edges dashed, being below the slab),
 * a section across ET-1's west and east edges, a section through its south
 * edge and notch, a 3D view from the south-west and a SLAB EDGE CONCRETE
 * TAKEOFF schedule: the slab's own concrete, the edges' alone and the total.
 *
 * Synthetic, in its own group, shown only on S-514.
 */
const FT = 304.8;
const IN = 25.4;
/** Clear of the campus and of every other witness. */
const X0 = 640_000;
const Y0 = 640_000;
const at = (x: number, y: number) => ({ x: Math.round(X0 + x * FT), y: Math.round(Y0 + y * FT) });

export const SLAB_EDGES_GROUP = "group-s514-slab-edges";
export const SLAB_EDGES_SHEET = "sheet-s514";
export const SLAB_EDGES_PLAN_VIEW = "view-s514-plan";
export const SLAB_EDGES_SECTION_EW_VIEW = "view-s514-section-ew";
export const SLAB_EDGES_SECTION_NS_VIEW = "view-s514-section-ns";
export const SLAB_EDGES_3D_VIEW = "view-s514-3d";
export const SLAB_EDGES_SCHEDULE_VIEW = "view-s514-concrete";
export const SLAB_EDGE_L_SLAB = "s514-l-slab";
export const SLAB_EDGE_RECT_SLAB = "s514-rect-slab";
export const SLAB_EDGE_IDS: readonly string[] = [SLAB_EDGE_L_SLAB, SLAB_EDGE_RECT_SLAB];

/** What the two slabs measure, worked by hand in `__tests__/showcase-slab-edges.test.ts`: cubic feet of concrete, edges alone and slab alone. */
export const SLAB_EDGE_EXPECTED_CF = { lSlab: { slab: 432, edges: 205.77 }, rectSlab: { slab: 256, edges: 73.61 } } as const;

/** The two slabs, by mark and slab type (NO TYPE when none), with the slab's own concrete and the turned-down edges beside it. */
export const SLAB_EDGE_CONCRETE_SCHEDULE: ScheduleDefinitionV2 = {
  name: "SLAB EDGE CONCRETE TAKEOFF",
  source: { kind: "classes", classes: ["arch.slab"], includeSubclasses: true },
  columns: [
    { id: "mark", kind: "field", path: "mark", heading: "MARK" },
    { id: "slab_type", kind: "field", path: "struct.slab_type_label", heading: "SLAB TYPE" },
    { id: "thickness", kind: "field", path: "thickness", heading: "SLAB THICKNESS" },
    { id: "qto.area", kind: "field", path: "qto.area", heading: "AREA", total: true },
    { id: "qto.volume_edge_thickening", kind: "field", path: "qto.volume_edge_thickening", heading: "EDGE CONCRETE", total: true },
    { id: "qto.volume", kind: "field", path: "qto.volume", heading: "TOTAL CONCRETE", total: true },
  ],
  filters: [{ path: "group_id", op: "equals", value: SLAB_EDGES_GROUP }, { path: "struct.slab_concrete_id", op: "present" }],
  sort: [{ path: "mark", direction: "asc" }],
  groups: [],
  grandTotals: true,
  itemize: true,
  presentation: { kind: "list" },
  display: { textSizeMm: 2.3, emptyText: "NONE" },
};

const slab = (elementId: string, mark: string, outline: readonly { x: number; y: number }[], thicknessIn: number): Command => ({
  type: "create_element",
  elementId,
  kind: "slab",
  levelId: "L1",
  placement: { kind: "area", outline: [...outline] },
  size: { thicknessMm: Math.round(thicknessIn * IN) },
  values: { mark, "material.id": "architecture.concrete_slab" },
});

const edge = (slabId: string, thickeningId: string, first: number, count: number, widthIn: number, depthIn: number, bottomIn?: number): Command => ({
  type: "set_slab_edge_thickening",
  slabId,
  thickeningId,
  thickening: {
    edge: first,
    edgeCount: count,
    widthMm: Math.round(widthIn * IN),
    depthMm: Math.round(depthIn * IN),
    ...(bottomIn !== undefined ? { profile: "tapered" as const, bottomWidthMm: Math.round(bottomIn * IN) } : {}),
  },
});

/** The L slab with three runs, the rectangular slab with its perimeter in two. */
export function showcaseSlabEdges(): readonly Command[] {
  // Slab types with a mark and a thickness only: no reinforcement is entered, so none is shown.
  const type = (typeId: string, mark: string, thicknessIn: number): Command => ({ type: "create_element_type", typeId, name: `Slab ${mark}`, forKinds: ["slab"], size: { thicknessMm: Math.round(thicknessIn * IN) }, values: { "struct.slab_mark": mark } });
  return [
    type("type-s514-s3", "S3", 6),
    type("type-s514-s4", "S4", 8),
    slab(SLAB_EDGE_L_SLAB, "ET-1", [at(0, 0), at(40, 0), at(40, 16), at(16, 16), at(16, 30), at(0, 30)], 6),
    { type: "set_element_type", elementIds: [SLAB_EDGE_L_SLAB], typeId: "type-s514-s3" },
    edge(SLAB_EDGE_L_SLAB, "ts1", 0, 2, 12, 24),
    edge(SLAB_EDGE_L_SLAB, "ts2", 2, 2, 10, 20),
    edge(SLAB_EDGE_L_SLAB, "ts3", 5, 1, 12, 24, 6),
    slab(SLAB_EDGE_RECT_SLAB, "ET-2", [at(48, 0), at(72, 0), at(72, 16), at(48, 16)], 8),
    { type: "set_element_type", elementIds: [SLAB_EDGE_RECT_SLAB], typeId: "type-s514-s4" },
    edge(SLAB_EDGE_RECT_SLAB, "tp1", 0, 3, 8, 18),
    edge(SLAB_EDGE_RECT_SLAB, "tp2", 3, 1, 8, 18, 4),
  ];
}

/** The plan, the sections, the 3D view, the takeoff and sheet S-514. Run after `showcaseSlabEdges`. */
export function showcaseSlabEdgesSheet(model: ModelState): readonly Command[] {
  const ids = SLAB_EDGE_IDS.filter((id) => model.elements[id] !== undefined);
  const show = { [SLAB_EDGES_GROUP]: "show" as const };
  return [
    { type: "create_group", groupId: SLAB_EDGES_GROUP, name: "S-514 Slab edges", description: "Turned-down and thickened slab edges, shown only on S-514.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: SLAB_EDGES_GROUP },
    {
      type: "create_view", viewId: SLAB_EDGES_PLAN_VIEW, name: "Slab edges plan", viewType: "floor_plan",
      crop: { min: at(-6, -6), max: at(78, 36) },
      props: { level: "Level 1", scale: 96, discipline: "structure", groupDisplay: show },
    },
    {
      type: "create_view", viewId: SLAB_EDGES_SECTION_EW_VIEW, name: "Section across ET-1's west and east edges", viewType: "section",
      crop: { min: { x: 0, y: -4 * FT }, max: { x: 46 * FT, y: 1 * FT } },
      props: {
        scale: 48, discipline: "structure", groupDisplay: show,
        // West to east through the L's tall wing and its lower leg at 8 ft, looking north: the tapered west edge and the east edge's band.
        section: { start: at(-3, 8), end: at(43, 8), depthMm: 2 * FT, direction: 1, referencingViewId: SLAB_EDGES_PLAN_VIEW, showInDisciplines: ["structure"] },
      },
    },
    {
      type: "create_view", viewId: SLAB_EDGES_SECTION_NS_VIEW, name: "Section through ET-1's south edge and notch", viewType: "section",
      crop: { min: { x: 0, y: -4 * FT }, max: { x: 26 * FT, y: 1 * FT } },
      props: {
        scale: 48, discipline: "structure", groupDisplay: show,
        // South to north at 28 ft, looking east: the south edge's band, then the notch edge's.
        section: { start: at(28, -3), end: at(28, 23), depthMm: 2 * FT, direction: -1, referencingViewId: SLAB_EDGES_PLAN_VIEW, showInDisciplines: ["structure"] },
      },
    },
    { type: "create_3d_view", viewId: SLAB_EDGES_3D_VIEW, name: "S-514 Turned-down slab edges from the south-west", fit: { elementIds: [...ids] }, lookFrom: "south_west", projection: "orthographic", showCropBox: false },
    { type: "set_view_properties", viewId: SLAB_EDGES_3D_VIEW, props: { discipline: "structure", scale: 96, groupDisplay: show } },
    { type: "create_view", viewId: SLAB_EDGES_SCHEDULE_VIEW, name: "Slab Edge Concrete Takeoff", viewType: "schedule", props: { discipline: "structure", scheduleV2: SLAB_EDGE_CONCRETE_SCHEDULE } },
    { type: "create_sheet", sheetId: SLAB_EDGES_SHEET, number: "S-514", name: "TURNED-DOWN SLAB EDGES", discipline: "structure", group: "Structural", sortOrder: 366 },
    { type: "place_viewport", viewportId: "vp-s514-plan", sheetId: SLAB_EDGES_SHEET, viewId: SLAB_EDGES_PLAN_VIEW, center: { x: 185, y: 280 } },
    { type: "place_viewport", viewportId: "vp-s514-3d", sheetId: SLAB_EDGES_SHEET, viewId: SLAB_EDGES_3D_VIEW, center: { x: 508, y: 280 } },
    { type: "place_viewport", viewportId: "vp-s514-section-ew", sheetId: SLAB_EDGES_SHEET, viewId: SLAB_EDGES_SECTION_EW_VIEW, center: { x: 185, y: 100 } },
    { type: "place_viewport", viewportId: "vp-s514-section-ns", sheetId: SLAB_EDGES_SHEET, viewId: SLAB_EDGES_SECTION_NS_VIEW, center: { x: 437, y: 100 } },
    { type: "place_viewport", viewportId: "vp-s514-schedule", sheetId: SLAB_EDGES_SHEET, viewId: SLAB_EDGES_SCHEDULE_VIEW, center: { x: 662, y: 100 } },
    {
      type: "create_text_note", itemId: "note-s514-basis", ownerId: SLAB_EDGES_SHEET, at: { x: 383, y: 455 }, width: 250, textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "TURNED-DOWN EDGE BASIS", bold: true }] },
        { runs: [{ text: "1. A TURNED-DOWN EDGE HANGS BELOW THE SLAB'S UNDERSIDE, ITS OUTER FACE FLUSH WITH THE SLAB'S EDGE. IT DRAWS DASHED IN PLAN, IS CUT IN SECTION, AND ITS CONCRETE ADDS TO THE SLAB'S WITHOUT OVERLAPPING IT." }] },
        { runs: [{ text: "2. THE SLAB'S OWN THICKNESS AND OUTLINE ARE UNCHANGED, SO WHAT READS THEM (THERMAL MASS, STRUCTURAL SETUP) SEES THE SAME SLAB." }] },
        { runs: [{ text: "3. RUNS THAT MEET END ON THE CORNER'S MITRE. AN EDGE CUT AWAY FROM THE OUTLINE LEAVES ITS THICKENING UNBOUND AND UNMEASURED UNTIL THE EDGE RETURNS OR IT IS REMOVED." }] },
        { runs: [{ text: "4. THE IFC EXPORT WRITES THE SLAB AT ITS STATED THICKNESS AND WARNS THAT THE EDGES ARE NOT IN THE FILE." }] },
        { runs: [{ text: "5. SYNTHETIC DEMONSTRATION SLABS, NOT FOR CONSTRUCTION." }] },
      ],
    },
  ];
}
