/**
 * @jest-environment node
 *
 * Pipe legs square to what the run joins. A pipe leg used to be checked
 * against east-west (and the working angle) only, so a unit set a fraction
 * of a degree off the model's axes could not be piped: the leg straight out
 * of its connector was refused ("Leg 1 runs at 0.41°, 0.41° off 0°"), and a
 * leg square to the model's axes was refused for not leaving the connector
 * straight. Now a leg may also sit on the run's steps from the facing of
 * what it joins (a part's connector, the open end it continues), and
 * validation reads the same facings off the pieces a straight piece links to.
 */
import {
  DEFAULT_SETTINGS,
  ductLegPlanIssue,
  joinedFramesDeg,
  planCommit,
  planHeadingOk,
  validateModel,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type PartTypeDefinition,
  type RunSize,
} from "../src";

const FT = 304.8;
const IN = 25.4;
const NOW = () => "2026-12-17T12:00:00.000Z";
const SKEW = 0.41;
const RAD = Math.PI / 180;

let seq = 0;
function attempt(model: ModelState, command: Command): { ok: true; model: ModelState } | { ok: false; message: string } {
  seq += 1;
  const res = withUpgradePolicy(
    () => true,
    () => planCommit(model, [], { idempotencyKey: `jf-${seq}`, baseRevision: model.revision, actor: { id: "tester", name: "Tester", kind: "human" }, command, clientSessionId: "test" }, NOW, []),
  );
  return res.ok ? { ok: true, model: res.model } : { ok: false, message: res.error.message };
}
function commit(model: ModelState, command: Command): ModelState {
  const res = attempt(model, command);
  if (!res.ok) throw new Error(`${command.type} refused: ${res.message}`);
  return res.model;
}

const PIPE: RunSize = { shape: "pipe", nominalMm: 1 * IN, material: "copper" };
const CW = { id: "sys-cw", kind: "domestic_cold_water" as const, name: "Cold Water" };

const unitType: PartTypeDefinition = {
  familyName: "Synthetic Unit",
  typeName: "Test",
  category: "mechanical_equipment",
  typeParams: [],
  typeValues: {},
  instanceParams: [],
  connectors: [
    { id: "out", label: "Outlet", domain: "pipe", systemKind: "domestic_cold_water", position: [300, 0, 200], direction: [1, 0, 0], shape: "round", diameter: 1 * IN, flowDirection: "out" },
  ],
  geometry: [{ kind: "box", center: [0, 0, 200], size: [600, 400, 400] }],
  symbol: [{ kind: "rect", center: [0, 0], size: [600, 400] }],
  tagFields: [],
  source: { kind: "builtin", libraryVersion: "test" },
};

