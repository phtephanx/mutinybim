// SPDX-License-Identifier: Apache-2.0
import {
  componentBeyond,
  declaredConnectorDemand,
  elementsOfKind,
  linkDesign,
  loadPointLoad,
  paramValue,
  partNode,
  resolveConnectors,
  type BimElement,
  type CouplingCarry,
  type ElementId,
  type NetworkCouplingDef,
  type PartConnector,
  type PartInstance,
  type PartSection,
  type PartTypeDefinition,
  type ServiceLink,
  type UnitSystem,
} from "@permitzip/bim-kernel";
import { airflowText, airLinkFlow, isReturnAirStream, type LinkFlow } from "./air-link-flow";

/**
 * Cross-network equipment couplings for the Mechanical add-on
 * (`NETWORK_COUPLING_POINT`):
 *
 * 1. `AIR_HYDRONIC_COUPLING`: couples air-handling equipment (AHUs, RTUs,
 *    FCUs, DOAS, VAV reheat coils, unit heaters) between their air-side duct
 *    networks and their hydronic / refrigerant coil piping.
 * 2. `HYDRONIC_PLANT_COUPLING`: couples hydronic loops across chillers,
 *    boilers, heat exchangers, cooling towers, pumps, and buffer tanks
 *    (primary ↔ secondary, condenser ↔ evaporator, supply ↔ return).
 * 3. `AIR_RECOVERY_COUPLING`: couples distinct air streams across energy /
 *    heat recovery ventilators (ERV/HRV) and multi-stream air handlers.
 *
 * Every predicate is driven generically by connector declarations, internal
 * `sections` / `sectionLinks`, and explicit parameter metadata — never by
 * hardcoding family names.
 */

type Elements = Readonly<Record<string, BimElement>>;
type Node = string;

export const HYDRONIC_SUPPLY_KINDS: ReadonlySet<string> = new Set([
  "chilled_water_supply",
  "heating_water_supply",
  "hydronic_supply",
]);

export const HYDRONIC_RETURN_KINDS: ReadonlySet<string> = new Set([
  "chilled_water_return",
  "heating_water_return",
  "hydronic_return",
]);

export const HYDRONIC_LOOP_KINDS: ReadonlySet<string> = new Set([
  ...HYDRONIC_SUPPLY_KINDS,
  ...HYDRONIC_RETURN_KINDS,
]);

export const THERMAL_PIPE_KINDS: ReadonlySet<string> = new Set([
  ...HYDRONIC_LOOP_KINDS,
  "refrigerant",
]);

/**
 * Pipe kinds drawn on hydronic / HVAC system schematics: closed hydronic loops and refrigerant.
 * Condensate drains are open gravity piping and belong on plumbing riser diagrams, not here.
 */
export const SCHEMATIC_LOOP_KINDS: ReadonlySet<string> = new Set([...HYDRONIC_LOOP_KINDS, "refrigerant"]);

/** Part categories that never appear on a mechanical system schematic (plumbing, power, lighting). */
const NON_SCHEMATIC_CATEGORIES: ReadonlySet<string> = new Set([
  "plumbing_fixture",
  "electrical_equipment",
  "electrical_device",
  "lighting_fixture",
]);

export function isSchematicLoopKind(kind: string | null | undefined): boolean {
  return typeof kind === "string" && SCHEMATIC_LOOP_KINDS.has(kind);
}

/** Whether a part of this category may be drawn on a mechanical system schematic at all. */
export function isSchematicCategory(category: string | null | undefined): boolean {
  return typeof category !== "string" || !NON_SCHEMATIC_CATEGORIES.has(category);
}

export const AIR_SYSTEM_KINDS: ReadonlySet<string> = new Set([
  "supply_air",
  "return_air",
  "exhaust_air",
  "outside_air",
  "relief_air",
  "transfer_air",
  "mechanical.transfer_air",
]);

const HYDRONIC_PAIRS: Readonly<Record<string, string>> = {
  chilled_water_supply: "chilled_water_return",
  chilled_water_return: "chilled_water_supply",
  heating_water_supply: "heating_water_return",
  heating_water_return: "heating_water_supply",
  hydronic_supply: "hydronic_return",
  hydronic_return: "hydronic_supply",
};

