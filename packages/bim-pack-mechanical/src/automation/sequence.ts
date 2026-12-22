// SPDX-License-Identifier: Apache-2.0
import {
  AlarmHistory, limits as L, rules, TrendHistory, trends,
  type Inputs, type Mode, type Outputs, type Points, type Trace,
} from "./policies";
import { scenarios, verify, type Scenario } from "./scenarios";

/** Showcase assumptions only. The simulation has no network or hardware outputs. */
const clauses = [
  { id: "01", title: "Schedule", text: "Example local time, Monday–Friday 08:00–18:00. A local push adds 30 minutes. Occupied limits are 68°F heating and 74°F cooling." },
  { id: "02", title: "Setback", text: "Outside those hours, heat below 60°F or cool above 82°F. Start warm-up or cool-down 30 minutes before occupancy if needed. Recirculate before opening unless free cooling is available." },
  { id: "03", title: "Supply fan", text: "DDC requests fan for occupancy or conditioning. Require independent proof for 10 s before loads. Drop loads on lost proof. Alarm after 30 s starting or 15 s stopping." },
  { id: "04", title: "Gas heat", text: "DDC requests OEM staged heat below setpoint. Release 1°F above it. Maintain 60 seconds between heating and cooling. Unit safeties remain independent." },
  { id: "05", title: "DX cooling", text: "DDC requests OEM cooling above setpoint. Release 1°F below it. Add DX2 request after 120 s of DX1 if 3°F high. Hold requests 60 s on and 180 s off unless protection intervenes." },
  { id: "06", title: "Outdoor air", text: "With occupied proof target 400 CFM of 2,000 supply. DDC requests 20% from OEM. Trim up to 10 percentage points every 15 s outside ±20 CFM. Always trim up below 400. Verify OA-CFM." },
  { id: "07", title: "CO2 boost", text: "Raise OA to 700 CFM at 1,000 ppm. Release at 900 or bad quality. Alarm after 60 s over 20 CFM short of boost or free cooling targets. Retain the separate 400 CFM minimum alarm." },
  { id: "08", title: "Economizer", text: "During occupied cooling or morning cool-down at 50–65°F outdoors and supply above 55°F, trim toward 2,000 CFM with relief. Allow 120 seconds before supplemental DX." },
  { id: "09", title: "Humidity", text: "At 55% RH request OEM dehumidification with occupied proof. Release at 50%, invalid RH, heat, economizer or DX2. Respect cooling lockouts. Verify net capacity independently." },
  { id: "10", title: "Protection", text: "OEM owns RTU actuators. Safety and mitigation take precedence. A trip or missing safety contact drops DDC requests and latches lockout across restart. Restore, acknowledge and reset locally." },
  { id: "11", title: "Sensor loss", text: "Lost zone or supply temperature inhibits conditioning. Stop heat at 110°F supply and cooling at 45°F. Invalid outdoor temperature disables economizer. Lost OA measurement uses nominal opening with an alarm." },
  { id: "12", title: "Normal shutdown", text: "When occupancy or override ends, revert to setback. With no demand, release all DDC requests. Verify stopped fan proof after 15 s." },
  { id: "13", title: "Local operation", text: "On supervisory loss use local schedule and setpoints. Release overrides at handoff. Restart cancels override, reproves fan and blocks DX for 180 s. Acknowledgement only records action." },
  { id: "14", title: "Relief and exhaust", text: "DDC enables exhaust with OA. Verify proof and 300 CFM separately. Relief follows OA-SP less 300 CFM. Verify 100, 400 and 1,700 CFM. Alarm after 30 s lost proof or 60 s over 20 CFM off target." },
];

const normalAlarms = rules.filter(rule => rule.id !== "SAFETY");

class Compressor {
  on = false;
  since = -Infinity;
  stopped = -Infinity;

  update(now: number, demand: boolean, permitted: boolean, restart: boolean): void {
    if (restart) {
      this.on = false;
      this.stopped = now;
    } else if (this.on && (!permitted || (!demand && now - this.since >= L.minimumOnSec))) {
      this.on = false;
      this.stopped = now;
    } else if (!this.on && demand && permitted && now - this.stopped >= L.minimumOffSec) {
      this.on = true;
      this.since = now;
    }
  }
}

/** Motor position is an actuator request. Only a separate flow station can establish delivered CFM. */
class OutdoorDamper {
  private position = 0;
  private lastTrim = -Infinity;

