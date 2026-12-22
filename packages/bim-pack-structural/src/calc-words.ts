// SPDX-License-Identifier: Apache-2.0
import { formatter, PROFILE_METRIC_MM, toSI, type DisplayOverride, type Kind, type UnitCode } from "@permitzip/bim-units";

/**
 * Check wording in either unit system, for calcs whose equations are written
 * in US customary units (ACI 318, AISC 360).
 *
 * A dimensional value in the wording is a `Measure` made with `measure(v,
 * unit, places)`; a dimensionless value (a coefficient, a ratio, a bar mark)
 * stays a plain string or number and is never converted. `wordsIn("imperial")`
 * prints a measure as `fmt(v, places)`, leaving the unit the text already
 * names after it, so imperial wording is exactly what it was. `wordsIn(
 * "metric")` prints each measure with its SI unit through the shared
 * bim-units formatters and drops the US unit the text names right after it,
 * so "P 120.0 + footing 11.0 kip" reads "P 533.8 kN + footing 48.9 kN".
 */

/** The US customary units the wording names. */
export type WordUnit = "in" | "ft" | "lb" | "kip" | "kip·ft" | "psi" | "ksi" | "psf" | "in²" | "ft²";

export interface Measure {
  readonly measure: true;
  readonly value: number;
  readonly unit: WordUnit;
  readonly places: number;
}

export type WordSystem = "imperial" | "metric";
export type Words = (strings: TemplateStringsArray, ...values: readonly unknown[]) => string;

/** A dimensional value in the wording, in the given US unit, printed to `places` in imperial. */
export const measure = (value: number, unit: WordUnit, places = 2): Measure => ({ measure: true, value, unit, places });

const isMeasure = (v: unknown): v is Measure => typeof v === "object" && v !== null && Reflect.get(v, "measure") === true;

interface Metric {
  readonly kind: Kind;
  readonly from: UnitCode;
  /** SI display: the unit and places, chosen by the SI magnitude. */
  readonly display: (si: number) => DisplayOverride;
}

const decimals = (unit: UnitCode, digits: number): DisplayOverride => ({ unit, precision: { kind: "decimals", digits } });
// Lengths under 100 mm (welds, holes, edge distances, plate thicknesses) keep a tenth of a millimetre.
const millimetres = (si: number): DisplayOverride => decimals("mm", Math.abs(si) < 0.1 ? 1 : 0);

const METRIC: Readonly<Record<WordUnit, Metric>> = {
  in: { kind: "length", from: "in", display: millimetres },
  ft: { kind: "length", from: "ft", display: () => decimals("m", 2) },
  lb: { kind: "force", from: "lbf", display: () => decimals("kN", 2) },
  kip: { kind: "force", from: "kip", display: () => decimals("kN", 1) },
  "kip·ft": { kind: "moment", from: "kip.ft", display: () => decimals("kN.m", 1) },
  psi: { kind: "stress", from: "psi", display: () => decimals("MPa", 2) },
  ksi: { kind: "stress", from: "ksi", display: () => decimals("MPa", 1) },
  psf: { kind: "area_load", from: "psf", display: () => decimals("kPa", 1) },
  "in²": { kind: "area", from: "in2", display: () => decimals("mm2", 0) },
  "ft²": { kind: "area", from: "ft2", display: () => decimals("m2", 2) },
};

const fmt = (v: number, places: number): string => (Number.isFinite(v) ? v.toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places }) : "∞");

/** A measure in SI with its unit: `33.3 mm`, `747.3 kN`, `160.9 kN·m`. */
export function metricText(m: Measure): string {
  if (!Number.isFinite(m.value)) return "∞";
  const spec = METRIC[m.unit];
  const si = toSI(m.value, spec.from);
  return formatter(spec.kind, PROFILE_METRIC_MM, spec.display(si))(si);
}

// The unit tokens the wording writes after a measure, longest first so "kip·ft" wins over "kip" and "in²" over "in.".
const TOKENS = ["kip·ft", "in²", "ft²", "in.", "kip", "psi", "ksi", "psf", "in", "ft", "lb"];

/** `text` without the US unit it opens with (" kip", " in.", …), when it opens with one. */
function dropLeadingUnit(text: string): string {
  for (const token of TOKENS) {
    if (!text.startsWith(` ${token}`)) continue;
    const next = text.charAt(token.length + 1);
    if (next === "" || !/[\p{L}\p{N}²]/u.test(next)) return text.slice(token.length + 1);
  }
  return text;
}

/** The wording tag for a unit system. */
export function wordsIn(system: WordSystem): Words {
  return (strings, ...values) => {
    let out = strings[0] ?? "";
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      const after = strings[i + 1] ?? "";
      if (isMeasure(v)) {
        if (system === "imperial") out += fmt(v.value, v.places) + after;
        else out += metricText(v) + dropLeadingUnit(after);
      } else {
        out += String(v) + after;
      }
    }
    return out;
  };
}

const IMPERIAL_WORDS = wordsIn("imperial");
const METRIC_WORDS = wordsIn("metric");

/** A check's wording in both systems: `words` as before (US units) and `wordsMetric` for a metric model. */
export function say(line: (w: Words, metric: boolean) => string): { readonly words: string; readonly wordsMetric: string } {
  return { words: line(IMPERIAL_WORDS, false), wordsMetric: line(METRIC_WORDS, true) };
}

/**
 * Calc wording as the sheet font prints it. The drawing font has no Greek
 * letters, no √ and no ℓ (see the kernel's `unsupportedCharacters`), so they
 * are spelled out: "φVc" → "phi Vc", "λn'" → "lambda.n'", "√(A2/A1)" →
 * "sqrt(A2/A1)", "ψc,N" → "psi_c,N". μ, ×, ·, ≤ and ² print as they are.
 */
export function printableCalcText(text: string): string {
  return text
    .replace(/φ/g, "phi ")
    .replace(/λn'/g, "lambda.n'")
    .replace(/λ/g, "lambda")
    .replace(/√/g, "sqrt")
    .replace(/ℓ/g, "l")
    .replace(/ψ/g, "psi_")
    .replace(/α/g, "alpha_")
    .replace(/β/g, "beta_")
    .replace(/γ/g, "gamma_")
    .replace(/ρ/g, "rho_")
    .replace(/ε/g, "eps_")
    .replace(/∞/g, "inf")
    .replace(/ₓ/g, "x")
    .replace(/✓/g, "OK")
    .replace(/✗/g, "NG")
    .replace(/ {2,}/g, " ");
}
