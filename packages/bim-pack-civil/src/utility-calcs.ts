import { elementsOfKind, spaceAreaM2, type ModelState, type Space } from "@permitzip/bim-kernel";
import { defineCalc, harmonPeakingFactor, type CalcOutput } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import { MANNING_EQUATION, type CivilCitation } from "./citations";
import { circularPartialFlow, type PartialFlowResult } from "./hec22";
import { MANNING_KU_US } from "./hydrology";
import {
  DEFAULT_HAZEN_WILLIAMS_C,
  DEFAULT_UTILITY_MANNING_N,
  hazenWilliamsCFor,
  utilityManningNFor,
} from "./utility-catalog";

/**
 * Site utility engineering calculations (Issue #317):
 * - ISO / IFC Appendix B needed fire flow, duration, and storage volume (`civil.fire_flow`).
 * - Potable water & sanitary sewer average/peak demand with Harmon peaking factor and
 *   optional live `space` element auto-reading (`civil.utility_demand`).
 * - Hazen-Williams pressurized pipe friction loss, velocity, residual pressure, and
 *   optional concrete thrust block / AWWA M41 restrained-joint length (`civil.pressure_hydraulics`).
 * - Ten States Standards gravity sanitary sewer minimum slope, Manning full/partial-flow
 *   hydraulics, self-cleansing velocity, and max d/D ratio checks (`civil.sanitary_hydraulics`).
 */

/** Standard hydrostatic head conversion for fresh water at 60 degF (psi per ft of head). */
export const PSI_PER_FT_HEAD = 0.433;
/** Exact US gallons per minute per cubic foot per second (7.4805194805 gal/ft3 * 60 s/min). */
export const GPM_PER_CFS = 448.8311688;
/** Square feet per square metre. */
const FT2_PER_M2 = 10.763910416709722;
/** Minutes per day. */
const MIN_PER_DAY = 1440;

export const UTILITY_CALC_REVIEW_NOTICE =
  "A licensed civil engineer has not reviewed this site utility calculation. Needs licensed review before permit, bid, or construction use.";

export const ISO_IFC_FIRE_FLOW_CITATION: CivilCitation = {
  source: "code",
  code: "IFC Appendix B / ISO Needed Fire Flow",
  edition: "2021",
  clause: "§B105, Table B105.1(2), B105.2",
  detail:
    "Needed fire flow F = 18·C·sqrt(A) rounded to the nearest 250 gpm, construction type coefficients (IA/IB 0.6, II/III 0.8, IV 0.9, VA/VB 1.5), sprinkler reduction up to 75%, minimum floor (1,500 gpm unsprinklered / 1,000 gpm sprinklered), and duration (2–4 hr).",
  text: "ISO / IFC (2021) Appendix B needed fire flow, duration, and fire storage calculation",
};

export const UTILITY_DEMAND_CITATION: CivilCitation = {
  source: "design_criteria",
  code: "Ten States Standards / Metcalf & Eddy Wastewater Engineering",
  edition: "5th ed.",
  clause: "Average daily domestic water & sanitary design loading rates",
  detail:
    "Typical commercial, industrial, institutional, and residential unit water and sanitary daily demand rates (GPD/1,000 ft² or GPD/person) and peak-day / peak-hour domestic factors; confirm with local utility authority for permit design.",
  text: "Ten States Standards / Metcalf & Eddy typical site water & sanitary demand loading rates",
};

export const HARMON_PEAKING_CITATION: CivilCitation = {
  source: "method",
  code: "Ten States Standards (GLUMRB Wastewater)",
  edition: "2014",
  clause: "§11.243, Harmon peaking factor",
  detail:
    "Ratio of peak hourly to average daily domestic wastewater flow PF = 1 + 14 / (4 + sqrt(P)), where P is equivalent population in thousands (100 gpcd basis), bounded per standard engineering practice.",
  text: "Harmon sanitary peaking factor PF = 1 + 14/(4 + sqrt(P)), Ten States Standards §11.243",
};

export const HAZEN_WILLIAMS_CITATION: CivilCitation = {
  source: "method",
  code: "AWWA M31 / NFPA 13 Hazen-Williams Friction Loss",
  edition: "4th ed.",
  clause: "Hazen-Williams pressure-pipe equation",
  detail:
    "Pressure friction loss pf (psi) = 4.52·L·Q^1.852 / (C^1.852·d^4.87) with L in ft, Q in gpm, d in in; head loss hf (ft) = pf / 0.433; velocity V = 0.4085·Q / d².",
  text: "Hazen-Williams friction loss equation pf = 4.52·L·Q^1.852/(C^1.852·d^4.87), AWWA M31 / NFPA 13",
};

export const AWWA_M41_THRUST_CITATION: CivilCitation = {
  source: "method",
  code: "AWWA M41 / DIPRA Thrust Restraint Design",
  edition: "3rd ed.",
  clause: "Thrust force, bearing blocks, and restrained joint length",
  detail:
    "Hydrostatic thrust T = 2·P·A·sin(theta/2) at bends and T = P·A at tees/dead-ends; concrete bearing area A_b = SF·T / S_b (SF = 1.5); restrained joint length L_r from pipe-soil friction and passive soil resistance.",
  text: "AWWA M41 / DIPRA thrust block bearing area and restrained joint length calculation",
};

export const TEN_STATES_MIN_SLOPE_CITATION: CivilCitation = {
  source: "code",
  code: "Ten States Standards (GLUMRB Recommended Standards for Wastewater Facilities)",
  edition: "2014",
  clause: "§33.41, Minimum gravity sewer slopes & self-cleansing velocity",
  detail:
    "Minimum sanitary sewer slopes providing at least 2.0 ft/s full-flow velocity (n = 0.013): 8 in. 0.40%, 10 in. 0.28%, 12 in. 0.22%, 15 in. 0.15%, 18 in. 0.12%, 24 in. 0.08%; max d/D <= 0.50 for <= 15 in. and <= 0.75 for >= 18 in.",
  text: "Ten States Standards (2014) §33.41 sanitary sewer minimum slope, 2.0 ft/s self-cleansing velocity, and max d/D",
};

function requirePositiveFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`[civil/utility-calcs] ${label} must be a positive finite number, not ${value}`);
  }
}

function requireNonNegativeFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`[civil/utility-calcs] ${label} must be a non-negative finite number, not ${value}`);
  }
}

function roundToNearest250(gpm: number): number {
  return Math.round(gpm / 250) * 250;
}

// ---------------------------------------------------------------------------
// 1. ISO / IFC Appendix B Fire Flow (civil.fire_flow)
// ---------------------------------------------------------------------------

export const IBC_CONSTRUCTION_TYPES = ["IA", "IB", "IIA", "IIB", "IIIA", "IIIB", "IV", "VA", "VB"] as const;
export type IbcConstructionType = (typeof IBC_CONSTRUCTION_TYPES)[number];

/** ISO construction coefficient C mapped to IBC construction types. */
export const CONSTRUCTION_TYPE_FACTORS: Readonly<Record<IbcConstructionType, number>> = {
  IA: 0.6,
  IB: 0.6,
  IIA: 0.8,
  IIB: 0.8,
  IIIA: 0.8,
  IIIB: 0.8,
  IV: 0.9,
  VA: 1.5,
  VB: 1.5,
};

export interface IsoFireFlowInput {
  /** Fire-flow calculation floor area (ft²). */
  readonly areaFt2: number;
  /** IBC construction type (used unless `constructionFactor` is provided). */
  readonly constructionType?: IbcConstructionType;
  /** Explicit ISO construction coefficient C override (typically 0.6 to 1.5). */
  readonly constructionFactor?: number;
  /** Automatic sprinkler reduction percentage (0 to 75, default 0). */
  readonly sprinklerReductionPct?: number;
  /** Explicit minimum fire-flow floor in gpm (default 1,500 unsprinklered / 1,000 sprinklered). */
  readonly minFireFlowGpm?: number;
}

export interface IsoFireFlowResult {
  readonly areaFt2: number;
  readonly constructionType: IbcConstructionType | null;
  readonly constructionFactor: number;
  readonly rawFireFlowGpm: number;
  readonly baseFireFlowGpm: number;
  readonly sprinklerReductionPct: number;
  readonly reducedBeforeFloorGpm: number;
  readonly minFloorGpm: number;
  readonly floorApplied: boolean;
  readonly requiredFireFlowGpm: number;
  readonly requiredDurationHr: 2 | 3 | 4;
  readonly storageVolumeGal: number;
  readonly citations: readonly CivilCitation[];
  readonly disclaimer: string;
}

/**
 * Computes ISO / IFC Appendix B needed fire flow (`F = 18 * C * sqrt(A)`,
 * rounded to nearest 250 gpm), optional sprinkler reduction (0–75%),
 * minimum flow floor, required duration (2–4 hr), and total storage volume (gal).
 */
