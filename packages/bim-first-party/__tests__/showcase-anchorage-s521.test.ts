/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase S-521: base plates with anchor rods. Three assemblies on three
 * footings: plan, section and 3D exist for each, the two schedules read them
 * live, and the lint engine reports the one plate wider than its footing as a
 * warning (never an error), and a rod moved off its plate as an error.
 */
import { buildSheetSceneFor, elementsAabb, evaluateScheduleV2, fieldProviderRegistry, sceneToSvg, scheduleV2Paper, sheetProof, type ModelState } from "@permitzip/bim-kernel";
import { buildRowSet, validateScheduleDefinition } from "@permitzip/bim-kernel/schedules";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { ANCHOR_GEOMETRY_RULE_ID, ANCHOR_REVIEW_RULE_ID, ANCHOR_ROD_SCHEDULE, BASE_PLATE_SCHEDULE } from "@permitzip/bim-pack-structural";
import { createShowcaseDemoModel } from "../src/seed";
import { ANCHORAGE_PLATE_IDS, ANCHORAGE_PLATE_SCHEDULE_VIEW, ANCHORAGE_ROD_SCHEDULE_VIEW, ANCHORAGE_SHEET, ANCHORAGE_SUPPORT_IDS } from "../src/seed/showcase-anchorage";
import { PAD_DESIGN_GROUP, PAD_HSS_GROUP } from "../src/seed/showcase-pad-footing";

const IN = 25.4;
const model: ModelState = createShowcaseDemoModel("showcase-s521");
const [bp1, bp2, bp3] = ANCHORAGE_PLATE_IDS;

it("gives each assembly a 3D body from its bearing surface up to the rod tops", () => {
  const z = (id: string) => elementsAabb(model, [id]);
  for (const id of ANCHORAGE_PLATE_IDS) {
    const box = z(id)!;
    expect(box).not.toBeNull();
    // 12 in. embedment below the plate underside, 18 in. rod: the rod tops 6 in. above.
    expect(box.min.z).toBeCloseTo(-12 * IN, 0);
    expect(box.max.z).toBeCloseTo(6 * IN, 0);
  }
  // BP2 is turned 45 degrees: its box is wider than the 14 in. plate.
  const turned = z(bp2)!;
  expect(turned.max.x - turned.min.x).toBeGreaterThan(14 * IN * 1.3);
});

it("reads both schedules live from the same elements", () => {
  const ctx = (viewId: string) => ({ viewId, revision: model.revision, registry: fieldProviderRegistry() });
  for (const [viewId, packDef] of [[ANCHORAGE_ROD_SCHEDULE_VIEW, ANCHOR_ROD_SCHEDULE], [ANCHORAGE_PLATE_SCHEDULE_VIEW, BASE_PLATE_SCHEDULE]] as const) {
    // The pack's schedule lists every base plate in the model, S-528's designed plate too.
    const all = evaluateScheduleV2(buildRowSet(model, packDef, ctx(viewId)), packDef).elementIds.flat();
    expect(all).toEqual(expect.arrayContaining([...ANCHORAGE_PLATE_IDS]));
    // The schedule S-521 draws keeps S-528's study off it, as S-101 does with each study's footings.
    const view = model.elements[viewId];
    if (view?.kind !== "view" || !view.props?.scheduleV2) throw new Error(`Missing schedule ${viewId}`);
    const def = view.props.scheduleV2;
    expect(def.filters).toEqual([...(packDef.filters ?? []), { path: "group_id", op: "not_equals", value: PAD_DESIGN_GROUP }, { path: "group_id", op: "not_equals", value: PAD_HSS_GROUP }]);
    expect(validateScheduleDefinition(model, def, ctx(viewId))).toEqual([]);
    const rows = buildRowSet(model, def, ctx(viewId));
    expect(evaluateScheduleV2(rows, def).elementIds.flat().sort()).toEqual([...ANCHORAGE_PLATE_IDS].sort());
  }
  const page = sceneToSvg(buildSheetSceneFor(model, ANCHORAGE_SHEET, { projectName: "Showcase" }));
  for (const text of ["ANCHOR ROD SCHEDULE", "BASE PLATE SCHEDULE", "BP1", "BP2", "BP3", "AR1"]) expect(page).toContain(text);
});

it("keeps the S-521 assemblies and their supports out of campus quantities and handoff", () => {
  const study = new Set<string>([...ANCHORAGE_PLATE_IDS, ...ANCHORAGE_SUPPORT_IDS]);
  for (const id of ["view-sched-campus-takeoff", "view-quantity-handoff"]) {
    const view = model.elements[id];
    if (view?.kind !== "view" || !view.props?.scheduleV2) throw new Error("Missing takeoff " + id);
    const paper = scheduleV2Paper(model, view.props.scheduleV2);
    if (paper.kind !== "list") throw new Error("Missing takeoff rows");
    const ids = paper.table.evaluated.elementIds.flat();
    expect(ids).toContain("col-l1-1");
    expect(ids.filter(member => study.has(member))).toEqual([]);
  }
});

it("draws every assembly on the sheet and keeps its labels clear", () => {
  const scene = JSON.stringify(buildSheetSceneFor(model, ANCHORAGE_SHEET, { projectName: "Showcase" }));
  for (const id of ANCHORAGE_PLATE_IDS) expect(scene).toContain(`"${id}"`);
  expect(sheetProof(model, ANCHORAGE_SHEET, { labelsOnly: true }).findings.filter((f) => f.kind === "collision")).toEqual([]);
});

it("reports only BP3's plate wider than its footing, as a warning", () => {
  withModelStatePacks(model, () => {
    const engine = new LintEngine();
    engine.build(model, []);
    const mine = new Set<string>(ANCHORAGE_PLATE_IDS);
    const found = engine.check({ config: DEFAULT_LINT_CONFIG }).filter((f) => f.elementIds.some((id) => mine.has(id)));
    expect(found.map((f) => [f.rule, f.severity, f.elementIds])).toEqual([[ANCHOR_REVIEW_RULE_ID, "warning", [bp3]]]);
    expect(found[0]!.message).toMatch(/extends .* past/);
    expect(found.some((f) => f.rule === ANCHOR_GEOMETRY_RULE_ID)).toBe(false);
  });
});

it("reports a rod pushed off its plate as an error", () => {
  withModelStatePacks(model, () => {
    // Edit the stored values directly: the lint reads what is stored, whoever wrote it.
    const el = model.elements[bp1]!;
    if (el.kind !== "component") throw new Error("not a component");
    const after: ModelState = { ...model, elements: { ...model.elements, [bp1]: { ...el, values: { ...el.values, "struct.rod_coordinates": "[[500,0],[-100,0]]", "struct.rod_count": 2 } } } };
    const engine = new LintEngine();
    engine.build(after, []);
    const errors = engine.check({ config: DEFAULT_LINT_CONFIG }).filter((f) => f.rule === ANCHOR_GEOMETRY_RULE_ID && f.elementIds.includes(bp1));
    expect(errors.map((f) => f.severity)).toContain("error");
  });
});
