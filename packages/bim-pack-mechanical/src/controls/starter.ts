// SPDX-License-Identifier: Apache-2.0
import type { BimElement, PartInstance, PartSection } from "@permitzip/bim-kernel";
import type { ControlPointInput } from "./points";
import { controlsIndexOf, ownControllerSection, sectionsOf } from "./resolve";

/**
 * A starting set of points for a unit, from the sections its type has: a
 * section the unit lacks gives no point, and a count (heat stages, fan
 * speeds) is read from the section's own parameters. No setpoint, terminal or
 * network object is proposed: those come from the design and the controller's
 * own data, so the starter leaves them blank for the script to fill. Only what
 * an older `mechanical.rtu_controls` record already assigns is carried over, so
 * giving that unit points loses none of it.
 */

type Elements = Readonly<Record<string, BimElement>>;
export type StarterPoint = Omit<ControlPointInput, "id" | "hostId" | "linkId" | "servesId" | "interlockIds" | "interlockLogic"> & {
  /** A name that stays the same for one section and purpose ("supply_fan.proof"), to override or leave out one point. */
  readonly key: string;
};

type Draft = Omit<StarterPoint, "key" | "sectionId" | "furnished"> & { readonly key: string };

const percent = { units: "%", range: "0 to 100" } as const;
const sentence = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

function count(section: PartSection, values: Readonly<Record<string, unknown>>, sectionNames: readonly string[], typeNames: readonly string[]): number | null {
  for (const [from, names] of [[section.params ?? {}, sectionNames], [values, typeNames]] as const) {
    for (const n of names) {
      const v = (from as Readonly<Record<string, unknown>>)[n];
      if (typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 12) return v;
    }
  }
  return null;
}

const textParam = (section: PartSection, ...names: string[]): string => names.map((n) => section.params?.[n]).find((v): v is string => typeof v === "string") ?? "";

function sensorPoint(section: PartSection): Draft {
  const what = `${textParam(section, "sensor_kind", "measurement")} ${section.name} ${section.id}`.toLowerCase();
  const name = sentence(section.name);
  if (/smoke/.test(what)) return { key: "alarm", name, type: "BI", signal: "Dry contact", range: "Normal / alarm", alarm: true, trend: false };
  if (/co2|carbon dioxide|air quality/.test(what)) return { key: "value", name, type: "AI", units: "ppm", trend: true };
  if (/humid|\brh\b/.test(what)) return { key: "value", name, type: "AI", units: "% RH", range: "0 to 100", trend: true };
  if (/occupan|motion/.test(what)) return { key: "value", name, type: "BI", signal: "Dry contact", range: "Vacant / occupied", trend: true };
  if (/temp/.test(what)) return { key: "value", name, type: "AI", units: "°F", trend: true };
  if (/switch|status|float|overflow|freeze/.test(what)) return { key: "value", name, type: "BI", signal: "Dry contact", alarm: true };
  return { key: "value", name, type: "AI", trend: true };
}

const stages = (n: number, label: string, tag: string): Draft[] =>
  Array.from({ length: n }, (_, i) => ({ key: `stage_${i + 1}`, name: n === 1 ? label : `${label} stage ${i + 1}`, tag: n === 1 ? tag : `${tag}${i + 1}`, type: "BO" as const, range: "Off / on", trend: true }));

const command = (name: string, tag: string): Draft => ({ key: "command", name: `${name} command`, tag: `${tag}-C`, type: "AO", ...percent, trend: true });

