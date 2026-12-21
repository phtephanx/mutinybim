// SPDX-License-Identifier: Apache-2.0
import { primitivePlanSymbol, type Command, type ModelState, type PartPrimitive, type PartTypeDefinition } from "@permitzip/bim-kernel";

/**
 * G-911: a part type edit is checked on every part of that type.
 *
 * Two pergola frames of one type stand on Level 1: PG-1 with its beam's end
 * 100 mm under a cornice, PG-2 4 m east with nothing over it. Saving the
 * type with its beam lower (the `type-edit-touches-instances` example
 * lowers it 300 mm) redraws both frames, though only the type record
 * changes. A clash check scoped to what the script touched reads every
 * placed part of an edited type, so its preview finds PG-1's beam in the
 * cornice, and the apply's verification counts the clash as introduced
 * (raise the beam back and it counts it as resolved).
 *
 * Sheet G-911 holds a plan and a section across both frames. Synthetic, in
 * its own group, shown only on G-911. As seeded, nothing clashes.
 */

const FT = 304.8;
// 25 m east of G-910's railings (to x 384,000) and 25 m short of the rooftop units (from x 430,000): no other sheet's elements within 12 m.
export const TYPE_EDIT_REACH_X0 = 405_000;
export const TYPE_EDIT_REACH_Y0 = 330_000;
const X0 = TYPE_EDIT_REACH_X0;
const Y0 = TYPE_EDIT_REACH_Y0;
const at = (x: number, y: number) => ({ x: X0 + x, y: Y0 + y });

export const TYPE_EDIT_REACH_GROUP = "group-g911-type-edit-reach";
export const TYPE_EDIT_REACH_SHEET = "sheet-g911";
export const TYPE_EDIT_REACH_PLAN_VIEW = "view-g911-plan";
export const TYPE_EDIT_REACH_SECTION_VIEW = "view-g911-section";
/** The pergola frame type both frames are placed from: the example edits it. */
export const TYPE_EDIT_REACH_PERGOLA_TYPE = "g911-pergola-type";
export const TYPE_EDIT_REACH_PG1 = "g911-pergola-1";
export const TYPE_EDIT_REACH_PG2 = "g911-pergola-2";
export const TYPE_EDIT_REACH_CORNICE = "g911-cornice";

/** The beam's underside above the frame's base, as seeded. */
export const TYPE_EDIT_REACH_BEAM_BOTTOM_MM = 2400;
/** The cornice's top above Level 1: 100 mm under PG-1's beam. */
export const TYPE_EDIT_REACH_CORNICE_TOP_MM = 2300;

const box = (center: [number, number, number], size: [number, number, number], material?: string): PartPrimitive =>
  ({ kind: "box", center, size, ...(material ? { material } : {}) });

/**
 * Two 100 mm posts 2 m apart (y ±1,000) up to the beam, and a 100 x 200 mm beam across them that runs 1,400 mm
 * each side of the frame's middle. A post stands on the base; the beam does not: that is how the example lowers it.
 */
function pergola(): PartTypeDefinition {
  const top = TYPE_EDIT_REACH_BEAM_BOTTOM_MM;
  const geometry = [
    box([0, -1000, top / 2], [100, 100, top], "architecture.wood_oak"),
    box([0, 1000, top / 2], [100, 100, top], "architecture.wood_oak"),
    box([0, 0, top + 100], [100, 2800, 200], "architecture.wood_oak"),
  ];
  return {
    familyName: "Pergola frame", typeName: "Timber, 2 m bay", category: "generic",
    typeParams: [], typeValues: {}, instanceParams: [], connectors: [],
    geometry, symbol: geometry.map(primitivePlanSymbol), tagFields: ["mark"],
    source: { kind: "script", key: "showcase-g911" },
  };
}

/** A 1 m run of cornice, 300 mm deep and 200 mm high, from its base up. */
function cornice(): PartTypeDefinition {
  const geometry = [box([0, 0, 100], [1000, 300, 200], "architecture.limestone")];
  return {
    familyName: "Cornice", typeName: "Stone, 300 x 200", category: "generic",
    typeParams: [], typeValues: {}, instanceParams: [], connectors: [],
    geometry, symbol: geometry.map(primitivePlanSymbol), tagFields: ["mark"],
    source: { kind: "script", key: "showcase-g911" },
  };
}

