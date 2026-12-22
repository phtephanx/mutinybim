// SPDX-License-Identifier: Apache-2.0
import type { Command, ParamValue } from "@permitzip/bim-kernel";
import { DetailBuilder } from "./showcase-details";
import { SLAB_TAG_LINES, SLAB_TYPE_KEYS as K, slabLegendSchedule, slabQuantitySchedule } from "@permitzip/bim-pack-structural";

/**
 * S-524: slab types, the slab notes and key, the legend and a thickness detail.
 *
 * Two types (S1: 5 in., #4 at 12 in. each way, top; S2: 8 in., #5 at 12 in.
 * each way, top and bottom) and four slabs drawn on Level 1:
 *
 * - SL-A and SL-B are S1. SL-B sits 6 in. lower, so the two S1 slabs print
 *   different TOSC elevations from the one type.
 * - SL-C is S2. Its annotation style is the key: it shows "S2" and the
 *   legend carries the rest. The others show the direct note.
 * - SL-D has no type: it shows no reinforcement and is left out of the legend.
 *
 * S-514 demonstrates the type column in a concrete takeoff on its own two slabs.
 * Synthetic, in its own group, shown only on S-524.
 */
const FT = 304.8;
const IN = 25.4;
const X0 = 330_000;
const Y0 = 470_000;
const at = (x: number, y: number) => ({ x: X0 + x * FT, y: Y0 + y * FT });
const rect = (x: number, y: number, w: number, d: number) => [at(x, y), at(x + w, y), at(x + w, y + d), at(x, y + d)];

export const SLAB_TYPES_GROUP = "group-s524-slab-types";
export const SLAB_TYPES_SHEET = "sheet-s524";
export const SLAB_TYPES_PLAN_VIEW = "view-s524-plan";
export const SLAB_TYPES_SECTION_VIEW = "view-s524-section";
export const SLAB_TYPES_DETAIL_VIEW = "view-detail-s524-thickness";
export const SLAB_TYPES_LEGEND_VIEW = "view-s524-legend";
export const SLAB_TYPES_QUANTITY_VIEW = "view-s524-concrete";
export const SLAB_TYPES_TAG_STYLE = "ts-s524-slab";
export const SLAB_TYPES_SLABS = { "SL-A": "s524-a", "SL-B": "s524-b", "SL-C": "s524-c", "SL-D": "s524-d" } as const;

const slabDef = (id: string, mark: string, x: number, typeId: string | null, offsetIn: number, extra: Record<string, ParamValue> = {}): readonly Command[] => {
  const outline = rect(x, 0, 20, 14);
  return [
    { type: "create_element", elementId: id, levelId: "L1", kind: "slab", placement: { kind: "area", outline }, ...(typeId ? { typeId } : { size: { thicknessMm: 6 * IN } }), values: { mark, "material.id": "architecture.concrete_slab", ...extra } },
    { type: "set_element_placement", elementId: id, placement: { kind: "area", levelId: "L1", outline, offsetMm: offsetIn * IN, vertical: "top" } },
  ];
};

const typeDef = (typeId: string, mark: string, thicknessIn: number, bar: string, layer: string, notes: string): Command =>
  ({ type: "create_element_type", typeId, name: `Slab ${mark}`, forKinds: ["slab"], size: { thicknessMm: thicknessIn * IN }, values: { [K.mark]: mark, [K.rebarSize]: bar, [K.rebarSpacingMm]: 12 * IN, [K.rebarDirection]: "EW", [K.rebarLayer]: layer, [K.notes]: notes } });

/** A drafted comparison of the two slab thicknesses; it is a drawing, not model data. */
function thicknessDetail(): DetailBuilder {
  const b = new DetailBuilder(SLAB_TYPES_DETAIL_VIEW, 24, "dtl-s524");
  b.commands.push({ type: "create_view", viewId: b.viewId, name: "Slab thicknesses", viewType: "detail", props: { scale: b.scale, discipline: "structure" } });
  b.regionRect(0, 0, 96, 5, { hatch: "concrete", boundary: true });
  b.regionRect(0, 14, 96, 8, { hatch: "concrete", boundary: true });
  return b;
}

