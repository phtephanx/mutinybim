// SPDX-License-Identifier: Apache-2.0
import { straightBarMat } from "@permitzip/bim-pack-structural";
import { measure } from "@permitzip/bim-units";
import type { Command, ModelState, ScheduleDefinitionV2 } from "@permitzip/bim-kernel";
import { FOOTING_BUTTS_KEY, FOOTING_JOINED_KEY, FOOTING_OUTLINE_KEY, FOOTING_STEPS_KEY, buttsText, outlineText, stepsText } from "@permitzip/bim-pack-structural";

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
 * - FB-L1: an L-shaped footing, 12 × 10 ft overall, 18 in. thick (`struct.footing`),
 *   the footprint two overlapping rectangles join into (`building.joinFootings`).
 *   Its outline is stored on the footing (`struct.footing_outline`), so its plan,
 *   3D body, section cut and takeoff follow the L: 72 sq ft, not the 120 sq ft of
 *   its bounding rectangle.
 *
 * - FB-J1: a 10 × 4 ft footing joined from an 18 in. footing and a 24 in. one at the
 *   same top: its bottom steps down (`struct.footing_steps`). The 24 in. stretch is
 *   24 sq ft and the other 16 sq ft are 18 in., so its concrete is 40 sq ft × 18 in. plus
 *   24 sq ft × 6 in. (no single thickness), and its section shows the step.
 *
 * - FB-P2 and FB-S2: a 6 × 6 ft pad, 24 in. thick, and a 20 × 2 ft strip, 12 in. thick, that
 *   runs into it from the east, linked with `building.buttFooting` (`struct.footing_butts_to`).
 *   They stay two footings with their own marks and rows; the strip's body and concrete leave
 *   out its 4 sq ft (2 × 2 ft) under the pad, so the pair is 36 sq ft × 24 in. plus 36 sq ft × 12 in. and
 *   nothing is counted twice. Move or re-thicken the pad and the strip's end follows.
 *
 * A footing of the general class with no thickness has no body, as before
 * (the `footing-concrete-volume` example shows its blank volume).
 *
 * Two foundation pedestals (`struct.pedestal`) stand on their own pad footings
 * below it: PD-1, a 24 in. square pier, and PD-2, a 24 in. round one, each
 * 24 in. tall from its footing's top up to 8 in. below Level 1. Pedestals are
 * not footings: the footing takeoff leaves them out and the FOUNDATION
 * PEDESTAL SCHEDULE lists them with elevations, the footing under each and
 * concrete volume.
 *
 * Sheet S-505 holds a plan, a section through the footings, a section across
 * the strip footing and a FOOTING
 * CONCRETE TAKEOFF schedule (thickness and volume, with a grand total).
 *
 * Synthetic, in its own group, shown only on S-505.
 */

const FT = 304.8;
const IN = 25.4;
/** Horizontal placement of the plan and bottom row in paper millimetres. */
const S505_CENTRE_X = 408;
const X0 = 330_000;
const Y0 = 380_000;
const at = (x: number, y: number) => ({ x: X0 + x * FT, y: Y0 + y * FT });

export const FOOTING_BODIES_GROUP = "group-s505-footings";
export const EXCLUDE_FOOTING_BODIES = { path: "group_id", op: "not_equals", value: FOOTING_BODIES_GROUP } as const;
export const FOOTING_BODIES_SHEET = "sheet-s505";
export const FOOTING_BODIES_PLAN_VIEW = "view-s505-plan";
export const FOOTING_BODIES_SECTION_VIEW = "view-s505-section";
export const FOOTING_BODIES_CROSS_SECTION_VIEW = "view-s505-cross-section";
export const FOOTING_BODIES_SCHEDULE_VIEW = "view-s505-footing-concrete";
export const FOOTING_BODY_IDS: readonly string[] = ["s505-pad", "s505-strip", "s505-turned", "s505-lshape", "s505-stepped", "s505-butt-pad", "s505-butt-strip"];
export const FOOTING_BODIES_PEDESTAL_SCHEDULE_VIEW = "view-s505-pedestals";
/** The pedestals and the pad footings they stand on, drawn on S-505 beside the footing bodies. */
export const PEDESTAL_IDS: readonly string[] = ["s505-ped-sq", "s505-ped-rd"];
export const PEDESTAL_PAD_IDS: readonly string[] = ["s505-ped-sq-pad", "s505-ped-rd-pad"];

