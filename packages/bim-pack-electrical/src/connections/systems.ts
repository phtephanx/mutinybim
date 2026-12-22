import { activeServiceRegistry, serviceById, FormulaError, linkAdapterId, linkServing, paramValue, resolveConnectors, type ResolvedConnector, type BimElement, type PartInstance, type PartTypeElement, type ServiceLink, connectionTypeOf, partConnectionTypeName, type ConnectionTypeEntry } from "@permitzip/bim-kernel";
import { electricalFieldsOf } from "../catalog/connection-fields";

/**
 * Voltage systems and what may be served from what. Nominal voltages only;
 * nameplate (utilization) voltages map onto them (460 V equipment runs on a
 * 480 V system). Compatibility is not equality: a 277/480 V single-phase panel
 * may be fed from a three-phase 480 V board with a two-pole breaker.
 */

type Elements = Readonly<Record<string, BimElement>>;

export interface VoltageSystem {
  /** Line-to-line volts (for a two-wire 120 V system, the one voltage it has). */
  readonly lineToLine: number;
  /** Line-to-neutral volts; null for a delta or two-wire system with no neutral to a hot. */
  readonly lineToNeutral: number | null;
  readonly phases: 1 | 3;
  readonly wires: 2 | 3 | 4;
}

export function voltageSystemLabel(s: VoltageSystem): string {
  const volts = s.lineToNeutral !== null && s.lineToNeutral !== s.lineToLine ? `${s.lineToNeutral}/${s.lineToLine} V` : `${s.lineToLine} V`;
  return `${volts} ${s.phases === 3 ? "3-phase" : "1-phase"} ${s.wires}-wire`;
}

/** The nominal system voltage a nameplate voltage runs on, or null when it matches none. */
export function nominalVoltage(v: number): number | null {
  const bands: ReadonlyArray<readonly [number, number, number]> = [
    [110, 127, 120],
    [190, 215, 208],
    [216, 250, 240],
    [254, 290, 277],
    [340, 350, 347],
    [440, 500, 480],
    [550, 610, 600],
  ];
  for (const [lo, hi, nominal] of bands) if (v >= lo && v <= hi) return nominal;
  return null;
}

/** A system from its line-to-line voltage and phase count, the way panel types describe themselves. */
export function voltageSystemFrom(voltage: number, phases: 1 | 3, wires?: number): VoltageSystem | null {
  const ll = nominalVoltage(voltage);
  if (ll === null) return null;
  if (phases === 3) {
    if (wires === 3) return { lineToLine: ll, lineToNeutral: null, phases: 3, wires: 3 };
    const ln = ll === 208 ? 120 : ll === 480 ? 277 : ll === 600 ? 347 : ll === 240 && wires === 4 ? 120 : null;
    return ln === null ? { lineToLine: ll, lineToNeutral: null, phases: 3, wires: 3 } : { lineToLine: ll, lineToNeutral: ln, phases: 3, wires: 4 };
  }
  if (ll === 120 || ll === 277 || ll === 347) return { lineToLine: ll, lineToNeutral: ll, phases: 1, wires: 2 };
  const ln = ll === 240 ? 120 : ll === 208 ? 120 : ll === 480 ? 277 : null;
  if (wires === 2 || ln === null) return { lineToLine: ll, lineToNeutral: null, phases: 1, wires: 2 };
  return { lineToLine: ll, lineToNeutral: ln, phases: 1, wires: 3 };
}

/** Hot conductors a system has: the most poles a device or breaker on it can use. */
export function hotConductors(s: VoltageSystem): number {
  if (s.phases === 3) return 3;
  return s.wires === 3 || s.lineToNeutral === null ? 2 : 1;
}

/** The phase (0 = A, 1 = B, 2 = C) of a panel slot: odd and even columns, rows A, B, C from the top. */
export function phaseOfSlot(slot: number, s: VoltageSystem): number {
  const row = Math.floor((slot - 1) / 2);
  return row % hotConductors(s);
}

export const PHASE_NAMES = ["A", "B", "C"] as const;

// ------------------------------------------------------------------ what a part is, electrically

