// SPDX-License-Identifier: Apache-2.0
import type { BimElement, ElementId, PartInstance } from "@permitzip/bim-kernel";
import { exhaustPathOf } from "../automation/airflow";
import { unitPointsOf } from "../sequence/unit";
import { olderTagFor, type OlderRtuTag } from "./older-record";
import { isHardwarePoint, trendText, type ControlPointType } from "./points";
import { controlLinks, controlName, controlsIndexOf, deviceText, sectionsOf, type ResolvedControlPoint } from "./resolve";
import { starterPointsOf, type StarterPoint } from "./starter";

/**
 * One unit's controls as its drawings show them: every point that serves it,
 * what its sections still call for, and the controllers they land on. A
 * terminal is only ever one a record in the model gives.
 */

type Elements = Readonly<Record<string, BimElement>>;

export interface UnitPoint {
  /** The control point, or null while it is only proposed. */
  readonly id: ElementId | null;
  readonly purpose: string;
  readonly tag: string;
  readonly name: string;
  readonly type: ControlPointType | string;
  readonly signal: string;
  /** "" when no record gives one. */
  readonly terminal: string;
  readonly hostId: string;
  readonly sectionId: string | null;
  /** The device it is on, and that device's section: "RTU-1 Supply fan". */
  readonly device: string;
  /** Its mark in an older `mechanical.rtu_controls` record, while no control point has taken its place. */
  readonly older: OlderRtuTag | null;
  readonly controllerId: string | null;
  /** As stored ("AI:4"); "" when no record gives one. */
  readonly network: string;
  readonly access: string;
  readonly units: string;
  readonly range: string;
  readonly setpoint: string;
  /** "5 min", "On change", "No"; "" when no record says. */
  readonly trend: string;
  readonly alarm: string;
  readonly fieldCheck: string;
  readonly furnished: string;
}

export interface UnitController {
  readonly part: PartInstance;
  readonly mark: string;
  readonly typeName: string;
  /** The unit's own controller: a section of its type. */
  readonly onboard: boolean;
  /** The controller above it: the source of a control link that runs to this one. */
  readonly supervisor: string | null;
  readonly wired: number;
  readonly terminals: number;
  /** Each device with a point here, how many each way, and network values. */
  readonly devices: readonly { readonly id: string; readonly mark: string; readonly inputs: number; readonly outputs: number; readonly values: number }[];
}

export interface UnitControls {
  readonly unitId: string;
  /** Wired points on the unit itself, then those its sections call for and nobody has added. */
  readonly unit: readonly UnitPoint[];
  /** Wired points on other devices that serve it: room sensors. */
  readonly room: readonly UnitPoint[];
  /** Wired points on anything else that serves it. */
  readonly other: readonly UnitPoint[];
  /** Its network and software values: setpoints, modes and delays. */
  readonly values: readonly UnitPoint[];
  /** Fans its points start or that serve it, each with its wired points. */
  readonly exhaust: readonly { readonly part: PartInstance; readonly mark: string; readonly cfm: number | null; readonly points: readonly UnitPoint[] }[];
  readonly controllers: readonly UnitController[];
  /** Marks of wired points that land on no controller. */
  readonly loose: readonly string[];
  readonly reads: readonly ElementId[];
}

const alarmText = (p: { readonly alarm?: boolean | undefined; readonly alarmLimits?: string | undefined }): string => p.alarmLimits || (p.alarm ? "Yes" : "");

function shown(elements: Elements, r: ResolvedControlPoint): UnitPoint {
  const p = r.point;
  const older = r.olderRecordId ? (p.tag as OlderRtuTag) : null;
  return {
    id: r.olderRecordId ?? p.id, purpose: p.purpose, tag: p.tag, name: p.name, type: p.type, signal: p.signal, terminal: r.controller ? p.terminal : "", hostId: p.hostId, sectionId: r.section?.id ?? null,
    device: deviceText(elements, r), older, controllerId: r.controller?.id ?? null, network: p.network, access: p.access, units: p.units, range: p.range, setpoint: p.setpoint,
    trend: older ? "" : trendText(p), alarm: alarmText(p), fieldCheck: p.fieldCheck, furnished: p.furnished,
  };
}

/** What the unit's sections call for and nobody has added: nothing here is assigned. */
function proposedPoint(elements: Elements, unit: PartInstance, s: StarterPoint): UnitPoint {
  const sections = sectionsOf(elements, unit);
  const mark = controlName(elements, unit.id);
  const section = sections.find((x) => x.id === s.sectionId);
  return {
    id: null, purpose: s.key, tag: s.tag ?? s.name, name: s.name, type: s.type, signal: s.signal ?? "", terminal: "", hostId: unit.id, sectionId: s.sectionId ?? null,
    device: section ? `${mark} ${section.name}` : mark, older: olderTagFor(sections, s.key), controllerId: null, network: "", access: s.access ?? "", units: s.units ?? "", range: s.range ?? "", setpoint: "",
    trend: "", alarm: alarmText(s), fieldCheck: "", furnished: s.furnished ?? "",
  };
}

const isOutput = (type: string): boolean => type === "BO" || type === "AO";

