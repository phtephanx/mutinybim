// SPDX-License-Identifier: Apache-2.0
import type { Inputs, Outputs, Points, Trace, Value } from "./policies";

interface Frame {
  atSec: number;
  inputs?: Partial<Inputs>;
  action?: "ack" | "reset" | "override" | "restart";
}
type Probe =
  | { at: number; output: keyof Outputs; value: Value }
  | { at: number; alarm: string; value: string }
  | { at: number; sample: keyof Points; value: Value; held?: boolean };

export interface Scenario {
  id: string;
  title: string;
  procedure: string;
  expected: string;
  /** Local minute of the week, Monday 00:00 = 0. Inputs hold until the next explicit change. */
  startMinute: number;
  supervisedOccupancy?: boolean;
  frames: Frame[];
  probes: Probe[];
}

const output = (at: number, tag: keyof Outputs, value: Value): Probe => ({ at, output: tag, value });
const alarm = (at: number, id: string, state: string): Probe => ({ at, alarm: id, value: state });
const sample = (at: number, tag: keyof Points, value: Value): Probe => ({ at, sample: tag, value });
const day = 9 * 60;
// Explicit simulated readings. A fan request or a calculated target cannot supply a missing measurement.
const stopped = { "SF-STS": false, "EF-STS": false, "EA-CFM": 0, "RELIEF-CFM": 0, "OA-CFM": 0 };
const running = { "SF-STS": true, "EF-STS": true, "EA-CFM": 300, "RELIEF-CFM": 100, "OA-CFM": 400 };
const balance = (at: number, outdoor: number, relief: number): Probe[] => [
  output(at, "OA-SP", outdoor), output(at, "RELIEF-SP", relief), output(at, "EF-CMD", true),
  sample(at, "OA-CFM", outdoor), sample(at, "RELIEF-CFM", relief), sample(at, "EA-CFM", 300),
  // Binary proof trends on change. Read the last actual contact state at the flow sample.
  { at, sample: "EF-STS", value: true, held: true },
];

