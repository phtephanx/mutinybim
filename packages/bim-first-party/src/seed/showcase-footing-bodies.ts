// SPDX-License-Identifier: Apache-2.0
import { straightBarMat } from "@permitzip/bim-pack-structural";
import { measure } from "@permitzip/bim-units";
import type { Command, ModelState, ScheduleDefinitionV2 } from "@permitzip/bim-kernel";

/**
 * S-505: footings of every kind drawn at their thickness, read from the takeoff.
 *
 * A pad footing has always had a body. A footing of the general footing
 * class (`struct.footing`: a strip or wall footing, or any footing brought in
 * from another tool's IFC file, which comes in with its file's depth as its
 * thickness) is drawn in 3D and sections and measured from its stated
 * thickness. Here, below Level 1:
 *
 * - FB-P1: a 6 × 6 ft pad footing, 24 in. thick (`struct.footing_pad`).
 * - FB-S1: a 32 ft strip footing, 2 ft wide, 12 in. thick (`struct.footing`).
 * - FB-T1: a 12 × 4 ft footing turned 30°, 18 in. thick, its top 2 ft lower
 *   (`struct.footing`): the turn and the step down carry into the section.
 *
 * A footing of the general class with no thickness has no body, as before
 * (the `footing-concrete-volume` example shows its blank volume).
 *
 * Sheet S-505 holds a plan, a section through all three, a section across
 * the strip footing and a FOOTING
 * CONCRETE TAKEOFF schedule (thickness and volume, with a grand total).
 *
 * Synthetic, in its own group, shown only on S-505.
 */

const FT = 304.8;
const IN = 25.4;
const X0 = 330_000;
const Y0 = 380_000;
const at = (x: number, y: number) => ({ x: X0 + x * FT, y: Y0 + y * FT });

export const FOOTING_BODIES_GROUP = "group-s505-footings";
export const FOOTING_BODIES_SHEET = "sheet-s505";
export const FOOTING_BODIES_PLAN_VIEW = "view-s505-plan";
export const FOOTING_BODIES_SECTION_VIEW = "view-s505-section";
export const FOOTING_BODIES_CROSS_SECTION_VIEW = "view-s505-cross-section";
export const FOOTING_BODIES_SCHEDULE_VIEW = "view-s505-footing-concrete";
export const FOOTING_BODY_IDS: readonly string[] = ["s505-pad", "s505-strip", "s505-turned"];

// Synthetic geometry in FB-P1 for inspecting individual bar solids and their plan outlines.
const mm = (n: number) => measure("length", n, "mm");
const padBars = straightBarMat("L1", {
  at: { x: mm(X0), y: mm(Y0) }, xLength: mm(64 * IN), yLength: mm(64 * IN), xCount: 5, yCount: 5,
  spacing: mm(14 * IN), diameter: mm(IN / 2), lower: "x", bottomCenter: mm(-28 * IN), clearGap: mm(0), mark: "FB-R",
}, suffix => "s505-rebar-" + suffix);

/** The three footings, by mark. */
export const FOOTING_CONCRETE_SCHEDULE: ScheduleDefinitionV2 = {
  name: "FOOTING CONCRETE TAKEOFF",
  source: { kind: "classes", classes: ["struct.footing"], includeSubclasses: true },
  columns: [
    { id: "mark", kind: "field", path: "mark", heading: "MARK" },
    { id: "width", kind: "field", path: "width", heading: "WIDTH" },
    { id: "depth", kind: "field", path: "depth", heading: "LENGTH" },
    { id: "thickness", kind: "field", path: "thickness", heading: "THICKNESS" },
    { id: "qto.volume", kind: "field", path: "qto.volume", heading: "CONCRETE", total: true },
  ],
  filters: [{ path: "mark", op: "contains", value: "FB-" }],
  sort: [{ path: "mark", direction: "asc" }],
  groups: [],
  grandTotals: true,
  itemize: true,
  presentation: { kind: "list" },
  display: { textSizeMm: 2.3, emptyText: "NONE" },
};

/** The three footings below Level 1, their tops 8 in. below it (FB-T1's 2 ft lower still). */
export function showcaseFootingBodies(): readonly Command[] {
  const footing = (id: string, mark: string, classId: string, x: number, y: number, w: number, d: number, thicknessIn: number, topIn = -8, rotationDeg = 0): Command => ({
    type: "create_element",
    elementId: id,
    levelId: "L1",
    kind: "component",
    category: "footing",
    classId,
    placement: { kind: "point", position: at(x, y), ...(rotationDeg ? { rotationDeg } : {}) },
    baseOffsetMm: Math.round(topIn * IN),
    size: { widthMm: Math.round(w * FT), depthMm: Math.round(d * FT) },
    values: { mark, "material.id": "architecture.concrete_slab", "struct.footing_thickness_mm": Math.round(thicknessIn * IN) },
  });
  return [
    ...padBars,
    footing("s505-pad", "FB-P1", "struct.footing_pad", 0, 0, 6, 6, 24),
    footing("s505-strip", "FB-S1", "struct.footing", 26, 0, 32, 2, 12),
    footing("s505-turned", "FB-T1", "struct.footing", 52, 0, 12, 4, 18, -32, 30),
  ];
}