export type DistributionKind = "panelboard" | "switchboard" | "transformer" | "generator" | "transfer_switch" | "disconnect" | "meter" | "tap_box";

/** Kinds that pass power through without numbered breaker positions: what they feed takes no slot (service equipment such as a meter, CT cabinet or tap box among them). */
const NO_POSITIONS: ReadonlySet<DistributionKind> = new Set(["transformer", "generator", "transfer_switch", "disconnect", "meter", "tap_box"]);

export function hasPositions(kind: DistributionKind): boolean {
  return !NO_POSITIONS.has(kind);
}

/**
 * Overcurrent protection role of a distribution node:
 * - `"branch_ocpd"`: panelboard/switchboard (outgoing link `ratingA` is the breaker)
 * - `"integral_ocpd"`: disconnect with fuses or an enclosed breaker
 * - `"passthrough"`: plain disconnect switch, ATS, meter, tap box, transformer, generator
 */
export type OcpdRole = "branch_ocpd" | "integral_ocpd" | "passthrough";

/** A part that other things are fed from. */
export interface DistributionInfo {
  readonly kind: DistributionKind;
  readonly name: string;
  /** The system it supplies (a transformer's secondary). */
  readonly system: VoltageSystem;
  /** The system it must be fed with (a transformer's primary; else the same as `system`). */
  readonly supply: VoltageSystem;
  /** Numbered positions (panel circuits), or null when it has none to number (a transformer). */
  readonly spaces: number | null;
  readonly busA: number | null;
  /** Main breaker or fuse rating; null for main lugs only. */
  readonly mainA: number | null;
  readonly kva: number | null;
  /** The connector its feeder lands on (a transfer switch's normal side). */
  readonly input: string | null;
  /** A transfer switch's emergency (alternate) side: a second feeder lands here, from a generator. */
  readonly alternateInput: string | null;
  /** The output links leave from. */
  readonly port: "bus" | "secondary" | "load";
  /** Overcurrent protection role of this node. */
  readonly ocpdRole: OcpdRole;
  /** Set on `kind === "disconnect"`: true when fused, false when non-fused. */
  readonly fused?: boolean;
}

function typeOf(elements: Elements, part: PartInstance): PartTypeElement | null {
  const t = elements[part.typeId];
  return t?.kind === "part_type" ? t : null;
}

function num(type: PartTypeElement, part: PartInstance, ...names: string[]): number | null {
  for (const n of names) {
    const v = paramValue(type.definition, part.values, n);
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  }
  return null;
}

function str(type: PartTypeElement, part: PartInstance, ...names: string[]): string | null {
  for (const n of names) {
    const v = paramValue(type.definition, part.values, n);
    if (typeof v === "string" && v.trim() !== "") return v.trim();
  }
  return null;
}

function phasesOf(v: number | null): 1 | 3 | null {
  return v === 1 || v === 3 ? v : null;
}

/** "120/208Y 3PH 4W", "277/480 V 1Ø 3W", "480V 3PH 3W" written in a voltage-system parameter. */
export function parseVoltageSystem(text: string): VoltageSystem | null {
  const t = text.toUpperCase();
  const volts = [...t.matchAll(/\d{3}/g)].map((m) => Number(m[0]));
  const ll = volts.length > 0 ? Math.max(...volts) : null;
  if (ll === null) return null;
  const phases = /(^|[^0-9])1\s*(PH|Ø|PHASE)/.test(t) ? 1 : /(^|[^0-9])3\s*(PH|Ø|PHASE)|Y/.test(t) ? 3 : null;
  const wires = /([234])\s*W/.exec(t)?.[1];
  if (phases === null) return null;
  return voltageSystemFrom(ll, phases, wires === undefined ? undefined : Number(wires));
}

function partName(type: PartTypeElement, part: PartInstance): string {
  return str(type, part, "panel_name") ?? (part.mark || type.definition.typeName);
}

