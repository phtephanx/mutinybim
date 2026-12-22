// SPDX-License-Identifier: Apache-2.0

import {
  elementsOfKind,
  loadAnchorOf,
  loadPointQuantities,
  pinnedUse,
  registeredPressureTargets,
  registeredVentilationReader,
  spaceLabel,
  spaceRoleOf,
  type ElementId,
  type ModelState,
  type Space,
} from "@permitzip/bim-kernel";
import {
  activePackSet,
  SPACE_USE_POINT,
  SPACE_USE_RATE_VALUE_POINT,
  type PackParameterSet,
  type SpaceUseRateTarget,
  type SpaceUseRateValue,
} from "@permitzip/bim-pack/runtime";
import { convert, to, toSI, unitAllowed } from "@permitzip/bim-units";

type SpaceUseCitation = SpaceUseRateValue["cite"];

/**
 * Single-source internal-load & thermal-basis layer for spaces.
 *
 * Unifies:
 *  1. Typed, human-editable space thermal parameters (`PARAMETER_SET_POINT` on `gen.space`)
 *     editable inline in Excel-style V2 schedules, the Inspector, IFC export, and `@permitzip/bim-script`.
 *  2. Extensible ASHRAE 90.1-2019 Table 9.6.1 space-by-space Lighting Power Densities (LPD)
 *     and separate Plug / Equipment Load Densities (EPD) contributed through the kernel's
 *     `SPACE_USE_RATE_POINT` / `SPACE_USE_RATE_VALUE_POINT` extension points so firm libraries
 *     and add-ons can override or extend them cleanly.
 *  3. One `resolveSpaceInternalLoads()` resolver consumed identically by the EnergyPlus 26.1
 *     `epJSON` compiler, the ASHRAE analytical design-day solver, `mech.thermal_design_day_loads`,
 *     the envelope/assumptions extractor (`M-303`), and live schedule field providers.
 */

// ---------------------------------------------------------------------------
// Canonical space thermal parameters (editable in schedules, Inspector & scripts)
// ---------------------------------------------------------------------------

/** Canonical `ElementCore.values` keys for per-space thermal design inputs (stored in canonical SI/unit). */
export const SPACE_THERMAL_PARAM = {
  /** Lighting power density override on `gen.space`, stored in W/m². */
  lightingWPerM2: "mechanical.lighting_w_per_m2",
  /** Plug / equipment load density override on `gen.space`, stored in W/m². */
  plugLoadWPerM2: "mechanical.plug_load_w_per_m2",
  /** Design-day outdoor air infiltration rate on `gen.space`, stored in ACH. */
  infiltrationAch: "mechanical.infiltration_ach",
  /** Cooling design thermostat setpoint on `gen.space`, stored in °C. */
  coolingSetpointC: "mechanical.cooling_setpoint_c",
  /** Heating design thermostat setpoint on `gen.space`, stored in °C. */
  heatingSetpointC: "mechanical.heating_setpoint_c",
  /** Share of the room's lighting heat its return air carries off at the lights, percent. Blank: none, all of it is a room load. */
  lightingToReturnPct: "mechanical.lighting_to_return_pct",
} as const;

/**
 * Flag a modeled shared return serving a room with a negative-pressure
 * target or exhaust requirement. Neither establishes a measured exhaust
 * rate or permission to recirculate. Leave the actual air balance open.
 */
export function sharedReturnReview(elements: ModelState["elements"], ids: readonly ElementId[]): string | null {
  const rooms = new Set(ids);
  if (rooms.size < 2) return null;
  const pressure = registeredPressureTargets();
  const reader = registeredVentilationReader();
  const labels: string[] = [];
  for (const id of rooms) {
    const room = elements[id];
    if (room?.kind !== "space") continue;
    const ventilation = reader?.space(elements, id);
    const exhaust = ventilation?.standards[ventilation.governing.standard].exhaust;
    if (pressure?.(room)?.target === "negative" || (exhaust && to(exhaust, "cfm") > 0)) labels.push(spaceLabel(room));
  }
  if (labels.length === 0) return null;
  const names = labels.length > 5 ? [...labels.slice(0, 5), `${labels.length - 5} more`] : labels;
  return `Check exhaust and make-up air for ${names.join(", ")}. The model assumes a shared return. Verify separation and recirculation before using the unit load. No exhaust flow is inferred.`;
}

/** The operating schedule a room's people, lights and equipment follow, by key, or `"always_on"`. Blank: the schedule of the unit that serves the room. */
export const GAIN_SCHEDULE_PARAM = "mechanical.gain_schedule";
/** The value that keeps a room's people, lights and equipment at full all day, for a server room. */
export const GAINS_ALWAYS_ON = "always_on";

