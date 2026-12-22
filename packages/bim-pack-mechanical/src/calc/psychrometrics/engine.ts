/**
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure-TypeScript moist-air psychrometrics engine implementing ASHRAE
 * Handbook—Fundamentals (Chapter 1, Psychrometrics) in SI units.
 *
 * Covers both the ice branch (-100 °C <= T < 0 °C) and liquid-water branch
 * (0 °C <= T <= 200 °C) using Hyland–Wexler saturation vapor pressure
 * equations, ISA barometric pressure at elevation, all five standard
 * dry-bulb + moisture state pairs, and adiabatic mixing, sensible/cooling
 * coil, and energy-recovery ventilator (ERV) processes.
 */

import { STANDARD_BAROMETRIC_PRESSURE_PA } from "@permitzip/bim-kernel";
import { convert } from "@permitzip/bim-units";

/** Absolute zero offset, K. */
const KELVIN_OFFSET = 273.15;

/** Ratio of molecular mass of water vapor to dry air (ASHRAE Ch. 1, Eq. 22). */
const MOLAR_MASS_RATIO = 0.621945;

/** Gas constant for dry air, J/(kg·K) (ASHRAE Ch. 1, Eq. 28). */
const R_DRY_AIR = 287.042;

/** Specific volume humidity-ratio multiplier 1 / 0.621945 (ASHRAE Ch. 1, Eq. 28). */
const SPECIFIC_VOL_W_FACTOR = 1.607858;

/** Dry-air specific heat at constant pressure, kJ/(kg·K) (ASHRAE Ch. 1, Eq. 32). */
const CP_DRY_AIR = 1.006;

/** Water-vapor specific heat at constant pressure, kJ/(kg·K) (ASHRAE Ch. 1, Eq. 32). */
const CP_VAPOR = 1.86;

/** Enthalpy of saturated water vapor at 0 °C, kJ/kg (ASHRAE Ch. 1, Eq. 32). */
const H_FG_0C = 2501;

/** Standard air density used by IP 1.08 / 4.5 factors (0.075 lb/ft³ in kg/m³). */
export const STANDARD_DRY_AIR_DENSITY_KG_PER_M3 = convert(0.075, "lb/ft3", "kg/m3");

/** Valid dry-bulb / saturation temperature domain, °C. */
export const MIN_PSYCHROMETRIC_TEMP_C = -100;
export const MAX_PSYCHROMETRIC_TEMP_C = 200;

/** Minimum valid ISA elevation, m (matches kernel siteBarometricPressurePa). */
const MIN_ELEVATION_M = -500;
/** Maximum valid ISA elevation, m (matches kernel siteBarometricPressurePa). */
const MAX_ELEVATION_M = 9000;

// ASHRAE Handbook—Fundamentals Ch. 1 Eq. 5 (saturation over ice, -100 °C to 0 °C)
const C1 = -5.6745359e3;
const C2 = 6.3925247;
const C3 = -9.677843e-3;
const C4 = 6.2215701e-7;
const C5 = 2.0747825e-9;
const C6 = -9.484024e-13;
const C7 = 4.1635019;

// ASHRAE Handbook—Fundamentals Ch. 1 Eq. 6 (saturation over liquid water, 0 °C to 200 °C)
const C8 = -5.8002206e3;
const C9 = 1.3914993;
const C10 = -4.8640239e-2;
const C11 = 4.1764768e-5;
const C12 = -1.4452093e-8;
const C13 = 6.5459673;

const P_WS_ICE_0C = Math.exp(
  C1 / KELVIN_OFFSET +
    C2 +
    C3 * KELVIN_OFFSET +
    C4 * KELVIN_OFFSET ** 2 +
    C5 * KELVIN_OFFSET ** 3 +
    C6 * KELVIN_OFFSET ** 4 +
    C7 * Math.log(KELVIN_OFFSET),
);

const P_WS_WATER_0C = Math.exp(
  C8 / KELVIN_OFFSET +
    C9 +
    C10 * KELVIN_OFFSET +
    C11 * KELVIN_OFFSET ** 2 +
    C12 * KELVIN_OFFSET ** 3 +
    C13 * Math.log(KELVIN_OFFSET),
);

export interface PsychrometricPressureSpec {
  /** Barometric pressure, Pa. Overrides elevationM when both are absent defaults to 101,325 Pa. */
  readonly barometricPressurePa?: number;
  /** Site elevation above mean sea level, m. */
  readonly elevationM?: number;
}

export type PsychrometricStateInput = PsychrometricPressureSpec &
  (
    | { readonly dryBulbC: number; readonly relativeHumidity: number }
    | { readonly dryBulbC: number; readonly wetBulbC: number }
    | { readonly dryBulbC: number; readonly dewPointC: number }
    | { readonly dryBulbC: number; readonly humidityRatioKgPerKg: number }
    | { readonly dryBulbC: number; readonly enthalpyKJPerKg: number }
  );

