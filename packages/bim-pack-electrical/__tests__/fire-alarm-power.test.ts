/**
 * @jest-environment node
 *
 * Fire-alarm power arithmetic on declared data. Every current, voltage,
 * length, resistance and duration below belongs to this test, chosen so the
 * sums can be checked by hand. None is a product rating or a code figure.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, LINKS_DESIGN_FEATURE, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { defineScript, runScript, sliceModel } from "@permitzip/bim-script";
import {
  FIRE_ALARM_ADAPTER,
  FIRE_ALARM_ALARM_A_PARAM,
  FIRE_ALARM_BATTERY_AH_PARAM,
  FIRE_ALARM_MIN_VOLTAGE_V_PARAM,
  FIRE_ALARM_STANDBY_A_PARAM,
  fireAlarmBatteryCapacity,
  fireAlarmCircuitLoad,
  fireAlarmCircuits,
  fireAlarmStarterTypes,
  fireAlarmPanelLoads,
  fireAlarmVoltageDrop,
} from "../src";
import { voltageDrop as acVoltageDrop } from "../src/calc/nec";
import { Building } from "../../bim-kernel/__tests__/fixtures/electrical-building";

installFirstPartyAddOns();

const STARTERS = Object.fromEntries(fireAlarmStarterTypes("test").map((t) => [t.id.replace("builtin:fire-alarm-", "").replace("@1", ""), t.definition]));
type Kind = "control-panel" | "smoke-detector" | "horn-strobe";
type Values = Readonly<Record<string, number>>;
const PANEL: Values = { [FIRE_ALARM_STANDBY_A_PARAM]: 0.1, [FIRE_ALARM_ALARM_A_PARAM]: 0.2, [FIRE_ALARM_BATTERY_AH_PARAM]: 7 };
const DETECTOR: Values = { [FIRE_ALARM_STANDBY_A_PARAM]: 0.001, [FIRE_ALARM_ALARM_A_PARAM]: 0.002, [FIRE_ALARM_MIN_VOLTAGE_V_PARAM]: 15 };
const HORN: Values = { [FIRE_ALARM_STANDBY_A_PARAM]: 0, [FIRE_ALARM_ALARM_A_PARAM]: 0.075, [FIRE_ALARM_MIN_VOLTAGE_V_PARAM]: 16 };
const UNDECLARED: Values = {};

const seen = new WeakMap<Building, Set<Kind>>();
/** Place a starter type with the values this part states for itself. */
function part(b: Building, id: string, kind: Kind, values: Values): void {
  const def = STARTERS[kind];
  if (!def) throw new Error(kind);
  const placed = seen.get(b) ?? new Set<Kind>();
  seen.set(b, placed);
  const first = !placed.has(kind);
  placed.add(kind);
  b.ok({ type: "place_part", partId: id, typeId: `type-fa-${kind}`, ...(first ? { partType: def } : {}), levelId: "lvl-1", position: { x: placed.size * 1000 + id.length * 100, y: id.charCodeAt(0) * 10 }, mark: id.toUpperCase(), values });
}
function circuit(b: Building, id: string, panel: string, type: "SLC" | "NAC" | "IDC", devices: readonly string[]): void {
  const cmd: Command = { type: "create_service_link", linkId: id, sourceId: panel, adapter: FIRE_ALARM_ADAPTER, members: devices.map((elementId) => ({ elementId })), design: { [FIRE_ALARM_ADAPTER]: { name: id.toUpperCase(), circuitType: type } } };
  withUpgradePolicy(() => true, () => b.ok(cmd));
}

/** A panel (0.1 A standby, 0.2 A alarm), an SLC of three detectors (1 mA / 2 mA each) and an NAC of two horns (0 / 75 mA each). */
function building(): Building {
  const b = new Building();
  part(b, "facp", "control-panel", PANEL);
  for (const id of ["d1", "d2", "d3"]) part(b, id, "smoke-detector", DETECTOR);
  for (const id of ["h1", "h2"]) part(b, id, "horn-strobe", HORN);
  circuit(b, "slc-1", "facp", "SLC", ["d1", "d2", "d3"]);
  circuit(b, "nac-1", "facp", "NAC", ["h1", "h2"]);
  return b;
}