const COOLING_KINDS: ReadonlySet<string> = new Set(["chilled_water_supply", "chilled_water_return"]);
const HEATING_KINDS: ReadonlySet<string> = new Set(["heating_water_supply", "heating_water_return"]);
const AIR_RECOVERY_SECTION_ROLES: ReadonlySet<string> = new Set(["heat_recovery", "mixing_box", "powered_exhaust", "relief"]);

export function isHydronicSupplyKind(kind: string | null | undefined): boolean {
  return typeof kind === "string" && HYDRONIC_SUPPLY_KINDS.has(kind);
}

export function isHydronicReturnKind(kind: string | null | undefined): boolean {
  return typeof kind === "string" && HYDRONIC_RETURN_KINDS.has(kind);
}

export function isHydronicSystemKind(kind: string | null | undefined): boolean {
  return typeof kind === "string" && HYDRONIC_LOOP_KINDS.has(kind);
}

export function isThermalPipeKind(kind: string | null | undefined): boolean {
  return typeof kind === "string" && THERMAL_PIPE_KINDS.has(kind);
}

export function isAirSystemKind(kind: string | null | undefined): boolean {
  return typeof kind === "string" && AIR_SYSTEM_KINDS.has(kind);
}

export function pairedHydronicSystemKind(kind: string): string | null {
  return HYDRONIC_PAIRS[kind] ?? null;
}

function partDefOf(elements: Elements, part: PartInstance): PartTypeDefinition | null {
  const type = elements[part.typeId];
  return type?.kind === "part_type" ? type.definition : null;
}

function connectorDefOf(def: PartTypeDefinition, connectorId: string): PartConnector | null {
  return def.connectors.find((c) => c.id === connectorId) ?? null;
}

function explicitCouplingMetadata(def: PartTypeDefinition, part: PartInstance): boolean | null {
  const raw = paramValue(def, part.values, "network_coupling");
  if (raw === false || (typeof raw === "string" && /^(none|false|off)$/i.test(raw.trim()))) return false;
  if (raw === true || (typeof raw === "string" && raw.trim().length > 0)) return true;
  for (const key of ["coupling_role", "couples_systems"]) {
    const v = paramValue(def, part.values, key);
    if (typeof v === "string" && v.trim().length > 0 && !/^(none|false|off)$/i.test(v.trim())) return true;
  }
  return null;
}

function hasThermalSectionLink(def: PartTypeDefinition): boolean {
  return (def.sectionLinks ?? []).some((link) => link.kind === "thermal_coupling");
}

function positiveNum(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}

function readSectionNumeric(sections: readonly PartSection[] | undefined, roles: ReadonlySet<string>, keys: readonly string[]): number | null {
  if (!sections) return null;
  for (const sec of sections) {
    if (!roles.has(sec.role) || !sec.params) continue;
    for (const k of keys) {
      const n = positiveNum(sec.params[k]);
      if (n !== null) return n;
    }
  }
  return null;
}

/**
 * Derive design hydronic GPM for an air-handling coil connector from:
 * 1. Explicit resolved connector `flow` (GPM),
 * 2. Matching internal coil section parameters (`gpm`, `cooling_gpm`, `heating_gpm`, `cooling_tons`, `btuh`),
 * 3. Equipment-level thermal parameters using `GPM = Btuh / (500 * deltaT)` (10°F CHW, 20°F HW default).
 */
