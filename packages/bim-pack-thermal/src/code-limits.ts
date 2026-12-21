// SPDX-License-Identifier: Apache-2.0

/**
 * Prescriptive building-envelope limits for the code basis a check selects.
 *
 * IECC 2021 Commercial Provisions:
 * - Table C402.1.4 "Opaque thermal envelope assembly maximum requirements,
 *   U-factor method" (roofs, above-grade walls, floors, slab F-factor, opaque
 *   doors), in "All other" and "Group R" columns by climate zone.
 * - Table C402.1.3 "Opaque thermal envelope insulation component minimum
 *   requirements, R-value method" (shown as the matching R-value words only).
 * - Table C402.4 "Building envelope fenestration maximum U-factor and SHGC
 *   requirements" (one column per climate zone; not split by occupancy).
 * - C402.4.1: vertical fenestration area not more than 30 % of the gross
 *   above-grade wall area; C402.4.1.1 allows 40 % in climate zones 0 to 6
 *   with daylight-responsive controls; skylights not more than 3 % of roof.
 *
 * Climate-zone columns of the IECC tables: 0 and 1, 2, 3, 4 except marine,
 * 5 and marine 4, 6, 7, 8. Values transcribed from the published 2021 IECC
 * tables; a licensed reviewer confirms them against the edition the authority
 * having jurisdiction adopted, with its local amendments. The Florida Building
 * Code, Energy Conservation is a separate edition and is not encoded here.
 */

/** The code a check compares assemblies against. */
export type EnvelopeCodeBasis = "ashrae_90_1_2019" | "iecc_2021";
/** IECC Table C402.1.3/C402.1.4 column: residential Group R, or all other occupancies. */
export type EnvelopeOccupancy = "group_r" | "all_other";
export type IeccWallClass = "mass" | "metal_building" | "metal_framed" | "wood_framed_and_other";
export type IeccRoofClass = "insulation_above_deck" | "metal_building" | "attic_and_other";
export type IeccFloorClass = "mass" | "joist_framing";

export const ENVELOPE_CODE_BASES: readonly EnvelopeCodeBasis[] = ["ashrae_90_1_2019", "iecc_2021"];

/** The columns of the IECC 2021 C402 tables, in order. */
const IECC_COLUMNS = ["0-1", "2", "3", "4", "5_marine4", "6", "7", "8"] as const;
type IeccColumn = (typeof IECC_COLUMNS)[number];

/** [all other, Group R] U-factor (Btu/h·ft²·°F) per column. */
type Pair = readonly [number, number];
type ByColumn<T> = readonly [T, T, T, T, T, T, T, T];

// Table C402.1.4 (U-factor method), IECC 2021.
const C402_1_4_ROOF: Readonly<Record<IeccRoofClass, ByColumn<Pair>>> = {
  insulation_above_deck: [[0.048, 0.039], [0.039, 0.039], [0.039, 0.039], [0.032, 0.032], [0.032, 0.032], [0.032, 0.032], [0.028, 0.028], [0.028, 0.028]],
  metal_building: [[0.035, 0.035], [0.035, 0.035], [0.035, 0.035], [0.035, 0.035], [0.035, 0.035], [0.031, 0.029], [0.029, 0.029], [0.026, 0.026]],
  attic_and_other: [[0.027, 0.027], [0.027, 0.027], [0.027, 0.027], [0.021, 0.021], [0.021, 0.021], [0.021, 0.021], [0.017, 0.017], [0.017, 0.017]],
};
const C402_1_4_WALL: Readonly<Record<IeccWallClass, ByColumn<Pair>>> = {
  mass: [[0.151, 0.151], [0.151, 0.123], [0.123, 0.104], [0.104, 0.09], [0.09, 0.08], [0.08, 0.071], [0.071, 0.071], [0.037, 0.037]],
  metal_building: [[0.079, 0.079], [0.079, 0.079], [0.079, 0.052], [0.052, 0.05], [0.05, 0.05], [0.05, 0.05], [0.044, 0.039], [0.039, 0.039]],
  metal_framed: [[0.077, 0.077], [0.077, 0.064], [0.064, 0.064], [0.064, 0.064], [0.055, 0.055], [0.049, 0.049], [0.049, 0.042], [0.037, 0.037]],
  wood_framed_and_other: [[0.064, 0.064], [0.064, 0.064], [0.064, 0.064], [0.064, 0.064], [0.051, 0.051], [0.051, 0.051], [0.051, 0.051], [0.032, 0.032]],
};
const C402_1_4_FLOOR: Readonly<Record<IeccFloorClass, ByColumn<Pair>>> = {
  mass: [[0.322, 0.322], [0.107, 0.087], [0.074, 0.074], [0.057, 0.051], [0.057, 0.051], [0.051, 0.051], [0.042, 0.042], [0.038, 0.038]],
  joist_framing: [[0.066, 0.066], [0.033, 0.033], [0.033, 0.033], [0.033, 0.033], [0.033, 0.033], [0.027, 0.027], [0.027, 0.027], [0.027, 0.027]],
};
/** Unheated slab-on-grade F-factor, Btu/(h·ft·°F). */
const C402_1_4_SLAB_UNHEATED_F: ByColumn<Pair> = [[0.73, 0.73], [0.73, 0.73], [0.73, 0.54], [0.52, 0.52], [0.52, 0.51], [0.51, 0.434], [0.51, 0.434], [0.434, 0.424]];
const C402_1_4_SWINGING_DOOR_U = 0.37;
const C402_1_4_GARAGE_DOOR_U = 0.31;

