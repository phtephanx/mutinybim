/**
 * @jest-environment node
 * @mutinybim-bare-kernel
 */
import { asElementId, DEFAULT_SETTINGS, withUpgradePolicy, type ModelState } from "@permitzip/bim-kernel";
import { BUILTIN_PACK_SET } from "@permitzip/bim-kernel/packs";
import { DEFAULT_LINT_CONFIG, LintEngine, lintEdit, type RuleDef } from "@permitzip/bim-lint";
import { activePackSet, bindModelPacks, PackSet, unbindModelPacks, withModelPacks, withPackSet } from "@permitzip/bim-pack";
import { qty } from "@permitzip/bim-units";
import { CIVIL_PACK, CREATE_FEATURE_LINE, CREATE_FEATURE_LINE_COMMAND, gradingSurfaceRecord } from "@permitzip/bim-pack-civil";

const set = PackSet.create([CIVIL_PACK]);
const route = [{ x: 0, y: 0 }, { x: 600, y: 0 }];
const surfaceId = "drive";

function tin(z: (x: number) => number) {
  const points = [-45000, 10000].flatMap(x => [-5000, 5000].map(y => ({
    id: String(x) + "/" + y,
    easting: qty("length", x, "mm"), northing: qty("length", y, "mm"), elevation: qty("length", z(x), "mm"),
  })));
  return gradingSurfaceRecord(asElementId(surfaceId), {
    id: surfaceId, name: "Synthetic ramp", role: "proposed", linearUnit: "mm", sourceLinearUnit: "mm",
    points, faces: [{ a: 0, b: 2, c: 3 }, { a: 0, b: 3, c: 1 }],
  });
}

const terrainRule = "civil.swept_path_terrain";
const headlessOpts = { config: DEFAULT_LINT_CONFIG, ids: ["path"] };

function headlessRoute(modelId: string): ModelState {
  const start: ModelState = {
    modelId, revision: 0 as ModelState["revision"], connections: [], settings: DEFAULT_SETTINGS,
    elements: { drive: tin(x => x * 0.12) },
  };
  const created = withPackSet(set, () => withUpgradePolicy(() => true, () => CREATE_FEATURE_LINE_COMMAND.execute(start, {
    type: CREATE_FEATURE_LINE, id: "path", name: "SU-30", role: "swept_path", closed: false,
    sweptPathTerrain: { surfaceId, maxGradePct: 10 },
    vertices: route.map(p => ({ xMm: p.x, yMm: p.y })),
  }, {})));
  if (!created.ok) throw new Error(created.error.message);
  return created.model;
}

test("headless lint finds the same scoped grade error with Civil bound only to its model (#1562)", () => {
  const model = headlessRoute("headless-civil");
  expect(activePackSet()).toBe(BUILTIN_PACK_SET);
  bindModelPacks(model.modelId, set);
  try {
    const engine = new LintEngine();
    withModelPacks(model.modelId, () => engine.build(model));
    const scoped = withModelPacks(model.modelId, () => engine.check(headlessOpts));
    expect(scoped).toEqual([expect.objectContaining({
      rule: terrainRule, severity: "error", elementIds: ["drive", "path"], message: expect.stringContaining("grade_exceeded"),
    })]);
    expect(engine.check(headlessOpts)).toEqual(scoped);
    expect(engine.check({ config: DEFAULT_LINT_CONFIG })).toEqual(scoped);
    expect(engine.availability(DEFAULT_LINT_CONFIG)).toContainEqual(expect.objectContaining({ rule: terrainRule, available: true }));
    expect(activePackSet()).toBe(BUILTIN_PACK_SET);
  } finally {
    unbindModelPacks(model.modelId);
  }
});

test("bare incremental lint clears a surface-only grade edit and reports it when the grade returns", () => {
  const steep = headlessRoute("headless-edit");
  const revision = (n: number) => (steep.revision + n) as ModelState["revision"];
  const gentle = { ...steep, revision: revision(1), elements: { ...steep.elements, drive: tin(x => x * 0.06) } };
  const restored = { ...steep, revision: revision(2) };
  bindModelPacks(steep.modelId, set);
  try {
    const engine = new LintEngine();
    engine.build(steep);
    const finding = engine.check(headlessOpts).find(f => f.rule === terrainRule);
    expect(finding).toBeDefined();
    const edit = (before: ModelState, after: ModelState) =>
      lintEdit(engine, { before, after, changedIds: ["drive"], options: { config: DEFAULT_LINT_CONFIG }, budgetMs: 1000 });
    expect(edit(steep, gentle)).toMatchObject({ status: "ok", new: [], resolved: [finding!.id] });
    expect(engine.check(headlessOpts)).toEqual([]);
    expect(edit(gentle, restored)).toMatchObject({
      status: "ok", resolved: [], new: [expect.objectContaining({ rule: terrainRule, msg: expect.stringContaining("grade_exceeded") })],
    });
    expect(engine.check(headlessOpts)).toEqual([finding]);
  } finally {
    unbindModelPacks(steep.modelId);
  }
});

test("nested lint uses the other model's default scope and restores the outer scope, but honors explicit exclusions", () => {
  const civil = headlessRoute("nested-civil");
  // Retain identical stored inputs, but with no declared Civil scope on the second handle.
  const plain = { ...civil, modelId: "nested-unbound" };
  const plainEngine = new LintEngine();
  bindModelPacks(civil.modelId, set);
  try {
    plainEngine.build(plain);
    let runs = 0;
    const probe: RuleDef = {
      id: "test-scope", version: 1, pack: "coordination", title: "Fixture scope", severity: "info", scope: "element",
      kinds: ["civil.feature_line"],
      run: () => {
        runs++;
        expect(activePackSet()).toBe(set);
        expect(plainEngine.check(headlessOpts)).toEqual([]);
        expect(plainEngine.availability(DEFAULT_LINT_CONFIG).some(r => r.rule === terrainRule)).toBe(false);
        expect(() => plainEngine.check({ ...headlessOpts, onlyRules: [terrainRule] })).toThrow(/No lint rule/);
        expect(activePackSet()).toBe(set);
      },
    };
    const engine = new LintEngine([probe]);
    engine.build(civil);
    expect(engine.check(headlessOpts)).toEqual([]);
    expect(runs).toBe(1);
    expect(activePackSet()).toBe(BUILTIN_PACK_SET);
    const dynamic = new LintEngine();
    dynamic.build(civil);
    expect(dynamic.check(headlessOpts)).toHaveLength(1);
    withPackSet(BUILTIN_PACK_SET, () => {
      expect(dynamic.check(headlessOpts)).toEqual([]);
      expect(dynamic.availability(DEFAULT_LINT_CONFIG).some(r => r.rule === terrainRule)).toBe(false);
      expect(() => dynamic.check({ ...headlessOpts, onlyRules: [terrainRule] })).toThrow(/No lint rule/);
      expect(activePackSet()).toBe(BUILTIN_PACK_SET);
    });
    expect(plainEngine.check(headlessOpts)).toEqual([]);
    expect(dynamic.check(headlessOpts)).toHaveLength(1);
    expect(activePackSet()).toBe(BUILTIN_PACK_SET);
  } finally {
    unbindModelPacks(civil.modelId);
  }
});
