// SPDX-License-Identifier: Apache-2.0

import { paramValue, type PartSection, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { convert } from "@permitzip/bim-units";

/**
 * Manufacturer product data on an HVAC part type, read for the energy model.
 *
 * The typed parameters (`HVAC_RATING_PARAMS`) are what a script sets with
 * `PartBuilder.hvacRatings(...)`; the reader also takes the names the
 * built-in and Showcase cut-sheet parts already carry (`cooling_tons`,
 * `supply_cfm`, `heating_mbh`, `input_mbh`, `outdoor_cfm`, a heating
 * section's `medium`). Each value comes back with where it was read, so the
 * export can say which inputs are the product's and which are EnergyPlus
 * autosizing or an assumption.
 *
 * Rating conversions (each reported with the value it produced):
 * - AHRI 210/240-2023 ratings to the legacy metrics ASHRAE 90.1 Appendix G
 *   uses: SEER = SEER2 / 0.95, EER = EER2 / 0.95, HSPF = HSPF2 / 0.85
 *   (ducted split), / 0.84 (packaged), / 0.90 (ductless). These are the
 *   industry's approximate M1 conversion factors, not a re-test.
 * - Gross DX coil COP without the supply fan, ASHRAE 90.1-2016 Appendix G
 *   G3.1.2.1: cooling COPnf = -0.0076·SEER² + 0.3796·SEER (under 65,000
 *   Btu/h) or 7.84e-8·EER·Q + 0.338·EER; heating COPnf = -0.0296·HSPF² +
 *   0.7134·HSPF or 1.48e-7·COP47·Q + 1.062·COP47 (Q in Btu/h).
 * - AHRI capacities are net of the indoor fan's heat; EnergyPlus DX coils
 *   take gross capacity: cooling gross = net + fan power, heating gross =
 *   net − fan power, fan power = airflow × pressure rise / total efficiency.
 */

export const HVAC_HEATING_TYPES = ["heat_pump", "electric_resistance", "gas", "hot_water", "none"] as const;
export type HvacHeatingType = (typeof HVAC_HEATING_TYPES)[number];

export const ECONOMIZER_TYPES = ["none", "air", "water"] as const;

/** The original yes/no rating describes outdoor air. Water-side cooling cannot open an outdoor air damper. */
export function statedEconomizerType(value: unknown): (typeof ECONOMIZER_TYPES)[number] | undefined {
  if (typeof value === "boolean") return value ? "air" : "none";
  return ECONOMIZER_TYPES.find((kind) => kind === value);
}

/** The typed product-data parameters the energy export reads, by role. */
export const HVAC_RATING_PARAMS = {
  heatingType: "heating_type",
  coolingCapacityBtuh: "cooling_capacity_btuh",
  heatingCapacityBtuh: "heating_capacity_btuh",
  supplementalHeatKw: "supplemental_heat_kw",
  airflowCfm: "supply_airflow_cfm",
  outdoorAirCfm: "outdoor_cfm",
  seer2: "seer2",
  eer2: "eer2",
  hspf2: "hspf2",
  eer: "eer",
  cop47: "cop47",
  afue: "afue",
  economizer: "economizer",
  economizerHighLimitF: "economizer_high_limit_f",
  economizerHighLimitBtuLb: "economizer_high_limit_btu_lb",
} as const;

/** A part parameter definition, the shape `PartTypeDefinition.typeParams` stores. */
export interface HvacRatingParamDef {
  readonly name: string;
  readonly label: string;
  readonly kind: "number" | "choice" | "boolean";
  readonly unit?: "btuh" | "kw" | "cfm" | "percent" | "none";
  readonly min?: number;
  readonly max?: number;
  readonly choices?: readonly string[];
}

/** Every typed rating parameter with its label and unit, in the order a schedule lists them. */
export const HVAC_RATING_PARAM_DEFS: readonly HvacRatingParamDef[] = [
  { name: HVAC_RATING_PARAMS.heatingType, label: "Heating type", kind: "choice", choices: HVAC_HEATING_TYPES },
  { name: HVAC_RATING_PARAMS.coolingCapacityBtuh, label: "Rated cooling capacity (AHRI, net)", kind: "number", unit: "btuh", min: 0 },
  { name: HVAC_RATING_PARAMS.heatingCapacityBtuh, label: "Rated heating capacity (output)", kind: "number", unit: "btuh", min: 0 },
  { name: HVAC_RATING_PARAMS.supplementalHeatKw, label: "Supplemental electric heat", kind: "number", unit: "kw", min: 0 },
  { name: HVAC_RATING_PARAMS.airflowCfm, label: "Rated supply airflow", kind: "number", unit: "cfm", min: 0 },
  { name: HVAC_RATING_PARAMS.outdoorAirCfm, label: "Outdoor airflow", kind: "number", unit: "cfm", min: 0 },
  { name: HVAC_RATING_PARAMS.seer2, label: "SEER2", kind: "number", unit: "none", min: 0, max: 60 },
  { name: HVAC_RATING_PARAMS.eer2, label: "EER2", kind: "number", unit: "none", min: 0, max: 40 },
  { name: HVAC_RATING_PARAMS.hspf2, label: "HSPF2", kind: "number", unit: "none", min: 0, max: 20 },
  { name: HVAC_RATING_PARAMS.eer, label: "EER (AHRI 310/380 or 340/360)", kind: "number", unit: "none", min: 0, max: 40 },
  { name: HVAC_RATING_PARAMS.cop47, label: "Heating COP at 47 °F", kind: "number", unit: "none", min: 0, max: 10 },
  { name: HVAC_RATING_PARAMS.afue, label: "AFUE / thermal efficiency", kind: "number", unit: "percent", min: 0, max: 100 },
  { name: HVAC_RATING_PARAMS.economizer, label: "Air-side economizer", kind: "boolean" },
  { name: HVAC_RATING_PARAMS.economizerHighLimitF, label: "Economizer high limit, outdoor dry bulb (°F)", kind: "number", unit: "none", min: 0, max: 100 },
  { name: HVAC_RATING_PARAMS.economizerHighLimitBtuLb, label: "Economizer high limit, outdoor enthalpy (Btu/lb)", kind: "number", unit: "none", min: 0, max: 60 },
];

/** How to set the heating type on a part type, quoted in every refusal. */
export const HEATING_TYPE_HOW_TO =
  `set the part type's heating_type (${HVAC_HEATING_TYPES.join(", ")}): PartBuilder.hvacRatings({ heating: ... }) in a script, or the Heating type parameter`;

export const BTUH_TO_W = convert(1, "Btu/h", "W");
export const CFM_TO_M3S = convert(1, "cfm", "m3/s");
export const W_PER_TON = convert(1, "ton_r", "W");

/** A value and the product data it came from. */
export interface Sourced<T> {
  readonly value: T;
  /** Where it was read: a parameter name, a section, a connector or the type name. */
  readonly from: string;
}

export interface HvacProductData {
  readonly heatingType?: Sourced<HvacHeatingType>;
  /** AHRI net rated cooling capacity, W. */
  readonly coolingCapacityW?: Sourced<number>;
  /** Rated heating output, W (a heat pump at 47 °F, a furnace's output, an electric coil's kW). */
  readonly heatingCapacityW?: Sourced<number>;
  /** Fuel input, W (a gas section's input rating). */
  readonly heatingInputW?: Sourced<number>;
  readonly supplementalHeatW?: Sourced<number>;
  readonly airflowM3s?: Sourced<number>;
  readonly outdoorAirM3s?: Sourced<number>;
  readonly seer2?: Sourced<number>;
  readonly eer2?: Sourced<number>;
  readonly hspf2?: Sourced<number>;
  readonly eer?: Sourced<number>;
  readonly cop47?: Sourced<number>;
  /** A gross EnergyPlus COP stated directly on the part (`cooling_cop`, `heating_cop`). */
  readonly coolingCop?: Sourced<number>;
  readonly heatingCop?: Sourced<number>;
  /** Burner efficiency as a fraction. */
  readonly burnerEfficiency?: Sourced<number>;
  /** Whether the data says the unit has an air-side economizer. Absent: it doesn't say. */
  readonly economizer?: Sourced<boolean>;
}

export interface HvacProductDataInput {
  readonly def: PartTypeDefinition;
  readonly values: Readonly<Record<string, unknown>>;
  readonly sections: readonly PartSection[];
}

const positive = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);

