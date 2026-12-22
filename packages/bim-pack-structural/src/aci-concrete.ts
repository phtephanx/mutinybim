import type { CalcOutput } from "@permitzip/bim-pack/runtime";
import { z } from "zod";

/**
 * Shared pieces of the reinforced concrete calcs (`struct.spread_footing`,
 * `struct.wall_footing`, `struct.rc_column`, `struct.prestressed_member`): the ASTM A615 bar table, the
 * ACI 318-19 strength reduction factors, the stress block factor β1, the
 * flexure and shear expressions footings use, the tension development
 * length, and the citation rows every value carries.
 *
 * Everything here works in inches, pounds and psi (the units ACI 318's US
 * customary expressions are written in); each calc converts at its edges.
 * The clause numbers name ACI 318-19 sections in our own words: no code text
 * is reproduced.
 */

type Output = CalcOutput<unknown>;
export type Citation = Output["values"][number]["cite"][number];
export type CalcIssue = Output["issues"][number];
export type CalcStep = Output["steps"][number];
export type CalcValue = Output["values"][number];

export const ACI_318 = { code: "ACI 318", edition: "2019" } as const;

/** One ACI 318-19 clause, cited in our own words. */
export function aci(clause: string, detail: string): Citation {
  return { source: "code", code: ACI_318.code, edition: ACI_318.edition, clause, detail, text: `ACI 318-19 ${clause}, ${detail}` };
}

export const ASCE7_BASIC_COMBINATIONS: Citation = {
  source: "code",
  code: "ASCE 7",
  edition: "2022",
  clause: "2.3.1",
  detail: "strength combinations 1 (1.4D) and 2 (1.2D + 1.6L) with only dead and live load present",
  text: "ASCE 7-22 2.3.1, combinations 1 and 2 with only D and L present",
};

/** What the values that come straight from the inputs rest on. */
export const ALLOWABLE_BEARING_BASIS: Citation = {
  source: "design_criteria",
  code: "Geotechnical report",
  edition: null,
  clause: "allowable bearing pressure",
  detail: "an input: the project geotechnical engineer's allowable soil pressure",
  text: "Allowable soil bearing pressure from the project geotechnical report (an input)",
};

export const WEIGHT_BASIS: Citation = {
  source: "method",
  code: "Statics",
  edition: null,
  clause: "volume × unit weight",
  detail: "footing concrete and soil over it, unit weights as given (150 and 120 pcf by default)",
  text: "Footing and soil weight: volume × unit weight",
};

export const GIVEN_LOAD_BASIS: Citation = {
  source: "design_criteria",
  code: "Calc inputs",
  edition: null,
  clause: "factored loads as given",
  detail: "factored load effects supplied by the engineer of record",
  text: "Factored load effects as given (an input)",
};

/** Said on every run: these calcs are checks, never a stamped design. */
export const LICENSED_REVIEW_NOTICE =
  "A licensed engineer has not reviewed this concrete design check. Do not use it for a permit or for construction until one has.";

/** ASTM A615 / A706 deformed bars: nominal diameter (in) and area (in²). */
export const REBAR: Readonly<Record<string, { readonly db: number; readonly area: number }>> = {
  "#3": { db: 0.375, area: 0.11 },
  "#4": { db: 0.5, area: 0.2 },
  "#5": { db: 0.625, area: 0.31 },
  "#6": { db: 0.75, area: 0.44 },
  "#7": { db: 0.875, area: 0.6 },
  "#8": { db: 1.0, area: 0.79 },
  "#9": { db: 1.128, area: 1.0 },
  "#10": { db: 1.27, area: 1.27 },
  "#11": { db: 1.41, area: 1.56 },
  "#14": { db: 1.693, area: 2.25 },
  "#18": { db: 2.257, area: 4.0 },
};
export const REBAR_SIZES = Object.keys(REBAR) as readonly string[];
export const barSizeSchema = z.enum(["#3", "#4", "#5", "#6", "#7", "#8", "#9", "#10", "#11", "#14", "#18"]);
export type BarSize = z.infer<typeof barSizeSchema>;
export const bar = (size: BarSize): { readonly db: number; readonly area: number } => REBAR[size] as { db: number; area: number };

/** Modulus of elasticity of reinforcement, 20.2.2.2 (psi). */
export const ES_PSI = 29_000_000;
/** Maximum usable concrete compressive strain, 22.2.2.1. */
export const EPS_CU = 0.003;

