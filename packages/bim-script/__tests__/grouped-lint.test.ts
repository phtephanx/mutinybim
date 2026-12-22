/** @jest-environment node */
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import type { RuleDef } from "@permitzip/bim-lint";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { building, checkScriptOutput, checks, defineScript, evaluateClashes, evaluateClashReport, jsonBytes, routes, runScript, sliceModel, units, type GroupedLintOptions, type GroupedLintReport, type ScriptDefinition } from "../src";
import { evaluateGroupedLint } from "../src/grouped-lint";

const execute = (model: ModelState, script: ScriptDefinition) =>
  runScript(script, { slice: sliceModel(model, script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sample" });

async function seed(): Promise<ModelState> {
  const empty: ModelState = { modelId: "lint", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const script = defineScript({
    kind: "route",
    reads: { levels: true },
    parameters: {},
    run(ctx) {
      const ft = units.ft;
      const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });
      for (const [label, height] of [["Ground", 0], ["Upper", 15]] as const) {
        const level = building.level(ctx, { name: label, elevation: ft(height) });
        const size = routes.rect(units.in(20), units.in(12));
        routes.along(ctx, { level, domain: "duct", size, system: { id: `supply-${label}`, kind: "supply_air" }, height: ft(9), points: [at(2, 10), at(28, 10)] });
        routes.along(ctx, { level, domain: "duct", size, system: { id: `return-${label}`, kind: "return_air" }, height: ft(9), points: [at(15, 2), at(15, 18)] });
      }
    },
  });
  let built: ModelState | undefined;
  const checked = checkScriptOutput(empty, await execute(empty, script), { features: SERVER_FEATURES, pictures: false, onAfterEdits(model) { built = model; } });
  if (!checked.ok || !built) throw new Error("The lint fixture did not build.");
  return built;
}

async function run(model: ModelState, ids: string[], options: GroupedLintOptions): Promise<GroupedLintReport> {
  const script = defineScript({
    kind: "layout",
    reads: { ids },
    parameters: {},
    run(ctx) { ctx.report("Grouped lint findings", checks.groupedClashReport(ctx, options)); },
  });
  const output = await execute(model, script);
  if (output.kind !== "edits") throw new Error("Expected an edit-capable script's reports.");
  expect(output.batches).toEqual([]);
  const result = output.report?.[0]?.value;
  if (!result) throw new Error("No grouped lint report.");
  return result as GroupedLintReport;
}

let model: ModelState;
beforeAll(async () => { model = await seed(); });

it("groups the same actual lint instances by rule and level without changing severity or findings", async () => {
  const result = await run(model, Object.keys(model.elements), { ruleset: "default" });
  const instances = evaluateClashes(model, { ruleset: "default" });
  expect(result).toMatchObject({ modelCoverage: "complete_native_model", linkedModels: "excluded", total: instances.length, omittedFindings: 0, omittedGroups: 0 });
  expect(result.groups.filter((g) => g.rule === "clash-hard").sort((a, b) => a.level.localeCompare(b.level))).toMatchObject([
    { count: 1, bySeverity: { error: 1 }, level: "Ground" },
    { count: 1, bySeverity: { error: 1 }, level: "Upper" },
  ]);
  expect(result.groups.reduce((n, g) => n + g.count, 0)).toBe(instances.length);
  for (const g of result.groups) {
    const raw = instances.filter((f) => f.rule === g.rule && f.at.level === g.level);
    expect(g.count).toBe(raw.length);
    expect(g.bySeverity).toEqual({
      error: raw.filter((f) => f.severity === "error").length,
      warning: raw.filter((f) => f.severity === "warning").length,
      info: raw.filter((f) => f.severity === "info").length,
    });
    expect(g.sample?.id).toBe(raw[0]?.id);
  }
});

it("reports a stored rule as disabled until the project restores it, even with targets", async () => {
  const script = defineScript({
    kind: "layout", reads: { all: true }, parameters: {},
    run(ctx) {
      const report = (label: string) => {
        const result = checks.groupedClashReport(ctx);
        ctx.report(label, {
          coverage: result.coverage.rules.find((r) => r.rule === "clash-hard"),
          findings: result.groups.filter((g) => g.rule === "clash-hard").length,
        });
      };
      checks.configureRules(ctx, { layer: "firm", rules: { "clash-hard": { enabled: false } } });
      report("Firm disabled");
      checks.configureRules(ctx, { layer: "project", rules: { "clash-hard": { enabled: true } } });
      report("Project restored");
    },
  });
  const output = await execute(model, script);
  if (output.kind !== "edits") throw new Error("Expected settings edits.");
  expect(output.report).toMatchObject([
    { value: { coverage: { status: "skipped", reason: "disabled" }, findings: 0 } },
    { value: { coverage: { status: "checked", subjects: 4 }, findings: 2 } },
  ]);
});

it("distinguishes actual invocations from skipped and unavailable rules", async () => {
  const result = await run(model, Object.keys(model.elements), { skipRules: ["clash-hard"] });
  expect(result.groups.some((g) => g.rule === "clash-hard")).toBe(false);
  const check = (rule: string) => result.coverage.rules.find((r) => r.rule === rule);
  expect(check("clash-hard")).toMatchObject({ status: "skipped", reason: "disabled" });
  expect(check("clash-soft")).toMatchObject({ status: "checked", subjects: 4 });
  expect(result.coverage.rules.some((r) => r.status === "skipped" && r.reason === "outside_ruleset")).toBe(true);
  expect(result.coverage.rules.some((r) => r.status === "skipped" && r.reason === "no_targets")).toBe(true);
  expect(result.coverage.unsupported).toBeGreaterThan(0);
  expect(result.coverage.rules.some((r) => r.status === "unsupported" && r.reason.includes("ceiling"))).toBe(true);
  expect(result.coverage.checked + result.coverage.skipped + result.coverage.unsupported)
    .toBe(result.coverage.rules.length + result.coverage.omittedRules);
});

it("never labels an incomplete script slice a complete model", async () => {
  const selected = Object.values(model.elements).find((el) => el.kind === "run_segment")?.id;
  if (!selected) throw new Error("No run fixture.");
  const result = await run(model, [selected], {});
  expect(result.modelCoverage).toBe("script_slice_only");
  expect(result.linkedModels).toBe("excluded");
  expect(result.groups.some((g) => g.rule === "clash-hard")).toBe(false);
});

it("keeps exact counts when detailed groups and rule evidence do not fit", () => {
  const rules: RuleDef[] = Array.from({ length: 60 }, (_, i) => ({
    id: `group-${i}`, version: 1, pack: "coordination", scope: "element", kinds: ["run_segment"],
    title: "Test", severity: "warning",
    run(ctx, el) {
      ctx.emit({ rule: `group-${i}`, severity: "warning", elementIds: [el.id], at: { level: ctx.levelNameOf(el), x_ft: 0, y_ft: 0, z_ft: 0 }, message: "Warning".repeat(12) });
    },
  }));
  rules.push({
    id: "unsupported-long-reason", version: 1, pack: "coordination", scope: "element", title: "Not available", severity: "info",
    available: () => "😀".repeat(5000), run() { throw new Error("Unavailable rule ran."); },
  });
  const report = evaluateGroupedLint(model, {}, true, rules);
  expect(report.total).toBe(240);
  expect(report.groups.length).toBeLessThan(120);
  expect(report.groups.length + report.omittedGroups).toBe(120);
  expect(report.omittedFindings + report.groups.reduce((sum, group) => sum + group.count, 0)).toBe(240);
  expect(report.coverage).toMatchObject({ checked: 60, unsupported: 1, skipped: 0 });
  expect(report.coverage.rules.length + report.coverage.omittedRules).toBe(61);
  expect(jsonBytes([{ label: "Grouped lint findings", value: report }])).toBeLessThan(16 * 1024);
});

describe("a document check that crashes (#1465)", () => {
  const doc = { version: 0, authoredRev: {}, partition: { level: "project", zone: "documents", discipline: "mechanical" } };
  const schedule = (id: string, props: object) => ({ ...doc, id, kind: "view", name: id, viewType: "schedule", cropMin: { x: 0, y: 0 }, cropMax: { x: 1, y: 1 }, props: { schedule: props } });
  const placed = (viewId: string, x: number) => ({ ...doc, id: `vp-${viewId}`, kind: "viewport", sheetId: "s-1", viewId, center: { x, y: 150 }, size: { x: 100, y: 100 }, scale: 48 });
  const RULE = "empty-schedule-on-sheet";
  const withSchedules = (...ids: ("empty" | "broken")[]): ModelState => {
    const records = [
      { ...doc, id: "s-1", kind: "sheet", number: "M-601", title: "Schedules", viewIds: [], props: {} },
      ...ids.flatMap((id, i) => [schedule(id, id === "empty" ? { category: "plumbing_fixture", columns: [{ field: "mark" }] } : { category: "plumbing_fixture" }), placed(id, 150 + i * 200)]),
    ];
    return { ...model, elements: { ...model.elements, ...Object.fromEntries(records.map((r) => [r.id, r])) } } as ModelState;
  };
  let logged: jest.SpyInstance;
  beforeEach(() => { logged = jest.spyOn(console, "error").mockImplementation(() => undefined); });
  afterEach(() => logged.mockRestore());

  it("is counted apart from the real findings of its rule, and not as something checked", () => {
    const report = evaluateGroupedLint(withSchedules("empty", "broken"), { ruleset: "documents" }, true);
    expect(report.groups.filter((g) => g.rule === RULE)).toEqual([
      expect.objectContaining({ count: 1, sample: expect.objectContaining({ elements: ["broken"], message: expect.stringMatching(/^Schedule broken not checked for rows\. The check failed/) }) }),
      expect.objectContaining({ count: 1, sample: expect.objectContaining({ elements: ["empty"], message: expect.stringMatching(/with no rows/) }) }),
    ]);
    expect(report.coverage.rules.find((r) => r.rule === RULE)).toEqual({ rule: RULE, status: "checked", subjects: 1 });

    const only = evaluateGroupedLint(withSchedules("broken"), { ruleset: "documents" }, true);
    expect(only.coverage.rules.find((r) => r.rule === RULE)).toEqual({ rule: RULE, status: "unsupported", reason: "The check failed on everything it read" });
  });

  it("does not count plans, unplaced schedules or forms as successful row checks", () => {
    const base = withSchedules("broken");
    const unrelated = [
      { ...schedule("plan", {}), viewType: "floor_plan", props: {} },
      schedule("unplaced", { category: "plumbing_fixture", columns: [{ field: "mark" }] }),
      { ...schedule("form", {}), props: { scheduleV2: { presentation: { kind: "form" } } } },
      placed("form", 350),
    ];
    const mixed = { ...base, elements: { ...base.elements, ...Object.fromEntries(unrelated.map((r) => [r.id, r])) } } as ModelState;
    const report = evaluateGroupedLint(mixed, { ruleset: "documents" }, true);
    expect(report.coverage.rules.find((r) => r.rule === RULE)).toMatchObject({ status: "unsupported" });
    expect(report.groups.filter((g) => g.rule === RULE)).toMatchObject([{ count: 1, sample: { elements: ["broken"] } }]);
  });

  it("is named in the warning of a clash report that lists no findings", () => {
    const options = { onlyRules: [RULE], detail: "summary" } as const;
    expect(evaluateClashReport(withSchedules("empty", "broken"), options)).toMatchObject({ total: 2, shown: 0, warning: expect.stringMatching(/^Schedule broken not checked for rows\. The check failed: .+\.$/) });
    expect(evaluateClashReport(withSchedules("empty"), options).warning).toBeUndefined();
  });
});
