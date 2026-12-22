// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * The duct pressure report counts what is entered for the parts on a path:
 * an inline damper the air passes through and the diffuser the path ends on.
 * Every expected number is worked by hand here (the entered drop scaled by
 * the square of the flow ratio, or C times a velocity pressure computed from
 * the connector's area and standard air), not read back from the engine.
 *
 * Fails on the code before this change: every part on a path added zero, the
 * report had no way to say which parts it left out, and a value entered on a
 * part did not invalidate the cached report.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import {
  DEFAULT_SETTINGS,
  builtinPartType,
  insertPartOnRun,
  planCommit,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type PartTypeDefinition,
} from "@permitzip/bim-kernel";
import { builtinCalcRegistry } from "@permitzip/bim-calc";
import { hvacSystemSchematicGraph } from "../src/diagrams/hvac-system-schematic";
import { airSchematicGraph, layoutAirSchematic } from "../src/diagrams/air-schematic";
import { PA_PER_IN_WC, PressureEngine, partPressureEntry, systemPressure, type SystemPressureReport } from "../src";

const FT = 304.8;
const IN = 25.4;
const M3S_PER_CFM = 0.00047194745;
/** Standard air at sea level and 20 °C, the system's default design air. */
const RHO = 101_325 / (287.05 * 293.15);

const RTU = builtinPartType("builtin:rtu-5-ton@1");
const SD = builtinPartType("builtin:supply-diffuser-24@1");
let n = 0;

function commit(model: ModelState, command: Command): ModelState {
  // Every peer reads every feature, as on a current model server.
  const d = withUpgradePolicy(() => true, () => planCommit(model, [], { idempotencyKey: `pl-${++n}-key`, baseRevision: model.revision, actor: { id: "sam", name: "Sam", kind: "human" }, command }, () => "2026-12-20T00:00:00.000Z"));
  if (!d.ok) throw new Error(`${command.type}: ${d.error.message}`);
  return d.model;
}

/** A 14x10 inline volume damper as a library would draw one. `typeParams` adds the pressure drop the type carries, if any. */
function damperType(extra: Pick<PartTypeDefinition, "typeParams" | "typeValues"> = { typeParams: [], typeValues: {} }): PartTypeDefinition {
  return {
    familyName: "Volume damper",
    typeName: "14x10",
    category: "duct_accessory",
    typeParams: [...extra.typeParams],
    typeValues: { ...extra.typeValues },
    instanceParams: [],
    tagFields: ["mark"],
    connectors: [
      { id: "in", label: "Inlet", domain: "duct", systemKind: "supply_air", position: [-75, 0, 0], direction: [-1, 0, 0], shape: "rect", width: 14 * IN, height: 10 * IN, flowDirection: "in" },
      { id: "out", label: "Outlet", domain: "duct", systemKind: "supply_air", position: [75, 0, 0], direction: [1, 0, 0], shape: "rect", width: 14 * IN, height: 10 * IN, flowDirection: "out" },
    ],
    geometry: [{ kind: "box", center: [0, 0, 0], size: [150, 14 * IN, 10 * IN] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [150, 14 * IN] }],
    source: { kind: "builtin", libraryVersion: "test" },
  };
}

/**
 * RTU-1 → 14x10 trunk → SD-1 at its end (150 CFM), with VD-1 cut into the
 * trunk; a tap off the trunk → 8" round branch → SD-2 (150 CFM). The damper
 * sits downstream of the tap, so it carries SD-1's 150 CFM only.
 */
function system(damper: PartTypeDefinition = damperType()): ModelState {
  if (!RTU || !SD) throw new Error("starter library");
  let m: ModelState = { modelId: "part-losses", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  m = commit(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
  m = commit(m, { type: "place_part", partId: "rtu", typeId: RTU.id, partType: RTU.definition, levelId: "lvl-1", position: { x: 0, y: 0 }, offsetMm: 12 * FT, mark: "RTU-1" });
  m = commit(m, { type: "place_part", partId: "sd-a", typeId: SD.id, partType: SD.definition, levelId: "lvl-1", position: { x: 30 * FT, y: 0 }, offsetMm: 8 * FT, mark: "SD-1" });
  m = commit(m, { type: "place_part", partId: "sd-b", typeId: SD.id, levelId: "lvl-1", position: { x: 10 * FT, y: 6 * FT }, offsetMm: 8 * FT, mark: "SD-2" });
  const SA = { id: "sys-sa", kind: "supply_air" as const, name: "Supply Air 1" };
  m = commit(m, { type: "route_run", idPrefix: "trunk", levelId: "lvl-1", domain: "duct", size: { shape: "rect", width: 14 * IN, height: 10 * IN }, elevationMm: 10 * FT, system: SA, points: [], from: { kind: "part", partId: "rtu", connectorId: "supply" }, to: { kind: "part", partId: "sd-a", connectorId: "neck" } });
  m = commit(m, { type: "route_run", idPrefix: "br", levelId: "lvl-1", domain: "duct", size: { shape: "round", diameter: 8 * IN }, elevationMm: 10 * FT, system: SA, points: [{ x: 8 * FT, y: 0 }, { x: 8 * FT, y: 6 * FT }], from: { kind: "run_branch", segmentId: "trunk-s2" }, to: { kind: "part", partId: "sd-b", connectorId: "neck" } });
  const trunk = m.elements["trunk-s2"];
  if (trunk?.kind !== "run_segment") throw new Error("trunk");
  // 20 ft along the trunk from its start: past the tap at 8 ft.
  const plan = insertPartOnRun(m, { runId: trunk.id, atMm: 20 * FT - trunk.start.x, partDefinitionId: "t-vd", partType: damper, idPrefix: "vd", mark: "VD-1" });
  if ("refused" in plan) throw new Error(plan.refused);
  for (const c of plan) m = commit(m, c);
  return m;
}

const report = (m: ModelState): SystemPressureReport => {
  const r = systemPressure(m, "sys-sa");
  if (!r) throw new Error("no report");
  return r;
};
const setValues = (m: ModelState, id: string, values: Record<string, number | null>): ModelState => commit(m, { type: "set_element_values", elementIds: [id], values });
const endPa = (r: SystemPressureReport, label: string): number => r.ends.find((e) => e.label === label)?.pathPa ?? NaN;

// Before any fixture is built: the describe bodies below build theirs as they are collected.
installFirstPartyAddOns();

describe("a supply trunk awaiting its unit", () => {
  // The lateral's ids sort before the trunk. A run hint only finds the component.
  function openTrunk(reverse: boolean, through = true): ModelState {
    if (!SD) throw new Error("starter library");
    let m: ModelState = { modelId: "loose-end", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    m = commit(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
    const route = { type: "route_run", levelId: "lvl-1", domain: "duct", elevationMm: 10 * FT, system: { id: "sys-sa", kind: "supply_air", name: "Supply" } } as const;
    const origin = { x: 0, y: 0 };
    const end = { kind: "part", partId: "sd-a", connectorId: "neck" } as const;
    m = commit(m, { type: "place_part", partId: "sd-b", typeId: SD.id, partType: SD.definition, levelId: "lvl-1", position: { x: 12 * FT, y: 9 * FT }, offsetMm: 8 * FT, mark: "SD-B" });
    if (through) m = commit(m, { type: "place_part", partId: "sd-a", typeId: SD.id, levelId: "lvl-1", position: { x: 25 * FT, y: 0 }, offsetMm: 8 * FT, mark: "SD-A" });
    m = commit(m, { ...route, idPrefix: "trunk", size: { shape: "rect", width: 14 * IN, height: 10 * IN },
      points: through ? [origin] : [origin, { x: 25 * FT, y: 0 }], ...(through ? reverse ? { from: end } : { to: end } : {}) });
    return commit(m, { ...route, idPrefix: "branch", size: { shape: "round", diameter: 8 * IN },
      points: [{ x: 12 * FT, y: 0 }, { x: 12 * FT, y: 9 * FT }], from: { kind: "run_branch", segmentId: reverse ? "trunk-s2" : "trunk-s1" }, to: { kind: "part", partId: "sd-b", connectorId: "neck" } });
  }

  it.each([false, true])("starts at the only open port, including when drawn backwards (%s)", (reverse) => {
    const m = openTrunk(reverse);
    const id = reverse ? "trunk-s2" : "trunk-s1";
    const r = systemPressure(m, "sys-sa", { hint: "branch-s1" });
    expect(r?.rootId).toBe(id);
    expect(r?.hasFan).toBe(false);
    expect(r?.requiredEspPa).toBeNull();
    expect(r?.requiredEspInWc).toBeNull();
    expect(r?.totalInWc).toBeCloseTo((r?.totalPa ?? 0) / PA_PER_IN_WC, 4);
    expect(r?.criticalPath[0]?.elementId).toBe(id);
    const main = r?.elements[id];
    if (main?.kind !== "segment") throw new Error("missing trunk");
    expect(main.stretches.map(s => s.flowCfm)).toEqual([300, 150]);
    const first = main.stretches[0]!;
    expect(first.toMm - first.fromMm).toBeCloseTo(12 * FT, 1);
    // Independent Darcy–Weisbach check. At 300 cfm through 14 x 10 in,
    // Dh = 0.2963 m, V = 1.568 m/s and Colebrook f = 0.02415 for this duct.
    expect(first.lossPa).toBeCloseTo(0.441, 2);
    const ran = builtinCalcRegistry().run({ calc: "mech.duct_system_pressure", inputs: { system_id: "sys-sa" }, model: m });
    if (!ran.ok) throw new Error(ran.reason);
    expect(ran.run.values.find(v => v.key === "required_esp_in_wc")).toBeUndefined();
    expect(ran.run.detail).toMatchObject({ requiredEspPa: null, requiredEspInWc: null, totalPa: r?.totalPa });
    expect(ran.run.values.find(v => v.key === "total_pa")?.value).toBe(r?.totalPa);
  });

  it("does not infer a single inlet if both ends of the main are open", () => {
    const r = report(openTrunk(false, false));
    expect(r.hasFan).toBe(false);
    expect(r.warnings.join(" ")).toContain("no unique open");
  });
});

describe("parts with nothing entered", () => {
  const m = system();
  const r = report(m);

  it("add zero, and one warning names every part the total leaves out", () => {
    expect(r.calculable).toBe(true);
    expect(r.criticalPath.every((s) => m.elements[s.elementId]?.kind !== "part")).toBe(true);
    expect(r.totalPa).toBeCloseTo(r.criticalPath.reduce((a, s) => a + s.lossPa, 0), 2);
    expect(r.partsWithoutDrop.map((p) => p.elementId).sort()).toEqual(["sd-a", "sd-b", "vd-part"]);
    const about = r.warnings.filter((w) => w.includes("no pressure drop"));
    expect(about).toEqual(["3 parts on Supply Air 1 carry no pressure drop: SD-1, SD-2, VD-1, so the total leaves them out. Enter each one's pressure drop at its airflow, or a loss coefficient, to count it."]);
  });

  it("the fan is never asked for a drop, an inline part is not a path end, and every end is listed once", () => {
    expect(r.partIds).toEqual(["rtu", "sd-a", "sd-b", "vd-part"]);
    expect(r.partsWithoutDrop.some((p) => p.elementId === "rtu")).toBe(false);
    expect(r.ends.map((e) => e.label).sort()).toEqual(["SD-1", "SD-2"]);
  });
});

describe("a worked example: a rated drop on the damper and on each diffuser", () => {
  const bare = system();
  const before = report(bare);
  // VD-1: the catalog gives 0.05 in. w.g. at 300 CFM; it carries SD-1's 150 CFM.
  // SD-1 and SD-2: 0.08 in. w.g. at their 150 CFM design airflow.
  let m = setValues(bare, "vd-part", { "mechanical.pressure_drop": 0.05, "mechanical.pressure_drop_airflow": 300 });
  m = setValues(m, "sd-a", { "mechanical.pressure_drop": 0.08 });
  m = setValues(m, "sd-b", { "mechanical.pressure_drop": 0.08 });
  const after = report(m);
  const damperPa = 0.05 * (150 / 300) ** 2 * PA_PER_IN_WC; // 0.0125 in. w.g. = 3.114 Pa
  const diffuserPa = 0.08 * PA_PER_IN_WC; // 19.927 Pa

  it("each part's loss is the entered drop scaled by the square of the flow ratio", () => {
    expect(damperPa).toBeCloseTo(3.1136, 3);
    expect(diffuserPa).toBeCloseTo(19.9271, 3);
    const vd = after.elements["vd-part"];
    expect(vd).toMatchObject({ kind: "part", label: "VD-1 volume damper", position: "inline", connectorId: "in", flowCfm: 150, basis: "rated_drop", ratedDropInWc: 0.05, ratedFlowCfm: 300, source: "instance" });
    expect(vd?.lossPa).toBeCloseTo(damperPa, 3);
    const sd = after.elements["sd-a"];
    expect(sd).toMatchObject({ kind: "part", label: "SD-1 ceiling diffuser", position: "terminal", connectorId: "neck", flowCfm: 150, basis: "rated_drop", ratedDropInWc: 0.08, source: "instance" });
    expect(sd).not.toHaveProperty("ratedFlowCfm");
    expect(sd?.lossPa).toBeCloseTo(diffuserPa, 3);
  });

  it("every path end's total grows by the parts on that path, and by nothing else", () => {
    expect(endPa(after, "SD-1") - endPa(before, "SD-1")).toBeCloseTo(damperPa + diffuserPa, 2);
    expect(endPa(after, "SD-2") - endPa(before, "SD-2")).toBeCloseTo(diffuserPa, 2);
    // Duct friction and routed fittings are untouched.
    for (const [id, e] of Object.entries(before.elements)) expect(after.elements[id]?.lossPa).toBe(e.lossPa);
  });

  it("the critical path lists the parts as steps and its total is the fan's ESP", () => {
    const worst = endPa(after, "SD-1") >= endPa(after, "SD-2") ? "SD-1" : "SD-2";
    expect(after.requiredEspPa).toBeCloseTo(Math.max(endPa(after, "SD-1"), endPa(after, "SD-2")), 3);
    expect(after.requiredEspInWc).toBeCloseTo(after.totalPa / PA_PER_IN_WC, 4);
    const last = after.criticalPath[after.criticalPath.length - 1];
    expect(last?.label).toBe(worst === "SD-1" ? "SD-1 ceiling diffuser" : "SD-2 ceiling diffuser");
    expect(last?.lossPa).toBeCloseTo(diffuserPa, 3);
    expect(last?.cumulativePa).toBeCloseTo(after.totalPa, 2);
    expect(after.criticalPath.reduce((a, s) => a + s.lossPa, 0)).toBeCloseTo(after.totalPa, 2);
    expect(after.criticalPath.some((s) => s.label === "VD-1 volume damper")).toBe(worst === "SD-1");
    expect(after.partsWithoutDrop).toEqual([]);
    expect(after.warnings.some((w) => w.includes("no pressure drop"))).toBe(false);
  });

  it("a part still without a value stays in the warning, alone", () => {
    const partly = report(setValues(m, "sd-b", { "mechanical.pressure_drop": null }));
    expect(partly.warnings.filter((w) => w.includes("no pressure drop"))).toEqual(["1 part on Supply Air 1 carries no pressure drop: SD-2, so the total leaves it out. Enter each one's pressure drop at its airflow, or a loss coefficient, to count it."]);
  });

  it("the calc a script runs and the air schematic's unit summary read the same total", () => {
    const ran = builtinCalcRegistry().run({ calc: "mech.duct_system_pressure", inputs: { system_id: "sys-sa" }, model: m });
    if (!ran.ok) throw new Error(ran.reason);
    const run = ran.run;
    const value = (key: string) => run.values.find((v) => v.key === key)?.value;
    expect(value("required_esp_in_wc")).toBe(after.requiredEspInWc);
    expect(value("part_loss_in_wc")).toBeCloseTo(after.criticalPath.filter((s) => m.elements[s.elementId]?.kind === "part").reduce((a, s) => a + s.lossPa, 0) / PA_PER_IN_WC, 3);
    expect(value("parts_without_pressure_drop")).toBe(0);
    expect(run.steps.map((s) => s.label)).toEqual(after.criticalPath.map((s) => s.label));
    const rtu = airSchematicGraph(m.elements).roots.find((root) => root.name === "RTU-1");
    if (after.requiredEspInWc === null) throw new Error("Expected connected unit pressure");
    expect(rtu?.lines.map((l) => l.text).join(" ")).toContain(`REQ ESP ${after.requiredEspInWc.toFixed(2)} in.w.g.`);
  });

  it("prints the same rating and loss in both air diagrams, and compares before rounding", () => {
    const fan = m.elements["rtu"];
    if (fan?.kind !== "part") throw new Error("Expected a rooftop unit");
    const rated = (static_pressure: number) => ({ ...m.elements, [fan.id]: { ...fan, values: { ...fan.values, static_pressure } } });
    const elements = rated(0.5);
    const graph = airSchematicGraph(elements, {}, { units: "metric" });
    expect(graph.roots[0]?.lines.map(l => l.text)).toContain(`ESP ${after.totalPa.toFixed(1)} / 124.5 Pa OK`);
    const equipment = hvacSystemSchematicGraph(elements, {}, { units: "metric" });
    expect(equipment.roots.find(r => r.elementId === fan.id)?.lines.map(l => l.text).join(" ")).toContain("124.5 Pa");
    const drawn = layoutAirSchematic(graph.roots, { elements, units: "metric", highlightCriticalPath: true });
    const text = drawn.items.flatMap(i => i.shape === "text" ? i.lines.map(l => l.text) : []);
    expect(text).toContain("ΔP 3.1 Pa");
    expect(text).toContain(`CRIT · ΔP ${after.totalPa.toFixed(1)} Pa`);
    // A small shortfall may be invisible at printed precision in either system.
    const exact = after.totalPa / PA_PER_IN_WC;
    for (const units of ["metric", "imperial"] as const) {
      const label = (rating: number) => airSchematicGraph(rated(rating), {}, { units }).roots[0]?.lines.map(l => l.text).join(" ");
      expect(label(exact)).toContain(" OK");
      expect(label(exact - 0.00001)).toContain(" OVER");
    }
  });

  it("the air schematic draws the inline damper once, with the pressure drop counted for it", () => {
    const graph = airSchematicGraph(m.elements);
    const stations: { name: string; elementId: string | null; children: number }[] = [];
    const visit = (n: (typeof graph.roots)[number]): void => {
      stations.push({ name: n.name, elementId: n.elementId, children: n.children.length });
      n.children.forEach(visit);
    };
    graph.roots.forEach(visit);
    const dampers = stations.filter((s) => s.elementId === "vd-part");
    expect(dampers).toHaveLength(1);
    expect(dampers[0]?.children).toBe(1);
    const drawn = layoutAirSchematic(graph.roots, { elements: m.elements, highlightCriticalPath: true });
    const damperText = drawn.items.flatMap((item) => (item.shape === "text" && item.nodeId === "vd-part#in" ? item.lines.map((l) => l.text) : []));
    // 0.05 in. w.g. at 300 CFM, carrying 150 CFM: 0.0125, printed to two places.
    expect(damperText).toEqual(["VD-1", "ΔP 0.01 in.w.g."]);
    // The fitted schematic prints the flow on the run feeding the damper, clear of its pressure label.
    const feedText = drawn.items.flatMap((item) => (item.shape === "text" && item.nodeId === "piece:vd-part#in" ? item.lines.map((l) => l.text) : []));
    expect(feedText.join(" ")).toContain("150 CFM");
  });
});

describe("a loss coefficient", () => {
  it("is C times the velocity pressure at the part's fan-side connector", () => {
    const m = setValues(system(), "vd-part", { "mechanical.loss_coefficient": 0.52 });
    const vd = report(m).elements["vd-part"];
    // 150 CFM through the damper's 14x10 inlet, standard air.
    const v = (150 * M3S_PER_CFM) / ((14 * IN * 10 * IN) / 1e6);
    const vpPa = (RHO * v * v) / 2;
    expect(vd).toMatchObject({ kind: "part", basis: "loss_coefficient", c: 0.52, connectorId: "in", flowCfm: 150 });
    expect(vd?.kind === "part" ? vd.vpPa : NaN).toBeCloseTo(vpPa, 3);
    expect(vd?.lossPa).toBeCloseTo(0.52 * vpPa, 3);
  });

  it("gives way to an entered pressure drop on the same part", () => {
    const m = setValues(system(), "vd-part", { "mechanical.loss_coefficient": 0.52, "mechanical.pressure_drop": 0.03 });
    expect(report(m).elements["vd-part"]).toMatchObject({ basis: "rated_drop", ratedDropInWc: 0.03 });
  });
});

describe("the value on the part type, and one placement's own", () => {
  const typed = damperType({
    typeParams: [
      { name: "pressure_drop", label: "Air pressure drop", kind: "number", unit: "in_wc", min: 0 },
      { name: "pressure_drop_airflow", label: "Pressure drop rated at", kind: "number", unit: "cfm", min: 0 },
    ],
    typeValues: { pressure_drop: 0.04, pressure_drop_airflow: 150 },
  });

  it("a type's pressure_drop parameter is counted on every placement of the type", () => {
    const m = system(typed);
    const vd = report(m).elements["vd-part"];
    expect(vd).toMatchObject({ kind: "part", source: "type", ratedDropInWc: 0.04, ratedFlowCfm: 150 });
    expect(vd?.lossPa).toBeCloseTo(0.04 * PA_PER_IN_WC, 3);
  });

  it("a value on the placed part wins over its type's", () => {
    const m = setValues(system(typed), "vd-part", { "mechanical.pressure_drop": 0.1 });
    const vd = report(m).elements["vd-part"];
    expect(vd).toMatchObject({ kind: "part", source: "instance", ratedDropInWc: 0.1 });
    // The placement's own entry stands alone: with no rated airflow of its own it is at the design airflow.
    expect(vd).not.toHaveProperty("ratedFlowCfm");
    expect(vd?.lossPa).toBeCloseTo(0.1 * PA_PER_IN_WC, 3);
  });

  it("a type parameter in another pressure unit is converted, not read as inches of water", () => {
    const psi = damperType({ typeParams: [{ name: "pressure_drop", label: "Air pressure drop", kind: "number", unit: "psi", min: 0 }], typeValues: { pressure_drop: 0.002 } });
    const m = system(psi);
    const part = m.elements["vd-part"];
    if (part?.kind !== "part") throw new Error("damper");
    // 1 psi = 6894.757 Pa; 0.002 psi = 13.79 Pa = 0.0554 in. w.g.
    expect(partPressureEntry(m.elements, part)?.dropInWc).toBeCloseTo((0.002 * 6894.757) / PA_PER_IN_WC, 4);
    expect(report(m).elements["vd-part"]?.lossPa).toBeCloseTo(0.002 * 6894.757, 1);
  });

  it("leaves out a rating declared in an incompatible unit", () => {
    const m = system(damperType({
      typeParams: [{ name: "pressure_drop", label: "Unrelated pressure drop input", kind: "number", unit: "kw" }],
      typeValues: { pressure_drop: 0.4 },
    }));
    const part = m.elements["vd-part"];
    if (part?.kind !== "part") throw new Error("damper");
    expect(partPressureEntry(m.elements, part)).toBeNull();
    expect(report(m).partsWithoutDrop).toHaveLength(3);
  });

  it("refuses a value that isn't a number, where it is written", () => {
    expect(() => setValues(system(), "vd-part", { "mechanical.pressure_drop": "lots" as unknown as number })).toThrow(/Air pressure drop is a number in in_wc/);
  });
});

describe("the critical path follows the parts", () => {
  it("a heavy terminal on the shorter path makes that path the critical one", () => {
    const bare = system();
    const before = report(bare);
    const short = endPa(before, "SD-1") < endPa(before, "SD-2") ? "SD-1" : "SD-2";
    const long = short === "SD-1" ? "SD-2" : "SD-1";
    expect(before.criticalPath.length).toBeGreaterThan(0);
    const gapInWc = (endPa(before, long) - endPa(before, short)) / PA_PER_IN_WC;
    const m = setValues(bare, short === "SD-1" ? "sd-a" : "sd-b", { "mechanical.pressure_drop": gapInWc + 0.1 });
    const after = report(m);
    expect(after.requiredEspPa).toBeCloseTo(endPa(before, long) + 0.1 * PA_PER_IN_WC, 2);
    expect(after.criticalPath[after.criticalPath.length - 1]?.label).toBe(`${short} ceiling diffuser`);
  });
});

describe("incremental recalculation", () => {
  it("a value entered on a part, or on its type, recalculates that system; an edit elsewhere reuses the report", () => {
    let m = system();
    if (!SD) throw new Error("starter library");
    // A diffuser that is on no duct system at all.
    m = commit(m, { type: "place_part", partId: "sd-spare", typeId: SD.id, levelId: "lvl-1", position: { x: 0, y: 60 * FT }, offsetMm: 8 * FT, mark: "SD-9" });
    const engine = new PressureEngine();
    const first = engine.report(m, "sys-sa");
    expect(engine.report(m, "sys-sa")).toBe(first);
    expect(engine.stats).toMatchObject({ computed: 1, reused: 1 });

    const elsewhere = setValues(m, "sd-spare", { "mechanical.pressure_drop": 0.2 });
    expect(engine.report(elsewhere, "sys-sa")).toBe(first);
    expect(engine.stats).toMatchObject({ computed: 1, reused: 2 });

    const onPart = setValues(elsewhere, "vd-part", { "mechanical.pressure_drop": 0.05 });
    const second = engine.report(onPart, "sys-sa");
    expect(second).not.toBe(first);
    expect(second?.elements["vd-part"]?.lossPa).toBeCloseTo(0.05 * PA_PER_IN_WC, 3);
    expect(engine.stats).toMatchObject({ computed: 2, reused: 2 });

    // The diffuser type gains a pressure drop: both diffusers on the system change with it.
    const type = onPart.elements[SD.id];
    if (type?.kind !== "part_type") throw new Error("diffuser type");
    const onType = commit(onPart, {
      type: "save_part_types",
      types: [{ typeId: SD.id, definition: { ...type.definition, typeParams: [...type.definition.typeParams, { name: "pressure_drop", label: "Air pressure drop", kind: "number", unit: "in_wc", min: 0 }], typeValues: { ...type.definition.typeValues, pressure_drop: 0.07 } } }],
    });
    const third = engine.report(onType, "sys-sa");
    expect(third).not.toBe(second);
    expect(third?.elements["sd-a"]).toMatchObject({ kind: "part", source: "type", ratedDropInWc: 0.07 });
    expect(third?.elements["sd-b"]?.lossPa).toBeCloseTo(0.07 * PA_PER_IN_WC, 3);
    expect(engine.report(onType, "sys-sa")).toBe(third);
    expect(engine.stats).toMatchObject({ computed: 3, reused: 3, scans: 0 });
  });
});