// Table C402.1.3 (R-value method), IECC 2021: the words for the rows the U-factor check uses.
const C402_1_3_WALL_WORDS: Readonly<Record<IeccWallClass, ByColumn<readonly [string, string]>>> = {
  mass: [["R-5.7ci", "R-5.7ci"], ["R-5.7ci", "R-7.6ci"], ["R-7.6ci", "R-9.5ci"], ["R-9.5ci", "R-11.4ci"], ["R-11.4ci", "R-13.3ci"], ["R-13.3ci", "R-15.2ci"], ["R-15.2ci", "R-15.2ci"], ["R-25ci", "R-25ci"]],
  metal_building: [["see C402.1.3", "see C402.1.3"], ["see C402.1.3", "see C402.1.3"], ["see C402.1.3", "see C402.1.3"], ["see C402.1.3", "see C402.1.3"], ["see C402.1.3", "see C402.1.3"], ["see C402.1.3", "see C402.1.3"], ["see C402.1.3", "see C402.1.3"], ["see C402.1.3", "see C402.1.3"]],
  metal_framed: [["R-13 + R-5ci", "R-13 + R-5ci"], ["R-13 + R-5ci", "R-13 + R-7.5ci"], ["R-13 + R-7.5ci", "R-13 + R-7.5ci"], ["R-13 + R-7.5ci", "R-13 + R-7.5ci"], ["R-13 + R-10ci", "R-13 + R-10ci"], ["R-13 + R-12.5ci", "R-13 + R-12.5ci"], ["R-13 + R-12.5ci", "R-13 + R-15.6ci"], ["R-13 + R-18.8ci", "R-13 + R-18.8ci"]],
  wood_framed_and_other: [
    ["R-13 + R-3.8ci or R-20", "R-13 + R-3.8ci or R-20"], ["R-13 + R-3.8ci or R-20", "R-13 + R-3.8ci or R-20"], ["R-13 + R-3.8ci or R-20", "R-13 + R-3.8ci or R-20"], ["R-13 + R-3.8ci or R-20", "R-13 + R-3.8ci or R-20"],
    ["R-13 + R-7.5ci or R-20 + R-3.8ci", "R-13 + R-7.5ci or R-20 + R-3.8ci"], ["R-13 + R-7.5ci or R-20 + R-3.8ci", "R-13 + R-7.5ci or R-20 + R-3.8ci"], ["R-13 + R-7.5ci or R-20 + R-3.8ci", "R-13 + R-7.5ci or R-20 + R-3.8ci"], ["R-13 + R-18.8ci", "R-13 + R-18.8ci"],
  ],
};
const C402_1_3_ROOF_WORDS: Readonly<Record<IeccRoofClass, ByColumn<readonly [string, string]>>> = {
  insulation_above_deck: [["R-20ci", "R-25ci"], ["R-25ci", "R-25ci"], ["R-25ci", "R-25ci"], ["R-30ci", "R-30ci"], ["R-30ci", "R-30ci"], ["R-30ci", "R-30ci"], ["R-35ci", "R-35ci"], ["R-35ci", "R-35ci"]],
  metal_building: [["see C402.1.3", "see C402.1.3"], ["see C402.1.3", "see C402.1.3"], ["see C402.1.3", "see C402.1.3"], ["see C402.1.3", "see C402.1.3"], ["see C402.1.3", "see C402.1.3"], ["see C402.1.3", "see C402.1.3"], ["see C402.1.3", "see C402.1.3"], ["see C402.1.3", "see C402.1.3"]],
  attic_and_other: [["R-38", "R-38"], ["R-38", "R-38"], ["R-38", "R-38"], ["R-49", "R-49"], ["R-49", "R-49"], ["R-49", "R-49"], ["R-60", "R-60"], ["R-60", "R-60"]],
};

