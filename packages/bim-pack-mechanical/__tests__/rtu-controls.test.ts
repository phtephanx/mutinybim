// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { asElementId, builtinFormTemplate, evaluateFormSchedule, executeCommand, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { hvacSystemSchematicGraph } from "../src/diagrams/hvac-system-schematic";
import { controlsIndexOf } from "../src/controls/resolve";
import { fieldLogCsv, RECORD_SEQUENCE_TEST, reviewRtu, sequenceProgramOf, type RtuChanges } from "../src";
import { SEQUENCE_READ } from "../src/sequence/reads";
import { RTU_READ, RTU_SIMULATION } from "../src/automation/review";

const model = createShowcaseDemoModel("automation-qa");
/** A field test on a host that stores the record. */
const recorded = (m: ModelState, command: Command) => withUpgradePolicy(() => true, () => executeCommand(m, command));
function configure(changes: RtuChanges, state = model) {
  return executeCommand(state, { type: "mechanical.configure_rtu", equipmentId: "rtu-1", controllerId: "ddc-1", changes });
}
function form(state: ModelState, kind: string) {
  return evaluateFormSchedule(state, { kind, elementId: "rtu-1", template: builtinFormTemplate(kind) });
}
function diagram(state: ModelState, showControls = true) {
  return hvacSystemSchematicGraph(state.elements, { systemScope: "rtu-1", showControls })
    .roots.flatMap(n => n.lines.map(l => l.text)).join(" ");
}

it("requires complete inputs on direct pack reads before diagnosing missing equipment and connections", () => {
  const unit = { equipmentId: "rtu-1" };
  const test = { ...unit, scenarioId: "fan-failure" };
  const slices = { holdsAll: (kind: string) => kind !== "service_link" };
  const commandsOnly = { holdsAll: (kind: string) => kind !== "run_segment" };
  expect(RTU_READ.run(model, unit)).toHaveProperty("refused");
  expect(RTU_READ.run(model, unit, slices)).toMatchObject({ refused: expect.stringMatching(/service_link.*reads.kinds/) });
  expect(RTU_SIMULATION.run(model, test, slices)).toHaveProperty("refused");
  expect(RTU_READ.run(model, unit, commandsOnly)).toMatchObject({ refused: expect.stringContaining("run_segment") });
  expect(RTU_SIMULATION.run(model, test, commandsOnly)).toHaveProperty("steps");
  expect(SEQUENCE_READ.run(model, { unitId: "rtu-1" })).toHaveProperty("refused");
  expect(SEQUENCE_READ.run(model, { unitId: "rtu-1" }, commandsOnly)).toMatchObject({ refused: expect.stringContaining("run_segment") });
  expect(RTU_READ.run(model, unit, { holdsAll: () => true })).toMatchObject({ equipmentId: unit.equipmentId, issues: [] });
});

it("tracks commissioned air paths without invalidating a balance for an unrelated route edit", () => {
  const review = reviewRtu(model.elements, "rtu-1")!;
  const balance = (elements: ModelState["elements"]) => sequenceProgramOf(elements, "rtu-1")!.tests.find(t => t.key === "balance")!;
  const duct = model.elements["ra-loft-s1"];
  const pipe = model.elements["dhw-main-s5"];
  const grille = model.elements["rg-3"];
  if (duct?.kind !== "run_segment" || duct.size.shape !== "rect" || pipe?.kind !== "run_segment" || grille?.kind !== "part") {
    throw Error("Missing Showcase networks");
  }
  const command = {
    type: RECORD_SEQUENCE_TEST, id: "tab-1", unitId: "rtu-1", testKey: "balance", basis: balance(model.elements).basis, result: "fail",
    witness: "Example technician", date: "2026-12-18", observation: "Test fixture air balance.",
  } as const;
  const saved = recorded(model, command);
  if (!saved.ok) throw Error(saved.error.message);
  for (const id of [duct.id, duct.systemId, grille.id, grille.typeId]) expect(saved.readSet[id]).toBe(model.elements[id]?.version);
  expect(saved.readSet[pipe.id]).toBeUndefined();
  const status = (elements: ModelState["elements"]) => balance(elements).status;
  const resized = { ...duct, size: { ...duct.size, width: duct.size.width + 25 }, version: duct.version + 1 };
  const revised = { ...saved.model.elements, [duct.id]: resized };
  expect(reviewRtu(revised, "rtu-1")?.airflow.returnCfm).toBe(review.airflow.returnCfm);
  expect(status(revised)).toBe("retest");
  expect(status({ ...saved.model.elements, [grille.id]: { ...grille, values: { ...grille.values, airflow: 360 } } })).toBe("retest");
  expect(status({ ...saved.model.elements, [pipe.id]: { ...pipe, material: "copper-other", version: pipe.version + 1 } as typeof pipe })).toBe("fail");
  // The same design saved again, as an undo does, was still tested.
  expect(status({ ...saved.model.elements, [duct.id]: { ...duct, version: duct.version + 2 } })).toBe("fail");
  expect(recorded({ ...model, elements: { ...model.elements, [duct.id]: resized } }, command).ok).toBe(false);
});