  update(now: number, target: number, measured: number | null): number {
    if (!target || !this.position || measured === null) {
      this.position = target ? L.initialOpening : 0;
      this.lastTrim = now;
    } else if (now - this.lastTrim >= L.trimIntervalSec) {
      const error = target - measured;
      // A small deficit must not remain below the ventilation minimum indefinitely.
      if (measured < L.minimumOutdoor && error > 0 && error <= L.trimBandCfm) {
        this.position = Math.min(100, this.position + 1);
      } else if (Math.abs(error) > L.trimBandCfm) {
        const magnitude = Math.min(L.trimCap, Math.ceil((Math.abs(error) - L.trimBandCfm) / 40));
        this.position = Math.max(1, Math.min(100, this.position + Math.sign(error) * magnitude));
      }
      this.lastTrim = now;
    }
    return this.position;
  }
}

/** One independent controller per run. Only the explicit scenario clock advances it. */
function run(scenario: Scenario): Trace {
  const safety = rules.find(rule => rule.id === "SAFETY");
  if (!safety) throw new Error("The rooftop sequence requires a safety lockout rule.");
  const inputs: Inputs = {
    "SF-STS": false, ZRH: 50, SAFETY: false, FILTER: false, "COMM-FAIL": false,
    ZT: 72, SAT: 60, OAT: 75, ZCO2: 650, "OA-CFM": null,
    "RELIEF-CFM": null, "EA-CFM": null, "EF-STS": null,
  };
  const outputs: Outputs = {
    "SF-CMD": false, "EF-CMD": false, "HTG-CMD": false, "DX1-CMD": false, "DX2-CMD": false,
    "DH-CMD": false, "OA-CMD": 0, "OA-SP": 0, "RELIEF-SP": 0, "HTG-SP": L.heating, "CLG-SP": L.cooling, MODE: "Off", OCC: false,
  };
  const history = new AlarmHistory();
  const samples = new TrendHistory();
  const steps: Trace["steps"] = [];
  const first = new Compressor();
  const second = new Compressor();
  const damper = new OutdoorDamper();
  let drying = false;
  let dryStopped = -Infinity;
  let overrideUntil = 0;
  let proofSince: number | undefined;
  let economySince: number | undefined;
  let heatStopped = -Infinity;
  let heat = false;
  let cool = false;
  let boost = false;
  let index = 0;
  const last = scenario.frames.at(-1)?.atSec;
  if (last === undefined) throw new Error("Missing simulation frames for " + scenario.id);
  for (let now = 0; now <= last; now++) {
    const next = scenario.frames[index];
    const frame = next?.atSec === now ? next : undefined;
    if (frame) {
      index++;
      Object.assign(inputs, frame.inputs);
      for (const tag of ["OA-CFM", "RELIEF-CFM", "EA-CFM"] as const) {
        const value = inputs[tag];
        if (value !== null && (!Number.isFinite(value) || value < 0)) inputs[tag] = null;
      }
    }
    const restart = frame?.action === "restart";
    const OVR = frame?.action === "override";
    const ACK = frame?.action === "ack";
    const RESET = frame?.action === "reset";
    if (restart) {
      overrideUntil = 0;
      heat = cool = boost = false;
      proofSince = economySince = undefined;
    }
    // Local clock starts at Monday 00:00. A supervisory failure cannot erase the resident schedule.
    const clock = scenario.startMinute * 60 + now;
    const day = Math.floor(clock / 86400) % 7;
    const time = clock % 86400;
    const local = day < 5 && time >= 8 * 3600 && time < 18 * 3600;
    const scheduled = inputs["COMM-FAIL"] ? local : scenario.supervisedOccupancy ?? local;
    const lead = day < 5 && time >= 8 * 3600 - L.leadSec && time < 8 * 3600;
    if (OVR) overrideUntil = now + L.overrideSec;
    const occupied = scheduled || now < overrideUntil;
    const points: Points = { ...inputs, ...outputs, ACK, RESET, OVR };
    const locked = history.update(safety, now, points);
    const { ZT, SAT, OAT, ZCO2 } = inputs;
    const heating = occupied || lead ? L.heating : L.setbackHeat;
    const cooling = occupied || lead ? L.cooling : L.setbackCool;
    heat = ZT !== null && (heat ? ZT < heating + 1 : ZT < heating);
    cool = ZT !== null && (cool ? ZT > cooling - 1 : ZT > cooling);
    const mode: Mode = locked ? "Lockout" : scheduled ? "Occupied" : occupied ? "Override"
      : lead && heat ? "Warm-up" : lead && cool ? "Cool-down" : heat || cool ? "Setback" : "Off";
    const fan = !locked && (occupied || heat || cool);
    if (fan && inputs["SF-STS"] === true) proofSince ??= now;
    else proofSince = undefined;
    const proven = proofSince !== undefined && now - proofSince >= L.proofSec;
    const enabled = proven && SAT !== null && ZT !== null;
    const ventilate = proven && occupied;
    boost = ventilate && ZCO2 !== null && (boost ? ZCO2 > 900 : ZCO2 >= 1000);
    const economy = enabled && (occupied || lead) && cool && OAT !== null && OAT >= 50 && OAT <= 65 &&
      SAT !== null && SAT > 55 && inputs["OA-CFM"] !== null && now - heatStopped >= L.changeoverSec && !outputs["HTG-CMD"];
    if (economy) economySince ??= now;
    else economySince = undefined;
    const outdoor = economy ? L.supply : !ventilate ? 0 : boost ? L.boostOutdoor : L.minimumOutdoor;
    const opening = damper.update(now, outdoor, inputs["OA-CFM"]);

    if (outputs["HTG-CMD"] && (!enabled || !heat || SAT === null || SAT >= 110)) heatStopped = now;
    const canCool = enabled && SAT !== null && SAT > 45 && !outputs["HTG-CMD"] && now - heatStopped >= L.changeoverSec;
    const demand = cool && (economySince === undefined || now - economySince >= L.freeCoolingSec);
    // Hold stage 1 through stage 2's minimum run time unless a protective stop intervenes.
    const holdFirst = second.on && now - second.since < L.minimumOnSec;
    first.update(now, demand || holdFirst, canCool, restart);
    second.update(now, demand && ZT !== null && ZT >= cooling + 3 && now - first.since >= L.stageDelaySec,
      canCool && first.on, restart);
    // A dry contact requests the OEM humidity mode. Unit controls own compressor staging and reheat.
    const wasDrying = drying;
    drying = ventilate && canCool && !heat && !economy && !second.on && !restart &&
      now - first.stopped >= L.minimumOffSec && inputs.ZRH !== null && (drying ? inputs.ZRH > 50 : inputs.ZRH >= 55);
    if (wasDrying && !drying) dryStopped = now;
    const heatingOn = enabled && heat && SAT !== null && SAT < 110 && !first.on && now - Math.max(first.stopped, dryStopped) >= L.changeoverSec;
    const result: Outputs = {
      MODE: mode, OCC: occupied, "HTG-SP": heating, "CLG-SP": cooling,
      "SF-CMD": fan, "EF-CMD": outdoor > 0, "HTG-CMD": heatingOn, "DX1-CMD": first.on, "DX2-CMD": second.on,
      "DH-CMD": drying, "OA-SP": outdoor, "OA-CMD": opening,
      // Design balance only. Keep the target independent of exhaust proof and both flow stations.
      "RELIEF-SP": Math.max(0, outdoor - L.exhaust),
    };
    Object.assign(points, result);
    const priorEvents = history.events.length;
    for (const rule of normalAlarms) history.update(rule, now, points);
    samples.record(now, points);
    // Keep externally visible transitions, operator actions and specified observation times.
    if (frame || priorEvents !== history.events.length || (Object.keys(result) as (keyof Outputs)[]).some(k => result[k] !== outputs[k])) {
      steps.push({ atSec: now, mode, outputs: { ...result } });
    }
    Object.assign(outputs, result);
  }
  return { steps, samples: samples.retained(last), events: history.events };
}

export function simulateRtu(scenarioId: string): Trace {
  const scenario = scenarios.find(s => s.id === scenarioId);
  if (!scenario) throw new RangeError("Unknown RTU simulation case. Choose a test ID from rtuOperation().");
  return run(scenario);
}

// The fixed test inputs are independent of a project. Reuse their observed results for sheet evaluations.
let observed: ReturnType<typeof verify>[] | undefined;
export function rtuOperation() {
  observed ??= scenarios.map(scenario => verify(scenario, run(scenario)));
  return {
    sequence: clauses.map(c => ({ ...c })),
    alarms: rules.map(({ id, tag, priority, delaySec, condition, response, latched }) => ({ id, tag, priority, delaySec, condition, response, latched })),
    trends: trends.map(t => ({ ...t })),
    tests: observed.map(t => ({ ...t })),
  };
}