describe("circuit and panel loads", () => {
  it("totals the declared standby and alarm currents of the devices on each circuit", () => {
    const m = building().head;
    const [nac, slc] = fireAlarmCircuits(m.elements).map((c) => fireAlarmCircuitLoad(m.elements, c));
    expect([nac?.name, nac?.standbyA, nac?.alarmA, nac?.complete]).toEqual(["NAC-1", 0, 0.15, true]);
    expect([slc?.name, slc?.standbyA, slc?.alarmA, slc?.complete]).toEqual(["SLC-1", 0.003, 0.006, true]);
  });

  it("adds the panel's own declared load to its circuits' (standby 0.103 A, alarm 0.356 A)", () => {
    const [panel] = fireAlarmPanelLoads(building().head.elements);
    expect([panel?.standbyA, panel?.alarmA, panel?.complete]).toEqual([0.103, 0.356, true]);
  });

  it("reports a device that states no current as missing, and the totals as incomplete, never as zero", () => {
    const b = building();
    part(b, "d4", "smoke-detector", UNDECLARED);
    circuit(b, "slc-2", "facp", "SLC", ["d4"]);
    const m = b.head;
    const second = fireAlarmCircuits(m.elements).find((c) => c.id === "slc-2");
    if (!second) throw new Error("missing SLC-2 fixture");
    const slc2 = fireAlarmCircuitLoad(m.elements, second);
    expect([slc2.standbyA, slc2.alarmA, slc2.complete, slc2.missingStandby, slc2.missingAlarm]).toEqual([null, null, false, ["D4"], ["D4"]]);
    const [panel] = fireAlarmPanelLoads(m.elements);
    expect([panel?.standbyA, panel?.alarmA, panel?.complete]).toEqual([null, null, false]);
    // The circuits that are complete keep their totals.
    expect(panel?.circuits.filter((c) => c.complete).map((c) => c.name).sort()).toEqual(["NAC-1", "SLC-1"]);
  });

  it("withholds the total when either side of a panel or device link is missing", () => {
    const m = building().head;
    const link = m.elements["slc-1"];
    const panel = m.elements.facp;
    if (link?.kind !== "service_link" || panel?.kind !== "part") throw new Error("fixture");
    const { ["slc-1"]: _gone, ...withoutLink } = m.elements;
    for (const elements of [
      withoutLink,
      { ...m.elements, facp: { ...panel, feeds: [] } },
      { ...m.elements, "slc-1": { ...link, source: { ...link.source, port: "removed-terminal" } } },
      { ...m.elements, "slc-1": { ...link, members: link.members.slice(1) } },
    ]) {
      expect(fireAlarmPanelLoads(elements)[0]).toMatchObject({ complete: false, standbyA: null, alarmA: null });
      expect(fireAlarmBatteryCapacity(elements, { panelId: "facp", standbyHours: 24, alarmHours: 0.25, margin: 1.2 })).toMatchObject({ requiredAh: null, meetsDeclared: null });
    }
    const b = new Building();
    part(b, "facp", "control-panel", PANEL);
    expect(fireAlarmPanelLoads(b.head.elements)[0]?.complete).toBe(false);
  });

  it("does not validate the voltage on an incompatible circuit", () => {
    const b = new Building();
    part(b, "facp", "control-panel", PANEL);
    part(b, "smoke", "smoke-detector", DETECTOR);
    circuit(b, "nac", "facp", "NAC", ["smoke"]);
    expect(fireAlarmVoltageDrop(b.head.elements, { circuitId: "nac", state: "alarm", supplyV: 24, lengthFt: 10, ohmPerKft: 3.2 }))
      .toMatchObject({ endVoltageV: null, meetsDeclaredMinimum: null });
    expect(fireAlarmPanelLoads(b.head.elements)[0]?.complete).toBe(false);
  });

  it("a panel that declares no current of its own is incomplete too", () => {
    const b = new Building();
    part(b, "facp", "control-panel", UNDECLARED);
    part(b, "d1", "smoke-detector", DETECTOR);
    circuit(b, "slc-1", "facp", "SLC", ["d1"]);
    const [panel] = fireAlarmPanelLoads(b.head.elements);
    expect([panel?.ownStandbyA, panel?.standbyA, panel?.circuits[0]?.standbyA]).toEqual([null, null, 0.001]);
  });

  it("a circuit with no devices has no load to total: incomplete, not zero", () => {
    const b = new Building();
    part(b, "facp", "control-panel", PANEL);
    circuit(b, "slc-1", "facp", "SLC", []);
    const [link] = fireAlarmCircuits(b.head.elements);
    if (!link) throw new Error("missing circuit fixture");
    const load = fireAlarmCircuitLoad(b.head.elements, link);
    expect([load.standbyA, load.complete]).toEqual([null, false]);
  });

  it("the starter types declare the current parameters in amperes and volts and give them no value", () => {
    const smoke = STARTERS["smoke-detector"];
    const params = Object.fromEntries((smoke?.instanceParams ?? []).map((p) => [p.name, p.unit]));
    expect(params[FIRE_ALARM_STANDBY_A_PARAM]).toBe("a");
    expect(params[FIRE_ALARM_ALARM_A_PARAM]).toBe("a");
    expect(params[FIRE_ALARM_MIN_VOLTAGE_V_PARAM]).toBe("v");
    for (const def of Object.values(STARTERS)) {
      for (const k of [FIRE_ALARM_STANDBY_A_PARAM, FIRE_ALARM_ALARM_A_PARAM, FIRE_ALARM_MIN_VOLTAGE_V_PARAM, FIRE_ALARM_BATTERY_AH_PARAM]) {
        expect(def?.typeValues[k]).toBeUndefined();
        expect(def?.instanceParams.find((p) => p.name === k)?.default).toBeUndefined();
      }
    }
  });
});