function unitModel(rotationDeg: number): ModelState {
  let m: ModelState = { modelId: "jf", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  m = commit(m, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  m = commit(m, { type: "place_part", partId: "unit-1", typeId: "pt-unit", partType: unitType, levelId: "L1", position: { x: 0, y: 0 }, offsetMm: 600, rotationDeg, mark: "U-1" } as Command);
  return m;
}

/** The connector's plan point, then points `ahead` along its facing and `left` across it. */
function squareToUnit(rotationDeg: number, legs: readonly [number, number][]): { x: number; y: number }[] {
  const a = rotationDeg * RAD;
  const f = { x: Math.cos(a), y: Math.sin(a) };
  const l = { x: -f.y, y: f.x };
  const out = { x: 300 * f.x, y: 300 * f.y };
  return legs.map(([ahead, left]) => ({ x: out.x + ahead * f.x + left * l.x, y: out.y + ahead * f.y + left * l.y }));
}

const route = (points: readonly { x: number; y: number; elevationMm?: number }[], extra: Partial<Extract<Command, { type: "route_run" }>> = {}): Command =>
  ({ type: "route_run", idPrefix: "p", levelId: "L1", domain: "pipe", size: PIPE, system: CW, from: { kind: "part", partId: "unit-1", connectorId: "out" }, points, ...extra }) as Command;

describe("pipe legs square to what the run joins", () => {
  it("joinedFramesDeg keeps only facings off the model and working frames", () => {
    expect(joinedFramesDeg([{ x: 1, y: 0 }, { x: 0, y: -1 }, { x: 0, y: 0 }])).toEqual([]);
    const skew = { x: Math.cos(SKEW * RAD), y: Math.sin(SKEW * RAD) };
    const [h] = joinedFramesDeg([skew, { x: -skew.y, y: skew.x }]);
    expect(h).toBeCloseTo(SKEW, 6);
    expect(joinedFramesDeg([skew, { x: -skew.y, y: skew.x }])).toHaveLength(1);
    // Square to the working angle already: nothing to add.
    expect(joinedFramesDeg([skew], undefined, SKEW)).toEqual([]);
  });

  it("planHeadingOk and the leg refusal accept a heading square to a joined facing, and refuse one off every frame", () => {
    const along = { x: Math.cos((90 + SKEW) * RAD) * 1000, y: Math.sin((90 + SKEW) * RAD) * 1000, z: 0 };
    expect(planHeadingOk("pipe", along)).toBe(false);
    expect(ductLegPlanIssue(1, along, true)).toMatch(/Leg 2 runs at 90\.41°, 0\.41° off 90°/);
    expect(planHeadingOk("pipe", along, undefined, 0, [SKEW])).toBe(true);
    expect(ductLegPlanIssue(1, along, true, undefined, 0, undefined, 0, [SKEW])).toBeNull();
    const off = { x: Math.cos(10 * RAD) * 1000, y: Math.sin(10 * RAD) * 1000, z: 0 };
    expect(planHeadingOk("pipe", off, undefined, 0, [SKEW])).toBe(false);
    // Nearer the joined frame than east-west: the refusal names it and the heading to line up on.
    const near = { x: Math.cos((SKEW + 0.2) * RAD) * 1000, y: Math.sin((SKEW + 0.2) * RAD) * 1000, z: 0 };
    expect(ductLegPlanIssue(0, near, true, undefined, 0, undefined, 0, [SKEW])).toMatch(/0\.2(0)?° off 0\.41°.*square to what the run joins \(0\.41°\)/);
  });

  it.each([SKEW, 30, -17.3])("route_run leaves a unit turned %s° along its facing and runs on square to it; the model validates", (rot) => {
    const m = unitModel(rot);
    const pts = squareToUnit(rot, [[4 * FT, 0], [4 * FT, 3 * FT], [10 * FT, 3 * FT]]);
    const res = attempt(m, route(pts));
    if (!res.ok) throw new Error(res.message);
    const segs = Object.values(res.model.elements).filter((e) => e.kind === "run_segment" && e.id.startsWith("p-"));
    expect(segs).toHaveLength(3);
    const elbows = Object.values(res.model.elements).filter((e) => e.kind === "run_fitting" && e.fittingType === "elbow" && e.id.startsWith("p-"));
    expect(elbows).toHaveLength(2);
    for (const e of elbows) if (e.kind === "run_fitting") expect(e.angleDeg ?? 90).toBe(90);
    expect(validateModel(res.model)).toEqual([]);
    // Ending on the connector works the same way: the last leg arrives straight into it.
    const back = attempt(m, { ...(route([...pts].reverse()) as Extract<Command, { type: "route_run" }>), from: undefined, to: { kind: "part", partId: "unit-1", connectorId: "out" }, elevationMm: 800 } as Command);
    if (!back.ok) throw new Error(back.message);
    expect(validateModel(back.model)).toEqual([]);
  });

  it("a unit turned 30°: a leg square to the model's axes can't leave the connector, so the connector's own frame is the way out", () => {
    const m = unitModel(30);
    const out = squareToUnit(30, [[0, 0]])[0]!;
    const res = attempt(m, route([{ x: out.x + 4 * FT, y: out.y }, { x: out.x + 4 * FT, y: out.y + 3 * FT }]));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/straight out of it/);
  });

  it("still refuses a leg square to neither the model nor the connector, and a free run at the skew", () => {
    const m = unitModel(SKEW);
    const pts = squareToUnit(SKEW, [[4 * FT, 0], [4 * FT + 3 * FT * Math.cos(80 * RAD), 3 * FT * Math.sin(80 * RAD)]]);
    const res = attempt(m, route(pts));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/Leg 2 runs at/);
    // No connector to square to: a free run at 0.41° stays refused.
    const free = squareToUnit(SKEW, [[2 * FT, 6 * FT], [8 * FT, 6 * FT]]);
    const loose = attempt(m, { type: "route_run", idPrefix: "q", levelId: "L1", domain: "pipe", size: PIPE, system: CW, elevationMm: 800, points: free } as Command);
    expect(loose.ok).toBe(false);
    if (!loose.ok) expect(loose.message).toMatch(/Leg 1 runs at 0\.41°, 0\.41° off 0°/);
  });

  it("continues from the open end of a skewed run on the same frame", () => {
    let m = unitModel(SKEW);
    m = commit(m, route(squareToUnit(SKEW, [[4 * FT, 0]])));
    const seg = Object.values(m.elements).find((e) => e.kind === "run_segment" && e.id.startsWith("p-"));
    expect(seg?.kind).toBe("run_segment");
    if (seg?.kind !== "run_segment") return;
    const more = squareToUnit(SKEW, [[8 * FT, 0], [8 * FT, -5 * FT]]);
    const res = attempt(m, { type: "route_run", idPrefix: "c", levelId: "L1", domain: "pipe", size: PIPE, system: CW, from: { kind: "run_end", elementId: seg.id, port: "end" }, points: more } as Command);
    if (!res.ok) throw new Error(res.message);
    expect(validateModel(res.model)).toEqual([]);
  });

  it("keeps the joined frame through a vertical offset and validates its open tail", () => {
    const m = unitModel(6);
    const [a, b] = squareToUnit(6, [[4 * FT, 0], [4 * FT, 5 * FT]]);
    const res = attempt(m, route([a!, { ...a!, elevationMm: 2000 }, { ...b!, elevationMm: 2000 }]));
    if (!res.ok) throw new Error(res.message);
    expect(validateModel(res.model)).toEqual([]);
  });

  it("a 22.5° connector can turn by a catalogued 60° without losing its frame", () => {
    const turns = [22.5, 45, 60, 90];
    const f = 22.5 * RAD;
    const frames = joinedFramesDeg([{ x: Math.cos(f), y: Math.sin(f) }], turns);
    const leg = { x: Math.cos(f + 60 * RAD), y: Math.sin(f + 60 * RAD), z: 0 };
    expect(planHeadingOk("pipe", leg, turns, 0, frames)).toBe(true);
    expect(planHeadingOk("pipe", leg, turns)).toBe(false);
  });

  it("a model-aligned unit routes and reads exactly as before", () => {
    const m = unitModel(0);
    const res = attempt(m, route([{ x: 300 + 4 * FT, y: 0 }, { x: 300 + 4 * FT, y: 3 * FT }]));
    expect(res.ok).toBe(true);
    const off = attempt(m, route([{ x: 300 + 4 * FT, y: 0 }, { x: 300 + 4 * FT + 1000, y: 100 }]));
    expect(off.ok).toBe(false);
    if (!off.ok) {
      expect(off.message).toMatch(/^Leg 2 runs at 6°; .*(from east-west|east-west, north-south or at 45°)/);
      expect(off.message).not.toMatch(/what the run joins/);
    }
  });
});