export function coilConnectorGpm(
  elements: Elements,
  part: PartInstance,
  connectorId: string,
  systemKind: string | null,
): number {
  const def = partDefOf(elements, part);
  if (!def) return 0;

  const resolved = resolveConnectors(def, part.values).find((c) => c.id === connectorId);
  if (resolved?.flow !== undefined && resolved.flow > 0) return resolved.flow;

  const kind = systemKind ?? resolved?.systemKind ?? null;
  const isCooling = kind !== null && COOLING_KINDS.has(kind);
  const isHeating = kind !== null && HEATING_KINDS.has(kind);

  const coilRoles = isCooling
    ? new Set(["cooling_coil", "evaporator"])
    : isHeating
      ? new Set(["heating_coil", "reheat", "preheat"])
      : new Set(["cooling_coil", "heating_coil", "reheat", "preheat", "heat_exchanger"]);

  // 1. Section-level explicit GPM
  const secGpm = readSectionNumeric(
    def.sections,
    coilRoles,
    isCooling ? ["cooling_gpm", "gpm", "flow_gpm"] : isHeating ? ["heating_gpm", "gpm", "flow_gpm"] : ["gpm", "flow_gpm", "cooling_gpm", "heating_gpm"],
  );
  if (secGpm !== null) return Math.round(secGpm * 100) / 100;

  // 2. Part-level explicit GPM
  const partGpmKeys = isCooling
    ? ["cooling_gpm", "chw_gpm", "gpm"]
    : isHeating
      ? ["heating_gpm", "hw_gpm", "gpm"]
      : ["gpm", "hydronic_gpm", "cooling_gpm", "heating_gpm"];
  for (const k of partGpmKeys) {
    const v = positiveNum(paramValue(def, part.values, k));
    if (v !== null) return Math.round(v * 100) / 100;
  }

  // 3. Derive GPM from thermal capacity (Btuh or tons) and design ΔT (°F)
  const defaultDeltaT = isHeating ? 20 : 10;
  const deltaT =
    readSectionNumeric(def.sections, coilRoles, ["delta_t_f", "delta_t"]) ??
    positiveNum(paramValue(def, part.values, "delta_t_f")) ??
    defaultDeltaT;

  if (isCooling || !isHeating) {
    const secTons = readSectionNumeric(def.sections, coilRoles, ["cooling_tons", "tons"]);
    const tons = secTons ?? positiveNum(paramValue(def, part.values, "cooling_tons"));
    if (tons !== null) return Math.round(((tons * 12_000) / (500 * deltaT)) * 100) / 100;

    const secCoolBtuh = readSectionNumeric(def.sections, coilRoles, ["cooling_btuh", "capacity_btuh", "btuh"]);
    const coolBtuh = secCoolBtuh ?? positiveNum(paramValue(def, part.values, "cooling_btuh"));
    if (coolBtuh !== null) return Math.round((coolBtuh / (500 * deltaT)) * 100) / 100;
  }

  if (isHeating || !isCooling) {
    const secHeatBtuh = readSectionNumeric(def.sections, coilRoles, ["heating_btuh", "capacity_btuh", "btuh"]);
    const heatBtuh = secHeatBtuh ?? positiveNum(paramValue(def, part.values, "heating_btuh"));
    if (heatBtuh !== null) return Math.round((heatBtuh / (500 * deltaT)) * 100) / 100;
  }

  return 0;
}

// ------------------------------------------------------------------ 1. Air ↔ Hydronic coupling

const OBVIOUS_INPUT_PORT_RE = /^(in|inlet|primary|input|supply_in|return_in)$/i;

function looksLikeInputPort(c: PartConnector): boolean {
  const idLower = c.id.toLowerCase();
  return OBVIOUS_INPUT_PORT_RE.test(c.id) || idLower.endsWith("_in") || idLower.endsWith("_inlet");
}

function hasIncomingSupplyAir(def: PartTypeDefinition): boolean {
  const hasOutlet = def.connectors.some(
    (x) => x.domain === "duct" && x.systemKind === "supply_air" && (x.id === "outlet" || x.flowDirection === "out"),
  );
  return def.connectors.some(
    (x) =>
      x.domain === "duct" &&
      x.systemKind === "supply_air" &&
      (x.flowDirection === "in" || (x.id === "inlet" && hasOutlet)),
  );
}

export function isAirHydronicCoupler(elements: Elements, part: PartInstance): boolean {
  const def = partDefOf(elements, part);
  if (!def) return false;
  if (explicitCouplingMetadata(def, part) === false) return false;
  const hasAir = def.connectors.some((c) => c.domain === "duct" && isAirSystemKind(c.systemKind));
  const hasThermalPipe = def.connectors.some((c) => c.domain === "pipe" && isThermalPipeKind(c.systemKind));
  return hasAir && hasThermalPipe;
}

export function isAirHydronicOutlet(elements: Elements, part: PartInstance, connectorId: string): boolean {
  if (!isAirHydronicCoupler(elements, part)) return false;
  const def = partDefOf(elements, part);
  if (!def) return false;
  const c = connectorDefOf(def, connectorId);
  if (!c || c.domain !== "duct") return false;
  if (c.systemKind === "supply_air") {
    if (hasIncomingSupplyAir(def)) return false;
    return c.flowDirection === "out" || (c.flowDirection === undefined && !looksLikeInputPort(c));
  }
  return c.flowDirection === "out";
}

