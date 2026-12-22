/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase S-528: a pad footing, base plate and four anchor rods designed by
 * struct.pad_footing_assembly and applied the way the editor's dialog does.
 * The footing keeps its id and supports, the calc record is in the model, the
 * sheet's calc block reads it with no input option, and the printed sheet
 * carries the checks' numbers. Synthetic data.
 */
import { buildSheetSceneFor, commandSchema, executeCommand, imperialUnitIn, lengthText, sceneToSvg, sheetProof, type ModelState } from "@permitzip/bim-kernel";
import { designPadAssembly, padApplyPlan, padInputFromModel, padAssemblySheetSpec, padCalcRecordFor, padFootingAssemblyInputSchema, padStaleOf, readAnchorAssembly } from "@permitzip/bim-pack-structural";
import { createShowcaseDemoModel } from "../src/seed";
import { FOUNDATION_TYPE_IDS } from "../src/seed/showcase-foundation-types";
import { PAD_DESIGN_COLUMN, PAD_DESIGN_FOOTING, PAD_DESIGN_INPUT, PAD_DESIGN_SHEET } from "../src/seed/showcase-pad-footing";

const model: ModelState = createShowcaseDemoModel("showcase-s528");

it("applies the design in place: the footing keeps its id and supports, a plate sits on it", () => {
  const ftg = model.elements[PAD_DESIGN_FOOTING] as unknown as { size: { x: number; y: number }; supports: string[]; values: Record<string, unknown> };
  expect(ftg.supports).toEqual([PAD_DESIGN_COLUMN]);
  expect(ftg.size.x).toBeGreaterThan(5 * 304.8);
  expect(ftg.values["mark"]).toBe("F528");
  expect(ftg.values["struct.pad_design_status"]).toBe("UNVERIFIED");
  const anchor = String(ftg.values["struct.pad_design_anchor_assembly"]);
  const a = readAnchorAssembly(model.elements[anchor]!);
  expect(a?.columnId).toBe(PAD_DESIGN_COLUMN);
  expect(a?.supportId).toBe(PAD_DESIGN_FOOTING);
  expect(a?.rods?.length).toBe(4);
});

it("stores the full calc record, current against the model", () => {
  const record = padCalcRecordFor(model, PAD_DESIGN_FOOTING);
  expect(record?.status).toBe("UNVERIFIED");
  expect(record?.input).toMatchObject({ design_id: "F528-PAD", soil: { allowable_bearing: 3000 } });
  expect(record?.checks.length).toBeGreaterThan(20);
  expect(padStaleOf((id) => model.elements[id], PAD_DESIGN_FOOTING).stale).toBe(false);
});

it("prints the calc sheet from the record with its numbers, and the sheet is clear", () => {
  const spec = padAssemblySheetSpec(model, { subjectId: PAD_DESIGN_FOOTING, options: {} });
  if ("refused" in spec) throw new Error(spec.refused);
  expect(spec.title).toContain("UNVERIFIED");
  expect(spec.title).not.toContain("STALE");
  const page = sceneToSvg(buildSheetSceneFor(model, PAD_DESIGN_SHEET, { projectName: "Showcase" }));
  expect(page).toContain("PAD FOOTING F528");
  expect(page).toContain("Two-way (punching) shear");
  expect(page).toMatch(/Vu [0-9.]+ kip vs phi Vc [0-9.]+ kip/);
  expect(page).toMatch(/kip/);
  expect(sheetProof(model, PAD_DESIGN_SHEET, { labelsOnly: true }).findings.filter((f) => f.kind === "collision")).toEqual([]);
});

