// SPDX-License-Identifier: Apache-2.0
import type { ModelState } from "@permitzip/bim-kernel";
import type { ResolvedControlPoint } from "../controls/resolve";
import { namesIn } from "./aliases";
import { fillLiveText, MISSING } from "./text";
import type { UnitPoints } from "./unit";

/**
 * A unit's alarms and tests. Each names the points it reads, so a unit without
 * those points has no such row, and the words fill in from the same points the
 * sequence uses. The conditions and procedures come from #1957.
 */

export type AlarmPriority = "Critical" | "High" | "Service";
export interface AlarmRow {
  readonly key: string;
  /** The control point it watches, by id. */
  readonly pointId: string;
  readonly tag: string;
  readonly priority: AlarmPriority;
  readonly trigger: string;
  readonly response: string;
  /** Tokens with no value, as in a step. */
  readonly unresolved: readonly string[];
}

interface AlarmDef {
  readonly key: string;
  readonly on: string;
  readonly priority: AlarmPriority;
  readonly trigger: string;
  readonly response: string;
}
const ALARMS: readonly AlarmDef[] = [
  { key: "smoke", on: "smoke", priority: "Critical", trigger: "Duct smoke detector in alarm", response: "Unit stops. Reset the detector, then the unit, by hand." },
  { key: "fan_start", on: "sfp", priority: "High", trigger: "Fan requested, no proof for {sfon.setpoint}", response: "Heating and cooling stay off. Check the starter and the proof switch." },
  { key: "fan_stop", on: "sfp", priority: "High", trigger: "Fan off, still proven after {sfoff.setpoint}", response: "Check the proof switch and any local override." },
  { key: "outdoor_low", on: "oaf", priority: "High", trigger: "Occupied outdoor air below {unit.outdoor_air}", response: "Check the intake, the damper travel and the flow station." },
  { key: "co2_high", on: "zco2", priority: "High", trigger: "{zco2.limits}", response: "Check occupancy and measured outdoor air." },
  { key: "humidity_high", on: "zrh", priority: "High", trigger: "{zrh.limits}", response: "Check outdoor air, the sensor and the unit's dehumidification." },
  { key: "supply_high", on: "sat", priority: "High", trigger: "Supply air at or above {sathi.setpoint}", response: "Heating stops. Check airflow, the sensor and the unit's limits." },
  { key: "supply_low", on: "sat", priority: "High", trigger: "Supply air at or below {satlo.setpoint}", response: "Cooling stops. Check airflow, the sensor and the filter." },
  { key: "relief_proof", on: "rfp", priority: "High", trigger: "Relief fan requested without proof", response: "Check the relief fan and building pressure." },
  ...[1, 2, 3, 4].map((n): AlarmDef => ({ key: `exhaust_${n}`, on: `ef${n}p`, priority: "High", trigger: `{ef${n}.control.device} requested, no proof for {efdly.setpoint}`, response: "Check the fan and its proof switch." })),
];
/** An alarm that watches a value the unit can't act on has no row. */
const NEEDS: Readonly<Record<string, string>> = { supply_high: "heat", supply_low: "cool" };

export type Names = Readonly<Record<string, ResolvedControlPoint>>;
export const refsOf = (unitId: string, names: Names): Record<string, string> => ({ unit: unitId, ...Object.fromEntries(Object.entries(names).map(([n, r]) => [n, r.point.id as string])) });