/** The display name of any part: its panel name, mark, or type (a load with no mark goes by its family: "Makeup air unit"). */
export function electricalName(elements: Elements, part: PartInstance): string {
  const type = typeOf(elements, part);
  if (!type) return part.mark || part.id;
  return type.definition.category === "electrical_equipment" ? partName(type, part) : part.mark || type.definition.familyName;
}

/** The equipment nameplate is available even when the supply system is incomplete. */
export function ratingKva(type: PartTypeElement, part: PartInstance): number | null {
  return num(type, part, "kva", "kva_rating");
}

/** Recognition must tolerate incomplete stored types without changing the checks used by distributionOf. */
export function distributionKindOf(type: PartTypeElement, part: PartInstance): DistributionKind | null {
  const def = type.definition;
  if (def.category !== "electrical_equipment" || !Array.isArray(def.typeParams) || !Array.isArray(def.instanceParams) || !def.typeValues || !part.values) return null;
  try {
    return kindOf(type, ratingKva(type, part));
  } catch (error) {
    if (error instanceof FormulaError) return null;
    throw error;
  }
}

/** Library roles survive a family rename. Older imported types still use their names. */
export function declaredWireway(type: PartTypeElement): boolean {
  return type.definition.category === "electrical_equipment" && type.definition.typeValues?.device_role === "wireway";
}

/** Plain wire troughs carry conductors but have no rated bus or circuit positions. */
export function isWireway(type: PartTypeElement): boolean {
  return declaredWireway(type) || type.definition.category === "electrical_equipment" && /wire[ _-]?(?:way|trough)/i.test(`${type.definition.familyName} ${type.definition.typeName}`);
}

function kindOf(type: PartTypeElement, kva: number | null): DistributionKind {
  if (declaredWireway(type)) return "tap_box";
  const words = `${type.definition.familyName} ${type.definition.typeName}`;
  if (/meter (center|stack|bank)|multi-?meter/i.test(words)) return "switchboard";
  if (/generator|genset/i.test(words)) return "generator";
  if (/transfer switch|\bats\b/i.test(words)) return "transfer_switch";
  if (/disconnect|safety switch/i.test(words)) return "disconnect";
  if (/\bmeter\b|ct cabinet|current transformer cabinet/i.test(words)) return "meter";
  if (isWireway(type) || /tap box|tap can|gutter|splice box/i.test(words)) return "tap_box";
  if (kva !== null || /transformer|xfmr/i.test(words)) return "transformer";
  if (/switchboard|swbd|switchgear|distribution panel|\bmdp\b/i.test(words)) return "switchboard";
  return "panelboard";
}

const ALTERNATE = /^(emergency|alternate|standby)$/i;
const OUTPUT = /^(output|load|secondary)$/i;

/** The input connector: an electrical connector named feeder / primary / input / normal, else the only one that isn't an output or an alternate side. */
function inputConnector(connectors: readonly ResolvedConnector[]): string | null {
  const electrical = connectors.filter((c) => isElectricalCircuitConnector(c) && !ALTERNATE.test(c.id) && !OUTPUT.test(c.id));
  const named = electrical.find((c) => /^(feeder|primary|input|line|supply|normal)$/i.test(c.id));
  return (named ?? (electrical.length === 1 ? electrical[0] : undefined))?.id ?? null;
}

function alternateConnector(connectors: readonly ResolvedConnector[]): string | null {
  return connectors.find((c) => isElectricalCircuitConnector(c) && ALTERNATE.test(c.id))?.id ?? null;
}

/**
 * What a part supplies, when it is distribution equipment: the electrical
 * equipment category with a readable voltage system. Reads, in order, a
 * `voltage_system` text, else `voltage` + `phases` (+ `wires`); transformers
 * read `primary_voltage` / `secondary_voltage` and `kva`.
 */
