/**
 * @jest-environment node
 *
 * #288: a water heater's cold inlet carries the heater's whole hot side. The
 * water sizer caps a small branch at what its fixtures can draw at once, and a
 * node with 10 WSFU or less read as one fixture: the inlet was capped at the
 * Hunter-style fit of the lumped hot side (1.47 × 4.5^0.735 = 4.4 gpm), below
 * the demand curve the hot main is sized on (5.7 gpm on ASHRAE Curve D). The
 * cold pipe into the heater came out smaller than the hot pipe out of it,
 * though they carry the same water.
 *
 * Fails before the fix: the cold inlet carries 4.4 gpm, labelled "all its
 * fixtures at once", while the hot outlet carries 5.7 gpm.
 */
import { DEFAULT_SETTINGS, diagramNodes, planCommit, type Command, type ElementId, type ModelState, type PartTypeDefinition, type RunSize } from "@permitzip/bim-kernel";
import { builtinCalcRegistry } from "@permitzip/bim-calc";
import { waterReportOf, plumbingDiagramGraph, plumbingStarterTypes, type PipeSystemSizing } from "../src";

const registry = builtinCalcRegistry();
const FT = 304.8;
const IN = 25.4;
const BUILTIN = { kind: "builtin", libraryVersion: "heater-inlet-test" } as const;
const BOX = {
  geometry: [{ kind: "box" as const, center: [0, 0, 150] as [number, number, number], size: [300, 300, 300] as [number, number, number] }],
  symbol: [{ kind: "rect" as const, center: [0, 0] as [number, number], size: [300, 300] as [number, number] }],
};
const COPPER_1: RunSize = { shape: "pipe", nominalMm: 1 * IN, material: "copper", spec: "type_l" };

const WATER_SOURCE: PartTypeDefinition = {
  familyName: "Water service entry",
  typeName: "Street main",
  category: "mechanical_equipment",
  typeParams: [],
  typeValues: {},
  instanceParams: [],
  connectors: [{ id: "cw_out", label: "CW", domain: "pipe", systemKind: "domestic_cold_water", position: [0, 0, 0], direction: [1, 0, 0], shape: "round", diameter: 1 * IN, flowDirection: "out" }],
  ...BOX,
  tagFields: ["mark"],
  source: BUILTIN,
};

/** A coupler that is not called a water heater (the same carry applies), ports laid out as the starter tank heater's: both 450 mm up, facing +y. */
const HEAT_EXCHANGER: PartTypeDefinition = {
  familyName: "Plate heat exchanger",
  typeName: "Indirect domestic",
  category: "mechanical_equipment",
  typeParams: [],
  typeValues: {},
  instanceParams: [],
  connectors: [
    { id: "cw", label: "Cold in", domain: "pipe", systemKind: "domestic_cold_water", position: [100, 200, 450], direction: [0, 1, 0], shape: "round", diameter: 1 * IN, flowDirection: "in" },
    { id: "hw", label: "Hot out", domain: "pipe", systemKind: "domestic_hot_water", position: [-100, 200, 450], direction: [0, 1, 0], shape: "round", diameter: 1 * IN, flowDirection: "out" },
  ],
  ...BOX,
  tagFields: ["mark"],
  source: BUILTIN,
};

/** A hot-only fixture of 1.5 WSFU, named so no Table 604.3 row matches: its ceiling is the Hunter-style fit (1.98 gpm). */
const HOT_FIXTURE: PartTypeDefinition = {
  familyName: "Test basin",
  typeName: "Hot only",
  category: "plumbing_fixture",
  typeParams: [],
  typeValues: {},
  instanceParams: [],
  connectors: [{ id: "hw", label: "HW", domain: "pipe", systemKind: "domestic_hot_water", position: [100, 0, 0], direction: [1, 0, 0], shape: "round", diameter: 0.5 * IN, flowDirection: "in", flow: 1.5 }],
  ...BOX,
  tagFields: ["mark"],
  source: BUILTIN,
};

