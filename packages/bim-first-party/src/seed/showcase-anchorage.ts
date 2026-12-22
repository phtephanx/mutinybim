// SPDX-License-Identifier: Apache-2.0
import { ANCHOR_ASSEMBLY_CATEGORY, ANCHOR_ASSEMBLY_CLASS, ANCHOR_KEYS, ANCHOR_ROD_SCHEDULE, BASE_PLATE_SCHEDULE, encodePattern, encodeRods, rectangularPattern, type RodPattern, type RodPoint } from "@permitzip/bim-pack-structural";
import { EXCLUDE_PAD_STUDIES } from "./showcase-pad-footing";
import type { Command, ModelState } from "@permitzip/bim-kernel";

/**
 * S-521: base plates with anchor rods, modeled and scheduled, never designed.
 *
 * Three footings below Level 1 carry a base plate each, on the footing's top:
 *
 * - BP1: 16 x 12 x 1 in. plate, four 3/4 in. rods in a 2 x 2 pattern.
 * - BP2: 14 x 14 x 3/4 in. plate turned 45 degrees, a 3 x 2 pattern from edge
 *   distances. The plan, the section and 3D all turn with it.
 * - BP3: 16 x 12 x 1 in. plate with three rods at stated coordinates, on a
 *   12 in. square footing. The plate is wider than the concrete under it: a
 *   warning (`struct.anchor_assembly_review`), not an error.
 *
 * Every size, rod diameter, length and embedment is a number typed here and
 * stored as given. Nothing is chosen or computed from a load. The plan
 * shows the plate, its holes and rods; the section cuts through the rods;
 * the ANCHOR ROD and BASE PLATE schedules read the same elements (plate
 * volume and weight come from the plate's own geometry).
 *
 * Synthetic, in its own group, shown only on S-521.
 */

const FT = 304.8;
const IN = 25.4;
const X0 = 660_000;
const Y0 = 380_000;
const at = (x: number, y: number) => ({ x: Math.round(X0 + x * FT), y: Math.round(Y0 + y * FT) });

export const ANCHORAGE_GROUP = "group-s521-anchorage";
export const EXCLUDE_ANCHORAGE = { path: "group_id", op: "not_equals", value: ANCHORAGE_GROUP } as const;
export const ANCHORAGE_SHEET = "sheet-s521";
export const ANCHORAGE_PLAN_VIEW = "view-s521-plan";
export const ANCHORAGE_SECTION_VIEW = "view-s521-section";
export const ANCHORAGE_ROD_SCHEDULE_VIEW = "view-s521-anchor-rods";
export const ANCHORAGE_PLATE_SCHEDULE_VIEW = "view-s521-base-plates";
export const ANCHORAGE_PLATE_IDS = ["s521-bp1", "s521-bp2", "s521-bp3"] as const;
export const ANCHORAGE_SUPPORT_IDS = ["s521-f1", "s521-f2", "s521-f3"] as const;

interface PlateSpec {
  readonly id: string;
  readonly support: string;
  readonly mark: string;
  readonly rodMark: string;
  readonly x: number;
  readonly widthIn: number;
  readonly depthIn: number;
  readonly thicknessIn: number;
  readonly rotationDeg: number;
  readonly rods: readonly RodPoint[];
  readonly pattern: RodPattern;
}

