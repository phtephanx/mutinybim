import { elementsOfKind, linkAdapterId, linkServing, roomOf, serviceLinkName, type BimElement, type ElementId, type PartInstance, type ServiceLink } from "@permitzip/bim-kernel";
import { declaredStandbyRole, standbyKindOf, type StandbyKind } from "./standby-role";
export { standbyKindOf, type StandbyKind } from "./standby-role";
import { emergencyModeOf, markedEmergency, outageFrom, type OutagePart } from "./outage";
import { electricalConnectorIds, electricalName } from "./systems";

/**
 * Standby sources on the one-line tree (IDEA-38): what a generator, transfer
 * switch, UPS or inverter backs up, and whether every emergency or egress
 * load is traced to one. A source's kind comes from its part type: the
 * distribution kind for generators and transfer switches, a declared standby role or the type's names
 * for a UPS ("UPS", "uninterruptible") or a lighting or emergency inverter. A load is
 * traced when, going up its own links (every power input, so both sides of a
 * transfer switch), it reaches a generator, UPS or inverter; a load on
 * its own battery pack (`electrical.emergency_mode` battery_pack) carries its
 * own source. Anything else is a finding, said in words: on no circuit, or
 * fed only from sources that are not standby.
 */

type Elements = Readonly<Record<string, BimElement>>;

export interface StandbySource {
  readonly id: ElementId;
  readonly name: string;
  readonly kind: StandbyKind;
  /** The source role on this instance supplies the classification. */
  readonly declared?: true;
}

export interface LifeSafetyFinding {
  readonly id: ElementId;
  readonly name: string;
  readonly room: string | null;
  /** What is wrong, in words: "EX-3 is on no circuit", "F-9 is fed from HP-1 only; no generator, UPS or inverter could be traced". */
  readonly says: string;
}

export interface StandbyReport {
  /** Every standby source in the model. */
  readonly sources: readonly StandbySource[];
  /** The source asked about and everything below it, when one was asked about. */
  readonly backedUp: {
    readonly source: StandbySource;
    readonly equipment: readonly OutagePart[];
    readonly loads: readonly OutagePart[];
    /** Below the source but also served from elsewhere, or on its own battery: listed with the reason. */
    readonly alsoServed: readonly OutagePart[];
  } | null;
  /** Emergency and egress loads: how many trace to a standby source, how many carry their own battery, and the ones that do neither. */
  readonly lifeSafety: {
    readonly traced: number;
    readonly onOwnBattery: number;
    readonly findings: readonly LifeSafetyFinding[];
  };
  readonly basis: string;
}

const BASIS =
  "Electrical equipment can declare a UPS or backup inverter. None excludes a source. Auto uses generator or transfer switch type, UPS or uninterruptible supply names and lighting or emergency inverter names. A load is traced when its links reach a generator, UPS or inverter. A transfer switch alone does not establish a supply. This is a connectivity trace only. A load with electrical.emergency_mode battery_pack carries its own source. Emergency and egress loads are the parts marked emergency, egress or with an emergency mode.";

const isElectrical = (link: ServiceLink) => linkAdapterId(link) === "electrical";

export function standbySources(elements: Elements): StandbySource[] {
  const out: StandbySource[] = [];
  for (const p of elementsOfKind(elements, "part")) {
    if ("deleted" in p && p.deleted) continue;
    const kind = standbyKindOf(elements, p);
    if (kind) out.push({ id: p.id, name: electricalName(elements, p), kind, ...(declaredStandbyRole(p) === kind ? { declared: true as const } : {}) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** The links serving a part's electrical inputs. */
function servingLinks(elements: Elements, part: PartInstance): ServiceLink[] {
  return electricalConnectorIds(elements, part)
    .map((c) => linkServing(elements, part.id, c))
    .filter((l): l is ServiceLink => l != null && isElectrical(l));
}

/** Null when traced to a standby source; else what the load is fed from, top first ("MDP"), or [] when it is on no circuit. */
function untraced(elements: Elements, part: PartInstance): string[] | null {
  const first = servingLinks(elements, part);
  if (first.length === 0) return [];
  const tops: string[] = [];
  const seen = new Set<string>([part.id]);
  const queue = first.map((l) => l.source.elementId);
  for (const id of queue) {
    if (seen.has(id)) continue;
    seen.add(id);
    const src = elements[id];
    if (src?.kind !== "part") continue;
    if ("deleted" in src && src.deleted) continue;
    const kind = standbyKindOf(elements, src);
    if (kind && kind !== "transfer_switch") return null;
    const up = servingLinks(elements, src);
    if (up.length === 0) tops.push(electricalName(elements, src));
    for (const l of up) queue.push(l.source.elementId);
  }
  return tops.sort();
}

const roomText = (elements: Elements, part: PartInstance): string | null => {
  const room = roomOf(elements, part);
  return room ? [room.number, room.name].filter((s) => s && s.trim()).join(" ") || room.id : null;
};

/** The standby report: every source, what `sourceId` backs up (when given), and the emergency loads no standby source reaches. */
export function standbyReport(elements: Elements, sourceId: ElementId | null): StandbyReport {
  const sources = standbySources(elements);
  let backedUp: StandbyReport["backedUp"] = null;
  if (sourceId) {
    const source = sources.find((s) => s.id === sourceId);
    const walk = source ? outageFrom(elements, { partId: source.id }, { throughHeld: true }) : null;
    if (source && walk) backedUp = { source, equipment: walk.equipmentDown, loads: walk.lost, alsoServed: walk.held };
  }
  let traced = 0;
  let onOwnBattery = 0;
  const findings: LifeSafetyFinding[] = [];
  for (const p of elementsOfKind(elements, "part")) {
    if (("deleted" in p && p.deleted) || !markedEmergency(elements, p)) continue;
    if (emergencyModeOf(elements, p) === "battery_pack") {
      onOwnBattery += 1;
      continue;
    }
    const tops = untraced(elements, p);
    if (tops === null) {
      traced += 1;
      continue;
    }
    const name = electricalName(elements, p);
    const says =
      tops.length === 0
        ? `${name} is marked emergency but is on no circuit, and no battery pack is recorded (electrical.emergency_mode). Check the supply connections.`
        : `${name} is marked emergency but is fed from ${tops.join(", ")} only (${servingLinks(elements, p).map((l) => serviceLinkName(elements, l)).join(", ")}); no generator, UPS or inverter could be traced, and no battery pack is recorded (electrical.emergency_mode)`;
    findings.push({ id: p.id, name, room: roomText(elements, p), says });
  }
  findings.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return { sources, backedUp, lifeSafety: { traced, onOwnBattery, findings }, basis: BASIS };
}
