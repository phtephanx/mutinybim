/** @jest-environment node */
import { DEFAULT_SETTINGS, planCommit, takeoffRimFit, withUpgradePolicy, type Command, type ModelState, type RunSize } from "@permitzip/bim-kernel";
import { lintEdit, activeLintRules, DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";

const inch = 25.4;
const round = (diameter: number): RunSize => ({ shape: "round", diameter: diameter * inch });
function fixture(size: RunSize, neck = 7, family = "duct.tap.conical", topOffset?: number) {
  const system = { id: "sys", name: "Air", kind: "exhaust_air" as const };
  let m: ModelState = { modelId: "fit", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const add = (command: Command) => {
    const d = withUpgradePolicy(() => true, () => planCommit(m, [], { idempotencyKey: "fit-" + m.revision, baseRevision: m.revision, actor: { id: "a", name: "A", kind: "human" }, command }, () => "2026-12-18T00:00:00Z"));
    if (!d.ok) throw Error(d.error.message);
    m = d.model;
  };
  add({ type: "create_level", levelId: "L1", name: "One", elevationMm: 0 });
  const run = { type: "route_run", levelId: "L1", domain: "duct", elevationMm: 3000, system } as const;
  add({ ...run, idPrefix: "main", size, points: [{ x: 0, y: 0 }, { x: 5000, y: 0 }] });
  if (topOffset !== undefined) {
    add({ ...run, idPrefix: "tap", elevationMm: 4500, size: round(neck),
      from: { kind: "run_branch", segmentId: "main-s1", face: "top", t: topOffset },
      points: [{ x: 2500, y: topOffset }, { x: 2500, y: 2000 }] });
  } else add({ ...run, idPrefix: "tap", size: round(neck), from: { kind: "run_branch", segmentId: "main-s1" }, points: [{ x: 2500, y: 0 }, { x: 2500, y: 2000 }] });
  if (family !== "duct.tap.conical") add({ type: "swap_fitting", fittingId: "tap-f1", family });
  return m;
}
function lint(m: ModelState) {
  const engine = new LintEngine(activeLintRules().filter(r => r.id === "duct-tap-overhang"));
  engine.build(m);
  return engine.check({ config: DEFAULT_LINT_CONFIG }).filter(f => f.rule === "duct-tap-overhang");
}

it("reports a 9 in rim on an 8 in main even though the 7 in neck fits", () => {
  expect(lint(fixture(round(8)))).toEqual([expect.objectContaining({
    severity: "error", elementIds: ["main-s1", "tap-f1"], message: expect.stringMatching(/9".*8"/),
  })]);
});
it("compares the side opening with the height, including on flat oval", () => {
  for (const shape of ["rect", "oval"] as const) {
    expect(lint(fixture({ shape, width: 16 * inch, height: 8 * inch }))).toHaveLength(1);
    expect(lint(fixture({ shape, width: 16 * inch, height: 12 * inch }))).toEqual([]);
  }
});
it("leaves exact fits, smaller rims and a swapped straight collar clear", () => {
  expect(lint(fixture(round(9)))).toEqual([]);
  expect(lint(fixture(round(10)))).toEqual([]);
  expect(lint(fixture(round(8), 7, "duct.tap.straight"))).toEqual([]);
});
it("keeps incompatible family refusals and excludes other domains", () => {
  expect(() => fixture(round(8), 7, "duct.elbow.gored")).toThrow(/elbow|tap/i);
  const m = fixture(round(8));
  const tap = m.elements["tap-f1"];
  if (tap?.kind !== "run_fitting") throw Error("missing test fitting");
  expect(lint({ ...m, elements: { ...m.elements, [tap.id]: { ...tap, domain: "pipe" } } })).toEqual([]);
});

it("includes the flare and the transverse offset on a top takeoff", () => {
  const host: RunSize = { shape: "rect", width: 12 * inch, height: 8 * inch };
  const m = fixture(host, 8, "duct.tap.conical", 1.5 * inch);
  const f = Object.values(m.elements).find(e => e.kind === "run_fitting" && e.host);
  if (f?.kind !== "run_fitting") throw Error("missing top takeoff");
  expect(takeoffRimFit(m.elements, f)?.marginMm).toBeCloseTo(-12.7);
  expect(lint(m)).toHaveLength(1);
  expect(lint(fixture(host, 8, "duct.tap.conical", inch))).toEqual([]);
});

it.each([
  ["duct.tap.conical", 9, 11],
  ["duct.tap.bellmouth", 8, 12],
] as const)("clears a cached %s rim error on host enlargement and restores it on shrink", (family, neck, rim) => {
  let model = fixture(round(10), neck, family);
  const tap = model.elements["tap-f1"];
  if (tap?.kind !== "run_fitting") throw Error("missing test fitting");
  const fit = takeoffRimFit(model.elements, tap);
  expect(fit?.rimMm).toBeCloseTo(rim * inch);
  expect(fit?.marginMm).toBeCloseTo((10 - rim) * inch / 2);
  const engine = new LintEngine(activeLintRules().filter(r => r.id === "duct-tap-overhang"));
  engine.build(model);
  expect(lint(model)).toHaveLength(1);
  for (const diameter of [rim, 10]) {
    const before = model;
    const command: Command = { type: "resize_stretch", idPrefix: "resize-" + diameter, segmentIds: ["main-s1"], size: round(diameter) };
    const result = withUpgradePolicy(() => true, () => planCommit(before, [], {
      idempotencyKey: "resize-" + diameter, baseRevision: before.revision, actor: { id: "a", name: "A", kind: "human" }, command,
    }));
    if (!result.ok) throw Error(result.error.message);
    model = result.model;
    const changedIds = result.changeset.elements.map(e => e.id);
    const delta = lintEdit(engine, { before, after: model, changedIds, options: { config: DEFAULT_LINT_CONFIG }, budgetMs: 10_000 });
    expect(delta.status).toBe("ok");
    if (diameter === rim) expect(delta.resolved).toEqual(["duct-tap-overhang:main-s1|tap-f1"]);
    else expect(delta.new).toContainEqual(expect.objectContaining({ rule: "duct-tap-overhang", ids: ["main-s1", "tap-f1"] }));
    expect(lint(model)).toHaveLength(diameter === rim ? 0 : 1);
  }
});

it("requires the host and system defaults before reporting a named rim check", () => {
  const model = fixture(round(8));
  const rule = activeLintRules().find(r => r.id === "duct-tap-overhang");
  const check = (omit?: string) => rule?.partialModelReadIssue?.(model, { holdsAll: kind => kind !== omit });
  for (const kind of ["run_fitting", "run_segment", "mep_system", "level"]) {
    expect(check(kind)).toContain(kind);
  }
  expect(check()).toBeNull();
});