/**
 * A sectionless legacy water-reheat coil with exactly one directed supply
 * inlet and one directed supply outlet is a single air path. Do not infer a
 * path where the part carries authored internal topology, roles, or air demand.
 */
function isLegacySingleStreamReheat(elements: Elements, part: PartInstance, def: PartTypeDefinition): boolean {
  if (def.sections?.length || def.sectionLinks !== undefined) return false;
  const hasWaterInlet = def.connectors.some((c) =>
    c.domain === "pipe" && c.systemKind === "heating_water_supply" &&
    c.flowDirection === "in" && c.role !== "source",
  );
  if (!hasWaterInlet) return false;
  const air = def.connectors.filter((c) => c.domain === "duct");
  return air.length === 2 &&
    air.every((c) => c.systemKind === "supply_air" && c.role === undefined && c.flow === undefined) &&
    air.some((c) => c.flowDirection === "in") &&
    air.some((c) => c.flowDirection === "out") &&
    air.every((c) => declaredConnectorDemand(elements, part, c.id) === null);
}

export function airHydronicRoleFor(
  elements: Elements,
  part: PartInstance,
  connectorId: string,
): "source" | "load" | "passthrough" | null {
  if (!isAirHydronicCoupler(elements, part)) return null;
  const def = partDefOf(elements, part);
  if (!def) return null;
  const c = connectorDefOf(def, connectorId);
  if (!c) return null;
  if (c.domain === "pipe" && THERMAL_PIPE_KINDS.has(c.systemKind)) return "load";
  if (c.domain === "duct" && c.systemKind === "supply_air") {
    if (isLegacySingleStreamReheat(elements, part, def)) return "passthrough";
    if (hasIncomingSupplyAir(def)) return null;
    if (c.flowDirection === "out" || (c.flowDirection === undefined && !looksLikeInputPort(c))) {
      return "source";
    }
    return null;
  }
  return null;
}

/**
 * Find the hydronic supply source node (`flowDirection === "out"`) in `tree.order`
 * other than `root`, used when an inlet coupler's id sorted alphabetically before
 * its supply plant equipment and was picked as the walk's root.
 */
function findSupplyOutletInTree(elements: Elements, order: readonly Node[], excludeNode: Node): Node | null {
  for (const m of order) {
    if (m === excludeNode) continue;
    const hash = m.indexOf("#");
    if (hash < 0) continue;
    const p = elements[m.slice(0, hash)];
    if (p?.kind !== "part") continue;
    const def = partDefOf(elements, p);
    const c = def ? connectorDefOf(def, m.slice(hash + 1)) : null;
    if (c && c.domain === "pipe" && c.flowDirection === "out") return m;
  }
  return null;
}

function carryAirHydronicLoads({ elements, tree, systemKind, neighbours, own, alsoRead }: CouplingCarry): void {
  if (!isHydronicSystemKind(systemKind)) return;
  const root = tree.order[0];
  const attachedParts = new Set<string>();
  for (const n of tree.order) {
    const el = elements[n];
    if (el?.kind === "load_point" && el.attachedPartId) attachedParts.add(el.attachedPartId);
  }
  const seenRead = new Set<string>(alsoRead);
  const trackRead = (id: string) => {
    if (!seenRead.has(id)) {
      seenRead.add(id);
      alsoRead.push(id);
    }
  };

  for (const n of tree.order) {
    const hash = n.indexOf("#");
    if (hash < 0) continue;
    const partId = n.slice(0, hash);
    const connId = n.slice(hash + 1);
    const part = elements[partId];
    if (part?.kind !== "part" || attachedParts.has(partId) || !isAirHydronicCoupler(elements, part)) continue;

    const def = partDefOf(elements, part);
    if (!def) continue;
    const conn = connectorDefOf(def, connId);
    if (!conn || conn.domain !== "pipe" || !isHydronicSystemKind(conn.systemKind)) continue;
    // Only carry load onto an inlet/coil port (never onto a plant supply outlet)
    if (conn.flowDirection === "out" && isHydronicSupplyKind(conn.systemKind)) continue;

    const targetNode = n === root ? findSupplyOutletInTree(elements, tree.order, n) : n;
    if (!targetNode || (own.get(targetNode) ?? 0) > 0) continue;

    const gpm = coilConnectorGpm(elements, part, connId, systemKind);
    if (gpm > 0) {
      own.set(targetNode, (own.get(targetNode) ?? 0) + gpm);
      trackRead(part.id);
      trackRead(part.typeId);
    }
    // Track coupled air-side elements for staleness invalidation
    for (const c of def.connectors) {
      if (c.domain !== "duct" || !part.links?.[c.id]) continue;
      for (const m of componentBeyond(elements, partId, partNode(partId, c.id), neighbours)) {
        const mid = m.includes("#") ? m.slice(0, m.indexOf("#")) : m;
        if (elements[mid]) trackRead(mid);
      }
    }
  }
}

