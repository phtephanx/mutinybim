// SPDX-License-Identifier: Apache-2.0
import { PAD_ASSEMBLY_SHEET_ID, STRUCTURAL_MATERIAL, designPadAssembly, padApplyPlan, padFootingAssemblyInputSchema, padInputFromModel, type PadFootingAssemblyInput } from "@permitzip/bim-pack-structural";
import { commandSchema, unitSystemOf, type Command, type ModelState } from "@permitzip/bim-kernel";

/**
 * S-528: a pad footing, base plate and four anchor rods designed by
 * `struct.pad_footing_assembly` and applied to the model, with the calc sheet.
 *
 * A W10X33 gravity column stands on a 5 ft square, 18 in. pad. Auto Design
 * (ACI 318-19, AISC 360-22, Design Guide 1; Tekla Structural Designer 2026 US
 * method) sizes the pad, bars, plate, weld and rods for the reactions below
 * and writes them back the way the editor's Design pad footing dialog does:
 * the footing resized in place (same id, supports kept), a base plate
 * assembly created on it, and the full calc record stored in the model. The
 * sheet's calc block reads that record and rechecks the model as it stands.
 *
 * S-529 runs the same study under an HSS8X8X1/2 column: the footing and
 * anchor checks are the W's, the plate uses DG1's HSS cantilevers (0.95 times
 * the tube both ways, no λn') and the weld runs on the tube's flat faces.
 *
 * Reactions, soil and materials are synthetic demonstration values, not from
 * a project. Each study is shown only on its own sheet.
 */

const FT = 304.8;
const IN = 25.4;
const X0 = 660_000;
const Y0 = 420_000;

export const PAD_DESIGN_SHEET = "sheet-s528";
export const PAD_DESIGN_GROUP = "group-s528-pad-design";
export const PAD_DESIGN_PLAN_VIEW = "view-s528-plan";
export const PAD_DESIGN_COLUMN = "s528-col";
export const PAD_DESIGN_FOOTING = "s528-ftg";

/** The engineer's inputs for the demonstration (synthetic). */
export const PAD_DESIGN_INPUT: PadFootingAssemblyInput = {
  units: "imperial",
  mode: "auto",
  design_id: "F528-PAD",
  revision: "A",
  project: "Showcase (synthetic)",
  reactions: [
    { id: "S1", label: "Service D + L", level: "service", compression: 120, uplift: 0, vx: 0, vy: 0, mx: 0, my: 0, torsion: 0 },
    { id: "U1", label: "Strength 1.2D + 1.6L", level: "strength", compression: 168, uplift: 0, vx: 4, vy: 0, mx: 0, my: 0, torsion: 0 },
  ],
  soil: { allowable_bearing: 3000, bearing_basis: "gross", friction_coefficient: 0.35, unit_weight: 120, embedment_depth: 4, groundwater: "none" },
  materials: { fc: 4000, fy: 60000, plate_grade: "A36", rod_grade: "F1554-36" },
  column: { section: "W10X33", d: 9.73, bf: 7.96, tf: 0.435, tw: 0.29 },
  plate: { grout_thickness: 1.5 },
  anchors: { diameter: 0.75, embedment: 12, hole_diameter: 1.3125, shear_transfer: "friction" },
};

/** S-529: the same study under a rectangular HSS column. */
export const PAD_HSS_SHEET = "sheet-s529";
export const PAD_HSS_GROUP = "group-s529-pad-design";
/** Keep the isolated pad studies out of the building and anchorage schedules. */
export const EXCLUDE_PAD_STUDIES = [PAD_DESIGN_GROUP, PAD_HSS_GROUP].map((value) => ({ path: "group_id", op: "not_equals", value } as const));
export const PAD_HSS_PLAN_VIEW = "view-s529-plan";
export const PAD_HSS_COLUMN = "s529-col";
export const PAD_HSS_FOOTING = "s529-ftg";

/** The HSS study's inputs: the W study's reactions, soil and materials, an HSS8X8X1/2 column (synthetic). */
export const PAD_HSS_INPUT: PadFootingAssemblyInput = { ...PAD_DESIGN_INPUT, design_id: "F529-PAD", column: { section: "HSS8X8X1/2" } };

/** One pad study on its own sheet: S-528 under a W column, S-529 under a rectangular HSS. */
interface PadStudy {
  readonly n: string;
  readonly x0: number;
  readonly column: string;
  readonly footing: string;
  readonly sheet: string;
  readonly group: string;
  readonly view: string;
  readonly sheetName: string;
  readonly sortOrder: number;
  readonly section: string;
  readonly typeId: string;
  readonly sizeMm: number;
  readonly input: PadFootingAssemblyInput;
}

