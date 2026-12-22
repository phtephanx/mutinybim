import { linkAdapterId, linkServing, linksFedFrom, paramValue, roomOf, serviceLinkName, type BimElement, type ElementId, type PartInstance, type ServiceLink } from "@permitzip/bim-kernel";
import { declaredStandbyRole, type DeclaredStandbyRole } from "./standby-role";
import { readControlEmergencyMode } from "../controls/values";
import { distributionOf, isGeneratorAccessory, electricalConnectorIds, electricalName } from "./systems";

/**
 * What loses power when one breaker opens (IDEA-14): from the opened link,
 * follow the electrical links each fed part feeds in turn (a panel's circuits,
 * a disconnect's load) and list every part that goes dark, the room each one
 * stands in, and the parts that stay on. A part stays on only for a reason the
 * model records: another of its electrical connectors is served by a link the
 * outage does not reach, or its `electrical.emergency_mode` is `battery_pack`.
 * Nothing is guessed: a part marked emergency with no modelled battery or
 * second source is listed as lost, with a note.
 */

type Elements = Readonly<Record<string, BimElement>>;

export interface OutagePart {
  readonly id: ElementId;
  readonly name: string;
  /** The part type's category ("mechanical_equipment", "lighting_fixtures"). */
  readonly category: string;
  /** The link it lost: its drawn name ("HP-1-1,3,5"). */
  readonly via: string;
  /** The room it stands in (number and name), or null when no room's outline holds it. */
  readonly room: string | null;
  readonly roomId: ElementId | null;
  /** An equipment declaration alone cannot prove that downstream loads stay on during an outage. */
  readonly declaredStandbyRole?: DeclaredStandbyRole;
  /** How the part keeps power, for the parts that do; why it is listed as lost, when that needs saying. */
  readonly note?: string;
}

export interface OutageRoom {
  readonly roomId: ElementId;
  readonly room: string;
  /** Names of the parts in the room that go dark. */
  readonly lost: readonly string[];
  /** The categories that go dark there ("mechanical_equipment"), so a reader sees lost heat or ventilation at a glance. */
  readonly categories: readonly string[];
}

export interface OutageReport {
  /** The opened link (or the panel whose circuits all open). */
  readonly opened: { readonly id: ElementId; readonly name: string; readonly kind: "link" | "panel" };
  /** Every link the outage reaches, opened one first. */
  readonly linksDown: readonly { readonly id: ElementId; readonly name: string }[];
  /** Panels, transformers and disconnects that lose their supply. */
  readonly equipmentDown: readonly OutagePart[];
  /** Loads that go dark. */
  readonly lost: readonly OutagePart[];
  /** Parts on a link that goes down which keep power, with the reason the model gives. */
  readonly held: readonly OutagePart[];
  readonly rooms: readonly OutageRoom[];
  /** Lost parts no room's outline holds (on a roof, outside). */
  readonly outsideRooms: readonly string[];
  readonly basis: string;
}

const BASIS =
  "Follows the model's electrical links from the opened one down. A generator branch serves accessories without feeding the generator output. Other parts keep power only when another of its electrical connectors is served by a link this outage does not reach, or its electrical.emergency_mode is battery_pack. Rooms are the rooms whose outline holds each part.";

function categoryOf(elements: Elements, part: PartInstance): string {
  const type = elements[part.typeId];
  return type?.kind === "part_type" ? type.definition.category : "";
}

function textValue(elements: Elements, part: PartInstance, key: string): string | null {
  const type = elements[part.typeId];
  if (type?.kind !== "part_type") return null;
  const v = paramValue(type.definition, part.values, key);
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
}

/** A part the model marks as emergency or egress: `emergency`, `emergency_mode` switched or unswitched, `electrical.egress_fixture`, or an `electrical.emergency_mode` other than none. */
export function markedEmergency(elements: Elements, part: PartInstance): boolean {
  const type = elements[part.typeId];
  if (type?.kind !== "part_type") return false;
  const flag = paramValue(type.definition, part.values, "emergency");
  const egress = paramValue(type.definition, part.values, "electrical.egress_fixture");
  const mode = readControlEmergencyMode(part, type);
  const packMode = textValue(elements, part, "electrical.emergency_mode");
  return flag === true || egress === true || mode === "switched" || mode === "unswitched" || (packMode !== null && packMode !== "none");
}

/** `electrical.emergency_mode` as written, or null. */
export function emergencyModeOf(elements: Elements, part: PartInstance): string | null {
  return textValue(elements, part, "electrical.emergency_mode");
}

const isElectrical = (link: ServiceLink) => linkAdapterId(link) === "electrical";

export interface OutageOptions {
  /** Keep walking below a part that keeps power from elsewhere: everything `start` feeds, not only what goes dark (what a standby source backs up). */
  readonly throughHeld?: boolean;
}

