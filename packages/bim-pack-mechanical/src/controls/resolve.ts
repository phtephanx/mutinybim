// SPDX-License-Identifier: Apache-2.0
import { elementsOfKind, orderedPartSections, type BimElement, type ElementId, type PartInstance, type PartSection, type ServiceLink } from "@permitzip/bim-kernel";
import { mechanicalLogicalLinks } from "../connections/couplings";
import { olderRtuPoints } from "./older-record";
import { isHardwarePoint, networkObject, readControlPoints, type ControlPoint } from "./points";

/**
 * What each control point belongs to, read from the model as it stands: its
 * device and section, the controller it lands on, the system it is listed
 * under and the points it is interlocked to. The schematic's tags, the points
 * list and the checks all read this one index, so they can't disagree.
 *
 * The controller comes from the control link (`mechanical.linkSystems` with
 * `design: { kind: "control" }`): the link's source, or the controller a
 * sensor's own link runs to. A unit whose type has a
 * `controls` section carries its own controller and needs no link. Moving the
 * link to another controller moves every point on it.
 */

type Elements = Readonly<Record<string, BimElement>>;

export type ControlPointProblemKind = "no_host" | "no_section" | "no_controller" | "terminal_used_twice" | "object_used_twice" | "interlock_missing";
export interface ControlPointProblem {
  readonly kind: ControlPointProblemKind;
  readonly message: string;
  /** Other elements it involves: the point that shares its terminal. */
  readonly withIds: readonly string[];
}

export interface ResolvedControlPoint {
  readonly point: ControlPoint;
  readonly host: PartInstance | null;
  readonly section: PartSection | null;
  readonly controller: PartInstance | null;
  /** True: the host's own controller (its type's `controls` section). */
  readonly onboard: boolean;
  readonly link: ServiceLink | null;
  /** The element it is listed under, and its mark. */
  readonly systemId: string;
  readonly system: string;
  readonly interlocks: readonly { readonly id: string; readonly point: ControlPoint | null }[];
  readonly problems: readonly ControlPointProblem[];
  /** The older rooftop controls record it was read from. Absent: a control point of its own. */
  readonly olderRecordId?: ElementId;
}

export interface ControlsIndex {
  /** In id order. */
  readonly points: readonly ResolvedControlPoint[];
  readonly byId: ReadonlyMap<string, ResolvedControlPoint>;
  /** What older rooftop controls records say and no control point has replaced: for drawings, never for editing. */
  readonly older: readonly ResolvedControlPoint[];
  /** Sensors, and parts on a control link, that no point names. Empty until the model has a control point. */
  readonly bareById: ReadonlyMap<string, ControlsIndex["bareDevices"][number]>;
  readonly bareDevices: readonly { readonly part: PartInstance; readonly sections: readonly PartSection[] }[];
}

export const MISSING_DEVICE = "MISSING DEVICE";
export const NO_CONTROLLER = "NO CONTROLLER";

export function sectionsOf(elements: Elements, part: PartInstance): readonly PartSection[] {
  const type = elements[part.typeId];
  return type?.kind === "part_type" ? orderedPartSections(type.definition.sections) : [];
}

/** The unit's own controller: the `controls` section of its type. */
export function ownControllerSection(elements: Elements, part: PartInstance): PartSection | null {
  return sectionsOf(elements, part).find((s) => s.role === "controls") ?? null;
}

export function controlName(elements: Elements, id: string): string {
  const el = elements[id];
  if (!el) return id;
  if ("mark" in el && typeof el.mark === "string" && el.mark.trim() !== "") return el.mark.trim();
  if ("name" in el && typeof el.name === "string" && el.name.trim() !== "") return el.name.trim();
  return id;
}

const isEquipment = (elements: Elements, part: PartInstance): boolean => {
  const type = elements[part.typeId];
  if (type?.kind !== "part_type" || type.definition.category !== "mechanical_equipment") return false;
  const sections = sectionsOf(elements, part);
  return sections.length === 0 || sections.some((s) => s.role !== "controls" && s.role !== "sensor");
};

