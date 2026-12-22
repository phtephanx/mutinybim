/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase S-529: the S-528 pad footing study under an HSS8X8X1/2 column.
 * The workflow is the W's (model reader, Auto Design, in-place apply, stored
 * calc record, calc sheet); the plate uses DG1's HSS cantilevers and the
 * design wall is 0.93 × the nominal wall. Synthetic data.
 */
import { activeClassRegistry } from "@permitzip/bim-kernel/registry";
import { buildSheetSceneFor, resolveElementMaterial, renderFieldBlock, classSolidsOf, measureElement, planGraphicsContext, planGraphicsOf, sceneToSvg, sectionProperties, sheetProof, unsupportedCharacters, type ModelState } from "@permitzip/bim-kernel";
import { padAssemblySheetSpec, padCalcRecordFor, padStaleOf, readAnchorAssembly } from "@permitzip/bim-pack-structural";
import { createShowcaseDemoModel } from "../src/seed";
import { PAD_DESIGN_COLUMN, PAD_DESIGN_FOOTING, PAD_HSS_COLUMN, PAD_HSS_FOOTING, PAD_HSS_SHEET } from "../src/seed/showcase-pad-footing";

const model: ModelState = createShowcaseDemoModel("showcase-s529");

it("designs and applies a pad under the HSS column in place", () => {
  const ftg = model.elements[PAD_HSS_FOOTING] as unknown as { size: { x: number }; supports: string[]; values: Record<string, unknown> };
  expect(ftg.supports).toEqual([PAD_HSS_COLUMN]);
  expect(ftg.size.x).toBeGreaterThan(5 * 304.8);
  expect(ftg.values["mark"]).toBe("F529");
  expect(ftg.values["struct.pad_design_status"]).toBe("UNVERIFIED");
  const a = readAnchorAssembly(model.elements[String(ftg.values["struct.pad_design_anchor_assembly"])]!);
  expect(a?.columnId).toBe(PAD_HSS_COLUMN);
  expect(a?.rods?.length).toBe(4);
});

it("resolves both steel columns as steel on the pad study sheets", () => {
  for (const [id, expected] of [[PAD_DESIGN_COLUMN, "struct.steel_a992"], [PAD_HSS_COLUMN, "architecture.steel"]] as const) {
    const column = model.elements[id];
    if (column?.kind !== "column") throw new Error("Missing study column");
    expect(resolveElementMaterial(model, column)?.id).toBe(expected);
  }
});

it("reads the saved study status above each example plan and follows a new result", () => {
  for (const [number, id] of [["528", PAD_DESIGN_FOOTING], ["529", PAD_HSS_FOOTING]] as const) {
    const label = model.elements[`status-s${number}-pad`];
    const pad = model.elements[id];
    if (label?.kind !== "drawing_item" || !label.block || pad?.kind !== "component") throw new Error("Missing study label");
    expect(renderFieldBlock(model, label.block).text).toContain("SAVED RUN UNVERIFIED");
    const changed = { ...pad, values: { ...pad.values, "struct.pad_design_status": "FAIL" } };
    const replaced = { ...model, elements: { ...model.elements, [id]: changed } };
    const caption = renderFieldBlock(replaced, label.block).text;
    expect(caption).toContain("SAVED RUN FAIL");
    expect(caption).not.toContain("UNVERIFIED");
  }
});

it("draws and measures the same nominal hollow section on S-529", () => {
  const tube = model.elements[PAD_HSS_COLUMN];
  if (tube?.kind !== "column") throw new Error("Missing S-529 column");
  const solids = classSolidsOf(tube, { elements: model.elements, floorMm: 0 }, activeClassRegistry());
  const shape = solids?.[0]?.shape;
  if (shape?.form !== "prisms") throw new Error("Missing hollow column walls");
  expect(shape.blocks).toHaveLength(4);
  const area = (8 ** 2 - 7 ** 2) * 25.4 ** 2;
  const drawn = shape.blocks.reduce((sum, block) => sum + sectionProperties(block.outline).areaMm2, 0);
  expect(drawn).toBeCloseTo(area, 2);
  const values = measureElement(model.elements, tube)?.values;
  expect(values?.["qto.mass"]).toBeUndefined();
  expect(values?.["qto.volume"]).toBeCloseTo(area / 1e6 * Number(values?.["qto.length"]), 8);
  const ctx = planGraphicsContext(model, { levelId: "L1", scale: 48, discipline: "structure", detail: "medium", drawing: "view" });
  const rings = planGraphicsOf(tube, ctx)?.flatMap((g) => g.form === "polyline" ? [sectionProperties(g.points).areaMm2] : []);
  expect(rings).toHaveLength(2);
  expect(rings?.[0]).toBeCloseTo((8 * 25.4) ** 2, 2);
  expect(rings?.[1]).toBeCloseTo((7 * 25.4) ** 2, 2);
});

it("stores a current record that used the HSS plate method", () => {
  const record = padCalcRecordFor(model, PAD_HSS_FOOTING);
  expect(record?.status).toBe("UNVERIFIED");
  expect(record?.input).toMatchObject({ design_id: "F529-PAD", column: { section: "HSS8X8X1/2" } });
  const plate = record?.checks.find((c) => c.key === "plate_thickness");
  expect(plate?.methods).toEqual(["dg1_thickness_hss"]);
  expect(padStaleOf((id) => model.elements[id], PAD_HSS_FOOTING).stale).toBe(false);
});

it("prints S-529 with the HSS wording and no sheet findings beyond the W sheet's", () => {
  const page = sceneToSvg(buildSheetSceneFor(model, PAD_HSS_SHEET, { projectName: "Showcase" }));
  expect(page).toContain("PAD FOOTING F529");
  expect(page).toContain("Rods clear the column walls");
  expect(page).toContain("lambda.n' not used for a tube");
  expect(page).toContain("HSS8X8X1/2");
  const findings = sheetProof(model, PAD_HSS_SHEET, { projectName: "Showcase" }).findings.filter((f) => f.kind === "unit_leak" && f.source === "generated");
  expect(findings).toEqual([]);
});

it("prints every check row of S-528 and S-529 in characters the sheet font has", () => {
  for (const footing of [PAD_DESIGN_FOOTING, PAD_HSS_FOOTING]) {
    const spec = padAssemblySheetSpec(model, { subjectId: footing, options: {} });
    if ("refused" in spec) throw new Error(spec.refused);
    const text = (spec.sections ?? []).flatMap((sec) => sec.rows.flat()).join(" ");
    expect(unsupportedCharacters(text)).toEqual([]);
  }
});
