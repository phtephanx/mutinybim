import { completeSum, elementsOfKind, serviceHasMember, serviceIssues, type BimElement, type PartInstance, type ServiceLink, type ValidationIssue } from "@permitzip/bim-kernel";
import {
  FIRE_ALARM_ALARM_A_PARAM,
  FIRE_ALARM_BATTERY_AH_PARAM,
  FIRE_ALARM_MIN_VOLTAGE_V_PARAM,
  FIRE_ALARM_STANDBY_A_PARAM,
  acceptedCircuitTypes,
  circuitDesign,
  declaredNumber,
  fireAlarmCircuits,
  fireAlarmRoleOf,
  panelOutputIssue,
  isFireAlarmCircuit,
  type FireAlarmCircuitType,
} from "./model";

/**
 * Fire-alarm power arithmetic on declared data.
 *
 * Every number here is one a part or the caller stated. Nothing is looked up,
 * defaulted or assumed: a part that states no current has none, and a total
 * that needs it is reported incomplete (null), never summed as zero. These
 * are plain sums and Ohm's law. They are not a code compliance check, they
 * say nothing about what a panel, a circuit or a battery is allowed to carry,
 * and they know no manufacturer limit.
 */

type Elements = Readonly<Record<string, BimElement>>;

// Preserve sub-microamp loads and sub-microvolt shortfalls. Remove only floating
// point noise for presentation. Never compare a rounded drop or subtotal.
function shown(n: number): number {
  const display = Number(n.toPrecision(15));
  return Number.isFinite(display) ? display : n;
}
// Equal decimal values can differ after binary arithmetic by a few ULPs.
const atLeast = (value: number, limit: number): boolean => value >= limit || limit - value <= 4 * Number.EPSILON * Math.max(Math.abs(value), Math.abs(limit));
const markOf = (el: BimElement | undefined, id: string): string => (el?.kind === "part" && el.mark.trim() !== "" ? el.mark.trim() : id);

export interface CircuitLoad {
  readonly circuitId: string;
  readonly name: string;
  readonly circuitType: FireAlarmCircuitType | null;
  readonly panelId: string;
  readonly devices: number;
  /** Total declared standby current, amperes. null: at least one device on it states none (see `missingStandby`). */
  readonly standbyA: number | null;
  readonly alarmA: number | null;
  /** Marks of the devices that state no standby (alarm) current. */
  readonly missingStandby: readonly string[];
  readonly missingAlarm: readonly string[];
  readonly connectionIssue?: string;
  /** Every device states both currents, with at least one device on a reciprocal circuit. */
  readonly complete: boolean;
}

export interface PanelLoad {
  readonly panelId: string;
  readonly mark: string;
  readonly circuits: readonly CircuitLoad[];
  /** The panel's own declared currents; null when it states none. */
  readonly ownStandbyA: number | null;
  readonly ownAlarmA: number | null;
  /** The panel's own load plus every circuit's. null while any part of the sum is missing. */
  readonly standbyA: number | null;
  readonly alarmA: number | null;
  readonly complete: boolean;
}

function declaredTotal(values: readonly (number | null)[]): number | null {
  const total = completeSum(values);
  return total === null ? null : shown(total);
}

/** One circuit's declared load. A circuit with no devices has no load to total: it is incomplete, not zero. */
export function fireAlarmCircuitLoad(elements: Elements, link: ServiceLink): CircuitLoad {
  return readCircuit(elements, link, unlistedMembers(elements));
}

// Inspect the reverse pointers once for a whole report, including devices
// still naming a circuit from which someone removed them on only one side.
function unlistedMembers(elements: Elements): Set<string> {
  const unlisted = new Set<string>();
  for (const part of elementsOfKind(elements, "part")) {
    for (const [connector, id] of Object.entries(part.served ?? {})) {
      const link = elements[id];
      if (isFireAlarmCircuit(link) && !serviceHasMember(link, part.id, connector)) unlisted.add(id);
    }
  }
  return unlisted;
}