/** The plan, the section, the schedule and sheet S-505. Run after `showcaseFootingBodies`. */
export function showcaseFootingBodiesSheet(model: ModelState): readonly Command[] {
  const ids = [...FOOTING_BODY_IDS, ...padBars.map(bar => bar.elementId)].filter((id) => model.elements[id] !== undefined);
  const show = { [FOOTING_BODIES_GROUP]: "show" as const };
  return [
    { type: "create_group", groupId: FOOTING_BODIES_GROUP, name: "S-505 Footings", description: "Footings of every kind drawn at their thickness, shown only on S-505.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: FOOTING_BODIES_GROUP },
    {
      type: "create_view",
      viewId: FOOTING_BODIES_PLAN_VIEW,
      name: "Footing bodies plan",
      viewType: "floor_plan",
      crop: { min: at(-8, -10), max: at(64, 10) },
      props: { level: "Level 1", scale: 96, discipline: "structure", groupDisplay: show },
    },
    {
      type: "create_view",
      viewId: FOOTING_BODIES_SECTION_VIEW,
      name: "Section through the footings",
      viewType: "section",
      crop: { min: { x: 0, y: -5 * FT }, max: { x: 72 * FT, y: 2 * FT } },
      props: {
        scale: 96,
        discipline: "structure",
        groupDisplay: show,
        // West to east along the footings' centreline, looking north.
        section: { start: at(-6, 0), end: at(64, 0), depthMm: 3 * FT, direction: 1, referencingViewId: FOOTING_BODIES_PLAN_VIEW, showInDisciplines: ["structure"] },
      },
    },
    {
      type: "create_view",
      viewId: FOOTING_BODIES_CROSS_SECTION_VIEW,
      name: "Section across the strip footing",
      viewType: "section",
      crop: { min: { x: 0, y: -3 * FT }, max: { x: 8 * FT, y: 1 * FT } },
      props: {
        scale: 24,
        discipline: "structure",
        groupDisplay: show,
        // South to north across FB-S1 at its middle, looking east: its 2 ft width and 12 in. thickness.
        section: { start: at(26, -4), end: at(26, 4), depthMm: 1 * FT, direction: -1, referencingViewId: FOOTING_BODIES_PLAN_VIEW, showInDisciplines: ["structure"] },
      },
    },
    { type: "create_view", viewId: FOOTING_BODIES_SCHEDULE_VIEW, name: "Footing Concrete Takeoff", viewType: "schedule", props: { discipline: "structure", scheduleV2: FOOTING_CONCRETE_SCHEDULE } },
    { type: "create_sheet", sheetId: FOOTING_BODIES_SHEET, number: "S-505", name: "FOOTING BODIES AND CONCRETE TAKEOFF", discipline: "structure", group: "Structural", sortOrder: 361 },
    { type: "place_viewport", viewportId: "vp-s505-plan", sheetId: FOOTING_BODIES_SHEET, viewId: FOOTING_BODIES_PLAN_VIEW, center: { x: 220, y: 300 } },
    { type: "place_viewport", viewportId: "vp-s505-section", sheetId: FOOTING_BODIES_SHEET, viewId: FOOTING_BODIES_SECTION_VIEW, center: { x: 220, y: 120 } },
    { type: "place_viewport", viewportId: "vp-s505-cross-section", sheetId: FOOTING_BODIES_SHEET, viewId: FOOTING_BODIES_CROSS_SECTION_VIEW, center: { x: 580, y: 120 } },
    { type: "place_viewport", viewportId: "vp-s505-schedule", sheetId: FOOTING_BODIES_SHEET, viewId: FOOTING_BODIES_SCHEDULE_VIEW, center: { x: 580, y: 300 } },
    {
      type: "create_text_note",
      itemId: "note-s505-basis",
      ownerId: FOOTING_BODIES_SHEET,
      at: { x: 450, y: 440 },
      width: 250,
      textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "FOOTING BODY AND TAKEOFF BASIS", bold: true }] },
        { runs: [{ text: "1. EVERY FOOTING IS DRAWN AND MEASURED AS ITS PLAN SIZE × ITS THICKNESS BELOW ITS TOP OF FOOTING, FROM ITS OWN THICKNESS OR ITS TYPE'S." }] },
        { runs: [{ text: "2. A PAD FOOTING WITH NO THICKNESS IS DRAWN AT 18 IN. ANY OTHER FOOTING WITH NONE HAS NO BODY AND NO VOLUME: ITS CELL STAYS BLANK." }] },
        { runs: [{ text: "3. A FOOTING BROUGHT IN FROM ANOTHER TOOL'S IFC FILE COMES IN AS ITS FILE'S LEVEL BLOCK, WITH THE FILE'S DEPTH AS ITS THICKNESS. A STEPPED, SLOPED OR NOTCHED ONE STAYS LINKED." }] },
        { runs: [{ text: "4. SYNTHETIC DEMONSTRATION FOOTINGS, NOT FOR CONSTRUCTION." }] },
      ],
    },
  ];
}