export interface PsychrometricState {
  readonly dryBulbC: number;
  readonly wetBulbC: number;
  readonly dewPointC: number;
  /** Relative humidity as a fraction in [0, 1]. */
  readonly relativeHumidity: number;
  readonly humidityRatioKgPerKg: number;
  /** Specific enthalpy of moist air, kJ/kg dry air (ASHRAE SI 0 °C dry-air datum). */
  readonly enthalpyKJPerKg: number;
  /** Specific volume of moist air, m³/kg dry air. */
  readonly specificVolumeM3PerKg: number;
  /** Mass of dry air per unit volume of moist air, kg_da/m³ (= 1 / v). */
  readonly dryAirDensityKgPerM3: number;
  /** Total mass of moist air per unit volume, kg_ma/m³ (= (1 + W) / v). */
  readonly moistAirDensityKgPerM3: number;
  readonly vaporPressurePa: number;
  readonly saturationPressurePa: number;
  readonly barometricPressurePa: number;
  /** Degree of saturation μ = W / Ws. */
  readonly degreeOfSaturation: number;
  /** True when relative humidity reaches saturation (RH >= 1). */
  readonly saturated: boolean;
}

export interface MixAirStream {
  readonly state: PsychrometricState;
  readonly dryAirMassFlowKgPerS?: number;
  readonly airflowM3PerS?: number;
}

export interface MixAirResult {
  readonly state: PsychrometricState;
  readonly dryAirMassFlowKgPerS: number;
  readonly airflowM3PerS: number;
  readonly condensateKgPerS: number;
  readonly condensed: boolean;
}

export type SensibleProcessSpec =
  | { readonly leavingDryBulbC: number; readonly airflowM3PerS?: number }
  | { readonly sensibleWatts: number; readonly airflowM3PerS: number };

export interface SensibleProcessResult {
  readonly entering: PsychrometricState;
  readonly leaving: PsychrometricState;
  readonly dryAirMassFlowKgPerS: number;
  readonly totalWatts: number;
  readonly sensibleWatts: number;
  readonly latentWatts: number;
  readonly condensateKgPerS: number;
  readonly totalKJPerKg: number;
  readonly sensibleKJPerKg: number;
  readonly latentKJPerKg: number;
  readonly condensateKgPerKgDa: number;
  readonly condensed: boolean;
}

export interface CoilProcessResult {
  readonly entering: PsychrometricState;
  readonly leaving: PsychrometricState;
  readonly dryAirMassFlowKgPerS: number;
  readonly totalWatts: number;
  readonly sensibleWatts: number;
  readonly latentWatts: number;
  readonly sensibleHeatRatio: number;
  readonly condensateKgPerS: number;
  /** Density-corrected IP sensible factor: 1.08 × (ρ_da / ρ_std). */
  readonly sensibleFactorIp: number;
  /** Density-corrected IP total factor: 4.5 × (ρ_da / ρ_std). */
  readonly totalFactorIp: number;
}

export interface ErvProcessSpec {
  readonly airflowM3PerS: number;
  readonly sensibleEffectiveness: number;
  readonly latentEffectiveness?: number;
}

export interface ErvProcessResult {
  readonly outdoor: PsychrometricState;
  readonly exhaust: PsychrometricState;
  readonly supplyLeaving: PsychrometricState;
  readonly exhaustLeaving: PsychrometricState;
  readonly dryAirMassFlowKgPerS: number;
  readonly sensibleRecoveredWatts: number;
  readonly latentRecoveredWatts: number;
  readonly totalRecoveredWatts: number;
  readonly exhaustCondensateKgPerS: number;
  readonly frostRisk: boolean;
}