/** The points one section calls for. `values` are the unit's own parameters. */
function sectionPoints(section: PartSection, values: Readonly<Record<string, unknown>>, sections: readonly PartSection[]): readonly Draft[] {
  const name = sentence(section.name);
  const words = `${section.name} ${section.id}`.toLowerCase();
  switch (section.role) {
    case "damper":
    case "mixing_box":
    case "intake": {
      const outdoor = section.role !== "damper" || /outdoor|outside|economi|\boa\b/.test(words);
      // A plain hood has no actuator: only a section said to have a damper is commanded.
      if (section.role === "intake" && !/damper|economi/.test(words)) return [];
      const dampers = sections.filter((s) => s.role === "damper");
      // A mixing box is commanded only while the unit doesn't list its dampers.
      if (section.role !== "damper" && dampers.length > 0) return [];
      // One motor drives linked dampers, so they have one command: the outdoor damper's.
      const linked = dampers.filter((s) => s.params?.["actuators"] === "linked");
      if (linked.includes(section) && section !== (linked.find((s) => s.id === "oa_damper") ?? linked[0])) return [];
      const tag = outdoor ? "OAD" : "DMP";
      const damper = section.role === "damper" ? (name.split(",")[0] ?? name) : name;
      return [command(damper, tag), { key: "position", name: `${damper} position`, tag: `${tag}-P`, type: "AI", ...percent, trend: true }];
    }
    case "fan":
    case "powered_exhaust": {
      const tag = /exhaust|relief/.test(words) || section.role === "powered_exhaust" ? "EF" : /return/.test(words) ? "RF" : "SF";
      const speeds = count(section, values, ["speeds", "fan_speeds"], ["fan_speeds"]);
      const variable = /vfd|variable|ecm/i.test(`${textParam(section, "speed_control", "drive")} ${words}`);
      return [
        { key: "start", name: `${name} start/stop`, tag: `${tag}-C`, type: "BO", range: "Off / on", trend: true },
        ...(variable
          ? [{ key: "speed", name: `${name} speed`, tag: `${tag}-S`, type: "AO" as const, ...percent, trend: true }]
          : speeds !== null && speeds > 1
            ? Array.from({ length: speeds - 1 }, (_, i) => ({ key: `speed_${i + 2}`, name: speeds === 2 ? `${name} high speed` : `${name} speed ${i + 2}`, tag: speeds === 2 ? `${tag}-HI` : `${tag}-S${i + 2}`, type: "BO" as const, range: "Off / on", trend: true }))
            : []),
        { key: "proof", name: `${name} proof`, tag: `${tag}-P`, type: "BI", signal: "Dry contact", range: "Off / running", alarm: true, trend: true },
      ];
    }
    case "heating_coil":
    case "preheat":
    case "reheat": {
      const tag = section.role === "reheat" ? "RH" : section.role === "preheat" ? "PH" : "HT";
      const n = count(section, values, ["stages", "heat_stages"], section.role === "heating_coil" ? ["heat_stages", "heating_stages"] : []);
      return n !== null ? stages(n, name, tag) : [command(name, tag)];
    }
    case "cooling_coil": {
      const n = count(section, values, ["stages", "cooling_stages"], ["cooling_stages"]);
      return n !== null ? stages(n, name, "CL") : [command(name, "CL")];
    }
    case "compressor": {
      const n = count(section, values, ["stages", "quantity"], ["compressor_stages"]) ?? section.quantity ?? 1;
      return stages(n, name, "CMP");
    }
    case "heat_recovery":
    case "humidifier":
    case "valve":
      return [command(name, section.role === "valve" ? "V" : section.role === "humidifier" ? "HUM" : "ERW")];
    case "pump":
    case "boiler":
    case "chiller":
    case "cooling_tower": {
      const tag = { pump: "P", boiler: "B", chiller: "CH", cooling_tower: "CT" }[section.role];
      return [
        { key: "start", name: `${name} enable`, tag: `${tag}-C`, type: "BO", range: "Off / on", trend: true },
        { key: "proof", name: `${name} status`, tag: `${tag}-P`, type: "BI", signal: "Dry contact", range: "Off / running", alarm: true, trend: true },
      ];
    }
    case "smoke_detector":
      return [{ key: "alarm", name, type: "BI", signal: "Dry contact", range: "Normal / alarm", alarm: true, trend: false }];
    case "sensor":
      return [sensorPoint(section)];
    default:
      return [];
  }
}

/** Network values of a unit that has its own controller; which setpoints it has follows what it can do. */
function unitPoints(sections: readonly PartSection[]): Draft[] {
  const has = (...roles: string[]) => sections.some((s) => roles.includes(s.role));
  const [cools, heats] = [has("cooling_coil", "compressor"), has("heating_coil", "preheat", "reheat")];
  return [
    { key: "occupied", name: "Occupied mode", tag: "OCC", type: "BV", range: "Unoccupied / occupied", access: "Read/write", trend: true },
    ...(cools ? [{ key: "cooling_setpoint", name: "Occupied cooling setpoint", tag: "CSP", type: "AV" as const, units: "°F", access: "Read/write" as const, trend: true }] : []),
    ...(heats ? [{ key: "heating_setpoint", name: "Occupied heating setpoint", tag: "HSP", type: "AV" as const, units: "°F", access: "Read/write" as const, trend: true }] : []),
    { key: "alarm", name: "General alarm", tag: "ALM", type: "BV", range: "Normal / alarm", access: "Read", alarm: true, trend: true },
  ];
}

export function starterPointsOf(elements: Elements, part: PartInstance): StarterPoint[] {
  const type = elements[part.typeId];
  if (type?.kind !== "part_type") return [];
  const values = { ...type.definition.typeValues, ...part.values };
  const sections = sectionsOf(elements, part);
  const out: StarterPoint[] = [];
  for (const s of sections) {
    for (const { key, ...p } of sectionPoints(s, values, sections)) out.push({ ...p, key: `${s.id}.${key}`, purpose: `${s.id}.${key}`, sectionId: s.id, furnished: "Factory", group: "core" });
  }
  // A plain device or fan with no sections described still has its own start and proof only when the script says so.
  const own = ownControllerSection(elements, part);
  if (own && sections.some((s) => s.role !== "controls" && s.role !== "sensor")) {
    for (const { key, ...p } of unitPoints(sections)) out.push({ ...p, key: `unit.${key}`, purpose: `unit.${key}`, furnished: "Factory", group: "core" });
  }
  const older = new Map(controlsIndexOf(elements).older.flatMap(({ systemId, point }) => (systemId === part.id ? [[point.purpose, point] as const] : [])));
  return out.map((p): StarterPoint => {
    const was = older.get(p.key);
    return was ? { ...p, ...(was.signal ? { signal: was.signal } : {}), ...(was.terminal ? { terminal: was.terminal } : {}), ...(was.network ? { network: was.network } : {}) } : p;
  });
}
