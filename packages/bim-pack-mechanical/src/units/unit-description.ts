// SPDX-License-Identifier: Apache-2.0
import { isLiveElement, orderedPartSections, paramValue, resolveConnectors, type ElementId, type ModelState, type PartInstance, type PartSection, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { economizerHighLimit, readHvacProductData, unitSections, type EconomizerHighLimit } from "@permitzip/bim-pack-thermal";
import { convert } from "@permitzip/bim-units";

/**
 * What one placed unit is, read from its type's sections and its own values:
 * which fan, heat, reheat, economizer and relief it has, how many stages it
 * cools in, and its airflows. The flow sheet, the sequence and the balance all
 * ask here, so none of them assumes a unit. Something the unit doesn't say is
 * null with the reason, never a typical value.
 */
export interface UnitAirflow {
  readonly cfm: number | null;
  readonly reason?: string;
}

export interface UnitDescription {
  readonly unitId: ElementId;
  readonly sections: readonly PartSection[];
  readonly cooling: { readonly sectionId: string; readonly medium: string } | null;
  readonly coolingStages: number | null;
  readonly heat: { readonly sectionId: string; readonly medium: string } | null;
  readonly reheat: { readonly sectionId: string; readonly medium: string } | null;
  readonly fan: { readonly sectionId: string; readonly position: "blow_through" | "draw_through" | null } | null;
  /** True: the outdoor damper is an economizer. A damper that modulates only for minimum outdoor air is not. Null: the unit doesn't say. */
  readonly economizer: boolean | null;
  /** The outdoor conditions the unit states its economizer closes above. The energy export reads the same values. Empty: none stated. */
  readonly economizerLimit: EconomizerHighLimit;
  readonly relief: "barometric" | "powered" | null;
  readonly airflow: { readonly supply: UnitAirflow; readonly outdoor: UnitAirflow; readonly return: UnitAirflow; readonly relief: UnitAirflow };
  readonly returnPath: "ducted" | "plenum" | "unknown";
}

/** The unit's return opening takes its air straight from a ceiling plenum: this unit says it is open, or its type says so and nothing is connected. */
export function returnOpensToPlenum(part: PartInstance, def: PartTypeDefinition): boolean {
  return def.connectors.some((c) => {
    if (c.domain !== "duct" || c.systemKind !== "return_air" || c.flowDirection !== "in" || part.links?.[c.id]) return false;
    const placed = part.connectorDispositions?.[c.id];
    return placed ? placed.status === "open_as_designed" : c.openAsDesigned === true && c.endType === "mechanical.plenum";
  });
}

const known = (cfm: number | undefined, reason: string): UnitAirflow => (cfm !== undefined && Number.isFinite(cfm) ? { cfm } : { cfm: null, reason });

export function unitDescription(elements: ModelState["elements"], unitId: string): UnitDescription | null {
  const part = elements[unitId];
  if (part?.kind !== "part" || !isLiveElement(part)) return null;
  const type = elements[part.typeId];
  if (type?.kind !== "part_type") return null;
  const def = type.definition;
  const sections = orderedPartSections(def.sections);
  const withRole = (role: string) => sections.find((s) => s.role === role);
  const kindOf = (s: PartSection | undefined) => (s ? { sectionId: s.id, medium: String(s.params?.["medium"] ?? "") } : null);

  const coil = withRole("cooling_coil");
  const fan = withRole("fan");
  const stages = coil?.params?.["stages"];
  const damper = sections.find((s) => s.role === "damper" && s.id === "oa_damper");
  const control = damper?.params?.["control"];

  const ports = resolveConnectors(def, part.values).filter((c) => c.domain === "duct");
  /** The one opening for this air; two would each carry a part of it. */
  const flowAt = (systemKind: string, direction: "in" | "out"): number | undefined => {
    const found = ports.filter((c) => c.systemKind === systemKind && c.flowDirection === direction);
    const flow = found.length === 1 ? found[0]?.flow : undefined;
    return flow !== undefined && flow > 0 ? flow : undefined;
  };
  const data = readHvacProductData({ def, values: part.values, sections });
  const cfm = (m3s: number | undefined) => (m3s === undefined ? undefined : convert(m3s, "m3/s", "cfm"));
  const supply = known(cfm(data.airflowM3s?.value) ?? flowAt("supply_air", "out"), "The unit lists no supply airflow.");
  const outdoor = known(cfm(data.outdoorAirM3s?.value) ?? flowAt("outside_air", "in"), "The unit lists no outdoor airflow.");
  const ret = known(flowAt("return_air", "in"), "The unit lists no return airflow.");
  const relief = known(flowAt("exhaust_air", "out"), "The unit lists no relief airflow.");

  const returnPort = def.connectors.find((c) => c.domain === "duct" && c.systemKind === "return_air" && c.flowDirection === "in");
  const limit = economizerHighLimit(unitSections(def), (name) => paramValue(def, part.values, name));
  return {
    unitId: part.id,
    sections,
    cooling: kindOf(coil),
    coolingStages: typeof stages === "number" && stages >= 1 ? stages : null,
    heat: kindOf(withRole("heating_coil")),
    reheat: kindOf(withRole("reheat")),
    fan: fan ? { sectionId: fan.id, position: coil ? (sections.indexOf(fan) < sections.indexOf(coil) ? "blow_through" : "draw_through") : null } : null,
    economizer: damper?.params?.["economizer"] === true || withRole("economizer") ? true : control === "fixed" ? false : null,
    // A limit the export refuses reads as not stated, so the sequence asks for one.
    economizerLimit: "invalid" in limit ? {} : limit,
    relief: withRole("powered_exhaust") ? "powered" : withRole("relief") ? "barometric" : null,
    airflow: { supply, outdoor, return: ret, relief },
    returnPath: returnOpensToPlenum(part, def) ? "plenum" : returnPort && part.links?.[returnPort.id] ? "ducted" : "unknown",
  };
}

/**
 * The unit's airflows at minimum outdoor air. Return comes from the grilles;
 * relief is what the unit states or what the return leaves over; both are null
 * when nothing says. `gapCfm` is what the four leave unexplained, and nothing is
 * changed to hide it.
 */
export interface UnitAirBalance {
  readonly supplyCfm: number | null;
  readonly outdoorCfm: number | null;
  readonly returnCfm: number | null;
  /** Null: not known, or the unit has no relief (`hasRelief` false). */
  readonly reliefCfm: number | null;
  readonly hasRelief: boolean;
  readonly recirculatedCfm: number | null;
  /** `return`: the return less the relief. `supply_less_outdoor`: calculated, because no return is known. */
  readonly recirculatedFrom: "return" | "supply_less_outdoor" | null;
  /** Recirculated air more (+) or less (-) than supply less outdoor air. 0: it balances. Null: can't be checked. */
  readonly gapCfm: number | null;
}

const BALANCED_CFM = 0.5;

export function unitAirBalance(unit: Pick<UnitDescription, "airflow" | "relief">, returnCfm: number | null): UnitAirBalance {
  const supplyCfm = unit.airflow.supply.cfm;
  const outdoorCfm = unit.airflow.outdoor.cfm;
  const hasRelief = unit.relief !== null;
  const needed = supplyCfm !== null && outdoorCfm !== null ? supplyCfm - outdoorCfm : null;
  const stated = hasRelief ? unit.airflow.relief.cfm : 0;
  const base = { supplyCfm, outdoorCfm, returnCfm, hasRelief };
  if (returnCfm === null) {
    const calculated = needed !== null && needed >= 0 ? needed : null;
    return { ...base, reliefCfm: hasRelief ? stated : null, recirculatedCfm: calculated, recirculatedFrom: calculated === null ? null : "supply_less_outdoor", gapCfm: null };
  }
  const relief = stated ?? (needed === null ? null : Math.max(0, returnCfm - needed));
  const recirculated = relief === null ? null : returnCfm - relief;
  const gap = recirculated === null || needed === null ? null : recirculated - needed;
  return {
    ...base,
    reliefCfm: hasRelief ? relief : null,
    recirculatedCfm: recirculated,
    recirculatedFrom: recirculated === null ? null : "return",
    gapCfm: gap !== null && Math.abs(gap) <= BALANCED_CFM ? 0 : gap,
  };
}