export function unitControlsOf(elements: Elements, unitId: string): UnitControls | null {
  const unit = elements[unitId];
  if (unit?.kind !== "part") return null;
  const own = unitPointsOf(elements, unitId);
  const older = controlsIndexOf(elements).older.filter((r) => r.systemId === unitId);
  const fans = new Map<string, PartInstance>();
  for (const r of own.exhaust) if (r.host) fans.set(r.host.id, r.host);
  const all = [...new Set([...own.points, ...own.exhaust, ...own.exhaustProof.values(), ...older])];
  const wired = all.filter((r) => r.host && isHardwarePoint(r.point.type));

  const recorded = wired.filter((r) => r.host?.id === unitId).map((r) => shown(elements, r));
  const purposes = new Set(recorded.map((p) => p.purpose));
  // A point without a purpose still answers for its section and type, so the same point is never proposed beside it.
  const said = new Set(recorded.filter((p) => !p.purpose).map((p) => `${p.sectionId ?? ""}\n${p.type}`));
  const starter = starterPointsOf(elements, unit).filter((s) => !purposes.has(s.key) && !said.has(`${s.sectionId ?? ""}\n${s.type}`)).map((s) => proposedPoint(elements, unit, s));
  const proposed = starter.filter((s) => isHardwarePoint(s.type));
  const values = all.filter((r) => r.host && !isHardwarePoint(r.point.type)).map((r) => shown(elements, r));
  // The starter's network values are a unit's first few: once it has its own, they are its design.
  const proposedValues = values.length > 0 ? [] : starter.filter((s) => !isHardwarePoint(s.type));

  const links = [...controlLinks(elements).values()];
  const byController = new Map<string, { part: PartInstance; points: ResolvedControlPoint[] }>();
  for (const r of all) {
    if (!r.controller || !r.host) continue;
    const entry = byController.get(r.controller.id) ?? { part: r.controller, points: [] };
    entry.points.push(r);
    byController.set(r.controller.id, entry);
  }
  const controllers = [...byController.values()].map(({ part, points }): UnitController => {
    const devices = new Map<string, { id: string; mark: string; inputs: number; outputs: number; values: number }>();
    for (const r of points) {
      if (!r.host) continue;
      const d = devices.get(r.host.id) ?? { id: r.host.id, mark: controlName(elements, r.host.id), inputs: 0, outputs: 0, values: 0 };
      d[!isHardwarePoint(r.point.type) ? "values" : isOutput(r.point.type) ? "outputs" : "inputs"] += 1;
      devices.set(r.host.id, d);
    }
    const above = links.find((l) => l.deviceIds.has(part.id) && l.controllerId !== part.id && isController(elements, l.controllerId));
    const type = elements[part.typeId];
    const hardware = points.filter((r) => isHardwarePoint(r.point.type));
    return {
      part, onboard: part.id === unitId, mark: controlName(elements, part.id), typeName: type?.kind === "part_type" ? type.definition.typeName : "", supervisor: above ? above.controllerId : null,
      wired: hardware.length, terminals: hardware.filter((r) => r.point.terminal !== "").length,
      devices: [...devices.values()].sort((a, b) => Number(b.id === unitId) - Number(a.id === unitId) || a.mark.localeCompare(b.mark, "en-US", { numeric: true })),
    };
  }).sort((a, b) => b.wired - a.wired || a.mark.localeCompare(b.mark, "en-US", { numeric: true }));

  const reads = new Set<string>([unitId, unit.typeId]);
  for (const r of all) {
    for (const id of [r.olderRecordId ?? r.point.id, r.host?.id, r.host?.typeId, r.controller?.id, r.controller?.typeId, r.link?.id]) if (id) reads.add(id);
  }
  for (const id of fans.keys()) for (const read of exhaustPathOf(elements, id).reads) reads.add(read);
  for (const c of controllers) if (c.supervisor) reads.add(c.supervisor);
  const elsewhere = wired.flatMap((r) => (r.host && r.host.id !== unitId && !fans.has(r.host.id) ? [{ sensor: sectionsOf(elements, r.host).some((s) => s.role === "sensor"), point: shown(elements, r) }] : []));
  return {
    unitId, unit: [...recorded, ...proposed],
    room: elsewhere.filter((e) => e.sensor).map((e) => e.point),
    other: elsewhere.filter((e) => !e.sensor).map((e) => e.point),
    values: [...values, ...proposedValues],
    exhaust: [...fans.values()].map((part) => ({ part, mark: controlName(elements, part.id), cfm: exhaustPathOf(elements, part.id).connectedCfm, points: wired.filter((r) => r.host?.id === part.id).map((r) => shown(elements, r)) })),
    controllers,
    loose: wired.filter((r) => !r.controller).map((r) => r.point.tag),
    reads: [...reads].sort() as ElementId[],
  };
}

/** Every wired point of the unit, in the order its lists print. */
export const wiredPointsOf = (c: UnitControls): readonly UnitPoint[] => [...c.unit, ...c.room, ...c.exhaust.flatMap((f) => f.points), ...c.other];

function isController(elements: Elements, id: string): boolean {
  const el = elements[id];
  return el?.kind === "part" && sectionsOf(elements, el).some((s) => s.role === "controls");
}