// Table C402.4 (fenestration), IECC 2021.
const C402_4_FIXED_U: ByColumn<number> = [0.5, 0.45, 0.42, 0.36, 0.36, 0.34, 0.29, 0.26];
const C402_4_OPERABLE_U: ByColumn<number> = [0.62, 0.6, 0.54, 0.45, 0.45, 0.42, 0.36, 0.32];
const C402_4_ENTRANCE_DOOR_U: ByColumn<number> = [0.83, 0.77, 0.68, 0.63, 0.63, 0.63, 0.63, 0.63];
const C402_4_SKYLIGHT_U: ByColumn<number> = [0.7, 0.65, 0.55, 0.5, 0.5, 0.5, 0.44, 0.41];
/** [fixed, operable] SHGC for projection factor PF < 0.2, 0.2 <= PF < 0.5, PF >= 0.5. */
const C402_4_SHGC: Readonly<Record<"pf_lt_0_2" | "pf_0_2_to_0_5" | "pf_ge_0_5", ByColumn<Pair>>> = {
  pf_lt_0_2: [[0.23, 0.21], [0.25, 0.23], [0.25, 0.23], [0.36, 0.33], [0.38, 0.33], [0.38, 0.34], [0.4, 0.36], [0.4, 0.36]],
  pf_0_2_to_0_5: [[0.28, 0.25], [0.3, 0.28], [0.3, 0.28], [0.43, 0.4], [0.46, 0.4], [0.46, 0.41], [0.48, 0.43], [0.48, 0.43]],
  pf_ge_0_5: [[0.37, 0.34], [0.4, 0.37], [0.4, 0.37], [0.58, 0.53], [0.61, 0.53], [0.61, 0.54], [0.64, 0.58], [0.64, 0.58]],
};
const C402_4_SKYLIGHT_SHGC: ByColumn<number | null> = [0.3, 0.3, 0.3, 0.4, 0.4, 0.4, null, null];

/** One set of prescriptive limits a check compares against, whichever code it comes from. */
export interface EnvelopeCodeLimitSet {
  readonly codeBasis: EnvelopeCodeBasis;
  /** Words for the basis and its tables, e.g. "IECC 2021 C402.1.4 / C402.4 (Group R)". */
  readonly label: string;
  readonly climateZone: string;
  /** IECC column used; absent for ASHRAE 90.1 (nonresidential column). */
  readonly occupancy?: EnvelopeOccupancy;
  /** Max above-grade wall U-factor by wall class, Btu/(h·ft²·°F). 90.1 gives one value for every class. */
  readonly wallMaxUIp: Readonly<Record<IeccWallClass, number>>;
  /** Max roof U-factor by roof class, Btu/(h·ft²·°F). */
  readonly roofMaxUIp: Readonly<Record<IeccRoofClass, number>>;
  /** Max exposed floor U-factor by floor class, Btu/(h·ft²·°F). */
  readonly floorMaxUIp: Readonly<Record<IeccFloorClass, number>>;
  /** Slab-on-grade: an effective U-factor limit (90.1 reference value) or null when the code limits an F-factor this check does not compute. */
  readonly slabMaxUIp: number | null;
  /** Unheated slab F-factor limit, Btu/(h·ft·°F), when the code gives one. */
  readonly slabMaxFFactorIp?: number;
  readonly windowMaxUIp: number;
  readonly operableWindowMaxUIp: number;
  /** SHGC limit applied to vertical fenestration (fixed, projection factor < 0.2 assumed). */
  readonly windowMaxShgc: number;
  readonly skylightMaxUIp: number;
  readonly skylightMaxShgc: number | null;
  readonly doorMaxUIp: number;
  readonly garageDoorMaxUIp?: number;
  readonly entranceDoorMaxUIp: number;
  /** Maximum vertical fenestration, % of gross above-grade wall area. */
  readonly maxWwrPct: number;
  /** Maximum with daylight-responsive controls (IECC C402.4.1.1, climate zones 0 to 6), when the code allows one. */
  readonly maxWwrPctWithDaylightControls?: number;
  readonly maxSkylightPctOfRoof?: number;
  /** R-value method words for the same rows (IECC C402.1.3), for display. */
  readonly rValueWords?: { readonly wall: Readonly<Record<IeccWallClass, string>>; readonly roof: Readonly<Record<IeccRoofClass, string>> };
  /** The clauses each limit comes from. */
  readonly clauses: { readonly opaque: string; readonly fenestration: string; readonly wwr: string };
}