export function computeIsoFireFlow(input: IsoFireFlowInput): IsoFireFlowResult {
  requirePositiveFinite(input.areaFt2, "fire-flow area (ft²)");

  const constructionType = input.constructionType ?? null;
  let constructionFactor: number;
  if (input.constructionFactor !== undefined) {
    requirePositiveFinite(input.constructionFactor, "construction factor C");
    constructionFactor = input.constructionFactor;
  } else if (constructionType !== null) {
    constructionFactor = CONSTRUCTION_TYPE_FACTORS[constructionType];
  } else {
    throw new RangeError("[civil/utility-calcs] provide constructionType or constructionFactor for fire flow");
  }

  const sprinklerReductionPct = input.sprinklerReductionPct ?? 0;
  if (!Number.isFinite(sprinklerReductionPct) || sprinklerReductionPct < 0 || sprinklerReductionPct > 75) {
    throw new RangeError(`[civil/utility-calcs] sprinklerReductionPct must be between 0 and 75, not ${sprinklerReductionPct}`);
  }

  const defaultFloor = sprinklerReductionPct > 0 ? 1000 : 1500;
  const minFloorGpm = input.minFireFlowGpm ?? defaultFloor;
  requirePositiveFinite(minFloorGpm, "minimum fire flow floor (gpm)");

  const rawFireFlowGpm = 18 * constructionFactor * Math.sqrt(input.areaFt2);
  const baseFireFlowGpm = roundToNearest250(rawFireFlowGpm);
  const reducedUnrounded = baseFireFlowGpm * (1 - sprinklerReductionPct / 100);
  const reducedBeforeFloorGpm = roundToNearest250(reducedUnrounded);
  const requiredFireFlowGpm = Math.max(minFloorGpm, reducedBeforeFloorGpm);
  const floorApplied = reducedBeforeFloorGpm < minFloorGpm;

  const requiredDurationHr: 2 | 3 | 4 =
    requiredFireFlowGpm <= 2500 ? 2 : requiredFireFlowGpm <= 3500 ? 3 : 4;
  const storageVolumeGal = requiredFireFlowGpm * requiredDurationHr * 60;

  return {
    areaFt2: input.areaFt2,
    constructionType,
    constructionFactor,
    rawFireFlowGpm,
    baseFireFlowGpm,
    sprinklerReductionPct,
    reducedBeforeFloorGpm,
    minFloorGpm,
    floorApplied,
    requiredFireFlowGpm,
    requiredDurationHr,
    storageVolumeGal,
    citations: [ISO_IFC_FIRE_FLOW_CITATION],
    disclaimer: UTILITY_CALC_REVIEW_NOTICE,
  };
}

export const fireFlowInput = z
  .object({
    area_ft2: z.number().positive(),
    construction_type: z.enum(IBC_CONSTRUCTION_TYPES).optional(),
    construction_factor: z.number().positive().max(2.0).optional(),
    sprinkler_reduction_pct: z.number().min(0).max(75).optional(),
    min_fire_flow_gpm: z.number().positive().optional(),
  })
  .strict()
  .refine((v) => v.construction_type !== undefined || v.construction_factor !== undefined, {
    message: "Provide construction_type or construction_factor.",
  });

export type FireFlowCalcInput = z.output<typeof fireFlowInput>;

export const FIRE_FLOW_EXAMPLE: z.input<typeof fireFlowInput> = {
  area_ft2: 40000,
  construction_type: "IIB",
  sprinkler_reduction_pct: 50,
};

export function runFireFlowCalc(input: FireFlowCalcInput): CalcOutput<IsoFireFlowResult> {
  const res = computeIsoFireFlow({
    areaFt2: input.area_ft2,
    ...(input.construction_type !== undefined ? { constructionType: input.construction_type } : {}),
    ...(input.construction_factor !== undefined ? { constructionFactor: input.construction_factor } : {}),
    ...(input.sprinkler_reduction_pct !== undefined ? { sprinklerReductionPct: input.sprinkler_reduction_pct } : {}),
    ...(input.min_fire_flow_gpm !== undefined ? { minFireFlowGpm: input.min_fire_flow_gpm } : {}),
  });
  const cite = res.citations;
  const issues: CalcOutput<IsoFireFlowResult>["issues"][number][] = [];
  if (res.requiredFireFlowGpm > 3500) {
    issues.push({
      severity: "warning",
      message: `Required fire flow (${res.requiredFireFlowGpm} gpm) exceeds 3,500 gpm; confirm municipal main capacity, fire wall subdivision, or on-site fire storage.`,
      cite,
    });
  }
  issues.push({ severity: "info", message: UTILITY_CALC_REVIEW_NOTICE, cite });

  return {
    values: [
      { key: "required_fire_flow_gpm", label: "Required fire flow", value: res.requiredFireFlowGpm, unit: "gpm", cite },
      { key: "base_fire_flow_gpm", label: "Base ISO fire flow (unreduced)", value: res.baseFireFlowGpm, unit: "gpm", cite },
      { key: "required_duration_h", label: "Required fire-flow duration", value: res.requiredDurationHr, unit: "h", cite },
      { key: "storage_volume_gal", label: "Required fire storage volume", value: res.storageVolumeGal, unit: "gal", cite },
      { key: "construction_factor", label: "Construction coefficient C", value: res.constructionFactor, unit: "1", cite },
    ],
    steps: [
      {
        label: "Base needed fire flow",
        detail: `F = 18 × C (${res.constructionFactor}${res.constructionType ? `, Type ${res.constructionType}` : ""}) × sqrt(${res.areaFt2.toFixed(0)} ft²) = ${res.rawFireFlowGpm.toFixed(1)} gpm -> ${res.baseFireFlowGpm} gpm (nearest 250 gpm).`,
        cite,
      },
      {
        label: "Sprinkler reduction and floor",
        detail:
          res.sprinklerReductionPct > 0
            ? `Applying ${res.sprinklerReductionPct}% sprinkler reduction gives ${res.reducedBeforeFloorGpm} gpm; governing required fire flow = ${res.requiredFireFlowGpm} gpm (minimum floor ${res.minFloorGpm} gpm${res.floorApplied ? " applied" : ""}).`
            : `No sprinkler reduction; governing required fire flow = ${res.requiredFireFlowGpm} gpm (minimum floor ${res.minFloorGpm} gpm${res.floorApplied ? " applied" : ""}).`,
        cite,
      },
      {
        label: "Duration and fire storage",
        detail: `${res.requiredFireFlowGpm} gpm requires ${res.requiredDurationHr} hr duration -> ${res.storageVolumeGal.toLocaleString("en-US")} gal total volume.`,
        cite,
      },
    ],
    issues,
    detail: res,
  };
}

export const FIRE_FLOW_CALC = defineCalc({
  id: "civil.fire_flow",
  version: "1.0.0",
  domain: "civil",
  title: "Needed fire flow and storage (ISO / IFC Appendix B)",
  summary:
    "Computes ISO / IFC Appendix B needed fire flow F = 18·C·sqrt(A) rounded to nearest 250 gpm, applies optional sprinkler reduction (0–75%) and minimum floor, and returns required duration (2–4 hr) and storage volume (gal).",
  codeFamily: null,
  needsModel: false,
  input: fireFlowInput,
  example: FIRE_FLOW_EXAMPLE,
  run: (input) => runFireFlowCalc(input),
});

// ---------------------------------------------------------------------------
// 2. Water & Sanitary Demand (civil.utility_demand)
// ---------------------------------------------------------------------------

export const UTILITY_USE_TYPES = [
  "office",
  "warehouse",
  "industrial_flex",
  "retail",
  "restaurant",
  "assembly",
  "residential",
  "medical",
] as const;
export type UtilityUseType = (typeof UTILITY_USE_TYPES)[number];

export interface UtilityDemandRateRow {
  readonly useType: UtilityUseType;
  readonly label: string;
  /** Default average daily domestic water demand per 1,000 ft² gross floor area (GPD / 1,000 ft²). */
  readonly defaultWaterGpdPer1000Ft2: number;
  /** Default average daily domestic water demand per occupant / seat / bed (GPD / occupant). */
  readonly defaultWaterGpdPerOccupant: number;
  /** Fraction of domestic water demand returned to sanitary sewer (typically 0.85–0.95). */
  readonly sanitaryReturnFraction: number;
}

