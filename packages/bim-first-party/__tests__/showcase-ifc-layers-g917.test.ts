/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase G-917: walls and a slab from a synthetic IFC file keep their material layers. W-1 and W-2 share one
 * native layer set, each with its own exterior face; S-1 comes in top layer first; W-3, whose layers don't add up
 * to its body, comes in without them and the import says why. The sheet holds a plan, a 3D view and the layers read
 * from the model, with no lint finding and no overlap with the rest.
 */
import { IMPORTED_MATERIAL_COLOR, buildSheetSceneFor, layerSetOf, materialIn, resolveElementFaceMaterials, sheetDrawingArea, sheetProof, validateModel, type BimElement, type ModelState, type ParamValue } from "@permitzip/bim-kernel";
import { LintEngine, DEFAULT_LINT_CONFIG } from "@permitzip/bim-lint";
import { createShowcaseDemoModel } from "../src/seed";
import { IFC_LAYERS_3D_VIEW, IFC_LAYERS_PLAN_VIEW, IFC_LAYERS_SHEET, IFC_LAYERS_X0, IFC_LAYERS_Y0, landIfcLayers } from "../src/seed/showcase-ifc-layers";

const model: ModelState = createShowcaseDemoModel("showcase-g917");
const el = (id: string): BimElement => {
  const found = model.elements[`imp.g917.g917-${id}`];
  if (!found) throw new Error(`no ${id}`);
  return found;
};
const value = (e: BimElement, key: string) => (e as { readonly values?: Readonly<Record<string, ParamValue>> }).values?.[key];
const layers = (e: BimElement) => layerSetOf(model.elements, e)?.layers.map((l) => [materialIn(model.elements, l.materialId)?.name, l.thicknessMm, l.function ?? null]);
const isG917 = (id: string) => id.startsWith("imp.g917.") || id === IFC_LAYERS_SHEET || id.startsWith("etype:layer_set:project.brick_cavity") || id.startsWith("etype:layer_set:project.concrete_floor");

it("keeps W-1's and W-2's brick cavity layers in one layer set, each wall's brick on its own face", () => {
  const cavity = [["Facing brick", 102.5, null], ["Ventilated cavity", 50, "air_gap"], ["Mineral wool batt", 100, "insulation"], ["Concrete block", 47.5, "structure"]];
  expect(layers(el("w1"))).toEqual(cavity);
  expect(layers(el("w2"))).toEqual(cavity);
  expect(value(el("w1"), "material.layer_set")).toBe(value(el("w2"), "material.layer_set"));
  // Both run east: W-1's brick is on its south (right) face, W-2's on its north (left) face.
  expect(value(el("w1"), "material.exterior_side")).toBe("right");
  expect(value(el("w2"), "material.exterior_side")).toBe("left");
  expect(el("w1")).toMatchObject({ kind: "wall", thickness: 300, height: 3000 });
});

it("brings S-1 in top layer first, and W-3 without the layers that don't fit it, saying why", () => {
  expect(layers(el("s1"))).toEqual([["Sand-cement screed", 50, null], ["Concrete C30/37", 200, "structure"]]);
  expect(el("s1")).toMatchObject({ kind: "slab", thickness: 250 });
  expect(value(el("w3"), "material.layer_set")).toBeUndefined();
  expect(el("w3")).toMatchObject({ kind: "wall", thickness: 200 });
  // The same import, landed on a model without it, says why.
  const before = { ...model, elements: Object.fromEntries(Object.entries(model.elements).filter(([id]) => !id.startsWith("imp.g917.") && !id.startsWith("etype:layer_set:project.brick_cavity") && !id.startsWith("etype:layer_set:project.concrete_floor") && !/^etype:material:project\.(facing_brick|ventilated_cavity|mineral_wool_batt|concrete_block|concrete_c30_37|sand_cement_screed)/.test(id))) };
  expect(landIfcLayers(before).notes).toContain("Material layers left off 1 wall: the layers add up to a different thickness than the element is (by more than 0.394\", or 2 % of a thicker one); each came in without them");
});

it("gives each material the colour its file states, and grey to the cavity, which states none; the walls show their brick", () => {
  const colours = layerSetOf(model.elements, el("w1"))?.layers.map((l) => materialIn(model.elements, l.materialId)?.color);
  expect(colours).toEqual(["#a4553a", IMPORTED_MATERIAL_COLOR, "#e8d27a", "#8f9499"]);
  expect(resolveElementFaceMaterials(model, el("w1")).exterior?.color).toBe("#a4553a");
  expect(resolveElementFaceMaterials(model, el("s1")).top?.color).toBe("#cdbb97");
});