/** Pedestals only, apart from the footings: what the pedestal schedule shows. */
export const PEDESTAL_SCHEDULE_DEFINITION: ScheduleDefinitionV2 = {
  name: "FOUNDATION PEDESTAL SCHEDULE",
  source: { kind: "classes", classes: ["struct.pedestal"], includeSubclasses: true },
  columns: [
    { id: "mark", kind: "field", path: "mark", heading: "MARK" },
    { id: "pedestal_shape", kind: "field", path: "pedestal_shape", heading: "SHAPE" },
    { id: "width", kind: "field", path: "width", heading: "WIDTH" },
    { id: "pedestal_height", kind: "field", path: "pedestal_height", heading: "HEIGHT" },
    { id: "bottom_elevation", kind: "field", path: "bottom_elevation", heading: "BOTTOM EL." },
    { id: "top_elevation", kind: "field", path: "top_elevation", heading: "TOP EL." },
    { id: "footing_below", kind: "field", path: "footing_below", heading: "FOOTING" },
    { id: "qto.volume", kind: "field", path: "qto.volume", heading: "CONCRETE", total: true },
  ],
  // Only this sheet's pedestals: other Showcase sheets draw pedestals of their own.
  filters: [{ path: "group_id", op: "equals", value: FOOTING_BODIES_GROUP }],
  sort: [{ path: "mark", direction: "asc" }],
  groups: [],
  grandTotals: true,
  itemize: true,
  presentation: { kind: "list" },
  display: { textSizeMm: 2.3, emptyText: "NONE" },
};

// Synthetic geometry in FB-P1 for inspecting individual bar solids and their plan outlines.
const mm = (n: number) => measure("length", n, "mm");
const padBars = straightBarMat("L1", {
  at: { x: mm(X0), y: mm(Y0) }, xLength: mm(64 * IN), yLength: mm(64 * IN), xCount: 5, yCount: 5,
  spacing: mm(14 * IN), diameter: mm(IN / 2), lower: "x", bottomCenter: mm(-28 * IN), clearGap: mm(0), mark: "FB-R",
}, suffix => "s505-rebar-" + suffix);