describe("DC voltage drop", () => {
  const input = { circuitId: "nac-1", state: "alarm" as const, supplyV: 24, lengthFt: 500, ohmPerKft: 3.2 };

  it("is I x 2 x length x R / 1000: 0.15 A over 500 ft at 3.2 ohm/kft drops 0.48 V (2%), leaving 23.52 V", () => {
    const r = fireAlarmVoltageDrop(building().head.elements, input);
    expect([r.currentA, r.dropV, r.dropPct, r.endVoltageV]).toEqual([0.15, 0.48, 2, 23.52]);
    expect(r.declaredMinimumV).toBe(16);
    expect(r.meetsDeclaredMinimum).toBe(true);
    expect(r.method).toMatch(/far end/);
  });

  it("says when the far end falls under the largest minimum voltage the devices declare", () => {
    const r = fireAlarmVoltageDrop(building().head.elements, { ...input, ohmPerKft: 60 });
    expect([r.dropV, r.endVoltageV, r.meetsDeclaredMinimum]).toEqual([9, 15, false]);
  });

  it("keeps a sub-microvolt shortfall and refuses negative resistance or overflowing arithmetic", () => {
    const m = building().head;
    const result = fireAlarmVoltageDrop(m.elements, { ...input, supplyV: 16.4799999 });
    expect(result.endVoltageV).toBeLessThan(16);
    expect(result.meetsDeclaredMinimum).toBe(false);
    expect(fireAlarmVoltageDrop(m.elements, { ...input, supplyV: Number.MAX_VALUE }).endVoltageV).toBe(Number.MAX_VALUE);
    for (const ohmPerKft of [-1, Number.MAX_VALUE]) {
      expect(fireAlarmVoltageDrop(m.elements, { ...input, ohmPerKft })).toMatchObject({ endVoltageV: null, meetsDeclaredMinimum: null });
    }
  });

  it("carries the standby current when asked for standby", () => {
    const r = fireAlarmVoltageDrop(building().head.elements, { ...input, circuitId: "slc-1", state: "standby" });
    expect([r.currentA, r.dropV]).toEqual([0.003, 0.0096]);
  });

  it("cannot say whether a minimum is met when a device declares none", () => {
    const b = building();
    part(b, "d4", "smoke-detector", { [FIRE_ALARM_STANDBY_A_PARAM]: 0.001, [FIRE_ALARM_ALARM_A_PARAM]: 0.002 });
    circuit(b, "slc-3", "facp", "SLC", ["d4"]);
    const r = fireAlarmVoltageDrop(b.head.elements, { ...input, circuitId: "slc-3" });
    expect([r.dropV !== null, r.declaredMinimumV, r.meetsDeclaredMinimum]).toEqual([true, null, null]);
  });

  it("refuses an unknown circuit and an incomplete current, and never returns a drop for them", () => {
    const m = building().head;
    expect(fireAlarmVoltageDrop(m.elements, { ...input, circuitId: "nope" })).toMatchObject({ dropV: null, refused: "No fire-alarm circuit nope." });
    const b = building();
    part(b, "d4", "smoke-detector", UNDECLARED);
    circuit(b, "slc-2", "facp", "SLC", ["d4"]);
    expect(fireAlarmVoltageDrop(b.head.elements, { ...input, circuitId: "slc-2" })).toMatchObject({ dropV: null, currentA: null, refused: expect.stringContaining("D4") });
  });

  it("leaves the existing AC voltage drop as it was", () => {
    // 1 phase, 20 A, 0.5 ohm/kft, 100 ft: 2 x 20 x 0.5 x 100 / 1000 = 2 V, on 120 V is 1.667%.
    const r = acVoltageDrop(0.5 as never, 20 as never, 100 as never, 120 as never, 1);
    expect([Number(r.volts), Number(r.pct.toFixed(3))]).toEqual([2, 1.667]);
  });
});

