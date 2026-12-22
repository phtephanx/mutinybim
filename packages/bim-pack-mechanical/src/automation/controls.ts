// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import {
  asElementId, draftElements, elementsOfKind, finish, guard, isLiveElement, refuse,
  leafSpaceIndex, paramValue, spaceAt, TrackedReader, zoneSpaceIds, zonesServedBy, type BimElement, type ElementKindItem,
  type ModelElementBase, type ModelState, type PackCommandDef, type PartInstance,
} from "@permitzip/bim-kernel";
import type { PackReadScope } from "@permitzip/bim-kernel/packs";
import { mechanicalLogicalLinks } from "../connections/couplings";

import { deviceProblem, deviceSchema, mappingEdit, RTU_POINTS, type RtuTag, type StoredDevice } from "./bacnet";
import { CONTROL_POINT_KIND, isHardwarePoint, networkObject, POINT } from "../controls/points";
import { controlsIndexOf, ownControllerSection, type ResolvedControlPoint } from "../controls/resolve";
import { FAN_PROOF_SIGNAL, olderPurpose } from "../controls/older-record";
import { unitPointsOf } from "../sequence/unit";

export { RTU_POINTS, type RtuTag };
const kind = "mechanical.rtu_controls";
const id = z.string().min(1).max(180);
const point = z.enum(RTU_POINTS.map(p => p.tag));
// An empty channel means a design requirement still waiting for termination.
const assignments = z.record(point, z.string().max(5));
const configuration = z.object({
  equipmentId: id, controllerId: id, sensorId: id.or(z.literal("")),
  spaceId: id.or(z.literal("")), network: z.string().trim().max(60),
  channels: assignments,
  // Older records have terminations but no declared independent proof method.
  fanProof: z.enum(["differential-pressure", "airflow-switch", "unassigned"]).optional(),
  exhaustId: id.or(z.literal("")).optional(),
});
export const observation = z.object({
  testId: id, witness: z.string().trim().min(1).max(120), date: z.iso.date(),
  result: z.enum(["pass", "fail"]), observation: z.string().trim().min(1).max(1200),
});
const stored = configuration.extend({
  kind: z.literal(kind), id: z.string(), template: z.literal("rtu-v1"),
  bacnet: deviceSchema.optional(), designRevision: z.number().int().nonnegative().optional(),
  history: z.array(observation.extend({ basis: z.string() })).optional(),
});
const edit = z.object({
  type: z.literal("mechanical.configure_rtu"), equipmentId: id, controllerId: id,
  expectedVersion: z.number().int().nonnegative().nullable().optional(),
  changes: configuration.omit({ equipmentId: true, controllerId: true, channels: true }).partial()
    .extend({ bacnet: mappingEdit.optional(), channels: z.record(id, z.string().trim().max(60)).optional() }).strict(),
}).strict();
declare module "@permitzip/bim-kernel/commands" {
  interface PackCommandTypes {
    "mechanical.configure_rtu": z.output<typeof edit>;
  }
}
export type RtuChanges = z.output<typeof edit>["changes"];
type Elements = ModelState["elements"];
export const recordId = (equipmentId: string) => asElementId("bas:" + equipmentId);

/** The kernel indexes open add-on kinds. Keep their data typed at the store boundary. */
type ControlsRecord = ModelElementBase & z.output<typeof stored>;
export function putControls(working: Record<string, BimElement | ControlsRecord>, value: ControlsRecord) {
  working[value.id] = value;
}

/** Pack reads are also callable directly from ctx.read, outside the kit helpers. */
export function missingRtuReads(scope: PackReadScope | undefined, mode: "simulation" | "review" | "drawings") {
  const kinds = ["part", "part_type", "service_link", kind, CONTROL_POINT_KIND, "space", "room", "zone"];
  if (mode !== "simulation") kinds.push("mep_system", "run_segment", "run_fitting", "load_point");
  if (mode === "drawings") kinds.push("view", "sheet", "viewport");
  return kinds.filter(name => !scope?.holdsAll(name));
}

/** Capture when a user starts a draft. Null means there was no assignment record. */
export function controlsVersion(elements: Elements, equipmentId: string) {
  return elements[recordId(equipmentId)]?.version ?? null;
}