export function alarmsOf(model: Pick<ModelState, "elements">, unitId: string, names: Names, points: UnitPoints): readonly AlarmRow[] {
  const refs = refsOf(unitId, names);
  const covered = new Set<string>();
  const rows: AlarmRow[] = [];
  for (const def of ALARMS) {
    const on = names[def.on];
    const needs = NEEDS[def.key];
    if (!on || (needs !== undefined && !names[needs])) continue;
    const trigger = fillLiveText(model, { template: def.trigger, refs });
    covered.add(on.point.id);
    rows.push({ key: def.key, pointId: on.point.id, tag: on.point.tag, priority: def.priority, trigger: trigger.text, response: def.response, unresolved: trigger.unresolved });
  }
  // Any other point someone marked as an alarm, in its own words.
  for (const r of points.points) {
    if (!r.point.alarm || covered.has(r.point.id)) continue;
    rows.push({ key: `point_${r.point.id}`, pointId: r.point.id, tag: r.point.tag, priority: "Service", trigger: r.point.alarmLimits || (r.point.type === "BI" || r.point.type === "BV" ? `${r.point.name}${r.point.range ? `: ${r.point.range.split("/").at(-1)?.trim() ?? ""}` : ""}` : MISSING), response: `Check ${r.point.name.toLowerCase()}.`, unresolved: [] });
  }
  return rows;
}

export type TestCategory = "Readiness" | "Point check" | "Functional" | "Turnover";
export interface TestDef {
  readonly key: string;
  readonly category: TestCategory;
  readonly title: string;
  readonly procedure: string;
  readonly expected: string;
  /** Starter steps it proves; the first one the unit has makes the test. Absent: every unit has it. */
  readonly steps?: readonly string[];
  /** Points it can't be run without. */
  readonly needs?: readonly string[];
  /** The offline simulation of the same case (#1957), for a unit it covers. */
  readonly simulation?: string;
}