function apply(m: ModelState, cmds: readonly Command[]): ModelState {
  let cur = m;
  for (const command of cmds) {
    const d = planCommit(
      cur,
      [],
      { idempotencyKey: `heater-${cur.modelId}-${cur.revision}-${command.type}`, baseRevision: cur.revision, actor: { id: "eng", name: "Engineer", kind: "human" }, command },
      () => "2026-12-01T12:00:00.000Z",
      [],
    );
    if (!d.ok) throw new Error(`${command.type}: ${d.error.message}`);
    cur = d.model;
  }
  return cur;
}

function size(model: ModelState, systemId: string): PipeSystemSizing {
  const r = registry.run({ calc: "plumbing.size_system", inputs: { system_id: systemId }, model, state: "VA" });
  if (!r.ok) throw new Error(r.reason);
  return r.run.detail as PipeSystemSizing;
}

function tankHeater(): { readonly typeId: string; readonly def: PartTypeDefinition } {
  const t = plumbingStarterTypes("test").find((e) => e.id === "builtin:plumbing-water-heater-tank@1");
  if (!t) throw new Error("no starter tank heater");
  return { typeId: t.id, def: t.definition };
}

/**
 * Street main → the heater's cold inlet; the heater's hot outlet → three 1.5 WSFU hot fixtures (4.5 WSFU hot side).
 * The heater sits 550 mm up so its ports (450 mm above its base) meet the 1000 mm pipe. The cold main comes in
 * from the west at y = 4 ft; the hot main runs west at y = 2 ft to the fixtures, its branches south, so no pipes cross.
 */
function heaterModel(heater: { readonly typeId: string; readonly def: PartTypeDefinition }, basin = HOT_FIXTURE): ModelState {
  const hw = (prefix: string, to: string, from: unknown, points: Array<{ x: number; y: number }>): Command =>
    ({
      type: "route_run",
      idPrefix: prefix,
      levelId: "L1",
      domain: "pipe",
      size: COPPER_1,
      elevationMm: 1000,
      system: { id: "sys-hw", kind: "domestic_hot_water", name: "HW" },
      points,
      from,
      to: { kind: "part", partId: to, connectorId: "hw" },
    }) as Command;
  const fromHeater = { kind: "part", partId: "wh", connectorId: "hw" };
  const fromMain = { kind: "run_branch", segmentId: "hw1-s2" as ElementId };
  return apply({ modelId: "heater-inlet", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS }, [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    { type: "place_part", partId: "src", typeId: "t:src", partType: WATER_SOURCE, levelId: "L1", position: { x: 0, y: 4 * FT }, offsetMm: 1000, mark: "WS-1" },
    { type: "place_part", partId: "wh", typeId: heater.typeId, partType: heater.def, levelId: "L1", position: { x: 10 * FT, y: 0 }, offsetMm: 550, mark: "WH-1" },
    { type: "place_part", partId: "f1", typeId: "t:basin", partType: basin, levelId: "L1", position: { x: -10 * FT, y: 2 * FT }, offsetMm: 1000, mark: "B-1" },
    { type: "place_part", partId: "f2", typeId: "t:basin", partType: basin, levelId: "L1", position: { x: -10 * FT, y: -1 * FT }, offsetMm: 1000, mark: "B-2" },
    { type: "place_part", partId: "f3", typeId: "t:basin", partType: basin, levelId: "L1", position: { x: -10 * FT, y: -4 * FT }, offsetMm: 1000, mark: "B-3" },
    {
      type: "route_run",
      idPrefix: "cw",
      levelId: "L1",
      domain: "pipe",
      size: COPPER_1,
      elevationMm: 1000,
      system: { id: "sys-cw", kind: "domestic_cold_water", name: "CW" },
      points: [{ x: 10 * FT + 100, y: 4 * FT }],
      from: { kind: "part", partId: "src", connectorId: "cw_out" },
      to: { kind: "part", partId: "wh", connectorId: "cw" },
    },
    hw("hw1", "f1", fromHeater, [{ x: 10 * FT - 100, y: 2 * FT }]),
    hw("hw2", "f2", fromMain, [{ x: 2 * FT, y: 2 * FT }, { x: 2 * FT, y: -1 * FT }]),
    hw("hw3", "f3", fromMain, [{ x: 6 * FT, y: 2 * FT }, { x: 6 * FT, y: -4 * FT }]),
    { type: "set_system_design", systemId: "sys-cw", design: { pipe: { demandCurve: "ashrae_d" } } },
    { type: "set_system_design", systemId: "sys-hw", design: { pipe: { demandCurve: "ashrae_d" } } },
  ]);
}

