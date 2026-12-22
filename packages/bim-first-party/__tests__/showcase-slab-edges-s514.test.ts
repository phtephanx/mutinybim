/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase S-514: turned-down and thickened slab edges. Two slabs keep their
 * thickness and outline; concrete hangs below their undersides along some
 * edges, measured once, with the slab's own concrete and the edges' beside it.
 */
import { buildSheetSceneFor, buildViewScene, evaluateScheduleV2, executeCommand, fieldProviderRegistry, measureElement, readSlabEdgeThickenings, sceneToSvg, sheetProof, withUpgradePolicy, type ModelState, type Slab } from "@permitzip/bim-kernel";
import { buildRowSet, validateScheduleDefinition } from "@permitzip/bim-kernel/schedules";
import { createShowcaseDemoModel } from "../src/seed";
import { SLAB_EDGE_CONCRETE_SCHEDULE, SLAB_EDGE_EXPECTED_CF, SLAB_EDGE_IDS, SLAB_EDGE_L_SLAB, SLAB_EDGE_RECT_SLAB, SLAB_EDGES_PLAN_VIEW, SLAB_EDGES_SCHEDULE_VIEW, SLAB_EDGES_SECTION_EW_VIEW, SLAB_EDGES_SHEET } from "../src/seed/showcase-slab-edges";

const CF = 0.0283168466;
const model: ModelState = createShowcaseDemoModel("showcase-s514");
const slabOf = (id: string): Slab => {
  const el = model.elements[id];
  if (el?.kind !== "slab") throw new Error(`expected slab ${id}`);
  return el;
};
const q = (id: string) => measureElement(model.elements, slabOf(id))!.values;

it("binds every thickening on both slabs, with the slabs' own thickness and outline untouched", () => {
  for (const id of SLAB_EDGE_IDS) expect(readSlabEdgeThickenings(slabOf(id)).dormant).toEqual([]);
  expect(readSlabEdgeThickenings(slabOf(SLAB_EDGE_L_SLAB)).resolved.map((r) => r.thickening.id)).toEqual(["ts1", "ts2", "ts3"]);
  expect(readSlabEdgeThickenings(slabOf(SLAB_EDGE_RECT_SLAB)).resolved.map((r) => r.thickening.id)).toEqual(["tp1", "tp2"]);
  expect(slabOf(SLAB_EDGE_L_SLAB).thickness).toBe(Math.round(6 * 25.4));
  expect(slabOf(SLAB_EDGE_L_SLAB).outline).toHaveLength(6);
});

it("measures the slab's concrete, the edges' alone and the total, once", () => {
  for (const [id, want] of [[SLAB_EDGE_L_SLAB, SLAB_EDGE_EXPECTED_CF.lSlab], [SLAB_EDGE_RECT_SLAB, SLAB_EDGE_EXPECTED_CF.rectSlab]] as const) {
    const v = q(id);
    // Nominal inch sizes are stored as whole millimetres, so the hand values hold to a few tenths of a cubic foot.
    expect(Math.abs(v["qto.volume_edge_thickening"]! / CF - want.edges)).toBeLessThan(0.3);
    // The slab alone is its plan area x thickness: the total less the edges.
    expect(Math.abs((v["qto.volume"]! - v["qto.volume_edge_thickening"]!) / CF - want.slab)).toBeLessThan(want.slab * 0.01);
  }
});

it("schedules both slabs with the edges' concrete beside the total, and a grand total", () => {
  const ctx = { viewId: SLAB_EDGES_SCHEDULE_VIEW, revision: model.revision, registry: fieldProviderRegistry() };
  expect(validateScheduleDefinition(model, SLAB_EDGE_CONCRETE_SCHEDULE, ctx)).toEqual([]);
  const rows = buildRowSet(model, SLAB_EDGE_CONCRETE_SCHEDULE, ctx);
  expect(evaluateScheduleV2(rows, SLAB_EDGE_CONCRETE_SCHEDULE).elementIds.flat().sort()).toEqual([...SLAB_EDGE_IDS].sort());
  const page = sceneToSvg(buildSheetSceneFor(model, SLAB_EDGES_SHEET, { projectName: "Showcase" }));
  for (const text of ["SLAB EDGE CONCRETE TAKEOFF", "ET-1", "ET-2", "EDGE CONCRETE", "GRAND TOTAL"]) expect(page).toContain(text);
});