const FUNCTIONAL: readonly TestDef[] = [
  { key: "occupied", simulation: "occupied", category: "Functional", steps: ["outdoor_air", "supply_fan"], needs: ["sfp"], title: "Occupied start", procedure: "Set the unit occupied with {sfp.tag} held off for part of the proof time. Measure outdoor, supply, relief and exhaust airflow against the balance report.", expected: "Outdoor air starts only after {proof.setpoint} of proof. Outdoor air reads {unit.outdoor_air}." },
  { key: "setback", simulation: "setback", category: "Functional", steps: ["setback"], title: "Setback", procedure: "Set the clock outside the schedule. Move the space below, then back above, the unoccupied heating setpoint, and past the cooling one.", expected: "The unit runs at the unoccupied setpoints with the outdoor air damper closed, and stops on recovery." },
  { key: "early_start", simulation: "warmup", category: "Functional", steps: ["setback"], title: "Early start", procedure: "Hold the space off setpoint before occupancy and step the clock through opening time.", expected: "The unit starts no more than {lead.setpoint} early and brings in outdoor air at occupancy." },
  { key: "override", simulation: "override", category: "Functional", steps: ["schedule"], title: "Local override", procedure: "Request one override after hours and time it.", expected: "Occupied setpoints hold for {ovr.setpoint}, then the unit goes back to setback." },
  { key: "gas_heat", category: "Functional", steps: ["gas_heat"], title: "Gas heat", procedure: "Call for heat. Measure the temperature rise at design airflow. Then remove fan proof.", expected: "Heat releases {hdif.setpoint} above setpoint and drops at once when proof is lost." },
  { key: "electric_heat", category: "Functional", steps: ["electric_heat"], title: "Electric heat", procedure: "Call for heat. Read the current and the temperature rise in each stage. Then remove fan proof.", expected: "Heat runs in {unit.heating_stages}, drops at once when proof is lost, and the fan runs {hoff.setpoint} after a normal stop." },
  { key: "dx_staging", simulation: "dx-staging", category: "Functional", steps: ["dx_cooling"], title: "Compressor staging", procedure: "Raise the space above setpoint, let it recover, then call for heating. Record stage times.", expected: "Compressors hold {con.setpoint} on and {coff.setpoint} off, and never run with heating." },
  { key: "restart", simulation: "restart", category: "Functional", steps: ["dx_cooling"], title: "Restart", procedure: "Cycle power with a compressor running.", expected: "The fan proves again and compressors wait {coff.setpoint}." },
  { key: "economizer", simulation: "economizer", category: "Functional", steps: ["economizer"], needs: ["oat"], title: "Free cooling and relief", procedure: "Call for cooling with outdoor air below the high limit. Measure outdoor and relief airflow and building pressure. Raise outdoor air above the limit.", expected: "The outdoor damper opens toward {unit.supply_air}, compressors wait {edly.setpoint}, and the damper returns to minimum above {ehi.setpoint}." },
  { key: "co2", simulation: "ventilation", category: "Functional", steps: ["co2_control"], title: "CO2 control", procedure: "Apply calibration gas or simulate the reading at {zco2.tag}, then release it.", expected: "Outdoor air rises to {boost.setpoint} at {co2sp.setpoint} and returns to {unit.outdoor_air} at {co2rel.setpoint}." },
  { key: "outdoor_tracking", simulation: "oa-tracking", category: "Functional", steps: ["outdoor_air"], needs: ["oaf"], title: "Outdoor airflow tracking", procedure: "Hold the damper so {oaf.tag} reads low, then release it.", expected: "The controller trims the damper and alarms while the flow is outside {oaband.setpoint}." },
  { key: "humidity", simulation: "maintenance", category: "Functional", steps: ["dehumidification"], needs: ["zrh"], title: "Dehumidification", procedure: "Raise, then lower, the reading at {zrh.tag} with the space at setpoint. Measure supply air temperature and humidity.", expected: "Reheat starts at {rhsp.setpoint}, holds space temperature and releases at {rhrel.setpoint}." },
  { key: "powered_relief", category: "Functional", steps: ["powered_relief"], title: "Relief fan", procedure: "Open the outdoor damper past the start position. Measure relief airflow and building pressure.", expected: "The relief fan starts at {rpos.setpoint} and stops with the supply fan." },
  { key: "barometric_relief", category: "Functional", steps: ["barometric_relief"], title: "Relief damper", procedure: "Run full free cooling. Watch the relief damper and read building pressure at the entrance doors.", expected: "The damper opens freely and closes when outdoor air returns to minimum. Doors close by themselves." },
  { key: "exhaust", simulation: "exhaust-proof", category: "Functional", steps: ["exhaust_interlock"], title: "Exhaust interlock", procedure: "Start and stop each unit that releases the fan. Measure exhaust and outdoor airflow in every combination.", expected: "The fan runs with {ef1.control.interlock}. Outdoor air is at or above exhaust in every case." },
  { key: "fan_failure", simulation: "fan-failure", category: "Functional", steps: ["supply_fan"], needs: ["sfp"], title: "Lost fan proof", procedure: "Hold {sfp.tag} off on a start, restore it, then remove it while heating or cooling runs.", expected: "The alarm comes after {sfon.setpoint}. Heating and cooling need proof and drop at once without it." },
  { key: "fan_stop", simulation: "fan-stop", category: "Functional", steps: ["supply_fan"], needs: ["sfp"], title: "Fan fails to stop", procedure: "Stop the unit with {sfp.tag} still made, then restore it.", expected: "The alarm comes after {sfoff.setpoint} and clears when proof drops." },
  { key: "smoke", category: "Functional", steps: ["smoke_shutdown"], title: "Smoke shutdown", procedure: "Trip the detector at {smoke.tag} by its approved test method with the unit running.", expected: "The unit stops at once without the controller, reports the alarm and stays off until reset by hand." },
  { key: "safety", simulation: "safety", category: "Functional", steps: ["protection"], title: "Safety lockout", procedure: "Open the safety contact. Acknowledge, try to reset early, restart, then restore and reset.", expected: "Every request drops at once. Neither acknowledging nor restarting releases the lockout." },
  { key: "sensors", simulation: "sensors", category: "Functional", steps: ["sensor_loss"], title: "Lost sensors", procedure: "Disconnect each sensor in turn, then restore it.", expected: "Heating and cooling stop on a lost space or supply temperature. Each lost reading is reported as bad, never as zero." },
  { key: "communications", simulation: "communications", category: "Functional", steps: ["local_operation"], title: "Lost network", procedure: "Disconnect the network at the unit, then restore it.", expected: "The unit runs its own schedule and setpoints, and control returns without a leftover override." },
];

