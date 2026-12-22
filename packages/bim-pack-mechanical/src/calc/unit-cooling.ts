// SPDX-License-Identifier: Apache-2.0

import {
  componentBeyond,
  elementsOfKind,
  intakeOf,
  partNode,
  resolveConnectors,
  runNeighbours,
  sectionFlowSteps,
  siteOf,
  siteBarometricPressurePa,
  type PartSection,
  type PartSectionLink,
  type ResolvedConnector,
  leafSpaceIndex,
  orderedPartSections,
  paramValue,
  resolveField,
  spacesOfZone,
  type BimElement,
  type ElementId,
  type PartInstance,
  type Zone,
} from "@permitzip/bim-kernel";
import { DEFAULT_SUPPLY_FAN, supplyFanHeatW, unitCoolingPeak, type AnalyticalSpaceLoadResult, type UnitCoolingPeak } from "@permitzip/bim-pack-thermal";
import { convert } from "@permitzip/bim-units";
import { designAirState } from "./psychrometrics/design-state";
import { mechanicalLogicalLinks } from "../connections/couplings";
import { UNIT_OUTDOOR_AIR_PARAMS } from "./ventilation/engine";
import { evaluateMultiZoneSystemFromModel, type MultiZoneVentilationResult } from "./ventilation/multi-zone";

/**
 * One air-side unit's cooling load at its own peak hour, beside its rated
 * capacity: every room it serves at the same design day and hour, the outdoor
 * air it brings in and its supply fan's heat.
 */

type Elements = Readonly<Record<string, BimElement>>;

const COLLATOR = new Intl.Collator("en-US", { numeric: true, sensitivity: "base" });
const THERMAL_ZONE_PURPOSES: ReadonlySet<Zone["purpose"]> = new Set(["thermal", "ventilation"]);
/** Net capacity at the AHRI rating point: the figure on a product data sheet. */
const UNIT_NET_CAPACITY_BTUH_PARAMS = ["cooling_capacity_btuh"] as const;
const UNIT_RATED_TONS_PARAMS = ["cooling_tons", "rated_cooling_tons", "tons"] as const;
const UNIT_SUPPLY_CFM_PARAMS = ["supply_cfm", "primary_cfm", "total_cfm", "airflow", "design_airflow_cfm"] as const;
const FAN_PRESSURE_PARAMS = ["fan_pressure_rise_pa", "static_pressure_pa"] as const;
const FAN_EFFICIENCY_PARAMS = ["fan_total_efficiency", "fan_efficiency"] as const;

export function readPartNumericParam(elements: Elements, part: PartInstance, keys: readonly string[]): number | null {
  const ptEl = elements[part.typeId];
  const def = ptEl?.kind === "part_type" ? ptEl.definition : null;
  for (const key of keys) {
    const resolved = resolveField(elements, part.id, `param.${key}`).value;
    if (typeof resolved === "number" && Number.isFinite(resolved)) return resolved;
    if (def) {
      const pv = paramValue(def, part.values, key);
      if (typeof pv === "number" && Number.isFinite(pv)) return pv;
    }
  }
  return null;
}

/** A figure the unit gives for itself or, failing that, for one of its sections (its fan or recovery wheel). */
function unitOrSectionNumber(elements: Elements, unit: PartInstance, role: string, keys: readonly string[]): number | null {
  const own = readPartNumericParam(elements, unit, keys);
  if (own !== null) return own;
  const type = elements[unit.typeId];
  if (type?.kind !== "part_type") return null;
  for (const section of orderedPartSections(type.definition.sections)) {
    if (section.role !== role) continue;
    for (const key of keys) {
      const v = section.params?.[key];
      if (typeof v === "number" && Number.isFinite(v)) return v;
    }
  }
  return null;
}

type FlowSteps = ReturnType<typeof sectionFlowSteps>;

/** A relief branch must end at an identified discharge with known flow.
 * A dead end, bypass or split that rejoins the coil cannot dispose of air. */