export const UTILITY_DEMAND_RATES: Readonly<Record<UtilityUseType, UtilityDemandRateRow>> = {
  office: {
    useType: "office",
    label: "Office",
    defaultWaterGpdPer1000Ft2: 100,
    defaultWaterGpdPerOccupant: 15,
    sanitaryReturnFraction: 0.9,
  },
  warehouse: {
    useType: "warehouse",
    label: "Warehouse / storage",
    defaultWaterGpdPer1000Ft2: 25,
    defaultWaterGpdPerOccupant: 15,
    sanitaryReturnFraction: 0.9,
  },
  industrial_flex: {
    useType: "industrial_flex",
    label: "Industrial / flex",
    defaultWaterGpdPer1000Ft2: 50,
    defaultWaterGpdPerOccupant: 20,
    sanitaryReturnFraction: 0.9,
  },
  retail: {
    useType: "retail",
    label: "Retail / mercantile",
    defaultWaterGpdPer1000Ft2: 50,
    defaultWaterGpdPerOccupant: 10,
    sanitaryReturnFraction: 0.9,
  },
  restaurant: {
    useType: "restaurant",
    label: "Restaurant / food service",
    defaultWaterGpdPer1000Ft2: 300,
    defaultWaterGpdPerOccupant: 35,
    sanitaryReturnFraction: 0.95,
  },
  assembly: {
    useType: "assembly",
    label: "Assembly / public",
    defaultWaterGpdPer1000Ft2: 100,
    defaultWaterGpdPerOccupant: 5,
    sanitaryReturnFraction: 0.9,
  },
  residential: {
    useType: "residential",
    label: "Residential / multifamily",
    defaultWaterGpdPer1000Ft2: 200,
    defaultWaterGpdPerOccupant: 100,
    sanitaryReturnFraction: 0.85,
  },
  medical: {
    useType: "medical",
    label: "Medical / clinic",
    defaultWaterGpdPer1000Ft2: 250,
    defaultWaterGpdPerOccupant: 200,
    sanitaryReturnFraction: 0.9,
  },
};

export interface UtilityUseEntry {
  readonly label?: string;
  readonly useType: UtilityUseType;
  readonly areaFt2: number;
  readonly occupancyCount?: number;
  /**
   * Optional custom unit demand rate:
   * - GPD per occupant when `occupancyCount` is supplied, OR
   * - GPD per 1,000 ft² when `occupancyCount` is omitted.
   */
  readonly rateGpdPerUnit?: number;
  /** Optional override for sanitary return fraction (0 to 1). */
  readonly sanitaryReturnFraction?: number;
}

export interface UtilityDemandInput {
  readonly uses?: readonly UtilityUseEntry[];
  /** When true and `model` is provided, auto-read `space` elements from the model. */
  readonly readModelSpaces?: boolean;
  /** Fallback use type for model `space` elements whose use/name does not match a known keyword. */
  readonly defaultModelUseType?: UtilityUseType;
  /** Domestic water peak-day / average-day factor (default 1.5). */
  readonly waterPeakDayFactor?: number;
  /** Domestic water peak-hour / average-day factor (default 2.5). */
  readonly waterPeakHourFactor?: number;
  /** Optional explicit sanitary peaking factor; overrides the Harmon formula. */
  readonly sanitaryPeakingFactor?: number;
}

export interface UtilityDemandBreakdownRow {
  readonly label: string;
  readonly source: "explicit" | "model_space";
  readonly spaceId?: string;
  readonly useType: UtilityUseType;
  readonly areaFt2: number;
  readonly occupancyCount: number | null;
  readonly basis: "occupancy" | "area_1000_ft2";
  readonly unitRateGpd: number;
  readonly waterAvgGpd: number;
  readonly sanitaryAvgGpd: number;
}

export interface UtilityDemandResult {
  readonly breakdown: readonly UtilityDemandBreakdownRow[];
  readonly totalAreaFt2: number;
  readonly totalOccupancy: number;
  readonly waterAvgGpd: number;
  readonly waterAvgGpm: number;
  readonly waterPeakDayFactor: number;
  readonly waterPeakDayGpd: number;
  readonly waterPeakDayGpm: number;
  readonly waterPeakHourFactor: number;
  readonly waterPeakHourGpm: number;
  readonly sanitaryAvgGpd: number;
  readonly sanitaryAvgGpm: number;
  readonly equivalentPopulation: number;
  readonly harmonRawFactor: number;
  readonly sanitaryPeakingFactor: number;
  readonly sanitaryPeakGpd: number;
  readonly sanitaryPeakGpm: number;
  readonly sanitaryPeakCfs: number;
  readonly modelSpacesRead: number;
  readonly warnings: readonly string[];
  readonly citations: readonly CivilCitation[];
  readonly disclaimer: string;
}

function inferUseTypeFromSpace(space: Space, fallback: UtilityUseType): UtilityUseType {
  const haystack = `${space.use?.useId ?? ""} ${space.use?.name ?? ""} ${space.name}`.toLowerCase();
  if (/(restaurant|kitchen|dining|cafe|food|bar|bakery)/.test(haystack)) return "restaurant";
  if (/(medical|clinic|hospital|exam|dental|health|lab)/.test(haystack)) return "medical";
  if (/(warehouse|storage|stock|logistics|distribution)/.test(haystack)) return "warehouse";
  if (/(industrial|flex|manufacturing|factory|shop|workshop|bay)/.test(haystack)) return "industrial_flex";
  if (/(retail|store|sales|mercantile|showroom|market)/.test(haystack)) return "retail";
  if (/(assembly|auditorium|gym|lobby|conference|theater|church|classroom|school)/.test(haystack)) return "assembly";
  if (/(residential|apartment|dwelling|living|bedroom|unit|hotel|motel)/.test(haystack)) return "residential";
  if (/(office|admin|workstation|desk|suite|business)/.test(haystack)) return "office";
  return fallback;
}

/**
 * Harmon peaking factor `PF = 1 + 14 / (4 + sqrt(P))` where `population` is
 * equivalent persons; the shared method from the add-on contract (one peak
 * factor for one population, whichever add-on asks).
 */
export { harmonPeakingFactor };

/**
 * Computes site potable water and sanitary sewer average/peak demands from
 * explicit land-use/building-use rows and/or model `space` elements.
 */
