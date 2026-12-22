// SPDX-License-Identifier: Apache-2.0
import { orderedPartSections, sectionFlowTracer, type PartSection, type PartTypeDefinition } from "@permitzip/bim-kernel";

/**
 * What a packaged unit's sections say about it: which section does what, by
 * role, parameters and links, and in what order the air meets them. No section
 * name is read.
 */

export type PartGraph = Pick<PartTypeDefinition, "sections" | "sectionLinks">;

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
  const outdoorPath = intake ? trace([{ kind: "section", sectionId: intake.id }], mixing?.id) : [];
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
