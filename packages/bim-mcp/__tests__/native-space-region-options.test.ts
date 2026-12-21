/** @jest-environment node */
import { resolve } from "node:path";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { DEFAULT_SETTINGS, asRevision, executeCommand, type Command, type ModelState } from "@permitzip/bim-kernel";
import { KIT_EXAMPLE_SOURCES, type SpaceRegionLayoutReport } from "@permitzip/bim-script";
import { runScriptThroughCoreTools, type CoreToolRun } from "../src/examples";
import { withSuiteRunner } from "../testing/local-runner";

const repoRoot = resolve(__dirname, "../../..");
const runner = withSuiteRunner(repoRoot);
const example = KIT_EXAMPLE_SOURCES["native-space-region-options"]!;
function run(model: ModelState, input?: Record<string, string>, apply = false, source = example) {
  const { carry, ...values } = input ?? {};
  const script = carry ? source.replace("const carry: SpaceRegionEditCarry | undefined = undefined;", `const carry: SpaceRegionEditCarry | undefined = ${carry};`) : source;
  return runScriptThroughCoreTools(model, script, { repoRoot, runner, values, apply, acceptReports: true });
}
function output(run: CoreToolRun): SpaceRegionLayoutReport {
  if (!run.ok) throw new Error(JSON.stringify({ stage: run.stage, checked: run.checked, preview: run.preview, applied: run.applied }));
  return (run.preview!.report as { value: SpaceRegionLayoutReport }[])[0]!.value;
}
function review(run: CoreToolRun): Extract<SpaceRegionLayoutReport, { inputDigest: string }> {
  const result = output(run);
  if (result.state === "refused") throw new Error(result.reason);
  return result;
}

test("Showcase returns stable options for the same normalized input and previews without writing", async () => {
  const model = createShowcaseDemoModel("native-region-showcase");
  const reviewed = await run(model);
  const a = review(reviewed);
  expect(reviewed.preview!.status).toBe("reported");
  expect(a).toMatchObject({ state: "reviewed", policy: "rectangular-anchors-v1", baseRevision: model.revision,
    inputDigest: expect.stringMatching(/^sha256:[0-9a-f]{64}$/), keptIds: ["sp-102"] });
  expect(a.options.length).toBeGreaterThan(1);
  const metric = example.replace("units.mm(x), y: units.mm(y)", "units.m(x / 1000), y: units.m(y / 1000)");
  expect(review(await run(model, undefined, false, metric))).toEqual(a);
  const selected = a.options[0]!;
  const staged = await run(model, { option_id: selected.id, input_digest: a.inputDigest });
  expect(review(staged)).toMatchObject({ state: "staged", selectedId: selected.id });
  expect(staged.preview!.status).toBe("previewed");
  expect(staged.model).toBe(model);
}, 120_000);

function commit(model: ModelState, command: Command): ModelState {
  const result = executeCommand(model, command);
  if (!result.ok) throw new Error(result.error.message);
  return { ...result.model, revision: asRevision(model.revision + 1) };
}
const rect = (x: number, y: number, w: number, h: number) =>
  [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];