/** The types, the four slabs and the sheet. */
export function showcaseSlabTypes(): readonly Command[] {
  const ids = Object.values(SLAB_TYPES_SLABS);
  const show = { [SLAB_TYPES_GROUP]: "show" as const };
  const scope = { groupId: SLAB_TYPES_GROUP };
  const detail = thicknessDetail();
  const pad = 12 * IN;
  return [
    typeDef("type-s524-s1", "S1", 5, "#4", "top", "TYPICAL SLAB"),
    typeDef("type-s524-s2", "S2", 8, "#5", "both", "ON PREPARED SUBGRADE"),
    ...slabDef(SLAB_TYPES_SLABS["SL-A"], "SL-A", 0, "type-s524-s1", 0),
    ...slabDef(SLAB_TYPES_SLABS["SL-B"], "SL-B", 24, "type-s524-s1", -6),
    ...slabDef(SLAB_TYPES_SLABS["SL-C"], "SL-C", 48, "type-s524-s2", 0, { [K.annotation]: "mark" }),
    ...slabDef(SLAB_TYPES_SLABS["SL-D"], "SL-D", 72, null, 0),
    ...detail.commands,
    { type: "set_view_crop", viewId: SLAB_TYPES_DETAIL_VIEW, crop: { min: { x: -pad, y: -pad }, max: { x: 100 * IN, y: 24 * IN + pad } } },
    { type: "create_group", groupId: SLAB_TYPES_GROUP, name: "S-524 Slab types", description: "Slabs of two types and one untyped slab, shown only on S-524.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: SLAB_TYPES_GROUP },
    { type: "create_view", viewId: SLAB_TYPES_PLAN_VIEW, name: "Slab types plan", viewType: "floor_plan", crop: { min: at(-4, -8), max: at(96, 22) }, props: { level: "Level 1", scale: 48, discipline: "structure", detailLevel: "fine", groupDisplay: show } },
    {
      type: "create_view",
      viewId: SLAB_TYPES_SECTION_VIEW,
      name: "Section through the slabs",
      viewType: "section",
      crop: { min: { x: 0, y: -4 * FT }, max: { x: 100 * FT, y: 4 * FT } },
      props: { scale: 48, discipline: "structure", groupDisplay: show, section: { start: at(-4, 3), end: at(96, 3), depthMm: 10 * FT, direction: 1, referencingViewId: SLAB_TYPES_PLAN_VIEW, showInDisciplines: ["structure"] } },
    },
    { type: "create_tag_style", styleId: SLAB_TYPES_TAG_STYLE, name: "S-524 slab note or key", lines: [...SLAB_TAG_LINES], box: "none" },
    ...Object.entries(SLAB_TYPES_SLABS).map(([, id], i): Command => ({ type: "add_drawing_item", itemId: `tag-s524-${i}`, ownerId: SLAB_TYPES_PLAN_VIEW, shape: "tag", points: [at(i * 24 + 10, 9)], tag: { elementId: id, template: "auto", leader: false, styleId: SLAB_TYPES_TAG_STYLE } })),
    { type: "create_view", viewId: SLAB_TYPES_LEGEND_VIEW, name: "Slab type legend", viewType: "schedule", props: { discipline: "structure", scheduleV2: { ...slabLegendSchedule(scope), name: "SLAB TYPE LEGEND" } } },
    // Available in Schedules without printing a second quantity table beside the legend.
    { type: "create_view", viewId: SLAB_TYPES_QUANTITY_VIEW, name: "S-524 slab concrete by type", viewType: "schedule", props: { discipline: "structure", scheduleV2: slabQuantitySchedule(scope) } },
    { type: "create_sheet", sheetId: SLAB_TYPES_SHEET, number: "S-524", name: "SLAB TYPES AND LEGEND", discipline: "structure", group: "Structural", sortOrder: 368 },
    { type: "place_viewport", viewportId: "vp-s524-plan", sheetId: SLAB_TYPES_SHEET, viewId: SLAB_TYPES_PLAN_VIEW, center: { x: 404, y: 270 } },
    { type: "place_viewport", viewportId: "vp-s524-section", sheetId: SLAB_TYPES_SHEET, viewId: SLAB_TYPES_SECTION_VIEW, center: { x: 404, y: 444 } },
    { type: "place_viewport", viewportId: "vp-s524-detail", sheetId: SLAB_TYPES_SHEET, viewId: SLAB_TYPES_DETAIL_VIEW, center: { x: 350, y: 91 } },
    { type: "place_viewport", viewportId: "vp-s524-legend", sheetId: SLAB_TYPES_SHEET, viewId: SLAB_TYPES_LEGEND_VIEW, center: { x: 180, y: 91 } },
    {
      type: "create_text_note",
      itemId: "note-s524-basis",
      ownerId: SLAB_TYPES_SHEET,
      at: { x: 510, y: 65 },
      width: 250,
      textSize: 2.7,
      paragraphs: [
        { runs: [{ text: "SLAB TYPES", bold: true }] },
        { runs: [{ text: "1. LEFT TO RIGHT: SL-A TO SL-D. THICKNESS AND REINFORCEMENT BELONG TO THE TYPE; THE TOSC ELEVATION BELONGS TO EACH SLAB. SL-A AND SL-B ARE BOTH S1 AND PRINT DIFFERENT ELEVATIONS." }] },
        { runs: [{ text: "2. REINFORCEMENT IS WHAT THE ENGINEER ENTERED. NOTHING IS INFERRED FROM THICKNESS: SL-D HAS NO TYPE AND SHOWS NONE." }] },
        { runs: [{ text: "3. EACH SLAB SHOWS EITHER THE DIRECT NOTE OR THE TYPE KEY (SL-C), NEVER BOTH. OPEN THE S-524 SCHEDULE FOR CONCRETE QUANTITIES BY TYPE. SEE S-514 FOR EDGE QUANTITIES." }] },
        { runs: [{ text: "4. SYNTHETIC DEMONSTRATION SLABS, NOT FOR CONSTRUCTION." }] },
      ],
    },
  ];
}
