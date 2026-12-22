// SPDX-License-Identifier: Apache-2.0
/** Offline RTU-1 design assumptions. The example has no field device interface. */
export const limits = {
  heating: 68, cooling: 74, setbackHeat: 60, setbackCool: 82,
  supply: 2000, minimumOutdoor: 400, boostOutdoor: 700, exhaust: 300,
  initialOpening: 20, trimIntervalSec: 15, trimCap: 10, trimBandCfm: 20,
  overrideSec: 1800, leadSec: 1800, proofSec: 10, changeoverSec: 60,
  minimumOnSec: 60, minimumOffSec: 180, stageDelaySec: 120, freeCoolingSec: 120,
} as const;

export type Value = number | boolean | string | null;
export interface Inputs {
  "SF-STS": boolean | null;
  ZRH: number | null;
  SAFETY: boolean | null;
  FILTER: boolean;
  "COMM-FAIL": boolean;
  ZT: number | null;
  SAT: number | null;
  OAT: number | null;
  ZCO2: number | null;
  "OA-CFM": number | null;
  "RELIEF-CFM": number | null;
  "EA-CFM": number | null;
  "EF-STS": boolean | null;
}
export type Mode = "Off" | "Setback" | "Warm-up" | "Cool-down" | "Occupied" | "Override" | "Lockout";
export interface Outputs {
  "SF-CMD": boolean;
  "EF-CMD": boolean;
  "HTG-CMD": boolean;
  "DX1-CMD": boolean;
  "DX2-CMD": boolean;
  "DH-CMD": boolean;
  "OA-CMD": number;
  "OA-SP": number;
  "RELIEF-SP": number;
  "HTG-SP": number;
  "CLG-SP": number;
  MODE: Mode;
  OCC: boolean;
}
export type Points = Inputs & Outputs & { ACK: boolean; RESET: boolean; OVR: boolean };
type Tag = keyof Points;
export interface Step { atSec: number; mode: string; outputs: Record<string, Value> }
export interface Sample { atSec: number; tag: string; value: Value; quality: string }
export interface AlarmEvent { atSec: number; id: string; state: string }
export interface Trace { steps: Step[]; samples: Sample[]; events: AlarmEvent[] }

interface AlarmRule {
  id: string;
  tag: Tag;
  priority: "Critical" | "High" | "Service";
  delaySec: number;
  condition: string;
  response: string;
  latched: boolean;
  fault: (points: Points, active: boolean) => boolean;
}

// The controller establishes OA-SP only after stable supply proof, including morning free cooling.
const airRequested = (p: Points) => p["SF-CMD"] && p["SF-STS"] === true && p["OA-SP"] > 0;

