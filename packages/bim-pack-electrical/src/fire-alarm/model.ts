import { elementsOfKind, linkAdapterId, linkDesign, paramValue, type BimElement, type ElementId, type PartInstance, type PartTypeElement, type ServiceLink } from "@permitzip/bim-kernel";

/**
 * Fire-alarm connectivity, read from what the kernel already stores.
 *
 * A fire-alarm circuit is a logical `service_link` whose adapter is
 * `fire_alarm`: the panel is the link's source, the devices are its members,
 * and the circuit's name and type are its `design.fire_alarm` record. A device
 * says what it is, and which circuit types it accepts, in its part type's
 * values. Nothing here is electrical (no current, voltage or length); a
 * drawn line is never read as a circuit, only a stored link is.
 */

/** The adapter id a fire-alarm circuit link carries (`ServiceLink.adapter`, `design[FIRE_ALARM_ADAPTER]`). */
export const FIRE_ALARM_ADAPTER = "fire_alarm";

/** Signaling line circuit, notification appliance circuit, initiating device circuit. They are different circuits; none implies another's topology or limits. */
export const FIRE_ALARM_CIRCUIT_TYPES = ["SLC", "NAC", "IDC"] as const;
export type FireAlarmCircuitType = (typeof FIRE_ALARM_CIRCUIT_TYPES)[number];

export const FIRE_ALARM_DEVICE_ROLES = ["panel", "smoke_detector", "pull_station", "horn_strobe"] as const;
export type FireAlarmDeviceRole = (typeof FIRE_ALARM_DEVICE_ROLES)[number];

/** Part type values that carry the metadata (type parameters, so a type's author states them once). */
export const FIRE_ALARM_ROLE_PARAM = "fire_alarm_role";
export const FIRE_ALARM_CIRCUIT_TYPES_PARAM = "fire_alarm_circuit_types";

/**
 * Declared electrical data a part (or its type) states for itself, in amperes, volts and amp-hours.
 * No starter type sets any of them and none is ever assumed: a part that does not state a value
 * has no value, and a calculation that needs it reports the gap instead of using zero.
 */
export const FIRE_ALARM_STANDBY_A_PARAM = "fire_alarm_standby_a";
export const FIRE_ALARM_ALARM_A_PARAM = "fire_alarm_alarm_a";
export const FIRE_ALARM_MIN_VOLTAGE_V_PARAM = "fire_alarm_min_voltage_v";
export const FIRE_ALARM_BATTERY_AH_PARAM = "fire_alarm_battery_ah";
/**
 * What a notification appliance declares it puts out, kept apart because a visual and an audible
 * appliance answer different questions. The candela figure is the product's visual output rating.
 * The dBA figure is the product's sound output, at the reference distance its data sheet gives.
 * Neither is ever compared with a requirement here.
 */
export const FIRE_ALARM_VISUAL_CD_PARAM = "fire_alarm_visual_cd";
export const FIRE_ALARM_AUDIBLE_DBA_PARAM = "fire_alarm_audible_dba";

/** The connector id a fire-alarm device is served on: a logical link's default member connector. */
export const FIRE_ALARM_MEMBER_CONNECTOR = "in";

type Elements = Readonly<Record<string, BimElement>>;

const isCircuitType = (v: unknown): v is FireAlarmCircuitType => (FIRE_ALARM_CIRCUIT_TYPES as readonly unknown[]).includes(v);
const isRole = (v: unknown): v is FireAlarmDeviceRole => (FIRE_ALARM_DEVICE_ROLES as readonly unknown[]).includes(v);

function typeOf(elements: Elements, part: PartInstance): PartTypeElement | null {
  const t = elements[part.typeId];
  return t?.kind === "part_type" ? t : null;
}

/** Output capabilities live on the connector, so custom panel types can declare them too. */
export const FIRE_ALARM_OUTPUT_TYPE = "fire_alarm.circuit_type";

export function panelOutputIssue(elements: Elements, panel: PartInstance, id: string, circuit: FireAlarmCircuitType): string | null {
  const type = typeOf(elements, panel);
  const port = type?.definition.connectors.find(c => c.id === id);
  // The kernel's logical source is valid without a physical terminal selection.
  if (!port && id === "out") return null;
  if (!port) return `Panel has no connector "${id}".`;
  if (port.systemKind !== FIRE_ALARM_ADAPTER || port.domain !== "electrical" || port.flowDirection === "in") {
    return `Connector "${id}" is not a fire-alarm output.`;
  }
  const stated = port.values?.[FIRE_ALARM_OUTPUT_TYPE];
  return stated === undefined || stated === circuit ? null : `Connector "${id}" declares ${stated}, incompatible with ${circuit}.`;
}

/** What a placed part says it is in the fire-alarm system, or null when it declares no role (it is not a fire-alarm part). */
export function fireAlarmRoleOf(elements: Elements, part: PartInstance): FireAlarmDeviceRole | null {
  const type = typeOf(elements, part);
  if (!type) return null;
  const v = paramValue(type.definition, part.values, FIRE_ALARM_ROLE_PARAM);
  return isRole(v) ? v : null;
}

/**
 * The circuit types a device's type declares it accepts, or null when it declares none. A part
 * that declares none is never found incompatible: nothing established it.
 */
export function acceptedCircuitTypes(elements: Elements, part: PartInstance): readonly FireAlarmCircuitType[] | null {
  const type = typeOf(elements, part);
  if (!type) return null;
  const v = paramValue(type.definition, part.values, FIRE_ALARM_CIRCUIT_TYPES_PARAM);
  if (typeof v !== "string" || v.trim() === "") return null;
  const listed = v.split(/[\s,;/]+/).map((s) => s.toUpperCase()).filter((s) => s !== "");
  const known = listed.filter(isCircuitType);
  return known.length === 0 ? null : known;
}

export const isFireAlarmCircuit = (el: BimElement | undefined): el is ServiceLink => el?.kind === "service_link" && linkAdapterId(el) === FIRE_ALARM_ADAPTER;

/** A circuit's stored name and type; the type is null when it is missing or not one of SLC, NAC, IDC. */
export function circuitDesign(link: ServiceLink): { readonly name: string; readonly circuitType: FireAlarmCircuitType | null } {
  const d = linkDesign(link, FIRE_ALARM_ADAPTER);
  const rec = typeof d === "object" && d !== null ? (d as Readonly<Record<string, unknown>>) : {};
  const name = typeof rec.name === "string" && rec.name.trim() !== "" ? rec.name.trim() : link.id;
  const type = typeof rec.circuitType === "string" ? rec.circuitType.toUpperCase() : undefined;
  return { name, circuitType: isCircuitType(type) ? type : null };
}

/** The fire-alarm circuit links in the model, in id order. */
export function fireAlarmCircuits(elements: Elements): readonly ServiceLink[] {
  return elementsOfKind(elements, "service_link").filter(isFireAlarmCircuit).sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** The element ids a part's served connectors name, whatever those elements are (a dangling id is returned as is). */
export function servedBy(part: PartInstance): readonly ElementId[] {
  return Object.values(part.served ?? {});
}

/** A part's declared number, or null when it states none (or states one that is not a finite, non-negative number). */
export function declaredNumber(elements: Elements, part: PartInstance, param: string): number | null {
  const type = typeOf(elements, part);
  if (!type) return null;
  const v = paramValue(type.definition, part.values, param);
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
}
