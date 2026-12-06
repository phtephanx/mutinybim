// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { asElementId, asRevision, lengthText, type ModelState, type SurfaceBinding, type Vec2 } from "@permitzip/bim-kernel";
import { element, twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { DEFAULT_LINT_CONFIG, LintEngine, lintEdit, type Finding } from "../src";

const FLOOR = "wall-floor-junction-clearance";
const ROOF = "wall-junction-clearance";
const SLAB_ID = asElementId("slab");
const LINE = { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } } as const;
const rectangle = (startX = -500, startY = -500): Vec2[] => [
  { x: startX, y: startY }, { x: 6500, y: startY }, { x: 6500, y: 1000 }, { x: startX, y: 1000 },
];

function fixture({ outline = rectangle(), baseSurface = { to: "floor", elementId: SLAB_ID }, topSurface }: {
  outline?: Vec2[]; baseSurface?: SurfaceBinding; topSurface?: SurfaceBinding;
} = {}) {
  const m = twoLevels();
  m.ok({ type: "update_level", levelId: "L1", elevationMm: 3500 });
  m.ok({ type: "create_element", kind: "slab", elementId: "slab", levelId: "L2",
    placement: { kind: "area", outline }, size: { thicknessMm: 200 } });
  if (topSurface) {
    m.ok({ type: "create_level", levelId: "L3", name: "Level 3", elevationMm: 7500 });
    m.ok({ type: "create_element", kind: "architecture.roof", elementId: "roof", levelId: "L3",
      placement: { kind: "area", outline: rectangle() } });
  }
  m.ok({ type: "create_element", kind: "wall", elementId: "wall", levelId: "L1", placement: LINE,
    size: { thicknessMm: 200 }, baseSurface, topSurface });
  m.head = { ...m.head, settings: { ...m.head.settings, unitSystem: "metric" } };
  return m;
}

/** A stored profile may diverge from the binding in an imported or stale snapshot. Heights are relative to L1. */
function withStoredBase(model: ModelState, stations: readonly [number, number][], topMm = 2500): ModelState {
  const wall = element(model, "wall");
  if (wall.kind !== "wall") throw new Error("Expected the fixture's wall");
  const bodyProfile = stations.map(([atMm, baseMm]) => ({ atMm, baseMm, topMm }));
  return { ...model, elements: { ...model.elements, wall: { ...wall, bodyProfile } } };
}

function check(model: ModelState, toleranceIn = DEFAULT_LINT_CONFIG.tolerance_in) {
  const engine = new LintEngine();
  engine.build(model);
  return engine.check({ config: { ...DEFAULT_LINT_CONFIG, tolerance_in: toleranceIn } });
}

function floor(findings: readonly Finding[]) {
  return findings.filter(f => f.rule === FLOOR);
}

function marker(hit: Finding, xMm: number, yMm: number, zMm: number) {
  expect(hit.at.level).toBe("Level 1");
  expect(hit.at.x_ft * 304.8).toBeCloseTo(xMm, 2);
  expect(hit.at.y_ft * 304.8).toBeCloseTo(yMm, 2);
  expect(hit.at.z_ft * 304.8).toBeCloseTo(zMm, 2);
}