function assertFinite(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${label} must be a finite number, got ${value}.`);
  }
}

function assertTempInRange(tempC: number, label: string): void {
  assertFinite(tempC, label);
  if (tempC < MIN_PSYCHROMETRIC_TEMP_C || tempC > MAX_PSYCHROMETRIC_TEMP_C) {
    throw new RangeError(
      `${label} must be between ${MIN_PSYCHROMETRIC_TEMP_C} °C and ${MAX_PSYCHROMETRIC_TEMP_C} °C, got ${tempC} °C.`,
    );
  }
}

/**
 * Standard atmospheric barometric pressure at elevation in Pa (ISA / ASHRAE
 * Fundamentals Ch. 1, Eq. 3). Matches `siteBarometricPressurePa` in
 * `@permitzip/bim-kernel`.
 */
export function barometricPressureAtElevationPa(elevationM: number): number {
  assertFinite(elevationM, "Elevation");
  const clamped = Math.max(MIN_ELEVATION_M, Math.min(MAX_ELEVATION_M, elevationM));
  return STANDARD_BAROMETRIC_PRESSURE_PA * Math.pow(1 - 2.25577e-5 * clamped, 5.2559);
}

function resolveBarometricPressurePa(spec: PsychrometricPressureSpec): number {
  if (spec.barometricPressurePa !== undefined) {
    assertFinite(spec.barometricPressurePa, "Barometric pressure");
    if (spec.barometricPressurePa <= 0) {
      throw new RangeError(`Barometric pressure must be positive, got ${spec.barometricPressurePa} Pa.`);
    }
    return spec.barometricPressurePa;
  }
  if (spec.elevationM !== undefined) {
    return barometricPressureAtElevationPa(spec.elevationM);
  }
  return STANDARD_BAROMETRIC_PRESSURE_PA;
}

function lnSatVaporPressureIce(tK: number): number {
  return (
    C1 / tK +
    C2 +
    C3 * tK +
    C4 * tK * tK +
    C5 * tK * tK * tK +
    C6 * tK * tK * tK * tK +
    C7 * Math.log(tK)
  );
}

function dLnSatVaporPressureIce(tK: number): number {
  return -C1 / (tK * tK) + C3 + 2 * C4 * tK + 3 * C5 * tK * tK + 4 * C6 * tK * tK * tK + C7 / tK;
}

function lnSatVaporPressureWater(tK: number): number {
  return C8 / tK + C9 + C10 * tK + C11 * tK * tK + C12 * tK * tK * tK + C13 * Math.log(tK);
}

function dLnSatVaporPressureWater(tK: number): number {
  return -C8 / (tK * tK) + C10 + 2 * C11 * tK + 3 * C12 * tK * tK + C13 / tK;
}

/**
 * Saturation vapor pressure of water in Pa using the ASHRAE Hyland–Wexler
 * formulation (ASHRAE Handbook—Fundamentals Ch. 1, Eqs. 5 & 6).
 *
 * - Ice branch: `-100 °C <= tempC < 0 °C` (Eq. 5)
 * - Liquid-water branch: `0 °C <= tempC <= 200 °C` (Eq. 6)
 */
export function saturationVaporPressurePa(tempC: number): number {
  assertTempInRange(tempC, "Temperature");
  const tK = tempC + KELVIN_OFFSET;
  return tempC < 0 ? Math.exp(lnSatVaporPressureIce(tK)) : Math.exp(lnSatVaporPressureWater(tK));
}

function humidityRatioFromVaporPressure(vaporPressurePa: number, barometricPressurePa: number): number {
  if (vaporPressurePa < 0) {
    throw new RangeError(`Vapor pressure cannot be negative, got ${vaporPressurePa} Pa.`);
  }
  if (vaporPressurePa >= barometricPressurePa) {
    throw new RangeError(
      `Vapor pressure (${vaporPressurePa.toFixed(1)} Pa) must be less than barometric pressure (${barometricPressurePa.toFixed(1)} Pa).`,
    );
  }
  return (MOLAR_MASS_RATIO * vaporPressurePa) / (barometricPressurePa - vaporPressurePa);
}

function vaporPressureFromHumidityRatio(w: number, barometricPressurePa: number): number {
  return (barometricPressurePa * w) / (MOLAR_MASS_RATIO + w);
}

export function dryBulbFromEnthalpyAndW(enthalpyKJPerKg: number, w: number): number {
  return (enthalpyKJPerKg - H_FG_0C * w) / (CP_DRY_AIR + CP_VAPOR * w);
}

function enthalpyKJPerKgFromTempAndW(dryBulbC: number, w: number): number {
  return CP_DRY_AIR * dryBulbC + w * (H_FG_0C + CP_VAPOR * dryBulbC);
}

/** ASHRAE IP specific enthalpy (0 °F dry-air datum), Btu/lb_da (Ch. 1, Eq. 32 IP). */
export function enthalpyBtuPerLbFromSI(dryBulbC: number, humidityRatioKgPerKg: number): number {
  const dryBulbF = convert(dryBulbC, "degC", "degF");
  return 0.24 * dryBulbF + humidityRatioKgPerKg * (1061 + 0.444 * dryBulbF);
}

function specificVolumeM3PerKgFromTempAndW(dryBulbC: number, w: number, barometricPressurePa: number): number {
  return (R_DRY_AIR * (dryBulbC + KELVIN_OFFSET) * (1 + SPECIFIC_VOL_W_FACTOR * w)) / barometricPressurePa;
}

/**
 * Humidity ratio from dry-bulb and wet-bulb temperatures (ASHRAE Ch. 1,
 * Eq. 35 for `wetBulbC >= 0 °C`, Eq. 37 for `wetBulbC < 0 °C`).
 */
function humidityRatioFromWetBulb(dryBulbC: number, wetBulbC: number, barometricPressurePa: number): number {
  const pWsStar = saturationVaporPressurePa(wetBulbC);
  if (pWsStar >= barometricPressurePa) {
    throw new RangeError(
      `Saturation vapor pressure at wet-bulb ${wetBulbC} °C exceeds barometric pressure ${barometricPressurePa} Pa.`,
    );
  }
  const wsStar = humidityRatioFromVaporPressure(pWsStar, barometricPressurePa);
  if (wetBulbC >= 0) {
    return ((2501 - 2.326 * wetBulbC) * wsStar - CP_DRY_AIR * (dryBulbC - wetBulbC)) / (2501 + CP_VAPOR * dryBulbC - 4.186 * wetBulbC);
  }
  return ((2830 - 0.24 * wetBulbC) * wsStar - CP_DRY_AIR * (dryBulbC - wetBulbC)) / (2830 + CP_VAPOR * dryBulbC - 2.1 * wetBulbC);
}

/**
 * Invert Hyland–Wexler `saturationVaporPressurePa(t)` to find dew-point
 * temperature in °C to machine precision using safeguarded Newton–Raphson.
 */
function dewPointFromVaporPressure(vaporPressurePa: number): number {
  const pMin = saturationVaporPressurePa(MIN_PSYCHROMETRIC_TEMP_C);
  if (vaporPressurePa <= pMin) {
    return MIN_PSYCHROMETRIC_TEMP_C;
  }
  if (vaporPressurePa >= P_WS_ICE_0C && vaporPressurePa <= P_WS_WATER_0C) {
    return 0;
  }
  const targetLn = Math.log(vaporPressurePa);
  const iceBranch = vaporPressurePa < P_WS_ICE_0C;
  let lo = iceBranch ? MIN_PSYCHROMETRIC_TEMP_C : 0;
  let hi = iceBranch ? 0 : MAX_PSYCHROMETRIC_TEMP_C;
  let tC = iceBranch ? -20 : 20;
  if (tC <= lo || tC >= hi) tC = (lo + hi) / 2;

  for (let i = 0; i < 60; i++) {
    const tK = tC + KELVIN_OFFSET;
    const f = (iceBranch ? lnSatVaporPressureIce(tK) : lnSatVaporPressureWater(tK)) - targetLn;
    if (Math.abs(f) < 1e-13) return tC;
    if (f < 0) lo = tC;
    else hi = tC;
    const df = iceBranch ? dLnSatVaporPressureIce(tK) : dLnSatVaporPressureWater(tK);
    const next = tC - f / df;
    tC = next > lo && next < hi ? next : (lo + hi) / 2;
    if (hi - lo < 1e-11) return tC;
  }
  return (lo + hi) / 2;
}

/**
 * Solve for wet-bulb temperature in °C given dry-bulb temperature, humidity
 * ratio, and barometric pressure by inverting ASHRAE Ch. 1 Eqs. 35 & 37.
 */
function wetBulbFromTempAndW(dryBulbC: number, w: number, barometricPressurePa: number): number {
  const pWs = saturationVaporPressurePa(dryBulbC);
  if (pWs < barometricPressurePa) {
    const ws = humidityRatioFromVaporPressure(pWs, barometricPressurePa);
    if (w >= ws - 1e-12) return dryBulbC;
  }

  let lo: number;
  let hi: number;
  let evalFn: (twb: number) => number;

  if (dryBulbC >= 0) {
    const wAt0Liq = humidityRatioFromWetBulb(dryBulbC, 0, barometricPressurePa);
    if (w >= wAt0Liq) {
      lo = 0;
      hi = dryBulbC;
      evalFn = (twb) => humidityRatioFromWetBulb(dryBulbC, twb, barometricPressurePa) - w;
    } else {
      lo = MIN_PSYCHROMETRIC_TEMP_C;
      hi = -1e-12;
      evalFn = (twb) => humidityRatioFromWetBulb(dryBulbC, twb, barometricPressurePa) - w;
    }
  } else {
    lo = MIN_PSYCHROMETRIC_TEMP_C;
    hi = dryBulbC;
    evalFn = (twb) => humidityRatioFromWetBulb(dryBulbC, twb, barometricPressurePa) - w;
  }

  const fLo = evalFn(lo);
  if (fLo >= 0) return lo;
  const fHi = evalFn(hi);
  if (fHi <= 0) return hi;

  // Safeguarded secant / bisection (Illinois-style convergence on smooth monotonic function)
  let a = lo;
  let b = hi;
  let fa = fLo;
  let fb = fHi;

  for (let i = 0; i < 80; i++) {
    const mid = (a + b) / 2;
    if (b - a < 1e-11) return mid;
    let candidate = mid;
    if (Math.abs(fb - fa) > 1e-15) {
      const secant = b - (fb * (b - a)) / (fb - fa);
      if (secant > a + 0.05 * (b - a) && secant < b - 0.05 * (b - a)) {
        candidate = secant;
      }
    }
    const fc = evalFn(candidate);
    if (Math.abs(fc) < 1e-14) return candidate;
    if (fc < 0) {
      a = candidate;
      fa = fc;
    } else {
      b = candidate;
      fb = fc;
    }
  }
  return (a + b) / 2;
}

function buildState(
  dryBulbC: number,
  wInput: number,
  barometricPressurePa: number,
  overrides?: { readonly wetBulbC?: number; readonly dewPointC?: number },
): PsychrometricState {
  const saturationPressurePa = saturationVaporPressurePa(dryBulbC);
  const maxVaporPressurePa = Math.min(saturationPressurePa, barometricPressurePa * (1 - 1e-9));
  const ws =
    saturationPressurePa < barometricPressurePa
      ? humidityRatioFromVaporPressure(saturationPressurePa, barometricPressurePa)
      : humidityRatioFromVaporPressure(maxVaporPressurePa, barometricPressurePa);

  const clampedToSat = wInput >= ws - 1e-12;
  const humidityRatioKgPerKg = clampedToSat ? ws : Math.max(0, wInput);
  const vaporPressurePa = clampedToSat
    ? Math.min(saturationPressurePa, maxVaporPressurePa)
    : vaporPressureFromHumidityRatio(humidityRatioKgPerKg, barometricPressurePa);
  const relativeHumidity = Math.max(0, Math.min(1, vaporPressurePa / saturationPressurePa));
  const saturated = relativeHumidity >= 1 - 1e-9;
  const degreeOfSaturation = ws > 0 ? Math.max(0, Math.min(1, humidityRatioKgPerKg / ws)) : 0;

  const enthalpyKJPerKg = enthalpyKJPerKgFromTempAndW(dryBulbC, humidityRatioKgPerKg);
  const specificVolumeM3PerKg = specificVolumeM3PerKgFromTempAndW(dryBulbC, humidityRatioKgPerKg, barometricPressurePa);
  const dryAirDensityKgPerM3 = 1 / specificVolumeM3PerKg;
  const moistAirDensityKgPerM3 = (1 + humidityRatioKgPerKg) / specificVolumeM3PerKg;

  const dewPointC = saturated
    ? dryBulbC
    : overrides?.dewPointC !== undefined
      ? overrides.dewPointC
      : dewPointFromVaporPressure(vaporPressurePa);

  const wetBulbC = saturated
    ? dryBulbC
    : overrides?.wetBulbC !== undefined
      ? overrides.wetBulbC
      : wetBulbFromTempAndW(dryBulbC, humidityRatioKgPerKg, barometricPressurePa);

  return {
    dryBulbC,
    wetBulbC,
    dewPointC,
    relativeHumidity,
    humidityRatioKgPerKg,
    enthalpyKJPerKg,
    specificVolumeM3PerKg,
    dryAirDensityKgPerM3,
    moistAirDensityKgPerM3,
    vaporPressurePa,
    saturationPressurePa,
    barometricPressurePa,
    degreeOfSaturation,
    saturated,
  };
}

/**
 * Compute complete moist-air psychrometric state from dry-bulb temperature and
 * any one moisture property (relative humidity, wet-bulb temperature, dew-point
 * temperature, humidity ratio, or specific enthalpy).
 */
export function psychrometricState(input: PsychrometricStateInput): PsychrometricState {
  assertTempInRange(input.dryBulbC, "Dry-bulb temperature");
  const barometricPressurePa = resolveBarometricPressurePa(input);
  const pWs = saturationVaporPressurePa(input.dryBulbC);

  if ("relativeHumidity" in input) {
    assertFinite(input.relativeHumidity, "Relative humidity");
    if (input.relativeHumidity < 0 || input.relativeHumidity > 1) {
      throw new RangeError(`Relative humidity must be between 0 and 1, got ${input.relativeHumidity}.`);
    }
    const pW = input.relativeHumidity * pWs;
    const w = humidityRatioFromVaporPressure(pW, barometricPressurePa);
    return buildState(input.dryBulbC, w, barometricPressurePa);
  }

  if ("wetBulbC" in input) {
    assertTempInRange(input.wetBulbC, "Wet-bulb temperature");
    if (input.wetBulbC > input.dryBulbC + 1e-9) {
      throw new RangeError(
        `Wet-bulb temperature (${input.wetBulbC} °C) cannot exceed dry-bulb temperature (${input.dryBulbC} °C).`,
      );
    }
    const twb = Math.min(input.wetBulbC, input.dryBulbC);
    const wRaw = humidityRatioFromWetBulb(input.dryBulbC, twb, barometricPressurePa);
    if (wRaw < -1e-6) {
      throw new RangeError(
        `Wet-bulb temperature (${twb} °C) is below the minimum physically possible wet-bulb for dry air at ${input.dryBulbC} °C.`,
      );
    }
    return buildState(input.dryBulbC, Math.max(0, wRaw), barometricPressurePa, { wetBulbC: twb });
  }

  if ("dewPointC" in input) {
    assertTempInRange(input.dewPointC, "Dew-point temperature");
    if (input.dewPointC > input.dryBulbC + 1e-9) {
      throw new RangeError(
        `Dew-point temperature (${input.dewPointC} °C) cannot exceed dry-bulb temperature (${input.dryBulbC} °C).`,
      );
    }
    const tdp = Math.min(input.dewPointC, input.dryBulbC);
    const pW = saturationVaporPressurePa(tdp);
    const w = humidityRatioFromVaporPressure(pW, barometricPressurePa);
    return buildState(input.dryBulbC, w, barometricPressurePa, { dewPointC: tdp });
  }

  if ("humidityRatioKgPerKg" in input) {
    assertFinite(input.humidityRatioKgPerKg, "Humidity ratio");
    if (input.humidityRatioKgPerKg < 0) {
      throw new RangeError(`Humidity ratio cannot be negative, got ${input.humidityRatioKgPerKg} kg/kg.`);
    }
    return buildState(input.dryBulbC, input.humidityRatioKgPerKg, barometricPressurePa);
  }

  // Enthalpy pair
  assertFinite(input.enthalpyKJPerKg, "Specific enthalpy");
  const dryAirEnthalpy = CP_DRY_AIR * input.dryBulbC;
  const wRaw = (input.enthalpyKJPerKg - dryAirEnthalpy) / (H_FG_0C + CP_VAPOR * input.dryBulbC);
  if (wRaw < -1e-6) {
    throw new RangeError(
      `Enthalpy (${input.enthalpyKJPerKg} kJ/kg) is below dry-air enthalpy (${dryAirEnthalpy.toFixed(2)} kJ/kg) at ${input.dryBulbC} °C.`,
    );
  }
  return buildState(input.dryBulbC, Math.max(0, wRaw), barometricPressurePa);
}

/**
 * Solve for the saturated temperature whose saturated moist-air enthalpy equals
 * `targetEnthalpyKJPerKg` at `barometricPressurePa`.
 */
function saturatedTempForEnthalpy(targetEnthalpyKJPerKg: number, barometricPressurePa: number): number {
  let lo = MIN_PSYCHROMETRIC_TEMP_C;
  // Upper bound must stay below boiling point where p_ws(T) < barometricPressurePa
  let hi = MAX_PSYCHROMETRIC_TEMP_C;
  while (saturationVaporPressurePa(hi) >= barometricPressurePa * 0.99 && hi > lo + 1) {
    hi -= 5;
  }

  const hAt = (tC: number): number => {
    const pWs = saturationVaporPressurePa(tC);
    const ws = humidityRatioFromVaporPressure(pWs, barometricPressurePa);
    return enthalpyKJPerKgFromTempAndW(tC, ws);
  };

  if (targetEnthalpyKJPerKg <= hAt(lo)) return lo;
  if (targetEnthalpyKJPerKg >= hAt(hi)) return hi;

  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (hi - lo < 1e-11) return mid;
    if (hAt(mid) < targetEnthalpyKJPerKg) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Adiabatic mixing of one or more moist-air streams conserving dry-air mass,
 * enthalpy, and moisture. If the mixed state crosses the saturation curve,
 * excess moisture condenses along the constant-enthalpy saturation line and
 * `condensateKgPerS` is reported.
 */
export function mixAir(streams: readonly MixAirStream[]): MixAirResult {
  if (streams.length === 0) {
    throw new RangeError("mixAir requires at least one airstream.");
  }

  let totalDryAirMassFlow = 0;
  let weightedEnthalpy = 0;
  let weightedW = 0;
  let weightedPressure = 0;

  for (const stream of streams) {
    let mDotDa: number;
    if (stream.dryAirMassFlowKgPerS !== undefined) {
      assertFinite(stream.dryAirMassFlowKgPerS, "dryAirMassFlowKgPerS");
      if (stream.dryAirMassFlowKgPerS < 0) {
        throw new RangeError(`Dry-air mass flow cannot be negative, got ${stream.dryAirMassFlowKgPerS} kg/s.`);
      }
      mDotDa = stream.dryAirMassFlowKgPerS;
    } else if (stream.airflowM3PerS !== undefined) {
      assertFinite(stream.airflowM3PerS, "airflowM3PerS");
      if (stream.airflowM3PerS < 0) {
        throw new RangeError(`Airflow cannot be negative, got ${stream.airflowM3PerS} m³/s.`);
      }
      mDotDa = stream.airflowM3PerS / stream.state.specificVolumeM3PerKg;
    } else {
      throw new RangeError("Each stream in mixAir must specify dryAirMassFlowKgPerS or airflowM3PerS.");
    }

    totalDryAirMassFlow += mDotDa;
    weightedEnthalpy += mDotDa * stream.state.enthalpyKJPerKg;
    weightedW += mDotDa * stream.state.humidityRatioKgPerKg;
    weightedPressure += mDotDa * stream.state.barometricPressurePa;
  }

  if (totalDryAirMassFlow <= 0) {
    throw new RangeError("Total dry-air mass flow in mixAir must be positive.");
  }

  const hMix = weightedEnthalpy / totalDryAirMassFlow;
  const wTotal = weightedW / totalDryAirMassFlow;
  const pMix = weightedPressure / totalDryAirMassFlow;

  const tUnsat = dryBulbFromEnthalpyAndW(hMix, wTotal);
  const tClamped = Math.max(MIN_PSYCHROMETRIC_TEMP_C, Math.min(MAX_PSYCHROMETRIC_TEMP_C, tUnsat));
  const pWsUnsat = saturationVaporPressurePa(tClamped);
  const wsUnsat =
    pWsUnsat < pMix ? humidityRatioFromVaporPressure(pWsUnsat, pMix) : Number.POSITIVE_INFINITY;

  let mixedState: PsychrometricState;
  let condensateKgPerS = 0;

  if (wTotal <= wsUnsat + 1e-12) {
    mixedState = buildState(tClamped, wTotal, pMix);
  } else {
    const tSat = saturatedTempForEnthalpy(hMix, pMix);
    mixedState = psychrometricState({
      dryBulbC: tSat,
      relativeHumidity: 1,
      barometricPressurePa: pMix,
    });
    condensateKgPerS = Math.max(0, totalDryAirMassFlow * (wTotal - mixedState.humidityRatioKgPerKg));
  }

  return {
    state: mixedState,
    dryAirMassFlowKgPerS: totalDryAirMassFlow,
    airflowM3PerS: totalDryAirMassFlow * mixedState.specificVolumeM3PerKg,
    condensateKgPerS,
    condensed: condensateKgPerS > 1e-12,
  };
}

/**
 * ASHRAE Ch. 1 sensible/latent energy decomposition using the auxiliary point
 * at W_min = min(W1, W2), guaranteeing total === sensible + latent exactly.
 */
function decomposeEnthalpyKJPerKg(
  entering: PsychrometricState,
  leaving: PsychrometricState,
): { readonly totalKJPerKg: number; readonly sensibleKJPerKg: number; readonly latentKJPerKg: number } {
  const totalKJPerKg = leaving.enthalpyKJPerKg - entering.enthalpyKJPerKg;
  const wMin = Math.min(entering.humidityRatioKgPerKg, leaving.humidityRatioKgPerKg);
  const sensibleKJPerKg = (CP_DRY_AIR + CP_VAPOR * wMin) * (leaving.dryBulbC - entering.dryBulbC);
  const latentKJPerKg = totalKJPerKg - sensibleKJPerKg;
  return { totalKJPerKg, sensibleKJPerKg, latentKJPerKg };
}

/**
 * Sensible heating or cooling process. When cooled below the entering dew point,
 * air saturates along RH = 1 at the leaving dry-bulb temperature and reports
 * condensate rate, latent load, and total load.
 *
 * Sign convention: positive watts = heat added to airstream (heating/humidifying);
 * negative watts = heat removed from airstream (cooling/dehumidifying).
 */
export function sensibleProcess(entering: PsychrometricState, spec: SensibleProcessSpec): SensibleProcessResult {
  let leavingDryBulbC: number;
  let dryAirMassFlowKgPerS = 0;

  if ("leavingDryBulbC" in spec) {
    assertTempInRange(spec.leavingDryBulbC, "Leaving dry-bulb temperature");
    leavingDryBulbC = spec.leavingDryBulbC;
    if (spec.airflowM3PerS !== undefined) {
      assertFinite(spec.airflowM3PerS, "airflowM3PerS");
      if (spec.airflowM3PerS < 0) {
        throw new RangeError(`Airflow cannot be negative, got ${spec.airflowM3PerS} m³/s.`);
      }
      dryAirMassFlowKgPerS = spec.airflowM3PerS / entering.specificVolumeM3PerKg;
    }
  } else {
    assertFinite(spec.sensibleWatts, "sensibleWatts");
    assertFinite(spec.airflowM3PerS, "airflowM3PerS");
    if (spec.airflowM3PerS <= 0) {
      throw new RangeError(`Airflow must be positive, got ${spec.airflowM3PerS} m³/s.`);
    }
    dryAirMassFlowKgPerS = spec.airflowM3PerS / entering.specificVolumeM3PerKg;
    const cpMoistKJPerKgK = CP_DRY_AIR + CP_VAPOR * entering.humidityRatioKgPerKg;
    leavingDryBulbC = entering.dryBulbC + spec.sensibleWatts / 1000 / (dryAirMassFlowKgPerS * cpMoistKJPerKgK);
    assertTempInRange(leavingDryBulbC, "Resulting leaving dry-bulb temperature");
  }

  const belowDewPoint = leavingDryBulbC < entering.dewPointC - 1e-9;
  const leaving = belowDewPoint
    ? psychrometricState({
        dryBulbC: leavingDryBulbC,
        relativeHumidity: 1,
        barometricPressurePa: entering.barometricPressurePa,
      })
    : psychrometricState({
        dryBulbC: leavingDryBulbC,
        humidityRatioKgPerKg: entering.humidityRatioKgPerKg,
        barometricPressurePa: entering.barometricPressurePa,
      });

  const { totalKJPerKg, sensibleKJPerKg, latentKJPerKg } = decomposeEnthalpyKJPerKg(entering, leaving);
  const condensateKgPerKgDa = Math.max(0, entering.humidityRatioKgPerKg - leaving.humidityRatioKgPerKg);

  return {
    entering,
    leaving,
    dryAirMassFlowKgPerS,
    totalWatts: dryAirMassFlowKgPerS * totalKJPerKg * 1000,
    sensibleWatts: dryAirMassFlowKgPerS * sensibleKJPerKg * 1000,
    latentWatts: dryAirMassFlowKgPerS * latentKJPerKg * 1000,
    condensateKgPerS: dryAirMassFlowKgPerS * condensateKgPerKgDa,
    totalKJPerKg,
    sensibleKJPerKg,
    latentKJPerKg,
    condensateKgPerKgDa,
    condensed: condensateKgPerKgDa > 1e-12,
  };
}

/**
 * General heating or cooling + dehumidification coil process between entering
 * and leaving moist-air states at `airflowM3PerS` (measured at entering state).
 *
 * Sign convention: positive watts = heating/humidification; negative watts =
 * cooling/dehumidification. `sensibleHeatRatio = sensibleWatts / totalWatts`
 * is positive whenever sensible and total act in the same direction.
 */
export function coilProcess(
  entering: PsychrometricState,
  leaving: PsychrometricState,
  airflowM3PerS: number,
): CoilProcessResult {
  assertFinite(airflowM3PerS, "airflowM3PerS");
  if (airflowM3PerS < 0) {
    throw new RangeError(`Airflow cannot be negative, got ${airflowM3PerS} m³/s.`);
  }

  const dryAirMassFlowKgPerS = airflowM3PerS / entering.specificVolumeM3PerKg;
  const { totalKJPerKg, sensibleKJPerKg, latentKJPerKg } = decomposeEnthalpyKJPerKg(entering, leaving);
  const totalWatts = dryAirMassFlowKgPerS * totalKJPerKg * 1000;
  const sensibleWatts = dryAirMassFlowKgPerS * sensibleKJPerKg * 1000;
  const latentWatts = dryAirMassFlowKgPerS * latentKJPerKg * 1000;
  const sensibleHeatRatio = Math.abs(totalWatts) < 1e-9 ? 1 : sensibleWatts / totalWatts;
  const condensateKgPerS = Math.max(0, dryAirMassFlowKgPerS * (entering.humidityRatioKgPerKg - leaving.humidityRatioKgPerKg));
  const densityRatio = entering.dryAirDensityKgPerM3 / STANDARD_DRY_AIR_DENSITY_KG_PER_M3;

  return {
    entering,
    leaving,
    dryAirMassFlowKgPerS,
    totalWatts,
    sensibleWatts,
    latentWatts,
    sensibleHeatRatio,
    condensateKgPerS,
    sensibleFactorIp: 1.08 * densityRatio,
    totalFactorIp: 4.5 * densityRatio,
  };
}

/**
 * Balanced-flow Energy Recovery Ventilator (ERV) / Heat Recovery Ventilator
 * (HRV) process per ASHRAE Standard 84 effectiveness definitions.
 *
 * Positive recovered watts indicate winter heat/moisture recovery into the
 * outdoor supply stream; negative values indicate summer precooling/dehumidification.
 */
export function ervProcess(
  outdoor: PsychrometricState,
  exhaust: PsychrometricState,
  spec: ErvProcessSpec,
): ErvProcessResult {
  assertFinite(spec.airflowM3PerS, "airflowM3PerS");
  if (spec.airflowM3PerS < 0) {
    throw new RangeError(`Airflow cannot be negative, got ${spec.airflowM3PerS} m³/s.`);
  }
  assertFinite(spec.sensibleEffectiveness, "sensibleEffectiveness");
  if (spec.sensibleEffectiveness < 0 || spec.sensibleEffectiveness > 1) {
    throw new RangeError(
      `Sensible effectiveness must be between 0 and 1, got ${spec.sensibleEffectiveness}.`,
    );
  }
  const latentEffectiveness = spec.latentEffectiveness ?? 0;
  assertFinite(latentEffectiveness, "latentEffectiveness");
  if (latentEffectiveness < 0 || latentEffectiveness > 1) {
    throw new RangeError(`Latent effectiveness must be between 0 and 1, got ${latentEffectiveness}.`);
  }

  const supplyDryBulbC = outdoor.dryBulbC + spec.sensibleEffectiveness * (exhaust.dryBulbC - outdoor.dryBulbC);
  const supplyW = outdoor.humidityRatioKgPerKg + latentEffectiveness * (exhaust.humidityRatioKgPerKg - outdoor.humidityRatioKgPerKg);
  const supplyLeaving = psychrometricState({
    dryBulbC: supplyDryBulbC,
    humidityRatioKgPerKg: Math.max(0, supplyW),
    barometricPressurePa: outdoor.barometricPressurePa,
  });

  const exhaustDryBulbC = exhaust.dryBulbC - spec.sensibleEffectiveness * (exhaust.dryBulbC - outdoor.dryBulbC);
  const exhaustWNominal = exhaust.humidityRatioKgPerKg - latentEffectiveness * (exhaust.humidityRatioKgPerKg - outdoor.humidityRatioKgPerKg);
  const exhaustLeaving = psychrometricState({
    dryBulbC: exhaustDryBulbC,
    humidityRatioKgPerKg: Math.max(0, exhaustWNominal),
    barometricPressurePa: exhaust.barometricPressurePa,
  });

  const supplyCoil = coilProcess(outdoor, supplyLeaving, spec.airflowM3PerS);
  const exhaustCondensateKgPerS = Math.max(
    0,
    supplyCoil.dryAirMassFlowKgPerS * (Math.max(0, exhaustWNominal) - exhaustLeaving.humidityRatioKgPerKg),
  );

  return {
    outdoor,
    exhaust,
    supplyLeaving,
    exhaustLeaving,
    dryAirMassFlowKgPerS: supplyCoil.dryAirMassFlowKgPerS,
    sensibleRecoveredWatts: supplyCoil.sensibleWatts,
    latentRecoveredWatts: supplyCoil.latentWatts,
    totalRecoveredWatts: supplyCoil.totalWatts,
    exhaustCondensateKgPerS,
    frostRisk: exhaustLeaving.dryBulbC < 0 && exhaustLeaving.saturated,
  };
}