export const AIR_HYDRONIC_COUPLING: NetworkCouplingDef = {
  id: "mechanical.air_hydronic_coil",
  couples: isAirHydronicCoupler,
  isOutlet: isAirHydronicOutlet,
  roleFor: airHydronicRoleFor,
  carry: carryAirHydronicLoads,
};

// ------------------------------------------------------------------ 2. Hydronic ↔ Hydronic plant coupling

export function isHydronicPlantCoupler(elements: Elements, part: PartInstance): boolean {
  const def = partDefOf(elements, part);
  if (!def) return false;
  const explicit = explicitCouplingMetadata(def, part);
  if (explicit === false) return false;

  const pipeConns = def.connectors.filter((c) => c.domain === "pipe" && isThermalPipeKind(c.systemKind));
  if (pipeConns.length < 2) return false;

  const distinctSystems = new Set(pipeConns.map((c) => c.systemKind));
  if (distinctSystems.size >= 2) return true;

  // Same systemKind with explicit thermal coupling or primary/secondary ports (e.g. HX on hydronic_supply)
  if (hasThermalSectionLink(def)) return true;
  if (explicit === true) return true;
  return false;
}

export function isHydronicPlantOutlet(elements: Elements, part: PartInstance, connectorId: string): boolean {
  if (!isHydronicPlantCoupler(elements, part)) return false;
  if (isAirHydronicCoupler(elements, part)) return false;
  const def = partDefOf(elements, part);
  if (!def) return false;
  const c = connectorDefOf(def, connectorId);
  if (!c || c.domain !== "pipe") return false;
  return c.flowDirection === "out" && (isHydronicSupplyKind(c.systemKind) || c.systemKind === "refrigerant");
}

export function hydronicPlantRoleFor(
  elements: Elements,
  part: PartInstance,
  connectorId: string,
): "source" | "load" | "passthrough" | null {
  if (!isHydronicPlantCoupler(elements, part)) return null;
  if (isAirHydronicCoupler(elements, part)) return null;
  const def = partDefOf(elements, part);
  if (!def) return null;
  const c = connectorDefOf(def, connectorId);
  if (!c || c.domain !== "pipe") return null;
  if (isHydronicReturnKind(c.systemKind)) return null;
  if (c.flowDirection === "out" && (isHydronicSupplyKind(c.systemKind) || c.systemKind === "refrigerant")) {
    return "source";
  }
  const isCondenserOrPrimarySupply =
    isHydronicSupplyKind(c.systemKind) ||
    c.systemKind === "refrigerant" ||
    /condenser|primary|process/i.test(c.systemKind) ||
    /condenser|primary/i.test(c.id);
  if (isCondenserOrPrimarySupply && (c.flowDirection === "in" || (c.flowDirection === undefined && looksLikeInputPort(c)))) {
    return "load";
  }
  return null;
}

function sumComponentHydronicGpm(
  elements: Elements,
  partId: string,
  outletNode: Node,
  outletSystemKind: string,
  neighbours: (n: Node) => readonly Node[],
  trackRead: (id: string) => void,
): number {
  const beyond = componentBeyond(elements, partId, outletNode, neighbours);
  let total = 0;
  const attachedParts = new Set<string>();
  for (const m of beyond) {
    const el = elements[m];
    if (el?.kind !== "load_point") continue;
    trackRead(el.id);
    total += loadPointLoad(elements, el);
    if (el.attachedPartId) attachedParts.add(el.attachedPartId);
  }
  for (const m of beyond) {
    const hash = m.indexOf("#");
    if (hash < 0) continue;
    const pId = m.slice(0, hash);
    if (pId === partId || attachedParts.has(pId)) continue;
    const p = elements[pId];
    if (p?.kind !== "part") continue;
    const cId = m.slice(hash + 1);
    const pDef = partDefOf(elements, p);
    if (!pDef) continue;
    const cDef = connectorDefOf(pDef, cId);
    if (!cDef || cDef.domain !== "pipe" || cDef.flowDirection === "out") continue;
    trackRead(p.id);
    trackRead(p.typeId);
    if (isAirHydronicCoupler(elements, p)) {
      total += coilConnectorGpm(elements, p, cId, outletSystemKind);
    } else {
      const resolved = resolveConnectors(pDef, p.values).find((x) => x.id === cId);
      if (resolved?.flow !== undefined && resolved.flow > 0) total += resolved.flow;
    }
  }
  return Math.round(total * 100) / 100;
}