export function distributionOf(elements: Elements, part: PartInstance): DistributionInfo | null {
  const type = typeOf(elements, part);
  if (!type || type.definition.category !== "electrical_equipment") return null;
  const kva = ratingKva(type, part);
  const kind = kindOf(type, kva);
  const phases = phasesOf(num(type, part, "phases"));
  const wires = num(type, part, "wires") ?? undefined;
  const connectors = resolveConnectors(type.definition, part.values);
  const input = kind === "generator" ? null : inputConnector(connectors);
  const alternateInput = kind === "transfer_switch" ? alternateConnector(connectors) : null;
  const busA = num(type, part, "bus_rating", "bus_a", "amps", "rating");
  const mains = str(type, part, "mains");
  const breakerMains = mains !== null && /MCB|MAIN BREAKER/i.test(mains);
  // Resolve the protective device and its amperage from the same fields.
  // A disconnect may retain other ratings when its installed device changes.
  const fuseA = num(type, part, "fuse_rating", "fuse_a");
  const breakerA = num(type, part, "main_breaker");
  const genericA = num(type, part, "main_rating", "main_a");
  const ratedA = kind === "disconnect" ? fuseA ?? breakerA ?? genericA : genericA ?? breakerA ?? fuseA;
  const mainA = ratedA ?? (breakerMains ? (Number(/(\d{1,32})\s{0,32}A/i.exec(mains)?.[1]) || busA) : null);
  const spaces = num(type, part, "circuits", "spaces", "poles");
  const name = partName(type, part);
  if (kind === "transformer") {
    const primaryText = str(type, part, "primary_system");
    const secondaryText = str(type, part, "secondary_system");
    const pv = num(type, part, "primary_voltage");
    const sv = num(type, part, "secondary_voltage", "voltage");
    const pph = phasesOf(num(type, part, "primary_phases")) ?? phases ?? 3;
    const sph = phasesOf(num(type, part, "secondary_phases")) ?? phases ?? 3;
    const supply = primaryText ? parseVoltageSystem(primaryText) : pv !== null ? voltageSystemFrom(pv, pph, pph === 3 ? 3 : 2) : null;
    const system = secondaryText ? parseVoltageSystem(secondaryText) : sv !== null ? voltageSystemFrom(sv, sph) : null;
    if (!supply || !system) return null;
    return { kind, name, system, supply, spaces: null, busA: null, mainA: null, kva, input, alternateInput: null, port: "secondary", ocpdRole: "passthrough" };
  }
  const text = str(type, part, "voltage_system");
  const v = num(type, part, "voltage");
  const system = text ? parseVoltageSystem(text) : v !== null && phases !== null ? voltageSystemFrom(v, phases, wires) : null;
  if (!system) return null;
  if (!hasPositions(kind)) {
    if (kind === "disconnect") {
      const words = `${type.definition.familyName} ${type.definition.typeName}`;
      // A specific fuse rating takes precedence. Retain the legacy fuse interpretation
      // of a generic main rating unless the type explicitly declares a breaker.
      const breaker = fuseA === null && (breakerMains || breakerA !== null);
      const fused = !breaker && (mainA !== null || (!/non[- ]?fused/i.test(words) && /\bfused\b/i.test(words)));
      const ocpdRole: OcpdRole = fused || breaker ? "integral_ocpd" : "passthrough";
      return { kind, name, system, supply: system, spaces: null, busA, mainA, kva, input, alternateInput, port: "load", ocpdRole, fused };
    }
    return { kind, name, system, supply: system, spaces: null, busA, mainA, kva, input, alternateInput, port: "load", ocpdRole: "passthrough" };
  }
  return { kind, name, system, supply: system, spaces: spaces !== null ? Math.floor(spaces) : null, busA, mainA, kva, input, alternateInput: null, port: "bus", ocpdRole: "branch_ocpd" };
}

/** A generator's branch connection serves its own accessories, independent of its output. */
export function isGeneratorAccessory(link: ServiceLink, info: DistributionInfo | null): boolean {
  return link.role === "branch" && info?.kind === "generator";
}

/**
 * The distribution equipment a link carries power on to, whose own loads
 * pass up through the link: a feeder's fed node, or a bus link (a cross-bus
 * to a switchboard section, a circuit to a disconnect) stored as a branch
 * with that one piece of equipment as its only member. Null for a branch
 * circuit to loads. A generator is never fed through a branch: a circuit to
 * it serves its own accessories (block heater, battery charger).
 */