function channelProblem(channels: z.output<typeof assignments>): string | null {
  const used = new Set<string>();
  for (const { tag, io } of RTU_POINTS) {
    const channel = channels[tag];
    if (!channel) continue;
    if (!channel.startsWith(io) || !/^(AI|AO|BI|BO)[1-9][0-9]{0,2}$/.test(channel)) return tag + " needs " + io + "1 through " + io + "999.";
    if (used.has(channel)) return channel + " is already assigned on this controller.";
    used.add(channel);
  }
  return null;
}

function record(el: object | undefined) {
  const r = stored.safeParse(el);
  if (!r.success || recordId(r.data.equipmentId) !== r.data.id || channelProblem(r.data.channels) || deviceProblem(r.data.bacnet)) return null;
  return r.data;
}

export const RTU_CONTROL_KIND: ElementKindItem = {
  kind, label: "Rooftop unit controls", nature: "intent", upgrade: { newForOlderPeers: true },
  read: el => record(el) ? { ok: true } : { ok: false, reason: "Invalid rooftop controls or duplicate channel." },
};

export function controlEquipment(elements: Elements) {
  return elementsOfKind(elements, "part").filter(part => {
    const type = elements[part.typeId];
    return isLiveElement(part) && type?.kind === "part_type" && isLiveElement(type) && type.definition.connectors.some(c => c.domain === "duct" && c.systemKind === "supply_air" && c.flowDirection === "out");
  }).sort((a, b) => Number(!!elements[recordId(b.id)]) - Number(!!elements[recordId(a.id)]) || (a.mark || a.id).localeCompare(b.mark || b.id));
}

function device(elements: Elements, key: string) {
  const part = elements[key];
  if (part?.kind !== "part" || !isLiveElement(part)) return null;
  const type = elements[part.typeId];
  if (type?.kind !== "part_type" || !isLiveElement(type)) return null;
  return { part, def: type.definition };
}

export function exhaustFan(elements: Elements, key: string) {
  const fan = device(elements, key);
  if (!fan?.def.connectors.some(c => c.domain === "duct" && c.systemKind === "exhaust_air" && c.flowDirection === "in")) return null;
  const cfm = paramValue(fan.def, fan.part.values, "exhaust_cfm");
  return typeof cfm === "number" && Number.isFinite(cfm) && cfm > 0 ? { ...fan, cfm } : null;
}

export function exhaustFans(elements: Elements) {
  return elementsOfKind(elements, "part").flatMap(part => {
    const fan = exhaustFan(elements, part.id);
    return fan ? [{ id: part.id, mark: part.mark || part.id, cfm: fan.cfm }] : [];
  });
}

export function controlContext(elements: Elements, equipmentId: string) {
  const unit = device(elements, equipmentId);
  if (!unit || !unit.def.connectors.some(c => c.domain === "duct" && c.systemKind === "supply_air" && c.flowDirection === "out")) return null;
  const intent = elements[recordId(equipmentId)];
  const config = intent && isLiveElement(intent) ? record(intent) : null;
  const inputs = mechanicalLogicalLinks(elements).filter(l => l.kind === "control" || l.kind === "signal");
  // A description alone cannot create a controls interface. Check both physical ports.
  const sources = (target: PartInstance, role: "sensor" | "controls") => inputs.flatMap(l => {
    if (l.targetId !== target.id || !isLiveElement(l.link)) return [];
    const from = device(elements, l.sourceId);
    const to = device(elements, target.id);
    if (!from?.def.sections?.some(s => s.role === role) ||
        !from.def.connectors.some(c => c.id === l.sourcePort && c.systemKind === "electrical.controls" && c.flowDirection !== "in") ||
        !to?.def.connectors.some(c => c.id === l.targetPort && c.systemKind === "electrical.controls" && c.flowDirection !== "out")) return [];
    return [{ ...from, linkId: l.link.id }];
  });
  const linked = sources(unit.part, "controls");
  // A unit with a factory controller and no other on its controls port is its own, and takes its room sensor directly.
  const controllers = linked.length === 0 && ownControllerSection(elements, unit.part) ? [{ ...unit, linkId: unit.part.id }] : linked;
  const controller = controllers.length === 1 ? controllers[0] : undefined;
  const sensors = controller ? sources(controller.part, "sensor").map(s => ({
    ...s,
    measuresTemperature: s.def.sections?.some(sec => sec.role === "sensor" && sec.params?.zone_temperature === true),
    measuresCO2: s.def.sections?.some(sec => sec.role === "sensor" && sec.params?.zone_co2 === true),
    spaceId: spaceAt(elements, s.part.levelId, s.part.position)?.id,
  })) : [];
  const zones = zonesServedBy(elements, unit.part.id).filter(isLiveElement);
  const leaves = leafSpaceIndex(elements);
  const spaces = new Set(zones.flatMap(z => zoneSpaceIds(z).flatMap(leaves)));
  const sensor = sensors.find(s => s.part.id === config?.sensorId);
  const confirmed = !!sensor?.spaceId && spaces.has(sensor.spaceId) && config?.spaceId === sensor.spaceId;
  const chosen = config?.exhaustId && config.controllerId === controller?.part.id ? config.exhaustId : unitPointsOf(elements, equipmentId).exhaust[0]?.host?.id;
  const exhaust = chosen ? exhaustFan(elements, chosen) : null;
  return { unit, exhaust, controllers, controller, sensors, sensor, zones, spaces, confirmed, config, onboard: controller?.part.id === unit.part.id };
}