it("requires the connected exhaust path for a witnessed balance, separately from the design rating", () => {
  const program = (elements: ModelState["elements"]) => sequenceProgramOf(elements, "rtu-1")!;
  const test = (elements: ModelState["elements"], key = "balance") => program(elements).tests.find(t => t.key === key)!;
  const command = {
    type: RECORD_SEQUENCE_TEST, id: "tab-exhaust", unitId: "rtu-1", testKey: "balance", basis: test(model.elements).basis, result: "pass",
    witness: "Example technician", date: "2026-12-22", observation: "Test fixture only.",
  } as const;
  const saved = recorded(model, command);
  if (!saved.ok) throw Error(saved.error.message);
  expect(test(saved.model.elements).status).toBe("pass");
  for (const id of ["ea-l2-s1", "ea-stack-s1", "eg-1", "eg-2", "ea-disch-s1", "gv-1"]) {
    expect(saved.readSet[id]).toBe(model.elements[id]?.version);
    const elements = { ...saved.model.elements };
    delete elements[id];
    expect(test(elements).status).toBe("retest");
    expect(test(elements).open.join(" ")).toMatch(/exhaust/i);
    expect(test(elements, "exhaust").open.join(" ")).toMatch(/exhaust/i);
    expect(test(elements, "occupied").open.join(" ")).toMatch(/exhaust/i);
    expect(program(elements).balance?.rows[0]?.exhaust).toBe(300);
    expect(reviewRtu(elements, "rtu-1")?.integration.exhaustCfm).toBeNull();
    const retry = { ...command, id: "another-result" };
    expect(recorded({ ...saved.model, elements }, retry).ok).toBe(false);
    expect(recorded({ ...saved.model, elements }, { ...retry, basis: test(elements).basis }).ok).toBe(false);
    expect(recorded({ ...saved.model, elements }, { ...retry, basis: test(elements).basis, result: "fail" }).ok).toBe(true);
  }
  const legacy = { ...model.elements };
  delete legacy["seq-rtu-1-exhaust.start"];
  delete legacy["gv-1"];
  expect(program(legacy).balance?.fans).toHaveLength(0);
  expect(test(legacy).open.join(" ")).toMatch(/Trace the exhaust/);
  for (const id of ["eg-1", "gv-1"]) {
    const part = saved.model.elements[id];
    if (part?.kind !== "part") throw Error("Missing outlet");
    const elements = { ...saved.model.elements, [id]: { ...part, links: {} } };
    expect(test(elements).status).toBe("retest");
    expect(reviewRtu(elements, "rtu-1")?.integration.exhaustCfm).toBeNull();
  }
  const changed = executeCommand(saved.model, { type: "set_parameters", scope: "instance", id: "eg-1", values: { airflow: 75 } });
  if (!changed.ok) throw Error(changed.error.message);
  const current = test(changed.model.elements);
  expect(current.status).toBe("retest");
  expect(current.open.join(" ")).toMatch(/exhaust/i);
  expect(reviewRtu(changed.model.elements, "rtu-1")?.integration.exhaustCfm).toBeCloseTo(225);
  expect(recorded(changed.model, { ...command, id: "another-result", basis: current.basis }).ok).toBe(false);
  const restored = executeCommand(changed.model, { type: "set_parameters", scope: "instance", id: "eg-1", values: { airflow: 150 } });
  if (!restored.ok) throw Error(restored.error.message);
  expect(test(restored.model.elements).status).toBe("pass");
});