/** How a room under a return plenum returns its air: through the plenum (blank or `"plenum"`), or in duct (`"ducted"`). */
export const RETURN_AIR_PATH_PARAM = "mechanical.return_air_path";
export const RETURN_AIR_PATHS = ["plenum", "ducted"] as const;
export type ReturnAirPath = (typeof RETURN_AIR_PATHS)[number];

/**
 * Pack parameter set contributed on `PARAMETER_SET_POINT` (`kernel.parameter_set`)
 * by the Mechanical add-on so every space exposes typed, unit-aware, spreadsheet-editable
 * thermal load parameters with IFC 4.3 `Pset_SpaceThermalDesign` mappings.
 */
export const MECHANICAL_THERMAL_PARAMETER_SET: PackParameterSet = {
  id: "mechanical.thermal_loads",
  label: "Thermal & Internal Loads",
  parameters: [
    {
      key: SPACE_THERMAL_PARAM.lightingWPerM2,
      label: "Lighting power density (LPD)",
      classes: ["gen.space"],
      valueType: "quantity",
      kind: "power_per_area",
      unit: "W/m2",
      group: "Thermal",
      description:
        "Authored lighting power density for HVAC heat-gain and EnergyPlus simulation; blank falls back to the space use's ASHRAE 90.1 Table 9.6.1 allowance.",
      ifc: { pset: "Pset_SpaceThermalDesign", property: "LightingPowerDensity" },
    },
    {
      key: SPACE_THERMAL_PARAM.plugLoadWPerM2,
      label: "Plug / equipment load density (EPD)",
      classes: ["gen.space"],
      valueType: "quantity",
      kind: "power_per_area",
      unit: "W/m2",
      group: "Thermal",
      description:
        "Authored plug and receptacle equipment heat-gain density for HVAC loads and EnergyPlus; blank falls back to the space use's plug-load density.",
      ifc: { pset: "Pset_SpaceThermalDesign", property: "EquipmentPowerDensity" },
    },
    {
      key: SPACE_THERMAL_PARAM.infiltrationAch,
      label: "Infiltration rate",
      classes: ["gen.space"],
      valueType: "quantity",
      kind: "air_change_rate",
      unit: "ACH",
      group: "Thermal",
      description:
        "Design-day outdoor air infiltration rate (air changes per hour) compiled to EnergyPlus ZoneInfiltration:DesignFlowRate.",
      ifc: { pset: "Pset_SpaceThermalDesign", property: "InfiltrationRate" },
    },
    {
      key: SPACE_THERMAL_PARAM.coolingSetpointC,
      label: "Cooling setpoint",
      classes: ["gen.space"],
      valueType: "quantity",
      kind: "temperature",
      unit: "degC",
      group: "Thermal",
      description: "Zone cooling design thermostat setpoint compiled to EnergyPlus ThermostatSetpoint:DualSetpoint.",
      ifc: { pset: "Pset_SpaceThermalDesign", property: "CoolingDesignTemperature" },
    },
    {
      key: SPACE_THERMAL_PARAM.heatingSetpointC,
      label: "Heating setpoint",
      classes: ["gen.space"],
      valueType: "quantity",
      kind: "temperature",
      unit: "degC",
      group: "Thermal",
      description: "Zone heating design thermostat setpoint compiled to EnergyPlus ThermostatSetpoint:DualSetpoint.",
      ifc: { pset: "Pset_SpaceThermalDesign", property: "HeatingDesignTemperature" },
    },
    {
      key: SPACE_THERMAL_PARAM.lightingToReturnPct,
      label: "Lighting heat to return air",
      classes: ["gen.space"],
      valueType: "quantity",
      kind: "ratio",
      unit: "%",
      group: "Thermal",
      description:
        "Share of the lighting heat that recessed lights give to the return air instead of the room. Take it from the light's data. Blank counts all of it in the room. Read by the EnergyPlus model; the design-day calculation counts all of it in the room.",
      ifc: { pset: "Pset_SpaceThermalDesign", property: "LightingHeatToReturnAir" },
    },
    {
      key: RETURN_AIR_PATH_PARAM,
      label: "Return air path",
      classes: ["gen.space"],
      valueType: "choice",
      choices: RETURN_AIR_PATHS,
      group: "Thermal",
      description: "How a room under a return plenum returns its air in the energy model: through the plenum (blank or plenum) or in duct (ducted).",
      ifc: { pset: "Pset_SpaceThermalDesign", property: "ReturnAirPath" },
    },
    {
      key: GAIN_SCHEDULE_PARAM,
      label: "Hours of people, lights and equipment",
      classes: ["gen.space"],
      valueType: "text",
      group: "Thermal",
      description:
        "The operating schedule, by key, that the room's people, lights and equipment follow. Enter always_on for a room that runs all night, such as a server room. Blank follows the unit that serves the room.",
      ifc: { pset: "Pset_SpaceThermalDesign", property: "InternalGainSchedule" },
    },
  ],
};