it("holds the plan and the layers read from the model on G-917, its labels clear", () => {
  const drawn = buildSheetSceneFor(model, IFC_LAYERS_SHEET, { projectName: "Showcase" });
  const sheet = model.elements[IFC_LAYERS_SHEET];
  if (sheet?.kind !== "sheet") throw new Error("G-917 missing");
  expect(Object.values(model.elements).filter((e) => e.kind === "sheet" && Reflect.get(e, "number") === "G-917").map((e) => e.id)).toEqual([IFC_LAYERS_SHEET]);
  const notes = drawn.textBlocks?.filter((b) => b.itemId.startsWith("note-g917-")) ?? [];
  expect(notes).toHaveLength(2);
  for (const note of notes) expect(note.origin.x + note.layout.width).toBeLessThanOrEqual(sheetDrawingArea(sheet).max.x);
  // The plan, and the 3D view that shows the colours: elsewhere these elements are hidden.
  expect(Object.values(model.elements).filter((e) => e.kind === "viewport" && Reflect.get(e, "sheetId") === IFC_LAYERS_SHEET).map((e) => Reflect.get(e, "viewId")).sort()).toEqual([IFC_LAYERS_3D_VIEW, IFC_LAYERS_PLAN_VIEW]);
  // Every element in ink, with edges: a discipline would fade the slab, and a plain shade merges the four on paper.
  const view = model.elements[IFC_LAYERS_3D_VIEW];
  expect(view && Reflect.get(view, "props")).toMatchObject({ visualStyle: "shaded_edges" });
  expect(view && Reflect.get(Reflect.get(view, "props") ?? {}, "discipline")).toBeUndefined();
  const scene = JSON.stringify(drawn);
  for (const text of ["G-917", "IFC MATERIAL LAYERS", "FACING BRICK 102.5 MM", "SAND-CEMENT SCREED 50 MM", "W-3: NO LAYERS"]) expect(scene).toContain(text);
  expect(sheetProof(model, IFC_LAYERS_SHEET, { labelsOnly: true }).findings.filter((f) => f.kind === "collision")).toEqual([]);
});

it("adds no model problems: no lint finding on any G-917 element or the sheet, and nothing invalid", () => {
  const engine = new LintEngine();
  engine.build(model, []);
  const g917 = (ids: readonly string[]) => ids.some(isG917);
  // The campus setback finding lists every far-off witness footprint; it is not about these elements. An imported
  // slab lands without a level placement (as every IFC slab does today, unchanged here), so the guard check says it
  // could not measure it: a note that it wasn't checked, not a problem found.
  const findings = engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" }, projectName: "Showcase" })
    .filter((f) => f.rule !== "civil.setback_encroachment" && !(f.rule === "architecture.building_code_unverified" && /^Guards not checked on imp\.g917\.g917-s1: it has no level/.test(f.message)))
    .filter((f) => g917(f.elementIds));
  expect(findings.map((f) => `${f.rule}: ${f.message}`)).toEqual([]);
  expect(validateModel(model).filter((i) => g917(i.elementIds ?? []))).toEqual([]);
});

it("keeps more than 61 m (the reach of the outside-the-footprint check) clear of the rest of the Showcase", () => {
  // S-1 is a floor: equipment within 200 ft of it would be measured against it.
  const reach = 61_000;
  const near = (p: { x: number; y: number } | undefined) => !!p && typeof p.x === "number" && p.x > IFC_LAYERS_X0 - reach && p.x < IFC_LAYERS_X0 + 11_000 + reach && p.y > IFC_LAYERS_Y0 - reach && p.y < IFC_LAYERS_Y0 + 6000 + reach;
  const others = Object.values(model.elements).filter((e) => {
    if (e.id.startsWith("imp.g917.")) return false;
    type P = { x: number; y: number };
    const r = e as { position?: P; outline?: readonly P[]; start?: P; end?: P; placement?: { at?: P; start?: P; end?: P; outline?: readonly P[] } };
    return [r.position, r.start, r.end, ...(r.outline ?? []), r.placement?.at, r.placement?.start, r.placement?.end, ...(r.placement?.outline ?? [])].some(near);
  });
  expect(others.map((e) => e.id)).toEqual([]);
});