describe("battery capacity", () => {
  const input = { panelId: "facp", standbyHours: 24, alarmHours: 0.25, margin: 1.2 };

  it("is (standby A x hours + alarm A x hours) x margin: (0.103 x 24 + 0.356 x 0.25) x 1.2 = 3.0732 Ah", () => {
    const r = fireAlarmBatteryCapacity(building().head.elements, input);
    expect([r.standbyAh, r.alarmAh, r.requiredAh]).toEqual([2.472, 0.089, 3.0732]);
    expect([r.declaredAh, r.meetsDeclared]).toEqual([7, true]);
  });

  it("compares the unrounded amp-hour total and validates the multiplier on a direct read", () => {
    const m = building().head;
    const barelyShort = fireAlarmBatteryCapacity(m.elements, { ...input, margin: 7.0000001 / 2.561 });
    expect(barelyShort.requiredAh).toBeGreaterThan(7);
    expect(barelyShort.meetsDeclared).toBe(false);
    for (const margin of [0.99, Number.MAX_VALUE]) {
      expect(fireAlarmBatteryCapacity(m.elements, { ...input, margin })).toMatchObject({ requiredAh: null, meetsDeclared: null });
    }
  });

  it("says a declared capacity is short when it is", () => {
    const r = fireAlarmBatteryCapacity(building().head.elements, { ...input, margin: 3 });
    expect([r.requiredAh, r.meetsDeclared]).toEqual([7.683, false]);
  });

  it("with no declared capacity the requirement stands and the comparison is unknown", () => {
    const b = new Building();
    part(b, "facp", "control-panel", { [FIRE_ALARM_STANDBY_A_PARAM]: 0.1, [FIRE_ALARM_ALARM_A_PARAM]: 0.2 });
    part(b, "d1", "smoke-detector", DETECTOR);
    circuit(b, "slc-1", "facp", "SLC", ["d1"]);
    const r = fireAlarmBatteryCapacity(b.head.elements, input);
    expect([r.requiredAh !== null, r.declaredAh, r.meetsDeclared]).toEqual([true, null, null]);
  });

  it("refuses while any part of the load is incomplete, and for something that is not a panel", () => {
    const b = building();
    part(b, "d4", "smoke-detector", UNDECLARED);
    circuit(b, "slc-2", "facp", "SLC", ["d4"]);
    expect(fireAlarmBatteryCapacity(b.head.elements, input)).toMatchObject({ requiredAh: null, refused: expect.stringContaining("SLC-2") });
    expect(fireAlarmBatteryCapacity(building().head.elements, { ...input, panelId: "d1" })).toMatchObject({ requiredAh: null, refused: "d1 is not a fire-alarm panel." });
  });
});