export function fedDistributionOf(elements: Elements, link: ServiceLink): PartInstance | null {
  const m = link.members[0];
  const part = m ? elements[m.elementId] : undefined;
  if (link.role === "feeder") return part?.kind === "part" ? part : null;
  if (link.members.length !== 1 || part?.kind !== "part") return null;
  const info = distributionOf(elements, part);
  return info && !isGeneratorAccessory(link, info) ? part : null;
}

/** Whether a link feeds distribution equipment (see `fedDistributionOf`): its load is the fed node's, not its members' own. */
export function feedsDistribution(elements: Elements, link: ServiceLink): boolean {
  return link.role === "feeder" || fedDistributionOf(elements, link) !== null;
}

/**
 * The electrical link that supplies a piece of distribution equipment: the
 * one serving its input connector, else, when no connector is named as the
 * input (a switchboard section with several bus connectors), the one
 * electrical link from other distribution equipment that serves it alone.
 */
export function distributionSupplyLink(elements: Elements, part: PartInstance, info: DistributionInfo): ServiceLink | null {
  if (info.input) return linkServing(elements, part.id, info.input);
  if (info.kind === "generator") return null;
  let found: ServiceLink | null = null;
  for (const id of Object.values(part.served ?? {})) {
    const link = elements[id];
    if (link?.kind !== "service_link" || linkAdapterId(link) !== "electrical" || fedDistributionOf(elements, link)?.id !== part.id) continue;
    const source = elements[link.source.elementId];
    if (source?.kind !== "part" || !distributionOf(elements, source)) continue;
    if (found && found.id !== link.id) return null;
    found = link;
  }
  return found;
}

/** What one electrical connector of a part needs from its source. */
export interface ElectricalDemand {
  readonly connector: string;
  /** The nameplate voltage; for equipment rated at several, the highest (what it reads when nothing serves it yet). */
  readonly voltage: number;
  readonly poles: number;
  /**
   * Every nameplate voltage, lowest first, when the device is rated at more
   * than one (208/230 V equipment): it runs on a source that supplies any of
   * them. Absent for a single rating.
   */
  readonly ratings?: readonly number[];
}

/**
 * The connector value (`values`) that lists every voltage a device is rated
 * at, as text: "208/230". A plain `voltage` holds the highest of them, so a
 * reader that doesn't know the key still sees one nameplate voltage.
 */
export const RATED_VOLTAGES_KEY = "electrical.rated_voltages";

interface NameplateRatings {
  readonly volts: number[];
  readonly phase?: number;
}

/** Accept a complete rating, optionally followed by phase and frequency.
 * Numbers in unrelated notes must never qualify a unit for a circuit. */
function nameplateRatings(value: unknown): NameplateRatings {
  if (typeof value === "number") return { volts: Number.isFinite(value) && value > 0 ? [value] : [] };
  if (typeof value !== "string") return { volts: [] };
  const input = value.trim();
  const suffix = /(?:\/\s*([13])\s*\/\s*|\b([13])\s*ph\s+)(?:50|60)\s*(?:Hz)?$/i.exec(input);
  const text = suffix ? input.slice(0, suffix.index).trim() : input;
  // A trailing phase or unsupported frequency is never another voltage.
  if (/\/\s*[13]\s*(?:\/|$)/.test(text)) return { volts: [] };
  const volts = new Set<number>();
  for (const token of text.split(/[-/–]/)) {
    const match = /^(\d{1,4}(?:\.\d+)?)\s*(?:V(?:AC)?)?$/i.exec(token.trim());
    const voltage = Number(match?.[1]);
    if (!Number.isFinite(voltage) || voltage <= 0) return { volts: [] };
    volts.add(voltage);
  }
  return { volts: [...volts].sort((a, b) => a - b), ...(suffix ? { phase: Number(suffix[1] ?? suffix[2]) } : {}) };
}

/** "208/230", "208-230 V", "208-230/1/60", 230 → the listed voltages, lowest first. */
export function parseRatedVoltages(value: unknown, source?: "connector" | "voltage-list"): number[] {
  const ratings = nameplateRatings(value);
  // A list editor cannot store the full nameplate. Never silently strip its phase and frequency.
  return source === "voltage-list" && ratings.phase !== undefined ? [] : ratings.volts;
}