// ---------------------------------------------------------------------------
// ASHRAE 90.1-2019 LPD & Plug Load Density space-use rate extension points
// ---------------------------------------------------------------------------

/** Space-use rate keys contributed on `SPACE_USE_RATE_POINT` (`library.space_use_rate`). */
export const SPACE_USE_THERMAL_RATE_KEYS = {
  lightingPowerDensity: "mechanical.lighting_power_density",
  plugLoadDensity: "mechanical.plug_load_density",
} as const;

export const THERMAL_SPACE_USE_RATE_TARGETS: readonly SpaceUseRateTarget[] = Object.freeze([
  {
    key: SPACE_USE_THERMAL_RATE_KEYS.lightingPowerDensity,
    quantity: SPACE_USE_THERMAL_RATE_KEYS.lightingPowerDensity,
    per: "area",
    kind: "power_per_area",
    label: "Lighting power density (ASHRAE 90.1)",
    unit: "W",
  },
  {
    key: SPACE_USE_THERMAL_RATE_KEYS.plugLoadDensity,
    quantity: SPACE_USE_THERMAL_RATE_KEYS.plugLoadDensity,
    per: "area",
    kind: "power_per_area",
    label: "Plug / equipment load density",
    unit: "W",
  },
]);

export interface SpaceUseThermalDefault {
  readonly useId: string;
  readonly lpdWPerFt2: number;
  readonly lpdCite: SpaceUseCitation;
  readonly plugLoadWPerFt2: number;
  readonly plugLoadCite: SpaceUseCitation;
}

const ashrae901Lpd = (spaceType: string): SpaceUseCitation => ({
  code: "ASHRAE 90.1",
  edition: "2019",
  clause: `Table 9.6.1 (${spaceType})`,
  verified: false,
});

const ashraePlugLoad = (basis: string): SpaceUseCitation => ({
  code: "ASHRAE Fundamentals / COMNET",
  edition: "2021",
  clause: basis,
  verified: false,
});

/**
 * Built-in ASHRAE 90.1-2019 Table 9.6.1 space-by-space LPDs and separate
 * thermal plug/equipment load densities for every built-in space use.
 *
 * Distinct from NEC 220.12 / 220.14 electrical service-sizing VA/ft² unit loads.
 * Firms and add-ons override or add rows through `SPACE_USE_POINT` and
 * `SPACE_USE_RATE_VALUE_POINT`; runtime lookup reads the active pack set first.
 */
export const BUILTIN_SPACE_USE_THERMAL_DEFAULTS: readonly SpaceUseThermalDefault[] = Object.freeze([
  {
    useId: "office_space",
    lpdWPerFt2: 0.64,
    lpdCite: ashrae901Lpd("Office — open plan"),
    plugLoadWPerFt2: 0.75,
    plugLoadCite: ashraePlugLoad("Ch. 18 Medium Office Plug Load"),
  },
  {
    useId: "conference_meeting",
    lpdWPerFt2: 0.97,
    lpdCite: ashrae901Lpd("Conference/Meeting/Multipurpose"),
    plugLoadWPerFt2: 0.5,
    plugLoadCite: ashraePlugLoad("COMNET Conference Room"),
  },
  {
    useId: "restaurant_dining",
    lpdWPerFt2: 0.52,
    lpdCite: ashrae901Lpd("Dining — family dining"),
    plugLoadWPerFt2: 0.5,
    plugLoadCite: ashraePlugLoad("COMNET Dining Area"),
  },
  {
    useId: "kitchen_cooking",
    lpdWPerFt2: 0.99,
    lpdCite: ashrae901Lpd("Food preparation area"),
    plugLoadWPerFt2: 3.0,
    plugLoadCite: ashraePlugLoad("COMNET Food Preparation (non-hood misc)"),
  },
  {
    useId: "bar_cocktail",
    lpdWPerFt2: 0.62,
    lpdCite: ashrae901Lpd("Dining — bar lounge/leisure"),
    plugLoadWPerFt2: 0.75,
    plugLoadCite: ashraePlugLoad("COMNET Bar/Lounge"),
  },
  {
    useId: "retail_sales",
    lpdWPerFt2: 1.05,
    lpdCite: ashrae901Lpd("Sales area"),
    plugLoadWPerFt2: 0.4,
    plugLoadCite: ashraePlugLoad("COMNET Retail Sales"),
  },
  {
    useId: "classroom_9_plus",
    lpdWPerFt2: 0.71,
    lpdCite: ashrae901Lpd("Classroom/Lecture/Training"),
    plugLoadWPerFt2: 0.6,
    plugLoadCite: ashraePlugLoad("COMNET Classroom"),
  },
  // The same ASHRAE 90.1 space type and plug-load basis as the row above: no new value is introduced here.
  ...["classroom_5_8", "lecture_classroom", "lecture_hall"].map(
    (useId): SpaceUseThermalDefault => ({
      useId,
      lpdWPerFt2: 0.71,
      lpdCite: ashrae901Lpd("Classroom/Lecture/Training"),
      plugLoadWPerFt2: 0.6,
      plugLoadCite: ashraePlugLoad("COMNET Classroom"),
    }),
  ),
  {
    useId: "corridor",
    lpdWPerFt2: 0.41,
    lpdCite: ashrae901Lpd("Corridor — all other"),
    plugLoadWPerFt2: 0.1,
    plugLoadCite: ashraePlugLoad("COMNET Corridor"),
  },
  {
    useId: "storage",
    lpdWPerFt2: 0.43,
    lpdCite: ashrae901Lpd("Storage room (50–1,000 ft²)"),
    plugLoadWPerFt2: 0.2,
    plugLoadCite: ashraePlugLoad("COMNET Storage / Support"),
  },
  {
    useId: "toilet_public",
    lpdWPerFt2: 0.63,
    lpdCite: ashrae901Lpd("Restroom — all other"),
    plugLoadWPerFt2: 0.1,
    plugLoadCite: ashraePlugLoad("COMNET Restroom"),
  },
]);