// The evaluator and schedule use the same delays and release thresholds.
export const rules: readonly AlarmRule[] = [
  { id: "SAFETY", tag: "SAFETY", priority: "Critical", delaySec: 0, latched: true,
    condition: "Independent safety trip or missing contact", response: "Lock out. Restore the contact, acknowledge and reset locally.",
    fault: p => p.SAFETY !== false },
  { id: "FAN-START", tag: "SF-STS", priority: "High", delaySec: 30, latched: false,
    condition: "Fan requested without proof", response: "Hold heat, cooling and ventilation. Check the starter and proof input.",
    fault: p => p["SF-CMD"] && p["SF-STS"] !== true },
  { id: "FAN-STOP", tag: "SF-STS", priority: "High", delaySec: 15, latched: false,
    condition: "Fan off without stopped proof", response: "Check the independent contact and local override.",
    fault: p => !p["SF-CMD"] && p["SF-STS"] !== false },
  { id: "OA-LOW", tag: "OA-CFM", priority: "High", delaySec: 60, latched: false,
    condition: "Occupied OA below 400 CFM, clears at 420", response: "Check intake, damper travel and measured flow.",
    fault: (p, active) => p.OCC && airRequested(p) && p["OA-SP"] >= limits.minimumOutdoor && p["OA-CFM"] !== null &&
      p["OA-CFM"] < limits.minimumOutdoor + (active ? 20 : 0) },
  { id: "OA-TRACK", tag: "OA-CFM", priority: "High", delaySec: 60, latched: false,
    condition: "Boost or free cooling more than 20 CFM below OA-SP", response: "Check outdoor airflow and damper travel. Clear within 20 CFM or when demand ends.",
    fault: p => airRequested(p) && p["OA-SP"] > limits.minimumOutdoor && p["OA-CFM"] !== null &&
      p["OA-SP"] - p["OA-CFM"] > limits.trimBandCfm },
  { id: "RELIEF-TRACK", tag: "RELIEF-CFM", priority: "High", delaySec: 60, latched: false,
    condition: "Relief differs from RELIEF-SP by more than 20 CFM", response: "Verify the relief path and pressure balance. Clear in band or on shutdown.",
    fault: p => airRequested(p) && p["RELIEF-CFM"] !== null && Math.abs(p["RELIEF-CFM"] - p["RELIEF-SP"]) > limits.trimBandCfm },
  { id: "EA-TRACK", tag: "EA-CFM", priority: "High", delaySec: 60, latched: false,
    condition: "Exhaust differs from 300 CFM by more than 20 with OA active", response: "Verify measured exhaust independently of fan proof. Clear in band or on shutdown.",
    fault: p => p["EF-CMD"] && airRequested(p) && p["EA-CFM"] !== null && Math.abs(p["EA-CFM"] - limits.exhaust) > limits.trimBandCfm },
  { id: "EF-FAIL", tag: "EF-STS", priority: "High", delaySec: 30, latched: false,
    condition: "Exhaust proof off or unavailable with OA active", response: "Verify exhaust operation and proof contact. Clear on proof or shutdown.",
    fault: p => p["EF-CMD"] && p["EF-STS"] !== true },
  { id: "CO2-HIGH", tag: "ZCO2", priority: "High", delaySec: 120, latched: false,
    condition: "Occupied CO2 at least 1,200 ppm, clears at 1,000", response: "Verify occupancy and measured ventilation.",
    fault: (p, active) => p.OCC && p.ZCO2 !== null && (active ? p.ZCO2 > 1000 : p.ZCO2 >= 1200) },
  { id: "RH-HIGH", tag: "ZRH", priority: "High", delaySec: 600, latched: false,
    condition: "Occupied RH at least 60%, clears at 55%", response: "Check OA, sensor and unit moisture removal.",
    fault: (p, active) => p.OCC && p.ZRH !== null && (active ? p.ZRH > 55 : p.ZRH >= 60) },
  { id: "FILTER", tag: "FILTER", priority: "Service", delaySec: 120, latched: false,
    condition: "Dirty filter switch closed", response: "Inspect filter and switch. Clear on restoration.",
    fault: p => p.FILTER },
  { id: "COMM", tag: "COMM-FAIL", priority: "High", delaySec: 30, latched: false,
    condition: "Supervisory link unavailable", response: "Use the local schedule and setpoints. Check the link.",
    fault: p => p["COMM-FAIL"] },
  { id: "SAT-LIMIT", tag: "SAT", priority: "High", delaySec: 10, latched: false,
    condition: "Supply at or beyond 45 / 110°F, clears inside 48–107°F", response: "Check the supply sensor and unit limits.",
    fault: (p, active) => p["SF-CMD"] && p.SAT !== null && (active ? p.SAT < 48 || p.SAT > 107 : p.SAT <= 45 || p.SAT >= 110) },
  ...(["ZT", "SAT", "OAT", "ZCO2", "ZRH", "OA-CFM", "EA-CFM", "RELIEF-CFM"] as const).map((tag): AlarmRule => ({
    id: tag + "-BAD", tag, priority: tag === "ZT" || tag === "SAT" ? "High" : "Service", delaySec: 5, latched: false,
    condition: tag + " missing or invalid",
    response: tag === "ZT" || tag === "SAT" ? "Inhibit heat and DX. Verify sensor."
      : tag === "OAT" ? "Disable economizer."
        : tag === "ZRH" ? "Release dehumidification. Verify humidity sensor."
        : tag === "ZCO2" ? "Suspend boost. Verify the zone sensor."
        : tag === "OA-CFM" ? "Use nominal opening. Verify flow separately." : "Restore the flow station. Verify actual air balance.",
    fault: p => p[tag] === null,
  })),
];

interface AlarmState { since: number; active: boolean; acknowledged: boolean; restored: boolean }