export function computeUtilityDemand(
  input: UtilityDemandInput,
  model?: Pick<ModelState, "elements"> | null,
): UtilityDemandResult {
  const waterPeakDayFactor = input.waterPeakDayFactor ?? 1.5;
  const waterPeakHourFactor = input.waterPeakHourFactor ?? 2.5;
  requirePositiveFinite(waterPeakDayFactor, "waterPeakDayFactor");
  requirePositiveFinite(waterPeakHourFactor, "waterPeakHourFactor");
  if (input.sanitaryPeakingFactor !== undefined) {
    requirePositiveFinite(input.sanitaryPeakingFactor, "sanitaryPeakingFactor");
  }

  const warnings: string[] = [];
  const breakdown: UtilityDemandBreakdownRow[] = [];

  for (let i = 0; i < (input.uses ?? []).length; i++) {
    const u = input.uses?.[i];
    if (!u) continue;
    requireNonNegativeFinite(u.areaFt2, `uses[${i}].areaFt2`);
    if (u.occupancyCount !== undefined) {
      requireNonNegativeFinite(u.occupancyCount, `uses[${i}].occupancyCount`);
    }
    if (u.rateGpdPerUnit !== undefined) {
      requireNonNegativeFinite(u.rateGpdPerUnit, `uses[${i}].rateGpdPerUnit`);
    }
    const rateRow = UTILITY_DEMAND_RATES[u.useType];
    const retFrac = u.sanitaryReturnFraction ?? rateRow.sanitaryReturnFraction;
    if (!Number.isFinite(retFrac) || retFrac < 0 || retFrac > 1) {
      throw new RangeError(`[civil/utility-calcs] uses[${i}].sanitaryReturnFraction must be in [0, 1], not ${retFrac}`);
    }

    const useOccupancy = u.occupancyCount !== undefined && u.occupancyCount > 0;
    const unitRateGpd =
      u.rateGpdPerUnit !== undefined
        ? u.rateGpdPerUnit
        : useOccupancy
          ? rateRow.defaultWaterGpdPerOccupant
          : rateRow.defaultWaterGpdPer1000Ft2;
    const waterAvgGpd = useOccupancy ? (u.occupancyCount ?? 0) * unitRateGpd : (u.areaFt2 / 1000) * unitRateGpd;
    const sanitaryAvgGpd = waterAvgGpd * retFrac;

    breakdown.push({
      label: u.label ?? `${rateRow.label} #${i + 1}`,
      source: "explicit",
      useType: u.useType,
      areaFt2: u.areaFt2,
      occupancyCount: u.occupancyCount ?? null,
      basis: useOccupancy ? "occupancy" : "area_1000_ft2",
      unitRateGpd,
      waterAvgGpd,
      sanitaryAvgGpd,
    });
  }

  let modelSpacesRead = 0;
  if (input.readModelSpaces) {
    if (!model) {
      warnings.push("readModelSpaces was requested, but no model was supplied; only explicit uses were evaluated.");
    } else {
      const fallbackUse = input.defaultModelUseType ?? "office";
      const spaces = elementsOfKind(model.elements, "space");
      for (const sp of spaces) {
        const areaM2 = spaceAreaM2(model.elements, sp);
        const areaFt2 = areaM2 !== null && areaM2 > 0 ? areaM2 * FT2_PER_M2 : 0;
        const occ = typeof sp.occupants === "number" && Number.isFinite(sp.occupants) && sp.occupants > 0 ? sp.occupants : null;
        if (areaFt2 <= 0 && occ === null) continue;

        const useType = inferUseTypeFromSpace(sp, fallbackUse);
        const rateRow = UTILITY_DEMAND_RATES[useType];
        const useOccupancy = occ !== null;
        const unitRateGpd = useOccupancy ? rateRow.defaultWaterGpdPerOccupant : rateRow.defaultWaterGpdPer1000Ft2;
        const waterAvgGpd = useOccupancy ? occ * unitRateGpd : (areaFt2 / 1000) * unitRateGpd;
        const sanitaryAvgGpd = waterAvgGpd * rateRow.sanitaryReturnFraction;

        modelSpacesRead += 1;
        breakdown.push({
          label: `${sp.number ? `${sp.number} ` : ""}${sp.name}`.trim() || sp.id,
          source: "model_space",
          spaceId: sp.id,
          useType,
          areaFt2,
          occupancyCount: occ,
          basis: useOccupancy ? "occupancy" : "area_1000_ft2",
          unitRateGpd,
          waterAvgGpd,
          sanitaryAvgGpd,
        });
      }
      if (modelSpacesRead === 0) {
        const rooms = elementsOfKind(model.elements, "room");
        for (const rm of rooms) {
          let areaM2 = typeof rm.areaSqM === "number" && Number.isFinite(rm.areaSqM) && rm.areaSqM > 0 ? rm.areaSqM : 0;
          if (areaM2 <= 0 && Array.isArray(rm.outline) && rm.outline.length >= 3) {
            let areaMm2 = 0;
            for (let i = 0; i < rm.outline.length; i++) {
              const a = rm.outline[i]!;
              const b = rm.outline[(i + 1) % rm.outline.length]!;
              areaMm2 += a.x * b.y - b.x * a.y;
            }
            areaM2 = Math.abs(areaMm2) * 0.5 / 1e6;
          }
          const areaFt2 = areaM2 * FT2_PER_M2;
          if (areaFt2 <= 0) continue;
          const labelText = `${rm.number ? `${rm.number} ` : ""}${rm.name ?? ""}`.trim();
          const useType = inferUseTypeFromSpace({ name: labelText } as Space, fallbackUse);
          const rateRow = UTILITY_DEMAND_RATES[useType];
          const unitRateGpd = rateRow.defaultWaterGpdPer1000Ft2;
          const waterAvgGpd = (areaFt2 / 1000) * unitRateGpd;
          const sanitaryAvgGpd = waterAvgGpd * rateRow.sanitaryReturnFraction;
          modelSpacesRead += 1;
          breakdown.push({
            label: labelText || rm.id,
            source: "model_space",
            spaceId: rm.id,
            useType,
            areaFt2,
            occupancyCount: null,
            basis: "area_1000_ft2",
            unitRateGpd,
            waterAvgGpd,
            sanitaryAvgGpd,
          });
        }
      }
      if (modelSpacesRead === 0) {
        warnings.push("No model space or room elements with positive area or occupancy were found.");
      }
    }
  }

  if (breakdown.length === 0) {
    throw new RangeError("[civil/utility-calcs] provide at least one use entry or a model with space elements");
  }

  let totalAreaFt2 = 0;
  let totalOccupancy = 0;
  let waterAvgGpd = 0;
  let sanitaryAvgGpd = 0;
  for (const row of breakdown) {
    totalAreaFt2 += row.areaFt2;
    totalOccupancy += row.occupancyCount ?? 0;
    waterAvgGpd += row.waterAvgGpd;
    sanitaryAvgGpd += row.sanitaryAvgGpd;
  }

  const waterAvgGpm = waterAvgGpd / MIN_PER_DAY;
  const waterPeakDayGpd = waterAvgGpd * waterPeakDayFactor;
  const waterPeakDayGpm = waterPeakDayGpd / MIN_PER_DAY;
  const waterPeakHourGpm = waterAvgGpm * waterPeakHourFactor;

  const sanitaryAvgGpm = sanitaryAvgGpd / MIN_PER_DAY;
  // Equivalent population: use explicit occupancy if provided, else 100 gpcd Ten States residential equivalent.
  const equivalentPopulation = totalOccupancy > 0 ? totalOccupancy : Math.max(1, sanitaryAvgGpd / 100);
  const harmon = harmonPeakingFactor(equivalentPopulation);
  const sanitaryPeakingFactor = input.sanitaryPeakingFactor ?? harmon.clamped;
  const sanitaryPeakGpd = sanitaryAvgGpd * sanitaryPeakingFactor;
  const sanitaryPeakGpm = sanitaryPeakGpd / MIN_PER_DAY;
  const sanitaryPeakCfs = sanitaryPeakGpm / GPM_PER_CFS;

  return {
    breakdown,
    totalAreaFt2,
    totalOccupancy,
    waterAvgGpd,
    waterAvgGpm,
    waterPeakDayFactor,
    waterPeakDayGpd,
    waterPeakDayGpm,
    waterPeakHourFactor,
    waterPeakHourGpm,
    sanitaryAvgGpd,
    sanitaryAvgGpm,
    equivalentPopulation,
    harmonRawFactor: harmon.raw,
    sanitaryPeakingFactor,
    sanitaryPeakGpd,
    sanitaryPeakGpm,
    sanitaryPeakCfs,
    modelSpacesRead,
    warnings,
    citations: [UTILITY_DEMAND_CITATION, HARMON_PEAKING_CITATION],
    disclaimer: UTILITY_CALC_REVIEW_NOTICE,
  };
}

const utilityUseSchema = z
  .object({
    label: z.string().trim().min(1).max(80).optional(),
    use_type: z.enum(UTILITY_USE_TYPES),
    area_ft2: z.number().nonnegative(),
    occupancy_count: z.number().nonnegative().optional(),
    rate_gpd_per_unit: z.number().nonnegative().optional(),
    sanitary_return_fraction: z.number().min(0).max(1).optional(),
  })
  .strict();

export const utilityDemandInput = z
  .object({
    uses: z.array(utilityUseSchema).optional(),
    read_model_spaces: z.boolean().optional(),
    default_model_use_type: z.enum(UTILITY_USE_TYPES).optional(),
    water_peak_day_factor: z.number().positive().max(10).optional(),
    water_peak_hour_factor: z.number().positive().max(20).optional(),
    sanitary_peaking_factor: z.number().positive().max(10).optional(),
  })
  .strict()
  .refine((v) => (v.uses !== undefined && v.uses.length > 0) || v.read_model_spaces === true, {
    message: "Provide at least one entry in uses or set read_model_spaces: true.",
  });

export type UtilityDemandCalcInput = z.output<typeof utilityDemandInput>;

export const UTILITY_DEMAND_EXAMPLE: z.input<typeof utilityDemandInput> = {
  uses: [
    { label: "Main office", use_type: "office", area_ft2: 25000 },
    { label: "Warehouse bay", use_type: "warehouse", area_ft2: 40000 },
    { label: "Cafe", use_type: "restaurant", area_ft2: 2000, occupancy_count: 60 },
  ],
  water_peak_day_factor: 1.5,
  water_peak_hour_factor: 2.5,
};