export const PHI_SHEAR = 0.75;
export const PHI_FLEXURE_TC = 0.9;
export const PHI_COMPRESSION_TIED = 0.65;
export const PHI_BEARING = 0.65;

/** β1 of the equivalent rectangular stress block, Table 22.2.2.4.3. */
export function beta1(fcPsi: number): number {
  if (fcPsi <= 4000) return 0.85;
  if (fcPsi >= 8000) return 0.65;
  return 0.85 - (0.05 * (fcPsi - 4000)) / 1000;
}

/** √f'c in psi, limited to 100 psi for shear, 22.5.3.1 and 22.6.3.1. */
export const rootFcForShear = (fcPsi: number): number => Math.min(Math.sqrt(fcPsi), 100);

/**
 * φ for a tied member from the net tensile strain in the extreme tension
 * layer, Table 21.2.2: 0.65 at or below εty, 0.90 at or above εty + 0.003,
 * straight line between.
 */
export function phiTied(epsT: number, fyPsi: number): number {
  const epsTy = fyPsi / ES_PSI;
  if (epsT <= epsTy) return PHI_COMPRESSION_TIED;
  if (epsT >= epsTy + 0.003) return PHI_FLEXURE_TC;
  return PHI_COMPRESSION_TIED + (0.25 * (epsT - epsTy)) / 0.003;
}

/**
 * Minimum flexural steel ratio of a slab-like footing on its gross section,
 * Tables 7.6.1.1 and 8.6.1.1 (the same numbers): 0.0020 below Grade 60,
 * otherwise the greater of 0.0018 × 60,000/fy and 0.0014.
 */
export function slabMinSteelRatio(fyPsi: number): number {
  if (fyPsi < 60_000) return 0.002;
  return Math.max((0.0018 * 60_000) / fyPsi, 0.0014);
}

/** The steel area a rectangular section b × d needs for Mu (lb·in), with φ = 0.9; null when the section can't reach Mu (compression steel would be needed). */
export function requiredFlexuralSteel(muLbIn: number, bIn: number, dIn: number, fcPsi: number, fyPsi: number): number | null {
  if (!(muLbIn > 0)) return 0;
  const rn = muLbIn / (PHI_FLEXURE_TC * bIn * dIn * dIn);
  const inner = 1 - (2 * rn) / (0.85 * fcPsi);
  if (inner < 0) return null;
  const rho = ((0.85 * fcPsi) / fyPsi) * (1 - Math.sqrt(inner));
  return rho * bIn * dIn;
}

export interface FlexureCapacity {
  /** Depth of the stress block (in). */
  readonly a: number;
  /** Neutral axis depth (in). */
  readonly c: number;
  /** Net tensile strain in the bars. */
  readonly epsT: number;
  readonly phi: number;
  /** φMn (lb·in). */
  readonly phiMn: number;
}

/** φMn of a singly reinforced rectangular section with the steel yielding (22.2), φ from εt (Table 21.2.2, nontied "other" members use the same 0.65 floor). */
export function flexureCapacity(asIn2: number, bIn: number, dIn: number, fcPsi: number, fyPsi: number): FlexureCapacity {
  const a = (asIn2 * fyPsi) / (0.85 * fcPsi * bIn);
  const c = a / beta1(fcPsi);
  const epsT = c > 0 ? (EPS_CU * (dIn - c)) / c : Infinity;
  const phi = phiTied(epsT, fyPsi);
  return { a, c, epsT, phi, phiMn: phi * asIn2 * fyPsi * (dIn - a / 2) };
}

/**
 * Size effect factor λs, 22.5.5.1.3: √(2 / (1 + d/10)) ≤ 1 with d in inches.
 * 13.2.6.2 permits neglecting it (λs = 1) for one-way shallow foundations and
 * two-way isolated footings.
 */
export const sizeEffect = (dIn: number): number => Math.min(1, Math.sqrt(2 / (1 + dIn / 10)));

/**
 * One-way shear strength of a member with less than the minimum shear
 * reinforcement (footings have none), Table 22.5.5.1 row (c), no axial load:
 * Vc = 8 λs λ ρw^(1/3) √f'c bw d, at most 5 λ √f'c bw d (22.5.5.1.1). Pounds.
 */