function carryHydronicPlantLoads({ elements, tree, systemKind, neighbours, own, alsoRead }: CouplingCarry): void {
  if (!isHydronicSystemKind(systemKind)) return;
  const root = tree.order[0];
  const seenRead = new Set<string>(alsoRead);
  const trackRead = (id: string) => {
    if (!seenRead.has(id)) {
      seenRead.add(id);
      alsoRead.push(id);
    }
  };

  for (const n of tree.order) {
    const hash = n.indexOf("#");
    if (hash < 0) continue;
    const partId = n.slice(0, hash);
    const connId = n.slice(hash + 1);
    const part = elements[partId];
    if (part?.kind !== "part" || isAirHydronicCoupler(elements, part) || !isHydronicPlantCoupler(elements, part)) continue;

    const def = partDefOf(elements, part);
    if (!def) continue;
    const conn = connectorDefOf(def, connId);
    if (!conn || conn.domain !== "pipe" || conn.flowDirection === "out") continue;

    // Find coupled hydronic supply outlets on a DIFFERENT system (e.g. HX secondary or chiller evaporator)
    const outlets = def.connectors.filter(
      (c) =>
        c.id !== connId &&
        c.domain === "pipe" &&
        c.flowDirection === "out" &&
        isHydronicSupplyKind(c.systemKind) &&
        c.systemKind !== conn.systemKind &&
        Boolean(part.links?.[c.id]),
    );
    if (outlets.length === 0) continue;

    const targetNode = n === root ? findSupplyOutletInTree(elements, tree.order, n) : n;
    if (!targetNode || (own.get(targetNode) ?? 0) > 0) continue;

    let carried = 0;
    for (const outConn of outlets) {
      carried += sumComponentHydronicGpm(
        elements,
        partId,
        partNode(partId, outConn.id),
        outConn.systemKind,
        neighbours,
        trackRead,
      );
    }
    if (carried <= 0) {
      // Fallback to inlet connector rated design flow if secondary loads aren't routed yet
      const resolvedIn = resolveConnectors(def, part.values).find((x) => x.id === connId);
      if (resolvedIn?.flow !== undefined && resolvedIn.flow > 0) carried = resolvedIn.flow;
    }
    if (carried > 0) {
      own.set(targetNode, (own.get(targetNode) ?? 0) + Math.round(carried * 100) / 100);
      trackRead(part.id);
      trackRead(part.typeId);
    }
  }
}

export const HYDRONIC_PLANT_COUPLING: NetworkCouplingDef = {
  id: "mechanical.hydronic_plant",
  couples: isHydronicPlantCoupler,
  isOutlet: isHydronicPlantOutlet,
  roleFor: hydronicPlantRoleFor,
  carry: carryHydronicPlantLoads,
};

// ------------------------------------------------------------------ 3. Air ↔ Air heat recovery / cascade coupling

export function isAirRecoveryCoupler(elements: Elements, part: PartInstance): boolean {
  const def = partDefOf(elements, part);
  if (!def) return false;
  const explicit = explicitCouplingMetadata(def, part);
  if (explicit === false) return false;

  const airSystems = new Set(
    def.connectors.filter((c) => c.domain === "duct" && isAirSystemKind(c.systemKind)).map((c) => c.systemKind),
  );
  if (airSystems.size < 2) return false;

  if (explicit === true || hasThermalSectionLink(def)) return true;
  return (def.sections ?? []).some((s) => AIR_RECOVERY_SECTION_ROLES.has(s.role));
}