describe("the script reads", () => {
  const features = [LINKS_DESIGN_FEATURE];
  const model = (): ModelState => building().head;

  async function read(id: string, input: unknown, reads: { all: true } | { kinds: string[] } = { all: true }, start = model()) {
    let out: unknown;
    const script = defineScript({ kind: "layout", reads, parameters: {}, run(ctx) { out = ctx.read(id, input); ctx.report("fire_alarm", out); } });
    const head: ModelState = { ...start, revision: 0 as Revision, settings: DEFAULT_SETTINGS };
    const result = await runScript(script, { slice: sliceModel(head, script.manifest.reads, [], features), values: {}, scriptHash: "fa-power" });
    void executeCommand;
    return { out, result };
  }

  it("rejects duplicate marks and prefers an exact panel ID", async () => {
    const b = building();
    const source = b.head.elements.facp;
    if (source?.kind !== "part") throw new Error("fixture");
    part(b, "alternate", "control-panel", PANEL);
    const other = b.head.elements.alternate;
    if (other?.kind !== "part") throw new Error("fixture");
    const start = { ...b.head, elements: { ...b.head.elements, alternate: { ...other, mark: source.mark } } };
    await expect(read("fire_alarm.loads", { panel: "FACP" }, { all: true }, start)).rejects.toThrow(/unique/);
    expect((await read("fire_alarm.loads", { panel: "facp" }, { all: true }, start)).out).toMatchObject({ panels: [{ panelId: "facp" }] });
  });

  it("fire_alarm.loads answers per panel and says what is not counted", async () => {
    const { out } = await read("fire_alarm.loads", {});
    expect(out).toMatchObject({ panels: [{ mark: "FACP", standbyA: 0.103, alarmA: 0.356 }], circuitsWithoutPanel: [] });
    expect((out as { note: string }).note).toMatch(/never zero/);
  });

  it("fire_alarm.voltage_drop and fire_alarm.battery return the same numbers as the functions", async () => {
    expect((await read("fire_alarm.voltage_drop", { circuit: "nac-1", state: "alarm", supplyV: 24, lengthFt: 500, ohmPerKft: 3.2 })).out).toMatchObject({ dropV: 0.48, endVoltageV: 23.52 });
    expect((await read("fire_alarm.battery", { panel: "FACP", standbyHours: 24, alarmHours: 0.25, margin: 1.2 })).out).toMatchObject({ requiredAh: 3.0732 });
  });

  it("refuses input it was not given, and a script that did not read every circuit and part", async () => {
    // A read that refuses stops the script with its reason.
    await expect(read("fire_alarm.battery", { panel: "FACP", standbyHours: 24, alarmHours: 0.25 })).rejects.toThrow(/margin/);
    await expect(read("fire_alarm.loads", {}, { kinds: ["level"] })).rejects.toThrow(/part/);
  });
});