export function runUtilityDemandCalc(
  input: UtilityDemandCalcInput,
  model?: Pick<ModelState, "elements"> | null,
): CalcOutput<UtilityDemandResult> {
  const res = computeUtilityDemand(
    {
      ...(input.uses !== undefined
        ? {
            uses: input.uses.map((u) => ({
              ...(u.label !== undefined ? { label: u.label } : {}),
              useType: u.use_type,
              areaFt2: u.area_ft2,
              ...(u.occupancy_count !== undefined ? { occupancyCount: u.occupancy_count } : {}),
              ...(u.rate_gpd_per_unit !== undefined ? { rateGpdPerUnit: u.rate_gpd_per_unit } : {}),
              ...(u.sanitary_return_fraction !== undefined ? { sanitaryReturnFraction: u.sanitary_return_fraction } : {}),
            })),
          }
        : {}),
      ...(input.read_model_spaces !== undefined ? { readModelSpaces: input.read_model_spaces } : {}),
      ...(input.default_model_use_type !== undefined ? { defaultModelUseType: input.default_model_use_type } : {}),
      ...(input.water_peak_day_factor !== undefined ? { waterPeakDayFactor: input.water_peak_day_factor } : {}),
      ...(input.water_peak_hour_factor !== undefined ? { waterPeakHourFactor: input.water_peak_hour_factor } : {}),
      ...(input.sanitary_peaking_factor !== undefined ? { sanitaryPeakingFactor: input.sanitary_peaking_factor } : {}),
    },
    model,
  );

  const demandCite = [UTILITY_DEMAND_CITATION];
  const harmonCite = [HARMON_PEAKING_CITATION];
  const bothCite = res.citations;

  const issues: CalcOutput<UtilityDemandResult>["issues"][number][] = res.warnings.map((message) => ({
    severity: "warning",
    message,
    cite: demandCite,
  }));
  issues.push({ severity: "info", message: UTILITY_CALC_REVIEW_NOTICE, cite: bothCite });

  return {
    values: [
      { key: "water_avg_gpd", label: "Water average daily demand", value: res.waterAvgGpd, unit: "gpd", cite: demandCite },
      { key: "water_peak_day_gpm", label: "Water peak-day flow", value: res.waterPeakDayGpm, unit: "gpm", cite: demandCite },
      { key: "water_peak_hour_gpm", label: "Water peak-hour flow", value: res.waterPeakHourGpm, unit: "gpm", cite: demandCite },
      { key: "sanitary_avg_gpd", label: "Sanitary average daily flow", value: res.sanitaryAvgGpd, unit: "gpd", cite: demandCite },
      { key: "sanitary_peaking_factor", label: "Sanitary peaking factor", value: res.sanitaryPeakingFactor, unit: "1", cite: harmonCite },
      { key: "sanitary_peak_gpm", label: "Sanitary peak flow (GPM)", value: res.sanitaryPeakGpm, unit: "gpm", cite: bothCite },
      { key: "sanitary_peak_cfs", label: "Sanitary peak flow (cfs)", value: res.sanitaryPeakCfs, unit: "cfs", cite: bothCite },
    ],
    steps: [
      {
        label: "Average daily loading",
        detail: `Aggregated ${res.breakdown.length} use(s) (${res.totalAreaFt2.toFixed(0)} ft²${res.modelSpacesRead > 0 ? `, including ${res.modelSpacesRead} model space(s)` : ""}): water = ${res.waterAvgGpd.toFixed(0)} gpd (${res.waterAvgGpm.toFixed(2)} gpm), sanitary = ${res.sanitaryAvgGpd.toFixed(0)} gpd (${res.sanitaryAvgGpm.toFixed(2)} gpm).`,
        cite: demandCite,
      },
      {
        label: "Domestic water peaking",
        detail: `Peak-day (${res.waterPeakDayFactor}x) = ${res.waterPeakDayGpm.toFixed(2)} gpm; peak-hour (${res.waterPeakHourFactor}x) = ${res.waterPeakHourGpm.toFixed(2)} gpm.`,
        cite: demandCite,
      },
      {
        label: "Sanitary Harmon peaking",
        detail: `Equivalent population ${res.equivalentPopulation.toFixed(0)} -> Harmon PF = ${res.sanitaryPeakingFactor.toFixed(2)} (raw ${res.harmonRawFactor.toFixed(2)}) -> peak sanitary = ${res.sanitaryPeakGpm.toFixed(2)} gpm (${res.sanitaryPeakCfs.toFixed(4)} cfs).`,
        cite: harmonCite,
      },
    ],
    issues,
    detail: res,
  };
}

export const UTILITY_DEMAND_CALC = defineCalc({
  id: "civil.utility_demand",
  version: "1.0.0",
  domain: "civil",
  title: "Site water and sanitary demand (Harmon peaking)",
  summary:
    "Computes potable water average/peak-day/peak-hour demand and sanitary average/peak flow (GPD, GPM, cfs) using Harmon peaking from explicit use rows and/or live model space elements.",
  codeFamily: null,
  needsModel: false,
  input: utilityDemandInput,
  example: UTILITY_DEMAND_EXAMPLE,
  run: (input, ctx) => runUtilityDemandCalc(input, ctx.model),
});

// ---------------------------------------------------------------------------
// 3. Hazen-Williams Pressure Hydraulics & Thrust Restraint (civil.pressure_hydraulics)
// ---------------------------------------------------------------------------

export const THRUST_FITTING_TYPES = ["bend_90", "bend_45", "bend_22_5", "bend_11_25", "tee", "dead_end"] as const;
export type ThrustFittingType = (typeof THRUST_FITTING_TYPES)[number];

const BEND_DEFLECTION_DEG: Partial<Readonly<Record<ThrustFittingType, number>>> = {
  bend_90: 90,
  bend_45: 45,
  bend_22_5: 22.5,
  bend_11_25: 11.25,
};

export interface PressureHydraulicsInput {
  /** Pipe length in feet. */
  readonly lengthFt: number;
  /** Inside pipe diameter in inches. */
  readonly diameterIn: number;
  /** Design flow in gpm. */
  readonly flowGpm: number;
  /** Explicit Hazen-Williams C; overrides `material` lookup (default 140). */
  readonly hazenWilliamsC?: number;
  /** Optional pipe material id for Hazen-Williams C lookup (e.g. "civil.dip", "civil.pvc_c900"). */
  readonly material?: string;
  /** Supply / static inlet pressure in psi (optional). */
  readonly inletPressurePsi?: number;
  /** Elevation rise from inlet to outlet in feet (positive uphill reduces residual pressure; default 0). */
  readonly elevationChangeFt?: number;
  /** Optional fitting type for thrust block & AWWA M41 restrained-joint sizing. */
  readonly fitting?: ThrustFittingType;
  /** Hydrostatic test / surge pressure in psi (required to run thrust calculation, e.g. 150 or 200 psi). */
  readonly testPressurePsi?: number;
  /** Allowable horizontal soil bearing capacity in psf (default 2,000 psf). */
  readonly soilBearingPsf?: number;
  /** Thrust block / restraint safety factor (default 1.5). */
  readonly safetyFactor?: number;
  /** Pipe cover depth in feet for AWWA M41 friction restraint length (default 4.0 ft). */
  readonly coverDepthFt?: number;
  /** Soil unit weight in pcf (default 110 pcf). */
  readonly soilUnitWeightPcf?: number;
  /** Soil internal friction angle in degrees (default 30 deg). */
  readonly soilFrictionAngleDeg?: number;
}

export interface ThrustRestraintResult {
  readonly fitting: ThrustFittingType;
  readonly deflectionDeg: number | null;
  readonly testPressurePsi: number;
  readonly pipeAreaIn2: number;
  readonly thrustForceLbf: number;
  readonly safetyFactor: number;
  readonly soilBearingPsf: number;
  readonly bearingAreaFt2: number;
  readonly unitSoilFrictionLbPerFt: number;
  readonly restrainedLengthFt: number;
}

export interface PressureHydraulicsResult {
  readonly lengthFt: number;
  readonly diameterIn: number;
  readonly flowGpm: number;
  readonly hazenWilliamsC: number;
  readonly velocityFps: number;
  readonly headLossPsi: number;
  readonly headLossFt: number;
  readonly frictionSlopePsiPer100Ft: number;
  readonly elevationChangeFt: number;
  readonly elevationHeadPsi: number;
  readonly inletPressurePsi: number | null;
  readonly residualPressurePsi: number | null;
  readonly thrust: ThrustRestraintResult | null;
  readonly warnings: readonly string[];
  readonly citations: readonly CivilCitation[];
  readonly disclaimer: string;
}

/**
 * Computes Hazen-Williams head loss (ft & psi), velocity (fps), friction slope
 * (psi/100 ft), elevation head change, residual outlet pressure (psi), and
 * optional concrete thrust block bearing area + AWWA M41 restrained joint length.
 */