export function isAirRecoveryOutlet(elements: Elements, part: PartInstance, connectorId: string): boolean {
  if (!isAirRecoveryCoupler(elements, part)) return false;
  const def = partDefOf(elements, part);
  if (!def) return false;
  const c = connectorDefOf(def, connectorId);
  return c !== null && c.domain === "duct" && c.flowDirection === "out";
}

export function airRecoveryRoleFor(
  elements: Elements,
  part: PartInstance,
  connectorId: string,
): "source" | "load" | "passthrough" | null {
  if (!isAirRecoveryCoupler(elements, part)) return null;
  const def = partDefOf(elements, part);
  if (!def) return null;
  const c = connectorDefOf(def, connectorId);
  if (!c || c.domain !== "duct") return null;
  if (c.systemKind === "return_air" || c.systemKind === "exhaust_air" || c.systemKind === "relief_air") {
    return null;
  }
  if (c.systemKind === "supply_air") {
    if (hasIncomingSupplyAir(def)) return null;
    if (c.flowDirection === "out" || (c.flowDirection === undefined && !looksLikeInputPort(c))) {
      return "source";
    }
    return null;
  }
  if (c.systemKind === "outside_air") {
    if (c.flowDirection === "out") return "source";
    const hasPairedDischarge = def.connectors.some(
      (x) =>
        x.domain === "duct" &&
        ((x.systemKind === "outside_air" && x.flowDirection === "out") ||
          (x.systemKind === "supply_air" && (x.flowDirection === "out" || (x.flowDirection === undefined && !looksLikeInputPort(x))))),
    );
    if (c.flowDirection === "in" && hasPairedDischarge) return "load";
    return null;
  }
  return null;
}

export const AIR_RECOVERY_COUPLING: NetworkCouplingDef = {
  id: "mechanical.air_recovery",
  couples: isAirRecoveryCoupler,
  isOutlet: isAirRecoveryOutlet,
  roleFor: airRecoveryRoleFor,
};

/** All mechanical network couplings contributed on `NETWORK_COUPLING_POINT`. */
export const MECHANICAL_NETWORK_COUPLINGS: readonly NetworkCouplingDef[] = [
  AIR_HYDRONIC_COUPLING,
  HYDRONIC_PLANT_COUPLING,
  AIR_RECOVERY_COUPLING,
];

// ------------------------------------------------------------------ Shared schematic link & coupling discovery

export type MechanicalLinkKind = "flow" | "return" | "bypass" | "control" | "signal";

export interface MechanicalLinkDesign {
  readonly kind?: MechanicalLinkKind;
  readonly service?: string;
  readonly label?: string;
  readonly pipeSize?: string;
  readonly ductSize?: string;
  readonly flowGpm?: number;
  readonly gpm?: number;
  readonly flowCfm?: number;
  readonly cfm?: number;
  readonly dashed?: boolean;
}

export interface MechanicalLogicalLink {
  readonly link: ServiceLink;
  readonly sourceId: ElementId;
  readonly sourcePort: string;
  readonly targetId: ElementId;
  readonly targetPort: string;
  readonly kind: MechanicalLinkKind;
  readonly service: string;
  readonly label: string;
  readonly load: string;
  readonly dashed: boolean;
  /** Which way it runs. `sourceId` and `targetId` stay the link's own ends: what serves, and what is served. */
  readonly flow: LinkFlow;
}

function asMechanicalLinkDesign(raw: unknown): MechanicalLinkDesign {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  return raw as MechanicalLinkDesign;
}

function isLinkKind(v: unknown): v is MechanicalLinkKind {
  return v === "flow" || v === "return" || v === "bypass" || v === "control" || v === "signal";
}

function inferConnectorService(elements: Elements, elementId: ElementId, portId: string): string | null {
  const el = elements[elementId];
  if (el?.kind !== "part") return null;
  const def = partDefOf(elements, el);
  if (!def) return null;
  return def.connectors.find((c) => c.id === portId)?.systemKind ?? null;
}

/**
 * The adapter of a control link fed from an air source (a rooftop unit's own controller to a space sensor or an
 * exhaust fan). `mechanical` from an air source is an airflow link, whose members need a duct connector; a signal
 * needs none. Its design is stored under `mechanical`, like every other mechanical link's.
 */
export const CONTROLS_LINK_ADAPTER = "controls";