/** PG-1 under the cornice's end, PG-2 in the open, and the cornice over PG-1's beam end (y 1,150 to 1,450). */
export function showcaseTypeEditReach(): readonly Command[] {
  return [
    { type: "place_part", partId: TYPE_EDIT_REACH_PG1, typeId: TYPE_EDIT_REACH_PERGOLA_TYPE, partType: pergola(), levelId: "L1", position: at(0, 0), mark: "PG-1" },
    { type: "place_part", partId: TYPE_EDIT_REACH_PG2, typeId: TYPE_EDIT_REACH_PERGOLA_TYPE, levelId: "L1", position: at(4000, 0), mark: "PG-2" },
    {
      type: "place_part", partId: TYPE_EDIT_REACH_CORNICE, typeId: "g911-cornice-type", partType: cornice(), levelId: "L1",
      position: at(0, 1300), offsetMm: TYPE_EDIT_REACH_CORNICE_TOP_MM - 200, mark: "CR-1",
    },
  ];
}

/** The plan, the section and sheet G-911. Run after `showcaseTypeEditReach`. */
export function showcaseTypeEditReachSheet(model: ModelState): readonly Command[] {
  const ids = Object.keys(model.elements).filter((id) => id.startsWith("g911-") && model.elements[id]?.kind === "part");
  const show = { [TYPE_EDIT_REACH_GROUP]: "show" as const };
  return [
    { type: "create_group", groupId: TYPE_EDIT_REACH_GROUP, name: "G-911 Type edit clash scope", description: "Two pergola frames of one type and a cornice over one of them; shown only on G-911.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: TYPE_EDIT_REACH_GROUP },
    {
      type: "create_view",
      viewId: TYPE_EDIT_REACH_PLAN_VIEW,
      name: "Type edit clash scope plan",
      viewType: "floor_plan",
      crop: { min: at(-1000, -2000), max: at(5000, 2000) },
      props: { level: "Level 1", scale: 24, discipline: "architecture", groupDisplay: show },
    },
    {
      type: "create_view",
      viewId: TYPE_EDIT_REACH_SECTION_VIEW,
      name: "Section across the pergola frames",
      viewType: "section",
      crop: { min: { x: 0, y: -0.5 * FT }, max: { x: 4000, y: 10 * FT } },
      props: {
        scale: 24,
        discipline: "architecture",
        groupDisplay: show,
        // South to north through PG-1's posts and beam and the cornice over its north end, looking east toward PG-2.
        section: { start: at(0, -2000), end: at(0, 2000), depthMm: 5000, direction: 1, referencingViewId: TYPE_EDIT_REACH_PLAN_VIEW },
      },
    },
    { type: "create_sheet", sheetId: TYPE_EDIT_REACH_SHEET, number: "G-911", name: "TYPE EDIT CLASH SCOPE", discipline: "general", group: "Coordination", sortOrder: 911 },
    { type: "place_viewport", viewportId: "vp-g911-plan", sheetId: TYPE_EDIT_REACH_SHEET, viewId: TYPE_EDIT_REACH_PLAN_VIEW, center: { x: 220, y: 290 } },
    { type: "place_viewport", viewportId: "vp-g911-section", sheetId: TYPE_EDIT_REACH_SHEET, viewId: TYPE_EDIT_REACH_SECTION_VIEW, center: { x: 220, y: 110 } },
    {
      type: "create_text_note",
      itemId: "note-g911-basis",
      ownerId: TYPE_EDIT_REACH_SHEET,
      at: { x: 450, y: 120 },
      width: 250,
      textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "TYPE EDIT CLASH SCOPE", bold: true }] },
        { runs: [{ text: "1. PG-1 AND PG-2 ARE PLACED FROM ONE PERGOLA FRAME TYPE. CR-1, A CORNICE, IS 100 MM UNDER PG-1'S BEAM END. NOTHING CLASHES AS DRAWN." }] },
        { runs: [{ text: "2. EDITING THE TYPE REDRAWS EVERY PART OF IT. A CLASH CHECK SCOPED TO WHAT A SCRIPT TOUCHED READS THOSE PARTS TOO, NOT ONLY THE TYPE RECORD." }] },
        { runs: [{ text: "3. RUN THE TYPE-EDIT-TOUCHES-INSTANCES EXAMPLE: IT LOWERS THE BEAM 300 MM AND ITS TOUCHED CHECK FINDS PG-1 IN CR-1. PG-2 HAS NOTHING OVER IT." }] },
        { runs: [{ text: "4. APPLIED, THE SAVE'S VERIFICATION COUNTS THAT CLASH AS INTRODUCED. RUN IT AGAIN WITH -300 TO RAISE THE BEAM: IT COUNTS IT AS RESOLVED." }] },
        { runs: [{ text: "5. SYNTHETIC DEMONSTRATION PARTS, NOT FOR CONSTRUCTION." }] },
      ],
    },
  ];
}