interface ControlLink {
  readonly link: ServiceLink;
  readonly controllerId: string;
  /** Every other part on the link. */
  readonly deviceIds: ReadonlySet<string>;
}

/** Every control link in the model (`design.kind` control or signal) with its controller and the devices on it. */
export function controlLinks(elements: Elements): ReadonlyMap<ElementId, ControlLink> {
  const members = new Map<ElementId, { link: ServiceLink; ids: Set<string> }>();
  for (const l of mechanicalLogicalLinks(elements)) {
    if (l.kind !== "control" && l.kind !== "signal") continue;
    const entry = members.get(l.link.id) ?? { link: l.link, ids: new Set<string>() };
    entry.ids.add(l.targetId);
    members.set(l.link.id, entry);
  }
  const sectionsAt = (id: string): readonly PartSection[] => {
    const el = elements[id];
    return el?.kind === "part" ? sectionsOf(elements, el) : [];
  };
  const out = new Map<ElementId, ControlLink>();
  for (const [id, { link, ids }] of members) {
    // A link may run either way: a controller out to its devices, or a sensor in to the one controller it reports to.
    const from = sectionsAt(link.source.elementId);
    const controllers = from.length > 0 && from.every((s) => s.role === "sensor") ? [...ids].filter((m) => sectionsAt(m).some((s) => s.role === "controls")) : [];
    const controllerId = (controllers.length === 1 ? controllers[0] : undefined) ?? link.source.elementId;
    out.set(id, { link, controllerId, deviceIds: new Set([link.source.elementId, ...ids].filter((m) => m !== controllerId)) });
  }
  return out;
}

const objectName = (written: string): string => {
  const o = networkObject(written);
  return o ? `${o.type}:${o.instance}` : written.toUpperCase().replace(/\s+/g, "");
};

const indexes = new WeakMap<Elements, ControlsIndex>();

/** The model's control points, worked out once per model state. */
export function controlsIndexOf(elements: Elements): ControlsIndex {
  let index = indexes.get(elements);
  if (!index) {
    index = buildIndex(elements);
    indexes.set(elements, index);
  }
  return index;
}

const EMPTY: ControlsIndex = { points: [], byId: new Map(), bareById: new Map(), older: [], bareDevices: [] };