export function oneWayShearVc(bwIn: number, dIn: number, asIn2: number, fcPsi: number, lambda: number, lambdaS: number): { readonly vc: number; readonly rhoW: number } {
  const rhoW = asIn2 / (bwIn * dIn);
  const root = rootFcForShear(fcPsi);
  const vc = Math.min(8 * lambdaS * lambda * Math.cbrt(rhoW) * root, 5 * lambda * root) * bwIn * dIn;
  return { vc, rhoW };
}

export interface DevelopmentLength {
  /** ld (in), at least 12 in. */
  readonly ld: number;
  readonly psiS: number;
  readonly psiG: number;
  /** (cb + Ktr)/db as used, at most 2.5. */
  readonly confinement: number;
}

/**
 * Straight tension development length, 25.4.2.4 general expression with the
 * Table 25.4.2.5 factors and Ktr = 0 (no transverse steel counted, which is
 * conservative): ld = (3/40)(fy / (λ√f'c)) (ψt ψe ψs ψg / ((cb + Ktr)/db)) db,
 * (cb + Ktr)/db ≤ 2.5, √f'c ≤ 100 psi (25.4.1.4), ld ≥ 12 in (25.4.2.1).
 * Bottom bars (ψt = 1.0), uncoated (ψe = 1.0).
 */
export function developmentLength(size: BarSize, fyPsi: number, fcPsi: number, lambda: number, coverToCenterIn: number, spacingIn: number): DevelopmentLength {
  const { db } = bar(size);
  const small = ["#3", "#4", "#5", "#6"].includes(size);
  const psiS = small ? 0.8 : 1.0;
  const psiG = fyPsi <= 60_000 ? 1.0 : fyPsi <= 80_000 ? 1.15 : 1.3;
  const cb = Math.min(coverToCenterIn, spacingIn / 2);
  const confinement = Math.min(cb / db, 2.5);
  const raw = (3 / 40) * (fyPsi / (lambda * Math.min(Math.sqrt(fcPsi), 100))) * ((psiS * psiG) / confinement) * db;
  return { ld: Math.max(raw, 12), psiS, psiG, confinement };
}

/** Clear spacing a bar layer needs, 25.2.1: the greatest of 1 in, db and 4/3 × the largest aggregate. */
export const minClearSpacing = (db: number, aggregateIn: number): number => Math.max(1, db, (4 / 3) * aggregateIn);

export const LB_PER_KIP = 1000;
export const IN_PER_FT = 12;
export const round = (v: number, places: number): number => Math.round(v * 10 ** places) / 10 ** places;
export const kip = (lb: number, places = 2): number => round(lb / LB_PER_KIP, places);
export const kipFt = (lbIn: number, places = 1): number => round(lbIn / (LB_PER_KIP * IN_PER_FT), places);
export const ratio = (v: number): number => round(v, 3);
export const fmt = (v: number, places = 2): string => v.toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });

/** A pass/fail row: its utilisation value and, when it fails, an error issue. */
export interface Check {
  readonly key: string;
  readonly label: string;
  /** demand ÷ capacity (≤ 1 passes). */
  readonly utilisation: number;
  readonly cite: readonly Citation[];
  /** One line saying what was compared, for the failure message and sheets. */
  readonly words: string;
  /** The same line in SI units, for a metric model's sheets (absent: the calc gives US units only). */
  readonly wordsMetric?: string;
}

export const passes = (c: Check): boolean => c.utilisation <= 1 + 1e-9;

/** Shared material and load inputs, with the unit in the name as every calc input. */
export const concreteMaterialShape = {
  fc_psi: z.number().finite().min(2500).max(10_000).default(4000),
  fy_psi: z.number().finite().min(40_000).max(100_000).default(60_000),
  /** Lightweight concrete modification factor λ, Table 19.2.4.2 (1.0 normal weight). */
  lambda: z.number().finite().min(0.75).max(1).default(1),
};

/** Factored load: given, or the larger of 1.4D and 1.2D + 1.6L (ASCE 7-22 2.3.1 combinations 1 and 2, the only ones with D and L alone). */
export function factoredFromService(dead: number, live: number): { readonly value: number; readonly governs: "1.4D" | "1.2D + 1.6L" } {
  const a = 1.4 * dead;
  const b = 1.2 * dead + 1.6 * live;
  return b >= a ? { value: b, governs: "1.2D + 1.6L" } : { value: a, governs: "1.4D" };
}