it("keeps a persistent point ID through I/O reassignment on the schedule and CSV", () => {
  const before = reviewRtu(model.elements, "rtu-1")!;
  const wired = controlsIndexOf(model.elements).points.filter(p => p.controller?.id === "ddc-1" && /^[AB][IO]$/.test(p.point.type));
  expect(before.points.map(p => [p.tag, p.channel]).sort()).toEqual(wired.map(p => [p.point.tag, p.point.terminal]).sort());
  expect(before.points.every(p => p.mapped)).toBe(true);
  expect(before.issues).toEqual([]);
  const open = configure({ channels: { ZCO2: "" } });
  if (!open.ok) throw Error(open.error.message);
  expect(reviewRtu(open.model.elements, "rtu-1")!.issues).toEqual(["No terminal assigned: ZCO2."]);
  expect(diagram(model, false)).not.toContain("ZCO2");
  const row = (m: ModelState) => form(m, "mechanical.rtu_points").grid.rows.find(cells => cells.includes("ZCO2"));
  expect(row(open.model)).toContain("OPEN");
  const result = configure({ channels: { ZCO2: "AI3" } }, open.model);
  if (!result.ok) throw Error(result.error.message);
  const after = reviewRtu(result.model.elements, "rtu-1")!;
  expect(after.points.map(p => p.id)).toEqual(before.points.map(p => p.id));
  expect(after.airflow).toEqual(before.airflow);
  expect(after.csv.split("\r\n").find(line => line.includes("seq-rtu-1-space.co2"))).toContain('"AI3","zts-1","104 DESIGN STUDIO","ppm"');
  expect(after.issues).toEqual([]);
  expect(row(result.model)).toContain("AI3");
});

it("traces only ducted returns", () => {
  const before = reviewRtu(model.elements, "rtu-1")!;
  expect(before.airflow.returnCfm).toBe(1700);
  const changed = executeCommand(model, { type: "set_parameters", scope: "instance", id: "rg-3", values: { airflow: 360 } });
  if (!changed.ok) throw new Error(changed.error.message);
  const after = reviewRtu(changed.model.elements, "rtu-1")!;
  expect(after.airflow.returnCfm).toBe(1690);
  const missing = { ...model.elements };
  delete missing["ra-loft-s1"];
  const broken = reviewRtu(missing, "rtu-1")!;
  expect(broken.airflow.returnCfm).toBeNull();
  expect(broken.airflow.connectedCfm).toBe(2000);
});

it("matches the seven scheduled room flows using connected outlets only", () => {
  const rows = form(model, "mechanical.rtu_spaces").grid.rows;
  expect(rows).toHaveLength(7);
  expect(rows.filter(r => r.includes("Assumed by area")).map(r => r[2])).toEqual([]);
  expect(rows.filter(r => r.includes("Connected outlets")).map(r => r[2])).toEqual(["120 CFM", "340 CFM", "640 CFM", "120 CFM", "260 CFM", "100 CFM", "420 CFM"]);
  expect(reviewRtu(model.elements, "rtu-1")!.airflow).toMatchObject({ connectedCfm: 2000, ratedCfm: 2000, outdoorCfm: 400, differenceCfm: 0, assumed: [] });
});

it("prevents invalid channel types, duplicate inputs and a sensor assigned outside its room", () => {
  expect(configure({ channels: { ZCO2: "AI2" } }).ok).toBe(false);
  expect(configure({ channels: { ZCO2: "AO2" } }).ok).toBe(false);
  expect(configure({ channels: { "SF-STS": "BI0" } }).ok).toBe(false);
  expect(configure({ spaceId: "sp-103" }).ok).toBe(false);
  expect(configure({ sensorId: "sd-1" }).ok).toBe(false);
});

it("requires the room sensor to declare the measurement and the controller to remain connected", () => {
  const sensor = model.elements["zts-1"];
  if (sensor?.kind !== "part") throw Error("Missing sensor");
  const type = model.elements[sensor.typeId];
  if (type?.kind !== "part_type") throw Error("Missing sensor type");
  const temperatureOnly = { ...type, definition: { ...type.definition,
    sections: type.definition.sections?.map(s => ({ ...s, params: { zone_temperature: true } })) } };
  expect(configure({ channels: { ZCO2: "AI3" } }, { ...model, elements: { ...model.elements, [type.id]: temperatureOnly } }).ok).toBe(false);
  const elements = { ...model.elements };
  delete elements["bas-02-unit"];
  // The room sensor and exhaust fan keep their own links to the controller. The unit's own points land nowhere.
  expect(reviewRtu(elements, "rtu-1")!.points.filter(p => p.mapped && p.sourceId === "rtu-1")).toEqual([]);
  expect(configure({ network: "B" }, { ...model, elements }).ok).toBe(false);
});