export function computePressureHydraulics(input: PressureHydraulicsInput): PressureHydraulicsResult {
  requireNonNegativeFinite(input.lengthFt, "pipe length (ft)");
  requirePositiveFinite(input.diameterIn, "pipe diameter (in)");
  requireNonNegativeFinite(input.flowGpm, "flow (gpm)");

  const c =
    input.hazenWilliamsC !== undefined
      ? input.hazenWilliamsC
      : input.material !== undefined
        ? hazenWilliamsCFor(input.material)
        : DEFAULT_HAZEN_WILLIAMS_C;
  requirePositiveFinite(c, "Hazen-Williams C");

  const elevationChangeFt = input.elevationChangeFt ?? 0;
  if (!Number.isFinite(elevationChangeFt)) {
    throw new RangeError(`[civil/utility-calcs] elevationChangeFt must be finite, not ${elevationChangeFt}`);
  }
  if (input.inletPressurePsi !== undefined) {
    requireNonNegativeFinite(input.inletPressurePsi, "inletPressurePsi");
  }

  const areaFt2 = (Math.PI * Math.pow(input.diameterIn / 12, 2)) / 4;
  const flowCfs = input.flowGpm / GPM_PER_CFS;
  const velocityFps = flowCfs / areaFt2;

  const headLossPsi =
    input.flowGpm > 0 && input.lengthFt > 0
      ? (4.52 * input.lengthFt * Math.pow(input.flowGpm, 1.852)) / (Math.pow(c, 1.852) * Math.pow(input.diameterIn, 4.87))
      : 0;
  const headLossFt = headLossPsi / PSI_PER_FT_HEAD;
  const frictionSlopePsiPer100Ft = input.lengthFt > 0 ? (headLossPsi / input.lengthFt) * 100 : 0;
  const elevationHeadPsi = elevationChangeFt * PSI_PER_FT_HEAD;
  const inletPressurePsi = input.inletPressurePsi ?? null;
  const residualPressurePsi =
    inletPressurePsi !== null ? inletPressurePsi - headLossPsi - elevationHeadPsi : null;

  let thrust: ThrustRestraintResult | null = null;
  if (input.fitting !== undefined && input.testPressurePsi !== undefined) {
    requirePositiveFinite(input.testPressurePsi, "testPressurePsi");
    const soilBearingPsf = input.soilBearingPsf ?? 2000;
    const safetyFactor = input.safetyFactor ?? 1.5;
    const coverDepthFt = input.coverDepthFt ?? 4.0;
    const soilUnitWeightPcf = input.soilUnitWeightPcf ?? 110;
    const soilFrictionAngleDeg = input.soilFrictionAngleDeg ?? 30;
    requirePositiveFinite(soilBearingPsf, "soilBearingPsf");
    requirePositiveFinite(safetyFactor, "safetyFactor");
    requirePositiveFinite(coverDepthFt, "coverDepthFt");
    requirePositiveFinite(soilUnitWeightPcf, "soilUnitWeightPcf");
    requirePositiveFinite(soilFrictionAngleDeg, "soilFrictionAngleDeg");

    const pipeAreaIn2 = (Math.PI * input.diameterIn * input.diameterIn) / 4;
    const paLbf = input.testPressurePsi * pipeAreaIn2;
    const defDeg = BEND_DEFLECTION_DEG[input.fitting] ?? null;
    const thrustForceLbf =
      defDeg !== null ? 2 * paLbf * Math.sin(((defDeg / 2) * Math.PI) / 180) : paLbf;
    const bearingAreaFt2 = (thrustForceLbf * safetyFactor) / soilBearingPsf;

    // AWWA M41 / DIPRA restrained-joint length estimation (granular soil, Type 3/4 trench).
    const diamFt = input.diameterIn / 12;
    const earthLoadLbPerFt = soilUnitWeightPcf * coverDepthFt * diamFt;
    const waterWeightLbPerFt = 62.4 * areaFt2;
    const pipeWeightLbPerFt = 2.75 * input.diameterIn; // representative DIP/PVC-lined weight approximation
    const normalForceLbPerFt = 2 * earthLoadLbPerFt + waterWeightLbPerFt + pipeWeightLbPerFt;
    const phiRad = (soilFrictionAngleDeg * Math.PI) / 180;
    const deltaRad = 0.7 * phiRad; // pipe-soil friction angle factor f_phi = 0.70
    const unitSoilFrictionLbPerFt = normalForceLbPerFt * Math.tan(deltaRad);

    let restrainedLengthFt: number;
    if (defDeg !== null) {
      const halfAngleRad = ((defDeg / 2) * Math.PI) / 180;
      const kp = Math.pow(Math.tan(Math.PI / 4 + phiRad / 2), 2);
      const trenchFactorKn = 0.6;
      const depthToCenterFt = coverDepthFt + diamFt / 2;
      const passiveBearingLbPerFt = trenchFactorKn * kp * soilUnitWeightPcf * depthToCenterFt * diamFt;
      restrainedLengthFt =
        (safetyFactor * paLbf * Math.tan(halfAngleRad)) / (unitSoilFrictionLbPerFt + 0.5 * passiveBearingLbPerFt);
    } else {
      restrainedLengthFt = (safetyFactor * paLbf) / unitSoilFrictionLbPerFt;
    }

    thrust = {
      fitting: input.fitting,
      deflectionDeg: defDeg,
      testPressurePsi: input.testPressurePsi,
      pipeAreaIn2,
      thrustForceLbf,
      safetyFactor,
      soilBearingPsf,
      bearingAreaFt2,
      unitSoilFrictionLbPerFt,
      restrainedLengthFt,
    };
  }

  const warnings: string[] = [];
  if (velocityFps > 10) {
    warnings.push(`Pipe velocity (${velocityFps.toFixed(2)} ft/s) exceeds 10.0 ft/s fire-main scour/surge threshold.`);
  } else if (velocityFps > 5) {
    warnings.push(`Pipe velocity (${velocityFps.toFixed(2)} ft/s) exceeds 5.0 ft/s domestic water design guideline.`);
  }
  if (residualPressurePsi !== null && residualPressurePsi < 20) {
    warnings.push(`Outlet residual pressure (${residualPressurePsi.toFixed(1)} psi) is below the 20 psi minimum system residual.`);
  }

  const citations: CivilCitation[] = thrust
    ? [HAZEN_WILLIAMS_CITATION, AWWA_M41_THRUST_CITATION]
    : [HAZEN_WILLIAMS_CITATION];

  return {
    lengthFt: input.lengthFt,
    diameterIn: input.diameterIn,
    flowGpm: input.flowGpm,
    hazenWilliamsC: c,
    velocityFps,
    headLossPsi,
    headLossFt,
    frictionSlopePsiPer100Ft,
    elevationChangeFt,
    elevationHeadPsi,
    inletPressurePsi,
    residualPressurePsi,
    thrust,
    warnings,
    citations,
    disclaimer: UTILITY_CALC_REVIEW_NOTICE,
  };
}

export const pressureHydraulicsInput = z
  .object({
    length_ft: z.number().nonnegative(),
    diameter_in: z.number().positive(),
    flow_gpm: z.number().nonnegative(),
    hazen_williams_c: z.number().positive().max(200).optional(),
    material: z.string().trim().min(1).max(64).optional(),
    inlet_pressure_psi: z.number().nonnegative().optional(),
    elevation_change_ft: z.number().finite().optional(),
    fitting: z.enum(THRUST_FITTING_TYPES).optional(),
    test_pressure_psi: z.number().positive().optional(),
    soil_bearing_psf: z.number().positive().optional(),
    safety_factor: z.number().positive().max(5).optional(),
    cover_depth_ft: z.number().positive().optional(),
    soil_unit_weight_pcf: z.number().positive().optional(),
    soil_friction_angle_deg: z.number().positive().max(45).optional(),
  })
  .strict()
  .refine((v) => !(v.fitting !== undefined && v.test_pressure_psi === undefined), {
    message: "Provide test_pressure_psi when fitting is specified for thrust restraint calculation.",
  });

export type PressureHydraulicsCalcInput = z.output<typeof pressureHydraulicsInput>;

export const PRESSURE_HYDRAULICS_EXAMPLE: z.input<typeof pressureHydraulicsInput> = {
  length_ft: 500,
  diameter_in: 8,
  flow_gpm: 750,
  material: "civil.dip",
  inlet_pressure_psi: 65,
  elevation_change_ft: 10,
  fitting: "bend_90",
  test_pressure_psi: 150,
  soil_bearing_psf: 2000,
};

