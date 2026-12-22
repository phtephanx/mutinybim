// SPDX-License-Identifier: Apache-2.0

const KELVIN_OFFSET = 273.15;

/** Valid dry-bulb / saturation temperature domain, °C. */
export const MIN_PSYCHROMETRIC_TEMP_C = -100;
export const MAX_PSYCHROMETRIC_TEMP_C = 200;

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

export function assertPsychrometricTemperature(tempC: number, label: string): void {
  if (!Number.isFinite(tempC)) throw new RangeError(`${label} must be a finite number, got ${tempC}.`);
  if (tempC < MIN_PSYCHROMETRIC_TEMP_C || tempC > MAX_PSYCHROMETRIC_TEMP_C) {
    throw new RangeError(
      `${label} must be between ${MIN_PSYCHROMETRIC_TEMP_C} °C and ${MAX_PSYCHROMETRIC_TEMP_C} °C, got ${tempC} °C.`,
    );
  }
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
  assertPsychrometricTemperature(tempC, "Temperature");
  const tK = tempC + KELVIN_OFFSET;
  return tempC < 0 ? Math.exp(lnSatVaporPressureIce(tK)) : Math.exp(lnSatVaporPressureWater(tK));
}

/**
 * Invert Hyland–Wexler `saturationVaporPressurePa(t)` to find dew-point
 * temperature in °C to machine precision using safeguarded Newton–Raphson.
 */
export function dewPointFromVaporPressure(vaporPressurePa: number): number {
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