/** One history per simulated unit. Acknowledgement never removes a fault or releases a trip. */
export class AlarmHistory {
  readonly events: AlarmEvent[] = [];
  private readonly status = new Map<string, AlarmState>();

  update(rule: AlarmRule, atSec: number, points: Points): boolean {
    const { id, latched } = rule;
    const prior = this.status.get(id);
    const fault = rule.fault(points, prior?.active ?? false);
    if (!fault && !prior) return false;
    const state = prior ?? { since: atSec, active: false, acknowledged: false, restored: false };
    const emit = (event: string) => this.events.push({ atSec, id, state: event });
    if (fault && (!state.active || state.restored) && atSec - state.since >= rule.delaySec) {
      emit("active");
      state.active = true;
      state.acknowledged = false;
      state.restored = false;
    }
    if (state.active && !state.acknowledged && points.ACK) {
      emit("acknowledged");
      state.acknowledged = true;
    }
    if (!fault) {
      if (state.active && !state.restored) {
        emit("normal");
        state.restored = true;
      }
      if (!state.active || !latched || (points.RESET && state.acknowledged)) {
        if (latched && state.active) emit("reset");
        this.status.delete(id);
        return false;
      }
    }
    this.status.set(id, state);
    return state.active;
  }
}

const timed = new Set<Tag>(["ZT", "SAT", "OAT", "ZCO2", "ZRH", "OA-CFM", "OA-CMD", "RELIEF-CFM", "EA-CFM"]);
const tags: Tag[] = ["SF-CMD", "SF-STS", "SAT", "ZT", "ZCO2", "OA-CMD", "OAT", "OA-CFM", "ZRH", "SAFETY",
  "OVR", "HTG-CMD", "DX1-CMD", "DX2-CMD", "DH-CMD", "OCC", "OA-SP", "MODE", "ACK", "RESET", "FILTER", "HTG-SP", "CLG-SP", "COMM-FAIL",
  "RELIEF-CFM", "EA-CFM", "EF-CMD", "EF-STS", "RELIEF-SP"];
/** How the offline run prints each reading: an amount's unit, or its two states. */
const units: Readonly<Record<Tag, string>> = {
  SAT: "°F", ZT: "°F", OAT: "°F", "HTG-SP": "°F", "CLG-SP": "°F", ZCO2: "ppm", ZRH: "% RH", "OA-CMD": "%",
  "OA-CFM": "CFM", "OA-SP": "CFM", "RELIEF-CFM": "CFM", "RELIEF-SP": "CFM", "EA-CFM": "CFM",
  "SF-CMD": "Off/On", "SF-STS": "Off/On", "EF-CMD": "Off/On", "EF-STS": "Off/On", "HTG-CMD": "Off/On", "DX1-CMD": "Off/On", "DX2-CMD": "Off/On", "DH-CMD": "Off/On", OCC: "Off/On",
  SAFETY: "Normal/Trip", OVR: "Idle/Push", FILTER: "Clean/Dirty", "COMM-FAIL": "Normal/Fault", ACK: "Idle/Ack", RESET: "Idle/Reset", MODE: "",
};
export const trends = tags.map(tag => ({
  tag, unit: units[tag], method: timed.has(tag) ? "Interval" : "On change",
  intervalSec: timed.has(tag) ? 300 : 0, retentionDays: timed.has(tag) ? 30 : 90,
}));

/** Timed trends also record quality transitions. A lost reading is never replaced by zero. */
export class TrendHistory {
  private readonly latest = new Map<Tag, Sample>();
  private readonly rows: Sample[] = [];

  record(atSec: number, points: Points): void {
    for (const { tag, intervalSec } of trends) {
      const value = points[tag];
      const quality = value === null ? "bad" : "good";
      const prior = this.latest.get(tag);
      if (prior && prior.quality === quality && (intervalSec ? atSec % intervalSec !== 0 : value === prior.value)) continue;
      const sample = { atSec, tag, value, quality };
      this.rows.push(sample);
      this.latest.set(tag, sample);
    }
  }

  retained(atSec: number): Sample[] {
    const days = new Map<string, number>(trends.map(t => [t.tag, t.retentionDays]));
    return this.rows.filter(s => s.atSec <= atSec && atSec - s.atSec < (days.get(s.tag) ?? 0) * 86400);
  }
}