export function runPressureHydraulicsCalc(input: PressureHydraulicsCalcInput): CalcOutput<PressureHydraulicsResult> {
  const res = computePressureHydraulics({
    lengthFt: input.length_ft,
    diameterIn: input.diameter_in,
    flowGpm: input.flow_gpm,
    ...(input.hazen_williams_c !== undefined ? { hazenWilliamsC: input.hazen_williams_c } : {}),
    ...(input.material !== undefined ? { material: input.material } : {}),
    ...(input.inlet_pressure_psi !== undefined ? { inletPressurePsi: input.inlet_pressure_psi } : {}),
    ...(input.elevation_change_ft !== undefined ? { elevationChangeFt: input.elevation_change_ft } : {}),
    ...(input.fitting !== undefined ? { fitting: input.fitting } : {}),
    ...(input.test_pressure_psi !== undefined ? { testPressurePsi: input.test_pressure_psi } : {}),
    ...(input.soil_bearing_psf !== undefined ? { soilBearingPsf: input.soil_bearing_psf } : {}),
    ...(input.safety_factor !== undefined ? { safetyFactor: input.safety_factor } : {}),
    ...(input.cover_depth_ft !== undefined ? { coverDepthFt: input.cover_depth_ft } : {}),
    ...(input.soil_unit_weight_pcf !== undefined ? { soilUnitWeightPcf: input.soil_unit_weight_pcf } : {}),
    ...(input.soil_friction_angle_deg !== undefined ? { soilFrictionAngleDeg: input.soil_friction_angle_deg } : {}),
  });

  const hwCite = [HAZEN_WILLIAMS_CITATION];
  const thrustCite = [AWWA_M41_THRUST_CITATION];

  const values: CalcOutput<PressureHydraulicsResult>["values"][number][] = [
    { key: "head_loss_psi", label: "Hazen-Williams friction loss (psi)", value: res.headLossPsi, unit: "psi", cite: hwCite },
    { key: "head_loss_ft", label: "Hazen-Williams friction head loss (ft)", value: res.headLossFt, unit: "ft", cite: hwCite },
    { key: "friction_slope_psi_per_100ft", label: "Friction slope", value: res.frictionSlopePsiPer100Ft, unit: "psi/100ft", cite: hwCite },
    { key: "velocity_fps", label: "Flow velocity", value: res.velocityFps, unit: "ft/s", cite: hwCite },
    { key: "elevation_head_psi", label: "Elevation head change", value: res.elevationHeadPsi, unit: "psi", cite: hwCite },
  ];
  if (res.residualPressurePsi !== null) {
    values.push({
      key: "residual_pressure_psi",
      label: "Residual pressure at outlet",
      value: res.residualPressurePsi,
      unit: "psi",
      cite: hwCite,
    });
  }
  if (res.thrust) {
    values.push(
      { key: "thrust_force_lbf", label: "Hydrostatic thrust force", value: res.thrust.thrustForceLbf, unit: "lbf", cite: thrustCite },
      { key: "thrust_bearing_area_ft2", label: "Thrust block bearing area", value: res.thrust.bearingAreaFt2, unit: "ft2", cite: thrustCite },
      { key: "restrained_length_ft", label: "AWWA M41 restrained joint length", value: res.thrust.restrainedLengthFt, unit: "ft", cite: thrustCite },
    );
  }

  const steps: CalcOutput<PressureHydraulicsResult>["steps"][number][] = [
    {
      label: "Hazen-Williams friction loss and velocity",
      detail: `D = ${res.diameterIn} in, L = ${res.lengthFt.toFixed(1)} ft, Q = ${res.flowGpm.toFixed(1)} gpm, C = ${res.hazenWilliamsC}: V = ${res.velocityFps.toFixed(2)} ft/s, pf = ${res.headLossPsi.toFixed(2)} psi (${res.headLossFt.toFixed(2)} ft head, ${res.frictionSlopePsiPer100Ft.toFixed(2)} psi/100 ft).`,
      cite: hwCite,
    },
  ];
  if (res.residualPressurePsi !== null && res.inletPressurePsi !== null) {
    steps.push({
      label: "Residual outlet pressure",
      detail: `${res.inletPressurePsi.toFixed(1)} psi inlet - ${res.headLossPsi.toFixed(2)} psi friction - ${res.elevationHeadPsi.toFixed(2)} psi elevation (${res.elevationChangeFt.toFixed(1)} ft) = ${res.residualPressurePsi.toFixed(2)} psi residual.`,
      cite: hwCite,
    });
  }
  if (res.thrust) {
    steps.push({
      label: "Thrust block and restrained joint length",
      detail: `${res.thrust.fitting} at ${res.thrust.testPressurePsi} psi test pressure: T = ${res.thrust.thrustForceLbf.toFixed(0)} lbf -> bearing area = ${res.thrust.bearingAreaFt2.toFixed(2)} ft² (SF ${res.thrust.safetyFactor}, ${res.thrust.soilBearingPsf} psf soil), restrained length Lr = ${res.thrust.restrainedLengthFt.toFixed(1)} ft.`,
      cite: thrustCite,
    });
  }

  const issues: CalcOutput<PressureHydraulicsResult>["issues"][number][] = res.warnings.map((message) => ({
    severity: "warning",
    message,
    cite: hwCite,
  }));
  issues.push({ severity: "info", message: UTILITY_CALC_REVIEW_NOTICE, cite: res.citations });

  return { values, steps, issues, detail: res };
}

export const PRESSURE_HYDRAULICS_CALC = defineCalc({
  id: "civil.pressure_hydraulics",
  version: "1.0.0",
  domain: "civil",
  title: "Pressure-pipe hydraulics and thrust restraint (Hazen-Williams / AWWA M41)",
  summary:
    "Computes Hazen-Williams head loss (ft & psi), velocity (fps), friction slope (psi/100 ft), elevation head, outlet residual pressure, and optional thrust block bearing area and AWWA M41 restrained-joint length.",
  codeFamily: null,
  needsModel: false,
  input: pressureHydraulicsInput,
  example: PRESSURE_HYDRAULICS_EXAMPLE,
  run: (input) => runPressureHydraulicsCalc(input),
});

// ---------------------------------------------------------------------------
// 4. Gravity Sanitary Sewer Hydraulics (civil.sanitary_hydraulics)
// ---------------------------------------------------------------------------

/** Ten States Standards (GLUMRB §33.41) minimum sanitary sewer slopes (%) by nominal pipe diameter (in). */
export const TEN_STATES_MIN_SLOPE_PCT: Readonly<Record<number, number>> = {
  4: 2.08,
  6: 0.6,
  8: 0.4,
  10: 0.28,
  12: 0.22,
  15: 0.15,
  18: 0.12,
  24: 0.08,
};

/**
 * Returns Ten States Standards minimum gravity sanitary slope (%) for `diameterIn` (in).
 * For 6 in. pipes, `"lateral"` returns 2.08% (1/4 in/ft building service) and `"main"` returns 0.60%.
 * Unlisted sizes fall back to the exact slope achieving 2.0 ft/s full-flow velocity at n = 0.013.
 */
export function tenStatesMinSlopePct(diameterIn: number, pipeRole: "main" | "lateral" = "main"): number {
  requirePositiveFinite(diameterIn, "pipe diameter (in)");
  const rounded = Math.round(diameterIn);
  if (Math.abs(diameterIn - rounded) < 1e-6) {
    if (rounded === 6 && pipeRole === "lateral") return 2.08;
    const hit = TEN_STATES_MIN_SLOPE_PCT[rounded];
    if (hit !== undefined) return hit;
  }
  const rFt = diameterIn / 12 / 4;
  const sFtPerFt = Math.pow((2.0 * DEFAULT_UTILITY_MANNING_N) / (MANNING_KU_US * Math.pow(rFt, 2 / 3)), 2);
  return sFtPerFt * 100;
}

export interface SanitaryHydraulicsInput {
  /** Nominal pipe diameter in inches. */
  readonly diameterIn: number;
  /** Pipe slope in percent (e.g. 0.40 for 0.40%). */
  readonly slopePct: number;
  /** Peak sanitary flow in gpm (give either `peakFlowGpm` or `peakFlowCfs`; default 0). */
  readonly peakFlowGpm?: number;
  /** Peak sanitary flow in cfs (give either `peakFlowGpm` or `peakFlowCfs`; default 0). */
  readonly peakFlowCfs?: number;
  /** Explicit Manning's n; overrides `material` lookup (default 0.013). */
  readonly manningN?: number;
  /** Optional material id for Manning's n lookup (e.g. "civil.pvc_sdr35", "civil.dip"). */
  readonly material?: string;
  /** Pipe role for 6 in. minimum slope distinction ("main" = 0.60%, "lateral" = 2.08%; default "main"). */
  readonly pipeRole?: "main" | "lateral";
}

export interface SanitaryHydraulicsResult {
  readonly diameterIn: number;
  readonly slopePct: number;
  readonly manningN: number;
  readonly pipeRole: "main" | "lateral";
  readonly peakFlowGpm: number;
  readonly peakFlowCfs: number;
  readonly minSlopePct: number;
  readonly meetsMinSlope: boolean;
  readonly fullCapacityCfs: number;
  readonly fullCapacityGpm: number;
  readonly fullVelocityFps: number;
  readonly normalDepthIn: number;
  readonly depthRatio: number;
  readonly maxDepthRatio: number;
  readonly meetsDepthRatio: boolean;
  readonly actualVelocityFps: number;
  readonly minVelocityFps: number;
  readonly meetsFullVelocity: boolean;
  readonly meetsActualVelocity: boolean;
  readonly surcharged: boolean;
  readonly partialFlow: PartialFlowResult;
  readonly warnings: readonly string[];
  readonly citations: readonly CivilCitation[];
  readonly disclaimer: string;
}

/**
 * Evaluates gravity sanitary sewer hydraulics against Ten States Standards:
 * minimum slope by diameter, Manning full/partial-flow capacity & velocity,
 * 2.0 ft/s self-cleansing velocity check, and max d/D ratio (0.50 for <=15", 0.75 for >=18").
 */
