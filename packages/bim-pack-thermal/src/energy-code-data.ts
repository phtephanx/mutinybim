// SPDX-License-Identifier: Apache-2.0

import { evaluatePerformanceCurve, paramValue, type ParamValue, type PartSection, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { convert } from "@permitzip/bim-units";
import { DX_RATING_POINT, coolingCapacityAt, readCoolingCapacityTables, topCoolingStage } from "./epjson/cooling-capacity-table";
import { ECONOMIZER_TYPES, statedEconomizerType, HVAC_HEATING_TYPES, HVAC_RATING_PARAM_DEFS, HVAC_RATING_PARAMS, readHeatingType, type HvacHeatingType, type Sourced } from "./epjson/hvac-product-data";
import { economizerHighLimit, sectionEconomizer, unitSections, type EconomizerHighLimit } from "./epjson/unit-sections";

/**
 * What a mechanical energy-code check reads from a unit: the ratings the
 * energy model already uses (`HVAC_RATING_PARAMS`), and the options, dampers,
 * fans and controls below. A script sets them with `PartBuilder.energyCodeData`.
 *
 * Nothing is inferred from a description, a name or nominal tons. A value the
 * product data doesn't state stays unstated, and the check says so.
 */
export const ENERGY_CODE_PARAMS = {
  equipmentClass: "equipment_class",
  ieer: "ieer",
  cop17: "cop17",
  zoning: "system_zoning",
  economizer: HVAC_RATING_PARAMS.economizer,
  economizerHighLimit: "economizer_high_limit",
  economizerHighLimitF: HVAC_RATING_PARAMS.economizerHighLimitF,
  economizerHighLimitBtuLb: HVAC_RATING_PARAMS.economizerHighLimitBtuLb,
  economizerRelief: "economizer_relief",
  economizerFaultDetection: "economizer_fault_detection",
  modulatingOutdoorDamper: "modulating_outdoor_damper",
  demandControlVentilation: "demand_control_ventilation",
  energyRecoveryRatioPct: "energy_recovery_ratio_pct",
  exhaustAirCfm: "exhaust_air_cfm",
  outdoorDamperMotorized: "outdoor_damper_motorized",
  outdoorDamperLeakage: "outdoor_damper_leakage_cfm_ft2",
  exhaustDamperMotorized: "exhaust_damper_motorized",
  exhaustDamperLeakage: "exhaust_damper_leakage_cfm_ft2",
  exhaustDamperMinIn: "exhaust_damper_min_dimension_in",
  fanMotorHp: "fan_system_motor_hp",
  fanBhp: "fan_system_bhp",
  fanPressureAdjustmentHp: "fan_pressure_adjustment_hp",
  fanVolumeControl: "fan_volume_control",
  fanLowSpeedPct: "fan_low_speed_pct",
  fanLowPowerPct: "fan_low_power_pct",
  automaticStart: "automatic_start",
  setbackControl: "setback_control",
  supplementalHeatLockout: "supplemental_heat_lockout",
  exceptions: "energy_code_exceptions",
} as const;
export type EnergyCodeKey = keyof typeof ENERGY_CODE_PARAMS;

export const HVAC_EQUIPMENT_CLASSES = ["split_air_conditioner", "packaged_air_conditioner", "split_heat_pump", "packaged_heat_pump", "ptac", "pthp", "other"] as const;
export type HvacEquipmentClass = (typeof HVAC_EQUIPMENT_CLASSES)[number];
export const HIGH_LIMIT_TYPES = ["fixed_dry_bulb", "differential_dry_bulb", "fixed_enthalpy_fixed_dry_bulb", "differential_enthalpy_fixed_dry_bulb"] as const;
export type HighLimitType = (typeof HIGH_LIMIT_TYPES)[number];
export const SYSTEM_ZONINGS = ["single_zone", "multiple_zone"] as const;
export { ECONOMIZER_TYPES };
export const ECONOMIZER_RELIEFS = ["none", "barometric", "powered"] as const;
/** `single_zone_variable` is variable volume serving one zone: the fan power limit treats it as constant volume. */
export const FAN_VOLUME_CONTROLS = ["constant", "single_zone_variable", "multiple_zone_variable"] as const;

export interface EnergyCodeParamDef {
  readonly name: string;
  readonly label: string;
  readonly kind: "number" | "choice" | "boolean" | "text";
  readonly unit?: "cfm" | "percent" | "hp" | "none";
  readonly max?: number;
  readonly choices?: readonly string[];
}
const P = ENERGY_CODE_PARAMS;
const number = (name: string, label: string, max: number, unit: EnergyCodeParamDef["unit"] = "none"): EnergyCodeParamDef => ({ name, label, kind: "number", unit, max });
const choice = (name: string, label: string, choices: readonly string[]): EnergyCodeParamDef => ({ name, label, kind: "choice", choices });
const yesNo = (name: string, label: string): EnergyCodeParamDef => ({ name, label, kind: "boolean" });

/** A parameter the energy model reads too, as it defines it. */
const rating = (d: (typeof HVAC_RATING_PARAM_DEFS)[number]): EnergyCodeParamDef => ({ name: d.name, label: d.label, kind: d.kind, ...(d.max !== undefined ? { max: d.max } : {}), ...(d.choices ? { choices: d.choices } : {}) });

/** Every parameter with its label and unit, in the order a schedule lists them. */
export const ENERGY_CODE_PARAM_DEFS: readonly EnergyCodeParamDef[] = [
  choice(P.equipmentClass, "Equipment class", HVAC_EQUIPMENT_CLASSES),
  number(P.ieer, "IEER (AHRI 340/360)", 60),
  number(P.cop17, "Heating COP at 17 °F", 10),
  choice(P.zoning, "Zones served", SYSTEM_ZONINGS),
  choice(P.economizer, "Economizer", ECONOMIZER_TYPES),
  choice(P.economizerHighLimit, "Economizer high-limit control", HIGH_LIMIT_TYPES),
  ...HVAC_RATING_PARAM_DEFS.filter((d) => d.name === P.economizerHighLimitF || d.name === P.economizerHighLimitBtuLb).map(rating),
  choice(P.economizerRelief, "Economizer relief", ECONOMIZER_RELIEFS),
  yesNo(P.economizerFaultDetection, "Economizer fault detection"),
  yesNo(P.modulatingOutdoorDamper, "Automatic modulating outdoor damper"),
  yesNo(P.demandControlVentilation, "Demand control ventilation"),
  number(P.energyRecoveryRatioPct, "Enthalpy recovery ratio (0 for no energy recovery)", 100, "percent"),
  number(P.exhaustAirCfm, "Exhaust or relief design airflow", 1_000_000, "cfm"),
  yesNo(P.outdoorDamperMotorized, "Outdoor air damper motorized"),
  number(P.outdoorDamperLeakage, "Outdoor air damper leakage at 1 in. w.g., cfm/ft²", 1000),
  yesNo(P.exhaustDamperMotorized, "Exhaust or relief damper motorized"),
  number(P.exhaustDamperLeakage, "Exhaust or relief damper leakage at 1 in. w.g., cfm/ft²", 1000),
  number(P.exhaustDamperMinIn, "Exhaust or relief damper, smaller dimension, in.", 1000),
  number(P.fanMotorHp, "Fan system motor nameplate, all fans", 10_000, "hp"),
  number(P.fanBhp, "Fan system brake horsepower, all fans", 10_000, "hp"),
  { name: P.fanPressureAdjustmentHp, label: "Fan pressure adjustment A, brake horsepower", kind: "number", unit: "hp", max: 10_000 },
  choice(P.fanVolumeControl, "Fan volume control", FAN_VOLUME_CONTROLS),
  number(P.fanLowSpeedPct, "Fan low speed, percent of full speed", 100, "percent"),
  number(P.fanLowPowerPct, "Fan power at low speed, percent of full", 100, "percent"),
  yesNo(P.automaticStart, "Automatic (optimum) start control"),
  yesNo(P.setbackControl, "Off-hour setback and seven-day schedule"),
  yesNo(P.supplementalHeatLockout, "Supplementary electric heat lockout"),
  { name: P.exceptions, label: "Energy code exceptions claimed", kind: "text" },
];

/** Every parameter the check reads, by stored name. */
export const ENERGY_CODE_INPUT_DEFS: readonly EnergyCodeParamDef[] = [
  ...HVAC_RATING_PARAM_DEFS.filter((d) => !ENERGY_CODE_PARAM_DEFS.some((e) => e.name === d.name)).map(rating),
  ...ENERGY_CODE_PARAM_DEFS,
];

/** Why a value can't be this parameter's, or null when it can. */
export function energyCodeValueIssue(def: EnergyCodeParamDef, v: unknown): string | null {
  switch (def.kind) {
    case "number":
      // Only the fan adjustment can be negative: the code deducts for units without heat.
      if (typeof v !== "number" || !Number.isFinite(v) || (v < 0 && def.name !== P.fanPressureAdjustmentHp)) return `${def.name} is a number, zero or more`;
      return def.max !== undefined && v > def.max ? `${def.name} is at most ${def.max}` : null;
    case "choice":
      return typeof v === "string" && (def.choices ?? []).includes(v) ? null : `${def.name} is one of ${(def.choices ?? []).join(", ")}`;
    case "boolean":
      return typeof v === "boolean" ? null : `${def.name} is true or false`;
    case "text":
      return typeof v === "string" ? null : `${def.name} is text`;
  }
}

/** An exception claimed for a unit: `<group>:<name>`. The project's code lists the ones it has; the check reports one it doesn't. */
export const ENERGY_CODE_EXCEPTION_ID = /^[a-z][a-z0-9_]*:[a-z0-9][a-z0-9_]*$/;

/** Rated cooling capacity, or why there is none. `grossBtuh` is a gross table reading: the net rating is lower by the fan's heat. */
export type RatedCooling =
  | { readonly kind: "rated"; readonly btuh: number; readonly from: string }
  | { readonly kind: "gross_only"; readonly grossBtuh: number; readonly from: string; readonly reason: string }
  | { readonly kind: "unknown"; readonly reason: string };

/** A unit's facts for the check. A field left out isn't stated on the product. Capacities Btu/h, airflows cfm. */
export interface EnergyCodeUnitData {
  readonly cooling: RatedCooling;
  readonly heatingType?: Sourced<HvacHeatingType>;
  readonly equipmentClass?: Sourced<HvacEquipmentClass>;
  readonly heatingBtuh?: Sourced<number>;
  readonly supplementalHeatKw?: Sourced<number>;
  readonly supplyCfm?: Sourced<number>;
  readonly outdoorCfm?: Sourced<number>;
  readonly seer2?: Sourced<number>;
  readonly eer?: Sourced<number>;
  readonly ieer?: Sourced<number>;
  readonly hspf2?: Sourced<number>;
  readonly cop47?: Sourced<number>;
  readonly cop17?: Sourced<number>;
  readonly afue?: Sourced<number>;
  readonly zoning?: Sourced<(typeof SYSTEM_ZONINGS)[number]>;
  readonly economizer?: Sourced<(typeof ECONOMIZER_TYPES)[number]>;
  readonly highLimit?: Sourced<HighLimitType>;
  readonly highLimitF?: Sourced<number>;
  readonly highLimitBtuLb?: Sourced<number>;
  readonly relief?: Sourced<(typeof ECONOMIZER_RELIEFS)[number]>;
  readonly faultDetection?: Sourced<boolean>;
  readonly modulatingOutdoorDamper?: Sourced<boolean>;
  readonly demandControlVentilation?: Sourced<boolean>;
  readonly energyRecoveryRatioPct?: Sourced<number>;
  readonly exhaustCfm?: Sourced<number>;
  readonly outdoorDamperMotorized?: Sourced<boolean>;
  readonly outdoorDamperLeakage?: Sourced<number>;
  readonly exhaustDamperMotorized?: Sourced<boolean>;
  readonly exhaustDamperLeakage?: Sourced<number>;
  readonly exhaustDamperMinIn?: Sourced<number>;
  readonly fanMotorHp?: Sourced<number>;
  readonly fanBhp?: Sourced<number>;
  readonly fanPressureAdjustmentHp?: Sourced<number>;
  readonly fanVolumeControl?: Sourced<(typeof FAN_VOLUME_CONTROLS)[number]>;
  readonly fanLowSpeedPct?: Sourced<number>;
  readonly fanLowPowerPct?: Sourced<number>;
  readonly automaticStart?: Sourced<boolean>;
  readonly setbackControl?: Sourced<boolean>;
  readonly supplementalHeatLockout?: Sourced<boolean>;
  readonly exceptions: readonly string[];
  /** Values that can't be read, in words. They count as not stated. */
  readonly issues: readonly string[];
}

export interface EnergyCodeDataInput {
  readonly def: PartTypeDefinition;
  readonly values?: Readonly<Record<string, ParamValue>>;
  readonly sections?: readonly PartSection[];
  /** Values given for this check by parameter name. They win over the product's. */
  readonly given?: Readonly<Record<string, ParamValue>>;
}

/** What a unit states under a parameter name: given for the check, on the part, on its type, or on a section. */
export function statedUnitValue(input: EnergyCodeDataInput, name: string): Sourced<ParamValue> | undefined {
  const given = input.given?.[name];
  if (given !== undefined) return { value: given, from: `${name}, given for this check` };
  const own = paramValue(input.def, input.values ?? {}, name);
  if (own !== undefined) return { value: own, from: name };
  for (const s of input.sections ?? []) {
    const v = s.params?.[name];
    if (v !== undefined) return { value: v as ParamValue, from: `${s.name || s.role} section ${name}` };
  }
  return undefined;
}

/** The unit's published net cooling capacity. Nominal tons are not a rating. */
function ratedCooling(input: EnergyCodeDataInput, numberOf: (name: string) => Sourced<number> | undefined): RatedCooling {
  for (const [name, factor] of [[HVAC_RATING_PARAMS.coolingCapacityBtuh, 1], ["cooling_btuh", 1], ["cooling_mbh", 1000], ["cooling_kw", convert(1, "kW", "Btu/h")]] as const) {
    const v = numberOf(name);
    if (v && v.value > 0) return { kind: "rated", btuh: v.value * factor, from: v.from };
  }
  const { tables, issues } = readCoolingCapacityTables({ def: input.def, values: input.values ?? {} });
  if (tables) {
    const top = topCoolingStage(tables);
    const point = { airflowCfm: top.airflowCfm, ...DX_RATING_POINT };
    const reading = coolingCapacityAt(top, point);
    if (!reading.ok) return { kind: "unknown", reason: `the capacity table doesn't reach the rating point (${reading.reason}). State the rated net capacity (cooling_capacity_btuh)` };
    const from = `${tables.source}, stage ${top.stage} at 80/67 °F entering, 95 °F outdoor`;
    if (top.basis === "gross") return { kind: "gross_only", grossBtuh: Math.round(reading.grossTotalBtuh * 10) / 10, from, reason: "the capacity table is gross, before the fan's heat. State the rated net capacity (cooling_capacity_btuh)" };
    // The table's own published net number at this point.
    const fanW = top.fan ? evaluatePerformanceCurve(top.fan, top.airflowCfm) : null;
    if (fanW === null) return { kind: "unknown", reason: "the capacity table has no fan power at its rated airflow. State the rated net capacity (cooling_capacity_btuh)" };
    const fanBtuh = convert(fanW, "W", "Btu/h");
    return { kind: "rated", btuh: reading.grossTotalBtuh - fanBtuh, from };
  }
  if (issues[0]) return { kind: "unknown", reason: `the capacity table can't be read: ${issues[0]}` };
  const tons = numberOf("cooling_tons") ?? numberOf("rated_cooling_tons");
  return { kind: "unknown", reason: tons ? `only ${tons.value} nominal tons are stated. A nominal size isn't the rated capacity: state cooling_capacity_btuh` : "no rated cooling capacity is stated (cooling_capacity_btuh)" };
}

/** Everything the energy-code check takes from one unit. */
export function readEnergyCodeUnitData(input: EnergyCodeDataInput): EnergyCodeUnitData {
  const issues: string[] = [];
  const values = input.values ?? {};
  const raw = (name: string): Sourced<ParamValue> | undefined => statedUnitValue(input, name);
  const typed = <T extends ParamValue>(name: string): Sourced<T> | undefined => {
    const v = raw(name);
    const def = ENERGY_CODE_INPUT_DEFS.find((d) => d.name === name);
    if (!v || !def || v.value === "") return undefined;
    const issue = energyCodeValueIssue(def, v.value);
    if (issue) return void issues.push(`${issue}, not ${JSON.stringify(v.value)}`);
    return v as Sourced<T>;
  };
  /** The economizer a value states, else the one the unit's sections show the energy model. The two must agree. */
  const economizer = (): Sourced<(typeof ECONOMIZER_TYPES)[number]> | undefined => {
    const v = raw(P.economizer);
    const kind = statedEconomizerType(v?.value);
    const stated = v && kind !== undefined ? { value: kind, from: v.from } : typed<(typeof ECONOMIZER_TYPES)[number]>(P.economizer);
    if (input.given?.[P.economizer] !== undefined || (v && v.value !== "" && !stated)) return stated;
    const shown = sectionEconomizer(unitSections(input.def));
    if (shown === undefined) return stated;
    if (!stated) return { value: shown ? "air" : "none", from: "outdoor air section" };
    if (shown ? stated.value === "air" : stated.value !== "air") return stated;
    return void issues.push(`economizer is "${stated.value}" (${stated.from}), but the unit's sections show ${shown ? "an air economizer" : "no air economizer"}`);
  };
  /** A setting on the outdoor air damper wins over the unit's own, as it does in the energy model. */
  const onSections = economizerHighLimit(unitSections(input.def), () => undefined);
  if ("invalid" in onSections) issues.push(`${onSections.invalid} on the unit's outdoor air section isn't a setting it can have`);
  const highLimit = (name: string, key: keyof EconomizerHighLimit): Sourced<number> | undefined => {
    if (input.given?.[name] !== undefined) return typed<number>(name);
    if ("invalid" in onSections) return onSections.invalid === name ? undefined : typed<number>(name);
    const set = onSections[key];
    return set !== undefined ? { value: set, from: "outdoor air section" } : typed<number>(name);
  };
  const numberOf = (name: string): Sourced<number> | undefined => {
    const v = raw(name);
    return typeof v?.value === "number" && Number.isFinite(v.value) ? { value: v.value, from: v.from } : undefined;
  };
  const firstOf = (names: readonly string[]): Sourced<number> | undefined => {
    for (const n of names) {
      const v = numberOf(n);
      if (v && v.value >= 0) return v;
    }
    return undefined;
  };
  const exceptions: string[] = [];
  for (const id of (typed<string>(P.exceptions)?.value ?? "").split(/[\s,;]+/).filter(Boolean)) {
    if (ENERGY_CODE_EXCEPTION_ID.test(id)) exceptions.push(id);
    else issues.push(`"${id}" isn't an exception. Write group:name, as the code lists it`);
  }
  // The heating type only when a value states it: a word in the type's name isn't product data.
  const givenHeating = input.given?.[HVAC_RATING_PARAMS.heatingType];
  const heating = typeof givenHeating === "string" && (HVAC_HEATING_TYPES as readonly string[]).includes(givenHeating)
    ? { value: givenHeating as HvacHeatingType, from: "heating_type, given for this check" }
    : readHeatingType({ def: input.def, values, sections: input.sections ?? [] });
  const heatingType = heating?.from === "part type name" ? undefined : heating;
  const heatingBtuh = numberOf(HVAC_RATING_PARAMS.heatingCapacityBtuh) ?? scaled(numberOf("heating_mbh"), 1000);
  const data = {
    heatingType,
    equipmentClass: typed<HvacEquipmentClass>(P.equipmentClass),
    heatingBtuh,
    supplementalHeatKw: firstOf([HVAC_RATING_PARAMS.supplementalHeatKw, "strip_heat_kw"]),
    supplyCfm: firstOf([HVAC_RATING_PARAMS.airflowCfm, "supply_cfm", "design_airflow_cfm", "airflow_cfm", "airflow"]),
    outdoorCfm: firstOf([HVAC_RATING_PARAMS.outdoorAirCfm, "oa_cfm", "outdoor_air_cfm"]),
    seer2: typed<number>(HVAC_RATING_PARAMS.seer2),
    eer: typed<number>(HVAC_RATING_PARAMS.eer),
    ieer: typed<number>(P.ieer),
    hspf2: typed<number>(HVAC_RATING_PARAMS.hspf2),
    cop47: typed<number>(HVAC_RATING_PARAMS.cop47),
    cop17: typed<number>(P.cop17),
    afue: typed<number>(HVAC_RATING_PARAMS.afue),
    zoning: typed<(typeof SYSTEM_ZONINGS)[number]>(P.zoning),
    economizer: economizer(),
    highLimit: typed<HighLimitType>(P.economizerHighLimit),
    highLimitF: highLimit(P.economizerHighLimitF, "dryBulbF"),
    highLimitBtuLb: highLimit(P.economizerHighLimitBtuLb, "enthalpyBtuLb"),
    relief: typed<(typeof ECONOMIZER_RELIEFS)[number]>(P.economizerRelief),
    faultDetection: typed<boolean>(P.economizerFaultDetection),
    modulatingOutdoorDamper: typed<boolean>(P.modulatingOutdoorDamper),
    demandControlVentilation: typed<boolean>(P.demandControlVentilation),
    energyRecoveryRatioPct: typed<number>(P.energyRecoveryRatioPct),
    exhaustCfm: typed<number>(P.exhaustAirCfm),
    outdoorDamperMotorized: typed<boolean>(P.outdoorDamperMotorized),
    outdoorDamperLeakage: typed<number>(P.outdoorDamperLeakage),
    exhaustDamperMotorized: typed<boolean>(P.exhaustDamperMotorized),
    exhaustDamperLeakage: typed<number>(P.exhaustDamperLeakage),
    exhaustDamperMinIn: typed<number>(P.exhaustDamperMinIn),
    fanMotorHp: typed<number>(P.fanMotorHp),
    fanBhp: typed<number>(P.fanBhp),
    fanPressureAdjustmentHp: typed<number>(P.fanPressureAdjustmentHp),
    fanVolumeControl: typed<(typeof FAN_VOLUME_CONTROLS)[number]>(P.fanVolumeControl),
    fanLowSpeedPct: typed<number>(P.fanLowSpeedPct),
    fanLowPowerPct: typed<number>(P.fanLowPowerPct),
    automaticStart: typed<boolean>(P.automaticStart),
    setbackControl: typed<boolean>(P.setbackControl),
    supplementalHeatLockout: typed<boolean>(P.supplementalHeatLockout),
  };
  return { ...(Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) as Partial<typeof data>), cooling: ratedCooling(input, numberOf), exceptions, issues } as EnergyCodeUnitData;
}

function scaled(v: Sourced<number> | undefined, factor: number): Sourced<number> | undefined {
  return v && { value: v.value * factor, from: v.from };
}
