// SPDX-License-Identifier: Apache-2.0
import type { PartSection } from "@permitzip/bim-kernel";
import type { ControlPointType } from "../controls/points";
import type { ResolvedControlPoint } from "../controls/resolve";
import { UNIT_REF } from "./steps";
import type { UnitFacts, UnitPoints } from "./unit";

/**
 * The names the starter text gives a unit's points, and what each is for. A
 * device point is found by its purpose, made from a section of the unit
 * ("supply_fan.proof") or given by the script ("space.temperature"). A setting
 * is a value someone adjusts: it is a control point too, so the points list,
 * the sequence and the controller's own list hold one number. The starter adds
 * a missing setting with a blank value, never with a typical one.
 */

type Finder = readonly string[] | { readonly roles: readonly string[]; readonly match?: (s: PartSection) => boolean; readonly keys: readonly string[] };
const at = (roles: readonly string[], ...keys: string[]): Finder => ({ roles, keys });
const sensor = (kind: string): Finder => ({ roles: ["sensor"], match: (s) => s.params?.sensor_kind === kind, keys: ["value"] });

const DEVICES = {
  sf: [at(["fan"], "start")],
  sfp: [at(["fan"], "proof")],
  // The outdoor damper by its section id. A unit that lists no such section can still have a damper in its mixing box, or one damper.
  oad: [["outdoor.damper", "oa_damper.command"], at(["mixing_box"], "command"), { roles: ["damper"], match: (s) => s.id !== "ra_damper", keys: ["command"] }],
  oaf: [["outdoor.airflow"]],
  oat: [["outdoor.temperature"]],
  sat: [["supply.temperature", "supply_temp.value"]],
  zt: [["space.temperature"]],
  zrh: [["space.humidity"], sensor("humidity")],
  zco2: [["space.co2"], sensor("co2")],
  heat: [at(["heating_coil"], "stage_1", "command")],
  cool: [at(["cooling_coil", "compressor"], "stage_1", "command")],
  dry: [at(["reheat"], "stage_1", "command")],
  smoke: [at(["smoke_detector"], "alarm"), { roles: ["sensor"], match: (s) => s.params?.sensor_kind === "smoke", keys: ["alarm"] }],
  rf: [at(["powered_exhaust"], "start")],
  rfp: [at(["powered_exhaust"], "proof")],
  occ: [["unit.occupied"]],
  csp: [["unit.cooling_setpoint"]],
  hsp: [["unit.heating_setpoint"]],
} as const satisfies Readonly<Record<string, readonly Finder[]>>;

export interface Setting {
  readonly purpose: string;
  readonly name: string;
  readonly tag: string;
  readonly units?: string;
  readonly type: ControlPointType;
}
const setting = (purpose: string, name: string, tag: string, units?: string): Setting => ({ purpose, name, tag, type: "AV", ...(units ? { units } : {}) });