/** These are test-bench prompts. The observed values come only from the offline simulation. */
export const scenarios: Scenario[] = [
  {
    id: "occupied", title: "Occupied start and point mapping", startMinute: day,
    procedure: "Verify objects, channels and units. Hold independent supply proof off for 5 s after request. Check all three flow stations and exhaust proof against the balance report.",
    expected: "Wait 10 s for stable proof. Measure 400 CFM outdoor, 100 relief and 300 exhaust.",
    frames: [{ atSec: 0, inputs: stopped }, { atSec: 5, inputs: { "SF-STS": true } }, { atSec: 14 }, { atSec: 15 },
      { atSec: 25, inputs: running }, { atSec: 300 }],
    probes: [output(0, "SF-CMD", true), sample(0, "SF-STS", false), sample(5, "SF-STS", true), output(14, "OA-SP", 0), output(15, "OA-SP", 400),
      ...balance(300, 400, 100)],
  },
  {
    id: "setback", title: "Weekend setback", startMinute: 5 * 1440 + day,
    procedure: "Select Saturday morning on the test clock. Lower zone temperature to 58°F, then restore 61°F.",
    expected: "Heat in recirculation at the 60°F setback. Stop on recovery.",
    frames: [{ atSec: 0, inputs: { ...stopped, "SF-STS": true, ZT: 58 } }, { atSec: 10 }, { atSec: 20, inputs: { ZT: 61, "SF-STS": false } }],
    probes: [output(0, "MODE", "Setback"), output(10, "HTG-CMD", true), output(10, "OA-SP", 0), output(20, "MODE", "Off")],
  },
  {
    id: "warmup", title: "Morning warm-up", startMinute: 479,
    procedure: "Simulate a 65°F zone at 07:59 with proven airflow. Advance through opening time.",
    expected: "Request gas heat before occupancy. Introduce outdoor air at 08:00.",
    frames: [{ atSec: 0, inputs: { ...stopped, "SF-STS": true, ZT: 65 } }, { atSec: 10 }, { atSec: 60, inputs: running }],
    probes: [output(10, "MODE", "Warm-up"), output(10, "HTG-CMD", true), output(10, "OA-SP", 0), output(60, "OA-SP", 400)],
  },
  {
    id: "cooldown", title: "Morning cool-down", startMinute: 479,
    procedure: "Select 07:59 on a weekday. Set the zone to 78°F. Raise the simulated outdoor temperature from 60°F to 75°F.",
    expected: "Request free cooling, then request DX when outdoor air warms.",
    frames: [{ atSec: 0, inputs: { ...running, ZT: 78, OAT: 60 } }, { atSec: 30, inputs: { OAT: 75 } }, { atSec: 60 }],
    probes: [output(10, "MODE", "Cool-down"), output(25, "OA-CMD", 30), output(30, "DX1-CMD", true), output(60, "MODE", "Occupied")],
  },
  {
    id: "override", title: "After-hours override", startMinute: 1140,
    procedure: "Simulate one momentary local request at 19:00. Check the active limits and advance 30 minutes.",
    expected: "Occupied limits apply to the override, then revert to setback.",
    frames: [{ atSec: 0, action: "override", inputs: running }, { atSec: 1799 }, { atSec: 1800, inputs: stopped }],
    probes: [output(0, "HTG-SP", 68), output(1799, "MODE", "Override"), output(1800, "MODE", "Off"), output(1800, "CLG-SP", 82)],
  },
  {
    id: "dx-staging", title: "Staging and changeover", startMinute: day,
    procedure: "Simulate 78°F, drop to 65°F ten seconds after DX2 starts, then raise to 78°F after heat starts. Record stage and lockout times.",
    expected: "Request DX2 120 s after DX1, hold minimum run, separate heat and cooling and enforce restart delay.",
    frames: [{ atSec: 0, inputs: { ...running, ZT: 78 } }, { atSec: 140, inputs: { ZT: 65 } },
      { atSec: 255, inputs: { ZT: 78 } }, { atSec: 369 }, { atSec: 370 }],
    probes: [output(10, "DX1-CMD", true), output(130, "DX2-CMD", true), output(190, "DX1-CMD", false),
      output(250, "HTG-CMD", true), output(369, "DX1-CMD", false), output(370, "DX1-CMD", true)],
  },
  {
    id: "economizer", title: "Free cooling and relief", startMinute: day,
    procedure: "At 60°F outdoors and 78°F indoors, hold flow at minimum for 145 s. Restore full flow. Verify three stations and exhaust proof before releasing cooling.",
    expected: "Expect outdoor and relief alarms, DX after 120 s and recovery at 2,000 outdoor, 1,700 relief and 300 exhaust CFM. Return to minimum.",
    frames: [{ atSec: 0, inputs: { ...running, OAT: 60, ZT: 78 } }, { atSec: 129 }, { atSec: 130 },
      { atSec: 145, inputs: { "OA-CFM": 2000, "RELIEF-CFM": 1700 } }, { atSec: 300 },
      { atSec: 310, inputs: { ZT: 72 } }, { atSec: 325 }],
    probes: [output(10, "OA-CMD", 20), output(10, "DH-CMD", false), alarm(70, "OA-TRACK", "active"),
      alarm(70, "RELIEF-TRACK", "active"), output(129, "DX1-CMD", false), output(130, "DX1-CMD", true),
      alarm(145, "OA-TRACK", "normal"), alarm(145, "RELIEF-TRACK", "normal"), ...balance(300, 2000, 1700),
      output(310, "OA-SP", 400), output(310, "RELIEF-SP", 100)],
  },
  {
    id: "ventilation", title: "OA measurement and CO2 demand", startMinute: day,
    procedure: "Compare measured flow with the outdoor target. Simulate 200, 410 and 420 CFM, then raise CO2 to 1,300 ppm and restore 900 ppm.",
    expected: "Alarm low flow after 60 s, clear at 420 CFM. Measure 700 outdoor, 400 relief and 300 exhaust CFM at boost. Verify release.",
    frames: [{ atSec: 0, inputs: { ...running, "OA-CFM": 200 } }, { atSec: 80, inputs: { "OA-CFM": 410 } },
      { atSec: 90, inputs: { "OA-CFM": 420 } }, { atSec: 100, inputs: { ZCO2: 1300, "OA-CFM": 700, "RELIEF-CFM": 400 } },
      { atSec: 300 }, { atSec: 350, inputs: { ZCO2: 900, "OA-CFM": 400, "RELIEF-CFM": 100 } },
      { atSec: 351, inputs: { "OA-CFM": 395 } }, { atSec: 355 }, { atSec: 360, inputs: { "OA-CFM": 400 } }],
    probes: [output(25, "OA-CMD", 25), alarm(70, "OA-LOW", "active"), alarm(90, "OA-LOW", "normal"),
      output(100, "OA-SP", 700), alarm(220, "CO2-HIGH", "active"), ...balance(300, 700, 400), output(350, "OA-SP", 400)],
  },
  {
    id: "fan-failure", title: "Start failure and lost proof", startMinute: day,
    procedure: "Hold simulated fan feedback off during a cooling call. Restore it for 12 s, then remove proof. Check timestamps.",
    expected: "Delay the start alarm, allow DX only with proof and drop DX immediately on proof loss.",
    frames: [{ atSec: 0, inputs: { ...stopped, ZT: 78 } }, { atSec: 35, inputs: running }, { atSec: 47, inputs: { "SF-STS": null } }],
    probes: [alarm(30, "FAN-START", "active"), alarm(35, "FAN-START", "normal"), output(45, "DX1-CMD", true),
      output(47, "DX1-CMD", false), sample(47, "SF-STS", null)],
  },
  {
    id: "fan-stop", title: "Stop failure", startMinute: 1079,
    procedure: "Simulate a proof contact still made 15 s after closing. Restore the stopped indication.",
    expected: "Stop request at closing. Report failed stop and clear on proof loss.",
    frames: [{ atSec: 0, inputs: running }, { atSec: 80, inputs: { "SF-STS": false } }],
    probes: [output(60, "SF-CMD", false), alarm(75, "FAN-STOP", "active"), alarm(80, "FAN-STOP", "normal")],
  },
  {
    id: "safety", title: "Safety trip and local reset", startMinute: day,
    procedure: "Use the simulator's independent trip input. Acknowledge, try an early reset, restart, restore the contact and reset locally. Preserve all field safeties.",
    expected: "Remove requests immediately. Neither acknowledgement nor restart releases the trip.",
    frames: [{ atSec: 0, inputs: { ...running, ZT: 66 } }, { atSec: 11, inputs: { SAFETY: true, "SF-STS": false } },
      { atSec: 12, action: "ack" }, { atSec: 13, action: "reset" }, { atSec: 15, action: "restart" },
      { atSec: 17, inputs: { SAFETY: false } }, { atSec: 18, action: "reset" }],
    probes: [output(11, "HTG-CMD", false), alarm(12, "SAFETY", "acknowledged"), output(15, "MODE", "Lockout"),
      output(17, "SF-CMD", false), alarm(18, "SAFETY", "reset")],
  },
  {
    id: "restart", title: "Controller restart", startMinute: day,
    procedure: "Simulate a restart with stage 1 active. Check fan proof and the time to a new DX request.",
    expected: "Reprove fan and wait the full 180 s before restarting cooling.",
    frames: [{ atSec: 0, inputs: { ...running, ZT: 78 } }, { atSec: 20, action: "restart" }, { atSec: 199 }, { atSec: 200 }],
    probes: [output(10, "DX1-CMD", true), output(20, "OA-SP", 0), output(199, "DX1-CMD", false), output(200, "DX1-CMD", true)],
  },
  {
    id: "sensors", title: "Bad sensors and supply limit", startMinute: day,
    procedure: "Mark the analog inputs invalid on the test bench. Restore them with high supply temperature and a cold zone.",
    expected: "Hold conditioning, report bad quality and retain the high supply limit.",
    frames: [{ atSec: 0, inputs: { ...running, ZT: 66 } },
      { atSec: 11, inputs: { SAT: null, ZT: null, OAT: null, ZCO2: null, "OA-CFM": null } },
      { atSec: 21, inputs: { SAT: 111, ZT: 66, OAT: 70, ZCO2: 600, "OA-CFM": 400 } }, { atSec: 31 }],
    probes: [output(11, "HTG-CMD", false), sample(11, "SAT", null), alarm(16, "ZT-BAD", "active"),
      alarm(16, "OA-CFM-BAD", "active"), alarm(31, "SAT-LIMIT", "active")],
  },
  {
    id: "maintenance", title: "Humidity control and filter", startMinute: day,
    procedure: "Simulate 62% RH and a dirty filter. Clear the filter, lower RH to 53% then 50%, raise it to 56% and disconnect the RH signal.",
    expected: "Request drying with fan proof. Hold to 50% RH. Check RH and filter delays. Release on lost RH and verify the sensor alarm.",
    frames: [{ atSec: 0, inputs: { ...running, ZRH: 62, FILTER: true } }, { atSec: 121, inputs: { FILTER: false } },
      { atSec: 601, inputs: { ZRH: 53 } }, { atSec: 610, inputs: { ZRH: 50 } }, { atSec: 800, inputs: { ZRH: 56 } },
      { atSec: 810, inputs: { ZRH: null } }, { atSec: 815 }],
    probes: [output(10, "DH-CMD", true), alarm(120, "FILTER", "active"), alarm(121, "FILTER", "normal"),
      alarm(600, "RH-HIGH", "active"), alarm(601, "RH-HIGH", "normal"), output(601, "DH-CMD", true),
      output(610, "DH-CMD", false), output(800, "DH-CMD", true), output(810, "DH-CMD", false), alarm(815, "ZRH-BAD", "active")],
  },
  {
    id: "communications", title: "Loss of supervision", startMinute: 479, supervisedOccupancy: false,
    procedure: "Simulate link loss at scheduled opening. Confirm DDC fallback and approved OEM handoff. Restore the link, release test priorities and check each priority array.",
    expected: "Local schedule takes over. OEM retains actuator and safety authority. Confirm normal priorities, alarm and restoration.",
    frames: [{ atSec: 0, inputs: { ...stopped, "COMM-FAIL": true } }, { atSec: 60, inputs: running }, { atSec: 80, inputs: { "COMM-FAIL": false, "SF-STS": false } }],
    probes: [alarm(30, "COMM", "active"), output(60, "MODE", "Occupied"), output(70, "OA-SP", 400), alarm(80, "COMM", "normal"), output(80, "MODE", "Off")],
  },
  {
    id: "trends", title: "Trend intervals and quality", startMinute: day,
    procedure: "Compare the trend export with a known supply-temperature input. Simulate lost quality and restoration between timed samples.",
    expected: "Log a change in proof, immediate quality transitions and five-minute samples.",
    frames: [{ atSec: 0, inputs: stopped }, { atSec: 4, inputs: running }, { atSec: 10, inputs: { SAT: null } },
      { atSec: 12, inputs: { SAT: 58 } }, { atSec: 600, inputs: { SAT: 59 } }],
    probes: [sample(4, "SF-STS", true), sample(10, "SAT", null), sample(12, "SAT", 58), sample(300, "SAT", 58), sample(600, "SAT", 59)],
  },
  {
    id: "oa-tracking", title: "Outdoor airflow below boost", startMinute: day,
    procedure: "Raise CO2 to 1,050 ppm. Simulate 450 CFM outdoor and 150 relief at boost for three minutes. Recover to 680 and 380 CFM.",
    expected: "Alarm after 60 s below the 700 CFM target by more than 20 CFM. Clear at 680 CFM. The separate 400 CFM minimum stays satisfied.",
    frames: [{ atSec: 0, inputs: { ...running, ZCO2: 1050, "OA-CFM": 450, "RELIEF-CFM": 150 } },
      { atSec: 190, inputs: { "OA-CFM": 680, "RELIEF-CFM": 380 } }, { atSec: 300 }],
    probes: [sample(0, "OA-CFM", 450), output(10, "OA-SP", 700), alarm(70, "OA-TRACK", "active"),
      alarm(70, "RELIEF-TRACK", "active"), alarm(190, "OA-TRACK", "normal"), alarm(190, "RELIEF-TRACK", "normal"),
      sample(300, "OA-CFM", 680), alarm(300, "OA-LOW", "absent")],
  },
  {
    id: "exhaust-proof", title: "Exhaust and relief failures", startMinute: day,
    procedure: "At minimum OA, remove exhaust proof. Restore proof with zero exhaust and relief. Restore flow, then invalidate all three signals and recover.",
    expected: "Alarm after 30 s without proof and 60 s out of flow band. Report invalid stations after 5 s. Clear on restoration.",
    frames: [{ atSec: 0, inputs: running }, { atSec: 20, inputs: { "EF-STS": false } },
      { atSec: 55, inputs: { "EF-STS": true, "EA-CFM": 0, "RELIEF-CFM": 0 } },
      { atSec: 120, inputs: running }, { atSec: 130, inputs: { "EF-STS": null, "EA-CFM": null, "RELIEF-CFM": null } },
      { atSec: 165, inputs: running }],
    probes: [output(20, "EF-CMD", true), sample(20, "EF-STS", false), alarm(50, "EF-FAIL", "active"),
      alarm(55, "EF-FAIL", "normal"), alarm(115, "EA-TRACK", "active"), alarm(115, "RELIEF-TRACK", "active"),
      alarm(120, "EA-TRACK", "normal"), alarm(120, "RELIEF-TRACK", "normal"), sample(130, "EF-STS", null),
      sample(130, "EA-CFM", null), sample(130, "RELIEF-CFM", null), alarm(135, "EA-CFM-BAD", "active"),
      alarm(135, "RELIEF-CFM-BAD", "active"), alarm(160, "EF-FAIL", "active"), alarm(165, "EF-FAIL", "normal"),
      alarm(165, "EA-CFM-BAD", "normal"), alarm(165, "RELIEF-CFM-BAD", "normal")],
  },
];