/** The study footings, by mark. */
export const FOOTING_CONCRETE_SCHEDULE: ScheduleDefinitionV2 = {
  name: "FOOTING CONCRETE TAKEOFF",
  source: { kind: "classes", classes: ["struct.footing"], includeSubclasses: true },
  columns: [
    { id: "mark", kind: "field", path: "mark", heading: "MARK" },
    { id: "width", kind: "field", path: "width", heading: "WIDTH" },
    { id: "depth", kind: "field", path: "depth", heading: "LENGTH" },
    { id: "thickness", kind: "field", path: "thickness", heading: "THICKNESS" },
    { id: "bottom_steps", kind: "field", path: "bottom_steps", heading: "BOTTOM" },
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
  const footing = (id: string, mark: string, classId: string, x: number, y: number, w: number, d: number, thicknessIn: number, topIn = -8, rotationDeg = 0, extra: Record<string, string> = {}): Command => ({
    type: "create_element",
    elementId: id,
    levelId: "L1",
    kind: "component",
    category: "footing",
    classId,
    placement: { kind: "point", position: at(x, y), ...(rotationDeg ? { rotationDeg } : {}) },
    baseOffsetMm: Math.round(topIn * IN),
    size: { widthMm: Math.round(w * FT), depthMm: Math.round(d * FT) },
    values: { mark, "material.id": "architecture.concrete_slab", "struct.footing_thickness_mm": Math.round(thicknessIn * IN), ...extra },
  });
  const pedestal = (id: string, mark: string, x: number, y: number, round: boolean): Command => ({
    type: "create_element",
    elementId: id,
    levelId: "L1",
    kind: "component",
    category: "pedestal",
    classId: "struct.pedestal",
    placement: { kind: "point", position: at(x, y) },
    baseOffsetMm: Math.round(-32 * IN),
    size: { widthMm: Math.round(24 * IN), depthMm: Math.round(24 * IN) },
    values: { mark, "material.id": "architecture.concrete_slab", "struct.pedestal_height_mm": Math.round(24 * IN), ...(round ? { "struct.pedestal_shape": "round" } : {}) },
  });
  // Corners in the footing's own frame, from the middle of its 12 × 10 ft box: an L with a 4 ft leg.
  const corners = ([[-6, -5], [6, -5], [6, -1], [-2, -1], [-2, 5], [-6, 5]] as const).map(([x, y]) => ({ x: x * FT, y: y * FT }));
  const lShape = footing("s505-lshape", "FB-L1", "struct.footing", 76, 0, 12, 10, 18, -8, 0, { [FOOTING_OUTLINE_KEY]: outlineText(corners), [FOOTING_JOINED_KEY]: "FB-L1B" });
  // Joined from a 6 × 4 ft footing 18 in. thick and a 6 × 4 ft one 24 in. thick that overlap by 2 ft: 10 × 4 ft in all, the
  // deeper one on the east. Corners in its own frame, from the middle of its 10 × 4 ft box.
  const slab = (x0: number, x1: number) => [{ x: x0 * FT, y: -2 * FT }, { x: x1 * FT, y: -2 * FT }, { x: x1 * FT, y: 2 * FT }, { x: x0 * FT, y: 2 * FT }];
  const stepped = footing("s505-stepped", "FB-J1", "struct.footing", 100, 0, 10, 4, 24, -8, 0, {
    [FOOTING_OUTLINE_KEY]: outlineText(slab(-5, 5)),
    [FOOTING_JOINED_KEY]: "FB-J1B",
    [FOOTING_STEPS_KEY]: stepsText([{ thicknessMm: Math.round(18 * IN), outlines: [slab(-5, 5)] }, { thicknessMm: Math.round(24 * IN), outlines: [slab(-1, 5)] }]),
  });
  // A pad and a strip that runs into it, linked: the strip is x = 131..151 ft, the pad x = 127..133 ft.
  const buttPad = footing("s505-butt-pad", "FB-P2", "struct.footing", 130, 0, 6, 6, 24);
  const buttStrip = footing("s505-butt-strip", "FB-S2", "struct.footing", 141, 0, 20, 2, 12, -8, 0, { [FOOTING_BUTTS_KEY]: buttsText({ pads: ["s505-butt-pad"], tolMm: 1 }) });
  return [
    // Pad footings for the pedestals: 5 × 5 ft, 18 in. thick, tops 32 in. below Level 1. Marks stay off the "FB-" takeoff.
    { ...footing("s505-ped-sq-pad", "PF-1", "struct.footing_pad", 0, -7, 5, 5, 18, -32) },
    { ...footing("s505-ped-rd-pad", "PF-2", "struct.footing_pad", 12, -7, 5, 5, 18, -32) },
    pedestal("s505-ped-sq", "PD-1", 0, -7, false),
    pedestal("s505-ped-rd", "PD-2", 12, -7, true),
    ...padBars,
    footing("s505-pad", "FB-P1", "struct.footing_pad", 0, 0, 6, 6, 24),
    footing("s505-strip", "FB-S1", "struct.footing", 26, 0, 32, 2, 12),
    footing("s505-turned", "FB-T1", "struct.footing", 52, 0, 12, 4, 18, -32, 30),
    lShape,
    stepped,
    buttPad,
    buttStrip,
  ];
}

/** The plan, the section, the schedule and sheet S-505. Run after `showcaseFootingBodies`. */
export function showcaseFootingBodiesSheet(model: ModelState): readonly Command[] {
  const ids = [...FOOTING_BODY_IDS, ...PEDESTAL_PAD_IDS, ...PEDESTAL_IDS, ...padBars.map(bar => bar.elementId)].filter((id) => model.elements[id] !== undefined);
  const show = { [FOOTING_BODIES_GROUP]: "show" as const };
  return [
    { type: "create_group", groupId: FOOTING_BODIES_GROUP, name: "S-505 Footings", description: "Footings of every kind drawn at their thickness, shown only on S-505.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: FOOTING_BODIES_GROUP },
    {
      type: "create_view",
      viewId: FOOTING_BODIES_PLAN_VIEW,
      name: "Footing bodies plan",
      viewType: "floor_plan",
      crop: { min: at(-8, -13), max: at(156, 10) },
      props: { level: "Level 1", scale: 96, discipline: "structure", groupDisplay: show },
    },
    {
      type: "create_view",
      viewId: FOOTING_BODIES_SECTION_VIEW,
      name: "Section through the footings",
      viewType: "section",
      crop: { min: { x: 0, y: -5 * FT }, max: { x: 162 * FT, y: 2 * FT } },
      props: {
        scale: 96,
        discipline: "structure",
        groupDisplay: show,
        // West to east along the footings' centreline, looking north.
        section: { start: at(-6, 0), end: at(152, 0), depthMm: 3 * FT, direction: 1, referencingViewId: FOOTING_BODIES_PLAN_VIEW, showInDisciplines: ["structure"] },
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
    { type: "create_view", viewId: FOOTING_BODIES_PEDESTAL_SCHEDULE_VIEW, name: "Foundation Pedestal Schedule", viewType: "schedule", props: { discipline: "structure", scheduleV2: PEDESTAL_SCHEDULE_DEFINITION } },
    { type: "create_sheet", sheetId: FOOTING_BODIES_SHEET, number: "S-505", name: "FOOTING BODIES AND CONCRETE TAKEOFF", discipline: "structure", group: "Structural", sortOrder: 361 },
    // Three rows inside the 36x24 drawing area (paper mm, y down), every view at its own scale: the plan alone,
    // the section alone, then the cross-section, the two schedules and the basis note. At 1/8" = 1'-0" the 164 ft
    // plan and 162 ft section are each about 20 1/2" wide, so each gets its own row, centred on the drawing area.
    // The section's crop starts 2 ft east of the plan's and ends where the plan's does, so its centre sits
    // 1 ft / 96 = 3.175 mm right of the plan's: each footing's section lies under its plan.
    { type: "place_viewport", viewportId: "vp-s505-plan", sheetId: FOOTING_BODIES_SHEET, viewId: FOOTING_BODIES_PLAN_VIEW, center: { x: S505_CENTRE_X, y: 106.5 } },
    { type: "place_viewport", viewportId: "vp-s505-section", sheetId: FOOTING_BODIES_SHEET, viewId: FOOTING_BODIES_SECTION_VIEW, center: { x: S505_CENTRE_X + FT / 96, y: 241.1 } },
    // The third row, tops at y = 390, is 753 mm wide (31.5 to 784.5), centred like the rows above: the cross-section
    // (101.6 mm), the footing takeoff (154.2), the pedestal schedule (168.2) and the note (250), 26.3 mm apart.
    { type: "place_viewport", viewportId: "vp-s505-cross-section", sheetId: FOOTING_BODIES_SHEET, viewId: FOOTING_BODIES_CROSS_SECTION_VIEW, center: { x: 82.3, y: 415.4 } },
    { type: "place_viewport", viewportId: "vp-s505-schedule", sheetId: FOOTING_BODIES_SHEET, viewId: FOOTING_BODIES_SCHEDULE_VIEW, center: { x: 236.5, y: 420.8 } },
    { type: "place_viewport", viewportId: "vp-s505-pedestals", sheetId: FOOTING_BODIES_SHEET, viewId: FOOTING_BODIES_PEDESTAL_SCHEDULE_VIEW, center: { x: 424.05, y: 405.85 } },
    {
      type: "create_text_note",
      itemId: "note-s505-basis",
      ownerId: FOOTING_BODIES_SHEET,
      at: { x: 534.5, y: 390 },
      width: 250,
      textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "FOOTING BODY AND TAKEOFF BASIS", bold: true }] },
        { runs: [{ text: "1. EVERY FOOTING IS DRAWN AND MEASURED AS ITS PLAN SIZE × ITS THICKNESS BELOW ITS TOP OF FOOTING, FROM ITS OWN THICKNESS OR ITS TYPE'S." }] },
        { runs: [{ text: "2. A PAD FOOTING WITH NO THICKNESS IS DRAWN AT 18 IN. ANY OTHER FOOTING WITH NONE HAS NO BODY AND NO VOLUME: ITS CELL STAYS BLANK." }] },
        { runs: [{ text: "3. A FOOTING BROUGHT IN FROM ANOTHER TOOL'S IFC FILE COMES IN AS ITS FILE'S LEVEL BLOCK, WITH THE FILE'S DEPTH AS ITS THICKNESS. A STEPPED, SLOPED OR NOTCHED ONE STAYS LINKED." }] },
        { runs: [{ text: "4. FB-L1 IS AN L-SHAPED FOOTING: ITS AREA AND VOLUME ARE THE L'S, NOT ITS BOUNDING RECTANGLE'S. TWO OVERLAPPING FOOTINGS JOIN INTO ONE ONLY BY AN EXPLICIT JOIN." }] },
        { runs: [{ text: "5. FB-J1 JOINS AN 18 IN. FOOTING TO A 24 IN. ONE AT THE SAME TOP: ITS BOTTOM STEPS. EACH DEPTH KEEPS ITS OWN AREA, THE OVERLAP IS COUNTED ONCE AT THE DEEPER DEPTH, AND NO SINGLE THICKNESS IS INVENTED." }] },
        { runs: [{ text: "6. FB-S2 IS A STRIP LINKED TO THE PAD FB-P2: THEY STAY TWO FOOTINGS WITH THEIR OWN MARKS AND ROWS, THE STRIP'S CONCRETE LEAVES OUT THE PART UNDER THE PAD, AND THE LINK STATES NOTHING ABOUT LOAD TRANSFER." }] },
        { runs: [{ text: "7. FOUNDATION PEDESTALS PD-1 (SQUARE) AND PD-2 (ROUND) ARE POSITIONED FROM THEIR BOTTOM ELEVATION UP BY THEIR STATED HEIGHT. THEY ARE KEPT OUT OF THE FOOTING TAKEOFF AND LISTED IN THEIR OWN SCHEDULE." }] },
        { runs: [{ text: "8. SYNTHETIC DEMONSTRATION FOOTINGS, NOT FOR CONSTRUCTION." }] },
      ],
    },
  ];
}