/** Every voltage a demand is rated at, lowest first. */
export function ratedVoltages(d: Pick<ElectricalDemand, "voltage" | "ratings">): readonly number[] {
  return d.ratings && d.ratings.length > 0 ? d.ratings : [d.voltage];
}

/** "208/230" for a dual-rated device, "120" for one rating: the voltage text a schedule or tag prints. */
export function ratedVoltageText(d: Pick<ElectricalDemand, "voltage" | "ratings">): string {
  return ratedVoltages(d).map((v) => String(Math.round(v * 10) / 10)).join("/");
}

/** A demand from a nameplate voltage and an optional list of ratings: `ratings` set only when there are two or more. */
function demandOf(connector: string, voltage: number, poles: number, listed: readonly number[]): ElectricalDemand {
  const all = [...new Set([...listed, voltage])].sort((a, b) => a - b);
  if (all.length < 2) return { connector, voltage, poles };
  return { connector, voltage: all[all.length - 1] as number, poles, ratings: all };
}

interface PartConnectors {
  readonly registry: ReturnType<typeof activeServiceRegistry>;
  readonly type: PartTypeElement;
  readonly electrical: readonly ResolvedConnector[];
  /** `equipmentConnection`, filled on first ask; undefined until then. */
  equipment?: ElectricalDemand | null;
}

/**
 * Per elements record (a revision), per part object: its resolved electrical
 * connectors. A schedule row asks for them from every load column (circuit,
 * load, poles, voltage) and each ask used to resolve them and read up to a
 * dozen nameplate parameters again. Keyed on the part and checked against its
 * type and active services, so a draft or add-on change reads fresh.
 */
const connectorsByRecord = new WeakMap<Elements, WeakMap<PartInstance, PartConnectors>>();

/** The branch-circuit adapter serves AC power and lighting only. A signal, DC cable or raceway hub can share the same equipment without becoming another load. */
export function isElectricalCircuitConnector(c: Pick<ResolvedConnector, "domain" | "role" | "values" | "systemKind">): boolean {
  return c.domain === "electrical" && (c.systemKind === "power" || c.systemKind === "lighting" || serviceById(c.systemKind)?.adapter === "electrical") && !(c.role === "passthrough" && c.values?.["electrical.raceway_product"]);
}

function partConnectors(elements: Elements, part: PartInstance, type: PartTypeElement): PartConnectors {
  let byPart = connectorsByRecord.get(elements);
  if (!byPart) {
    byPart = new WeakMap();
    connectorsByRecord.set(elements, byPart);
  }
  const registry = activeServiceRegistry();
  const known = byPart.get(part);
  if (known && known.type === type && known.registry === registry) return known;
  const electrical = resolveConnectors(type.definition, part.values).filter(isElectricalCircuitConnector);
  const entry: PartConnectors = { type, electrical, registry };
  byPart.set(part, entry);
  return entry;
}

function equipmentConnectionOf(entry: PartConnectors, part: PartInstance): ElectricalDemand | null {
  if (entry.equipment === undefined) entry.equipment = equipmentConnection(entry.type, part);
  return entry.equipment;
}

export function electricalConnectorOf(elements: Elements, part: PartInstance, connector: string): ElectricalDemand | null {
  const type = typeOf(elements, part);
  if (!type) return null;
  const entry = partConnectors(elements, part, type);
  const connectors = entry.electrical;
  const c = connectors.find((x) => x.id === connector);
  if (!c) return connector === EQUIPMENT_CONNECTOR && connectors.length === 0 ? equipmentConnectionOf(entry, part) : null;
  // The device's connection type names its voltage and poles (on its first power connector).
  const ct = connectors[0]?.id === c.id ? connectionTypeOfPart(elements, part) : null;
  if (ct) return { connector: c.id, voltage: electricalFieldsOf(ct).voltage, poles: ct.poles };
  const { volts: listed, phase } = ratingsListed(type, part, c.values?.[RATED_VOLTAGES_KEY]);
  if (phase !== undefined && (phase === 3) !== (c.poles === 3)) return null;
  const voltage = c.voltage ?? num(type, part, "voltage") ?? (listed.length > 0 ? (listed[listed.length - 1] as number) : null);
  if (voltage === null) return null;
  return demandOf(c.id, voltage, c.poles ?? 1, listed);
}