/** Compare independent expectations with the trace and show the actual observations even on failure. */
export function verify(scenario: Scenario, trace: Trace) {
  const { id, title, procedure, expected } = scenario;
  let passed = true;
  const observed = scenario.probes.map(probe => {
    const { at } = probe;
    const tag = "output" in probe ? probe.output : "sample" in probe ? probe.sample : probe.alarm;
    let value: Value | undefined;
    if ("output" in probe) value = trace.steps.find(s => s.atSec === at)?.outputs[tag];
    else if ("sample" in probe) {
      const reading = trace.samples.findLast(s => s.tag === tag && (probe.held ? s.atSec <= at : s.atSec === at));
      value = reading?.value;
      if (reading && reading.quality !== (probe.value === null ? "bad" : "good")) value = "quality mismatch";
    } else if (probe.value === "absent") {
      value = trace.events.find(e => e.atSec <= at && e.id === tag)?.state ?? "absent";
    } else value = trace.events.find(e => e.atSec === at && e.id === tag)?.state;
    if (value !== probe.value) passed = false;
    const text = value === undefined ? "missing" : value === null ? "bad" : value === true ? "on" : value === false ? "off" : String(value);
    return at + "s " + tag + " " + text;
  });
  return { id, title, procedure, expected, actual: observed.join(", "), passed };
}