/** The control point an edit names on this unit: by its id, its mark, or an older mark's purpose. Null: the unit has none. */
function pointNamed(elements: Elements, equipmentId: string, name: string): ResolvedControlPoint | null {
  const own = unitPointsOf(elements, equipmentId);
  const all = [...new Set([...own.points, ...own.exhaust, ...own.exhaustProof.values()])];
  const byId = all.find(r => r.point.id === name);
  if (byId) return byId;
  const marked = all.filter(r => r.point.tag === name);
  if (marked.length > 1) refuse("invalid_value", marked.length + " points on this unit are marked " + name + ". Name one by its id: " + marked.map(r => r.point.id).join(", ") + ".", marked.map(r => r.point.id));
  const tag = RTU_POINTS.find(p => p.tag === name)?.tag;
  return marked[0] ?? (tag ? own.byPurpose.get(olderPurpose(device(elements, equipmentId)?.def.sections ?? [], tag).purpose) ?? null : null);
}

const terminal = (s: string) => s.toUpperCase().replace(/\s+/g, "");

/** What an assignment writes on the unit's control points, and what is left for its record: a unit with no such point yet. */
function assignedPoints(elements: Elements, equipmentId: string, changes: RtuChanges) {
  const values = new Map<ResolvedControlPoint, Record<string, string>>();
  const channels: Partial<Record<RtuTag, string>> = {};
  const instances: StoredDevice["instances"] = {};
  const write = (r: ResolvedControlPoint, key: string, value: string) => values.set(r, { ...values.get(r), [key]: value });
  const unknown = (name: string): never => refuse("invalid_value", name + " is not a control point on this unit. Add it first, then assign it.");
  for (const [name, channel] of Object.entries(changes.channels ?? {})) {
    const r = pointNamed(elements, equipmentId, name);
    const known = RTU_POINTS.find(p => p.tag === name);
    if (!r) {
      if (!known) unknown(name);
      else channels[known.tag] = channel;
      continue;
    }
    const { type } = r.point;
    if (!isHardwarePoint(type)) refuse("invalid_value", name + " is a network value. It has a BACnet instance and no terminal.", [r.point.id]);
    // Controllers name their terminals in many ways; one named by a point type is held to it.
    if (/^(AI|AO|BI|BO)\d*$/.test(channel) && !(channel.startsWith(type) && /^..[1-9]\d{0,2}$/.test(channel))) refuse("invalid_value", name + " needs " + type + "1 through " + type + "999.", [r.point.id]);
    write(r, POINT.terminal, channel);
  }
  for (const [name, n] of Object.entries(changes.bacnet?.instances ?? {})) {
    const r = pointNamed(elements, equipmentId, name);
    if (r) write(r, POINT.network, r.point.type + ":" + n);
    else {
      const known = deviceSchema.shape.instances.safeParse({ [name]: n });
      if (!known.success) unknown(name);
      else Object.assign(instances, known.data);
    }
  }
  if (changes.fanProof) {
    const proof = pointNamed(elements, equipmentId, "SF-STS");
    if (proof) write(proof, POINT.signal, FAN_PROOF_SIGNAL[changes.fanProof] ?? "");
  }
  // One terminal and one object each on a controller, counting the points this edit leaves alone.
  const index = controlsIndexOf(elements).points;
  for (const [r, own] of values) {
    if (!r.controller) continue;
    const beside = index.filter(o => o !== r && o.controller?.id === r.controller?.id);
    const [t, object] = [own[POINT.terminal], own[POINT.network]];
    if (t && beside.some(o => isHardwarePoint(o.point.type) && terminal(values.get(o)?.[POINT.terminal] ?? o.point.terminal) === terminal(t))) {
      refuse("invalid_value", t + " is already assigned on this controller.", [r.point.id]);
    }
    const same = (o: ResolvedControlPoint) => { const n = networkObject(values.get(o)?.[POINT.network] ?? o.point.network); return n !== null && n.type + ":" + n.instance === object; };
    if (object && beside.some(same)) refuse("invalid_value", "BACnet object " + object + " is already assigned. Choose another instance for " + r.point.tag + ".", [r.point.id]);
  }
  return { values, channels, instances };
}