function buildIndex(elements: Elements): ControlsIndex {
  const points = readControlPoints(elements);
  const olderPoints = olderRtuPoints(elements, (id) => {
    const el = elements[id];
    return el?.kind === "part" ? sectionsOf(elements, el) : [];
  });
  if (points.length === 0 && olderPoints.length === 0) return EMPTY;
  const links = controlLinks(elements);
  const linksTo = new Map<string, ControlLink[]>();
  for (const entry of links.values()) for (const id of entry.deviceIds) linksTo.set(id, [...(linksTo.get(id) ?? []), entry]);
  const partAt = (id: string): PartInstance | null => {
    const el = elements[id];
    return el?.kind === "part" ? el : null;
  };
  const pointById = new Map<string, ControlPoint>(points.map((p) => [p.id, p]));

  const wiringOf = (point: ControlPoint, host: PartInstance): { controller: PartInstance | null; link: ServiceLink | null; onboard: boolean; why: string } => {
    const name = controlName(elements, host.id);
    if (point.linkId !== undefined) {
      const entry = links.get(point.linkId as ElementId);
      if (!entry) return { controller: null, link: null, onboard: false, why: `the control link it was on is gone` };
      const controller = partAt(entry.controllerId);
      const joins = entry.deviceIds.has(host.id) || controller?.id === host.id;
      if (!controller || !joins) return { controller: null, link: null, onboard: false, why: `${name} is not on its control link any more` };
      return { controller, link: entry.link, onboard: false, why: "" };
    }
    if (ownControllerSection(elements, host)) return { controller: host, link: null, onboard: true, why: "" };
    const serving = linksTo.get(host.id) ?? [];
    const only = serving.length === 1 ? (serving[0] ?? null) : null;
    const controller = only ? partAt(only.controllerId) : null;
    if (only && controller) return { controller, link: only.link, onboard: false, why: "" };
    return { controller: null, link: null, onboard: false, why: serving.length > 1 ? `${name} is on ${serving.length} control links; name the one this point uses` : `no control link serves ${name}` };
  };

  const draft = points.map((point) => {
    const host = partAt(point.hostId);
    const section = host && point.sectionId !== undefined ? (sectionsOf(elements, host).find((s) => s.id === point.sectionId) ?? null) : null;
    const wiring = host ? wiringOf(point, host) : { controller: null, link: null, onboard: false, why: "" };
    const systemId =
      point.servesId !== undefined && elements[point.servesId]
        ? point.servesId
        : host && isEquipment(elements, host)
          ? host.id
          : wiring.controller && isEquipment(elements, wiring.controller)
            ? wiring.controller.id
            : point.hostId;
    return { point, host, section, wiring, systemId };
  });

  // One controller input or output carries one wired point; a network value lands on no terminal.
  const onTerminal = new Map<string, ControlPoint[]>();
  const terminalKey = (d: (typeof draft)[number]): string | null => (d.wiring.controller && d.point.terminal && isHardwarePoint(d.point.type) ? `${d.wiring.controller.id}\n${d.point.terminal.toUpperCase().replace(/\s+/g, "")}` : null);
  for (const d of draft) {
    const k = terminalKey(d);
    if (k) onTerminal.set(k, [...(onTerminal.get(k) ?? []), d.point]);
  }

  // One network object on a controller is one value.
  const onObject = new Map<string, ControlPoint[]>();
  const objectKey = (d: (typeof draft)[number]): string | null => (d.wiring.controller && d.point.network ? `${d.wiring.controller.id}\n${objectName(d.point.network)}` : null);
  for (const d of draft) {
    const k = objectKey(d);
    if (k) onObject.set(k, [...(onObject.get(k) ?? []), d.point]);
  }

  const resolved = draft.map((d): ResolvedControlPoint => {
    const { point, host, section, wiring, systemId } = d;
    const problems: ControlPointProblem[] = [];
    const interlocks = point.interlockIds.map((id) => ({ id, point: pointById.get(id) ?? null }));
    if (!host) problems.push({ kind: "no_host", message: `${point.name} (${point.tag}) belongs to a device that is no longer in the model`, withIds: [] });
    else {
      const name = controlName(elements, host.id);
      if (point.sectionId !== undefined && !section) problems.push({ kind: "no_section", message: `${point.name} (${point.tag}) belongs to section "${point.sectionId}", which ${name}'s type no longer has`, withIds: [] });
      if (!wiring.controller) problems.push({ kind: "no_controller", message: `${point.name} (${point.tag}) on ${name} has no controller: ${wiring.why}`, withIds: [] });
      const k = terminalKey(d);
      const others = k ? (onTerminal.get(k) ?? []).filter((p) => p.id !== point.id) : [];
      if (others.length > 0 && wiring.controller) {
        problems.push({ kind: "terminal_used_twice", message: `${controlName(elements, wiring.controller.id)} terminal ${point.terminal} carries ${[point, ...others].map((p) => p.name).join(" and ")}`, withIds: others.map((p) => p.id) });
      }
    }
    const object = objectKey(d);
    const same = object ? (onObject.get(object) ?? []).filter((p) => p.id !== point.id) : [];
    if (same.length > 0 && wiring.controller) {
      problems.push({ kind: "object_used_twice", message: `${controlName(elements, wiring.controller.id)} network object ${point.network} is ${[point, ...same].map((p) => p.name).join(" and ")}`, withIds: same.map((p) => p.id) });
    }
    const gone = interlocks.filter((i) => i.point === null).length;
    if (gone > 0) problems.push({ kind: "interlock_missing", message: `${point.name} (${point.tag}) is interlocked to ${gone === 1 ? "a point that is" : `${gone} points that are`} no longer in the model`, withIds: [] });
    return { point, host, section, controller: wiring.controller, onboard: wiring.onboard, link: wiring.link, systemId, system: elements[systemId] ? controlName(elements, systemId) : MISSING_DEVICE, interlocks, problems };
  });

  // A control point takes an older one's place by its purpose, or by its mark and type; a unit that has points shows no empty older one.
  const replaced = new Set(resolved.flatMap((r) => [r.systemId, r.point.hostId].flatMap((id) => [id, ...(r.point.purpose ? [`${id}\n${r.point.purpose}`] : []), `${id}\n${r.point.type} ${r.point.tag}`])));
  const older = olderPoints.flatMap((o): ResolvedControlPoint[] => {
    const host = partAt(o.point.hostId);
    if (!host || replaced.has(`${o.unitId}\n${o.point.purpose}`) || replaced.has(`${o.unitId}\n${o.point.type} ${o.point.tag}`) || (o.point.terminal === "" && replaced.has(o.unitId))) return [];
    const { controller, link, onboard } = wiringOf(o.point, host);
    const point = controller?.id === o.controllerId ? o.point : { ...o.point, terminal: "" };
    const section = sectionsOf(elements, host).find((s) => s.id === point.sectionId) ?? null;
    return [{ point, host, section, controller, onboard, link, systemId: o.unitId, system: controlName(elements, o.unitId), interlocks: [], problems: [], olderRecordId: o.recordId as ElementId }];
  });
  if (resolved.length === 0) return { ...EMPTY, older };

  const hosts = new Map<string, Set<string>>();
  for (const r of resolved) {
    const at = hosts.get(r.point.hostId) ?? new Set<string>();
    at.add(r.point.sectionId ?? "");
    hosts.set(r.point.hostId, at);
  }
  const bareDevices: { part: PartInstance; sections: readonly PartSection[] }[] = [];
  for (const part of elementsOfKind(elements, "part")) {
    if (part.planned) continue;
    const sections = sectionsOf(elements, part);
    const sensors = sections.filter((s) => s.role === "sensor");
    const at = hosts.get(part.id);
    if (!at) {
      if (sensors.length > 0 || linksTo.has(part.id)) bareDevices.push({ part, sections: sensors });
    } else {
      const bare = at.has("") && sections.length <= 1 ? [] : sensors.filter((s) => !at.has(s.id));
      if (bare.length > 0) bareDevices.push({ part, sections: bare });
    }
  }
  return { points: resolved, byId: new Map(resolved.map((r) => [r.point.id, r])), older, bareDevices, bareById: new Map(bareDevices.map((d) => [d.part.id, d])) };
}

/** "RTU-1 Supply fan", or "MISSING DEVICE". */
export function deviceText(elements: Elements, r: ResolvedControlPoint): string {
  if (!r.host) return MISSING_DEVICE;
  const name = controlName(elements, r.host.id);
  if (r.point.sectionId === undefined) return name;
  return `${name} ${r.section ? r.section.name : "(MISSING SECTION)"}`;
}

/** "SF-S any of RTU-1, RTU-2": what starts, stops or releases this point. */
export function interlockText(elements: Elements, index: ControlsIndex, r: ResolvedControlPoint): string {
  if (r.interlocks.length === 0) return "";
  const parts = r.interlocks.map((i) => {
    const source = i.point ? index.byId.get(i.point.id) : undefined;
    return i.point && source ? `${source.host ? controlName(elements, source.host.id) : MISSING_DEVICE} ${i.point.tag}` : "MISSING POINT";
  });
  return parts.length === 1 ? parts.join("") : `${r.point.interlockLogic === "all" ? "All" : "Any"} of ${parts.join(", ")}`;
}