function ieccColumnOf(rawZone: string): IeccColumn | null {
  const z = rawZone.trim().toUpperCase();
  const digit = z.charAt(0);
  switch (digit) {
    case "0":
    case "1":
      return "0-1";
    case "2":
      return "2";
    case "3":
      return "3";
    case "4":
      return z === "4C" ? "5_marine4" : "4";
    case "5":
      return "5_marine4";
    case "6":
      return "6";
    case "7":
      return "7";
    case "8":
      return "8";
    default:
      return null;
  }
}

function pick<T>(row: ByColumn<T>, col: IeccColumn): T {
  return row[IECC_COLUMNS.indexOf(col)] as T;
}

/**
 * IECC 2021 C402 prescriptive limits for a climate zone and occupancy column.
 * Returns null for a zone the tables have no column for.
 */
export function iecc2021EnvelopeLimits(climateZone: string, occupancy: EnvelopeOccupancy): EnvelopeCodeLimitSet | null {
  const col = ieccColumnOf(climateZone);
  if (!col) return null;
  const i = occupancy === "group_r" ? 1 : 0;
  const map = <K extends string>(table: Readonly<Record<K, ByColumn<Pair>>>): Record<K, number> => {
    const out = {} as Record<K, number>;
    for (const k of Object.keys(table) as K[]) out[k] = pick(table[k], col)[i];
    return out;
  };
  const words = <K extends string>(table: Readonly<Record<K, ByColumn<readonly [string, string]>>>): Record<K, string> => {
    const out = {} as Record<K, string>;
    for (const k of Object.keys(table) as K[]) out[k] = pick(table[k], col)[i];
    return out;
  };
  const daylightAllowed = col !== "7" && col !== "8";
  return {
    codeBasis: "iecc_2021",
    label: `IECC 2021 C402.1.4 / C402.4 (${occupancy === "group_r" ? "Group R" : "all other"})`,
    climateZone: climateZone.trim().toUpperCase(),
    occupancy,
    wallMaxUIp: map(C402_1_4_WALL),
    roofMaxUIp: map(C402_1_4_ROOF),
    floorMaxUIp: map(C402_1_4_FLOOR),
    slabMaxUIp: null,
    slabMaxFFactorIp: pick(C402_1_4_SLAB_UNHEATED_F, col)[i],
    windowMaxUIp: pick(C402_4_FIXED_U, col),
    operableWindowMaxUIp: pick(C402_4_OPERABLE_U, col),
    windowMaxShgc: pick(C402_4_SHGC.pf_lt_0_2, col)[0],
    skylightMaxUIp: pick(C402_4_SKYLIGHT_U, col),
    skylightMaxShgc: pick(C402_4_SKYLIGHT_SHGC, col),
    doorMaxUIp: C402_1_4_SWINGING_DOOR_U,
    garageDoorMaxUIp: C402_1_4_GARAGE_DOOR_U,
    entranceDoorMaxUIp: pick(C402_4_ENTRANCE_DOOR_U, col),
    maxWwrPct: 30,
    ...(daylightAllowed ? { maxWwrPctWithDaylightControls: 40 } : {}),
    maxSkylightPctOfRoof: 3,
    rValueWords: { wall: words(C402_1_3_WALL_WORDS), roof: words(C402_1_3_ROOF_WORDS) },
    clauses: {
      opaque: "IECC 2021 Table C402.1.4 (U-factor method); R-value alternative Table C402.1.3",
      fenestration: "IECC 2021 Table C402.4 (fixed fenestration, projection factor < 0.2 assumed)",
      wwr: daylightAllowed ? "IECC 2021 C402.4.1 (30 %), C402.4.1.1 (40 % with daylight-responsive controls)" : "IECC 2021 C402.4.1 (30 %)",
    },
  };
}