/** Rate values contributed on `SPACE_USE_RATE_VALUE_POINT` so `pinSpaceUse` pins LPD & plug load onto every space. */
export const THERMAL_SPACE_USE_RATE_VALUES: readonly SpaceUseRateValue[] = Object.freeze(
  BUILTIN_SPACE_USE_THERMAL_DEFAULTS.flatMap((row): SpaceUseRateValue[] => [
    {
      useId: row.useId,
      key: SPACE_USE_THERMAL_RATE_KEYS.lightingPowerDensity,
      value: row.lpdWPerFt2,
      unit: "W/ft2",
      cite: row.lpdCite,
    },
    {
      useId: row.useId,
      key: SPACE_USE_THERMAL_RATE_KEYS.plugLoadDensity,
      value: row.plugLoadWPerFt2,
      unit: "W/ft2",
      cite: row.plugLoadCite,
    },
  ]),
);

const BUILTIN_BY_USE_ID = new Map<string, SpaceUseThermalDefault>(
  BUILTIN_SPACE_USE_THERMAL_DEFAULTS.map((row) => [row.useId, row]),
);

export interface ResolvedThermalSpaceUseRates {
  readonly lpdWPerM2?: number;
  readonly lpdCite?: string;
  readonly plugLoadWPerM2?: number;
  readonly plugLoadCite?: string;
}

function formatCitation(cite: { readonly code: string; readonly edition: string | null; readonly clause: string }): string {
  return [cite.code, cite.edition, cite.clause].filter(Boolean).join(" ");
}

function toWPerM2(value: number, unit: string): number | undefined {
  if (!Number.isFinite(value) || value < 0) return undefined;
  if (!unitAllowed("power_per_area", unit)) return undefined;
  return toSI(value, unit as "W/m2" | "W/ft2" | "VA/m2" | "VA/ft2");
}

/**
 * Look up thermal LPD and plug-load density for a `useId` from the active pack
 * set (`SPACE_USE_POINT` + `SPACE_USE_RATE_VALUE_POINT`), falling back to
 * `BUILTIN_SPACE_USE_THERMAL_DEFAULTS` when called outside a full pack set.
 */