/** The part's own value of a parameter (instance, then type), then the first section that states it. */
function readParam(input: HvacProductDataInput, name: string, sectionRole?: RegExp): Sourced<number> | undefined {
  const own = positive(input.values[name]) ?? positive(paramValue(input.def, input.values as never, name));
  if (own !== undefined) return { value: own, from: name };
  for (const sec of input.sections) {
    if (sectionRole && !sectionRole.test(`${sec.role} ${sec.name}`.toLowerCase())) continue;
    const v = positive(sec.params?.[name]);
    if (v !== undefined) return { value: v, from: `${sec.name || sec.role} section ${name}` };
  }
  return undefined;
}

function first(input: HvacProductDataInput, names: readonly (readonly [string, number])[], sectionRole?: RegExp): Sourced<number> | undefined {
  for (const [name, factor] of names) {
    const v = readParam(input, name, sectionRole);
    if (v) return { value: v.value * factor, from: v.from };
  }
  return undefined;
}

function textOf(v: unknown): string {
  return typeof v === "string" ? v.toLowerCase() : "";
}

// A comma can introduce the next feature ("no powered outlet") or qualify
// the preceding one ("not fitted"). Keep the latter with its accessory.
function* accessoryPhrases(value: string) {
  for (const sentence of value.split(/[.;\n]/)) {
    let phrase = "";
    for (const item of sentence.split(",")) {
      const part = item.trim();
      if (!part) continue;
      const qualifier = part === "no" || /^(?:none|n\/a|disabled|removed|excluded|omitted|absent|off|not\s+(?:installed|included|furnished|provided|fitted|selected|supplied|ordered|available|enabled|present|applicable))\b/.test(part);
      const uncertain = /^(?:(?:by others|tbd|available|provision|ready|price|cost|quote)\b|[$€£?])/.test(part)
        || /^(?:future|optional)(?: (?:factory |field )?(?:kit|option|upgrade|only))?$/.test(part);
      if (phrase && (qualifier || uncertain) && !/\beconomi[sz]er\b/.test(part)) {
        phrase += ", " + part;
      } else {
        if (phrase) yield phrase;
        phrase = part;
      }
    }
    if (phrase) yield phrase;
  }
}