/** The outage that opening `start` causes. `start` is an electrical link, or a part whose outgoing electrical links all open. */
export function outageFrom(elements: Elements, start: { readonly linkId: ElementId } | { readonly partId: ElementId }, options: OutageOptions = {}): OutageReport | null {
  let first: ServiceLink[];
  let opened: OutageReport["opened"];
  if ("linkId" in start) {
    const link = elements[start.linkId];
    if (link?.kind !== "service_link" || !isElectrical(link)) return null;
    first = [link];
    opened = { id: link.id, name: serviceLinkName(elements, link), kind: "link" };
  } else {
    const part = elements[start.partId];
    if (part?.kind !== "part") return null;
    first = linksFedFrom(elements, part.id).filter(isElectrical);
    opened = { id: part.id, name: electricalName(elements, part), kind: "panel" };
  }

  // A part held by another link is checked again once the walk knows more of what goes down, until nothing changes.
  let known = new Set<string>();
  for (;;) {
    const pass = walk(elements, first, known, options.throughHeld === true);
    if (pass.down.size === known.size) return finish(opened, pass);
    known = pass.down;
  }
}

interface Pass {
  readonly down: Set<string>;
  readonly linksDown: { id: ElementId; name: string }[];
  readonly equipmentDown: OutagePart[];
  readonly lost: OutagePart[];
  readonly held: OutagePart[];
}

function walk(elements: Elements, first: readonly ServiceLink[], known: ReadonlySet<string>, throughHeld: boolean): Pass {
  const down = new Set<string>();
  const linksDown: { id: ElementId; name: string }[] = [];
  const equipmentDown: OutagePart[] = [];
  const lost: OutagePart[] = [];
  const held: OutagePart[] = [];
  const seenParts = new Set<string>();
  const queue = [...first];
  for (const l of first) down.add(l.id);

  const entry = (part: PartInstance, via: ServiceLink, note?: string): OutagePart => {
    const category = categoryOf(elements, part);
    const role = category === "electrical_equipment" ? declaredStandbyRole(part) : undefined;
    const room = roomOf(elements, part);
    return {
      id: part.id,
      name: electricalName(elements, part),
      category,
      via: serviceLinkName(elements, via),
      room: room ? [room.number, room.name].filter((s) => s && s.trim()).join(" ") || room.id : null,
      roomId: room?.id ?? null,
      ...(role ? { declaredStandbyRole: role } : {}),
      ...(note ? { note } : {}),
    };
  };

  // Array iteration visits links appended during the walk in FIFO order.
  for (const link of queue) {
    linksDown.push({ id: link.id, name: serviceLinkName(elements, link) });
    for (const m of link.members) {
      if (seenParts.has(m.elementId)) continue;
      const part = elements[m.elementId];
      if (part?.kind !== "part") continue;
      seenParts.add(part.id);
      const distribution = distributionOf(elements, part);
      if (isGeneratorAccessory(link, distribution)) {
        held.push(entry(part, link, "accessory branch lost, generator output independent of this branch"));
        continue;
      }
      // Another electrical connector served by a link this outage doesn't reach keeps the part on (a transfer switch's other input).
      const other = electricalConnectorIds(elements, part)
        .filter((c) => c !== m.connector)
        .map((c) => linkServing(elements, part.id, c))
        .find((l): l is ServiceLink => l != null && !down.has(l.id) && !known.has(l.id));
      const heldBy = other ? `still served by ${serviceLinkName(elements, other)}` : textValue(elements, part, "electrical.emergency_mode") === "battery_pack" ? "on its battery pack (electrical.emergency_mode)" : null;
      const downstream = linksFedFrom(elements, part.id).filter(isElectrical);
      if (heldBy) {
        held.push(entry(part, link, heldBy));
        if (!throughHeld) continue;
      } else {
        const isEquipment = distribution !== null || downstream.length > 0;
        if (isEquipment) equipmentDown.push(entry(part, link));
        else lost.push(entry(part, link, markedEmergency(elements, part) ? "marked emergency, but no battery pack or second source is modelled" : undefined));
      }
      for (const next of downstream) {
        if (down.has(next.id)) continue;
        down.add(next.id);
        queue.push(next);
      }
    }
  }

  return { down, linksDown, equipmentDown, lost, held };
}

function finish(opened: OutageReport["opened"], pass: Pass): OutageReport {
  const { linksDown, equipmentDown, lost, held } = pass;
  const byRoom = new Map<string, { roomId: ElementId; room: string; lost: string[]; categories: Set<string> }>();
  const outsideRooms: string[] = [];
  for (const p of [...equipmentDown, ...lost]) {
    if (!p.roomId || !p.room) {
      outsideRooms.push(p.name);
      continue;
    }
    const row = byRoom.get(p.roomId) ?? { roomId: p.roomId, room: p.room, lost: [], categories: new Set<string>() };
    row.lost.push(p.name);
    if (p.category) row.categories.add(p.category);
    byRoom.set(p.roomId, row);
  }
  const rooms = [...byRoom.values()]
    .map((r) => ({ roomId: r.roomId, room: r.room, lost: r.lost, categories: [...r.categories].sort() }))
    .sort((a, b) => a.room.localeCompare(b.room, undefined, { numeric: true }));
  return { opened, linksDown, equipmentDown, lost, held, rooms, outsideRooms, basis: BASIS };
}