function readCircuit(elements: Elements, link: ServiceLink, unlisted: ReadonlySet<string>): CircuitLoad {
  const design = circuitDesign(link);
  const members = link.members.map((m) => elements[m.elementId]).filter((el): el is PartInstance => el?.kind === "part");
  const standby = members.map((p) => declaredNumber(elements, p, FIRE_ALARM_STANDBY_A_PARAM));
  const alarm = members.map((p) => declaredNumber(elements, p, FIRE_ALARM_ALARM_A_PARAM));
  const missingStandby = members.filter((_, i) => standby[i] === null).map((p) => markOf(p, p.id));
  const missingAlarm = members.filter((_, i) => alarm[i] === null).map((p) => markOf(p, p.id));
  const panel = elements[link.source.elementId];
  const issues: ValidationIssue[] = [];
  serviceIssues(elements, link, issues);
  const outputIssue = panel?.kind === "part" && design.circuitType
    ? panelOutputIssue(elements, panel, link.source.port, design.circuitType) : null;
  const valid = outputIssue === null && isFireAlarmCircuit(link) && design.circuitType !== null && panel?.kind === "part" && fireAlarmRoleOf(elements, panel) === "panel" &&
    !unlisted.has(link.id) && issues.length === 0 && new Set(members.map((p) => p.id)).size === link.members.length &&
    members.every((p) => {
      const role = fireAlarmRoleOf(elements, p);
      const types = acceptedCircuitTypes(elements, p);
      return role !== null && role !== "panel" && (types === null || (design.circuitType !== null && types.includes(design.circuitType)));
    });
  const hasDevices = valid && members.length > 0;
  const standbyA = hasDevices ? declaredTotal(standby) : null;
  const alarmA = hasDevices ? declaredTotal(alarm) : null;
  return {
    circuitId: link.id,
    ...(!valid ? { connectionIssue: outputIssue ?? issues[0]?.message ?? "Verify the panel, circuit type and device membership." } : {}),
    name: design.name,
    circuitType: design.circuitType,
    panelId: link.source.elementId,
    devices: link.members.length,
    standbyA,
    alarmA,
    missingStandby,
    missingAlarm,
    complete: standbyA !== null && alarmA !== null,
  };
}

/** Each fire-alarm panel's declared load: its own, plus its circuits'. A circuit whose source is not a fire-alarm panel is not counted under any panel. */
export function fireAlarmPanelLoads(elements: Elements): readonly PanelLoad[] {
  const unlisted = unlistedMembers(elements);
  const byPanel = new Map<string, CircuitLoad[]>();
  for (const link of fireAlarmCircuits(elements)) {
    const load = readCircuit(elements, link, unlisted);
    const group = byPanel.get(load.panelId);
    if (group) group.push(load);
    else byPanel.set(load.panelId, [load]);
  }
  const panels = elementsOfKind(elements, "part")
    .filter((el) => fireAlarmRoleOf(elements, el) === "panel")
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  return panels.map((panel) => {
    const circuits = byPanel.get(panel.id) ?? [];
    const linked = circuits.length > 0 && (panel.feeds ?? []).every((id) => {
      const feed = elements[id];
      return feed?.kind === "service_link" && feed.source.elementId === panel.id;
    });
    const ownStandbyA = declaredNumber(elements, panel, FIRE_ALARM_STANDBY_A_PARAM);
    const ownAlarmA = declaredNumber(elements, panel, FIRE_ALARM_ALARM_A_PARAM);
    const standbyA = linked ? declaredTotal([ownStandbyA, ...circuits.map((c) => c.standbyA)]) : null;
    const alarmA = linked ? declaredTotal([ownAlarmA, ...circuits.map((c) => c.alarmA)]) : null;
    return { panelId: panel.id, mark: markOf(panel, panel.id), circuits, ownStandbyA, ownAlarmA, standbyA, alarmA, complete: standbyA !== null && alarmA !== null };
  });
}