function plates(): readonly PlateSpec[] {
  const rect = (wIn: number, dIn: number, input: Parameters<typeof rectangularPattern>[2]) => rectangularPattern(wIn * IN, dIn * IN, input);
  const p1 = rect(16, 12, { nx: 2, ny: 2, spacingXMm: 10 * IN, spacingYMm: 6 * IN });
  const p2 = rect(14, 14, { nx: 3, ny: 2, edgeXMm: 2 * IN, edgeYMm: 2 * IN });
  return [
    { id: ANCHORAGE_PLATE_IDS[0], support: ANCHORAGE_SUPPORT_IDS[0], mark: "BP1", rodMark: "AR1", x: 0, widthIn: 16, depthIn: 12, thicknessIn: 1, rotationDeg: 0, rods: p1.rods, pattern: p1.pattern },
    { id: ANCHORAGE_PLATE_IDS[1], support: ANCHORAGE_SUPPORT_IDS[1], mark: "BP2", rodMark: "AR2", x: 8, widthIn: 14, depthIn: 14, thicknessIn: 0.75, rotationDeg: 45, rods: p2.rods, pattern: p2.pattern },
    { id: ANCHORAGE_PLATE_IDS[2], support: ANCHORAGE_SUPPORT_IDS[2], mark: "BP3", rodMark: "AR3", x: 16, widthIn: 16, depthIn: 12, thicknessIn: 1, rotationDeg: 0, rods: [{ x: -5 * IN, y: 0 }, { x: 0, y: 3 * IN }, { x: 5 * IN, y: -3 * IN }], pattern: { kind: "custom" } },
  ];
}

/** Three footings below Level 1, their tops at its floor, and a base plate with rods on each. */
export function showcaseAnchorage(): readonly Command[] {
  const supports: readonly (readonly [string, string, number, number])[] = [
    [ANCHORAGE_SUPPORT_IDS[0], "AF-1", 0, 36],
    [ANCHORAGE_SUPPORT_IDS[1], "AF-2", 8, 36],
    [ANCHORAGE_SUPPORT_IDS[2], "AF-3", 16, 12],
  ];
  const footings = supports.map(([id, mark, x, sizeIn]): Command => ({
    type: "create_element",
    elementId: id,
    levelId: "L1",
    kind: "component",
    category: "footing",
    classId: "struct.footing",
    placement: { kind: "point", position: at(x, 0) },
    baseOffsetMm: 0,
    size: { widthMm: sizeIn * IN, depthMm: sizeIn * IN },
    values: { mark, "material.id": "architecture.concrete_slab", "struct.footing_thickness_mm": 24 * IN },
  }));
  const assemblies = plates().map((p): Command => ({
    type: "create_element",
    elementId: p.id,
    levelId: "L1",
    kind: "component",
    category: ANCHOR_ASSEMBLY_CATEGORY,
    classId: ANCHOR_ASSEMBLY_CLASS,
    placement: { kind: "point", position: at(p.x, 0), ...(p.rotationDeg ? { rotationDeg: p.rotationDeg } : {}) },
    baseOffsetMm: 0,
    size: { widthMm: p.widthIn * IN, depthMm: p.depthIn * IN },
    values: {
      mark: p.mark,
      [ANCHOR_KEYS.plateThickness]: p.thicknessIn * IN,
      [ANCHOR_KEYS.holeDiameter]: 1 * IN,
      [ANCHOR_KEYS.rodDiameter]: 0.75 * IN,
      [ANCHOR_KEYS.rodLength]: 18 * IN,
      [ANCHOR_KEYS.rodEmbedment]: 12 * IN,
      [ANCHOR_KEYS.rods]: encodeRods(p.rods),
      [ANCHOR_KEYS.pattern]: encodePattern(p.pattern),
      [ANCHOR_KEYS.rodCount]: p.rods.length,
      [ANCHOR_KEYS.rodMark]: p.rodMark,
      [ANCHOR_KEYS.plateMaterial]: "plate, as specified",
      [ANCHOR_KEYS.rodMaterial]: "rod, as specified",
      [ANCHOR_KEYS.support]: p.support,
    },
  }));
  return [...footings, ...assemblies];
}