/**
 * Older catalogues put installed accessories in arbitrary text fields. Read
 * those fields independently so a quote or a provision never proves operation.
 * A clear denial wins across conflicting descriptions and reads as false; no
 * statement is undefined. Section data has priority.
 */
function productEconomizer({ def, values }: HvacProductDataInput): Sourced<boolean> | undefined {
  const stated = statedEconomizerType(paramValue(def, values as never, HVAC_RATING_PARAMS.economizer));
  if (stated !== undefined) return { value: stated === "air", from: "economizer parameter" };
  const denied = (key: string): Sourced<boolean> => ({ value: false, from: key === "description" ? "product description" : key });
  let evidence: string | undefined;
  for (const [key, raw] of [["description", def.description] as const, ...Object.entries(def.typeValues)]) {
    const field = key.replace(/[_-]+/g, " ").toLowerCase();
    // A claimed energy-code exception names the economizer the unit does without.
    if (/\b(?:price|pricing|cost|quote|option|bypass|clearance|access|water[ ]?side|exceptions?)\b/.test(field)) continue;
    const value = textOf(raw).replace(/[_-]+/g, " ");
    if (/^(?:has |air side )?economi[sz]er$/.test(field)) {
      if (raw === false || /^(?:false|no|off|disabled|not installed|none|water)$/.test(value.trim())) return denied(key);
      if (raw === true || /^(?:true|yes|on|enabled|installed|included|air)$/.test(value.trim())) evidence = key;
    }
    for (const phrase of accessoryPhrases(value)) {
      if (!/\beconomi[sz]er\b/.test(phrase)) continue;
      if (/\b(?:no|not|without|never|none|absent|disabled|off|excluded|removed|bypass(?:ed)?|omit(?:ted)?|w\/o)\b/.test(phrase)) return denied(key);
      if (/[$€£?]|\b(?:price|pricing|cost|quote|available|option(?:al)?|provision|ready|access|clearance|water *side|tbd|future|verify|allowance|capable|by others|n\/a)\b/.test(phrase)) continue;
      if (/(?:^\s*|\b(?:with|and|includes?|factory|installed|standard|integrated|fitted|supplied|outdoor air|air side|enthalpy|dry bulb)\s+|\bw\/\s*)(?:an?\s+)?economi[sz]er\b|\beconomi[sz]er\s+(?:installed|enabled|included|standard)\b/.test(phrase)) {
        evidence = key === "description" ? "product description" : key;
      }
    }
  }
  return evidence ? { value: true, from: evidence } : undefined;
}