export const FIRE_ALARM_LOAD_NOTE = "Plain sums of the currents each part declares, in amperes. A part that states no current makes its total incomplete (null), never zero. No limit of any panel, circuit or device is applied.";

// ------------------------------------------------------------------ DC voltage drop

export interface VoltageDropInput {
  readonly circuitId: string;
  /** Which declared current to carry: the circuit's standby or its alarm total. */
  readonly state: "standby" | "alarm";
  /** The voltage at the panel end, volts, as the caller states it. */
  readonly supplyV: number;
  /** One-way length from the panel to the farthest device, feet, as the caller states it. */
  readonly lengthFt: number;
  /** The conductor's DC resistance, ohms per 1000 ft, as the caller states it for the wire used. */
  readonly ohmPerKft: number;
}

export interface VoltageDropResult {
  readonly circuitId: string;
  readonly state: "standby" | "alarm";
  readonly currentA: number | null;
  readonly dropV: number | null;
  readonly dropPct: number | null;
  /** supplyV minus the drop, at the far end. */
  readonly endVoltageV: number | null;
  /** The largest minimum operating voltage a device on the circuit declares. null when any device declares none. */
  readonly declaredMinimumV: number | null;
  /** The far-end voltage is at least the declared minimum. null when that cannot be said (no current total, or a device states no minimum). */
  readonly meetsDeclaredMinimum: boolean | null;
  readonly method: string;
  readonly refused?: string;
}

export const FIRE_ALARM_VOLTAGE_DROP_METHOD =
  "Direct current, Ohm's law: drop = I x (2 x length x R / 1000). All the circuit's current is taken at the far end of two conductors (out and back). That is the largest drop a single radial line can show; it is not a model of a loop, a tapped line, or any circuit class's wiring rules. Length, resistance and supply voltage are the caller's.";

export function fireAlarmVoltageDrop(elements: Elements, input: VoltageDropInput): VoltageDropResult {
  const base = { circuitId: input.circuitId, state: input.state, method: FIRE_ALARM_VOLTAGE_DROP_METHOD };
  const empty = { currentA: null, dropV: null, dropPct: null, endVoltageV: null, declaredMinimumV: null, meetsDeclaredMinimum: null };
  if ((input.state !== "alarm" && input.state !== "standby") || !Number.isFinite(input.supplyV) || input.supplyV <= 0 ||
      !Number.isFinite(input.lengthFt) || input.lengthFt < 0 || !Number.isFinite(input.ohmPerKft) || input.ohmPerKft < 0)
    return { ...base, ...empty, refused: "Use a valid current state, positive supply voltage and nonnegative length and resistance." };
  const link = elements[input.circuitId];
  if (!isFireAlarmCircuit(link)) return { ...base, ...empty, refused: `No fire-alarm circuit ${input.circuitId}.` };
  const load = fireAlarmCircuitLoad(elements, link);
  if (load.connectionIssue) return { ...base, ...empty, refused: load.connectionIssue };
  const currentA = input.state === "standby" ? load.standbyA : load.alarmA;
  const minimums = link.members.map((m) => elements[m.elementId]).filter((el): el is PartInstance => el?.kind === "part").map((p) => declaredNumber(elements, p, FIRE_ALARM_MIN_VOLTAGE_V_PARAM));
  const declaredMinimumV = minimums.length > 0 && minimums.every((v) => v !== null) ? minimums.reduce<number>((max, v) => Math.max(max, v ?? 0), 0) : null;
  if (currentA === null) return { ...base, ...empty, declaredMinimumV, refused: `The ${input.state} current of ${load.name} is incomplete: ${(input.state === "standby" ? load.missingStandby : load.missingAlarm).join(", ") || "no devices"} state none.` };
  const dropV = (currentA * 2 * input.lengthFt * input.ohmPerKft) / 1000;
  const endVoltageV = input.supplyV - dropV;
  const percent = (dropV / input.supplyV) * 100;
  if (!Number.isFinite(percent)) return { ...base, ...empty, refused: "Voltage arithmetic exceeded the numeric range." };
  return {
    ...base,
    currentA,
    dropV: shown(dropV),
    dropPct: shown(percent),
    endVoltageV: shown(endVoltageV),
    declaredMinimumV,
    meetsDeclaredMinimum: declaredMinimumV === null ? null : atLeast(endVoltageV, declaredMinimumV),
  };
}

