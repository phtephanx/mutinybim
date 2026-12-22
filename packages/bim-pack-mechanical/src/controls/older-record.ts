// SPDX-License-Identifier: Apache-2.0
import { asElementId, recordsOfKinds, type BimElement, type PartSection } from "@permitzip/bim-kernel";
import { isHardwarePoint, type ControlPoint, type ControlPointType } from "./points";

/**
 * Reads the six terminals and network objects an older `mechanical.rtu_controls` record holds as
 * control points, so a model saved with one still shows them. Nothing is
 * written: a control point with the same purpose takes the older one's place,
 * and only a terminal someone typed is given.
 */

type Elements = Readonly<Record<string, BimElement>>;

export const OLDER_RTU_KIND = "mechanical.rtu_controls";
export const OLDER_RTU_TAGS = ["SF-CMD", "SF-STS", "SAT", "ZT", "ZCO2", "OA-CMD"] as const;
export type OlderRtuTag = (typeof OLDER_RTU_TAGS)[number];

interface Meaning {
  readonly name: string;
  readonly type: ControlPointType;
  readonly units?: string;
  /** The unit's section it is on, by role; the purpose is then "<section id>.<key>". */
  readonly role?: PartSection["role"];
  readonly key: string;
  /** On the room sensor, not the unit. */
  readonly room?: true;
  /** Its BACnet object instance in a record that has a device and names no other. */
  readonly instance: number;
}
const MEANING: Readonly<Record<OlderRtuTag, Meaning>> = {
  "SF-CMD": { name: "Supply fan start/stop", type: "BO", role: "fan", key: "start", instance: 1 },
  "SF-STS": { name: "Supply fan proof", type: "BI", role: "fan", key: "proof", instance: 1 },
  SAT: { name: "Supply air temperature", type: "AI", units: "°F", key: "supply.temperature", instance: 1 },
  ZT: { name: "Space temperature", type: "AI", units: "°F", key: "space.temperature", room: true, instance: 2 },
  ZCO2: { name: "Space CO2", type: "AI", units: "ppm", key: "space.co2", room: true, instance: 3 },
  "OA-CMD": { name: "Outdoor air damper command", type: "AO", units: "%", role: "damper", key: "command", instance: 1 },
};

/** The section and purpose an older tag stands for on this unit. */
export function olderPurpose(sections: readonly PartSection[], tag: OlderRtuTag): { readonly purpose: string; readonly sectionId?: string } {
  const m = MEANING[tag];
  if (!m.role) return { purpose: m.key };
  const at = sections.filter((s) => s.role === m.role);
  const section = at.find((s) => s.id === "oa_damper") ?? at[0];
  return section ? { purpose: `${section.id}.${m.key}`, sectionId: section.id } : { purpose: `${m.role === "fan" ? "supply_fan" : "oa_damper"}.${m.key}` };
}

/** What a fan proof point's signal says for each way of proving airflow. */
export const FAN_PROOF_SIGNAL: Readonly<Record<string, string>> = { "differential-pressure": "Differential pressure switch", "airflow-switch": "Airflow switch" };

/** The object instances a record with a BACnet device names, by tag. Null: it has no device. */
function objectInstances(bacnet: unknown): Readonly<Record<string, unknown>> | null {
  if (typeof bacnet !== "object" || bacnet === null || !("deviceId" in bacnet)) return null;
  const named: unknown = "instances" in bacnet ? bacnet.instances : undefined;
  return typeof named === "object" && named !== null ? { ...named } : {};
}

export interface OlderPoint {
  readonly recordId: string;
  readonly unitId: string;
  /** The controller its terminals are on: they mean nothing on another one. */
  readonly controllerId: string;
  readonly point: ControlPoint;
}

/** The tag an older record uses for a purpose on this unit, or null when it had none. */
export const olderTagFor = (sections: readonly PartSection[], purpose: string): OlderRtuTag | null =>
  purpose ? (OLDER_RTU_TAGS.find((tag) => olderPurpose(sections, tag).purpose === purpose) ?? null) : null;

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

export function olderRtuPoints(elements: Elements, sectionsAt: (partId: string) => readonly PartSection[]): OlderPoint[] {
  const out: OlderPoint[] = [];
  for (const el of recordsOfKinds(elements, [OLDER_RTU_KIND])) {
    const r: Readonly<Record<string, unknown>> = { ...el };
    const [recordId, unitId, controllerId, sensorId] = [text(r["id"]), text(r["equipmentId"]), text(r["controllerId"]), text(r["sensorId"])];
    const channels = r["channels"];
    if (r["deleted"] || !recordId || elements[unitId]?.kind !== "part" || typeof channels !== "object" || channels === null) continue;
    const proof = text(r["fanProof"]);
    const instances = objectInstances(r["bacnet"]);
    for (const tag of OLDER_RTU_TAGS) {
      const m = MEANING[tag];
      const hostId = m.room ? sensorId : unitId;
      if (!hostId) continue;
      const { purpose, sectionId } = m.room ? { purpose: m.key, sectionId: undefined } : olderPurpose(sectionsAt(unitId), tag);
      // A fan's own command read back is not proof: with no switch chosen, its terminal proves nothing.
      const proven = tag !== "SF-STS" || proof === "differential-pressure" || proof === "airflow-switch";
      out.push({
        recordId, unitId, controllerId,
        point: {
          id: asElementId(`${recordId}#${tag}`), purpose, hostId, name: m.name, tag, type: m.type, ...(sectionId ? { sectionId } : {}), ...(m.room ? { servesId: unitId } : {}),
          terminal: proven ? text((channels as Readonly<Record<string, unknown>>)[tag]) : "", network: instances ? `${m.type}:${instances[tag] ?? m.instance}` : "", access: "", units: m.units ?? "",
          signal: tag === "SF-STS" ? (FAN_PROOF_SIGNAL[proof] ?? "") : "",
          setpoint: "", range: "", alarm: false, alarmLimits: "", trend: false, trendInterval: null, trendChange: null, failPosition: "", graphic: false, fieldCheck: "",
          furnished: "", group: "", notes: "", onSchematic: isHardwarePoint(m.type), interlockIds: [], interlockLogic: "any",
        },
      });
    }
  }
  return out;
}