const W_STUDY: PadStudy = { n: "528", x0: X0, column: PAD_DESIGN_COLUMN, footing: PAD_DESIGN_FOOTING, sheet: PAD_DESIGN_SHEET, group: PAD_DESIGN_GROUP, view: PAD_DESIGN_PLAN_VIEW, sheetName: "PAD FOOTING AND BASE PLATE", sortOrder: 372, section: "W10X33", typeId: "type-col-w10x33", sizeMm: 254, input: PAD_DESIGN_INPUT };
const HSS_STUDY: PadStudy = { n: "529", x0: X0 + 40 * FT, column: PAD_HSS_COLUMN, footing: PAD_HSS_FOOTING, sheet: PAD_HSS_SHEET, group: PAD_HSS_GROUP, view: PAD_HSS_PLAN_VIEW, sheetName: "PAD FOOTING ON AN HSS COLUMN", sortOrder: 373, section: "HSS8X8X1/2", typeId: "type-col-hss8x8x1-2", sizeMm: 8 * IN, input: PAD_HSS_INPUT };
const STUDIES = [W_STUDY, HSS_STUDY] as const;

function studyMembers(st: PadStudy): readonly Command[] {
  const at = { x: st.x0, y: Y0 };
  return [
    { type: "create_element", elementId: st.column, levelId: "L1", kind: "column", classId: "struct.column_steel", typeId: st.typeId, material: "steel", placement: { kind: "point", position: at, rotationDeg: 90 }, size: { widthMm: st.sizeMm, depthMm: st.sizeMm }, topLevelId: "L2", topOffsetMm: -Math.round(4 * IN), values: { mark: `C${st.n}`, "struct.section": st.section, ...(st === W_STUDY ? { "material.id": STRUCTURAL_MATERIAL.steelA992 } : {}) } },
    { type: "create_element", elementId: st.footing, levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", placement: { kind: "point", position: at }, baseOffsetMm: -Number(((1.5 + 0.875) * IN).toFixed(6)), size: { widthMm: Math.round(5 * FT), depthMm: Math.round(5 * FT) }, values: { mark: `F${st.n}`, "material.id": "architecture.concrete_slab", "struct.footing_thickness_mm": 18 * IN } },
    { type: "set_element_supports", elementId: st.footing, supports: [st.column] },
  ];
}

/** The columns and their undersized starting pads: a W10X33 (S-528) and an HSS8X8X1/2 (S-529). */
export function showcasePadFootingMembers(): readonly Command[] {
  return [
    { type: "create_element_type", typeId: HSS_STUDY.typeId, name: "Steel Column — HSS8×8×1/2 (ASTM A500 Gr. C)", forKinds: ["column"], values: { "struct.section": "HSS8X8X1/2", "struct.grade": "A500 Gr. C", "material.id": "architecture.steel" } },
    ...STUDIES.flatMap(studyMembers),
  ];
}

function studyDesign(model: ModelState, st: PadStudy): readonly Command[] {
  const find = (id: string) => model.elements[id];
  const fromModel = padInputFromModel(find, { column: st.column, footing: st.footing, base: st.input, mode: "auto" });
  const detail = designPadAssembly(padFootingAssemblyInputSchema.parse(fromModel.input));
  const ids = new Map<string, number>();
  const plan = padApplyPlan(find, detail, {
    unitSystem: unitSystemOf(model),
    column: st.column,
    footing: st.footing,
    savedAt: "2026-12-21T00:00:00.000Z",
    newId: (prefix) => {
      const n = (ids.get(prefix) ?? 0) + 1;
      ids.set(prefix, n);
      return `s${st.n}-${prefix}-${n}`;
    },
  });
  return plan.commands.map((c) => commandSchema.parse(c));
}

/** Auto Design on the model and the commands that apply it, as the editor's dialog sends them, for both studies. */
export function showcasePadFootingDesign(model: ModelState): readonly Command[] {
  return STUDIES.flatMap((st) => studyDesign(model, st));
}

function studySheet(model: ModelState, st: PadStudy): readonly Command[] {
  const ids = Object.values(model.elements).filter((el) => el.id.startsWith(`s${st.n}-`) && el.kind !== "element_type" && !el.id.endsWith("--pad-calc")).map((el) => el.id);
  const show = { [st.group]: "show" as const };
  const at = (x: number, y: number) => ({ x: Math.round(st.x0 + x * FT), y: Math.round(Y0 + y * FT) });
  const hss = st === HSS_STUDY;
  return [
    { type: "create_group", groupId: st.group, name: `S-${st.n} Pad footing design`, description: `A pad footing, base plate and anchor rods${hss ? " under a rectangular HSS column" : ""} designed and applied by struct.pad_footing_assembly, shown only on S-${st.n}.`, defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: st.group },
    { type: "create_view", viewId: st.view, name: `Pad footing F${st.n} plan`, viewType: "floor_plan", crop: { min: at(-6, -6), max: at(6, 6) }, props: { level: "Level 1", scale: 24, discipline: "structure", groupDisplay: show } },
    { type: "create_sheet", sheetId: st.sheet, number: `S-${st.n}`, name: st.sheetName, discipline: "structure", group: "Structural", sortOrder: st.sortOrder },
    { type: "place_viewport", viewportId: `vp-s${st.n}-plan`, sheetId: st.sheet, viewId: st.view, center: { x: 180, y: 300 } },
    {
      type: "add_field_block",
      itemId: `status-s${st.n}-pad`,
      sheetId: st.sheet,
      at: { x: 40, y: 60 },
      textSize: 5,
      // This is the saved study result. The full calculation also rechecks
      // changed geometry, so this caption never asserts current adequacy.
      block: { template: "EXAMPLE ONLY\nSAVED RUN   {struct.pad_design_status|NO SAVED STATUS}\nSEE CURRENT CHECKS BEFORE USE", subjectId: st.footing },
    },
    {
      type: "add_field_block",
      itemId: `calc-s${st.n}-pad`,
      sheetId: st.sheet,
      at: { x: 360, y: 24 },
      textSize: 1.6,
      // No input option: the block reads the footing's stored calc record (struct.pad_calc_record) and rechecks the model as it is.
      block: { template: "Pad Footing Assembly (ACI 318-19 / AISC 360-22)", subjectId: st.footing, title: `PAD FOOTING F${st.n} — FOOTING, BASE PLATE AND ANCHOR RODS`, calc: { template: PAD_ASSEMBLY_SHEET_ID, options: {} } },
    },
    {
      type: "create_text_note",
      itemId: `note-s${st.n}-basis`,
      ownerId: st.sheet,
      at: { x: 40, y: 470 },
      width: 280,
      textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "PAD FOOTING DESIGN BASIS", bold: true }] },
        hss
          ? { runs: [{ text: "1. HSS8X8X1/2 GRAVITY COLUMN ON AN ISOLATED PAD, BASE PLATE AND FOUR ANCHOR RODS: ACI 318-19, AISC 360-22; PLATE CANTILEVERS AT 0.95 × THE TUBE'S DEPTH AND WIDTH, NO LAMBDA-N' YIELD LINE (AISC DESIGN GUIDE 1, 2ND ED. 3.1.3, 3RD ED. 4.3.1). DESIGN WALL 0.93 × NOMINAL (AISC 360-22 B4.2)." }] }
          : { runs: [{ text: "1. GRAVITY COLUMN ON AN ISOLATED PAD, BASE PLATE AND FOUR ANCHOR RODS: ACI 318-19, AISC 360-22, AISC DESIGN GUIDE 1 (3RD ED.); TEKLA STRUCTURAL DESIGNER 2026 (US) PAD BASE METHOD." }] },
        { runs: [{ text: "2. DESIGNED WITH STRUCTURAL > DESIGN PAD FOOTING... (OR structural.applyPadFootingAssembly). THE FOOTING WAS RESIZED IN PLACE; ITS ID AND SUPPORTS ARE KEPT. THE FULL INPUT AND RESULT ARE STORED IN THE MODEL." }] },
        { runs: [{ text: hss ? "3. HSS GEOMETRY USES NOMINAL WALL AND SQUARE CORNERS. ROUND HSS AND PIPE, MOMENT BASES, TORSION, UPLIFT BEYOND THE RODS AND SHEAR LUGS ARE NOT COVERED AND ARE REPORTED UNSUPPORTED." : "3. MOMENT BASES, TORSION, UPLIFT BEYOND THE RODS AND SHEAR LUGS ARE NOT COVERED AND ARE REPORTED UNSUPPORTED." }] },
        { runs: [{ text: "4. SYNTHETIC REACTIONS, SOIL AND MATERIALS. NOT FOR CONSTRUCTION. THE ENGINEER OF RECORD REVIEWS AND SEALS ISSUED CALCULATIONS." }] },
      ],
    },
  ];
}

/** The plans and sheets S-528 and S-529 with their calc blocks. Run after `showcasePadFootingDesign`. */
export function showcasePadFootingSheet(model: ModelState): readonly Command[] {
  return STUDIES.flatMap((st) => studySheet(model, st));
}