const HEATING_WORDS: readonly (readonly [RegExp, HvacHeatingType])[] = [
  [/\bheat[ _-]?pump\b|\bpthp\b|\bhp[ _-]?heat\b|\breverse[ _-]?cycle\b/, "heat_pump"],
  [/\belectric[ _-]?(?:resistance|heat|heater|strip)\b|\bresistance[ _-]?heat\b|\bstrip[ _-]?heat\b/, "electric_resistance"],
  [/\bhot[ _-]?water\b|\bhydronic\b|\bhw[ _-]?coil\b/, "hot_water"],
  [/\bgas\b|\bfurnace\b|\bburner\b|\bnatural[ _-]?gas\b|\bpropane\b/, "gas"],
  [/\bcooling[ _-]?only\b|\bno[ _-]?heat\b/, "none"],
];

/** Hot gas is the compressor's refrigerant in a reheat coil, not a gas burner. */
const HOT_GAS = /\bhot[ _-]?gas\b/g;

function heatingFromWords(words: string): HvacHeatingType | undefined {
  const text = words.replace(HOT_GAS, "");
  for (const [re, type] of HEATING_WORDS) if (re.test(text)) return type;
  return undefined;
}

function heatingFromMedium(medium: string): HvacHeatingType | undefined {
  if (/heat[ _-]?pump|^dx$|reverse/.test(medium)) return "heat_pump";
  if (/electric|resistance/.test(medium)) return "electric_resistance";
  if (/hot[ _-]?water|^hw$|hydronic|steam/.test(medium)) return "hot_water";
  if (/gas|fuel|propane/.test(medium.replace(HOT_GAS, ""))) return "gas";
  if (/^none$/.test(medium)) return "none";
  return undefined;
}

/**
 * The heating type the product data states, or undefined. Never inferred
 * from a placement mark: "PTAC-1" says nothing about the heat.
 */
export function readHeatingType(input: HvacProductDataInput): Sourced<HvacHeatingType> | undefined {
  const typed = textOf(paramValue(input.def, input.values as never, HVAC_RATING_PARAMS.heatingType) ?? input.values[HVAC_RATING_PARAMS.heatingType]);
  if ((HVAC_HEATING_TYPES as readonly string[]).includes(typed)) return { value: typed as HvacHeatingType, from: "heating_type parameter" };
  for (const sec of input.sections) {
    const roleText = `${sec.role} ${sec.name}`.toLowerCase();
    if (!/heat|furnace|burner|strip/.test(roleText)) continue;
    const medium = heatingFromMedium(textOf(sec.params?.medium) || textOf(sec.params?.heating_type));
    const label = /\bsection\b/i.test(sec.name || "") ? sec.name : `${sec.name || sec.role} section`;
    if (medium) return { value: medium, from: `${label} medium` };
    const named = heatingFromWords(roleText);
    if (named) return { value: named, from: label };
  }
  for (const c of input.def.connectors) {
    const sys = String(c.systemKind ?? "").toLowerCase();
    if (/natural_gas|^gas$|fuel_gas|propane/.test(sys)) return { value: "gas", from: `${c.label ?? c.id} gas connector` };
    if (/heating_water|hot_water/.test(sys)) return { value: "hot_water", from: `${c.label ?? c.id} heating-water connector` };
  }
  const named = heatingFromWords(`${input.def.familyName} ${input.def.typeName} ${input.def.description ?? ""}`.toLowerCase());
  return named ? { value: named, from: "part type name" } : undefined;
}

