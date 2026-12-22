// SPDX-License-Identifier: Apache-2.0
import type { ProvisionFact, ProvisionScope, ProvisionSubject, ProvisionValue, ProvisionVocabulary } from "@permitzip/bim-calc";
import { ENERGY_CODE_PARAMS as P, HVAC_RATING_PARAMS as R, type EnergyCodeUnitData, type Sourced } from "@permitzip/bim-pack-thermal";

/**
 * What an energy code's formulas may read about a cooling unit and its
 * project. Facts only: no limit, section or edition lives here. A fact is
 * named by the product parameter that states it, so a script that writes
 * `ieer` on a unit and a code that reads `{unit.ieer}` agree. A code that needs
 * something else declares it (`facts`) and it is read from the parameter of
 * that name.
 */

type DataKey = Exclude<keyof EnergyCodeUnitData, "cooling" | "exceptions" | "issues">;
type Shape = readonly [name: string, label: string, type: ProvisionFact["type"], unit?: string];
const UNIT_FACTS: Readonly<Record<DataKey, Shape>> = {
  heatingType: [R.heatingType, "heating type", "text"],
  equipmentClass: [P.equipmentClass, "equipment class", "text"],
  heatingBtuh: [R.heatingCapacityBtuh, "rated heating", "quantity", "Btu/h"],
  supplementalHeatKw: [R.supplementalHeatKw, "supplementary electric heat", "quantity", "kW"],
  supplyCfm: [R.airflowCfm, "supply air", "quantity", "cfm"],
  outdoorCfm: [R.outdoorAirCfm, "outdoor air", "quantity", "cfm"],
  seer2: [R.seer2, "SEER2", "quantity"],
  eer: [R.eer, "EER", "quantity"],
  ieer: [P.ieer, "IEER", "quantity"],
  hspf2: [R.hspf2, "HSPF2", "quantity"],
  cop47: [R.cop47, "COP at 47 °F", "quantity"],
  cop17: [P.cop17, "COP at 17 °F", "quantity"],
  afue: [R.afue, "AFUE or thermal efficiency", "quantity", "%"],
  zoning: [P.zoning, "zones served", "text"],
  economizer: [P.economizer, "economizer", "text"],
  highLimit: [P.economizerHighLimit, "high-limit control", "text"],
  highLimitF: [P.economizerHighLimitF, "high-limit dry bulb", "quantity", "degF"],
  highLimitBtuLb: [P.economizerHighLimitBtuLb, "high-limit enthalpy", "quantity", "Btu/lb"],
  relief: [P.economizerRelief, "relief", "text"],
  faultDetection: [P.economizerFaultDetection, "fault detection", "boolean"],
  modulatingOutdoorDamper: [P.modulatingOutdoorDamper, "modulating outdoor damper", "boolean"],
  demandControlVentilation: [P.demandControlVentilation, "demand control ventilation", "boolean"],
  energyRecoveryRatioPct: [P.energyRecoveryRatioPct, "enthalpy recovery ratio", "quantity", "%"],
  exhaustCfm: [P.exhaustAirCfm, "exhaust or relief air", "quantity", "cfm"],
  outdoorDamperMotorized: [P.outdoorDamperMotorized, "outdoor damper motorized", "boolean"],
  outdoorDamperLeakage: [P.outdoorDamperLeakage, "outdoor damper leakage at 1 in. w.g.", "quantity", "cfm/ft2"],
  exhaustDamperMotorized: [P.exhaustDamperMotorized, "exhaust damper motorized", "boolean"],
  exhaustDamperLeakage: [P.exhaustDamperLeakage, "exhaust damper leakage at 1 in. w.g.", "quantity", "cfm/ft2"],
  exhaustDamperMinIn: [P.exhaustDamperMinIn, "exhaust damper smaller dimension", "quantity", "in"],
  fanMotorHp: [P.fanMotorHp, "fan system motors", "quantity", "hp"],
  fanBhp: [P.fanBhp, "fan system brake horsepower", "quantity", "hp"],
  fanPressureAdjustmentHp: [P.fanPressureAdjustmentHp, "fan pressure adjustment", "quantity", "hp"],
  fanVolumeControl: [P.fanVolumeControl, "fan volume control", "text"],
  fanLowSpeedPct: [P.fanLowSpeedPct, "fan low speed", "quantity", "%"],
  fanLowPowerPct: [P.fanLowPowerPct, "fan power at low speed", "quantity", "%"],
  automaticStart: [P.automaticStart, "automatic start", "boolean"],
  setbackControl: [P.setbackControl, "setback control", "boolean"],
  supplementalHeatLockout: [P.supplementalHeatLockout, "supplementary heat lockout", "boolean"],
};
const DATA_KEYS = Object.keys(UNIT_FACTS) as readonly DataKey[];
const unitFact = ([name, label, type, unit]: Shape): ProvisionFact => ({ name: `unit.${name}`, label, type, ...(unit ? { unit } : {}), ask: `the ${label} (${name})` });

