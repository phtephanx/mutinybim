/**
 * @jest-environment node
 *
 * #1112: an air admittance valve could not be joined to the trap arm it vents.
 * A vent run branching off the sanitary trap arm was refused ("branch it on
 * that system"), and a sanitary run ending on the valve's vent connector is
 * (rightly) refused, so the valve's inlet stayed open and the trap unvented.
 *
 * The plumbing add-on now names the drains a vent may take off (a
 * `SERVICE_BRANCH_POINT` row), so the kernel's own `route_run` places the
 * takeoff on the trap arm and the short vent riser up into the valve.
 */
import { asElementId, DEFAULT_SETTINGS, elementsOfKind, executeCommand, openEndsOf, runNeighbours, validateModel, withUpgradePolicy, type Command, type DiagramNode, type MepSystem, type ModelState, type PartTypeDefinition, type RunSize } from "@permitzip/bim-kernel";
import { builtinCalcRegistry } from "@permitzip/bim-calc";
import type { PipeSystemSizing } from "../src";
import { checkTrapVenting, checkVentConnections } from "../src/checks/venting";
import { analyzeVentLayout } from "../src/checks/vent-layout";
import { DEFAULT_LINT_CONFIG, LintEngine, type Finding } from "@permitzip/bim-lint";
import { plumbingRules } from "../src/lint/plumbing";
import { layoutPipingRiser } from "../src/diagrams/piping-layout";
import { plumbingTrees } from "../src/diagrams/plumbing-topology";

const IN = 25.4;
const FT = 304.8;
const PVC = (inches: number): RunSize => ({ shape: "pipe", nominalMm: inches * IN, material: "pvc" });
const SAN = { id: "san-1", kind: "sanitary" as const, name: "Sanitary" };
const VENT = { id: "vent-1", kind: "vent" as const, name: "Vent" };

/** An island sink: a waste outlet and no vent port of its own. */
const SINK: PartTypeDefinition = {
  familyName: "Kitchen sink",
  typeName: "Island",
  category: "plumbing_fixture",
  typeParams: [{ name: "dfu", label: "DFU", kind: "number", unit: "none" }],
  typeValues: { dfu: 2 },
  instanceParams: [],
  tagFields: ["mark"],
  connectors: [{ id: "waste", label: "Waste", domain: "pipe", systemKind: "sanitary", position: [0, 0, 0], direction: [0, 0, -1], shape: "round", diameter: 2 * IN, flowDirection: "out" }],
  geometry: [{ kind: "box", center: [0, 0, 100], size: [600, 450, 200] }],
  symbol: [{ kind: "rect", center: [0, 0], size: [600, 450] }],
  source: { kind: "builtin", libraryVersion: "test" },
};

const AAV: PartTypeDefinition = {
  familyName: "Air Admittance Valve",
  typeName: "2 in.",
  category: "generic",
  typeParams: [],
  typeValues: {},
  instanceParams: [],
  tagFields: ["mark"],
  connectors: [{ id: "vent_in", label: "Vent inlet", domain: "pipe", systemKind: "vent", position: [0, 0, 0], direction: [0, 0, -1], shape: "round", diameter: 2 * IN, flowDirection: "in" }],
  geometry: [{ kind: "box", center: [0, 0, 40], size: [80, 80, 80] }],
  symbol: [{ kind: "circle", center: [0, 0], radius: 40 }],
  source: { kind: "builtin", libraryVersion: "test" },
};

/** Every peer reads this release's routing (top and bottom takeoffs). */
const run = (model: ModelState, command: Command) => withUpgradePolicy(() => true, () => executeCommand(model, command));

function commit(model: ModelState, command: Command): ModelState {
  const result = run(model, command);
  if (!result.ok) throw new Error(`${command.type}: ${result.error.message}`);
  return result.model;
}