function reliefFlow(steps: FlowSteps, sections: ReadonlyMap<string, PartSection>, unit: PartInstance,
  ports: readonly ResolvedConnector[], branch: PartSectionLink): number | null {
  if (branch.kind !== "return") return null;
  let target = branch.to;
  if (target.kind === "section") {
    if (sections.get(target.sectionId)?.role !== "relief") return null;
    const next = steps(target, branch.stream);
    const out = next[0];
    if (next.length !== 1 || !out || out.kind === "bypass") return null;
    target = out.to;
  }
  if (target.kind !== "connector") return null;
  const id = target.connectorId;
  const port = ports.find(c => c.id === id);
  if (!port || port.flowDirection !== "out" || (port.systemKind !== "exhaust_air" && port.systemKind !== "relief_air") ||
      !atmosphere(port) || unit.links?.[id] || closed(unit, id) || port.flow === undefined || !Number.isFinite(port.flow) || port.flow < 0) return null;
  return port.flow;
}

/** Follow one stream to the outlet. Only the unmixed return can shed air.
 * Reject ambiguous branches in either link order. */
function airPath(steps: FlowSteps, sections: ReadonlyMap<string, PartSection>, inlet: ResolvedConnector,
  outlet: ResolvedConnector, unit: PartInstance, ports: readonly ResolvedConnector[]) {
  const path: PartSection[] = [];
  const seen = new Set<string>();
  let reliefCfm: number | null = null;
  let step = steps({ kind: "connector", connectorId: inlet.id });
  const stream = step[0]?.stream;
  while (step.length === 1) {
    const link = step[0];
    if (!link || link.kind === "bypass") return null;
    const to = link.to;
    if (to.kind === "connector") return to.connectorId === outlet.id ? { stream, path, reliefCfm: reliefCfm ?? 0 } : null;
    const section = sections.get(to.sectionId);
    if (!section || seen.has(section.id)) return null;
    seen.add(section.id);
    path.push(section);
    step = steps(to, stream);
    if (step.length === 2 && inlet.systemKind === "return_air" && reliefCfm === null && link.kind === "return" &&
        path.every(s => s.role === "return")) {
      const branch = step.find(l => l.to.kind === "connector" ? l.to.connectorId !== outlet.id : sections.get(l.to.sectionId)?.role === "relief");
      if (!branch) return null;
      const flow = reliefFlow(steps, sections, unit, ports, branch);
      if (flow === null) return null;
      reliefCfm = flow;
      step = step.filter(l => l !== branch);
    }
  }
  return null;
}

function closed(unit: PartInstance, port: string): boolean {
  const placed = unit.connectorDispositions?.[port];
  return placed !== undefined && placed.status !== "open_as_designed";
}

function atmosphere(c: ResolvedConnector): boolean {
  return c.openAsDesigned === true && c.endType === "mechanical.atmosphere";
}

/** An unconnected port that takes its air where it stands: outdoor air through a hood or an opening to
 * atmosphere, or return air from the rooms or the ceiling plenum, once the type or this unit says it is open. */
function opensToAir(unit: PartInstance, inlet: ResolvedConnector): boolean {
  const placed = unit.connectorDispositions?.[inlet.id];
  // Capped or left for later on this unit, whatever its type says.
  if (closed(unit, inlet.id)) return false;
  if (atmosphere(inlet)) return true;
  if (inlet.systemKind === "outside_air") return inlet.endType !== "mechanical.plenum" && intakeOf(inlet, unit.intakes) !== null;
  return inlet.systemKind === "return_air" && (placed !== undefined || (inlet.openAsDesigned === true && inlet.endType === "mechanical.plenum"));
}

/** A directed port is not by itself a source of air. It must be open by
 * design or physically reach a passive intake terminal. An upstream
 * device or a separate logical supply needs its own leaving-air state. */
