/** @jest-environment node */
import { asElementId, asRevision, DEFAULT_SETTINGS, planCommit, type Command, type ModelState } from "@permitzip/bim-kernel";
import { approvalPlanEvidence, buildScriptApprovalPlan } from "../src/approval-plan";

function commit(model: ModelState, command: Command): ModelState {
  const result = planCommit(model, [], {
    idempotencyKey: `plan-${model.revision}`, baseRevision: model.revision,
    actor: { kind: "human", id: "reviewer", name: "Reviewer" }, command,
  }, () => "2026-01-01T00:00:00.000Z");
  if (!result.ok) throw new Error(result.error.message);
  return result.model;
}

function fixture() {
  const before = commit({ modelId: "review", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS },
    { type: "create_level", levelId: "level", name: "Ground", elevationMm: 0 });
  const route = (y: number) => commit(before, {
    type: "route_run", idPrefix: "drop", levelId: "level", domain: "pipe",
    system: { id: "water", kind: "domestic_cold_water", name: "Cold water" },
    size: { shape: "pipe", material: "copper", nominalMm: 25.4 },
    elevationMm: 2700, points: [{ x: 0, y }, { x: 3000, y }, { x: 3000, y, elevationMm: 900 }],
  });
  return { before, route };
}

test("a route-only proposal pictures the connected straight, drop and elbow, excluding the system record", () => {
  const { before, route } = fixture();
  const after = route(0);
  const runs = Object.values(after.elements).filter(e => e.kind === "run_segment" || e.kind === "run_fitting");
  expect(runs.map(e => e.kind).sort()).toEqual(["run_fitting", "run_segment", "run_segment"]);
  expect(buildScriptApprovalPlan(before, after, ["water"])).toBeUndefined();
  const plan = buildScriptApprovalPlan(before, after, ["water", ...runs.map(e => e.id)]);
  expect(plan).toMatchObject({ omitted: 1, panels: [{ level: "Ground", before: "", unchanged: "", after: expect.stringMatching(/^M/) }] });
  expect(approvalPlanEvidence({ format: "script-plan/v1", baseRevision: before.revision, plan })?.plan).toEqual(plan);
  for (const run of runs) {
    const panel = buildScriptApprovalPlan(before, after, [run.id])?.panels[0];
    expect(panel?.after).toMatch(/^M/);
    if (run.kind === "run_segment" && run.start.x === run.end.x) {
      expect(panel?.worldBasis?.centerXmm).toBe(3000);
      // A one-inch copper tube has an outside diameter of 1 1/8 in.
      expect((panel?.worldBasis?.mmPerUnit ?? 0) * 320).toBeCloseTo(28.575, 1);
    }
  }
});

test("a relocated pipe uses one transform for both layers, with the same outline shown only once", () => {
  const { route } = fixture();
  const old = route(0), moved = route(1000);
  const id = "drop-s1";
  const overlay = buildScriptApprovalPlan(old, moved, [id])?.panels[0];
  expect(overlay?.worldBasis?.centerYmm).toBeCloseTo(500);
  expect(overlay?.before).toMatch(/^M/);
  expect(overlay?.after).toMatch(/^M/);
  expect(overlay?.after).not.toBe(overlay?.before);
  expect(overlay?.unchanged).toBe("");
  expect(buildScriptApprovalPlan(old, old, [id])?.panels[0]).toMatchObject({ before: "", after: "", unchanged: expect.stringMatching(/^M/) });
});

test("an oversized side omits the whole change without inventing a deletion", () => {
  const { route } = fixture();
  const old = route(0);
  const run = old.elements["drop-s1"];
  if (run?.kind !== "run_segment") throw new Error("Missing straight");
  const next = { ...old, elements: { ...old.elements, [run.id]: { ...run, branches: Array.from({ length: 385 }, (_, i) => asElementId(`branch-${i}`)) } } };
  expect(buildScriptApprovalPlan(old, next, [run.id, "drop-s2"])).toMatchObject({
    omitted: 1, panels: [{ before: "", after: "", unchanged: expect.stringMatching(/^M/) }],
  });
});

test("the same renderer shows the two sides and ends of a rectangular duct", () => {
  const { before } = fixture();
  const after = commit(before, {
    type: "route_run", idPrefix: "air", levelId: "level", domain: "duct",
    system: { id: "supply", kind: "supply_air", name: "Supply" },
    size: { shape: "rect", width: 500, height: 300 },
    elevationMm: 2700, points: [{ x: 0, y: 0 }, { x: 3000, y: 0 }],
  });
  const panel = buildScriptApprovalPlan(before, after, ["air-s1"])?.panels[0];
  expect(panel?.after.match(/M/g)).toHaveLength(4);
  expect(panel?.after).toContain("M20.00 130.00L620.00 130.00");
});

test.each(["rect", "oval"] as const)("a connected %s drop retains its own profile when reviewed alone", (shape) => {
  const { before } = fixture();
  const after = commit(before, {
    type: "route_run", idPrefix: "air", levelId: "level", domain: "duct",
    system: { id: "supply", kind: "supply_air", name: "Supply" },
    size: { shape, width: 500, height: 300 },
    elevationMm: 2700, points: [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 0, elevationMm: 900 }],
  });
  const drop = Object.values(after.elements).find((el) => el.kind === "run_segment" && el.start.z !== el.end.z);
  if (!drop) throw new Error("missing drop");
  const panel = buildScriptApprovalPlan(before, after, [drop.id])?.panels[0];
  expect(panel?.worldBasis?.centerXmm).toBeCloseTo(3000);
  if (!panel?.worldBasis) throw new Error("missing profile");
  const { mmPerUnit } = panel.worldBasis;
  const points = Array.from(panel.after.matchAll(/M([\d.]+) ([\d.]+)/g), (m) => [Number(m[1]), Number(m[2])] as const);
  const spans = ([0, 1] as const).map((axis) => {
    const values = points.map((p) => p[axis]);
    return (Math.max(...values) - Math.min(...values)) * mmPerUnit;
  }).sort((a, b) => a - b);
  expect(spans[0]).toBeCloseTo(300, 1);
  expect(spans[1]).toBeCloseTo(500, 1);
  expect(panel?.worldBasis?.centerYmm).toBeCloseTo(0);
  expect(panel?.after.match(/M/g)).toHaveLength(shape === "rect" ? 4 : 16);
});

test("stored feedback coordinates must be numbers, even when a string would coerce to one", () => {
  const panel = { level: "Ground", before: "", after: "", unchanged: "", worldBasis: { centerXmm: "1", centerYmm: 2, mmPerUnit: 3 } };
  expect(approvalPlanEvidence({ format: "script-plan/v1", baseRevision: 0, plan: { omitted: 0, panels: [panel] } })).toBeUndefined();
});