/**
 * The ratings a part lists beyond its one `voltage`: the connector's
 * `electrical.rated_voltages`, else a `rated_voltages` parameter, else a
 * `voltage` parameter written as text with several ("208/230").
 */
function ratingsListed(type: PartTypeElement, part: PartInstance, onConnector: unknown): NameplateRatings {
  const param = onConnector ?? paramValue(type.definition, part.values, "rated_voltages");
  if (param !== undefined && param !== null) return nameplateRatings(param);
  const text = paramValue(type.definition, part.values, "voltage");
  return typeof text === "string" && !Number.isFinite(Number(text)) ? nameplateRatings(text) : { volts: [] };
}

/** The electrical connectors of a part, for choosing one when the sender didn't. Equipment with a nameplate voltage but no drawn connector has one: `power`. */
export function electricalConnectorIds(elements: Elements, part: PartInstance): string[] {
  const type = typeOf(elements, part);
  if (!type) return [];
  const entry = partConnectors(elements, part, type);
  const ids = entry.electrical.map((c) => c.id);
  if (ids.length === 0 && equipmentConnectionOf(entry, part)) return [EQUIPMENT_CONNECTOR];
  return ids;
}

/** The connector id equipment without a drawn electrical connector is circuited by. */
export const EQUIPMENT_CONNECTOR = "power";

const EQUIPMENT_CATEGORIES: ReadonlySet<string> = new Set(["mechanical_equipment", "air_terminal", "plumbing_fixture", "generic"]);

/**
 * Mechanical and other equipment that states a nameplate voltage and some
 * electrical rating (MCA, MOCP / MOP, FLA, a load) but has no drawn power
 * connector: it is circuited like a hardwired equipment connection. Poles
 * come from its phase parameter (3 for three-phase; one for a 120 / 277 V
 * single-phase unit, two otherwise).
 */
function equipmentConnection(type: PartTypeElement, part: PartInstance): ElectricalDemand | null {
  if (!EQUIPMENT_CATEGORIES.has(type.definition.category)) return null;
  const { volts: listed, phase: listedPhase } = ratingsListed(type, part, undefined);
  const voltage = num(type, part, "voltage") ?? (listed.length > 0 ? (listed[listed.length - 1] as number) : null);
  if (voltage === null || voltage <= 0) return null;
  const rated = num(type, part, "mca", "mocp", "mop", "fla", "load_va", "load_w", "watts", "motor_hp", "hp", "heater_kw");
  if (rated === null) return null;
  const phase = num(type, part, "phases", "phase") ?? listedPhase;
  if (listedPhase !== undefined && phase !== listedPhase) return null;
  const nominal = nominalVoltage(voltage);
  const poles = phase === 3 ? 3 : phase === 1 ? (nominal === 120 || nominal === 277 || nominal === 347 ? 1 : 2) : nominal !== null && nominal >= 440 ? 3 : nominal === 120 || nominal === 277 ? 1 : 2;
  return demandOf(EQUIPMENT_CONNECTOR, voltage, poles, listed);
}

/** The connection type a device names (`connection_type`, the same lookup fixtures and load points use: load-points/model.ts), when the catalog has it. */
export function connectionTypeOfPart(elements: Elements, part: PartInstance): ConnectionTypeEntry | null {
  const v = partConnectionTypeName(elements, part);
  return v !== null ? connectionTypeOf(elements, v) : null;
}

function needs(volts: string, poles: number): string {
  return poles >= 3 ? `${volts} V 3-phase` : poles === 2 ? `${volts} V, 2 poles` : `${volts} V, 1 pole`;
}

