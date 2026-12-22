// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { AlarmHistory, rules, TrendHistory, type Points } from "../src/automation/policies";
import { scenarios, verify } from "../src/automation/scenarios";
import { rtuOperation, simulateRtu } from "../src/automation/sequence";

const base: Points = {
  "SF-CMD": true, "SF-STS": true, ZRH: 50, "DH-CMD": false, "HTG-CMD": false, "DX1-CMD": false, "DX2-CMD": false,
  "EF-CMD": true, "EF-STS": true, "EA-CFM": 300, "RELIEF-SP": 100, "RELIEF-CFM": 100,
  "OA-CFM": 400, "OA-SP": 400, "OA-CMD": 20, "HTG-SP": 68, "CLG-SP": 74, SAT: 60, ZT: 72, OAT: 70, ZCO2: 500,
  SAFETY: false, ACK: false, RESET: false, OVR: false, FILTER: false, "COMM-FAIL": false, OCC: true, MODE: "Occupied",
};

describe("RTU-1 offline operation", () => {
  it("all acceptance results come from deterministic observations and cannot leak state across units", () => {
    const review = rtuOperation();
    expect(review.tests.length).toBeGreaterThanOrEqual(18);
    expect(review.tests.filter(t => !t.passed)).toEqual([]);
    const ids = new Set(review.tests.map(t => t.id));
    expect(ids.size).toBe(review.tests.length);
    const first = scenarios[0]!;
    const trace = simulateRtu(first.id);
    const observed = verify(first, trace);
    expect(observed).toEqual(review.tests[0]);
    trace.steps[0]!.outputs["SF-CMD"] = false;
    expect(verify(first, trace).passed).toBe(false);
    expect(simulateRtu(first.id).steps[0]!.outputs["SF-CMD"]).toBe(true);
    review.tests[0]!.passed = false;
    expect(rtuOperation().tests[0]!.passed).toBe(true);
    expect(() => simulateRtu("unknown")).toThrow(/Unknown RTU/);
  });

  it("trends every signal of the offline run and ties every alarm to a recorded tag", () => {
    const { trends, alarms } = rtuOperation();
    const tags = trends.map(t => t.tag).sort();
    expect(tags).toEqual(Object.keys(base).sort());
    for (const row of alarms) expect(tags).toContain(row.tag);
    const trace = simulateRtu("occupied");
    expect(trace.samples.filter(s => s.atSec === 0).map(s => s.tag).sort()).toEqual(tags);
    expect(trace.steps.map(s => s.outputs["OA-SP"])).toEqual([0, 0, 0, 400, 400, 400]);
    expect(trace.samples.filter(s => s.tag === "OA-CFM").map(s => [s.atSec, s.value])).toEqual([[0, 0], [300, 400]]);
  });

  it("never overlaps heat and DX or runs stage 2 without stage 1", () => {
    const modes = new Set<string>();
    for (const scenario of scenarios) {
      const trace = simulateRtu(scenario.id);
      expect(simulateRtu(scenario.id)).toEqual(trace);
      expect(JSON.stringify(trace).length).toBeLessThan(16 * 1024);
      for (const { mode, outputs } of trace.steps) {
        modes.add(mode);
        if (outputs["HTG-CMD"]) expect(outputs).toMatchObject({ "DX1-CMD": false, "DX2-CMD": false });
        if (outputs["DX2-CMD"]) expect(outputs["DX1-CMD"]).toBe(true);
        expect(outputs["EF-CMD"]).toBe(Boolean(outputs["OA-SP"]));
        if (!outputs["SF-CMD"]) expect(outputs).toMatchObject({
          "OA-SP": 0, "RELIEF-SP": 0, "EF-CMD": false,
          "HTG-CMD": false, "DX1-CMD": false, "DX2-CMD": false, "OA-CMD": 0, "DH-CMD": false,
        });
      }
    }
    expect([...modes].sort()).toEqual(["Off", "Setback", "Warm-up", "Cool-down", "Occupied", "Override", "Lockout"].sort());
  });

  it("holds both stages through minimum run, waits through changeover and protects restart", () => {
    const { steps } = simulateRtu("dx-staging");
    const at = (s: number) => steps.find(row => row.atSec === s)?.outputs;
    expect(at(130)).toMatchObject({ "DX1-CMD": true, "DX2-CMD": true });
    expect(at(140)).toMatchObject({ "DX2-CMD": true, "HTG-CMD": false });
    expect(at(190)).toMatchObject({ "DX2-CMD": false, "DX1-CMD": false, "HTG-CMD": false });
    expect(at(250)?.["HTG-CMD"]).toBe(true);
    expect(at(369)?.["DX1-CMD"]).toBe(false);
    expect(at(370)?.["DX1-CMD"]).toBe(true);
    const restart = simulateRtu("restart").steps;
    expect(restart.filter(s => s.outputs["DX1-CMD"]).map(s => s.atSec)).toEqual([10, 200]);
  });

  it("increments the OA command on measured error and holds for small overreads", () => {
    const { steps, events } = simulateRtu("ventilation");
    const at = (s: number) => steps.find(row => row.atSec === s)?.outputs;
    expect(at(10)).toMatchObject({ "OA-CMD": 20, "OA-SP": 400 });
    expect(at(25)?.["OA-CMD"]).toBe(25);
    expect(at(70)?.["OA-CMD"]).toBe(40);
    expect(at(90)?.["OA-CMD"]).toBe(40);
    expect(at(100)?.["OA-SP"]).toBe(700);
    expect(at(355)?.["OA-CMD"]).toBe(41);
    expect(events.filter(e => e.id === "OA-LOW")).toEqual([
      { atSec: 70, id: "OA-LOW", state: "active" }, { atSec: 90, id: "OA-LOW", state: "normal" },
    ]);
    const economy = simulateRtu("economizer").steps;
    const changes = economy.filter(s => s.atSec >= 10 && s.atSec <= 130 && s.atSec !== 129);
    expect(changes.map(s => s.outputs["OA-CMD"])).toEqual([20, 30, 40, 50, 60, 70, 80, 90, 100]);
    expect(changes.every(s => !s.outputs["DH-CMD"])).toBe(true);
    expect(economy.at(-1)?.outputs["OA-CMD"]).toBe(80);
  });

  it.each([
    ["occupied", 400, 100], ["ventilation", 700, 400], ["economizer", 2000, 1700],
  ] as const)("requires good measured air balance and exhaust proof at %s", (id, outdoor, relief) => {
    const scenario = scenarios.find(s => s.id === id)!;
    const trace = simulateRtu(id);
    expect(trace.steps.find(s => s.atSec === 300)?.outputs).toMatchObject({
      "OA-SP": outdoor, "RELIEF-SP": relief, "EF-CMD": true,
    });
    for (const [tag, value] of Object.entries({ "OA-CFM": outdoor, "RELIEF-CFM": relief, "EA-CFM": 300, "EF-STS": true })) {
      const reading = trace.samples.findLast(s => s.tag === tag && s.atSec <= 300)!;
      expect(reading).toMatchObject({ value, quality: "good" });
      const missing = { ...trace, samples: trace.samples.filter(s => s !== reading) };
      expect(verify(scenario, missing).passed).toBe(false);
      reading.quality = "bad";
      expect(verify(scenario, trace).passed).toBe(false);
      reading.quality = "good";
      reading.value = typeof value === "boolean" ? false : 0;
      expect(verify(scenario, trace).passed).toBe(false);
      reading.value = value;
    }
    expect(verify(scenario, trace).passed).toBe(true);
  });

  it("tracks a sustained boost shortfall independently of the occupied minimum", () => {
    const { events, steps, samples } = simulateRtu("oa-tracking");
    expect(samples.find(s => s.tag === "OA-CFM")).toMatchObject({ value: 450, quality: "good" });
    expect(steps.find(s => s.atSec === 70)?.outputs).toMatchObject({ "OA-SP": 700, "RELIEF-SP": 400 });
    expect(events.some(e => e.id === "OA-LOW")).toBe(false);
    expect(events.filter(e => e.id === "OA-TRACK")).toEqual([
      { atSec: 70, id: "OA-TRACK", state: "active" }, { atSec: 190, id: "OA-TRACK", state: "normal" },
    ]);
    const history = new AlarmHistory();
    const alarm = rules.find(r => r.id === "OA-TRACK")!;
    const boost = { ...base, "OA-SP": 700, "OA-CFM": 679 };
    history.update(alarm, 0, boost);
    history.update(alarm, 59, { ...boost, "OA-CFM": null });
    history.update(alarm, 60, boost);
    expect(history.update(alarm, 119, boost)).toBe(false);
    expect(history.update(alarm, 120, boost)).toBe(true);
    expect(history.update(alarm, 121, { ...boost, "OA-SP": 400 })).toBe(false);
    expect(history.events.map(e => e.atSec)).toEqual([120, 121]);
    const floor = rules.find(r => r.id === "OA-LOW")!;
    const deficient = { ...boost, "OA-CFM": 350 };
    history.update(floor, 122, deficient);
    expect(history.update(floor, 182, deficient)).toBe(true);
    const scenario = scenarios.find(s => s.id === "oa-tracking")!;
    const unexpected = { atSec: 70, id: "OA-LOW", state: "active" };
    expect(verify(scenario, { steps, samples, events: [...events, unexpected] }).passed).toBe(false);
  });

  it("requires active ventilation, handles both flow error signs and drops demands on lost supply proof", () => {
    for (const [id, tag] of [["RELIEF-TRACK", "RELIEF-CFM"], ["EA-TRACK", "EA-CFM"]] as const) {
      const history = new AlarmHistory();
      const alarm = rules.find(r => r.id === id)!;
      const low = { ...base, [tag]: 0 };
      const off = { ...low, "OA-SP": 0, "EF-CMD": false };
      history.update(alarm, 0, off);
      expect(history.update(alarm, 60, off)).toBe(false);
      history.update(alarm, 61, low);
      expect(history.update(alarm, 120, low)).toBe(false);
      expect(history.update(alarm, 121, low)).toBe(true);
      expect(history.update(alarm, 122, { ...base, [tag]: base[tag]! + 20 })).toBe(false);
      const high = { ...base, [tag]: base[tag]! + 21 };
      history.update(alarm, 123, high);
      expect(history.update(alarm, 183, high)).toBe(true);
      expect(history.update(alarm, 184, { ...high, "SF-STS": false })).toBe(false);
      expect(history.events.map(e => e.atSec)).toEqual([121, 122, 183, 184]);
    }
    const loss = simulateRtu("fan-failure").steps.find(s => s.atSec === 47);
    expect(loss?.outputs).toMatchObject({ "OA-SP": 0, "RELIEF-SP": 0, "EF-CMD": false });
  });

  it("separates missing exhaust proof, zero measured flow and invalid signals", () => {
    const { samples, events } = simulateRtu("exhaust-proof");
    expect(events.filter(e => e.id === "EF-FAIL").map(e => [e.atSec, e.state])).toEqual([
      [50, "active"], [55, "normal"], [160, "active"], [165, "normal"],
    ]);
    for (const tag of ["EA-CFM", "RELIEF-CFM", "EF-STS"]) {
      expect(samples.find(s => s.tag === tag && s.atSec === 130)).toMatchObject({ value: null, quality: "bad" });
      expect(samples.find(s => s.tag === tag && s.atSec === 165)?.quality).toBe("good");
    }
    for (const prefix of ["EA", "RELIEF"]) {
      expect(events.filter(e => e.id === prefix + "-TRACK").map(e => e.atSec)).toEqual([115, 120]);
      expect(events.filter(e => e.id === prefix + "-CFM-BAD").map(e => e.atSec)).toEqual([135, 165]);
    }
  });

  it("separates a trip, acknowledgement, contact restoration and local reset across restart", () => {
    const { events, steps } = simulateRtu("safety");
    expect(events.map(e => [e.atSec, e.state])).toEqual([[11, "active"], [12, "acknowledged"], [17, "normal"], [18, "reset"]]);
    expect(steps.filter(s => s.atSec >= 11 && s.atSec < 18).every(s => s.mode === "Lockout" && !s.outputs["SF-CMD"])).toBe(true);
    expect(steps.at(-1)?.outputs["SF-CMD"]).toBe(true);
    const history = new AlarmHistory();
    const trip = rules.find(r => r.id === "SAFETY")!;
    expect(history.update(trip, 0, { ...base, SAFETY: null })).toBe(true);
    expect(history.update(trip, 1, { ...base, RESET: true })).toBe(true);
    expect(history.update(trip, 2, { ...base, ACK: true })).toBe(true);
    expect(history.update(trip, 3, { ...base, RESET: true })).toBe(false);
  });

  it("does not promote transient faults or reopen a recovered alarm inside its release band", () => {
    const history = new AlarmHistory();
    const alarm = rules.find(r => r.id === "OA-LOW")!;
    const read = (t: number, cfm: number) => history.update(alarm, t, { ...base, "OA-CFM": cfm });
    read(0, 395);
    read(59, 408);
    read(60, 395);
    expect(read(119, 390)).toBe(false);
    expect(read(120, 390)).toBe(true);
    expect(read(121, 419)).toBe(true);
    expect(read(122, 420)).toBe(false);
    expect(read(123, 410)).toBe(false);
    expect(history.events.map(e => e.atSec)).toEqual([120, 122]);
  });

  it("separates trend quality from values, avoids duplicate on-change entries and expires each policy", () => {
    const { samples } = simulateRtu("trends");
    expect(samples.filter(s => s.tag === "SAT").map(s => [s.atSec, s.quality, s.value])).toEqual([
      [0, "good", 60], [10, "bad", null], [12, "good", 58], [300, "good", 58], [600, "good", 59],
    ]);
    expect(samples.filter(s => s.tag === "SF-STS").map(s => s.atSec)).toEqual([0, 4]);
    const history = new TrendHistory();
    history.record(0, base);
    const day = 86400;
    const retained = history.retained(30 * day).map(s => s.tag);
    expect(retained).not.toContain("SAT");
    expect(retained).toContain("SF-STS");
    expect(history.retained(90 * day)).toEqual([]);
  });
});