// ------------------------------------------------------------------ battery capacity

export interface BatteryInput {
  readonly panelId: string;
  /** How long the panel must run on battery before an alarm, hours, as the project or authority states it. */
  readonly standbyHours: number;
  /** How long it must then carry the alarm load, hours (15 minutes is 0.25), as the project or authority states it. */
  readonly alarmHours: number;
  /** A multiplier of 1 or more for aging, temperature and any spare, as the project states it. 1 means none. */
  readonly margin: number;
}

export interface BatteryResult {
  readonly panelId: string;
  readonly standbyAh: number | null;
  readonly alarmAh: number | null;
  /** (standby amperes x standby hours + alarm amperes x alarm hours) x margin. null while the panel's load is incomplete. */
  readonly requiredAh: number | null;
  readonly declaredAh: number | null;
  /** The declared capacity is at least the required amount. null when either is unknown. */
  readonly meetsDeclared: boolean | null;
  readonly method: string;
  readonly refused?: string;
}

export const FIRE_ALARM_BATTERY_METHOD =
  "Required amp-hours = (standby amperes x standby hours + alarm amperes x alarm hours) x margin. Durations and margin are the caller's; none is assumed. It does not model discharge rate, cell chemistry, end-of-life voltage, charger sizing or any manufacturer's derating, and it is not a code compliance check.";

export function fireAlarmBatteryCapacity(elements: Elements, input: BatteryInput): BatteryResult {
  const base = { panelId: input.panelId, method: FIRE_ALARM_BATTERY_METHOD };
  const none = { standbyAh: null, alarmAh: null, requiredAh: null, declaredAh: null, meetsDeclared: null };
  if (!Number.isFinite(input.standbyHours) || input.standbyHours < 0 || !Number.isFinite(input.alarmHours) || input.alarmHours < 0 ||
      !Number.isFinite(input.margin) || input.margin < 1)
    return { ...base, ...none, refused: "Use finite nonnegative hours and a multiplier of at least one." };
  const panel = fireAlarmPanelLoads(elements).find((p) => p.panelId === input.panelId);
  if (!panel) return { ...base, ...none, refused: `${input.panelId} is not a fire-alarm panel.` };
  const part = elements[input.panelId];
  const declaredAh = part?.kind === "part" ? declaredNumber(elements, part, FIRE_ALARM_BATTERY_AH_PARAM) : null;
  if (panel.standbyA === null || panel.alarmA === null) {
    const gaps = [
      panel.ownStandbyA === null || panel.ownAlarmA === null ? `the panel's own current` : null,
      ...panel.circuits.filter((c) => !c.complete).map((c) => c.name),
    ].filter((g): g is string => g !== null);
    return { ...base, ...none, declaredAh, refused: `The load on ${panel.mark} is incomplete (${gaps.join(", ") || "check missing circuits and panel feeds"}), so no capacity is calculated.` };
  }
  const standbyAh = panel.standbyA * input.standbyHours;
  const alarmAh = panel.alarmA * input.alarmHours;
  const requiredAh = (standbyAh + alarmAh) * input.margin;
  if (!Number.isFinite(requiredAh)) return { ...base, ...none, declaredAh, refused: "Battery arithmetic exceeded the numeric range." };
  return { ...base, standbyAh: shown(standbyAh), alarmAh: shown(alarmAh), requiredAh: shown(requiredAh), declaredAh, meetsDeclared: declaredAh === null ? null : atLeast(declaredAh, requiredAh) };
}