/**
 * Extract mechanical logical & control links (`ServiceLink` with
 * `adapter === "mechanical"`, `adapter === "controls"` or `trade === "mechanical"`),
 * sorted deterministically by link id and member index.
 */
export function mechanicalLogicalLinks(elements: Elements, units: UnitSystem = "imperial"): readonly MechanicalLogicalLink[] {
  const links = elementsOfKind(elements, "service_link")
    .filter((l) => l.adapter === "mechanical" || l.adapter === CONTROLS_LINK_ADAPTER || (l.adapter === undefined && l.trade === "mechanical"))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const out: MechanicalLogicalLink[] = [];
  for (const link of links) {
    const design = asMechanicalLinkDesign(linkDesign(link, "mechanical"));
    for (const member of link.members) {
      const linkService =
        design.service ??
        inferConnectorService(elements, link.source.elementId, link.source.port) ??
        inferConnectorService(elements, member.elementId, member.connector) ??
        "hydronic_supply";
      const linkKind: MechanicalLinkKind = isLinkKind(design.kind)
        ? design.kind
        : link.adapter === CONTROLS_LINK_ADAPTER
          ? "control"
          : isHydronicReturnKind(linkService)
            ? "return"
            : /control|signal|interlock|sensor|vfd|ddc|(?:^|[^a-z])bas(?![a-z])/i.test(`${link.description} ${link.source.port} ${member.connector}`)
              ? "control"
              : /bypass/i.test(`${link.description} ${link.source.port} ${member.connector}`)
                ? "bypass"
                : "flow";
      // One air link can serve supply, return and exhaust: each member's connector says which it is.
      const air = linkKind === "control" || linkKind === "signal" ? null : airLinkFlow(elements, link.source, member);
      const service = design.service ?? air?.service ?? linkService;
      const kind = air && !isLinkKind(design.kind) && linkKind === "flow" && isReturnAirStream(service) ? "return" : linkKind;
      const gpm = positiveNum(design.flowGpm) ?? positiveNum(design.gpm);
      const cfm = positiveNum(design.flowCfm) ?? positiveNum(design.cfm);
      const load =
        gpm !== null
          ? `${Math.round(gpm * 10) / 10} GPM`
          : cfm !== null
            ? airflowText(cfm, units)
            : "";
      // Air lines print like routed ducts: a description covers the whole link, not each member's line.
      const label = [design.label, design.pipeSize, design.ductSize, !design.label && !air && link.description ? link.description : undefined]
        .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
        .join(" ");
      const dashed = design.dashed ?? ((air !== null && service === "outside_air") || kind === "return" || kind === "bypass" || kind === "control" || kind === "signal");
      out.push({
        link,
        sourceId: link.source.elementId,
        sourcePort: link.source.port,
        targetId: member.elementId,
        targetPort: member.connector,
        kind,
        service,
        label,
        load,
        dashed,
        flow: air ? { from: air.from, to: air.to } : { from: { id: link.source.elementId, port: link.source.port }, to: { id: member.elementId, port: member.connector } },
      });
    }
  }
  return out;
}

export interface MechanicalEquipmentCouplingSummary {
  readonly partId: ElementId;
  readonly couplingIds: readonly string[];
  readonly airSystems: readonly string[];
  readonly hydronicSystems: readonly string[];
}

/** Summarize every cross-network mechanical coupler part in `elements`, deterministically by id. */
export function mechanicalEquipmentCouplings(elements: Elements): readonly MechanicalEquipmentCouplingSummary[] {
  const parts = elementsOfKind(elements, "part").sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const out: MechanicalEquipmentCouplingSummary[] = [];
  for (const part of parts) {
    const matched = MECHANICAL_NETWORK_COUPLINGS.filter((c) => c.couples(elements, part)).map((c) => c.id);
    if (matched.length === 0) continue;
    const def = partDefOf(elements, part);
    if (!def) continue;
    const airSystems = [...new Set(def.connectors.filter((c) => c.domain === "duct" && isAirSystemKind(c.systemKind)).map((c) => c.systemKind))].sort();
    const hydronicSystems = [...new Set(def.connectors.filter((c) => c.domain === "pipe" && isThermalPipeKind(c.systemKind)).map((c) => c.systemKind))].sort();
    out.push({ partId: part.id, couplingIds: matched, airSystems, hydronicSystems });
  }
  return out;
}