describe("check wording follows the model's unit system", () => {
  const metric = (() => {
    const r = executeCommand(model, commandSchema.parse({ type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" }));
    if (!r.ok) throw new Error(r.error.message);
    return r.model;
  })();

  it("reports a rejected resize in the project's display units even for a US design", () => {
    const ftg = model.elements[PAD_DESIGN_FOOTING];
    if (ftg?.kind !== "component" || !ftg.values) throw new Error("Missing pad fixture");
    const find = (id: string) => id === ftg.id ? { ...ftg, size: { x: 1524, y: 1524 } } : model.elements[id];
    const detail = designPadAssembly(padFootingAssemblyInputSchema.parse(PAD_DESIGN_INPUT));
    for (const unitSystem of ["imperial", "metric"] as const) {
      const spec = { unitSystem, column: PAD_DESIGN_COLUMN, footing: ftg.id, anchorAssembly: String(ftg.values["struct.pad_design_anchor_assembly"]), allowFootingResize: false, savedAt: "2026-12-21T00:00:00.000Z", newId: (prefix: string) => prefix };
      const side = lengthText(1524, unitSystem);
      expect(() => padApplyPlan(find, detail, spec)).toThrow(`Footing ${ftg.id} is ${side} × ${side}`);
    }
  });

  it("every check has SI wording with no US unit in it, and its coefficients unchanged", () => {
    const detail = designPadAssembly(padFootingAssemblyInputSchema.parse(PAD_DESIGN_INPUT));
    for (const c of detail.checks) expect([c.key, imperialUnitIn(c.wordsMetric)]).toEqual([c.key, null]);
    const byKey = new Map(detail.checks.map((c) => [c.key, c]));
    // US wording is the equation as written: a 7/8 in. plate against the 0.820 in. DG1 thickness.
    expect(byKey.get("plate_thickness")?.words).toMatch(/X = 0\.214, λ = 0\.490, .* = 0\.820 in\. vs 0\.875 in\.$/);
    // SI wording converts the lengths and keeps X and λ (dimensionless) as they are.
    expect(byKey.get("plate_thickness")?.wordsMetric).toMatch(/^m = 85\.8 mm, n = 58\.8 mm, X = 0\.214, λ = 0\.490, λn' = 27\.4 mm; .* = 20\.8 mm vs 22\.2 mm$/);
    expect(byKey.get("shear_friction:U1")?.wordsMetric).toContain("0.65 × 0.40 × 747.3 kN = 194.3 kN");
    expect(byKey.get("footing.flexure_y")?.wordsMetric).toBe("Mu 168.7 kN·m vs φMn 234.4 kN·m");
    expect(byKey.get("plate_hole")?.wordsMetric).toBe("hole 33.3 mm vs 33.3 mm for a 19.1 mm rod (plate washer 50.8 mm × 6.4 mm)");
  });

  it("the imperial sheet prints US units and the metric sheet prints SI, with no unit leak", () => {
    const spec = padAssemblySheetSpec(metric, { subjectId: PAD_DESIGN_FOOTING, options: {} });
    if ("refused" in spec) throw new Error(spec.refused);
    const page = sceneToSvg(buildSheetSceneFor(metric, PAD_DESIGN_SHEET, { projectName: "Showcase" }));
    expect(page).toMatch(/Vu [0-9.,  ]+ kN vs phi Vc [0-9.,  ]+ kN/);
    const leaks = sheetProof(metric, PAD_DESIGN_SHEET, { projectName: "Showcase" }).findings.filter((f) => f.kind === "unit_leak" && f.source === "generated");
    expect(leaks.map((f) => f.message)).toEqual([]);
    const imperialPage = sceneToSvg(buildSheetSceneFor(model, PAD_DESIGN_SHEET, { projectName: "Showcase" }));
    expect(imperialPage).toContain("vs 0.875 in.");
  });
});

it("uses the inherited pad thickness and refuses to duplicate a schedule mark on resize", () => {
  const ftg = model.elements[PAD_DESIGN_FOOTING];
  const shared = model.elements[FOUNDATION_TYPE_IDS.f5];
  if (ftg?.kind !== "component" || shared?.kind !== "element_type") throw new Error("Missing footing fixture");
  const values = { ...ftg.values };
  delete values["struct.footing_thickness_mm"];
  const pad = { ...ftg, typeId: shared.id, size: { x: 1524, y: 1524 }, values };
  const type = { ...shared, values: { ...shared.values, "struct.footing_thickness_mm": 304.8 } };
  const find = (id: string) => id === pad.id ? pad : id === type.id ? type : model.elements[id];
  const spec = { column: PAD_DESIGN_COLUMN, footing: pad.id, base: PAD_DESIGN_INPUT };
  expect(padInputFromModel(find, spec).input.footing?.thickness).toBe(12);
  expect(() => padInputFromModel((id) => id === type.id ? undefined : find(id), spec)).toThrow(/Element type/);
  const detail = designPadAssembly(padFootingAssemblyInputSchema.parse(PAD_DESIGN_INPUT));
  const apply = { ...spec, anchorAssembly: String(values["struct.pad_design_anchor_assembly"]), savedAt: "2026-12-21T00:00:00.000Z", newId: (prefix: string) => prefix };
  expect(() => padApplyPlan(find, detail, apply)).toThrow(/matching pad type/);
  const sized = { ...pad, size: ftg.size };
  const match = { ...type, values: { ...type.values, "struct.fnd_width_mm": ftg.size.x, "struct.fnd_depth_mm": ftg.size.y, "struct.footing_thickness_mm": 457.2 } };
  const same = (id: string) => id === sized.id ? sized : id === match.id ? match : model.elements[id];
  const noType = (id: string) => id === match.id ? undefined : same(id);
  expect(padStaleOf(noType, pad.id).stale).toBe(true);
  const column = model.elements[PAD_DESIGN_COLUMN];
  if (column?.kind !== "column") throw new Error("Missing column fixture");
  const changed = (id: string) => id === column.id ? { ...column, values: { ...column.values, "struct.section": "W16X26" } } : same(id);
  expect(() => padApplyPlan(changed, detail, apply)).toThrow(/Recheck the column section/);
  const plan = padApplyPlan(same, detail, apply);
  expect(plan.commands.some((c) => c.type === "create_element_type")).toBe(false);
  expect(JSON.stringify(plan.commands)).not.toContain('"struct.footing_thickness_mm"');
  expect(padStaleOf(same, pad.id).stale).toBe(false);
  expect(padStaleOf((id) => id === type.id ? type : same(id), pad.id).stale).toBe(true);
});
