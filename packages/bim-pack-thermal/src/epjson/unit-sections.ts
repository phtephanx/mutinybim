// SPDX-License-Identifier: Apache-2.0
import { orderedPartSections, sectionFlowTracer, type PartSection, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { convert } from "@permitzip/bim-units";
import { moistAirKJPerKg } from "../design-air";
import { HVAC_RATING_PARAM_DEFS, HVAC_RATING_PARAMS } from "./hvac-product-data";

/**
 * What a packaged unit's sections say about it: which section does what, by
 * role, parameters and links, and in what order the air meets them. No section
 * name is read.
 */

export type PartGraph = Pick<PartTypeDefinition, "sections" | "sectionLinks"> & Partial<Pick<PartTypeDefinition, "connectors">>;

/** Airflow data used by the packaged-unit export. */
export interface UnitSections {
  readonly all: readonly PartSection[];
  readonly outdoorDamper?: PartSection;
  readonly coolingCoil?: PartSection;
  readonly fan?: PartSection;
}

export function unitSections(def: PartGraph): UnitSections {
  const all = orderedPartSections(def.sections);
  const byId = new Map(all.map((s) => [s.id, s]));
  const trace = sectionFlowTracer(def.sectionLinks);
  const role = (...roles: string[]) => all.find((s) => roles.includes(s.role));
  const mixing = role("mixing_box");
  const intake = role("intake");
  const outside = (def.connectors ?? []).filter((c) => /^(?:outside|outdoor)_air$/.test(c.systemKind ?? "") && c.flowDirection === "in");
  const fromConnectors = trace(outside.map((c) => ({ kind: "connector", connectorId: c.id })), mixing?.id);
  const outdoorPath = !fromConnectors.length && intake ? trace([{ kind: "section", sectionId: intake.id }], mixing?.id) : fromConnectors;
  const returns = (def.sectionLinks ?? []).filter((l) => l.kind === "return" && l.from.kind === "connector").map((l) => l.from);
  const returnPath = trace(returns.length ? returns : all.filter((s) => s.role === "return").map((s) => ({ kind: "section", sectionId: s.id })), mixing?.id);
  const upstream = new Set([...returnPath, ...outdoorPath]);
  return {
    all,
    outdoorDamper: outdoorPath.map((id) => byId.get(id)).find((s) => s?.role === "damper"),
    coolingCoil: role("cooling_coil", "dx_coil", "evaporator"),
    // A return or relief fan is upstream of the mixing box.
    fan: role("supply_fan") ?? all.find((s) => (s.role === "fan" || s.role === "blower") && (!mixing || !upstream.has(s.id))),
  };
}

/** Fan before or after the cooling coil, from the part's section order. Undefined when the part does not show both. */
export function sectionFanPosition(s: UnitSections): "blow_through" | "draw_through" | undefined {
  if (!s.fan || !s.coolingCoil) return undefined;
  return s.all.indexOf(s.fan) < s.all.indexOf(s.coolingCoil) ? "blow_through" : "draw_through";
}

/** Modulation alone can mean demand-controlled ventilation. A fixed damper cannot economize. */
export function sectionEconomizer({ all, outdoorDamper }: UnitSections): boolean | undefined {
  if (outdoorDamper?.params?.control === "fixed") return false;
  const capability = outdoorDamper?.params?.economizer;
  if (typeof capability === "boolean") return capability;
  return all.some((s) => s.role === "economizer") ? true : undefined;
}

/** The outdoor conditions above which the unit's economizer returns to minimum outdoor air. */
export interface EconomizerHighLimit {
  readonly dryBulbF?: number;
  /** Outdoor air enthalpy, Btu/lb of dry air. */
  readonly enthalpyBtuLb?: number;
}

/** The unit's stated high limit: its outdoor air damper's, then its economizer section's, then the part's own (`part` reads a part parameter). */
export function economizerHighLimit({ all, outdoorDamper }: UnitSections, part: (name: string) => unknown): EconomizerHighLimit | { invalid: string } {
  const sections = [outdoorDamper, ...all.filter((s) => s.role === "economizer")];
  const limits: EconomizerHighLimit = {};
  for (const [key, name] of [
    ["dryBulbF", HVAC_RATING_PARAMS.economizerHighLimitF],
    ["enthalpyBtuLb", HVAC_RATING_PARAMS.economizerHighLimitBtuLb],
  ] as const) {
    const raw = [...sections.map((s) => s?.params?.[name]), part(name)].find((v) => v !== undefined && v !== null && v !== "");
    if (raw === undefined) continue;
    // The damper's own malformed setting must not be silently replaced by a
    // lower-priority type default or interpreted as unrestricted cooling.
    const value = typeof raw === "string" && /^\d+(?:\.\d+)?$/.test(raw.trim()) ? Number(raw) : raw;
    const max = HVAC_RATING_PARAM_DEFS.find((d) => d.name === name)?.max;
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || (max !== undefined && value > max)) return { invalid: name };
    Object.assign(limits, { [key]: value });
  }
  return limits;
}

/** The limit in words, for the report. */
export function economizerControlText({ dryBulbF, enthalpyBtuLb }: EconomizerHighLimit): string {
  const limits = [...(dryBulbF !== undefined ? [`${dryBulbF} °F`] : []), ...(enthalpyBtuLb !== undefined ? [`${enthalpyBtuLb} Btu/lb`] : [])];
  return limits.length ? `differential dry bulb, closed to minimum above ${limits.join(" or ")} outdoors` : "differential dry bulb, no high limit stated";
}

/** `Controller:OutdoorAir` economizer fields. EnergyPlus tests every limit given, whichever control type is named. */
export function economizerControllerFields({ dryBulbF, enthalpyBtuLb }: EconomizerHighLimit): Record<string, string | number> {
  return {
    // A cutoff alone never authorizes more outdoor air when it is hotter
    // than the return. EnergyPlus also applies both optional upper limits.
    economizer_control_type: "DifferentialDryBulb",
    ...(dryBulbF !== undefined ? { economizer_maximum_limit_dry_bulb_temperature: Math.round(convert(dryBulbF, "degF", "degC") * 1000) / 1000 } : {}),
    ...(enthalpyBtuLb !== undefined ? { economizer_maximum_limit_enthalpy: Math.round(moistAirKJPerKg(enthalpyBtuLb) * 1000) } : {}),
  };
}