it("invalidates proof if feedback is unassigned, including on the printed functional test", () => {
  const result = configure({ channels: { "SF-STS": "" }, network: '=TEST("1")' });
  if (!result.ok) throw Error(result.error.message);
  const after = reviewRtu(result.model.elements, "rtu-1", { request: true, feedback: "on", delayElapsed: true })!;
  expect(after.proof).toBe("inconclusive");
  expect(after.csv).toContain("'=TEST(");
  const results = (m: ModelState) => form(m, "mechanical.rtu_proof").grid.rows.map(r => r[4]);
  expect(results(model)).toEqual(["PENDING", "PASS", "MISMATCH", "INCONCLUSIVE", "PASS", "MISMATCH"]);
  expect(results(result.model)).toEqual(Array(6).fill("INCONCLUSIVE"));
});

it("refuses a stale draft when an assignment record has since been created", () => {
  const result = executeCommand(model, {
    type: "mechanical.configure_rtu", equipmentId: "rtu-1", controllerId: "ddc-1",
    expectedVersion: null, changes: { channels: { SAT: "AI9" } },
  });
  expect(result).toMatchObject({ ok: false, error: { message: expect.stringMatching(/changed while/) } });
});

it("keeps BACnet instances independent of I/O and checks unknown and duplicate assignments", () => {
  const r = reviewRtu(model.elements, "rtu-1")!;
  const tags = r.bacnet.points.map(p => p.tag);
  expect(r.bacnet.deviceId).toBe(1001);
  // The list is the unit's own points with the tags its drawings and points list print, and nothing else.
  const own = controlsIndexOf(model.elements).points.filter(p => p.controller?.id === "ddc-1");
  expect([...tags].sort()).toEqual(own.map(p => p.point.tag).sort());
  expect(tags).toEqual(expect.arrayContaining(["ZRH", "SF-C", "SF-P", "EF-P", "CSP"]));
  expect(tags).not.toContain("DH-CMD");
  const sensorType = model.elements["showcase:room-sensor@1"];
  if (sensorType?.kind !== "part_type") throw new Error("Missing sensor type");
  const stripped = { ...sensorType, definition: { ...sensorType.definition, sections: sensorType.definition.sections?.map(s => ({
    ...s, params: { ...s.params, zone_humidity: false },
  })) } };
  const noRh = reviewRtu({ ...model.elements, [sensorType.id]: stripped }, "rtu-1")!;
  expect(noRh.bacnet.points.filter(p => !p.mapped).map(p => p.tag)).toEqual([]);
  expect(r.bacnet.points.every(p => p.mapped)).toBe(true);
  const refused: Record<string, number>[] = [{ ZCO2: 2 }, { UNKNOWN: 1 }, { ZCO2: 4194303 }, { SAT: -1 }, { OAT: 0.5 }];
  for (const instances of refused) {
    expect(configure({ bacnet: { instances } }).ok).toBe(false);
  }
  expect(configure({ bacnet: { deviceId: 4194303 } }).ok).toBe(false);
  expect(configure({ channels: { ZT: "AI7" } }).ok).toBe(false);
  const mapped = configure({ bacnet: { deviceId: 0, instances: { ZCO2: 4194302, OAT: 0 } } });
  if (!mapped.ok) throw Error(mapped.error.message);
  const next = reviewRtu(mapped.model.elements, "rtu-1")!;
  expect(next.bacnet.points.find(p => p.tag === "ZCO2")).toMatchObject({ instance: 4194302, channel: "AI3" });
  expect(next.bacnet.csv).toContain('"analog-input","4194302","Present_Value"');
  expect(form(mapped.model, "mechanical.rtu_bacnet").grid.rows.find(cells => cells.includes("ZCO2"))).toContain("4194302");
  expect(form(mapped.model, "mechanical.rtu_bacnet").notes.join(" ")).not.toContain("BA-103");
  const program = sequenceProgramOf(model.elements, "rtu-1")!;
  expect(form(model, "mechanical.rtu_alarms").grid.rows.map(row => row[0])).toEqual(program.alarms.map(a => a.tag));
  expect(form(model, "mechanical.rtu_sequence").grid.rows.map(row => row[2])).toEqual(program.steps.map(step => step.text));
});