export const SETTINGS = {
  ovr: setting("unit.override_time", "Local override time", "OVR-T", "min"),
  uhsp: setting("unit.unoccupied_heating_setpoint", "Unoccupied heating setpoint", "UHSP", "°F"),
  ucsp: setting("unit.unoccupied_cooling_setpoint", "Unoccupied cooling setpoint", "UCSP", "°F"),
  lead: setting("unit.start_lead_time", "Longest early start", "LEAD-T", "min"),
  chg: setting("unit.changeover_delay", "Delay between heating and cooling", "CHG-T", "s"),
  proof: setting("supply_fan.proof_delay", "Fan proof before heating or cooling", "SFP-T", "s"),
  sfon: setting("supply_fan.start_alarm_delay", "Fan start alarm delay", "SFON-T", "s"),
  sfoff: setting("supply_fan.stop_alarm_delay", "Fan stop alarm delay", "SFOFF-T", "s"),
  hdif: setting("heating.differential", "Heating differential", "HDIF", "°F"),
  hoff: setting("heating.fan_off_delay", "Fan run after electric heat", "HOFF-T", "s"),
  sathi: setting("supply.high_limit", "High supply air limit", "SAT-HI", "°F"),
  satlo: setting("supply.low_limit", "Low supply air limit", "SAT-LO", "°F"),
  cdif: setting("cooling.differential", "Cooling differential", "CDIF", "°F"),
  cs2t: setting("cooling.stage_2_delay", "Cooling stage 2 delay", "CL2-T", "s"),
  cs2d: setting("cooling.stage_2_differential", "Cooling stage 2 differential", "CL2-D", "°F"),
  con: setting("cooling.minimum_on", "Compressor minimum run", "CON-T", "s"),
  coff: setting("cooling.minimum_off", "Compressor minimum off", "COFF-T", "s"),
  oaband: setting("outdoor.airflow_band", "Outdoor airflow band", "OA-BAND", "CFM"),
  co2sp: setting("space.co2_setpoint", "CO2 setpoint", "CO2-SP", "ppm"),
  co2rel: setting("space.co2_release", "CO2 release", "CO2-REL", "ppm"),
  boost: setting("outdoor.co2_airflow", "Outdoor airflow on CO2", "OA-CO2", "CFM"),
  ehi: setting("economizer.high_limit", "Economizer high limit", "ECON-HI", "°F"),
  edly: setting("economizer.compressor_delay", "Free cooling before compressors", "ECON-T", "s"),
  rhsp: setting("space.humidity_setpoint", "Dehumidification setpoint", "RH-SP", "% RH"),
  rhrel: setting("space.humidity_release", "Dehumidification release", "RH-REL", "% RH"),
  rpos: setting("relief.open_position", "Outdoor damper position that starts relief", "RLF-SP", "%"),
  efdly: setting("exhaust.alarm_delay", "Exhaust proof alarm delay", "EF-T", "s"),
} as const satisfies Readonly<Record<string, Setting>>;

export const isSetting = (name: string): name is keyof typeof SETTINGS => Object.hasOwn(SETTINGS, name);

/** The point each device name stands for on this unit. A name with no point is left out, so its text prints MISSING. */
export function unitNames(facts: UnitFacts, points: UnitPoints): Readonly<Record<string, ResolvedControlPoint>> {
  const out: Record<string, ResolvedControlPoint> = {};
  const find = (finder: Finder): ResolvedControlPoint | undefined => {
    if ("roles" in finder) {
      for (const s of facts.sections) {
        if (!finder.roles.includes(s.role) || (finder.match && !finder.match(s))) continue;
        for (const k of finder.keys) {
          const hit = points.byPurpose.get(`${s.id}.${k}`);
          if (hit) return hit;
        }
      }
      return undefined;
    }
    for (const purpose of finder) {
      const hit = points.byPurpose.get(purpose);
      if (hit) return hit;
    }
    return undefined;
  };
  for (const [name, finders] of Object.entries(DEVICES)) {
    for (const finder of finders as readonly Finder[]) {
      const hit = find(finder);
      if (hit) {
        out[name] = hit;
        break;
      }
    }
  }
  for (const [name, s] of Object.entries(SETTINGS)) {
    const hit = points.byPurpose.get(s.purpose);
    if (hit) out[name] = hit;
  }
  // Exhaust fans are numbered: a unit can release several.
  points.exhaust.forEach((r, i) => {
    out[`ef${i + 1}`] = r;
    const proof = r.host ? points.exhaustProof.get(r.host.id) : undefined;
    if (proof) out[`ef${i + 1}p`] = proof;
  });
  return out;
}

/** The names a template uses, in order, without `unit`. */
export function namesIn(template: string): string[] {
  return [...new Set([...template.matchAll(/\{([a-z][a-z0-9_]*)/g)].flatMap((m) => (m[1] && m[1] !== UNIT_REF ? [m[1]] : [])))];
}