const COOLING = `unit.${R.coolingCapacityBtuh}`;
/** A gross table reading: the net rating is lower by the fan's heat, so it can settle "below" and never "at or above". */
const COOLING_AT_MOST = "unit.cooling_at_most";

export const HVAC_UNIT_VOCABULARY: ProvisionVocabulary = {
  id: "mechanical.cooling_unit",
  item: "unit",
  facts: [
    { name: COOLING, label: "rated cooling", type: "quantity", unit: "Btu/h", ask: `the rated net cooling capacity (${R.coolingCapacityBtuh})` },
    { name: COOLING_AT_MOST, label: "cooling, at most", type: "quantity", unit: "Btu/h", ask: `the rated net cooling capacity (${R.coolingCapacityBtuh})` },
    ...DATA_KEYS.map((k) => unitFact(UNIT_FACTS[k])),
    { name: "project.climate_zone", label: "climate zone", type: "text", ask: "the climate zone" },
    { name: "project.occupancy", label: "occupancy", type: "text", ask: "the occupancy: group_r or all_other" },
    { name: "project.stories_above_grade", label: "stories above grade", type: "quantity", ask: "the stories above grade" },
    { name: "project.ventilation_hours_per_year", label: "ventilation hours a year", type: "quantity", ask: "the hours a year the ventilation runs" },
  ],
  relations: [
    {
      name: "rooms",
      row: "room",
      ask: "the rooms it serves, with their uses",
      fields: [
        { name: "area", label: "area", type: "quantity", unit: "ft2", ask: "the area" },
        { name: "people_per_1000_ft2", label: "people per 1,000 ft²", type: "quantity", ask: "the use, for its people per 1,000 ft²," },
      ],
    },
  ],
};

/** The project's energy code of record picks the set; `energy_code` records keep the project's own. */
export const ENERGY_CODE_SCOPE: ProvisionScope = { vocabulary: HVAC_UNIT_VOCABULARY, recordType: "energy_code", codeDomain: "energy" };

/** A room the unit serves. */
export interface ServedSpace {
  readonly name: string;
  readonly areaFt2: number | null;
  /** People per 1,000 ft² for the room's use (IMC Table 403.3.1.1). */
  readonly peoplePer1000Ft2: number | null;
}

export interface EnergyCodeUnitInput {
  readonly data: EnergyCodeUnitData;
  /** Rooms the model has on this unit, or null when it has none. */
  readonly spaces: readonly ServedSpace[] | null;
  /** Values for the facts the code declares itself, by parameter name. */
  readonly extra?: Readonly<Record<string, ProvisionValue>>;
}

/** One unit as the engine reads it. */
export function energyCodeSubject({ data, spaces, extra }: EnergyCodeUnitInput): ProvisionSubject {
  const { cooling } = data;
  const values: Record<string, ProvisionValue | undefined> = Object.fromEntries(DATA_KEYS.map((k) => [`unit.${UNIT_FACTS[k][0]}`, data[k] as Sourced<string | number | boolean> | undefined]));
  for (const [name, v] of Object.entries(extra ?? {})) values[`unit.${name}`] ??= v;
  if (cooling.kind === "rated") values[COOLING] = values[COOLING_AT_MOST] = { value: cooling.btuh, from: cooling.from };
  if (cooling.kind === "gross_only") values[COOLING_AT_MOST] = { value: cooling.grossBtuh, from: `${cooling.from}, gross` };
  return {
    values,
    ...(cooling.kind === "rated" ? {} : { missing: { [COOLING]: cooling.reason, [COOLING_AT_MOST]: cooling.reason } }),
    related: { rooms: spaces?.map((s) => ({ label: s.name, values: { area: s.areaFt2, people_per_1000_ft2: s.peoplePer1000Ft2 } })) ?? null },
    claims: data.exceptions,
  };
}

/** The project's side of the check. */
export interface EnergyCodeProject {
  /** Null when the project hasn't stated its zone. `zoneNote` says why or where it came from. */
  readonly climateZone: string | null;
  readonly zoneNote: string;
  readonly occupancy: "all_other" | "group_r";
  readonly storiesAboveGrade?: number;
  readonly ventilationHoursPerYear?: number;
  /** Values for the project facts the code declares itself. */
  readonly extra?: Readonly<Record<string, string | number | boolean>>;
}

export function energyCodeProjectSubject(p: EnergyCodeProject): ProvisionSubject {
  const known = (v: string | number | boolean | null | undefined, from?: string): ProvisionValue | undefined => (v === null || v === undefined ? undefined : { value: v, ...(from ? { from } : {}) });
  return {
    values: {
      ...Object.fromEntries(Object.entries(p.extra ?? {}).map(([k, value]) => [`project.${k}`, { value }])),
      "project.climate_zone": known(p.climateZone, p.zoneNote),
      "project.occupancy": known(p.occupancy),
      "project.stories_above_grade": known(p.storiesAboveGrade),
      "project.ventilation_hours_per_year": known(p.ventilationHoursPerYear),
    },
    ...(p.climateZone ? {} : { missing: { "project.climate_zone": p.zoneNote } }),
  };
}