/** Everything the energy export takes from a unit's product data. */
export function readHvacProductData(input: HvacProductDataInput): HvacProductData {
  const heatingType = readHeatingType(input);
  const coolingCapacityW = first(input, [
    [HVAC_RATING_PARAMS.coolingCapacityBtuh, BTUH_TO_W],
    ["cooling_btuh", BTUH_TO_W],
    ["cooling_mbh", 1000 * BTUH_TO_W],
    ["cooling_tons", W_PER_TON],
    ["rated_cooling_tons", W_PER_TON],
    ["cooling_kw", 1000],
  ]);
  const heatingCapacityW = first(input, [
    [HVAC_RATING_PARAMS.heatingCapacityBtuh, BTUH_TO_W],
    ["heating_mbh", 1000 * BTUH_TO_W],
    ["heating_output_btuh", BTUH_TO_W],
    ["heating_kw", 1000],
    ["heater_kw", 1000],
  ]);
  const heatingInputW = first(input, [
    ["input_mbh", 1000 * BTUH_TO_W],
    ["heating_input_btuh", BTUH_TO_W],
    // The built-in rooftop unit labels heating_btuh "Heating input".
    ["heating_btuh", BTUH_TO_W],
  ]);
  const supplementalHeatW = first(input, [[HVAC_RATING_PARAMS.supplementalHeatKw, 1000], ["strip_heat_kw", 1000]]);
  const airflowM3s = first(input, [
    [HVAC_RATING_PARAMS.airflowCfm, CFM_TO_M3S],
    ["supply_cfm", CFM_TO_M3S],
    ["design_airflow_cfm", CFM_TO_M3S],
    ["airflow_cfm", CFM_TO_M3S],
    ["airflow", CFM_TO_M3S],
  ]);
  const outdoorAirM3s = first(input, [[HVAC_RATING_PARAMS.outdoorAirCfm, CFM_TO_M3S], ["oa_cfm", CFM_TO_M3S], ["outdoor_air_cfm", CFM_TO_M3S]]);
  const afue = readParam(input, HVAC_RATING_PARAMS.afue);
  const burnerFraction = first(input, [["burner_efficiency", 1], ["heating_efficiency", 1], ["thermal_efficiency", 1]]);
  const burnerEfficiency: Sourced<number> | undefined = afue
    ? { value: afue.value > 1 ? afue.value / 100 : afue.value, from: afue.from }
    : burnerFraction
      ? { value: burnerFraction.value > 1 ? burnerFraction.value / 100 : burnerFraction.value, from: burnerFraction.from }
      : heatingCapacityW && heatingInputW && heatingType?.value === "gas"
        ? { value: heatingCapacityW.value / heatingInputW.value, from: `${heatingCapacityW.from} / ${heatingInputW.from}` }
        : undefined;
  const economizer = productEconomizer(input);
  return {
    ...(heatingType ? { heatingType } : {}),
    ...(coolingCapacityW ? { coolingCapacityW } : {}),
    ...(heatingCapacityW ? { heatingCapacityW } : {}),
    ...(heatingInputW ? { heatingInputW } : {}),
    ...(supplementalHeatW ? { supplementalHeatW } : {}),
    ...(airflowM3s ? { airflowM3s } : {}),
    ...(outdoorAirM3s ? { outdoorAirM3s } : {}),
    ...optional("seer2", readParam(input, HVAC_RATING_PARAMS.seer2)),
    ...optional("eer2", readParam(input, HVAC_RATING_PARAMS.eer2)),
    ...optional("hspf2", readParam(input, HVAC_RATING_PARAMS.hspf2)),
    ...optional("eer", readParam(input, HVAC_RATING_PARAMS.eer)),
    ...optional("cop47", readParam(input, HVAC_RATING_PARAMS.cop47)),
    ...optional("coolingCop", first(input, [["cooling_cop", 1], ["rated_cop", 1]], /cool|dx/)),
    ...optional("heatingCop", readParam(input, "heating_cop")),
    ...(burnerEfficiency && burnerEfficiency.value > 0 && burnerEfficiency.value <= 1 ? { burnerEfficiency } : {}),
    ...(economizer ? { economizer } : {}),
  };
}

function optional<K extends string, V>(key: K, v: V | undefined): { [P in K]?: V } {
  return (v === undefined ? {} : { [key]: v }) as { [P in K]?: V };
}

/** How a unit's ratings were tested: the AHRI 2023 to legacy factors differ by configuration. */
export type HvacRatingConfiguration = "ducted_split" | "packaged" | "ductless";

const SEER2_PER_SEER = 0.95;
const EER2_PER_EER = 0.95;
const HSPF2_PER_HSPF: Record<HvacRatingConfiguration, number> = { ducted_split: 0.85, packaged: 0.84, ductless: 0.9 };
const SMALL_UNIT_BTUH = 65_000;

/** A converted efficiency: the EnergyPlus input, the rating it came from and how. */
export interface DerivedEfficiency {
  readonly cop: number;
  readonly detail: string;
}

const r2 = (v: number): number => Math.round(v * 100) / 100;