function passiveAirSource(elements: Elements, unit: PartInstance, inlet: ResolvedConnector, deps?: Set<ElementId>): boolean {
  if (closed(unit, inlet.id)) return false;
  if (!unit.links?.[inlet.id]) return opensToAir(unit, inlet);
  const outdoor = inlet.systemKind === "outside_air";
  const start = partNode(unit.id, inlet.id);
  const nodes = componentBeyond(elements, unit.id, start, (n) => runNeighbours(elements, n));
  let sources = 0;
  let sourceFlow = 0;
  for (const node of nodes) {
    if (node === start) continue;
    const [id, port] = node.split("#");
    const el = id ? elements[id] : undefined;
    if (!el) return false;
    deps?.add(el.id);
    if (el.kind === "run_segment" || el.kind === "run_fitting") {
      const system = elements[el.systemId];
      if (system?.kind !== "mep_system" || system.systemKind !== inlet.systemKind) return false;
      deps?.add(system.id);
      continue;
    }
    if (el.kind !== "part") return false;
    const type = elements[el.typeId];
    deps?.add(el.typeId);
    if (type?.kind !== "part_type" || type.definition.category !== "air_terminal" || type.definition.sections?.length) return false;
    const ports = resolveConnectors(type.definition, el.values).filter((c) => c.domain === "duct");
    if (ports.length !== (outdoor ? 2 : 1) || !ports.every((c) => c.systemKind === inlet.systemKind)) return false;
    const output = ports.find((c) => c.id === port && c.flowDirection === "out" && el.links?.[c.id]);
    if (!output) return false;
    if (outdoor && !ports.some((c) => c.flowDirection === "in" && atmosphere(c) && !closed(el, c.id) && !el.links?.[c.id])) return false;
    sourceFlow += output.flow ?? 0;
    sources++;
  }
  return sources > 0 && (inlet.systemKind !== "exhaust_air" || sourceFlow === inlet.flow);
}

type AirCheck = { readonly reason: string } | Pick<UnitCoolingLoad, "supplyCfm" | "outdoorAirCfm" | "returnAirCfm" | "reliefAirCfm" | "openReturn" | "recovery">;