it("keeps its thickness, area, edge concrete and total columns and adds each slab's type, quantities unchanged", () => {
  expect(SLAB_EDGE_CONCRETE_SCHEDULE.columns.map((c) => c.id)).toEqual(["mark", "slab_type", "thickness", "qto.area", "qto.volume_edge_thickening", "qto.volume"]);
  // Typing the slabs leaves their thickness and measured concrete as the hand values.
  expect(slabOf(SLAB_EDGE_L_SLAB).thickness).toBe(Math.round(6 * 25.4));
  expect(slabOf(SLAB_EDGE_RECT_SLAB).thickness).toBe(Math.round(8 * 25.4));
  for (const [id, want] of [[SLAB_EDGE_L_SLAB, SLAB_EDGE_EXPECTED_CF.lSlab], [SLAB_EDGE_RECT_SLAB, SLAB_EDGE_EXPECTED_CF.rectSlab]] as const) {
    expect(Math.abs(q(id)["qto.volume"]! / CF - (want.slab + want.edges))).toBeLessThan(want.slab * 0.01 + 0.3);
  }
  const page = sceneToSvg(buildSheetSceneFor(model, SLAB_EDGES_SHEET, { projectName: "Showcase" }));
  for (const text of ["SLAB TYPE", ">S3<", ">S4<"]) expect(page).toContain(text);
});

it("prints net concrete in model units and excludes a slab changed to timber", () => {
  const metric = executeCommand(model, { type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" });
  if (!metric.ok) throw new Error(metric.error.message);
  const print = (m: ModelState) => sceneToSvg(buildSheetSceneFor(m, SLAB_EDGES_SHEET, { projectName: "Showcase" })).replace(/\u00a0/g, " ");
  const page = print(metric.model);
  for (const text of ["116.0 m²", "7.91 m³", "27.36 m³"]) expect(page).toContain(text);
  expect(sheetProof(metric.model, SLAB_EDGES_SHEET).findings).toEqual([]);
  const timber = withUpgradePolicy(() => true, () => executeCommand(metric.model, {
    type: "set_element_values", elementIds: [SLAB_EDGE_L_SLAB], values: { "material.id": "architecture.wood_oak" },
  }));
  if (!timber.ok) throw new Error(timber.error.message);
  const edited = print(timber.model);
  expect(edited).not.toContain(">S3<");
  expect(edited).toContain(">S4<");
  expect(edited).not.toContain("27.36 m³");
  expect(edited).toContain("9.33 m³");
});

it("draws the plan with the edges dashed and cuts them in the section", () => {
  const dashed = (viewId: string) => buildViewScene(model, viewId).scene.primitives.filter((p) => p.kind === "line" && p.dash !== undefined).length;
  // L slab: ts1 and ts2 (rectangular) draw 3 + 3 dashed lines (two bands' inner sides and the two end caps), ts3 (tapered) 3 more; ET-2 likewise.
  expect(dashed(SLAB_EDGES_PLAN_VIEW)).toBeGreaterThanOrEqual(12);
  // At 1:48 the cut has a 6 in. slab and two separate 24 in. drops, one rectangular and one tapered.
  const section = buildViewScene(model, SLAB_EDGES_SECTION_EW_VIEW).scene;
  const fills = section.primitives.flatMap((p) => {
    if (p.kind !== "fill" || p.points.length !== 4) return [];
    const ys = p.points.map((point) => point.y);
    const top = Math.min(...ys);
    const bottom = Math.max(...ys);
    return [{ top, bottom, depthMm: Math.round((bottom - top) * 48) }];
  });
  // Exclude annotation fills. Both drops must start at the slab's underside.
  const slab = fills.find((fill) => fill.depthMm === 152);
  expect(slab).toBeDefined();
  expect(fills.filter((fill) => fill.top === slab?.bottom).map((fill) => fill.depthMm)).toEqual([610, 610]);
});

it("keeps S-514 labels, title and viewport frames inside the sheet", () => {
  expect(sheetProof(model, SLAB_EDGES_SHEET).findings).toEqual([]);
});