describe("#288: a heater's cold inlet sizes on the flow of the hot side it feeds", () => {
  it.each([
    ["the starter tank water heater", tankHeater],
    ["a plate heat exchanger", () => ({ typeId: "t:hx", def: HEAT_EXCHANGER })],
  ])("%s with a 4.5 WSFU hot side: the cold inlet carries the hot outlet's 5.7 gpm, not a one-fixture cap", (_name, heater) => {
    const m = heaterModel(heater());
    // A cold-only view must still follow changes to the hot fixtures that feed its inlet label.
    const graph = plumbingDiagramGraph(m.elements, { systemKinds: ["domestic_cold_water"] });
    const inlet = diagramNodes(graph).find((n) => n.elementId === "wh");
    expect(inlet?.lines.map((l) => l.text)).toContain("4.5 WFU");
    expect(graph.reads).toContain("f1");
    const cw = size(m, "sys-cw");
    const hw = size(m, "sys-hw");
    const outlet = hw.proposals.find((p) => p.segmentId === "hw1-s1");
    if (!outlet) throw new Error(`no proposal for the hot outlet: ${hw.proposals.map((p) => p.segmentId)}`);
    // The hot outlet: 4.5 WSFU on Curve D, 5.7 gpm (three fixtures at 1.98 gpm each would draw 5.9, so no cap).
    expect(outlet.carries).toBe("4.5 WSFU, 5.7 gpm");
    expect(outlet.demandBasis).toBe("hunter_main");
    // Every piece of the cold pipe into the heater carries the same water: same units, flow and basis, not "all its fixtures at once".
    // (Its size may still differ: cold water is allowed 8 ft/s here, hot 5 ft/s.)
    expect(cw.proposals.length).toBeGreaterThan(0);
    for (const inlet of cw.proposals) {
      expect([inlet.segmentId, inlet.carries, inlet.demandBasis]).toEqual([inlet.segmentId, outlet.carries, "hunter_main"]);
    }
  });

  it("tracks the outlet system's fixture table at the cold inlet when the basin has no declared flow", () => {
    const basin = { ...HOT_FIXTURE, connectors: HOT_FIXTURE.connectors.map(({ flow: _flow, ...c }) => c) };
    const m = apply(heaterModel(tankHeater(), basin), [
      { type: "set_system_design", systemId: "sys-hw", design: { pipe: { fixtureTable: [{ fixture: "Test basin", wsfu: 2 }] } } },
    ]);
    expect(waterReportOf(m.elements, "sys-hw")?.totalFixtureUnits).toBe(6);
    expect(waterReportOf(m.elements, "sys-cw")?.totalFixtureUnits).toBe(6);
    const graph = plumbingDiagramGraph(m.elements, { systemKinds: ["domestic_cold_water"] });
    expect(graph.reads).toContain("sys-hw");
    expect(diagramNodes(graph).find(n => n.elementId === "wh")?.lines.map(l => l.text)).toContain("6 WFU");
  });

  it("still caps a small branch to a fixture at what it can draw (the one-fixture rule is kept)", () => {
    const hw = size(heaterModel(tankHeater()), "sys-hw");
    const twig = hw.proposals.find((p) => p.segmentId.startsWith("hw2-"));
    expect(twig?.carries).toBe("1.5 WSFU, 2 gpm (all its fixtures at once)");
    expect(twig?.demandBasis).toBe("fixture_sum_branch");
  });
});
