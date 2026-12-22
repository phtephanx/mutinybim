// SPDX-License-Identifier: Apache-2.0

import { elementsOfKind, spaceLabel, spaceMeasure, spacesOfZone, zonesServedBy, type ElementId, type ModelState, type ParamValue, type PartInstance, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { spaceUseCatalog } from "@permitzip/bim-library";
import { evaluateProvisions, type CompiledProvisionSet, type ProvisionReport, type ProvisionValue } from "@permitzip/bim-calc";
import { ENERGY_CODE_PARAMS, readEnergyCodeUnitData, resolveSiteClimate, statedUnitValue, type EnergyCodeDataInput } from "@permitzip/bim-pack-thermal";
import { convert } from "@permitzip/bim-units";
import { VentilationEngine } from "../calc/ventilation/engine";
import { energyCodeProjectSubject, energyCodeSubject, type EnergyCodeProject, type EnergyCodeUnitInput, type ServedSpace } from "./vocabulary";

/** One unit or part type read for the check. */
export interface EnergyCodeUnit extends EnergyCodeUnitInput {
  readonly id: ElementId;
  readonly label: string;
  readonly typeName: string;
  /** Where its values are read, for what a code asks beyond the ones in `data`. */
  readonly from: EnergyCodeDataInput;
}

let uses: VentilationEngine | undefined;

/** The rooms of the zones a unit serves, or null when it has no zone in the model. */
function servedSpaces(model: ModelState, unitId: ElementId): readonly ServedSpace[] | null {
  const zones = zonesServedBy(model.elements, unitId);
  if (zones.length === 0) return null;
  uses ??= new VentilationEngine({ uses: spaceUseCatalog().catalog });
  const engine = uses;
  const spaces = new Map(zones.flatMap((z) => spacesOfZone(model.elements, z.id)).map((s) => [s.id, s]));
  return [...spaces.values()].map((s) => {
    const areaM2 = spaceMeasure(model.elements, s.id)?.areaM2;
    return { name: spaceLabel(s), areaFt2: areaM2 === undefined || areaM2 === null ? null : convert(areaM2, "m2", "ft2"), peoplePer1000Ft2: engine.useRowOf(s)?.occupantsPer1000Ft2?.value ?? null };
  });
}

function readUnit(model: ModelState, id: ElementId, label: string, def: PartTypeDefinition, part: PartInstance | null, given?: Readonly<Record<string, ParamValue>>): EnergyCodeUnit {
  const from: EnergyCodeDataInput = { def, values: part?.values ?? {}, sections: def.sections ?? [], ...(given ? { given } : {}) };
  return { id, label, typeName: def.typeName, data: readEnergyCodeUnitData(from), spaces: part ? servedSpaces(model, part.id) : null, from };
}

/** The facts a code declares for itself, as its author named them. */
export const declaredFacts = (set: CompiledProvisionSet, of: "item" | "project"): CompiledProvisionSet["set"]["facts"] => set.set.facts.filter((f) => f.of === of);

/** The units against a code. A fact the code declares is read from the parameter of that name. */
export function evaluateEnergyCode(set: CompiledProvisionSet, units: readonly EnergyCodeUnit[], project: EnergyCodeProject, opts: { readonly warnOnly?: boolean } = {}): ProvisionReport {
  const names = declaredFacts(set, "item").map((f) => f.name);
  const extra = (u: EnergyCodeUnit): Record<string, ProvisionValue> => Object.fromEntries(names.flatMap((name) => { const v = statedUnitValue(u.from, name); return v ? [[name, v]] : []; }));
  return evaluateProvisions(set, units.map((u) => ({ label: u.label, subject: energyCodeSubject({ ...u, extra: extra(u) }) })), energyCodeProjectSubject(project), opts);
}

/** Resolve marks once, then key both the selection and its evidence by stable id.
 * A product type can be studied on its own, but does not stand in for a building. */
export function selectEnergyCodeUnits(model: ModelState, found: ReturnType<typeof energyCodeUnits>, refs?: readonly string[], given?: Readonly<Record<string, Readonly<Record<string, ParamValue>>>>):
  { readonly units: readonly EnergyCodeUnit[]; readonly complete: boolean } | string {
  if (!refs && !given) return { units: found.units, complete: found.skipped.length === 0 };
  const marks = new Map<string, PartInstance | null>();
  for (const part of elementsOfKind(model.elements, "part")) {
    if (part.mark && !part.phaseDemolished) marks.set(part.mark, marks.has(part.mark) ? null : part);
  }
  const resolve = (ref: string) => {
    const own = model.elements[ref];
    return own?.kind === "part_type" || own?.kind === "part" ? own : marks.get(ref);
  };
  const selected = new Set<ElementId>();
  const ambiguous = (ref: string) => `Multiple parts are marked "${ref}". Give the unit's id.`;
  if (refs) {
    for (const ref of refs) {
      const item = resolve(ref);
      if (item === null) return ambiguous(ref);
      if (!item) return `No unit or part type "${ref}" in the model.`;
      if (selected.has(item.id)) return `"${ref}" selects the same unit twice.`;
      selected.add(item.id);
    }
  } else {
    for (const unit of found.units) selected.add(unit.id);
  }
  const overrides = new Map<ElementId, Readonly<Record<string, ParamValue>>>();
  for (const [ref, values] of Object.entries(given ?? {})) {
    const item = resolve(ref);
    if (item === null) return ambiguous(ref);
    if (!item || !selected.has(item.id)) return `Values are given for "${ref}", which isn't one of the units checked.`;
    if (overrides.has(item.id)) return `Values are given twice for "${ref}". Use one id or mark.`;
    overrides.set(item.id, values);
  }
  const placed = new Map(found.units.map((u) => [u.id, u]));
  const units: EnergyCodeUnit[] = [];
  for (const id of selected) {
    const original = placed.get(id);
    const values = overrides.get(id);
    if (original) {
      const from = values ? { ...original.from, given: values } : original.from;
      units.push(values ? { ...original, from, data: readEnergyCodeUnitData(from) } : original);
      continue;
    }
    const item = model.elements[id];
    const part = item?.kind === "part" ? item : null;
    const type = part ? model.elements[part.typeId] : item;
    if (type?.kind !== "part_type") return `"${id}" has no part type in the model.`;
    if (part?.phaseDemolished) return `"${id}" is demolished.`;
    if (chilledWater(type.definition)) return `"${id}" is a chilled-water unit. Check the plant's own rules.`;
    const unit = readUnit(model, id, part ? part.mark || id : type.definition.typeName, type.definition, part, values);
    if (!unit.data.supplyCfm && !unit.data.equipmentClass && !hasCoolingTables(type.definition)) return `"${id}" states neither supply airflow nor a fan cooling equipment class.`;
    units.push(unit);
  }
  return { units, complete: found.skipped.length === 0 && selected.size === placed.size && found.units.every((u) => selected.has(u.id)) };
}

/** Read one unit by id or unique mark, or a product type by id, with the same
 * applicability and evidence checks as a selection. */
export function findEnergyCodeUnit(model: ModelState, ref: string, given?: Readonly<Record<string, ParamValue>>): EnergyCodeUnit | string {
  const selection = selectEnergyCodeUnits(model, { units: [], skipped: [] }, [ref], given ? { [ref]: given } : undefined);
  if (typeof selection === "string") return selection;
  return selection.units[0] ?? `No unit or part type "${ref}" in the model.`;
}

const COOLING_PARAMS = ["cooling_capacity_btuh", "cooling_btuh", "cooling_mbh", "cooling_kw", "cooling_tons", "rated_cooling_tons"] as const;
const hasCoolingTables = (def: PartTypeDefinition): boolean => Object.keys(def.curves ?? {}).some((k) => k.startsWith("cooling_total_capacity_stage_"));
const chilledWater = (def: PartTypeDefinition): boolean => def.connectors.some((c) => /chilled_water/.test(String(c.systemKind ?? "")));

/**
 * Whether a placed part is a unit this check reads: it cools, and it moves
 * supply air. A chiller or an outdoor condensing unit states cooling without
 * supply air, and a chilled-water unit follows other rules, so each is left
 * out with the reason.
 */
export function energyCodeUnitOf(model: ModelState, part: PartInstance): EnergyCodeUnit | { readonly skipped: string } | null {
  const type = model.elements[part.typeId];
  if (type?.kind !== "part_type" || part.phaseDemolished) return null;
  const def = type.definition;
  const states = (name: string): boolean => part.values[name] !== undefined || def.typeValues[name] !== undefined || (def.sections ?? []).some((s) => s.params?.[name] !== undefined);
  const tables = hasCoolingTables(def);
  if (!tables && !COOLING_PARAMS.some(states) && !states(ENERGY_CODE_PARAMS.equipmentClass)) return null;
  const label = part.mark || part.id;
  if (chilledWater(def)) return { skipped: `${label}: a chilled-water unit. C403.5 item 1 and the plant's own rules aren't read here` };
  const unit = readUnit(model, part.id, label, def, part);
  if (!tables && !unit.data.supplyCfm && !unit.data.equipmentClass) return { skipped: `${label}: states cooling but no supply airflow, so it isn't read as a fan cooling unit` };
  return unit;
}

/** Every placed fan cooling unit, and the cooling parts left out with why. */
export function energyCodeUnits(model: ModelState): { readonly units: readonly EnergyCodeUnit[]; readonly skipped: readonly string[] } {
  const units: EnergyCodeUnit[] = [];
  const skipped: string[] = [];
  for (const part of elementsOfKind(model.elements, "part")) {
    const read = energyCodeUnitOf(model, part);
    if (read && "skipped" in read) skipped.push(read.skipped);
    else if (read) units.push(read);
  }
  const byLabel = (a: EnergyCodeUnit, b: EnergyCodeUnit): number => a.label.localeCompare(b.label, "en", { numeric: true });
  return { units: units.sort(byLabel), skipped: skipped.sort() };
}

export interface EnergyCodeProjectOptions extends Partial<Omit<EnergyCodeProject, "climateZone" | "zoneNote">> {
  readonly climateZone?: string;
}

/** The project's side of the check. Only a stated climate zone counts: an estimate from a weather station is named for the designer to confirm. */
export function energyCodeProject(model: ModelState, { climateZone, ...given }: EnergyCodeProjectOptions = {}): EnergyCodeProject {
  const site = resolveSiteClimate(model, climateZone !== undefined ? { climateZone } : undefined);
  const zone = site.source === "override" || site.source === "authored" ? site.climateZone.trim().toUpperCase() || null : null;
  const zoneNote = zone
    ? `climate zone ${zone} (${site.source === "override" ? "given for this check" : "the site's"})`
    : site.source === "assumed_default"
      ? "the site's climate zone isn't stated (site.climate.climateZone)"
      : `the site's climate zone isn't stated; a nearby weather station suggests ${site.climateZone}, so confirm it and set site.climate.climateZone`;
  return { occupancy: "all_other", ...given, climateZone: zone, zoneNote };
}