test("a service workshop keeps its fixed room and untouched neighbors, and refuses stale or rejected choices", async () => {
  const empty: ModelState = { modelId: "region-service-workshop", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const level = commit(empty, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  const original = commit(level, { type: "create_space", spaces: [
    { spaceId: "sp-102", levelId: "L1", number: "01", name: "Fixed service bay", outline: rect(0, 0, 3000, 7000) },
    { spaceId: "sp-105", levelId: "L1", number: "02", name: "Test station", outline: rect(3000, 2000, 2000, 2000) },
    { spaceId: "sp-106", levelId: "L1", number: "03", name: "Unselected store", outline: rect(12000, 0, 2000, 2500) },
  ] });
  const source = example.replace("point(14200, 6200), max: point(17200, 8800)", "point(0, 0), max: point(10000, 7000)");
  const reviewed = review(await run(original, undefined, false, source));
  expect(reviewed.options).toHaveLength(6);
  expect(reviewed.rejected).toEqual(["x1-y1", "x1-y2", "x1-y3"].map((id) => ({ id, reason: expect.stringMatching(/overlap the bounds of sp-102/) })));
  const selected = reviewed.options.find(({ id }) => id === "x3-y3")!;
  const applied = await run(original, { option_id: selected.id, input_digest: reviewed.inputDigest }, true, source);
  expect(applied.applied).toMatchObject({ status: "saved" });
  expect(applied.model.elements["sp-105"]).toMatchObject({ kind: "space", name: "Test station", bounds: { kind: "outline", outline: rect(8000, 5000, 2000, 2000) } });
  expect(applied.model.elements["sp-102"]).toEqual(original.elements["sp-102"]);
  expect(applied.model.elements["sp-106"]).toEqual(original.elements["sp-106"]);
  expect(applied.model.connections).toEqual(original.connections);
  const stale = await run(applied.model, { option_id: selected.id, input_digest: reviewed.inputDigest }, true, source);
  expect(output(stale)).toMatchObject({ state: "refused", reason: expect.stringMatching(/Review the options again/) });
  expect(stale.model).toEqual(applied.model);
  const rejected = await run(original, { option_id: "x1-y1", input_digest: reviewed.inputDigest }, true, source);
  expect(output(rejected)).toMatchObject({ state: "refused", reason: expect.stringMatching(/not eligible/) });
  expect(rejected.model).toEqual(original);
}, 120_000);

test("a saved hand-moved held room is used by the next native layout and is never rewritten", async () => {
  const empty: ModelState = { modelId: "hand-edited-workshop", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const level = commit(empty, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  const original = commit(level, { type: "create_space", spaces: [
    { spaceId: "sp-102", levelId: "L1", number: "01", name: "Manual service bay", outline: rect(0, 0, 3000, 7000) },
    { spaceId: "sp-105", levelId: "L1", number: "02", name: "Proposed station", outline: rect(3000, 2000, 2000, 2000) },
    { spaceId: "sp-106", levelId: "L1", number: "03", name: "Unselected store", outline: rect(12000, 0, 2000, 2500) },
  ] });
  const source = example.replace("point(14200, 6200), max: point(17200, 8800)", "point(0, 0), max: point(10000, 7000)");
  const prior = review(await run(original, undefined, false, source));
  expect(prior.editBasis).toMatchObject({ modelId: original.modelId, revision: original.revision, held: [{ id: "sp-102" }] });
  expect(prior.rejected.map(({ id }) => id)).toContain("x1-y1");
  const handEdit = (model: ModelState, spaceId: string, outline: ReturnType<typeof rect>): ModelState => commit(model, {
    type: "redraw_spaces_in_region", modelId: model.modelId, baseRevision: model.revision, levelId: "L1",
    region: { min: { x: 0, y: 0 }, max: { x: 10000, y: 7000 } }, keepSpaceIds: [], spaces: [{ spaceId, outline }],
  });
  const manual = handEdit(original, "sp-102", rect(7000, 0, 3000, 7000));
  const spec = { prior: prior.editBasis, reviewedRevision: manual.revision, adoptHeldSpaceIds: ["sp-102"] };
  const carry = JSON.stringify(spec);
  const next = review(await run(manual, { carry }, false, source));
  expect(next.carried).toEqual({ adoptedSpaceIds: ["sp-102"], fromRevision: original.revision, toRevision: manual.revision });
  expect(next.options.map(({ id }) => id)).toContain("x1-y1");
  expect(next.rejected.map(({ id }) => id)).toContain("x3-y1");
  const wrongDigest = await run(manual, { option_id: "x1-y1", input_digest: next.inputDigest }, true, source);
  expect(output(wrongDigest)).toMatchObject({ state: "refused", reason: expect.stringMatching(/inputs changed/) });
  expect(wrongDigest.model).toEqual(manual);
  const applied = await run(manual, { carry, option_id: "x1-y1", input_digest: next.inputDigest }, true, source);
  expect(applied.applied).toMatchObject({ status: "saved" });
  expect(applied.model.elements["sp-105"]).toMatchObject({ bounds: { kind: "outline", outline: rect(0, 0, 2000, 2000) } });
  for (const id of ["L1", "sp-102", "sp-106"]) expect(applied.model.elements[id]).toEqual(manual.elements[id]);
  expect(applied.model.connections).toEqual(manual.connections);
  const declined = await run(manual, { carry: JSON.stringify({ ...spec, adoptHeldSpaceIds: [] }) }, true, source);
  expect(output(declined)).toMatchObject({ state: "refused", elementIds: ["sp-102"], reason: expect.stringMatching(/Select exactly/) });
  expect(declined.model).toEqual(manual);
  const moved = handEdit(manual, "sp-105", rect(5000, 1000, 2000, 2000));
  const conflict = await run(moved, { carry: JSON.stringify({ ...spec, reviewedRevision: moved.revision }) }, true, source);
  expect(output(conflict)).toMatchObject({ state: "refused", elementIds: ["sp-105"], reason: expect.stringMatching(/edited by hand/) });
  expect(conflict.model).toEqual(moved);
  const stale = await run(moved, { carry }, true, source);
  expect(output(stale)).toMatchObject({ state: "refused", reason: expect.stringMatching(/reviewed revision/) });
  const other = await run({ ...manual, modelId: "another-workshop" }, { carry }, true, source);
  expect(output(other)).toMatchObject({ state: "refused", reason: expect.stringMatching(/saved model/) });
}, 120_000);

async function savedBayMove(modelId: string, heldId: string) {
  const empty: ModelState = { modelId, revision: asRevision(0), elements: {}, connections: [],
    settings: { ...DEFAULT_SETTINGS, unitSystem: "imperial" } };
  const level = commit(empty, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  const before = commit(level, { type: "create_space", spaces: [
    { spaceId: heldId, levelId: "L1", number: "01", name: "Service bay", outline: rect(0, 0, 3000, 7000) },
    { spaceId: "sp-105", levelId: "L1", number: "02", name: "Station", outline: rect(3000, 2000, 2000, 2000) },
  ] });
  const source = example.replace(/sp-102/g, heldId)
    .replace("point(14200, 6200), max: point(17200, 8800)", "point(0, 0), max: point(10000, 7000)");
  const prior = review(await run(before, undefined, false, source)).editBasis;
  if (!prior) throw new Error("Expected a saved basis before the bay move.");
  const after = commit(before, { type: "edit_space", spaceId: heldId, outline: rect(7000, 0, 3000, 7000) });
  return { after, source, spec: { prior, reviewedRevision: after.revision, adoptHeldSpaceIds: [heldId] } };
}

test("carry accepts a saved basis with 200-character model and held space IDs", async () => {
  const modelId = "m".repeat(200);
  const heldId = "h".repeat(200);
  const { after, source, spec } = await savedBayMove(modelId, heldId);
  expect(spec.prior).toMatchObject({ modelId, held: [{ id: heldId }] });
  const next = review(await run(after, { carry: JSON.stringify(spec) }, false, source));
  expect(next.carried?.adoptedSpaceIds).toEqual([heldId]);
  expect(next.options.map(({ id }) => id)).toContain("x1-y1");
  const oversized = { ...spec, adoptHeldSpaceIds: [heldId + "x"] };
  expect(output(await run(after, { carry: JSON.stringify(oversized) }, false, source)))
    .toMatchObject({ state: "refused", reason: expect.stringMatching(/basis is invalid/) });
}, 120_000);

test("a settings-only edit prevents saved basis and carry while a no-op still allows both", async () => {
  const { after, source, spec } = await savedBayMove("settings-workshop", "sp-102");
  const carry = JSON.stringify(spec);
  const withUnits = (units: string) => source.replace("const placement =", `building.setUnitSystem(ctx, "${units}"); const placement =`);
  const same = review(await run(after, { carry }, false, withUnits("imperial")));
  expect(same.editBasis?.revision).toBe(after.revision);
  expect(same.carried?.adoptedSpaceIds).toEqual(["sp-102"]);
  const edited = withUnits("metric");
  const working = await run(after, undefined, false, edited);
  expect(working.preview?.status).toBe("previewed");
  expect(review(working).editBasis).toBeUndefined();
  const refused = await run(after, { carry }, false, edited);
  expect(output(refused)).toMatchObject({ state: "refused", reason: expect.stringMatching(/only from the saved model/) });
  expect(refused.model).toBe(after);
}, 120_000);