describe("wall base clearance to an explicitly named slab", () => {
  it.each([0, 50, -50])("accepts native placement with a planned %i mm offset", (offsetMm) => {
    const m = fixture({ baseSurface: { to: "floor", elementId: SLAB_ID, offsetMm } });
    expect(element(m.head, "wall")).toMatchObject({ placement: { startOffsetMm: 500 + offsetMm } });
    expect(floor(check(m.head, 0))).toEqual([]);
  });

  it("reports an unplanned 50 mm gap at the wall base in either model unit system", () => {
    const m = fixture();
    const model = withStoredBase(m.head, [[0, 550], [6000, 550]]);
    for (const units of ["metric", "imperial"] as const) {
      const [hit, ...others] = floor(check({ ...model, settings: { ...model.settings, unitSystem: units } }));
      expect(others).toEqual([]);
      expect(hit).toMatchObject({ rule: FLOOR, severity: "warning", elementIds: ["slab", "wall"],
        message: `Wall base is ${lengthText(50, units)} above the slab top at station ${lengthText(0, units)} (planned ${lengthText(0, units)}).` });
      expect(hit?.fix).toBeUndefined();
      marker(hit!, 0, 0, 4050);
    }
    expect(floor(check(model, 2))).toEqual([]);
  });

  it("reports actual overlap and planned gap with opposite directions", () => {
    const m = fixture({ baseSurface: { to: "floor", elementId: SLAB_ID, face: "underside", offsetMm: 50 } });
    const model = withStoredBase(m.head, [[0, 250], [6000, 300]]);
    const [hit] = floor(check(model));
    expect(hit?.message).toContain("50 mm below the slab underside");
    expect(hit?.message).toContain("planned 50 mm above");
    marker(hit!, 0, 0, 3750);
  });

  it("uses the slab edge as its marker and does not infer a height outside the slab", () => {
    const m = fixture({ outline: rectangle(2000, 75) });
    const model = withStoredBase(m.head, [[0, 1200], [2000, 500], [4500, 450], [6000, 500]]);
    const [hit] = floor(check(model));
    expect(hit?.message).toBe(`Wall base is 50 mm below the slab top at its edge, station ${lengthText(4500, "metric")} (planned 0 mm).`);
    marker(hit!, 4500, 75, 3950);

    const uncovered = fixture({ outline: rectangle(-500, 101) });
    expect(floor(check(withStoredBase(uncovered.head, [[0, 550], [6000, 550]])))).toEqual([]);
  });

  it("names both positions while they fit in the message, and otherwise the larger deviation", () => {
    // The base is 120 mm low at station 0 and 140 mm high at station 6000.
    const [both, ...rest] = floor(check(withStoredBase(fixture().head, [[0, 380], [6000, 640]])));
    expect(rest).toEqual([]);
    expect(both?.message).toBe(`Wall base is 140 mm above the slab top at station ${lengthText(6000, "metric")} and 120 mm below the slab top at station 0 mm (planned 0 mm).`);
    marker(both!, 6000, 0, 4140);

    // At a slab edge, against the underside and in imperial lengths, both positions would run past the end of the message.
    const edge = fixture({ outline: rectangle(-500, 75), baseSurface: { to: "floor", elementId: SLAB_ID, face: "underside", offsetMm: -40 } });
    const imperial = (mm: number) => lengthText(mm, "imperial");
    const low = withStoredBase(edge.head, [[0, 100], [6000, 400]]);
    const high = withStoredBase(edge.head, [[0, 440], [6000, 120]]);
    for (const [stored, deviation, other, baseMm] of [[low, `${imperial(200)} below`, "high", 3600], [high, `${imperial(140)} above`, "low", 3940]] as const) {
      const [hit, ...others] = floor(check({ ...stored, settings: { ...stored.settings, unitSystem: "imperial" } }));
      expect(others).toEqual([]);
      expect(hit?.message).toBe(`Wall base is ${deviation} the slab underside at its edge, station ${imperial(0)}; also too ${other} elsewhere (planned ${imperial(40)} below).`);
      expect(hit!.message.length).toBeLessThanOrEqual(160);
      marker(hit!, 0, 75, baseMm);
    }
  });

  it("shows a deviation that rounds to the planned offset in finer units", () => {
    const m = fixture({ baseSurface: { to: "floor", elementId: SLAB_ID, offsetMm: 100 } });
    const model = withStoredBase(m.head, [[0, 600.4], [6000, 600.4]]);
    const [hit, ...others] = floor(check(model, 0));
    expect(others).toEqual([]);
    expect(hit?.message).toBe("Wall base is 100.4 mm above the slab top at station 0 mm (planned 100 mm above).");
    expect(floor(check(model))).toEqual([]);
  });

  it("does not run for automatic floor selection or a non-slab binding target", () => {
    const model = withStoredBase(fixture().head, [[0, 550], [6000, 550]]);
    const wall = element(model, "wall");
    if (wall.kind !== "wall" || wall.placement?.kind !== "line") throw new Error("Expected a line-placed wall");
    for (const baseSurface of [{ to: "floor" }, { to: "floor", elementId: asElementId("L2") }] as const) {
      const placement = { ...wall.placement, baseSurface };
      expect(floor(check({ ...model, elements: { ...model.elements, wall: { ...wall, placement } } }))).toEqual([]);
    }
  });

  it("can independently report the same wall's base and top", () => {
    const m = fixture({ topSurface: { to: "roof", elementId: asElementId("roof") } });
    const model = withStoredBase(m.head, [[0, 550], [6000, 550]], 3950);
    const findings = check(model).filter(f => f.rule === FLOOR || f.rule === ROOF);
    expect(findings).toHaveLength(2);
    const top = findings.find(f => f.rule === ROOF);
    const base = findings.find(f => f.rule === FLOOR);
    expect(top?.elementIds).toEqual(["roof", "wall"]);
    expect(base?.elementIds).toEqual(["slab", "wall"]);
    marker(top!, 0, 0, 7450);
    marker(base!, 0, 0, 4050);
  });

  it("checks edits to the target level and resolves the finding after deleting the target slab", () => {
    const m = fixture();
    const initial = m.head;
    m.ok({ type: "update_level", levelId: "L2", elevationMm: 4050 });
    const stale = { ...m.head, elements: { ...m.head.elements, wall: element(initial, "wall") } };
    const engine = new LintEngine();
    engine.build(initial);
    engine.advance(stale, ["L2"]);
    const hits = floor(engine.run({ box: null, documents: [], changed: ["L2"] }, { config: DEFAULT_LINT_CONFIG, previous: initial }));
    expect(hits).toEqual(floor(check(stale)));
    expect(hits[0]?.message).toContain("50 mm below");

    m.ok({ type: "delete_elements", ids: ["slab"], policy: "disconnect" });
    const after = { ...m.head, elements: { ...m.head.elements, wall: element(stale, "wall") } };
    const result = lintEdit(engine, { before: stale, after, changedIds: ["slab"], options: { config: DEFAULT_LINT_CONFIG }, budgetMs: Infinity });
    expect(result.status).toBe("ok");
    expect(result.resolved).toContain(hits[0]?.id);
    expect(result.new).not.toContainEqual(expect.objectContaining({ rule: FLOOR }));
  });

  it("checks a slab-only plan edit in a narrow incremental scope", () => {
    const m = fixture();
    const before = withStoredBase(m.head, [[0, 550], [6000, 550]]);
    const engine = new LintEngine();
    engine.build(before);
    expect(floor(check(before))).toHaveLength(1);

    const offAxis = fixture({ outline: rectangle(-500, 101) });
    const after = { ...before, revision: asRevision(before.revision + 1), elements: { ...before.elements, slab: element(offAxis.head, "slab") } };
    engine.advance(after, ["slab"]);
    const scope = { box: null, documents: [], changed: ["slab"] };
    expect(floor(engine.run(scope, { config: DEFAULT_LINT_CONFIG, previous: before }))).toEqual([]);

    const restored = { ...before, revision: asRevision(after.revision + 1) };
    engine.advance(restored, ["slab"]);
    expect(floor(engine.run(scope, { config: DEFAULT_LINT_CONFIG, previous: after }))).toEqual(floor(check(before)));
  });
});