/** The plan, the section, both schedules and sheet S-521. Run after `showcaseAnchorage`. */
export function showcaseAnchorageSheet(model: ModelState): readonly Command[] {
  const ids = [...ANCHORAGE_SUPPORT_IDS, ...ANCHORAGE_PLATE_IDS].filter((id) => model.elements[id] !== undefined);
  const show = { [ANCHORAGE_GROUP]: "show" as const };
  return [
    { type: "create_group", groupId: ANCHORAGE_GROUP, name: "S-521 Base plates", description: "Base plates with anchor rods, shown only on S-521.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: ANCHORAGE_GROUP },
    {
      type: "create_view",
      viewId: ANCHORAGE_PLAN_VIEW,
      name: "Base plates plan",
      viewType: "floor_plan",
      crop: { min: at(-3, -3), max: at(19, 3) },
      props: { level: "Level 1", scale: 24, discipline: "structure", groupDisplay: show },
    },
    {
      type: "create_view",
      viewId: ANCHORAGE_SECTION_VIEW,
      name: "Section through the anchor rods",
      viewType: "section",
      crop: { min: { x: 0, y: -4 * FT }, max: { x: 22 * FT, y: 1.5 * FT } },
      props: {
        scale: 24,
        discipline: "structure",
        groupDisplay: show,
        // West to east across the three plates 3 in. north of their centres, looking north: through BP1's far rods and BP3's middle rod.
        section: { start: at(-3, 0.25), end: at(19, 0.25), depthMm: 1 * FT, direction: 1, referencingViewId: ANCHORAGE_PLAN_VIEW, showInDisciplines: ["structure"] },
      },
    },
    { type: "create_view", viewId: ANCHORAGE_ROD_SCHEDULE_VIEW, name: "Anchor Rod Schedule", viewType: "schedule", props: { discipline: "structure", scheduleV2: { ...ANCHOR_ROD_SCHEDULE, filters: [...(ANCHOR_ROD_SCHEDULE.filters ?? []), ...EXCLUDE_PAD_STUDIES] } } },
    { type: "create_view", viewId: ANCHORAGE_PLATE_SCHEDULE_VIEW, name: "Base Plate Schedule", viewType: "schedule", props: { discipline: "structure", scheduleV2: { ...BASE_PLATE_SCHEDULE, filters: [...(BASE_PLATE_SCHEDULE.filters ?? []), ...EXCLUDE_PAD_STUDIES] } } },
    { type: "create_sheet", sheetId: ANCHORAGE_SHEET, number: "S-521", name: "BASE PLATES AND ANCHOR RODS", discipline: "structure", group: "Structural", sortOrder: 366 },
    { type: "place_viewport", viewportId: "vp-s521-plan", sheetId: ANCHORAGE_SHEET, viewId: ANCHORAGE_PLAN_VIEW, center: { x: 220, y: 300 } },
    { type: "place_viewport", viewportId: "vp-s521-section", sheetId: ANCHORAGE_SHEET, viewId: ANCHORAGE_SECTION_VIEW, center: { x: 220, y: 120 } },
    { type: "place_viewport", viewportId: "vp-s521-rods", sheetId: ANCHORAGE_SHEET, viewId: ANCHORAGE_ROD_SCHEDULE_VIEW, center: { x: 600, y: 120 } },
    { type: "place_viewport", viewportId: "vp-s521-plates", sheetId: ANCHORAGE_SHEET, viewId: ANCHORAGE_PLATE_SCHEDULE_VIEW, center: { x: 600, y: 300 } },
    {
      type: "create_text_note",
      itemId: "note-s521-basis",
      ownerId: ANCHORAGE_SHEET,
      at: { x: 450, y: 440 },
      width: 250,
      textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "BASE PLATE AND ANCHOR ROD BASIS", bold: true }] },
        { runs: [{ text: "1. PLATE SIZES, ROD DIAMETERS, LENGTHS, EMBEDMENTS AND COORDINATES ARE AS STATED. NONE IS DESIGNED, SELECTED OR CHECKED AGAINST A LOAD OR A CODE." }] },
        { runs: [{ text: "2. PLATE VOLUME AND WEIGHT COME FROM THE PLATE'S OWN GEOMETRY (HOLES TAKEN OUT) AT STEEL'S NOMINAL DENSITY. MATERIAL FIELDS ARE LABELS." }] },
        { runs: [{ text: "3. BP3 IS WIDER THAN ITS FOOTING: A WARNING TO REVIEW (struct.anchor_assembly_review), NOT AN ERROR." }] },
        { runs: [{ text: "4. SYNTHETIC DEMONSTRATION ASSEMBLIES, NOT FOR CONSTRUCTION." }] },
      ],
    },
  ];
}
