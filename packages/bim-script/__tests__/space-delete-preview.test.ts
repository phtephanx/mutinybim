/** @jest-environment node */
import { DEFAULT_SETTINGS, asElementId, executeCommand, withUpgradePolicy, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { serverProtocol } from "@permitzip/bim-sync";
import { building, checkScriptOutput, defineScript, jsonBytes, runScript, sliceModel, units, type ScriptDefinition, type SpaceDeletePreview } from "../src";

const features = serverProtocol().features;
const execute = (model: ModelState, script: ScriptDefinition) =>
  runScript(script, { slice: sliceModel(model, script.manifest.reads, [], features), values: {}, scriptHash: "sample" });
const at = (x: number, y: number) => ({ x: units.m(x), y: units.m(y) });
const rect = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];

async function seed(): Promise<ModelState> {
  const empty: ModelState = { modelId: "space-delete", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const script = defineScript({
    kind: "layout",
    reads: { levels: true },
    parameters: {},
    run(ctx) {
      const level = building.level(ctx, { id: "lower", name: "Lower", elevation: units.m(0) });
      building.walls(ctx, { level, points: rect(0, 0, 6, 4), closed: true, height: units.m(3), thickness: units.mm(200) });
      const studio = building.spaceInWalls(ctx, { id: "studio", level, inside: at(2, 2), name: "Studio", number: "101" });
      const loaded = building.space(ctx, { id: "loaded", level, name: "Work room", number: "102", outline: rect(8, 0, 12, 4) });
      building.room(ctx, { id: "architect-room", level, name: "Drawn room", number: "201", outline: rect(14, 0, 18, 4) });
      ctx.edit({ type: "split_space", spaceId: studio, line: { start: { x: 3000, y: -200 }, end: { x: 3000, y: 4200 } } });
      building.ceiling(ctx, { id: "ceiling", level, space: studio, outline: rect(0.25, 0.25, 5.75, 3.75), height: units.m(2.7) });
      ctx.edit({ type: "create_zone", zoneId: "zone", purpose: "thermal", name: "Work areas", spaceIds: [studio, loaded] });
      ctx.edit({ type: "create_load", loads: [{ id: "test-load", anchor: { kind: "space", id: loaded }, values: { va: 200 } }] });
    },
  });
  let built: ModelState | undefined;
  const checked = checkScriptOutput(empty, await execute(empty, script), { features, pictures: false, onAfterEdits(model) { built = model; } });
  if (!checked.ok || !built) throw new Error("The space deletion fixture did not build.");
  return built;
}

async function run(model: ModelState, spaceId: string, ids = Object.keys(model.elements)): Promise<SpaceDeletePreview> {
  const script = defineScript({
    kind: "layout",
    reads: { ids },
    parameters: {},
    run(ctx) { ctx.report("Space delete preview", building.previewSpaceDelete(ctx, spaceId)); },
  });
  const before = JSON.stringify(model);
  const output = await execute(model, script);
  if (output.kind !== "edits") throw new Error("Expected an edit-capable script's reports.");
  expect(output.batches).toEqual([]);
  expect(JSON.stringify(model)).toBe(before);
  const result = output.report?.[0]?.value;
  if (!result) throw new Error("No space delete preview.");
  return result as SpaceDeletePreview;
}

let model: ModelState;
beforeAll(async () => { model = await seed(); });

it("rehearses the exact changes and names direct references the native command would leave behind", async () => {
  expect(await run(model, " studio ")).toMatchObject({ status: "not_checked" });
  const preview = await run(model, "studio");
  expect(preview).toMatchObject({
    status: "would_delete", scope: "native_delete_spaces", spaceId: "studio",
    wouldRemove: { total: 1, ids: ["studio"] },
    references: {
      total: 5, byEffect: { would_leave_reference: 4, would_remove_reference: 1 },
      shown: [
        { id: "studio-A", relationship: "child_space", effect: "would_leave_reference" },
        { id: "studio-B", relationship: "child_space", effect: "would_leave_reference" },
        { id: "ceiling", relationship: "hosted_ceiling", effect: "would_leave_reference" },
        { id: "studio:line", relationship: "separation_line", effect: "would_leave_reference" },
        { id: "zone", relationship: "zone_membership", effect: "would_remove_reference" },
      ],
    },
  });
  const actual = withUpgradePolicy((feature) => features.includes(feature), () => executeCommand(model, { type: "delete_spaces", spaceIds: ["studio"] }));
  if (!actual.ok || preview.status !== "would_delete") throw new Error("No comparable native command result.");
  expect(preview.wouldChange.ids).toEqual([...actual.changedIds].sort());
  expect(preview.wouldChange.ids).toContain("zone");
  expect(actual.model.elements.studio).toBeUndefined();
  expect(actual.model.elements.ceiling).toMatchObject({ spaceId: "studio" });
  expect(actual.model.elements["studio-A"]).toMatchObject({ parentId: "studio" });
  expect(model.elements.studio).toBeDefined();
});

it("keeps an anchored load as the authoritative refusal, not an automatically deleted dependent", async () => {
  expect(await run(model, "loaded")).toMatchObject({
    status: "refused", refusal: { code: "in_use", implicated: { total: 1, ids: ["test-load"] } },
    wouldChange: { total: 0, ids: [] }, wouldRemove: { total: 0, ids: [] },
    references: { total: 2, byEffect: { blocks_delete: 1, unchanged_on_refusal: 1 }, shown: [
      { id: "test-load", relationship: "load_anchor", effect: "blocks_delete" },
      { id: "zone", relationship: "zone_membership", effect: "unchanged_on_refusal" },
    ] },
  });
});

it("does not claim zero impact with a partial read and does not treat an architect's room as a model space", async () => {
  expect(await run(model, "studio", ["studio"])).toMatchObject({ status: "not_checked", reason: expect.stringContaining("complete") });
  expect(await run(model, "architect-room")).toMatchObject({ status: "refused", refusal: { code: "wrong_kind" }, wouldRemove: { total: 0 } });
  expect(await run(model, "missing")).toMatchObject({ status: "refused", refusal: { code: "element_not_found" }, wouldRemove: { total: 0 } });
});

it("keeps full counts when long IDs make the details too large to report", async () => {
  const load = model.elements["test-load"];
  if (load?.kind !== "load_point") throw new Error("No load fixture.");
  const extra = Array.from({ length: 40 }, (_, i) => {
    const id = asElementId(`load-${i}-${"😀".repeat(90)}`);
    return [id, { ...load, id }] as const;
  });
  const many: ModelState = { ...model, elements: { ...model.elements, ...Object.fromEntries(extra) } };
  const report = await run(many, "loaded");
  expect(report).toMatchObject({
    status: "refused", refusal: { implicated: { total: 41 } }, references: { total: 42, byEffect: { blocks_delete: 41 } },
  });
  if (report.status !== "refused" || !report.refusal) throw new Error("No refusal.");
  expect(report.refusal.implicated.ids.length).toBeLessThan(41);
  expect(report.references.shown.length).toBeLessThan(42);
  expect(jsonBytes([{ label: "Space delete preview", value: report }])).toBeLessThan(16 * 1024);
});