export function computeSanitaryHydraulics(input: SanitaryHydraulicsInput): SanitaryHydraulicsResult {
  requirePositiveFinite(input.diameterIn, "pipe diameter (in)");
  requireNonNegativeFinite(input.slopePct, "pipe slope (%)");
  if (input.peakFlowGpm !== undefined) requireNonNegativeFinite(input.peakFlowGpm, "peakFlowGpm");
  if (input.peakFlowCfs !== undefined) requireNonNegativeFinite(input.peakFlowCfs, "peakFlowCfs");

  const n =
    input.manningN !== undefined
      ? input.manningN
      : input.material !== undefined
        ? utilityManningNFor(input.material)
        : DEFAULT_UTILITY_MANNING_N;
  requirePositiveFinite(n, "Manning's n");

  const pipeRole = input.pipeRole ?? "main";
  const peakFlowCfs =
    input.peakFlowCfs !== undefined
      ? input.peakFlowCfs
      : input.peakFlowGpm !== undefined
        ? input.peakFlowGpm / GPM_PER_CFS
        : 0;
  const peakFlowGpm = peakFlowCfs * GPM_PER_CFS;

  const partial = circularPartialFlow(input.diameterIn / 12, input.slopePct / 100, n, peakFlowCfs);
  const minSlopePct = tenStatesMinSlopePct(input.diameterIn, pipeRole);
  const meetsMinSlope = input.slopePct >= minSlopePct - 1e-6;
  const minVelocityFps = 2.0;
  const meetsFullVelocity = partial.fullVelocityFps >= minVelocityFps - 1e-6;
  const actualVelocityFps = peakFlowCfs > 0 ? partial.velocityFps : partial.fullVelocityFps;
  const meetsActualVelocity = actualVelocityFps >= minVelocityFps - 1e-6;
  const maxDepthRatio = input.diameterIn <= 15 ? 0.5 : 0.75;
  const meetsDepthRatio = peakFlowCfs > 0 ? !partial.surcharged && partial.depthRatio <= maxDepthRatio + 1e-6 : true;

  const warnings: string[] = [];
  if (!meetsMinSlope) {
    warnings.push(
      `Pipe slope (${input.slopePct.toFixed(2)}%) is flatter than the Ten States ${minSlopePct.toFixed(2)}% minimum for ${input.diameterIn} in. ${pipeRole}.`,
    );
  }
  if (!meetsFullVelocity) {
    warnings.push(
      `Full-flow velocity (${partial.fullVelocityFps.toFixed(2)} ft/s) is below the 2.0 ft/s self-cleansing minimum.`,
    );
  } else if (peakFlowCfs > 0 && !meetsActualVelocity) {
    warnings.push(
      `Partial-flow velocity (${partial.velocityFps.toFixed(2)} ft/s at ${peakFlowGpm.toFixed(1)} gpm) is below 2.0 ft/s self-cleansing velocity.`,
    );
  }
  if (partial.surcharged) {
    warnings.push(
      `Peak flow (${peakFlowGpm.toFixed(1)} gpm / ${peakFlowCfs.toFixed(3)} cfs) exceeds full gravity capacity (${(partial.fullCapacityCfs * GPM_PER_CFS).toFixed(1)} gpm).`,
    );
  } else if (!meetsDepthRatio) {
    warnings.push(
      `Peak flow depth ratio d/D = ${partial.depthRatio.toFixed(2)} exceeds the ${maxDepthRatio.toFixed(2)} maximum for ${input.diameterIn} in. sanitary pipe.`,
    );
  }

  return {
    diameterIn: input.diameterIn,
    slopePct: input.slopePct,
    manningN: n,
    pipeRole,
    peakFlowGpm,
    peakFlowCfs,
    minSlopePct,
    meetsMinSlope,
    fullCapacityCfs: partial.fullCapacityCfs,
    fullCapacityGpm: partial.fullCapacityCfs * GPM_PER_CFS,
    fullVelocityFps: partial.fullVelocityFps,
    normalDepthIn: partial.normalDepthFt * 12,
    depthRatio: partial.depthRatio,
    maxDepthRatio,
    meetsDepthRatio,
    actualVelocityFps,
    minVelocityFps,
    meetsFullVelocity,
    meetsActualVelocity,
    surcharged: partial.surcharged,
    partialFlow: partial,
    warnings,
    citations: [TEN_STATES_MIN_SLOPE_CITATION, MANNING_EQUATION],
    disclaimer: UTILITY_CALC_REVIEW_NOTICE,
  };
}

export const sanitaryHydraulicsInput = z
  .object({
    diameter_in: z.number().positive(),
    slope_pct: z.number().nonnegative(),
    peak_flow_gpm: z.number().nonnegative().optional(),
    peak_flow_cfs: z.number().nonnegative().optional(),
    manning_n: z.number().positive().max(0.1).optional(),
    material: z.string().trim().min(1).max(64).optional(),
    pipe_role: z.enum(["main", "lateral"]).optional(),
  })
  .strict()
  .refine((v) => !(v.peak_flow_gpm !== undefined && v.peak_flow_cfs !== undefined), {
    message: "Provide peak flow in either peak_flow_gpm or peak_flow_cfs, not both.",
  });

export type SanitaryHydraulicsCalcInput = z.output<typeof sanitaryHydraulicsInput>;

export const SANITARY_HYDRAULICS_EXAMPLE: z.input<typeof sanitaryHydraulicsInput> = {
  diameter_in: 8,
  slope_pct: 0.5,
  peak_flow_gpm: 120,
  material: "civil.pvc_sdr35",
  pipe_role: "main",
};

export function runSanitaryHydraulicsCalc(input: SanitaryHydraulicsCalcInput): CalcOutput<SanitaryHydraulicsResult> {
  const res = computeSanitaryHydraulics({
    diameterIn: input.diameter_in,
    slopePct: input.slope_pct,
    ...(input.peak_flow_gpm !== undefined ? { peakFlowGpm: input.peak_flow_gpm } : {}),
    ...(input.peak_flow_cfs !== undefined ? { peakFlowCfs: input.peak_flow_cfs } : {}),
    ...(input.manning_n !== undefined ? { manningN: input.manning_n } : {}),
    ...(input.material !== undefined ? { material: input.material } : {}),
    ...(input.pipe_role !== undefined ? { pipeRole: input.pipe_role } : {}),
  });

  const cite = res.citations;
  const issues: CalcOutput<SanitaryHydraulicsResult>["issues"][number][] = res.warnings.map((message) => ({
    severity: "warning",
    message,
    cite,
  }));
  issues.push({ severity: "info", message: UTILITY_CALC_REVIEW_NOTICE, cite });

  return {
    values: [
      { key: "min_slope_pct", label: "Ten States minimum slope", value: res.minSlopePct, unit: "%", cite: [TEN_STATES_MIN_SLOPE_CITATION] },
      { key: "full_capacity_gpm", label: "Full-pipe capacity (GPM)", value: res.fullCapacityGpm, unit: "gpm", cite },
      { key: "full_capacity_cfs", label: "Full-pipe capacity (cfs)", value: res.fullCapacityCfs, unit: "cfs", cite },
      { key: "full_velocity_fps", label: "Full-flow velocity", value: res.fullVelocityFps, unit: "ft/s", cite },
      { key: "actual_velocity_fps", label: "Design-flow velocity", value: res.actualVelocityFps, unit: "ft/s", cite },
      { key: "normal_depth_in", label: "Normal flow depth", value: res.normalDepthIn, unit: "in", cite },
      { key: "depth_ratio", label: "Depth ratio (d/D)", value: res.depthRatio, unit: "1", cite },
    ],
    steps: [
      {
        label: "Minimum slope check",
        detail: `${res.diameterIn} in. sanitary ${res.pipeRole} at ${res.slopePct.toFixed(2)}% vs Ten States minimum ${res.minSlopePct.toFixed(2)}%: ${res.meetsMinSlope ? "PASS" : "FAIL"}.`,
        cite: [TEN_STATES_MIN_SLOPE_CITATION],
      },
      {
        label: "Manning full and partial flow",
        detail: `n = ${res.manningN}: Q_full = ${res.fullCapacityGpm.toFixed(1)} gpm (${res.fullCapacityCfs.toFixed(3)} cfs) at V_full = ${res.fullVelocityFps.toFixed(2)} ft/s; at Q = ${res.peakFlowGpm.toFixed(1)} gpm -> d = ${res.normalDepthIn.toFixed(2)} in (d/D = ${res.depthRatio.toFixed(2)} vs ${res.maxDepthRatio.toFixed(2)} max), V = ${res.actualVelocityFps.toFixed(2)} ft/s.`,
        cite,
      },
    ],
    issues,
    detail: res,
  };
}

export const SANITARY_HYDRAULICS_CALC = defineCalc({
  id: "civil.sanitary_hydraulics",
  version: "1.0.0",
  domain: "civil",
  title: "Gravity sanitary sewer hydraulics (Ten States / Manning)",
  summary:
    "Checks gravity sanitary sewer slope against Ten States Standards minimums, computes Manning full and partial-flow capacity, normal depth (d/D <= 0.50 for <=15 in., <= 0.75 for >=18 in.), and 2.0 ft/s self-cleansing velocity.",
  codeFamily: null,
  needsModel: false,
  input: sanitaryHydraulicsInput,
  example: SANITARY_HYDRAULICS_EXAMPLE,
  run: (input) => runSanitaryHydraulicsCalc(input),
});
