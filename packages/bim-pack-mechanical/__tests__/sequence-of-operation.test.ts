// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * The sequence of operation: steps are records whose text reads the unit and
 * its control points. A starter has a step only for what the unit has, a value
 * the model lacks prints MISSING and is a finding, the air balance and the
 * alarms read the unit, and a field result is never made by the simulation.
 * Before this change the text, the balance and the results were fixed for one
 * 2,000 CFM gas unit.
 */
import { asElementId, type Command, type LibraryEntry, type ModelState, type PartSection, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { FT, K15Model } from "../../bim-kernel/__tests__/k15-fixtures";
import { Drawing } from "../src/automation/drawing-paper";
import { drawModes, drawTests } from "../src/automation/drawing-program";
import { CREATE_CONTROL_POINTS, POINT } from "../src/controls/points";
import { starterPointsOf } from "../src/controls/starter";
import { sequenceRules } from "../src/sequence/lint";
import { drawControlStrip } from "../src/automation/drawing-strip";
import { sequenceProgramOf } from "../src/sequence/program";
import { RECORD_SEQUENCE_TEST } from "../src/sequence/record-test";
import { starterSequenceOf } from "../src/sequence/starter";
import { CREATE_SEQUENCE_STEPS, STEP, stepRefKey } from "../src/sequence/steps";

const section = (id: string, name: string, role: string, params?: PartSection["params"]): PartSection => ({ id, name, role, ...(params ? { params } : {}) });
const number = (name: string) => ({ name, label: name, kind: "number" as const, unit: "cfm" as const });
function type(id: string, sections: PartSection[], values: Record<string, number>): LibraryEntry {
  const definition: PartTypeDefinition = {
    familyName: id, typeName: "Made up", category: "mechanical_equipment", typeParams: Object.keys(values).map(number), typeValues: values, instanceParams: [], connectors: [],
    geometry: [{ kind: "box", center: [0, 0, 300], size: [900, 600, 600] }], symbol: [{ kind: "rect", center: [0, 0], size: [900, 600] }], tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1.0.0" }, sections: sections.map((s, order) => ({ ...s, order })),
  };
  return { id, definition } as LibraryEntry;
}
const AIR = [section("oa_damper", "Outdoor air damper", "damper", { control: "modulating" }), section("ra_damper", "Return damper", "damper", { control: "modulating" })];
const FAN_AND_DX = [section("supply_fan", "Supply fan", "fan"), section("cooling_coil", "DX cooling coil", "cooling_coil", { medium: "dx", stages: 2 })];
const OWN = section("controller", "Unit controller", "controls");

/** Electric heat, two DX stages, hot gas reheat, economizer, barometric relief, CO2 and a return smoke detector. */
const HEAT_PUMP_LIKE = type("t-electric", [
  ...AIR, section("relief", "Relief damper", "relief"), ...FAN_AND_DX, section("reheat_coil", "Hot gas reheat", "reheat", { medium: "hot_gas" }),
  section("heating_section", "Electric heat", "heating_coil", { medium: "electric", stages: 2 }), section("return_smoke", "Return smoke detector", "sensor", { sensor_kind: "smoke" }),
  section("co2", "Return CO2", "sensor", { sensor_kind: "co2" }), section("humidity", "Return humidity", "sensor", { sensor_kind: "humidity" }), OWN,
], { supply_cfm: 1600, outdoor_cfm: 500, cooling_stage_1_airflow_cfm: 1100, cooling_stage_2_airflow_cfm: 1600 });
/** Gas heat and one airflow: no damper motor, no reheat, no relief, no detector. */
const PLAIN_GAS = type("t-gas", [section("oa_damper", "Outdoor air damper", "damper", { control: "fixed" }), ...FAN_AND_DX, section("heating_section", "Gas heat", "heating_coil", { medium: "gas" }), OWN], { supply_cfm: 2000, outdoor_cfm: 400 });
/** What the offline simulation covers. */
const COVERED = type("t-covered", [...AIR, ...FAN_AND_DX, section("reheat_coil", "Reheat", "reheat", { medium: "hot_gas" }), section("heating_section", "Gas heat", "heating_coil", { medium: "gas" }), section("co2", "CO2", "sensor", { sensor_kind: "co2" }), section("humidity", "RH", "sensor", { sensor_kind: "humidity" }), OWN], { supply_cfm: 2000, outdoor_cfm: 400 });
const FAN = type("t-fan", [section("fan", "Fan", "fan")], { exhaust_cfm: 300 });

const as = (c: object): Command => c as unknown as Command;
const set = (id: string, values: Record<string, string | number | null>): Command => as({ type: "set_element_values", elementIds: [id], values });

class Plant extends K15Model {
  /** The unit, its section points and the field sensors a script would add. */
  unit(id: string, of: LibraryEntry, x: number, mark: string): void {
    this.place(id, of, x, 0, 12 * FT, mark);
    this.points(id, starterPointsOf(this.head.elements, this.part(id)).map(({ key: _key, ...p }) => p));
    this.points(id, [["space.temperature", "Space temperature", "ZT"], ["supply.temperature", "Supply temperature", "SAT"], ["outdoor.temperature", "Outdoor temperature", "OAT"]].map(([purpose, name, tag]) => ({ purpose, name, tag, type: "AI", units: "°F" })));
  }
  points(host: string, points: readonly object[]): void {
    this.ok(as({ type: CREATE_CONTROL_POINTS, points: points.map((p) => ({ hostId: host, ...p, id: `${host}.${(p as { purpose: string }).purpose}` })) }));
  }
  /** What `sequence.addStarter` does, with these setpoints. */
  starter(unitId: string, setpoints: Record<string, string> = {}): void {
    const plan = starterSequenceOf(this.head.elements, unitId)!;
    if (plan.settings.length > 0) this.points(unitId, plan.settings.map(({ name_in_text, ...s }) => ({ ...s, ...(setpoints[name_in_text] ? { setpoint: setpoints[name_in_text] } : {}) })));
    const refs = starterSequenceOf(this.head.elements, unitId)!.refs;
    this.ok(as({ type: CREATE_SEQUENCE_STEPS, steps: plan.steps.map((s) => ({ id: `${unitId}-${s.key}`, unitId, starter: s.key, title: s.title, text: s.text, group: s.group, order: s.order, sectionIds: s.sectionIds, refs: Object.fromEntries(s.uses.flatMap((n) => (refs[n] ? [[n, refs[n]]] : []))) })) }));
  }
}
const program = (model: ModelState, id = "u1") => sequenceProgramOf(model.elements, id)!;
const step = (model: ModelState, key: string, id = "u1") => program(model, id).steps.find((s) => s.step.starter === key)!;
const findings = (model: ModelState) => {
  const engine = new LintEngine(sequenceRules);
  engine.build(model);
  return engine.check({ config: DEFAULT_LINT_CONFIG }).map((f) => `${f.rule}: ${f.message}`);
};
const printed = (draw: (p: Drawing) => void): string => {
  const p = new Drawing("u1");
  draw(p);
  return p.items.flatMap((i) => (i.shape === "text" ? i.lines.map((l) => l.text) : [])).join("\n");
};

describe("sequence of operation", () => {
  it("a starter has a step for each thing the unit has, and none for what it lacks", () => {
    const m = new Plant();
    m.unit("u1", HEAT_PUMP_LIKE, 0, "RTU-1");
    m.unit("u2", PLAIN_GAS, 20 * FT, "RTU-2");
    expect(starterSequenceOf(m.head.elements, "u1")!.steps.map((s) => s.key)).toEqual(["schedule", "setback", "supply_fan", "electric_heat", "dx_cooling", "outdoor_air", "co2_control", "economizer", "dehumidification", "barometric_relief", "smoke_shutdown", "protection", "sensor_loss", "normal_stop", "local_operation"]);
    const gas = starterSequenceOf(m.head.elements, "u2")!;
    expect(gas.steps.map((s) => s.key)).toEqual(["schedule", "setback", "supply_fan", "gas_heat", "dx_cooling", "outdoor_air", "protection", "sensor_loss", "normal_stop", "local_operation"]);
    expect(gas.steps.map((s) => s.text).join(" ")).not.toMatch(/CO2|econom|free cooling to|reheat|electric/i);
    // No typed number: every one in the text is read from the model.
    for (const s of [...gas.steps, ...starterSequenceOf(m.head.elements, "u1")!.steps]) expect(s.text.replace(/\{[^}]*\}/g, "").replace(/stage \d|CO2/g, "")).not.toMatch(/\d/);
  });

  it("the outdoor air step uses the outdoor damper, whichever damper is listed first, and dampers on one motor have one command", () => {
    const dampers = (actuators: string) => [section("return_air", "Return", "return"), section("ra_damper", "Return air damper", "damper", { control: "modulating", actuators }), section("oa_damper", "Outdoor air damper, modulating", "damper", { control: "modulating", actuators }), section("mixing_box", "Economizer mixing box", "mixing_box")];
    const unit = (id: string, first: PartSection[]) => type(id, [...first, ...FAN_AND_DX, OWN], { supply_cfm: 1600, outdoor_cfm: 500 });
    const m = new Plant();
    m.unit("u1", unit("t-separate", dampers("separate")), 0, "RTU-1");
    m.unit("u2", unit("t-linked", dampers("linked")), 20 * FT, "RTU-2");
    m.unit("u3", unit("t-box", [section("mixing_box", "Economizer mixing box", "mixing_box")]), 40 * FT, "RTU-3");
    const commands = (id: string) => starterPointsOf(m.head.elements, m.part(id)).filter((p) => p.type === "AO").map((p) => `${p.key}: ${p.name}`);
    expect(commands("u1")).toEqual(["ra_damper.command: Return air damper command", "oa_damper.command: Outdoor air damper command"]);
    expect(commands("u2")).toEqual(["oa_damper.command: Outdoor air damper command"]);
    // A unit that doesn't list its dampers still has the mixing box to command.
    expect(commands("u3")).toEqual(["mixing_box.command: Economizer mixing box command"]);
    expect(starterSequenceOf(m.head.elements, "u1")!.refs["oad"]).toBe("u1.oa_damper.command");
    expect(starterSequenceOf(m.head.elements, "u2")!.refs["oad"]).toBe("u2.oa_damper.command");
  });

  it("free cooling stops at the limit the unit states, the one its energy model uses, and a setpoint that says otherwise is a finding", () => {
    const economizer = (id: string, limits: PartSection["params"]) => type(id, [section("oa_damper", "Outdoor air damper", "damper", { control: "modulating", economizer: true, ...limits }), section("ra_damper", "Return damper", "damper", { control: "modulating" }), ...FAN_AND_DX, OWN], { supply_cfm: 1600, outdoor_cfm: 500 });
    const m = new Plant();
    m.unit("u1", economizer("t-dry-bulb", { economizer_high_limit_f: 65 }), 0, "RTU-1");
    m.unit("u2", economizer("t-both", { economizer_high_limit_f: 70, economizer_high_limit_btu_lb: 28 }), 20 * FT, "RTU-2");
    m.unit("u3", economizer("t-none", {}), 40 * FT, "RTU-3");
    for (const id of ["u1", "u2", "u3"]) m.starter(id, { ehi: "72" });
    expect(step(m.head, "economizer", "u1").text).toContain("(OAT) at or below 65 °F, open");
    expect(step(m.head, "economizer", "u2").text).toContain("(OAT) at or below 70 °F and 28 Btu/lb, open");
    // No limit stated: someone sets one, and the finding says the simulation doesn't have it.
    expect(step(m.head, "economizer", "u3").text).toContain("(OAT) at or below 72 °F, open");
    expect(program(m.head, "u1").names.ehi).toBeUndefined();
    const found = () => findings(m.head).filter((f) => f.startsWith("sequence-energy-economizer"));
    expect(found()).toEqual(["sequence-energy-economizer: RTU-3 closes free cooling above 72 °F in its sequence, and the unit states no dry bulb limit for its EnergyPlus run"]);
    m.points("u1", [{ purpose: "economizer.high_limit", name: "Economizer high limit", tag: "ECON-HI", type: "AV", units: "°F", setpoint: "70" }]);
    m.points("u2", [{ purpose: "economizer.high_limit", name: "Economizer high limit", tag: "ECON-HI", type: "AV", units: "°F", setpoint: "70" }]);
    expect(found()).toHaveLength(2);
    expect(found()).toContain("sequence-energy-economizer: RTU-1 closes free cooling above 70 °F in its sequence, and at 65 °F in its EnergyPlus run");
  });

  it("the control flow strip shows a damper position until the unit measures outdoor air, and leaves out what a step no longer says", () => {
    const m = new Plant();
    m.unit("u1", HEAT_PUMP_LIKE, 0, "RTU-1");
    const strip = () => printed((p) => void drawControlStrip(p, program(m.head), "BA-102"));
    expect(printed((p) => expect(drawControlStrip(p, program(m.head))).toBe(false))).toBe("");
    m.starter("u1", { proof: "12" });
    expect(strip()).toContain("Position for 500 CFM");
    expect(strip()).not.toMatch(/measured/i);
    expect(strip()).toContain("Free cooling");
    m.ok(set("u1-economizer", { [STEP.text]: "Free cooling is locked out." }));
    expect(strip()).not.toContain("Toward 1,600 CFM");
    m.ok(set("u1-supply_fan", { [STEP.text]: "The fan runs all day." }));
    expect(strip()).toBe("");
    // With an airflow station, the damper follows it.
    const measured = new Plant();
    measured.unit("u1", HEAT_PUMP_LIKE, 0, "RTU-1");
    measured.points("u1", [{ purpose: "outdoor.airflow", name: "Outdoor airflow", tag: "OA-CFM", type: "AI", units: "CFM" }]);
    measured.starter("u1");
    expect(printed((p) => void drawControlStrip(p, program(measured.head)))).toMatch(/OA-CFM\n\d+\nMeasured outdoor air[\s\S]*Trim to 500 CFM/);
  });

  it("text follows a setpoint, an airflow and a tag; a value the model lacks prints MISSING and is a finding", () => {
    const m = new Plant();
    m.unit("u1", HEAT_PUMP_LIKE, 0, "RTU-1");
    m.starter("u1", { proof: "12", rhsp: "60", rhrel: "55" });
    expect(step(m.head, "supply_fan").text).toContain("Prove airflow at SF-P for 12 s before heating");
    expect(step(m.head, "supply_fan").text).toContain("1,100 CFM in stage 1 and 1,600 CFM in stage 2");
    expect(step(m.head, "supply_fan").text).toContain("Alarm after MISSING starting");
    expect(step(m.head, "outdoor_air").text).toContain("hold 500 CFM of outdoor air in 1,600 CFM of supply air (OAD-C)");
    expect(step(m.head, "electric_heat").text).toContain("in 2 stages");
    expect(findings(m.head)).toContain('sequence-step-no-value: RTU-1 step "Supply fan" prints MISSING for Fan start alarm delay ({sfon.setpoint})');

    m.ok(set("u1.supply_fan.proof_delay", { [POINT.setpoint]: "15" }));
    m.ok(set("u1.supply_fan.proof", { [POINT.tag]: "SF-DP" }));
    expect(step(m.head, "supply_fan").text).toContain("Prove airflow at SF-DP for 15 s");
    m.ok(set("u1.supply_fan.start_alarm_delay", { [POINT.setpoint]: "30" }));
    expect(findings(m.head).join()).not.toContain("sfon");
  });

  it("a deleted point stays named in the step and in the checks, never dropped", () => {
    const m = new Plant();
    m.unit("u1", HEAT_PUMP_LIKE, 0, "RTU-1");
    m.starter("u1", { proof: "12" });
    m.ok(as({ type: "delete_elements", ids: ["u1.supply_fan.proof"], policy: "disconnect" }));
    expect(step(m.head, "supply_fan").problems.map((p) => p.kind)).toContain("no_point");
    expect(step(m.head, "supply_fan").text).toContain("Prove airflow at MISSING for 12 s");
    expect(findings(m.head)).toContain('sequence-step-reference-gone: RTU-1 step "Supply fan" uses {sfp}, a point that is no longer in the model');
    // Another point takes its place without rewriting the text.
    m.ok(set("u1-supply_fan", { [stepRefKey("sfp")]: "u1.supply.temperature" }));
    expect(step(m.head, "supply_fan").text).toContain("Prove airflow at SAT for 12 s");
    // Deleting the unit names its steps first.
    expect(m.refused(as({ type: "delete_elements", ids: ["u1"], policy: "refuse" }))).toMatch(/record/);
  });

  it("refuses text that can't be read and references that aren't in the model", () => {
    const m = new Plant();
    m.unit("u1", HEAT_PUMP_LIKE, 0, "RTU-1");
    const add = (over: object) => m.refused(as({ type: CREATE_SEQUENCE_STEPS, steps: [{ id: "s", unitId: "u1", title: "Test", text: "Hold", order: 1, ...over }] }));
    expect(add({ text: "Hold {sat.setpoint" })).toMatch(/no closing/);
    expect(add({ sectionIds: ["humidifier"] })).toMatch(/RTU-1 has no section "humidifier"/);
    expect(add({ refs: { sat: "nothing" } })).toMatch(/nothing/);
  });

  it("the air balance reads the units, balances those that share an exhaust fan together, and says when a case pulls negative", () => {
    const m = new Plant();
    m.unit("u1", HEAT_PUMP_LIKE, 0, "RTU-1");
    m.unit("u2", HEAT_PUMP_LIKE, 20 * FT, "RTU-2");
    m.place("ef", FAN, 40 * FT, 0, 12 * FT, "EF-1");
    m.ok(as({ type: "set_parameters", id: "t-fan", scope: "type", values: { exhaust_cfm: 700 } }));
    m.ok(as({ type: CREATE_CONTROL_POINTS, points: [{ id: "ef-start", hostId: "ef", sectionId: "fan", name: "Exhaust start", tag: "EF-C", type: "BO", interlockIds: ["u1.supply_fan.proof", "u2.supply_fan.proof"] }] }));
    m.starter("u1");
    const b = program(m.head).balance!;
    expect(b.units).toEqual(["RTU-1", "RTU-2"]);
    expect(b.rows.map((r) => [r.case, r.supply, r.outdoor, r.exhaust, r.relief, r.recirculated, r.short])).toEqual([
      ["Occupied", 3200, 1000, 700, 300, 2200, 0],
      ["Occupied, only RTU-1", 1600, 500, 700, 0, 1100, 200],
      ["Occupied, only RTU-2", 1600, 500, 700, 0, 1100, 200],
      ["CO2 control", 3200, null, 700, null, null, 0],
      ["Free cooling", 3200, 3200, 700, 2500, 0, 0],
    ]);
    expect(step(m.head, "exhaust_interlock").text).toContain("EF-1 Fan (EF-C) runs with Any of RTU-1 SF-P, RTU-2 SF-P.");
    expect(findings(m.head).filter((f) => f.startsWith("sequence-exhaust"))).toEqual([
      expect.stringContaining("(occupied, only RTU-1 200 CFM; occupied, only RTU-2 200 CFM)"),
    ]);
    const sheet = printed((p) => drawModes(p, { program: program(m.head), pages: [] }));
    expect(sheet).toContain("SHORT 200");
    // The boosted airflow isn't given, so its row says so and never prints zero.
    expect(sheet).toMatch(/Outdoor\n1,000\n500\n500\nMISSING\n3,200/);
  });

  it("claims a simulated result only for the unit the simulation runs", () => {
    const m = new Plant();
    m.unit("u1", HEAT_PUMP_LIKE, 0, "RTU-1");
    m.starter("u1");
    expect(program(m.head).coverage.reasons).toEqual(expect.arrayContaining(["it covers gas heat, and this unit has electric heat", "it covers 2,000 CFM of supply air, and this unit has 1,600 CFM"]));
    expect(program(m.head).tests.every((t) => t.simulated === null)).toBe(true);
    expect(printed((p) => drawTests(p, { program: program(m.head), pages: [] }))).toContain("NOT SIMULATED");

    const c = new Plant();
    c.unit("u1", COVERED, 0, "RTU-1");
    c.place("ef", FAN, 40 * FT, 0, 12 * FT, "EF-1");
    c.ok(as({ type: CREATE_CONTROL_POINTS, points: [{ id: "ef-start", hostId: "ef", sectionId: "fan", name: "Exhaust start", tag: "EF-C", type: "BO", interlockIds: ["u1.supply_fan.proof"] }] }));
    c.points("u1", [{ purpose: "outdoor.airflow", name: "Outdoor airflow", tag: "OA-CFM", type: "AI", units: "CFM" }]);
    c.ok(set("u1.unit.heating_setpoint", { [POINT.setpoint]: "68" }));
    c.ok(set("u1.unit.cooling_setpoint", { [POINT.setpoint]: "74" }));
    c.starter("u1", { uhsp: "60", ucsp: "82", ovr: "30", lead: "30", proof: "10", chg: "60", con: "60", coff: "180", cs2t: "120", edly: "120", boost: "700", oaband: "20", co2sp: "1,000", co2rel: "900", rhsp: "55", rhrel: "50", sathi: "110", satlo: "45" });
    expect(program(c.head).coverage).toEqual({ covered: true, reasons: [] });
    const tests = program(c.head).tests;
    expect(tests.find((t) => t.key === "fan_failure")).toMatchObject({ simulated: "pass", status: "pending" });
    // The trace prints the unit's own tags, the ones its alarm table prints.
    c.ok(set("u1.supply_fan.proof", { [POINT.tag]: "SF-DP" }));
    const trace = printed((p) => drawTests(p, { program: program(c.head), pages: [] })).split("OFFLINE TRACE")[1];
    expect(trace).toMatch(/SF-C\nSF-DP\nSF-DP ALARM\nCL1\n/);
    expect(trace).not.toMatch(/SF-CMD|SF-STS|FAN-START|DX1-CMD/);
    // One setpoint off the simulation's own and it claims nothing.
    c.ok(set("u1.supply_fan.proof_delay", { [POINT.setpoint]: "20" }));
    expect(program(c.head).coverage.covered).toBe(false);
    expect(program(c.head).tests.every((t) => t.simulated === null)).toBe(true);
  });

  it("a field result needs a witness; a design change asks for a retest, an undo doesn't", () => {
    const m = new Plant();
    m.unit("u1", HEAT_PUMP_LIKE, 0, "RTU-1");
    m.starter("u1", { proof: "10", sfon: "30", sfoff: "15" });
    const test = (key: string) => program(m.head).tests.find((t) => t.key === key)!;
    const record = (id: string, key: string, over: object = {}) => as({ type: RECORD_SEQUENCE_TEST, id, unitId: "u1", testKey: key, basis: test(key).basis, witness: "A. Tester", date: "2026-12-22", result: "pass", observation: "Dropped at once", ...over });
    expect(test("fan_failure").pointIds).toEqual(["u1.supply_fan.proof", "u1.supply_fan.start_alarm_delay"]);
    expect(m.refused(record("r0", "fan_failure", { witness: "" }))).toMatch(/witness/);
    expect(m.refused(record("r0", "economizer"))).toMatch(/can't pass yet/);
    m.ok(record("r1", "fan_failure"));
    expect(test("fan_failure").status).toBe("pass");
    expect(m.refused(set("r1", { "mechanical.test_result": "fail" }))).toMatch(/isn't edited/);
    // A rename changes nothing that was tested.
    m.ok(set("u1.supply_fan.proof", { [POINT.tag]: "SF-DP" }));
    expect(test("fan_failure").status).toBe("pass");

    m.ok(set("u1.supply_fan.proof_delay", { [POINT.setpoint]: "20" }));
    expect(test("fan_failure").status).toBe("retest");
    m.ok(as({ type: "undo", revision: m.head.revision }));
    expect(test("fan_failure").status).toBe("pass");

    const old = test("fan_failure").basis;
    m.ok(set("u1-supply_fan", { [STEP.text]: "Run the fan ({sf.tag})." }));
    expect(m.refused(record("r2", "fan_failure", { basis: old }))).toMatch(/design changed/);
    m.ok(record("r2", "fan_failure", { result: "fail" }));
    expect(test("fan_failure")).toMatchObject({ status: "fail", history: [{ attempt: 1, current: false }, { attempt: 2, current: true }] });
    expect(m.head.elements[asElementId("r1")]).toBeDefined();
  });

  it("checks the humidity target against the modeled unit and reports missing alarm limits", () => {
    const m = new Plant();
    const unit = type("t-rh", [...(HEAT_PUMP_LIKE.definition.sections ?? [])], {
      supply_cfm: 1600, outdoor_cfm: 500, dehumidification_setpoint_rh_pct: 55,
    });
    m.unit("u1", unit, 0, "RTU-1");
    m.starter("u1", { rhsp: "60", rhrel: "50" });
    const warnings = findings(m.head);
    expect(warnings).toContain("sequence-energy-humidity: RTU-1 dehumidifies at 60% RH in its sequence and at 55% RH in its EnergyPlus run");
    expect(warnings).toContainEqual(expect.stringMatching(/^sequence-alarm-no-value: RTU-1 alarm on .*MISSING/));
    const point = program(m.head).names.rhsp?.point;
    if (!point) throw new Error("Missing humidity setpoint");
    m.ok(set(point.id, { [POINT.setpoint]: "55" }));
    expect(findings(m.head).some(s => s.startsWith("sequence-energy-humidity:"))).toBe(false);
  });

  it("alarms name a point the unit has, by id", () => {
    const m = new Plant();
    m.unit("u1", HEAT_PUMP_LIKE, 0, "RTU-1");
    m.starter("u1", { sfon: "30" });
    m.ok(set("u1.co2.value", { [POINT.alarmLimits]: "Above 1,200 ppm for 10 min" }));
    const { alarms } = program(m.head);
    expect(alarms.find((a) => a.key === "fan_start")).toMatchObject({ pointId: "u1.supply_fan.proof", trigger: "Fan requested, no proof for 30 s" });
    expect(alarms.find((a) => a.key === "co2_high")).toMatchObject({ pointId: "u1.co2.value", trigger: "Above 1,200 ppm for 10 min" });
    expect(alarms.find((a) => a.key === "humidity_high")).toMatchObject({ trigger: "MISSING" });
    expect(alarms.some((a) => a.key.startsWith("exhaust") || a.key === "relief_proof")).toBe(false);
    for (const a of alarms) expect(m.head.elements[a.pointId]).toBeDefined();
  });
});