export function thermalSpaceUseRates(useId: string): ResolvedThermalSpaceUseRates | null {
  const set = activePackSet();
  const table = set.memo("thermal.space_use_rates.by_use", () => {
    const map = new Map<string, { lpdWPerM2?: number; lpdCite?: string; plugLoadWPerM2?: number; plugLoadCite?: string }>();
    const upsert = (id: string) => {
      let cur = map.get(id);
      if (!cur) {
        cur = {};
        map.set(id, cur);
      }
      return cur;
    };
    for (const row of set.items(SPACE_USE_POINT)) {
      for (const r of row.rates) {
        if (r.key === SPACE_USE_THERMAL_RATE_KEYS.lightingPowerDensity) {
          const w = toWPerM2(r.value, r.unit);
          if (w !== undefined) {
            const entry = upsert(row.id);
            entry.lpdWPerM2 = w;
            entry.lpdCite = formatCitation(r.cite);
          }
        } else if (r.key === SPACE_USE_THERMAL_RATE_KEYS.plugLoadDensity) {
          const w = toWPerM2(r.value, r.unit);
          if (w !== undefined) {
            const entry = upsert(row.id);
            entry.plugLoadWPerM2 = w;
            entry.plugLoadCite = formatCitation(r.cite);
          }
        }
      }
    }
    for (const v of set.items(SPACE_USE_RATE_VALUE_POINT)) {
      if (v.key === SPACE_USE_THERMAL_RATE_KEYS.lightingPowerDensity) {
        const w = toWPerM2(v.value, v.unit);
        if (w !== undefined) {
          const entry = upsert(v.useId);
          entry.lpdWPerM2 = w;
          entry.lpdCite = formatCitation(v.cite);
        }
      } else if (v.key === SPACE_USE_THERMAL_RATE_KEYS.plugLoadDensity) {
        const w = toWPerM2(v.value, v.unit);
        if (w !== undefined) {
          const entry = upsert(v.useId);
          entry.plugLoadWPerM2 = w;
          entry.plugLoadCite = formatCitation(v.cite);
        }
      }
    }
    return map;
  });

  const fromPack = table.get(useId);
  if (fromPack && (fromPack.lpdWPerM2 !== undefined || fromPack.plugLoadWPerM2 !== undefined)) {
    return fromPack;
  }

  const fallback = BUILTIN_BY_USE_ID.get(useId);
  if (!fallback) return null;
  return {
    lpdWPerM2: toSI(fallback.lpdWPerFt2, "W/ft2"),
    lpdCite: formatCitation(fallback.lpdCite),
    plugLoadWPerM2: toSI(fallback.plugLoadWPerFt2, "W/ft2"),
    plugLoadCite: formatCitation(fallback.plugLoadCite),
  };
}

// ---------------------------------------------------------------------------
// Unified space internal-loads resolver (ASHRAE 90.1 / 62.1 / 183)
// ---------------------------------------------------------------------------

/** Fallback baseline densities when neither space overrides nor space use define them. */
export const DEFAULT_OCCUPANTS_PER_M2 = 0.0538; // ~5 people / 1,000 ft² (office)
export const DEFAULT_LIGHTING_W_PER_M2 = 6.89; // 0.64 W/ft² (ASHRAE 90.1-2019 open office)
export const DEFAULT_EQUIPMENT_W_PER_M2 = 8.07; // 0.75 W/ft² (ASHRAE Fundamentals medium office plug load)
export const DEFAULT_OA_M3S_PER_PERSON = 0.00236; // 5 CFM / person
export const DEFAULT_OA_M3S_PER_M2 = 0.000305; // 0.06 CFM / ft²
export const DEFAULT_INFILTRATION_ACH = 0.35; // ASHRAE 183 / 90.1 commercial perimeter design-day baseline

export type LoadAssumptionSource = "authored" | "space_use" | "load_point" | "ashrae_default" | "run_override";

export interface ResolvedSpaceInternalLoads {
  readonly occupants: number;
  readonly lightingW: number;
  readonly equipmentW: number;
  /** Resolved effective lighting power density (W/m²). */
  readonly lpdWPerM2: number;
  /** Resolved effective plug / equipment load density (W/m²). */
  readonly plugLoadWPerM2: number;
  readonly oaPerPersonM3PerS: number;
  readonly oaPerAreaM3PerSM2: number;
  readonly totalOutdoorAirM3PerS: number;
  /** Design-day outdoor air infiltration rate (air changes per hour). */
  readonly infiltrationAch: number;
  /** Share of the lighting heat the return air carries off at the lights, 0 to 1. */
  readonly lightingToReturnFraction: number;
  /** Optional per-space cooling setpoint override (°C). */
  readonly coolingSetpointC?: number;
  /** Optional per-space heating setpoint override (°C). */
  readonly heatingSetpointC?: number;
  readonly sources: {
    readonly occupants: LoadAssumptionSource;
    readonly lighting: LoadAssumptionSource;
    readonly equipment: LoadAssumptionSource;
    readonly outdoorAir: LoadAssumptionSource;
    readonly infiltration: LoadAssumptionSource;
  };
  readonly citations?: {
    readonly lighting?: string;
    readonly equipment?: string;
  };
}