export const CONFIGURE_RTU: PackCommandDef = {
  type: edit.shape.type.value, schema: edit,
  execute(model, input) {
    return guard(() => {
      const parsed = edit.safeParse(input);
      if (!parsed.success) refuse("invalid_value", "Check the unit, controller, I/O and BACnet tags. Device and object instances must be integers from 0 to 4194302.");
      const { equipmentId, controllerId, changes } = parsed.data;
      const reader = new TrackedReader(model);
      const context = controlContext(model.elements, equipmentId);
      if (!context?.controller || context.controller.part.id !== controllerId) refuse("invalid_value", "Connect one controller to the unit's control input.");
      const { controller, unit, sensors, spaces, zones, config } = context;
      for (const d of [unit, controller]) { reader.get(d.part.id); reader.get(d.part.typeId); }
      reader.get(controller.linkId);
      const key = recordId(equipmentId);
      const prior = reader.find(key);
      if (prior && (!config || !isLiveElement(prior))) refuse("already_exists", "This controls record is unavailable.", [key]);
      const expected = parsed.data.expectedVersion;
      if (expected !== undefined && expected !== (prior?.version ?? null)) {
        refuse("invalid_value", "Controls changed while you were editing. Discard the draft and review the latest assignments.", [key]);
      }
      const fresh = config?.controllerId !== controllerId;
      const assigned = assignedPoints(model.elements, equipmentId, changes);
      // A terminal lives on the unit's control point. The record keeps one only while the unit has no such point.
      const channels = Object.fromEntries(RTU_POINTS.map(({ tag }) =>
        [tag, assigned.channels[tag] ?? (fresh ? "" : config.channels[tag])])) as Record<RtuTag, string>;
      const existing = fresh ? undefined : config.bacnet;
      const deviceId = changes.bacnet?.deviceId ?? existing?.deviceId;
      if (changes.bacnet && deviceId === undefined) refuse("invalid_value", "Set the BACnet device ID before assigning objects.");
      const bacnet = deviceId === undefined ? undefined : {
        deviceId, instances: { ...existing?.instances, ...assigned.instances },
      };
      const issue = channelProblem(channels) ?? deviceProblem(bacnet);
      if (issue) refuse("invalid_value", issue);
      const fanProof = changes.fanProof ?? (fresh ? undefined : config.fanProof) ?? "unassigned";
      const exhaustId = changes.exhaustId ?? (fresh ? "" : config.exhaustId ?? "");
      if (exhaustId) {
        const fan = exhaustFan(model.elements, exhaustId);
        if (!fan || exhaustId === equipmentId) refuse("invalid_value", "Select a separate exhaust fan with a rated exhaust airflow.");
        reader.get(fan.part.id);
        reader.get(fan.part.typeId);
      }
      // The pilot supports one unit per DDC. Never silently share a termination.
      for (const el of elementsOfKind(model.elements, kind as BimElement["kind"])) {
        if (el.id === key || !isLiveElement(el)) continue;
        const other = record(el);
        if (bacnet && other?.bacnet?.deviceId === bacnet.deviceId) refuse("in_use", "This BACnet device ID is already used by another controller.", [el.id]);
        if (exhaustId && other?.exhaustId === exhaustId) refuse("in_use", "This exhaust fan already has a control owner.", [el.id]);
        if (other?.controllerId === controllerId) refuse("in_use", "This DDC already serves a different rooftop unit.", [el.id]);
      }
      const spaceId = changes.spaceId ?? (fresh ? "" : config.spaceId);
      const sensorId = changes.sensorId ?? (fresh ? "" : config.sensorId);
      if (spaceId || sensorId || assigned.channels.ZT || assigned.channels.ZCO2) {
        const sensor = sensors.find(s => s.part.id === sensorId);
        if (!sensor?.spaceId || sensor.spaceId !== spaceId || !spaces.has(sensor.spaceId)) refuse("invalid_value", "Confirm a linked room sensor in a served space for zone inputs.");
        if (channels.ZT && !sensor.measuresTemperature) refuse("invalid_value", "The room sensor must declare zone_temperature for ZT.");
        if (channels.ZCO2 && !sensor.measuresCO2) refuse("invalid_value", "The room sensor must declare zone_co2 for ZCO2.");
        for (const ref of [sensor.part.id, sensor.part.typeId, sensor.linkId, sensor.spaceId, ...zones.map(z => z.id)]) reader.get(ref);
      }
      const own = unitPointsOf(model.elements, equipmentId).byPurpose;
      for (const [purpose, reading] of [["space.temperature", "zone_temperature"], ["space.co2", "zone_co2"], ["space.humidity", "zone_humidity"]] as const) {
        const r = own.get(purpose);
        const sensor = r && assigned.values.get(r)?.[POINT.terminal] ? sensors.find(s => s.part.id === r.host?.id) : undefined;
        if (r && sensor && !sensor.def.sections?.some(s => s.role === "sensor" && s.params?.[reading] === true)) {
          refuse("invalid_value", "The room sensor must declare " + reading + " for " + r.point.tag + ".", [sensor.part.id]);
        }
      }
      const network = changes.network ?? (fresh ? "" : config.network);
      if (bacnet && !network) refuse("invalid_value", "Enter the network name for this BACnet device.");
      const changed = fresh || fanProof !== (config.fanProof ?? "unassigned") || exhaustId !== (config.exhaustId ?? "") || network !== config.network || spaceId !== config.spaceId || sensorId !== config.sensorId
        || deviceId !== existing?.deviceId || RTU_POINTS.some(p => config.channels[p.tag] !== channels[p.tag])
        || Object.entries(assigned.instances).some(([tag, n]) => existing?.instances[tag as keyof typeof assigned.instances] !== n);
      const working = draftElements(model.elements);
      const next: ControlsRecord = {
        ...(prior ?? { version: 0, authoredRev: {}, partition: unit.part.partition }),
        designRevision: (config?.designRevision ?? 0) + Number(changed),
        ...(bacnet ? { bacnet } : {}),
        kind, id: key, template: "rtu-v1", fanProof, exhaustId, equipmentId, controllerId, sensorId, spaceId, network, channels,
      };
      if (fresh && !bacnet) delete next.bacnet;
      putControls(working, next);
      const pointIds = [...assigned.values].map(([r, values]) => {
        const el = reader.get(r.point.id);
        const stored = "values" in el && typeof el.values === "object" ? el.values : {};
        const kept = Object.fromEntries(Object.entries({ ...stored, ...values }).filter(([, v]) => v !== ""));
        working[r.point.id] = { ...el, values: kept } as BimElement; // an add-on's record, by its own kind
        return r.point.id;
      });
      return finish(reader, working, [key, ...pointIds], [], () => [], {
        summary: ["Updated rooftop control assignments for " + (unit.part.mark || equipmentId) + "."],
      });
    });
  },
};
