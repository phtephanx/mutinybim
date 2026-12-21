import type { Citation } from "../types";

/**
 * Sanitary peaking: the ratio of peak hourly to average daily domestic
 * wastewater flow, shared by every add-on that estimates sewer flow (Civil's
 * site utility demand, Plumbing's service-availability demand), so a project
 * reports one peak factor for one population whichever add-on asked.
 *
 * Harmon's formula: PF = 1 + 14 / (4 + sqrt(P)), P the population served in
 * thousands. Bounded to 1.5–4.0, the bounds Civil's site demand has always
 * applied (the formula runs to 4.5 for a handful of people, where a peak hour
 * is better set by fixture-unit flow than by population).
 */

export const HARMON_PEAKING_MIN = 1.5;
export const HARMON_PEAKING_MAX = 4.0;

export const HARMON_PEAKING_CITE: Citation = {
  source: "method",
  code: "Ten States Standards (GLUMRB Recommended Standards for Wastewater Facilities)",
  edition: "2014",
  clause: "§11.243, Harmon peaking factor",
  detail: `PF = 1 + 14 / (4 + sqrt(P)), P population in thousands, bounded ${HARMON_PEAKING_MIN}–${HARMON_PEAKING_MAX}`,
  text: "Harmon sanitary peaking factor PF = 1 + 14/(4 + sqrt(P)), P population in thousands, Ten States Standards §11.243",
};

/** Harmon's peak factor for `population` persons: the formula's value (`raw`) and the bounded value a design uses (`clamped`). */
export function harmonPeakingFactor(population: number): { readonly raw: number; readonly clamped: number } {
  const safePop = Math.max(1, Number.isFinite(population) ? population : 1);
  const raw = 1 + 14 / (4 + Math.sqrt(safePop / 1000));
  return { raw, clamped: Math.min(HARMON_PEAKING_MAX, Math.max(HARMON_PEAKING_MIN, raw)) };
}