function roundN(v: number, digits: number): number {
  const f = 10 ** digits;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

function firstFiniteNumber(vals: Readonly<Record<string, unknown>> | undefined, keys: readonly string[]): number | undefined {
  if (!vals) return undefined;
  for (const k of keys) {
    const v = vals[k];
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  return undefined;
}

/**
 * Resolve space occupants, lighting W/LPD, plug/equipment W/EPD, infiltration ACH,
 * thermostat setpoints, and outdoor air rates from one single source of truth:
 *
 *  1. Authored space values (`mechanical.*` canonical pack parameters; `thermal.*` legacy aliases supported)
 *  2. Pinned `space.use.parameterRates` (`mechanical.lighting_power_density`, `mechanical.plug_load_density`)
 *     or live pack-set lookup (`SPACE_USE_POINT` / `SPACE_USE_RATE_VALUE_POINT` — ASHRAE 90.1-2019 Table 9.6.1 + plug load)
 *  3. Explicit non-calc equipment `load_point`s anchored on the space (plug/equipment fallback when not authored)
 *  4. ASHRAE 90.1 / 62.1 / 183 baseline defaults (never splitting NEC 220.12 VA service loads)
 *
 * A space with the role `"plenum"` is no room: it has no people, no outdoor
 * air, and only the lights and equipment written on it.
 */
export function resolveSpaceInternalLoads(
  model: ModelState,
  space: Space,
  floorAreaM2: number,
  options?: { readonly hasExteriorExposure?: boolean; readonly infiltrationAch?: number },
): ResolvedSpaceInternalLoads {
  const safeArea = Math.max(0.1, floorAreaM2);
  const pinned = pinnedUse(space);
  const isPlenum = spaceRoleOf(space) === "plenum";

  // 1. Occupants
  let occupants: number;
  let occupantSource: LoadAssumptionSource;
  if (isPlenum) {
    occupants = 0;
    occupantSource = "authored";
  } else if (typeof space.occupants === "number" && Number.isFinite(space.occupants) && space.occupants >= 0) {
    occupants = space.occupants;
    occupantSource = "authored";
  } else if (typeof space.use?.occupantsPerM2 === "number" && Number.isFinite(space.use.occupantsPerM2) && space.use.occupantsPerM2 >= 0) {
    occupants = space.use.occupantsPerM2 * safeArea;
    occupantSource = "space_use";
  } else {
    occupants = DEFAULT_OCCUPANTS_PER_M2 * safeArea;
    occupantSource = "ashrae_default";
  }

  let lightingW: number | null = null;
  let lightingSource: LoadAssumptionSource = "ashrae_default";
  let lightingCite: string | undefined;

  let equipmentW: number | null = null;
  let equipmentSource: LoadAssumptionSource = "ashrae_default";
  let equipmentCite: string | undefined;

  let oaPerPersonM3PerS = DEFAULT_OA_M3S_PER_PERSON;
  let oaPerAreaM3PerSM2 = DEFAULT_OA_M3S_PER_M2;
  let oaSource: LoadAssumptionSource = "ashrae_default";

  let infiltrationAch: number | null = null;
  let infiltrationSource: LoadAssumptionSource = "ashrae_default";

  let coolingSetpointC: number | undefined;
  let heatingSetpointC: number | undefined;

  // 2. Authored space values (canonical `mechanical.*` first, legacy `thermal.*` / bare fallback)
  const vals = space.values as Readonly<Record<string, unknown>> | undefined;
  const authoredLpd = firstFiniteNumber(vals, [
    SPACE_THERMAL_PARAM.lightingWPerM2,
    "thermal.lighting_w_per_m2",
    "lighting_w_per_m2",
  ]);
  if (authoredLpd !== undefined && authoredLpd >= 0) {
    lightingW = authoredLpd * safeArea;
    lightingSource = "authored";
  }

  const authoredEpd = firstFiniteNumber(vals, [
    SPACE_THERMAL_PARAM.plugLoadWPerM2,
    "thermal.equipment_w_per_m2",
    "equipment_w_per_m2",
  ]);
  if (authoredEpd !== undefined && authoredEpd >= 0) {
    equipmentW = authoredEpd * safeArea;
    equipmentSource = "authored";
  }

  const authoredInf = firstFiniteNumber(vals, [
    SPACE_THERMAL_PARAM.infiltrationAch,
    "thermal.infiltration_ach",
    "infiltration_ach",
  ]);
  if (authoredInf !== undefined && authoredInf >= 0) {
    infiltrationAch = authoredInf;
    infiltrationSource = "authored";
  }

  const authoredClg = firstFiniteNumber(vals, [
    SPACE_THERMAL_PARAM.coolingSetpointC,
    "thermal.cooling_setpoint_c",
  ]);
  if (authoredClg !== undefined) coolingSetpointC = roundN(authoredClg, 2);

  const authoredHtg = firstFiniteNumber(vals, [
    SPACE_THERMAL_PARAM.heatingSetpointC,
    "thermal.heating_setpoint_c",
  ]);
  if (authoredHtg !== undefined) heatingSetpointC = roundN(authoredHtg, 2);

  const lightingToReturnPct = Math.max(0, Math.min(100, firstFiniteNumber(vals, [SPACE_THERMAL_PARAM.lightingToReturnPct]) ?? 0));

  if (isPlenum) {
    lightingW ??= 0;
    lightingSource = "authored";
  }

  // 3. Space-use OA rates (IMC / ASHRAE 62.1) & thermal LPD / plug-load rates (ASHRAE 90.1 / COMNET)
  if (space.use?.rates) {
    let hasOaPerson = false;
    let hasOaArea = false;
    for (const rate of space.use.rates) {
      if (rate.key === "cfm" && rate.per === "occupant") {
        oaPerPersonM3PerS = convert(rate.value, "cfm", "m3/s");
        hasOaPerson = true;
      } else if (rate.key === "cfm" && rate.per === "area") {
        oaPerAreaM3PerSM2 = convert(rate.value, "cfm", "m3/s");
        hasOaArea = true;
      }
    }
    if (hasOaPerson || hasOaArea) oaSource = "space_use";
    if (hasOaPerson && !hasOaArea) oaPerAreaM3PerSM2 = 0;
    if (hasOaArea && !hasOaPerson) oaPerPersonM3PerS = 0;
  }

  // Pinned thermal parameterRates on space.use take priority over live catalog lookup
  // (model preserves what was pinned when the use was assigned).
  const liveUseRates = space.use?.useId ? thermalSpaceUseRates(space.use.useId) : null;
  const pinnedParamRates = pinned?.parameterRates ?? [];

  if (lightingW === null) {
    const pinnedLpd = pinnedParamRates.find((r) => r.key === SPACE_USE_THERMAL_RATE_KEYS.lightingPowerDensity && r.per === "area");
    if (pinnedLpd !== undefined && Number.isFinite(pinnedLpd.value) && pinnedLpd.value >= 0) {
      lightingW = pinnedLpd.value * safeArea;
      lightingSource = "space_use";
      lightingCite = liveUseRates?.lpdCite;
    } else if (liveUseRates?.lpdWPerM2 !== undefined) {
      lightingW = liveUseRates.lpdWPerM2 * safeArea;
      lightingSource = "space_use";
      lightingCite = liveUseRates.lpdCite;
    }
  }

  // 4. Anchored non-thermal load_points on this space (equipment VA & explicit OA CFM)
  const loadPoints = elementsOfKind(model.elements, "load_point");
  let anchoredEquipVa = 0;
  let anchoredOaCfm = 0;
  for (const lp of loadPoints) {
    if (lp.basis === "calc" && lp.source?.ref.startsWith("thermal:")) continue;
    const anchor = loadAnchorOf(lp);
    if (anchor.kind !== "space" || anchor.id !== space.id) continue;
    const bag = loadPointQuantities(model.elements, lp);
    // Ignore density-based NEC space-use estimates so they never overwrite thermal plug loads.
    if (lp.basis !== "density" && typeof bag.va === "number" && bag.va > 0) {
      anchoredEquipVa += bag.va;
    }
    if (lp.service === "outside_air" && typeof bag.cfm === "number" && bag.cfm > 0) {
      anchoredOaCfm += bag.cfm;
    }
  }

  if (equipmentW === null) {
    if (anchoredEquipVa > 0) {
      equipmentW = anchoredEquipVa * 0.85; // ~0.85 power factor W/VA for authored equipment load_point
      equipmentSource = "load_point";
    } else if (isPlenum) {
      equipmentW = 0;
      equipmentSource = "authored";
    } else {
      const pinnedPlug = pinnedParamRates.find((r) => r.key === SPACE_USE_THERMAL_RATE_KEYS.plugLoadDensity && r.per === "area");
      if (pinnedPlug !== undefined && Number.isFinite(pinnedPlug.value) && pinnedPlug.value >= 0) {
        equipmentW = pinnedPlug.value * safeArea;
        equipmentSource = "space_use";
        equipmentCite = liveUseRates?.plugLoadCite;
      } else if (liveUseRates?.plugLoadWPerM2 !== undefined) {
        equipmentW = liveUseRates.plugLoadWPerM2 * safeArea;
        equipmentSource = "space_use";
        equipmentCite = liveUseRates.plugLoadCite;
      }
    }
  }

  const finalLightingW = lightingW ?? DEFAULT_LIGHTING_W_PER_M2 * safeArea;
  const finalEquipmentW = equipmentW ?? DEFAULT_EQUIPMENT_W_PER_M2 * safeArea;
  if (isPlenum) {
    oaPerPersonM3PerS = 0;
    oaPerAreaM3PerSM2 = 0;
    oaSource = "authored";
  }
  const baseOaM3PerS = occupants * oaPerPersonM3PerS + safeArea * oaPerAreaM3PerSM2;
  const totalOutdoorAirM3PerS = anchoredOaCfm > 0 ? Math.max(baseOaM3PerS, convert(anchoredOaCfm, "cfm", "m3/s")) : baseOaM3PerS;
  if (anchoredOaCfm > 0 && convert(anchoredOaCfm, "cfm", "m3/s") > baseOaM3PerS) {
    oaSource = "load_point";
  }
  // A run-wide envelope sensitivity replaces the space rates for this run only.
  // Interior zones have no direct exposure. Outdoor air remains independent.
  if (options?.infiltrationAch !== undefined) {
    infiltrationAch = options.hasExteriorExposure === false ? 0 : options.infiltrationAch;
    infiltrationSource = "run_override";
  }
  const finalInfiltrationAch =
    infiltrationAch !== null
      ? infiltrationAch
      : options?.hasExteriorExposure === false
        ? 0
        : DEFAULT_INFILTRATION_ACH;

  return {
    occupants: roundN(occupants, 3),
    lightingW: roundN(finalLightingW, 2),
    equipmentW: roundN(finalEquipmentW, 2),
    lpdWPerM2: roundN(finalLightingW / safeArea, 3),
    plugLoadWPerM2: roundN(finalEquipmentW / safeArea, 3),
    oaPerPersonM3PerS: roundN(oaPerPersonM3PerS, 6),
    oaPerAreaM3PerSM2: roundN(oaPerAreaM3PerSM2, 6),
    totalOutdoorAirM3PerS: roundN(totalOutdoorAirM3PerS, 6),
    lightingToReturnFraction: roundN(lightingToReturnPct / 100, 4),
    infiltrationAch: infiltrationSource === "run_override" ? finalInfiltrationAch : roundN(finalInfiltrationAch, 3),
    ...(coolingSetpointC !== undefined ? { coolingSetpointC } : {}),
    ...(heatingSetpointC !== undefined ? { heatingSetpointC } : {}),
    sources: {
      occupants: occupantSource,
      lighting: lightingSource,
      equipment: equipmentSource,
      outdoorAir: oaSource,
      infiltration: infiltrationSource,
    },
    ...(lightingCite || equipmentCite
      ? {
          citations: {
            ...(lightingCite ? { lighting: lightingCite } : {}),
            ...(equipmentCite ? { equipment: equipmentCite } : {}),
          },
        }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// Design outdoor air: one figure for every load path
// ---------------------------------------------------------------------------

/**
 * Where a space's design outdoor air came from. `"ventilation_calc"`: the
 * governing standard's zone outdoor air (Voz) from the registered outdoor-air
 * reader, the figure the Ventilation panel and schedule print. Otherwise the
 * source of the space-use rates `resolveSpaceInternalLoads` resolved.
 */
export type DesignOutdoorAirSource = LoadAssumptionSource | "ventilation_calc";

export interface SpaceDesignOutdoorAir {
  readonly m3PerS: number;
  readonly source: DesignOutdoorAirSource;
  /** "IMC 2021", "ASHRAE 62.1-2019": the governing standard, when the ventilation calculation set the figure. */
  readonly standardLabel?: string;
}

/**
 * The governing zone outdoor air (Voz) of a space from the registered
 * outdoor-air reader, in m³/s. `undefined` when no reader is loaded or it
 * cannot calculate this space (a missing input, or a use that needs none).
 */
export function governingOutdoorAirM3PerS(
  elements: ModelState["elements"],
  spaceId: ElementId,
): { readonly m3PerS: number; readonly standardLabel: string } | undefined {
  const result = registeredVentilationReader()?.space(elements, spaceId);
  if (!result) return undefined;
  const governing = result.standards[result.governing.standard];
  if (governing.voz === null) return undefined;
  const m3PerS = convert(Math.max(0, to(governing.voz, "cfm")), "cfm", "m3/s");
  return Number.isFinite(m3PerS) ? { m3PerS, standardLabel: governing.label } : undefined;
}

/**
 * The design outdoor air every thermal load path uses for a space: the
 * governing ventilation result when there is one, else the space-use rates.
 * The EnergyPlus export, the native design-day receipt and the analytical
 * solver read it here so their outdoor air cannot drift apart.
 */
export function resolveSpaceDesignOutdoorAir(
  model: Pick<ModelState, "elements">,
  spaceId: ElementId,
  loads: Pick<ResolvedSpaceInternalLoads, "totalOutdoorAirM3PerS" | "sources">,
): SpaceDesignOutdoorAir {
  const governing = governingOutdoorAirM3PerS(model.elements, spaceId);
  if (governing) return { m3PerS: governing.m3PerS, source: "ventilation_calc", standardLabel: governing.standardLabel };
  return { m3PerS: loads.totalOutdoorAirM3PerS, source: loads.sources.outdoorAir };
}
