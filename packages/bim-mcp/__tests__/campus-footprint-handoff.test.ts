/** @jest-environment node */
import { resolve } from "node:path";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { asRevision, DEFAULT_SETTINGS, executeCommand, unitSystemOf, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { KIT_EXAMPLE_SOURCES, type CampusFootprint, type CampusFootprintReviewResult } from "@permitzip/bim-script";
import { runScriptThroughCoreTools, type CoreToolRun } from "../src/examples";
import { withSuiteRunner } from "../testing/local-runner";

const repoRoot = resolve(__dirname, "../../..");
const runner = withSuiteRunner(repoRoot);
const example = KIT_EXAMPLE_SOURCES["campus-footprint-handoff"]!;
function report(run: CoreToolRun) {
  if (!run.ok) throw new Error(JSON.stringify({ checked: run.checked, preview: run.preview, applied: run.applied }));
  return (run.preview?.report as readonly { readonly value: unknown }[])[0]!.value;
}
const apply = (model: ModelState, command: Command): ModelState => {
  const result = withUpgradePolicy(() => true, () => executeCommand(model, command));
  if (!result.ok) throw new Error(result.error.message);
  return { ...result.model, revision: asRevision(model.revision + 1) };
};
function scaffoldSource(footprints: readonly CampusFootprint[]) {
  return example.replace('const footprints: readonly CampusFootprint[] = [];',
    `const footprints: readonly CampusFootprint[] = ${JSON.stringify(footprints.map(({ buildingId, buildingType, bounds, thickness }) => ({ buildingId, buildingType, bounds, thickness })))};`);
}

test("reuses actual Showcase studio and hall footprints on a clean shared datum without editing the flagship", async () => {
  const source = createShowcaseDemoModel("synthetic-showcase-campus");
  const read = await runScriptThroughCoreTools(source, example, { repoRoot, runner, apply: true, acceptReports: true });
  const handoff = report(read) as CampusFootprintReviewResult;
  expect(handoff).toMatchObject({ state: "reviewed", source: { modelId: source.modelId, revision: source.revision }, datumLevelId: "L1",
    elevation: { kind: "length", value: 0 }, footprints: [
      { buildingId: "data-hall", slabId: "slab-dh-l1", nativeLevelId: "L1", buildingStoreyKey: "data-hall:L1" },
      { buildingId: "studio", slabId: "slab-l1-main", nativeLevelId: "L1", buildingStoreyKey: "studio:L1" },
    ] });
  if (handoff.state !== "reviewed") throw new Error(handoff.reason);
  expect(read.model).toEqual(source);
  const target: ModelState = { modelId: "campus-scaffold", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const datum = apply(target, { type: "create_level", levelId: "level-1", name: "Campus shared datum", elevationMm: 125 });
  const scenario = scaffoldSource(handoff.footprints);
  const options = { repoRoot, runner, apply: true, acceptReports: true };
  const plan = await runScriptThroughCoreTools(datum, scenario, options);
  expect(report(plan)).toMatchObject({ state: "reviewed", snapshot: { modelId: datum.modelId, revision: datum.revision } });
  expect(plan.model).toEqual(datum);
  const run = (saved: ModelState, source = scenario, revision = saved.revision, targetModel = saved.modelId) =>
    runScriptThroughCoreTools(saved, source, { ...options, values: { target_model: targetModel, target_revision: String(revision) } });
  const editUnits = (script: string, model: ModelState) => script.replace("ctx.label(",
    `building.setUnitSystem(ctx, "${unitSystemOf(model) === "metric" ? "imperial" : "metric"}"); ctx.note({ publicNote: "Preview the campus with different display units." }); ctx.label(`);
  const editedRead = await runScriptThroughCoreTools(source, editUnits(example, source), { ...options, apply: false });
  expect(report(editedRead)).toMatchObject({ state: "refused", reason: expect.stringMatching(/without script edits/) });
  const editedTarget = await runScriptThroughCoreTools(datum, editUnits(scenario, datum), { ...options, apply: false,
    values: { target_model: datum.modelId, target_revision: String(datum.revision) } });
  expect(report(editedTarget)).toMatchObject({ state: "refused", reason: expect.stringMatching(/edits already/) });
  const strict = { ...datum, settings: { ...datum.settings, strictProvenance: true } };
  const staged = await run(strict);
  expect(report(staged)).toMatchObject({ state: "staged" });
  expect(staged.applied).toMatchObject({ status: "saved" });
  expect(Object.values(staged.model.elements).filter(el => el.kind === "determination")).toMatchObject([
    { determination: { publicNote: expect.stringContaining("campus footprints") } },
  ]);
  const landed = await run(datum);
  expect(report(landed)).toMatchObject({ state: "staged", buildings: [
    { buildingId: "data-hall", levelId: "campus-data-hall-l1", slabId: "campus-data-hall-slab" },
    { buildingId: "studio", levelId: "campus-studio-l1", slabId: "campus-studio-slab" },
  ] });
  expect(landed.applied).toMatchObject({ status: "saved" });
  for (const { buildingId, slabId } of handoff.footprints) {
    const levelId = `campus-${buildingId}-l1`;
    const old = source.elements[slabId];
    if (old?.kind !== "slab") throw new Error("Missing footprint source");
    expect(landed.model.elements[levelId]).toMatchObject({ kind: "level", elevationMm: 125, buildingStory: true });
    expect(landed.model.elements[`campus-${buildingId}-slab`]).toMatchObject({ kind: "slab", outline: old.outline,
      thickness: old.thickness, placement: { kind: "area", levelId } });
  }
  expect(landed.model.elements["level-1"]).toEqual(datum.elements["level-1"]);
  const elements = Object.values(landed.model.elements);
  expect(elements.filter(el => el.kind !== "determination")).toHaveLength(5);
  expect(elements.filter(el => el.kind === "determination")).toMatchObject([
    { determination: { publicNote: expect.stringContaining("campus footprints") } },
  ]);
  expect(landed.model.connections).toEqual(datum.connections);
  const repeated = await run(landed.model, scaffoldSource([...handoff.footprints].reverse()));
  expect(report(repeated)).toMatchObject({ state: "already_present" });
  expect(repeated.model).toEqual(landed.model);
  expect(repeated.applied).toBeNull();
  const stale = await run(landed.model, scenario, datum.revision);
  expect(report(stale)).toMatchObject({ state: "refused", reason: expect.stringMatching(/saved target changed/) });
  const crossed = await run(datum, scaffoldSource(handoff.footprints.map((row) => ({ ...row, bounds: handoff.footprints[0]!.bounds }))));
  expect(report(crossed)).toMatchObject({ state: "refused", reason: expect.stringMatching(/no plan overlap/) });
  const retitled = await run(landed.model, scaffoldSource(handoff.footprints.map((row, i) => i === 0 ? { ...row, buildingType: "Synthetic records warehouse" } : row)));
  expect(report(retitled)).toMatchObject({ state: "already_present", buildings: [{ buildingType: "Synthetic records warehouse" }, { buildingType: "Design studio" }] });
  const changed = await run(landed.model, scaffoldSource(handoff.footprints.map((row, i) => i === 0 ? { ...row, thickness: { kind: "length", value: 0.30 } } : row)));
  expect(report(changed)).toMatchObject({ state: "refused", ids: ["campus-data-hall-l1", "campus-data-hall-slab"] });
  expect(changed.model).toEqual(landed.model);
}, 120_000);

test("preserves fractional millimetres and rejects shifted slab faces on read and repeat", async () => {
  const empty: ModelState = { modelId: "fractional-source", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const datum = apply(empty, { type: "create_level", levelId: "L1", name: "Source ground", elevationMm: 0 });
  const outline = [{ x: 0, y: 0 }, { x: 3048.425, y: 0 }, { x: 3048.425, y: 4000 }, { x: 0, y: 4000 }];
  const studio = apply(datum, { type: "create_element", kind: "slab", elementId: "slab-l1-main", levelId: "L1",
    placement: { kind: "area", outline }, size: { thicknessMm: 152.4 } });
  const source = apply(studio, { type: "create_element", kind: "slab", elementId: "slab-dh-l1", levelId: "L1",
    placement: { kind: "area", outline: outline.map(({ x, y }) => ({ x: x + 5000, y })) }, size: { thicknessMm: 200 } });
  const options = { repoRoot, runner, apply: true, acceptReports: true };
  const handoff = report(await runScriptThroughCoreTools(source, example, options)) as CampusFootprintReviewResult;
  if (handoff.state !== "reviewed") throw new Error(handoff.reason);
  const target = apply({ ...empty, modelId: "fractional-target" },
    { type: "create_level", levelId: "level-1", name: "Target ground", elevationMm: 0 });
  const run = (saved: ModelState) => runScriptThroughCoreTools(saved, scaffoldSource(handoff.footprints),
    { ...options, values: { target_model: saved.modelId, target_revision: String(saved.revision) } });
  const landed = await run(target);
  expect(report(landed)).toMatchObject({ state: "staged" });
  const elementId = "campus-studio-slab", levelId = "campus-studio-l1";
  expect(landed.model.elements[elementId]).toMatchObject({ outline, thickness: 152.4 });
  expect(report(await run(landed.model))).toMatchObject({ state: "already_present" });

  const centered = apply(source, { type: "set_element_placement", elementId: "slab-l1-main",
    placement: { kind: "area", levelId: "L1", outline, offsetMm: 0, vertical: "center" } });
  expect(report(await runScriptThroughCoreTools(centered, example, options))).toMatchObject({ state: "refused", ids: ["slab-l1-main"] });
  const raised = apply(landed.model, { type: "set_element_placement", elementId,
    placement: { kind: "area", levelId, outline, offsetMm: 0, vertical: "bottom" } });
  const retry = await run(raised);
  expect(report(retry)).toMatchObject({ state: "refused", ids: [levelId, elementId] });
  expect(retry.applied).toBeNull();
  expect(retry.model).toEqual(raised);
}, 120_000);