/** Gross cooling COP without the fan, from the unit's ratings; undefined when it states none. */
export function coolingCopFromRatings(data: HvacProductData, netCapacityW: number | undefined): DerivedEfficiency | undefined {
  if (data.coolingCop) return { cop: data.coolingCop.value, detail: `COP ${r2(data.coolingCop.value)} (${data.coolingCop.from})` };
  const qBtuh = netCapacityW !== undefined ? netCapacityW / BTUH_TO_W : undefined;
  const fromSeer = (): DerivedEfficiency | undefined => {
    if (!data.seer2) return undefined;
    const seer = data.seer2.value / SEER2_PER_SEER;
    const cop = -0.0076 * seer * seer + 0.3796 * seer;
    return { cop, detail: `SEER2 ${r2(data.seer2.value)} → SEER ${r2(seer)} → COP ${r2(cop)} (90.1 App. G G-1)` };
  };
  const fromEer = (eer: number, label: string): DerivedEfficiency | undefined => {
    if (qBtuh === undefined) return undefined;
    const cop = 7.84e-8 * eer * qBtuh + 0.338 * eer;
    return { cop, detail: `${label} → COP ${r2(cop)} (90.1 App. G G-2)` };
  };
  const eer2 = data.eer2 ? fromEer(data.eer2.value / EER2_PER_EER, `EER2 ${r2(data.eer2.value)} → EER ${r2(data.eer2.value / EER2_PER_EER)}`) : undefined;
  const eer = data.eer ? fromEer(data.eer.value, `EER ${r2(data.eer.value)}`) : undefined;
  const small = qBtuh === undefined || qBtuh < SMALL_UNIT_BTUH;
  return small ? (fromSeer() ?? eer2 ?? eer) : (eer2 ?? eer ?? fromSeer());
}

/** Gross heat-pump heating COP without the fan, from the unit's ratings; undefined when it states none. */
export function heatingCopFromRatings(
  data: HvacProductData,
  netCoolingCapacityW: number | undefined,
  configuration: HvacRatingConfiguration,
): DerivedEfficiency | undefined {
  if (data.heatingCop) return { cop: data.heatingCop.value, detail: `COP ${r2(data.heatingCop.value)} (${data.heatingCop.from})` };
  const qBtuh = netCoolingCapacityW !== undefined ? netCoolingCapacityW / BTUH_TO_W : undefined;
  if (data.hspf2 && (qBtuh === undefined || qBtuh < SMALL_UNIT_BTUH || !data.cop47)) {
    const hspf = data.hspf2.value / HSPF2_PER_HSPF[configuration];
    const cop = -0.0296 * hspf * hspf + 0.7134 * hspf;
    return { cop, detail: `HSPF2 ${r2(data.hspf2.value)} → HSPF ${r2(hspf)} (${configuration.replace("_", " ")}) → COP ${r2(cop)} (90.1 App. G G-3)` };
  }
  if (data.cop47 && qBtuh !== undefined) {
    const cop = 1.48e-7 * data.cop47.value * qBtuh + 1.062 * data.cop47.value;
    return { cop, detail: `COP47 ${r2(data.cop47.value)} → COP ${r2(cop)} (90.1 App. G G-4)` };
  }
  return undefined;
}

/** Supply fan power at rated airflow, W. */
export function fanPowerW(airflowM3s: number, pressureRisePa: number, totalEfficiency: number): number {
  return (airflowM3s * pressureRisePa) / Math.max(0.05, totalEfficiency);
}

/**
 * EnergyPlus's accepted range of rated airflow per watt of gross DX capacity
 * (DXCoils: 0.00004027 to 0.00006041 m³/s per W, about 300 to 450 cfm/ton).
 * A hard-sized coil outside it stops the simulation.
 */
export const DX_FLOW_PER_W_MIN = 0.00004027;
export const DX_FLOW_PER_W_MAX = 0.00006041;

export function dxFlowRatioOk(airflowM3s: number, grossCapacityW: number): boolean {
  if (!(grossCapacityW > 0)) return false;
  const r = airflowM3s / grossCapacityW;
  return r >= DX_FLOW_PER_W_MIN && r <= DX_FLOW_PER_W_MAX;
}

/** cfm per ton on the same gross basis as the DX airflow check. */
export function cfmPerTon(airflowM3s: number, grossCapacityW: number): number {
  return Math.round((airflowM3s / CFM_TO_M3S) / (grossCapacityW / W_PER_TON));
}

/** Formatting for report rows: "24,000 Btu/h", "800 cfm". */
export function btuhText(w: number): string {
  return `${Math.round(w / BTUH_TO_W).toLocaleString("en-US")} Btu/h`;
}
export function cfmText(m3s: number): string {
  return `${Math.round(m3s / CFM_TO_M3S).toLocaleString("en-US")} cfm`;
}