function checkAirPath(elements: Elements, input: UnitCoolingInput): AirCheck {
  const { unit, separateSupply } = input.served;
  if (separateSupply) return { reason: "Separate air delivery. Verify the outdoor air route, flow and supply state for each room." };
  const type = elements[unit.typeId];
  if (type?.kind !== "part_type") return { reason: "Missing unit type. Verify the outdoor air path." };
  const def = type.definition;
  const ports = resolveConnectors(def, unit.values).filter((c) => c.domain === "duct");
  const unique = (kind: string, direction: "in" | "out") => {
    const found = ports.filter((c) => c.systemKind === kind && c.flowDirection === direction);
    return found.length === 1 ? found[0] : undefined;
  };
  const oa = unique("outside_air", "in");
  const supply = unique("supply_air", "out");
  const ret = unique("return_air", "in");
  const steps = sectionFlowSteps(def.sectionLinks, true);
  const sections = new Map(def.sections?.map(s => [s.id, s]));
  const trace = (from: ResolvedConnector, to: ResolvedConnector) => airPath(steps, sections, from, to, unit, ports);
  const route = oa && supply && trace(oa, supply);
  const coil = route?.path.find((s) => s.role === "cooling_coil");
  if (!oa || !supply || !route || !coil) return { reason: "Verify the outdoor air path from intake through the cooling coil to supply." };
  const inbound = mechanicalLogicalLinks(elements).filter((l) => l.targetId === unit.id && l.kind !== "control" && l.kind !== "signal" && ports.some((c) => c.id === l.targetPort));
  for (const l of inbound) input.dependsOn?.add(l.link.id);
  if (inbound.length || !passiveAirSource(elements, unit, oa, input.dependsOn)) {
    return { reason: "Verify the outdoor air source. Upstream equipment needs a leaving temperature, humidity and flow." };
  }
  const supplyCfm = supply.flow;
  const outdoorAirCfm = oa.flow;
  if (!supplyCfm || !Number.isFinite(supplyCfm) || supplyCfm <= 0 || !outdoorAirCfm || !Number.isFinite(outdoorAirCfm) || outdoorAirCfm <= 0 || outdoorAirCfm >= supplyCfm) {
    return { reason: "Verify supply and outdoor airflows. A dedicated outdoor air unit needs its own supply state." };
  }
  const scheduled = readPartNumericParam(elements, unit, UNIT_OUTDOOR_AIR_PARAMS);
  const supplySchedule = readPartNumericParam(elements, unit, UNIT_SUPPLY_CFM_PARAMS);
  if ((scheduled !== null && scheduled !== outdoorAirCfm) || (supplySchedule !== null && supplySchedule !== supplyCfm)) {
    return { reason: "Reconcile the scheduled and connected airflows." };
  }
  // A second unit feeding a return changes its state. Never treat its
  // preconditioned air as room return or as another raw outdoor intake.
  const returnPath = ret && trace(ret, supply);
  if (ret && !unit.links?.[ret.id] && !opensToAir(unit, ret)) {
    return { reason: "Connect the return duct, or mark the return port as open if it takes air from the rooms or the ceiling plenum." };
  }
  if (!ret || !returnPath?.path.includes(coil) || returnPath.stream !== route.stream || !passiveAirSource(elements, unit, ret, input.dependsOn)) {
    return { reason: "Verify the mixed return. Check relief flow and the path to the coil. Upstream equipment needs a leaving temperature, humidity and flow." };
  }
  // Balance the mixer, not the return inlet upstream of the relief branch.
  const reliefAirCfm = returnPath.reliefCfm;
  const expected = supplyCfm - outdoorAirCfm + reliefAirCfm;
  if (reliefAirCfm > outdoorAirCfm || !ret.flow || !Number.isFinite(ret.flow) || Math.abs(ret.flow - expected) > Number.EPSILON * supplyCfm * 4) {
    return { reason: reliefAirCfm
      ? "Check the return and relief airflows. Return minus relief plus outdoor air must equal supply. Extra exhaust needs a separate makeup air check."
      : "Correct the return airflow. It must be the supply airflow minus the outdoor airflow." };
  }
  const flows = { supplyCfm, outdoorAirCfm, returnAirCfm: ret.flow, reliefAirCfm, openReturn: !unit.links?.[ret.id] };
  const wheels = route.path.filter((s) => s.role === "heat_recovery");
  if (wheels.length > 1 || returnPath.path.some((s) => s.role === "heat_recovery")) {
    return { reason: "Verify recovery before outdoor air mixes with the return." };
  }
  const wheel = wheels[0];
  if (!wheel) return { ...flows, recovery: null };
  // An effectiveness label alone does not establish a balanced second
  // stream. Both opposing paths must pass through the same exchanger.
  const exhaust = unique("exhaust_air", "out");
  const extract = unique("exhaust_air", "in");
  const opposite = extract && exhaust && trace(extract, exhaust);
  const sensible = wheel.params?.sensible_effectiveness;
  const latent = wheel.params?.latent_effectiveness;
  if (reliefAirCfm || !opposite || !opposite.path.includes(wheel) || !opposite.stream || !route.stream || opposite.stream === route.stream ||
    route.path.indexOf(wheel) > route.path.indexOf(coil) || !extract || !exhaust ||
    extract.flow !== outdoorAirCfm || exhaust.flow !== outdoorAirCfm || !atmosphere(exhaust) || closed(unit, exhaust.id) || unit.links?.[exhaust.id] ||
    !unit.links?.[extract.id] || !passiveAirSource(elements, unit, extract, input.dependsOn) ||
    typeof sensible !== "number" || typeof latent !== "number" || ![sensible, latent].every((v) => Number.isFinite(v) && v >= 0 && v <= 1)) {
    return { reason: "Verify balanced exhaust, the recovery path and both effectiveness values." };
  }
  return { ...flows, recovery: { sensible, latent } };
}

export interface ServedUnit {
  readonly separateSupply: boolean;
  readonly unit: PartInstance;
  readonly zones: readonly Zone[];
  /** Every room on the unit, wherever it is: a unit's load does not stop at a level or a zone. Sub-rooms stand for a split room. */
  readonly spaceIds: readonly ElementId[];
}