/** The pieces of an ASHRAE 90.1 row a limit set is built from. */
export interface Ashrae901LimitsLike {
  readonly climateZone: string;
  readonly extWallMaxUIp: number;
  readonly roofMaxUIp: number;
  readonly slabMaxUIp: number;
  readonly windowMaxUIp: number;
  readonly windowMaxShgc: number;
  readonly doorMaxUIp: number;
  readonly entranceDoorMaxUIp: number;
  readonly maxWwrPct: number;
}

/** The ASHRAE 90.1-2019 nonresidential limits in the shape every check reads. */
export function ashrae901LimitSet(l: Ashrae901LimitsLike): EnvelopeCodeLimitSet {
  const wall = l.extWallMaxUIp;
  return {
    codeBasis: "ashrae_90_1_2019",
    label: "ASHRAE 90.1-2019 §5.5 (nonresidential)",
    climateZone: l.climateZone,
    wallMaxUIp: { mass: wall, metal_building: wall, metal_framed: wall, wood_framed_and_other: wall },
    roofMaxUIp: { insulation_above_deck: l.roofMaxUIp, metal_building: l.roofMaxUIp, attic_and_other: l.roofMaxUIp },
    floorMaxUIp: { mass: l.slabMaxUIp, joist_framing: l.slabMaxUIp },
    slabMaxUIp: l.slabMaxUIp,
    windowMaxUIp: l.windowMaxUIp,
    operableWindowMaxUIp: l.windowMaxUIp,
    windowMaxShgc: l.windowMaxShgc,
    skylightMaxUIp: l.windowMaxUIp,
    skylightMaxShgc: l.windowMaxShgc,
    doorMaxUIp: l.doorMaxUIp,
    entranceDoorMaxUIp: l.entranceDoorMaxUIp,
    maxWwrPct: l.maxWwrPct,
    clauses: {
      opaque: "ASHRAE 90.1-2019 Tables 5.5-0 to 5.5-8 (nonresidential)",
      fenestration: "ASHRAE 90.1-2019 Tables 5.5-0 to 5.5-8 (fixed vertical fenestration)",
      wwr: "ASHRAE 90.1-2019 §5.5.4.2.1 (40 %)",
    },
  };
}

/** Words for a code basis id. */
export function envelopeCodeBasisLabel(basis: EnvelopeCodeBasis): string {
  return basis === "iecc_2021" ? "IECC 2021" : "ASHRAE 90.1-2019";
}

/** 35 lb/ft² of wall surface, the IECC C402.2.2 mass-wall weight, in kg/m². */
export const MASS_WALL_MIN_AREAL_MASS_KG_PER_M2 = 35 * 4.882427636;
/** 7 Btu/(ft²·°F), the IECC C402.2.2 mass-wall heat capacity, in J/(m²·K). */
export const MASS_WALL_MIN_HEAT_CAPACITY_J_PER_M2K = 7 * 20441.7;

/**
 * Whether an assembly is a mass wall or mass floor for the IECC tables
 * (C402.2.2 items 1 and 3): at least 35 lb/ft² of surface, or a heat capacity
 * above 7 Btu/(ft²·°F).
 */
export function isMassAssembly(arealMassKgPerM2: number, heatCapacityJPerM2K: number): boolean {
  return arealMassKgPerM2 >= MASS_WALL_MIN_AREAL_MASS_KG_PER_M2 || heatCapacityJPerM2K > MASS_WALL_MIN_HEAT_CAPACITY_J_PER_M2K;
}