/** Why a system can't serve `poles` poles at nominal `v`, or null when it can; `volts` is the voltage the words name. */
function refusalAt(who: string, v: number, volts: string, poles: number, offered: string, system: VoltageSystem): string | null {
  if (poles > hotConductors(system)) return `${who} needs ${needs(volts, poles)}; ${offered}, so it can't serve it`;
  if (poles === 1) {
    if (system.lineToNeutral === null) return `${who} needs ${volts} V line to neutral; ${offered} with no neutral, so it can't serve it`;
    if (system.lineToNeutral !== v) return `${who} needs ${needs(volts, poles)}; ${offered}, so it can't serve it`;
    return null;
  }
  if (system.lineToLine !== v) return `${who} needs ${needs(volts, poles)}; ${offered}, so it can't serve it`;
  return null;
}

/**
 * Why `source` (supplying `system`) can't serve a load connector, in plain
 * words, or null when it can. A device rated at several voltages (208/230 V)
 * is served when any one of them runs on the system with its poles; a
 * refusal then names every rating.
 */
export function loadRefusal(who: string, d: ElectricalDemand, sourceName: string, system: VoltageSystem): string | null {
  const offered = `${sourceName} is ${voltageSystemLabel(system)}`;
  const ratings = ratedVoltages(d);
  const standard = ratings.flatMap((r) => {
    const v = nominalVoltage(r);
    return v === null ? [] : [v];
  });
  if (standard.length === 0) return `${who} is rated ${ratedVoltageText(d)} V, which is not a standard system voltage; correct its voltage before circuiting it`;
  const volts = ratings.length > 1 ? ratedVoltageText(d) : String(standard[0]);
  let first: string | null = null;
  for (const v of standard) {
    const why = refusalAt(who, v, volts, d.poles, offered, system);
    if (why === null) return null;
    first ??= why;
  }
  return first;
}

/**
 * The nameplate voltage a device runs at on a system: for a dual-rated
 * device, the rating the system supplies (208 on a 120/208 V panel, 230 on
 * 120/240 V); else its one voltage. Load VA from nameplate amps and motor
 * tables uses it, so line current is read at the voltage the circuit has.
 */
export function ratedVoltageOn(d: ElectricalDemand, system: VoltageSystem): number {
  if (!d.ratings) return d.voltage;
  for (const r of d.ratings) {
    const v = nominalVoltage(r);
    if (v !== null && refusalAt("", v, "", d.poles, "", system) === null) return r;
  }
  return d.voltage;
}

/**
 * Why distribution equipment needing `supply` can't be fed from a source
 * supplying `system` through `poles` breaker poles, or null when it can.
 */
export function feederRefusal(who: string, supply: VoltageSystem, poles: number | null, sourceName: string, system: VoltageSystem): string | null {
  const offered = `${sourceName} is ${voltageSystemLabel(system)}`;
  if (supply.lineToLine !== system.lineToLine) return `${who} needs ${voltageSystemLabel(supply)}; ${offered}, so it can't feed it`;
  if (supply.phases > system.phases) return `${who} is ${supply.phases === 3 ? "3-phase" : "1-phase"}; ${offered}, so it can't feed it`;
  if (supply.lineToNeutral !== null && system.lineToNeutral === null) return `${who} needs a neutral; ${offered}, so it can't feed it`;
  if (supply.lineToNeutral !== null && system.lineToNeutral !== null && supply.lineToNeutral !== system.lineToNeutral) return `${who} needs ${voltageSystemLabel(supply)}; ${offered}, so it can't feed it`;
  const hots = hotConductors(supply);
  if (poles !== null && poles !== hots) return `${who} has ${hots} hot conductor${hots === 1 ? "" : "s"}, so its feeder breaker needs ${hots} pole${hots === 1 ? "" : "s"}, not ${poles}`;
  return null;
}

/** Whether a pick that powers or feeds something can land on this part: distribution equipment, or a part with an electrical connection. */
export function powerPickable(elements: Elements, part: PartInstance): boolean {
  return distributionOf(elements, part) !== null || electricalConnectorIds(elements, part).length > 0;
}