/** The units serving any of the given rooms through a thermal or ventilation zone, in mark order. */
export function unitsServingSpaces(elements: Elements, spaceIds: ReadonlySet<string>): readonly ServedUnit[] {
  const leavesOf = leafSpaceIndex(elements);
  const rooms = (z: Zone): ElementId[] => spacesOfZone(elements, z.id).flatMap((s) => leavesOf(s.id));
  const byUnit = new Map<ElementId, { zones: Zone[]; rooms: Set<ElementId> }>();
  const owners = new Map<ElementId, Set<ElementId>>();
  for (const z of elementsOfKind(elements, "zone")) {
    if (!z.servedBy || !THERMAL_ZONE_PURPOSES.has(z.purpose)) continue;
    const entry = byUnit.get(z.servedBy) ?? { zones: [] as Zone[], rooms: new Set<ElementId>() };
    byUnit.set(z.servedBy, entry);
    entry.zones.push(z);
    for (const id of rooms(z)) {
      entry.rooms.add(id);
      const assigned = owners.get(id) ?? new Set<ElementId>();
      assigned.add(z.servedBy);
      owners.set(id, assigned);
    }
  }
  return [...byUnit]
    .flatMap(([id, entry]): ServedUnit[] => {
      const unit = elements[id];
      const ids = [...entry.rooms].sort();
      if (unit?.kind !== "part" || !ids.some((r) => spaceIds.has(r))) return [];
      const separateSupply = !entry.zones.some((z) => z.purpose === "thermal") || ids.some((r) => (owners.get(r)?.size ?? 0) > 1);
      return [{ unit, zones: entry.zones, spaceIds: ids, separateSupply }];
    })
    .sort((a, b) => COLLATOR.compare(a.unit.mark || a.unit.id, b.unit.mark || b.unit.id) || (a.unit.id < b.unit.id ? -1 : 1));
}

export interface UnitCoolingLoad {
  readonly peak: UnitCoolingPeak;
  /** Each room's own peak added up. Never the unit's load: the rooms peak at different hours. */
  readonly sumOfRoomPeaksW: number;
  readonly supplyCfm: number;
  /** Flow through the demonstrated outdoor path, distinct from a minimum ventilation requirement. */
  readonly outdoorAirCfm: number;
  /** Air entering the unit before relief. Only the remainder reaches the mixer. */
  readonly returnAirCfm: number;
  readonly reliefAirCfm: number;
  /** An open return assumes room conditions and omits plenum heat pickup. */
  readonly openReturn: boolean;
  readonly fanPressureRisePa: number;
  readonly fanTotalEfficiency: number;
  /** At least one fan input was assumed. */
  readonly fanAssumed: boolean;
  readonly recovery: { readonly sensible: number; readonly latent: number } | null;
  /** Nameplate reference only. Net ratings exclude fan heat and nominal tons do not establish available capacity. */
  readonly ratedW: number | null;
  readonly ratedFrom: "net_rating" | "nominal_tons" | null;
}

export interface EnteredRoomLoad {
  readonly sensibleW: number;
  readonly latentW: number;
  readonly only: boolean;
}

export interface UnitCoolingInput {
  readonly served: ServedUnit;
  /** The rooms' worked design-day loads. */
  readonly spaces: readonly AnalyticalSpaceLoadResult[];
  /** Loads someone entered for a room, W; `only` when the room has no worked load saved. */
  readonly enteredLoads?: ReadonlyMap<string, EnteredRoomLoad>;
  /** Ventilation requirements are reported separately. They do not establish flow through the coil. */
  readonly multiZone: MultiZoneVentilationResult | null;
  readonly dependsOn?: Set<ElementId>;
}

/** The ASHRAE 62.1 system check for a unit, or null when it serves no zone. */
export function unitVentilation(elements: Elements, served: ServedUnit, zoneAirflowsCfm: Readonly<Record<string, number>>): MultiZoneVentilationResult | null {
  if (served.zones.length === 0) return null;
  return evaluateMultiZoneSystemFromModel(elements, served.unit.id, {
    standard: "ashrae_62_1",
    method: "appendix_a",
    ...(Object.keys(zoneAirflowsCfm).length > 0 ? { zoneAirflows: zoneAirflowsCfm } : {}),
  });
}

export type UnitCoolingCheck =
  | { readonly load: UnitCoolingLoad; readonly reason: null; readonly roomPeak: UnitCoolingPeak }
  | { readonly load: null; readonly reason: string; readonly roomPeak: UnitCoolingPeak | null };