/** A sink whose 2 in. trap arm runs 6 ft east, 18 in. below the sink, and a valve 12 in. above the arm, 2 ft along it. */
function sinkAndValve(kind: "sanitary" | "grease_waste" | "indirect_waste" | "storm" = "sanitary"): ModelState {
  const sink = { ...SINK, connectors: SINK.connectors.map((c) => ({ ...c, systemKind: kind })) };
  const drain = kind === "sanitary" ? SAN : { id: "waste-1", name: kind, kind };
  let m: ModelState = { modelId: "aav-1112", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  m = commit(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
  m = commit(m, { type: "place_part", partId: "sink-1", typeId: "pt-sink", partType: sink, levelId: "lvl-1", position: { x: 0, y: 0 }, offsetMm: 3 * FT, rotationDeg: 0, mark: "KS-1", values: {} });
  m = commit(m, { type: "route_run", idPrefix: "arm", levelId: "lvl-1", domain: "pipe", size: PVC(2), elevationMm: 1.5 * FT, system: drain, from: { kind: "part", partId: "sink-1", connectorId: "waste" }, points: [{ x: 0, y: 0, elevationMm: 1.5 * FT }, { x: 6 * FT, y: 0 }] });
  m = commit(m, { type: "place_part", partId: "aav-1", typeId: "pt-aav", partType: AAV, levelId: "lvl-1", position: { x: 2 * FT, y: 0 }, offsetMm: 2.5 * FT, rotationDeg: 0, mark: "AAV-1", values: {} });
  return m;
}

const trapArm = (m: ModelState): string => {
  const seg = elementsOfKind(m.elements, "run_segment").find((s) => s.id.startsWith("arm-") && Math.abs(s.end.x - s.start.x) > 3 * FT);
  if (!seg) throw new Error("no trap arm");
  return seg.id;
};
const ventRiser = (m: ModelState, system: typeof SAN | typeof VENT): Command => ({
  type: "route_run", idPrefix: "aav", levelId: "lvl-1", domain: "pipe", size: PVC(2), elevationMm: 2 * FT, system, points: [],
  from: { kind: "run_branch", segmentId: trapArm(m), face: "top" }, to: { kind: "part", partId: "aav-1", connectorId: "vent_in" },
});
const unventedTraps = (m: ModelState) => checkTrapVenting(m).filter((f) => f.code === "unvented_fixture_trap").map((f) => f.anchorId);
const openOn = (m: ModelState, id: string) => openEndsOf(m.elements).filter((e) => e.elementId === id).map((e) => e.port);

function lint(model: ModelState): Finding[] {
  const e = new LintEngine(plumbingRules);
  e.build(model);
  return e.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" } });
}

const sizing = (m: ModelState, systemId: string): PipeSystemSizing => {
  const r = builtinCalcRegistry().run({ calc: "plumbing.size_system", inputs: { system_id: systemId }, model: m, state: "VA" });
  if (!r.ok) throw new Error(r.reason);
  return r.run.detail as PipeSystemSizing;
};
/** The riser of a system, as indented names. */
const riser = (m: ModelState, systemId: string): string[] => {
  const walk = (n: DiagramNode, depth: number): string[] => [`${"  ".repeat(depth)}${n.name}`, ...n.children.flatMap((c) => walk(c, depth + 1))];
  return plumbingTrees(m.elements, m.elements[systemId] as MepSystem).flatMap((t) => walk(t.root, 0));
};

function ventSourceSymbol(m: ModelState) {
  const root = plumbingTrees(m.elements, m.elements["vent-1"] as MepSystem)[0]?.root;
  if (!root) throw new Error("Expected a vent riser");
  const layout = layoutPipingRiser([root], [{ id: asElementId("lvl-1"), name: "Level 1", elevationMm: 0 }]);
  return layout.items.find((item) => item.nodeId === root.id && item.shape === "polyline");
}

describe("an air admittance valve joins the trap arm it vents (#1112)", () => {
  it("before the vent riser: the valve's inlet is open and the sink's trap is unvented", () => {
    const m = sinkAndValve();
    expect(openOn(m, "aav-1")).toEqual(["vent_in"]);
    expect(unventedTraps(m)).toEqual(["sink-1"]);
  });

  it("a vent run branches off the top of the sanitary trap arm and ends on the valve", () => {
    const before = sinkAndValve();
    const m = commit(before, ventRiser(before, VENT));
    const takeoff = m.elements["aav-f1"];
    expect(takeoff).toMatchObject({ kind: "run_fitting", systemId: "vent-1", host: { segmentId: trapArm(m), face: "top" } });
    expect(m.elements["aav-s1"]).toMatchObject({ kind: "run_segment", systemId: "vent-1", links: { start: { elementId: "aav-f1", port: "branch" }, end: { elementId: "aav-1", port: "vent_in" } } });
    // The trap arm stays one sanitary pipe; it now carries the takeoff.
    expect(m.elements[trapArm(m)]).toMatchObject({ systemId: "san-1", branches: ["aav-f1"] });
    expect(validateModel(m)).toEqual([]);
    expect(openOn(m, "aav-1")).toEqual([]);
    expect(unventedTraps(m)).toEqual([]);
  });

  it.each(["grease_waste", "indirect_waste"] as const)("sizes a vent on a %s trap arm from the sink's 2 DFU", (kind) => {
    const before = sinkAndValve(kind);
    const m = commit(before, ventRiser(before, VENT));
    expect(openOn(m, "aav-1")).toEqual([]);
    const vent = sizing(m, VENT.id);
    expect(vent.totalLoad).toBe(2);
    expect(vent.proposals).toEqual([expect.objectContaining({ segmentId: "aav-s1", role: "branch_vent", carries: expect.stringMatching(/^2 DFU vented/) })]);
  });

  // An indirect drain ends over its receptor with an air gap and has no trap of its own to vent,
  // so an unvented one is not an unvented trap. A sanitary sink with the same fixture and arm is.
  it("does not call an unvented indirect waste outlet an unvented trap", () => {
    expect(unventedTraps(sinkAndValve("sanitary"))).toEqual(["sink-1"]);
    expect(unventedTraps(sinkAndValve("grease_waste"))).toEqual(["sink-1"]);
    const indirect = sinkAndValve("indirect_waste");
    expect(checkTrapVenting(indirect)).toEqual([]);
    expect(lint(indirect).filter((f) => /vent/.test(f.rule))).toEqual([]);
  });

  it("still refuses a vent takeoff on a storm pipe", () => {
    const m = sinkAndValve("storm");
    expect(run(m, ventRiser(m, VENT))).toMatchObject({ ok: false, error: { code: "profile_incompatible", message: expect.stringMatching(/branch it on that system/) } });
  });

  it("still refuses a sanitary run ending on the valve's vent connector", () => {
    const m = sinkAndValve();
    const r = run(m, ventRiser(m, SAN));
    expect(r).toMatchObject({ ok: false, error: { code: "profile_incompatible", message: expect.stringMatching(/vent inlet is vent; this run is Sanitary/) } });
  });

  it("still refuses a branch of a service that names no trunk of that kind: cold water off the trap arm", () => {
    const m = sinkAndValve();
    const r = run(m, { type: "route_run", idPrefix: "cw", levelId: "lvl-1", domain: "pipe", size: { shape: "pipe", nominalMm: 0.5 * IN, material: "copper" }, elevationMm: 1.5 * FT, system: { id: "cw-1", kind: "domestic_cold_water" }, from: { kind: "run_branch", segmentId: trapArm(m) }, points: [{ x: 3 * FT, y: 0 }, { x: 3 * FT, y: 3 * FT }] });
    expect(r).toMatchObject({ ok: false, error: { code: "profile_incompatible", message: expect.stringMatching(/is on Sanitary; branch it on that system/) } });
  });

  it("still refuses a drain branching off a vent: the allowance runs one way", () => {
    let m = sinkAndValve();
    m = commit(m, { type: "route_run", idPrefix: "vh", levelId: "lvl-1", domain: "pipe", size: PVC(2), elevationMm: 8 * FT, system: VENT, points: [{ x: 0, y: 5 * FT }, { x: 10 * FT, y: 5 * FT }] });
    const r = run(m, { type: "route_run", idPrefix: "d2", levelId: "lvl-1", domain: "pipe", size: PVC(2), elevationMm: 8 * FT, system: SAN, from: { kind: "run_branch", segmentId: "vh-s1" }, points: [{ x: 5 * FT, y: 5 * FT }, { x: 5 * FT, y: 8 * FT }] });
    expect(r).toMatchObject({ ok: false, error: { code: "profile_incompatible", message: expect.stringMatching(/is on Vent; branch it on that system/) } });
  });

  describe("each system's readers stop at the takeoff; vent readers follow it onto the drain", () => {
    const before = sinkAndValve();
    const m = commit(before, ventRiser(before, VENT));

    it("the run graph keeps the vent off the drain's walk unless a reader asks to cross", () => {
      expect(runNeighbours(m.elements, trapArm(m))).not.toContain("aav-f1");
      expect(runNeighbours(m.elements, "aav-f1")).toEqual(["aav-s1"]);
      expect(runNeighbours(m.elements, trapArm(m), { acrossSystems: true })).toContain("aav-f1");
      expect(runNeighbours(m.elements, "aav-f1", { acrossSystems: true })).toEqual(["aav-s1", trapArm(m)]);
    });

    it("drain sizing is what it was: the vent riser is not sized as a drain", () => {
      expect(sizing(m, "san-1").proposals).toEqual(sizing(before, "san-1").proposals);
      expect(sizing(m, "san-1").totalLoad).toBe(2);
    });

    it("vent sizing reads the 2 DFU the valve's riser vents (906.2: half the drain, 1-1/4 in. least)", () => {
      const vent = sizing(m, "vent-1");
      expect(vent.totalLoad).toBe(2);
      expect(vent.proposals).toEqual([expect.objectContaining({ segmentId: "aav-s1", role: "branch_vent", proposedIn: 1.25, carries: expect.stringMatching(/^2 DFU vented/) })]);
    });

    it("does not report a path to open air when the only vent ends at the valve", () => {
      expect(riser(m, VENT.id)).toEqual(["AAV-1", "  TO DRAIN"]);
      const result = builtinCalcRegistry().run({ calc: "plumbing.size_system", inputs: { system_id: VENT.id }, model: m, state: "VA" });
      if (!result.ok) throw new Error(result.reason);
      const detail = result.run.steps.find((step) => step.label === "Vented")?.detail;
      expect(detail).toMatch(/2 DFU.*developed length/i);
      expect(detail).not.toMatch(/to (the )?open air|through (the )?roof/i);
    });

    const stepsOf = (model: ModelState) => {
      const r = builtinCalcRegistry().run({ calc: "plumbing.size_system", inputs: { system_id: VENT.id }, model, state: "VA" });
      if (!r.ok) throw new Error(r.reason);
      return r.run.steps;
    };
    const AAV_CODES = ["aav_not_verified", "no_vent_to_open_air", "aav_installation_not_verified"];

    it("leaves the valve's installation to the air admittance valve rule: a report step, no sizing finding", () => {
      expect(sizing(m, VENT.id).findings.map((f) => f.code).filter((c) => AAV_CODES.includes(c))).toEqual([]);
      const step = stepsOf(m).find((s) => s.label === "Air admittance valves");
      expect(step?.detail).toMatch(/^1 valve ends this vent\. Sizing does not check its installation: the air-admittance-valve-check rule checks .*\(918\.3\.1, 918\.4, 918\.7\); listing \(918\.1\), access and ventilation \(918\.5\) and prohibited locations \(918\.8\) are for review\.$/);
      expect(step?.cite.map((c) => c.clause)).toEqual(["918.3.1", "918.4", "918.7"]);
      // The same 918.7 question is the lint rule's: with no vent to the open air on this drain it is an error there, once.
      expect(analyzeVentLayout(m).findings.filter((f) => f.rule === "air-admittance-valve-check").map((f) => [f.code, f.anchorId])).toEqual([["aav_no_open_air_vent", "aav-1"]]);
    });

    it("counts both valves on one riser in the report step even though only the higher valve sets the sizing path", () => {
      const second = commit(m, { type: "place_part", partId: "aav-2", typeId: "pt-aav", levelId: "lvl-1", position: { x: 6 * FT, y: 0 }, offsetMm: 5 * FT, rotationDeg: 0, mark: "AAV-2", values: {} });
      const both = commit(second, {
        type: "route_run", idPrefix: "side", levelId: "lvl-1", domain: "pipe", size: PVC(2), elevationMm: 2 * FT, system: VENT,
        from: { kind: "run_branch", segmentId: "aav-s1" }, points: [{ x: 2 * FT, y: 0 }], to: { kind: "part", partId: "aav-2", connectorId: "vent_in" },
      });
      expect(validateModel(both)).toEqual([]);
      const vent = sizing(both, VENT.id);
      expect(vent.totalLoad).toBe(2);
      expect(vent.findings.map((f) => f.code).filter((c) => AAV_CODES.includes(c))).toEqual([]);
      expect(stepsOf(both).find((s) => s.label === "Air admittance valves")?.detail).toMatch(/^2 valves end this vent\. Sizing does not check their installation/);
    });

    it("the vent riser starts at the valve and ends on the drain; the sanitary riser is unchanged", () => {
      expect(ventSourceSymbol(m)).toMatchObject({ closed: true });
      expect(riser(m, "vent-1")).toEqual(["AAV-1", "  TO DRAIN"]);
      expect(riser(m, "vent-1").join(" ")).not.toMatch(/NO SOURCE CONNECTED|OPEN END/);
      expect(riser(m, "san-1")).toEqual(riser(before, "san-1"));
    });
  });
});

describe("a stack vent continues from the open top of a drainage stack (#1112)", () => {
  /** A water closet branch (4 DFU) into a 3 in. sanitary stack that stops open 9 ft up. */
  function stack(): ModelState {
    let m: ModelState = { modelId: "stack-vent-1112", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    m = commit(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
    m = commit(m, { type: "save_connection_type", entry: { designator: "WC", trade: "plumbing", description: "Water closet", quantities: { dfu: 4 } } });
    m = commit(m, { type: "route_run", idPrefix: "stk", levelId: "lvl-1", domain: "pipe", size: PVC(3), elevationMm: -1 * FT, system: SAN, flow: "against_points", points: [{ x: -10 * FT, y: 0 }, { x: 0, y: 0, elevationMm: 9 * FT }] });
    m = commit(m, { type: "route_run", idPrefix: "wc", levelId: "lvl-1", domain: "pipe", size: PVC(3), elevationMm: 1 * FT, system: SAN, points: [{ x: 6 * FT, y: 0 }, { x: 0, y: 0 }], to: { kind: "run_branch", segmentId: "stk-s2" } });
    m = commit(m, { type: "create_load_point", points: [{ hostId: "wc-s1", port: "start", connectionType: "WC", mark: "WC-1" }] });
    return m;
  }
  const stackVent = (inches: number, system: typeof SAN | typeof VENT = VENT): Command => ({
    type: "route_run", idPrefix: "sv", levelId: "lvl-1", domain: "pipe", size: PVC(inches), elevationMm: 14 * FT, system,
    from: { kind: "run_end", elementId: "stk-s2", port: "end" }, points: [{ x: 0, y: 0, elevationMm: 14 * FT }],
  });

  it("before: the top of the stack is an open end", () => {
    expect(openOn(stack(), "stk-s2")).toEqual(["end"]);
  });

  it("a full-size vent run on the vent system continues straight from the stack's open top", () => {
    const before = stack();
    const m = commit(before, stackVent(3));
    expect(m.elements["sv-s1"]).toMatchObject({ kind: "run_segment", systemId: "vent-1", links: { start: { elementId: "stk-s2", port: "end" } } });
    expect(m.elements["stk-s2"]).toMatchObject({ systemId: "san-1", links: { end: { elementId: "sv-s1", port: "start" } } });
    expect(validateModel(m)).toEqual([]);
    expect(openOn(m, "stk-s2")).toEqual([]);
    // The joint is the boundary between the two systems: the drain's walk stops there, a vent reader crosses it.
    expect(runNeighbours(m.elements, "stk-s2")).not.toContain("sv-s1");
    expect(runNeighbours(m.elements, "sv-s1")).not.toContain("stk-s2");
    expect(runNeighbours(m.elements, "sv-s1", { acrossSystems: true })).toContain("stk-s2");
    // DFU is not carried into the vent, and drain sizing is what it was.
    expect(sizing(m, "san-1").proposals).toEqual(sizing(before, "san-1").proposals);
    expect(sizing(m, "san-1").totalLoad).toBe(4);
    const vent = sizing(m, "vent-1");
    expect(vent.totalLoad).toBe(4);
    expect(vent.proposals.map((p) => p.segmentId)).toEqual(["sv-s1"]);
    // No valve is connected, so the report has no valve step.
    const steps = builtinCalcRegistry().run({ calc: "plumbing.size_system", inputs: { system_id: "vent-1" }, model: m, state: "VA" });
    if (!steps.ok) throw new Error(steps.reason);
    expect(steps.run.steps.map((s) => s.label)).not.toContain("Air admittance valves");
  });

  it.each([3, 2])("shows both ends of a %i in. stack vent, including a reducer at the drain", (inches) => {
    const m = commit(stack(), stackVent(inches));
    const roof = ventSourceSymbol(m);
    expect(roof).toBeDefined();
    expect(roof).not.toMatchObject({ closed: true });
    expect(riser(m, "vent-1")).toEqual(["THRU ROOF", "  TO DRAIN"]);
  });

  it("a smaller vent leaves the stack through a reducer on the vent system", () => {
    const m = commit(stack(), stackVent(2));
    const reducer = m.elements["sv-f1"];
    expect(reducer).toMatchObject({ kind: "run_fitting", fittingType: "transition", systemId: "vent-1" });
    expect(m.elements["stk-s2"]).toMatchObject({ links: { end: { elementId: "sv-f1" } } });
    expect(validateModel(m)).toEqual([]);
    expect(runNeighbours(m.elements, "stk-s2")).not.toContain("sv-f1");
    expect(sizing(m, "vent-1").totalLoad).toBe(4);
  });

  it("refuses a vent continuing from the low end of a horizontal trap arm (review probe C)", () => {
    const m = sinkAndValve();
    const arm = trapArm(m);
    const low = (m.elements[arm] as { links: Record<string, unknown> }).links.end ? "start" : "end";
    const r = run(m, { type: "route_run", idPrefix: "pc", levelId: "lvl-1", domain: "pipe", size: PVC(2), elevationMm: 4 * FT, system: VENT, from: { kind: "run_end", elementId: arm, port: low }, points: [{ x: 6 * FT, y: 0, elevationMm: 4 * FT }] });
    expect(r).toMatchObject({ ok: false, error: { code: "profile_incompatible", message: expect.stringMatching(/Vent continues from it only at the top of an upright pipe\. Take a branch off the top of .+ instead$/) } });
  });

  it("still refuses a drain continuing from a vent's open end", () => {
    let m = stack();
    m = commit(m, { type: "route_run", idPrefix: "vh", levelId: "lvl-1", domain: "pipe", size: PVC(2), elevationMm: 8 * FT, system: VENT, points: [{ x: 20 * FT, y: 5 * FT }, { x: 30 * FT, y: 5 * FT }] });
    const r = run(m, { type: "route_run", idPrefix: "d2", levelId: "lvl-1", domain: "pipe", size: PVC(2), elevationMm: 8 * FT, system: SAN, from: { kind: "run_end", elementId: "vh-s1", port: "end" }, points: [{ x: 30 * FT, y: 5 * FT }, { x: 36 * FT, y: 5 * FT }] });
    expect(r).toMatchObject({ ok: false, error: { code: "profile_incompatible", message: expect.stringMatching(/is on Vent; continue it on that system/) } });
  });

  it("still refuses cold water continuing from the stack's open top", () => {
    const m = stack();
    const r = run(m, { ...stackVent(3), size: { shape: "pipe", nominalMm: 3 * IN, material: "pvc" }, system: { id: "cw-1", kind: "domestic_cold_water" } } as Command);
    expect(r).toMatchObject({ ok: false, error: { code: "profile_incompatible", message: expect.stringMatching(/is on Sanitary; continue it on that system/) } });
  });
});

describe("how a vent meets its drain, and what ends it (#1112 review)", () => {
  const codes = (m: ModelState) => checkVentConnections(m).map((f) => [f.code, f.severity, f.anchorId]);

  it("a vent off the top of the trap arm into a valve: the takeoff is fine, and the valve is left to the air admittance valve rule", () => {
    const before = sinkAndValve();
    expect(checkVentConnections(before)).toEqual([]);
    const m = commit(before, ventRiser(before, VENT));
    expect(codes(m)).toEqual([]);
  });

  it("lint: the takeoff rule reports once under the vent system, and the valve is reported by air-admittance-valve-check alone", () => {
    const before = sinkAndValve();
    const side = commit(before, { type: "route_run", idPrefix: "sidev", levelId: "lvl-1", domain: "pipe", size: PVC(2), elevationMm: 1.5 * FT, system: VENT, from: { kind: "run_branch", segmentId: trapArm(before) }, points: [{ x: 4 * FT, y: 0 }, { x: 4 * FT, y: 3 * FT }] });
    const hits = lint(side).filter((f) => f.rule === "vent-takeoff-below-centerline");
    expect(hits.map((f) => [f.severity, [...f.elementIds].sort()])).toEqual([["warning", ["sidev-f1", trapArm(before), VENT.id].sort()]]);
    expect(hits[0]?.fix).toEqual({ tool: "bim_run_script", hint: expect.stringMatching(/routes\.branch\(\{ face: "top" \}\)/) });
    const valve = commit(before, ventRiser(before, VENT));
    const found = lint(valve);
    expect(found.filter((f) => f.rule === "vent-takeoff-below-centerline")).toEqual([]);
    expect(found.map((f) => f.rule)).not.toContain("aav-installation-not-verified");
    expect(found.filter((f) => f.rule === "air-admittance-valve-check").map((f) => [f.subject, f.elementIds[0]])).toEqual([["aav_no_open_air_vent", "aav-1"]]);
    expect(plumbingRules.find((r) => r.id === "air-admittance-valve-check")?.title).toMatch(/listing \(918\.1\), access and ventilation \(918\.5\) and prohibited locations \(918\.8\) are for review/);
  });

  it("a vent off the side of a horizontal drain is flagged; off the top it is not", () => {
    const before = sinkAndValve();
    const side = commit(before, { type: "route_run", idPrefix: "sidev", levelId: "lvl-1", domain: "pipe", size: PVC(2), elevationMm: 1.5 * FT, system: VENT, from: { kind: "run_branch", segmentId: trapArm(before) }, points: [{ x: 4 * FT, y: 0 }, { x: 4 * FT, y: 3 * FT }] });
    const flagged = checkVentConnections(side);
    expect(flagged.map((f) => [f.code, f.severity, f.anchorId])).toEqual([["vent_takeoff_below_centerline", "warning", "sidev-f1"]]);
    expect(flagged[0]?.message).toMatch(/leaves .+ from its side\. A dry vent joins a horizontal drain above the drain's centreline/);
    // Indirect waste is a drain a vent may leave, so the same takeoff is judged there too.
    const indirect = sinkAndValve("indirect_waste");
    const indirectSide = commit(indirect, { type: "route_run", idPrefix: "sidev", levelId: "lvl-1", domain: "pipe", size: PVC(2), elevationMm: 1.5 * FT, system: VENT, from: { kind: "run_branch", segmentId: trapArm(indirect) }, points: [{ x: 4 * FT, y: 0 }, { x: 4 * FT, y: 3 * FT }] });
    expect(checkVentConnections(indirectSide).map((f) => f.code)).toEqual(["vent_takeoff_below_centerline"]);
    const top = commit(before, { type: "route_run", idPrefix: "topv", levelId: "lvl-1", domain: "pipe", size: PVC(2), elevationMm: 4 * FT, system: VENT, from: { kind: "run_branch", segmentId: trapArm(before), face: "top" }, points: [{ x: 4 * FT, y: 0 }, { x: 4 * FT, y: 3 * FT }] });
    expect(checkVentConnections(top)).toEqual([]);
  });

  it("a vent off the side of an upright stack is not judged, and a drain branch on a drain is not a vent", () => {
    let m: ModelState = { modelId: "stack-side-1112", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    m = commit(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
    m = commit(m, { type: "route_run", idPrefix: "stk", levelId: "lvl-1", domain: "pipe", size: PVC(3), elevationMm: -1 * FT, system: SAN, flow: "against_points", points: [{ x: -10 * FT, y: 0 }, { x: 0, y: 0, elevationMm: 9 * FT }] });
    m = commit(m, { type: "route_run", idPrefix: "wc", levelId: "lvl-1", domain: "pipe", size: PVC(3), elevationMm: 1 * FT, system: SAN, points: [{ x: 6 * FT, y: 0 }, { x: 0, y: 0 }], to: { kind: "run_branch", segmentId: "stk-s2" } });
    m = commit(m, { type: "route_run", idPrefix: "bv", levelId: "lvl-1", domain: "pipe", size: PVC(2), elevationMm: 6 * FT, system: VENT, from: { kind: "run_branch", segmentId: "stk-s2" }, points: [{ x: 0, y: 0 }, { x: 0, y: 5 * FT }] });
    expect(checkVentConnections(m)).toEqual([]);
  });
});

describe("a vent run's open end joins a named drain with connect_into (#1112)", () => {
  /** A 3 in. sanitary stack 10 ft tall, and a 2 in. vent pipe at 6 ft that stops 2 ft short of its side. */
  function stackAndVent(): ModelState {
    let m: ModelState = { modelId: "connect-into-1112", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    m = commit(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
    m = commit(m, { type: "route_run", idPrefix: "stk", levelId: "lvl-1", domain: "pipe", size: PVC(3), elevationMm: -1 * FT, system: SAN, flow: "against_points", points: [{ x: -10 * FT, y: 0 }, { x: 0, y: 0, elevationMm: 10 * FT }] });
    m = commit(m, { type: "route_run", idPrefix: "vh", levelId: "lvl-1", domain: "pipe", size: PVC(2), elevationMm: 6 * FT, system: VENT, points: [{ x: 12 * FT, y: 0 }, { x: 2 * FT, y: 0 }] });
    return m;
  }

  it("named: the connecting pipe is vent piping, with a vent takeoff hosted on the stack", () => {
    const m = commit(stackAndVent(), { type: "connect_into", from: [{ elementId: "vh-s1", port: "end" }], into: "stk-s2", idPrefix: "ci" });
    const takeoff = elementsOfKind(m.elements, "run_fitting").find((f) => f.host?.segmentId === "stk-s2");
    expect(takeoff).toMatchObject({ systemId: "vent-1" });
    expect(elementsOfKind(m.elements, "run_segment").filter((s) => s.id.startsWith("ci")).map((s) => s.systemId)).toEqual(expect.arrayContaining(["vent-1"]));
    expect(elementsOfKind(m.elements, "run_segment").filter((s) => s.id.startsWith("ci")).every((s) => s.systemId === "vent-1")).toBe(true);
    expect(validateModel(m)).toEqual([]);
    expect(openOn(m, "vh-s1")).toEqual(["start"]);
    expect(runNeighbours(m.elements, "stk-s2")).not.toContain(takeoff?.id);
  });

  it("nearest keeps to the end's own system: it does not pick the drain", () => {
    const r = run(stackAndVent(), { type: "connect_into", from: [{ elementId: "vh-s1", port: "end" }], into: "nearest", idPrefix: "ci" });
    expect(r).toMatchObject({ ok: false, error: { message: expect.stringMatching(/No run of the same system is within/) } });
  });

  it("still refuses a drain's open end joining a named vent run", () => {
    let m = stackAndVent();
    m = commit(m, { type: "route_run", idPrefix: "d2", levelId: "lvl-1", domain: "pipe", size: PVC(2), elevationMm: 6 * FT, system: SAN, points: [{ x: 6 * FT, y: 8 * FT }, { x: 6 * FT, y: 2 * FT }] });
    const r = run(m, { type: "connect_into", from: [{ elementId: "d2-s1", port: "end" }], into: "vh-s1", idPrefix: "ci" });
    expect(r).toMatchObject({ ok: false, error: { message: expect.stringMatching(/is on Vent, a different system from the end of/) } });
  });
});

describe("licensed review probes on the merged tree (#1112)", () => {
  /** The sink and its trap arm with no valve: the trap is vented only by what a test routes. */
  function sinkOnly(): ModelState {
    let m = sinkAndValve();
    m = commit(m, { type: "delete_elements", ids: ["aav-1"], policy: "disconnect" });
    return m;
  }

  it("a vent off the side of the trap arm is flagged and does not vent the trap (finding 2)", () => {
    const before = sinkOnly();
    expect(unventedTraps(before)).toEqual(["sink-1"]);
    const side = commit(before, { type: "route_run", idPrefix: "sv", levelId: "lvl-1", domain: "pipe", size: PVC(2), elevationMm: 1.5 * FT, system: VENT, from: { kind: "run_branch", segmentId: trapArm(before) }, points: [{ x: 3 * FT, y: 0 }, { x: 3 * FT, y: 2 * FT }, { x: 3 * FT, y: 2 * FT, elevationMm: 9 * FT }] });
    expect(checkVentConnections(side).map((f) => f.code)).toEqual(["vent_takeoff_below_centerline"]);
    expect(unventedTraps(side)).toEqual(["sink-1"]);
    expect(analyzeVentLayout(side).fixtures.find((fixture) => fixture.fixtureId === "sink-1")?.ventedBy).toBe(null);
    // The same vent taken off the top does vent the trap.
    const top = commit(before, { type: "route_run", idPrefix: "tv", levelId: "lvl-1", domain: "pipe", size: PVC(2), elevationMm: 9 * FT, system: VENT, from: { kind: "run_branch", segmentId: trapArm(before), face: "top" }, points: [{ x: 3 * FT, y: 0 }] });
    expect(checkVentConnections(top)).toEqual([]);
    expect(unventedTraps(top)).toEqual([]);
    expect(analyzeVentLayout(top).fixtures.find((fixture) => fixture.fixtureId === "sink-1")?.ventedBy).toBe("dry");
  });

  it("probe A: a vent off the bottom of the trap arm is flagged and does not vent the trap", () => {
    const before = sinkOnly();
    const bottom = run(before, { type: "route_run", idPrefix: "bv", levelId: "lvl-1", domain: "pipe", size: PVC(2), elevationMm: 0.5 * FT, system: VENT, from: { kind: "run_branch", segmentId: trapArm(before), face: "bottom" }, points: [{ x: 3 * FT, y: 2 * FT }, { x: 3 * FT, y: 2 * FT, elevationMm: 9 * FT }] });
    if (!bottom.ok) {
      // Refused by geometry is also a pass for this probe: no bottom vent reaches the trap.
      expect(bottom.error.code).toMatch(/unsupported_geometry|min_straight_length|invalid_value/);
      return;
    }
    expect(checkVentConnections(bottom.model).map((f) => [f.code, f.message.match(/from its (\w+)/)?.[1]])).toEqual([["vent_takeoff_below_centerline", "bottom"]]);
    expect(unventedTraps(bottom.model)).toEqual(["sink-1"]);
    expect(analyzeVentLayout(bottom.model).fixtures.find((fixture) => fixture.fixtureId === "sink-1")?.ventedBy).toBe(null);
  });

  it("probe B: a vent 25 ft down a 1-1/2 in. trap arm is flagged by the trap arm length rule (Table 909.1, 6 ft)", () => {
    let m: ModelState = { modelId: "probe-b", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    m = commit(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
    const lav = { ...SINK, familyName: "Lavatory", typeValues: { dfu: 1 }, connectors: SINK.connectors.map((c) => ({ ...c, diameter: 1.5 * IN })) };
    m = commit(m, { type: "place_part", partId: "lav-1", typeId: "pt-lav", partType: lav, levelId: "lvl-1", position: { x: 0, y: 0 }, offsetMm: 3 * FT, rotationDeg: 0, mark: "L-1", values: {} });
    m = commit(m, { type: "route_run", idPrefix: "arm", levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: 1.5 * FT, system: SAN, from: { kind: "part", partId: "lav-1", connectorId: "waste" }, points: [{ x: 0, y: 0, elevationMm: 1.5 * FT }, { x: 30 * FT, y: 0 }] });
    const arm = elementsOfKind(m.elements, "run_segment").find((s) => s.id.startsWith("arm-") && Math.abs(s.end.x - s.start.x) > 20 * FT);
    if (!arm) throw new Error("no trap arm");
    m = commit(m, { type: "route_run", idPrefix: "fv", levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: 9 * FT, system: VENT, from: { kind: "run_branch", segmentId: arm.id, face: "top" }, points: [{ x: 25 * FT, y: 0 }] });
    const findings = analyzeVentLayout(m).findings;
    expect(findings.map((f) => f.code)).toContain("trap_arm_too_long");
  });
});

describe("an air admittance valve straight over a sanitary riser's open top (VPC/IPC 918)", () => {
  /** A lavatory's sanitary riser of `inches` pipe, open at 2'-4 9/16", and a 1½ in. valve `gapIn` above its top. */
  function riserUnderValve(inches: number, gapIn: number): ModelState {
    const valve: PartTypeDefinition = { ...AAV, typeName: "1½ in.", connectors: AAV.connectors.map((c) => ({ ...c, diameter: 1.5 * IN })) };
    let m: ModelState = { modelId: "aav-riser-top", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    m = commit(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
    m = commit(m, { type: "route_run", idPrefix: "lav", levelId: "lvl-1", domain: "pipe", size: PVC(inches), elevationMm: 1 * FT, system: SAN, points: [{ x: 0, y: 0 }, { x: 0, y: 0, elevationMm: 725.424 }] });
    m = commit(m, { type: "place_part", partId: "aav-4", typeId: "pt-aav-15", partType: valve, levelId: "lvl-1", position: { x: 0, y: 0 }, offsetMm: 725.424 + gapIn * IN, rotationDeg: 0, mark: "AAV-4C-L", values: {} });
    return m;
  }
  const upIntoValve = (elevationMm?: number): Command => ({
    type: "route_run", idPrefix: "rv", levelId: "lvl-1", domain: "pipe", size: PVC(1.5), system: VENT, points: [],
    ...(elevationMm !== undefined ? { elevationMm } : {}),
    from: { kind: "run_end", elementId: "lav-s1", port: "end" }, to: { kind: "part", partId: "aav-4", connectorId: "vent_in" },
  });

  it.each([
    [1.5, undefined],
    [1.5, 725.424 + 2 * IN],
    [2, undefined],
  ])("a 1½ in. vent rises straight from a %s in. riser's top into the valve (height %s)", (inches, elevationMm) => {
    const before = riserUnderValve(inches, 4);
    expect(openOn(before, "aav-4")).toEqual(["vent_in"]);
    const m = commit(before, upIntoValve(elevationMm));
    expect(m.elements["rv-s1"]).toMatchObject({ kind: "run_segment", systemId: "vent-1", size: PVC(1.5), start: { x: 0, y: 0, z: 725.424 }, end: { x: 0, y: 0, z: 725.424 + 4 * IN } });
    // A reducer only where the sizes differ.
    const reducers = elementsOfKind(m.elements, "run_fitting").filter((f) => f.id.startsWith("rv-"));
    expect(reducers.map((f) => f.fittingType)).toEqual(inches === 1.5 ? [] : ["transition"]);
    expect(validateModel(m)).toEqual([]);
    expect(openOn(m, "aav-4")).toEqual([]);
    expect(openOn(m, "lav-s1")).toEqual(["start"]);
  });

  it("refuses a valve too close to the riser's top, saying so", () => {
    const r = run(riserUnderValve(1.5, 1), upIntoValve());
    expect(r).toMatchObject({ ok: false, error: { code: "min_straight_length", message: expect.stringMatching(/AAV-4C-L's vent inlet is 0'-1" above the end of .*too short/) } });
  });
});