it("separates the offline run from field evidence and prints each attempt in the schedule and the log", () => {
  expect(reviewRtu(model.elements, "rtu-1")!.operation.tests.every(t => t.passed)).toBe(true);
  const program = (m: ModelState) => sequenceProgramOf(m.elements, "rtu-1")!;
  const test = (m: ModelState) => program(m).tests.find(t => t.key === "fan_failure")!;
  expect(program(model).tests.every(t => t.status === "pending")).toBe(true);
  expect(fieldLogCsv(program(model))).not.toContain("undefined");
  const record = (m: ModelState, id: string, over: object = {}) => ({
    type: RECORD_SEQUENCE_TEST, id, unitId: "rtu-1", testKey: "fan_failure", basis: test(m).basis, result: "fail",
    witness: "Example technician", date: "2026-12-18", observation: "Test fixture, missing proof at start.", ...over,
  }) as unknown as Command;
  for (const bad of [{ date: "2026-02-30" }, { witness: "  " }, { observation: "" }, { testKey: "other" }, { basis: "stale" }]) {
    expect(recorded(model, record(model, "t1", bad)).ok).toBe(false);
  }
  const failed = recorded(model, record(model, "t1"));
  if (!failed.ok) throw Error(failed.error.message);
  expect(test(failed.model).status).toBe("fail");
  const retest = recorded(failed.model, record(failed.model, "t2", { result: "pass", observation: "Fixture restored proof." }));
  if (!retest.ok) throw Error(retest.error.message);
  expect(test(retest.model)).toMatchObject({ status: "pass", history: [{ result: "fail", current: true }, { result: "pass", current: true }] });
  const proof = test(retest.model).pointIds.find(id => id.endsWith("supply_fan.proof"))!;
  const changed = executeCommand(retest.model, { type: "set_element_values", elementIds: [asElementId(proof)], values: { "mechanical.point_signal": "24 VAC" } });
  if (!changed.ok) throw Error(changed.error.message);
  expect(test(changed.model)).toMatchObject({ status: "retest", history: [{ current: false }, { current: false }] });
  const log = fieldLogCsv(program(changed.model));
  expect(log).toContain('"retest","1","2026-12-18","Example technician","fail"');
  expect(log).toContain('"pass","Fixture restored proof.","Previous"');
  expect(form(changed.model, "mechanical.rtu_commissioning").grid.rows.flat()).toContain("RETEST");
});

it("opens legacy terminations without inventing a device and reserves each device across network labels", () => {
  const current = model.elements["bas:rtu-1"]!;
  const legacy = { ...current, bacnet: undefined, history: undefined, designRevision: undefined };
  const state = { ...model, elements: { ...model.elements, [current.id]: legacy } };
  const r = reviewRtu(state.elements, "rtu-1")!;
  expect(r.points.every(p => p.mapped)).toBe(true);
  expect(r.bacnet.deviceId).toBeNull();
  expect(r.bacnet.points.some(p => p.mapped)).toBe(false);
  expect(configure({ bacnet: { instances: { SAT: 40 } } }, state).ok).toBe(false);
  expect(configure({ bacnet: { deviceId: 0 } }, state).ok).toBe(true);

  const other = { ...current, id: "bas:other", equipmentId: "other", controllerId: "other-ddc", network: "BAS-02" } as unknown as typeof current;
  const shared = { ...model, elements: { ...model.elements, [other.id]: other } };
  expect(configure({ bacnet: { deviceId: 1001 } }, shared)).toMatchObject({
    ok: false, error: { message: expect.stringContaining("BACnet device ID") },
  });
  expect(configure({ bacnet: { deviceId: 1002 } }, shared)).toMatchObject({
    ok: false, error: { message: expect.stringContaining("control owner") },
  });
  expect(configure({ bacnet: { deviceId: 1002 }, exhaustId: "" }, shared).ok).toBe(true);
});

it("still assigns terminals in the older record of a unit with no control points", () => {
  const elements = Object.fromEntries(Object.entries(model.elements).filter(([, el]) => String(el.kind) !== "mechanical.control_point"));
  const older = { ...model, elements };
  const first = configure({ sensorId: "zts-1", spaceId: "sp-104", channels: { "SF-CMD": "BO1", ZCO2: "AI3" } }, older);
  if (!first.ok) throw Error(first.error.message);
  expect(first.model.elements["bas:rtu-1"]).toMatchObject({ channels: { "SF-CMD": "BO1", ZCO2: "AI3" } });
  const points = reviewRtu(first.model.elements, "rtu-1")!.points;
  expect(points.find(p => p.tag === "ZCO2")).toMatchObject({ id: "rtu-1/ZCO2", key: "ZCO2", channel: "AI3", mapped: true });
  expect(configure({ channels: { ZT: "AI3" } }, first.model).ok).toBe(false);
});