/** Keep the rooms' coincident demand separate when the coil path is unknown. */
export function evaluateUnitCoolingLoad(elements: Elements, input: UnitCoolingInput): UnitCoolingCheck {
  const { unit, spaceIds } = input.served;
  const mine = new Set<string>(spaceIds);
  const rooms = input.spaces.filter((s) => mine.has(s.spaceId));
  const hourlyRooms = rooms.map((r) => {
    const enteredLoad = input.enteredLoads?.get(r.spaceId);
    return { supplyAirflowM3PerS: r.supplyAirflowM3PerS, coolingHours: r.coolingHours, ...(enteredLoad ? { enteredLoad, enteredOnly: enteredLoad.only } : {}) };
  });
  const roomPeak = rooms.length === mine.size && new Set(rooms.map((r) => r.spaceId)).size === mine.size
    ? unitCoolingPeak({ rooms: hourlyRooms, outdoorAirM3PerS: 0, fanHeatW: 0 }) : null;
  if (!roomPeak) return { load: null, reason: "Evaluate every served room at the same design days and hours.", roomPeak };
  const air = checkAirPath(elements, input);
  if ("reason" in air) return { load: null, reason: air.reason, roomPeak };
  const { supplyCfm, outdoorAirCfm, recovery } = air;
  const site = siteOf({ elements });
  const barometricPressurePa = siteBarometricPressurePa(site);
  const days = new Map(site.designConditions?.map((d) => [d.id, d]));
  for (const id of new Set(hourlyRooms[0]?.coolingHours?.map(h => h.conditionId))) {
    const d = days.get(id);
    if (!d || d.season !== "summer" || !designAirState(d, barometricPressurePa)) {
      return { load: null, reason: "Specify outdoor temperature and humidity for every cooling design day.", roomPeak };
    }
  }
  const pressure = unitOrSectionNumber(elements, unit, "fan", FAN_PRESSURE_PARAMS);
  const efficiency = unitOrSectionNumber(elements, unit, "fan", FAN_EFFICIENCY_PARAMS);
  const fanPressureRisePa = pressure !== null && pressure > 0 ? pressure : DEFAULT_SUPPLY_FAN.pressureRisePa;
  const fanTotalEfficiency = efficiency !== null && efficiency > 0 && efficiency <= 1 ? efficiency : DEFAULT_SUPPLY_FAN.totalEfficiency;
  const fanHeatW = supplyFanHeatW(convert(supplyCfm, "cfm", "m3/s"), fanPressureRisePa, fanTotalEfficiency);
  const peak = unitCoolingPeak({
    rooms: hourlyRooms,
    outdoorAirM3PerS: convert(outdoorAirCfm, "cfm", "m3/s"),
    fanHeatW,
    ...(recovery ? { recovery } : {}),
  });
  if (!peak) return { load: null, reason: "Verify room airflow and outdoor air states.", roomPeak };
  const net = readPartNumericParam(elements, unit, UNIT_NET_CAPACITY_BTUH_PARAMS);
  const tons = readPartNumericParam(elements, unit, UNIT_RATED_TONS_PARAMS);
  const load: UnitCoolingLoad = {
    peak,
    sumOfRoomPeaksW: rooms.reduce((sum, r) => {
      const entered = input.enteredLoads?.get(r.spaceId);
      return sum + (entered ? entered.sensibleW + entered.latentW : 0) + (entered?.only ? 0 : (r.coolingTotalW ?? 0));
    }, 0),
    supplyCfm,
    outdoorAirCfm,
    returnAirCfm: air.returnAirCfm,
    reliefAirCfm: air.reliefAirCfm,
    openReturn: air.openReturn,
    fanPressureRisePa,
    fanTotalEfficiency,
    fanAssumed: fanPressureRisePa !== pressure || fanTotalEfficiency !== efficiency,
    recovery,
    ratedW: net !== null && net > 0 ? convert(net, "Btu/h", "W") : tons !== null && tons > 0 ? convert(tons, "ton_r", "W") : null,
    ratedFrom: net !== null && net > 0 ? "net_rating" : tons !== null && tons > 0 ? "nominal_tons" : null,
  };
  return { load, reason: null, roomPeak };
}

export function unitCoolingLoad(elements: Elements, input: UnitCoolingInput): UnitCoolingLoad | null {
  return evaluateUnitCoolingLoad(elements, input).load;
}