const READINESS: readonly TestDef[] = [
  { key: "selection", category: "Readiness", title: "Equipment selection", procedure: "Compare the submitted unit with the scheduled loads at mixed-air conditions, its stages, its accessories and this sequence.", expected: "Every difference is recorded and accepted." },
  { key: "startup", category: "Readiness", title: "Startup and safeties", procedure: "Get the startup and safety inspection reports, the test plan and the interlock list.", expected: "The unit is released for testing with its protections in service." },
  { key: "balance", category: "Readiness", title: "Air balance", procedure: "Compare the balance report with the airflows on this sheet, at minimum and full outdoor air.", expected: "Measured airflows are within the tolerance the design gives." },
  { key: "integration", category: "Readiness", title: "Controller integration", procedure: "For each request, motor and limit, find the one controller that writes it. Release every test override.", expected: "One writer for each point, and the unit's own protection keeps the last word." },
];
const TURNOVER: readonly TestDef[] = [
  { key: "alarms_and_trends", category: "Turnover", title: "Alarm delivery and trends", procedure: "Send a sample alarm by each route and open the stored trends, including a lost reading.", expected: "Alarms arrive, and trends keep their times, units and quality." },
  { key: "automatic", category: "Turnover", title: "Back to automatic", procedure: "Look for leftover overrides, temporary values and test schedules.", expected: "None are left and the unit runs on its schedule." },
  { key: "handover", category: "Turnover", title: "Handover", procedure: "Review open items and retests. Hand over the points list, this sequence, backups, trends and test records, and train the operator.", expected: "Accepted in writing. Tests that wait for a season are listed by name." },
];

export interface TestPlanItem {
  readonly key: string;
  readonly category: TestCategory;
  readonly title: string;
  readonly procedure: string;
  readonly expected: string;
  /** The control points it exercises, by id. */
  readonly pointIds: readonly string[];
  /** The starter step it proves, when the unit still has that step. */
  readonly stepKey?: string;
  readonly simulation?: string;
  readonly unresolved: readonly string[];
}

export function testPlanOf(model: Pick<ModelState, "elements">, unitId: string, names: Names, points: UnitPoints, steps: ReadonlySet<string>): readonly TestPlanItem[] {
  const refs = refsOf(unitId, names);
  const item = (def: TestDef): TestPlanItem => {
    const [procedure, expected] = [def.procedure, def.expected].map((template) => fillLiveText(model, { template, refs })) as [ReturnType<typeof fillLiveText>, ReturnType<typeof fillLiveText>];
    const stepKey = def.steps?.find((s) => steps.has(s));
    return {
      key: def.key, category: def.category, title: def.title, procedure: procedure.text, expected: expected.text,
      pointIds: [...new Set([...(def.needs ?? []), ...namesIn(def.procedure), ...namesIn(def.expected)].flatMap((n) => (names[n] ? [names[n].point.id as string] : [])))].sort(),
      ...(stepKey ? { stepKey } : {}), ...(def.simulation ? { simulation: def.simulation } : {}),
      unresolved: [...new Set([...procedure.unresolved, ...expected.unresolved])],
    };
  };
  const wired = points.points.filter((r) => ["AI", "AO", "BI", "BO"].includes(r.point.type));
  return [
    ...READINESS.map(item),
    ...wired.map((r): TestPlanItem => ({
      key: `point_${r.point.id}`, category: "Point check", title: `${r.point.tag} ${r.point.name}`, pointIds: [r.point.id], unresolved: [],
      procedure: `Trace ${r.point.terminal || `terminal ${MISSING}`} to the device and compare the reading or the action with an independent instrument.`,
      expected: `${r.point.range || r.point.units || r.point.type}${r.point.failPosition ? `. ${r.point.failPosition} on lost power or signal` : ""}.`,
    })),
    ...FUNCTIONAL.filter((d) => (d.steps ?? []).some((s) => steps.has(s)) && (d.needs ?? []).every((n) => names[n])).map(item),
    ...TURNOVER.map(item),
  ];
}
