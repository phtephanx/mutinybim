// SPDX-License-Identifier: Apache-2.0

import {
  payloadDigest,
  utf8Bytes,
  type WeatherAssetData,
  type WeatherAssetRef,
  type WeatherAssetResolver,
} from "@permitzip/bim-kernel";

/**
 * Offline EnergyPlus EPW weather-file parser, representative ASHRAE climate-zone
 * starter catalog, deterministic 8,760-hour EPW synthesizer, and host-neutral
 * `WeatherAssetResolver` (zero network fetches, zero Node-only imports).
 */

export interface BuiltInWeatherStation {
  readonly ref: string;
  readonly climateZone: string;
  readonly city: string;
  readonly region: string;
  readonly country: string;
  readonly wmoStation: string;
  readonly label: string;
  readonly latitudeDeg: number;
  readonly longitudeDeg: number;
  readonly elevationM: number;
  readonly timeZoneOffsetHours: number;
  /** Mean annual dry-bulb temperature, °C. */
  readonly annualMeanDbC: number;
  /** Half peak-to-trough seasonal dry-bulb swing, K. */
  readonly seasonalAmpDbC: number;
  /** Half peak-to-trough summer diurnal dry-bulb swing, K. */
  readonly diurnalAmpSummerC: number;
  /** Half peak-to-trough winter diurnal dry-bulb swing, K. */
  readonly diurnalAmpWinterC: number;
  /** Annual mean relative humidity, % (1..100). */
  readonly meanRhPct: number;
  /** Diurnal RH swing amplitude, % (highest near dawn, lowest mid-afternoon). */
  readonly rhDiurnalSwingPct: number;
  /** Mean solar clearness factor in (0, 1]. */
  readonly solarClearness: number;
  /** Mean annual wind speed, m/s. */
  readonly meanWindSpeedMPerS: number;
  /** Reference annual heating degree-days (base 18.3 °C / 65 °F), °C·day. */
  readonly hdd18C: number;
  /** Reference annual cooling degree-days (base 18.3 °C / 65 °F), °C·day. */
  readonly cdd18C: number;
}

export interface ParsedEpwHeader {
  readonly valid: boolean;
  readonly city: string;
  readonly region: string;
  readonly country: string;
  readonly source: string;
  readonly wmoStation: string;
  readonly latitudeDeg: number;
  readonly longitudeDeg: number;
  readonly timeZoneOffsetHours: number;
  readonly elevationM: number;
  readonly dataPeriodsCount: number;
  readonly recordsPerHour: number;
  readonly dataRowCount: number;
  readonly groundTemperaturesC?: readonly number[];
  readonly errors: readonly string[];
}

export type WeatherAssetOverrides =
  | ReadonlyMap<string, WeatherAssetData | string>
  | Readonly<Record<string, WeatherAssetData | string>>;

/** Eight representative ASHRAE 169 climate-zone starter stations for offline annual simulation. */
export const BUILT_IN_WEATHER_STATIONS: readonly BuiltInWeatherStation[] = [
  {
    ref: "tmyx:1A:miami",
    climateZone: "1A",
    city: "Miami",
    region: "FL",
    country: "USA",
    wmoStation: "722020",
    label: "1A — Miami, FL (Very Hot Humid)",
    latitudeDeg: 25.79,
    longitudeDeg: -80.29,
    elevationM: 4,
    timeZoneOffsetHours: -5,
    annualMeanDbC: 24.8,
    seasonalAmpDbC: 4.5,
    diurnalAmpSummerC: 3.8,
    diurnalAmpWinterC: 4.6,
    meanRhPct: 74,
    rhDiurnalSwingPct: 12,
    solarClearness: 0.78,
    meanWindSpeedMPerS: 4.1,
    hdd18C: 72,
    cdd18C: 2470,
  },
  {
    ref: "tmyx:2A:houston",
    climateZone: "2A",
    city: "Houston",
    region: "TX",
    country: "USA",
    wmoStation: "722430",
    label: "2A — Houston, TX (Hot Humid)",
    latitudeDeg: 29.97,
    longitudeDeg: -95.35,
    elevationM: 33,
    timeZoneOffsetHours: -6,
    annualMeanDbC: 20.8,
    seasonalAmpDbC: 9.0,
    diurnalAmpSummerC: 5.0,
    diurnalAmpWinterC: 5.5,
    meanRhPct: 73,
    rhDiurnalSwingPct: 14,
    solarClearness: 0.75,
    meanWindSpeedMPerS: 3.6,
    hdd18C: 760,
    cdd18C: 1690,
  },
  {
    ref: "tmyx:3B:phoenix",
    climateZone: "3B",
    city: "Phoenix",
    region: "AZ",
    country: "USA",
    wmoStation: "722780",
    label: "3B — Phoenix, AZ (Warm Dry)",
    latitudeDeg: 33.43,
    longitudeDeg: -112.02,
    elevationM: 337,
    timeZoneOffsetHours: -7,
    annualMeanDbC: 23.6,
    seasonalAmpDbC: 11.5,
    diurnalAmpSummerC: 7.4,
    diurnalAmpWinterC: 6.8,
    meanRhPct: 34,
    rhDiurnalSwingPct: 13,
    solarClearness: 0.92,
    meanWindSpeedMPerS: 2.9,
    hdd18C: 550,
    cdd18C: 2540,
  },
  {
    ref: "tmyx:3C:san_francisco",
    climateZone: "3C",
    city: "San Francisco",
    region: "CA",
    country: "USA",
    wmoStation: "724940",
    label: "3C — San Francisco, CA (Warm Marine)",
    latitudeDeg: 37.62,
    longitudeDeg: -122.38,
    elevationM: 5,
    timeZoneOffsetHours: -8,
    annualMeanDbC: 14.3,
    seasonalAmpDbC: 3.8,
    diurnalAmpSummerC: 4.5,
    diurnalAmpWinterC: 3.6,
    meanRhPct: 75,
    rhDiurnalSwingPct: 12,
    solarClearness: 0.74,
    meanWindSpeedMPerS: 4.8,
    hdd18C: 1520,
    cdd18C: 85,
  },
  {
    ref: "tmyx:4A:new_york",
    climateZone: "4A",
    city: "New York",
    region: "NY",
    country: "USA",
    wmoStation: "725030",
    label: "4A — New York, NY (Mixed Humid)",
    latitudeDeg: 40.78,
    longitudeDeg: -73.88,
    elevationM: 11,
    timeZoneOffsetHours: -5,
    annualMeanDbC: 12.8,
    seasonalAmpDbC: 12.6,
    diurnalAmpSummerC: 4.9,
    diurnalAmpWinterC: 4.1,
    meanRhPct: 65,
    rhDiurnalSwingPct: 12,
    solarClearness: 0.72,
    meanWindSpeedMPerS: 4.4,
    hdd18C: 2630,
    cdd18C: 640,
  },
  {
    ref: "tmyx:4C:seattle",
    climateZone: "4C",
    city: "Seattle",
    region: "WA",
    country: "USA",
    wmoStation: "727930",
    label: "4C — Seattle, WA (Mixed Marine)",
    latitudeDeg: 47.45,
    longitudeDeg: -122.31,
    elevationM: 137,
    timeZoneOffsetHours: -8,
    annualMeanDbC: 11.4,
    seasonalAmpDbC: 7.4,
    diurnalAmpSummerC: 5.2,
    diurnalAmpWinterC: 2.8,
    meanRhPct: 76,
    rhDiurnalSwingPct: 11,
    solarClearness: 0.58,
    meanWindSpeedMPerS: 3.9,
    hdd18C: 2610,
    cdd18C: 125,
  },
  {
    ref: "tmyx:5A:chicago",
    climateZone: "5A",
    city: "Chicago",
    region: "IL",
    country: "USA",
    wmoStation: "725300",
    label: "5A — Chicago, IL (Cool Humid)",
    latitudeDeg: 41.98,
    longitudeDeg: -87.9,
    elevationM: 205,
    timeZoneOffsetHours: -6,
    annualMeanDbC: 10.1,
    seasonalAmpDbC: 14.8,
    diurnalAmpSummerC: 5.4,
    diurnalAmpWinterC: 4.3,
    meanRhPct: 68,
    rhDiurnalSwingPct: 12,
    solarClearness: 0.7,
    meanWindSpeedMPerS: 4.6,
    hdd18C: 3490,
    cdd18C: 490,
  },
  {
    ref: "tmyx:6A:minneapolis",
    climateZone: "6A",
    city: "Minneapolis",
    region: "MN",
    country: "USA",
    wmoStation: "726580",
    label: "6A — Minneapolis, MN (Cold Humid)",
    latitudeDeg: 44.88,
    longitudeDeg: -93.22,
    elevationM: 255,
    timeZoneOffsetHours: -6,
    annualMeanDbC: 7.6,
    seasonalAmpDbC: 17.6,
    diurnalAmpSummerC: 5.6,
    diurnalAmpWinterC: 4.5,
    meanRhPct: 68,
    rhDiurnalSwingPct: 12,
    solarClearness: 0.71,
    meanWindSpeedMPerS: 4.5,
    hdd18C: 4320,
    cdd18C: 410,
  },
];

const DAYS_PER_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;
const DEG_TO_RAD = Math.PI / 180;
const STEFAN_BOLTZMANN = 5.670374419e-8;
const EPW_DATA_SOURCE_FLAGS = "?9?9?9?9E0?9?9?9?9?9?9?9?9?9?9?9?9?9?9?9*9*9*9*9*9";

function round1(v: number): number {
  const r = Math.round(v * 10) / 10;
  return Object.is(r, -0) ? 0 : r;
}

function round2(v: number): number {
  const r = Math.round(v * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function normalizeLookupKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, "_");
}

function sha256Digest(text: string): string {
  const digest = payloadDigest(utf8Bytes(text));
  return digest.startsWith("sha256:") ? digest : `sha256:${digest}`;
}

/** Magnus-Tetens dew-point (°C) from dry-bulb (°C) and RH (%). Guaranteed <= dryBulbC. */
function dewPointCFromDbRhPct(dbC: number, rhPct: number): number {
  const rh = clamp(rhPct / 100, 0.02, 1.0);
  const a = 17.625;
  const b = 243.04;
  const alpha = Math.log(rh) + (a * dbC) / (b + dbC);
  const dp = (b * alpha) / (a - alpha);
  return Math.min(dbC, dp);
}

/** ISA standard barometric pressure (Pa) from elevation above sea level (m). */
function barometricPressurePa(elevationM: number): number {
  const clampedElev = clamp(elevationM, -500, 9000);
  return 101_325 * Math.pow(1 - 2.25577e-5 * clampedElev, 5.2559);
}

/**
 * Finds a built-in starter station by ref, WMO id, climate zone code, or city name.
 * `exact` is false when only the leading climate zone number matched and another
 * zone's station stands in.
 */
export function resolveBuiltInWeatherStation(
  refOrZone: string,
): { readonly station: BuiltInWeatherStation; readonly exact: boolean } | null {
  const norm = normalizeLookupKey(refOrZone);
  if (!norm) return null;
  const strippedZone = norm.replace(/^climate[:_-]/, "").replace(/^zone[:_-]/, "").toUpperCase();

  for (const s of BUILT_IN_WEATHER_STATIONS) {
    if (normalizeLookupKey(s.ref) === norm) return { station: s, exact: true };
  }
  for (const s of BUILT_IN_WEATHER_STATIONS) {
    if (s.wmoStation.toLowerCase() === norm) return { station: s, exact: true };
    if (s.climateZone.toUpperCase() === strippedZone) return { station: s, exact: true };
    if (normalizeLookupKey(s.city) === norm) return { station: s, exact: true };
    if (normalizeLookupKey(`${s.city}_${s.region}`) === norm) return { station: s, exact: true };
  }
  // An unknown WMO number or filename such as 2024-berlin.epw is not a climate zone.
  // A bare zone number can name a family. Marine (C) applies to zones 3–5.
  if (!/^(?:[1-8][AB]?|[3-5]C)$/.test(strippedZone)) return null;
  const zoneDigit = strippedZone.charAt(0);
  const targetDigit = zoneDigit === "7" || zoneDigit === "8" ? "6" : zoneDigit;
  const match = BUILT_IN_WEATHER_STATIONS.find((s) => s.climateZone.startsWith(targetDigit));
  return match ? { station: match, exact: false } : null;
}

/** Finds a built-in starter station by exact ref, WMO id, climate zone code, or city name. */
export function findBuiltInWeatherStation(refOrZone: string): BuiltInWeatherStation | null {
  return resolveBuiltInWeatherStation(refOrZone)?.station ?? null;
}

/**
 * Parses the standard 8-line EnergyPlus EPW header and counts hourly data rows.
 * Tolerates both LF and CRLF line endings and reports structural problems cleanly.
 */
export function parseEpwHeader(epwText: string): ParsedEpwHeader {
  const errors: string[] = [];
  const rawLines = epwText.replace(/^\uFEFF/, "").split(/\r?\n/);
  const nonEmptyLines = rawLines.filter((l) => l.trim().length > 0);

  if (nonEmptyLines.length < 8) {
    return {
      valid: false,
      city: "",
      region: "",
      country: "",
      source: "",
      wmoStation: "",
      latitudeDeg: 0,
      longitudeDeg: 0,
      timeZoneOffsetHours: 0,
      elevationM: 0,
      dataPeriodsCount: 0,
      recordsPerHour: 0,
      dataRowCount: 0,
      errors: [`EPW content has only ${nonEmptyLines.length} non-empty line(s); at least 8 header lines are required.`],
    };
  }

  const locFields = (nonEmptyLines[0] ?? "").split(",").map((f) => f.trim());
  if ((locFields[0] ?? "").toUpperCase() !== "LOCATION") {
    errors.push(`Line 1 must start with "LOCATION" (got "${locFields[0] ?? ""}").`);
  }

  const city = locFields[1] ?? "";
  const region = locFields[2] ?? "";
  const country = locFields[3] ?? "";
  const source = locFields[4] ?? "";
  const wmoStation = locFields[5] ?? "";
  const latitudeDeg = Number(locFields[6]);
  const longitudeDeg = Number(locFields[7]);
  const timeZoneOffsetHours = Number(locFields[8]);
  const elevationM = Number(locFields[9]);

  if (!Number.isFinite(latitudeDeg) || latitudeDeg < -90 || latitudeDeg > 90) {
    errors.push(`Invalid EPW latitude "${locFields[6] ?? ""}".`);
  }
  if (!Number.isFinite(longitudeDeg) || longitudeDeg < -180 || longitudeDeg > 180) {
    errors.push(`Invalid EPW longitude "${locFields[7] ?? ""}".`);
  }
  if (!Number.isFinite(timeZoneOffsetHours) || timeZoneOffsetHours < -12 || timeZoneOffsetHours > 14) {
    errors.push(`Invalid EPW time zone "${locFields[8] ?? ""}".`);
  }
  if (!Number.isFinite(elevationM) || elevationM < -500 || elevationM > 9000) {
    errors.push(`Invalid EPW elevation "${locFields[9] ?? ""}".`);
  }

  // Optional ground temperatures on line 4 (index 3)
  let groundTemperaturesC: number[] | undefined;
  const groundFields = (nonEmptyLines[3] ?? "").split(",").map((f) => f.trim());
  if ((groundFields[0] ?? "").toUpperCase() === "GROUND TEMPERATURES") {
    const depthCount = Number(groundFields[1]);
    if (Number.isInteger(depthCount) && depthCount >= 1 && groundFields.length >= 18) {
      const temps: number[] = [];
      for (let m = 0; m < 12; m += 1) {
        const t = Number(groundFields[6 + m]);
        if (Number.isFinite(t)) temps.push(t);
      }
      if (temps.length === 12) groundTemperaturesC = temps;
    }
  }

  const dpFields = (nonEmptyLines[7] ?? "").split(",").map((f) => f.trim());
  if ((dpFields[0] ?? "").toUpperCase() !== "DATA PERIODS") {
    errors.push(`Line 8 must start with "DATA PERIODS" (got "${dpFields[0] ?? ""}").`);
  }
  const dataPeriodsCount = Number(dpFields[1] ?? 0);
  const recordsPerHour = Number(dpFields[2] ?? 0);
  if (!Number.isInteger(dataPeriodsCount) || dataPeriodsCount < 1) {
    errors.push(`Invalid EPW DATA PERIODS count "${dpFields[1] ?? ""}".`);
  }
  if (!Number.isInteger(recordsPerHour) || recordsPerHour < 1) {
    errors.push(`Invalid EPW records per hour "${dpFields[2] ?? ""}".`);
  }

  const dataRowCount = Math.max(0, nonEmptyLines.length - 8);
  if (dataRowCount === 0) {
    errors.push("EPW file contains zero hourly weather rows.");
  }

  return {
    valid: errors.length === 0,
    city,
    region,
    country,
    source,
    wmoStation,
    latitudeDeg: Number.isFinite(latitudeDeg) ? latitudeDeg : 0,
    longitudeDeg: Number.isFinite(longitudeDeg) ? longitudeDeg : 0,
    timeZoneOffsetHours: Number.isFinite(timeZoneOffsetHours) ? timeZoneOffsetHours : 0,
    elevationM: Number.isFinite(elevationM) ? elevationM : 0,
    dataPeriodsCount: Number.isFinite(dataPeriodsCount) ? dataPeriodsCount : 0,
    recordsPerHour: Number.isFinite(recordsPerHour) ? recordsPerHour : 0,
    dataRowCount,
    ...(groundTemperaturesC ? { groundTemperaturesC } : {}),
    errors,
  };
}

/**
 * Deterministically synthesizes a syntactically valid 8,760-hour EnergyPlus EPW
 * dataset with realistic seasonal/diurnal dry-bulb, dew-point, relative humidity,
 * barometric pressure, solar irradiance, horizontal IR, and wind profiles.
 */
export function synthesizeClimateZoneEpw(stationOrRef: BuiltInWeatherStation | string): WeatherAssetData {
  const station =
    typeof stationOrRef === "string" ? findBuiltInWeatherStation(stationOrRef) : stationOrRef;
  if (!station) {
    throw new Error(`Unknown built-in weather station or climate zone "${String(stationOrRef)}".`);
  }

  const basePressurePa = barometricPressurePa(station.elevationM);
  const latRad = station.latitudeDeg * DEG_TO_RAD;
  const groundTemps: string[] = [];
  for (let m = 0; m < 12; m += 1) {
    // 0.5 m soil temperature lags air temperature by ~30 days and damps amplitude by 0.65
    const doyMid = m * 30.4 + 15;
    const phase = (2 * Math.PI * (doyMid - 230)) / 365;
    const tGround = round1(station.annualMeanDbC + station.seasonalAmpDbC * 0.65 * Math.cos(phase));
    groundTemps.push(tGround.toFixed(1));
  }

  const lines: string[] = [
    `LOCATION,${station.city},${station.region},${station.country},MutinyBIM_Starter_TMY,${station.wmoStation},${station.latitudeDeg.toFixed(2)},${station.longitudeDeg.toFixed(2)},${station.timeZoneOffsetHours.toFixed(1)},${station.elevationM.toFixed(1)}`,
    "DESIGN CONDITIONS,0",
    "TYPICAL/EXTREME PERIODS,0",
    `GROUND TEMPERATURES,1,0.5,,,,${groundTemps.join(",")}`,
    "HOLIDAYS/DAYLIGHT SAVINGS,No,0,0,0",
    `COMMENTS 1,Synthetic ASHRAE Climate Zone ${station.climateZone} starter weather file (${station.city} ${station.region}) generated deterministically offline.`,
    "COMMENTS 2,Use for early screening and annual EUI baselines; substitute site TMYx/IWEC EPW for final compliance runs.",
    "DATA PERIODS,1,1,Data,Sunday,1/1,12/31",
  ];

  // Deterministic station seed for repeatable synoptic weather variation
  let seed = 0;
  for (let i = 0; i < station.wmoStation.length; i += 1) {
    seed = (seed * 31 + station.wmoStation.charCodeAt(i)) % 997;
  }
  const seedPhase = (seed / 997) * 2 * Math.PI;

  const year = 2023;
  let dayOfYear = 0;

  for (let month = 1; month <= 12; month += 1) {
    const daysInMonth = DAYS_PER_MONTH[month - 1] ?? 30;
    for (let day = 1; day <= daysInMonth; day += 1) {
      dayOfYear += 1;
      // Peak summer around day 202 (July 21)
      const seasonalCos = Math.cos((2 * Math.PI * (dayOfYear - 202)) / 365);
      const summerBlend = 0.5 * (seasonalCos + 1); // 0 in mid-winter, 1 in mid-summer
      const diurnalAmp =
        station.diurnalAmpWinterC + (station.diurnalAmpSummerC - station.diurnalAmpWinterC) * summerBlend;
      // Multi-day deterministic synoptic temperature & cloud wave
      const synopticWave =
        Math.sin((2 * Math.PI * dayOfYear) / 11 + seedPhase) * 1.8 +
        Math.cos((2 * Math.PI * dayOfYear) / 23 + seedPhase * 0.5) * 1.1;
      const dailyMeanDb = station.annualMeanDbC + station.seasonalAmpDbC * seasonalCos + synopticWave;

      // Solar declination (Cooper's equation) and extraterrestrial irradiance
      const declRad = 23.45 * DEG_TO_RAD * Math.sin((2 * Math.PI * (284 + dayOfYear)) / 365);
      const e0 = 1367 * (1 + 0.033 * Math.cos((2 * Math.PI * dayOfYear) / 365));
      const cloudWave = 0.5 + 0.5 * Math.sin((2 * Math.PI * dayOfYear) / 7.3 + seedPhase * 1.3);
      const dailyClearness = clamp(station.solarClearness * (0.76 + 0.24 * cloudWave), 0.25, 0.96);
      const skyCoverTenths = Math.round(clamp((1 - dailyClearness) * 10, 0, 10));

      for (let hour = 1; hour <= 24; hour += 1) {
        // Diurnal dry-bulb peaks at 15:00, troughs at 03:00
        const diurnalCos = Math.cos((2 * Math.PI * (hour - 15)) / 24);
        const dbC = round1(dailyMeanDb + diurnalAmp * diurnalCos);

        // Relative humidity inversely tracks diurnal dry-bulb
        const seasonalRhOffset = (1 - summerBlend) * 3 - 1.5;
        const rhPct = Math.round(clamp(station.meanRhPct + seasonalRhOffset - station.rhDiurnalSwingPct * diurnalCos, 10, 98));
        const dpC = round1(dewPointCFromDbRhPct(dbC, rhPct));

        const pressPa = Math.round(basePressurePa + 450 * Math.sin((2 * Math.PI * dayOfYear) / 9 + hour * 0.05));

        // Solar position at midpoint of EPW hour interval [hour-1, hour]
        const solarHour = hour - 0.5;
        const hourAngle = (solarHour - 12) * 15 * DEG_TO_RAD;
        const sinAlt = Math.sin(latRad) * Math.sin(declRad) + Math.cos(latRad) * Math.cos(declRad) * Math.cos(hourAngle);

        let etrHoriz = 0;
        let etrDirect = 0;
        let ghi = 0;
        let dni = 0;
        let dhi = 0;

        if (sinAlt > 0.02) {
          etrDirect = Math.round(e0);
          etrHoriz = Math.round(e0 * sinAlt);
          const airMass = 1 / Math.max(0.08, sinAlt);
          const tauBeam = Math.pow(0.7, Math.pow(airMass, 0.678));
          const clearDni = e0 * tauBeam;
          const beamFactor = clamp(Math.pow(dailyClearness, 1.3), 0.12, 0.95);
          dni = Math.round(clearDni * beamFactor);
          const clearDhi = e0 * sinAlt * (0.271 - 0.294 * tauBeam);
          const cloudyDiffuseBoost = 1 + (1 - dailyClearness) * 0.95;
          dhi = Math.round(Math.max(0, clearDhi * cloudyDiffuseBoost));
          ghi = Math.round(Math.min(etrHoriz * 0.92, dni * sinAlt + dhi));
        }

        // Horizontal Infrared Radiation Intensity (Wh/m²), Berdahl-Martin sky emissivity
        const tDryK = dbC + 273.15;
        const nSky = skyCoverTenths / 10;
        const epsSky = clamp(
          (0.787 + 0.764 * Math.log((dpC + 273.15) / 273.15)) * (1 + 0.0224 * nSky - 0.0035 * nSky * nSky + 0.00028 * nSky * nSky * nSky),
          0.5,
          1.0,
        );
        const horizIr = Math.round(epsSky * STEFAN_BOLTZMANN * Math.pow(tDryK, 4));

        // Illuminance estimates (luminous efficacy ~105 lm/W)
        const globIllum = Math.round(ghi * 105);
        const dirIllum = Math.round(dni * 95);
        const diffIllum = Math.round(dhi * 115);
        const zenithLum = ghi > 0 ? Math.round(dhi * 30) : 0;

        const windDir = Math.round(((180 + 120 * Math.sin(dayOfYear * 0.21 + hour * 0.13 + seedPhase)) % 360 + 360) % 360);
        const windSpeed = round1(
          clamp(station.meanWindSpeedMPerS * (0.85 + 0.35 * Math.cos((2 * Math.PI * (hour - 14)) / 24)), 0.5, 14.0),
        );
        const opaqueSkyCover = Math.min(skyCoverTenths, Math.max(0, skyCoverTenths - 1));
        const precipWaterMm = round1(clamp(10 + (dpC + 10) * 1.1, 3, 55));

        lines.push(
          [
            year,
            month,
            day,
            hour,
            0,
            EPW_DATA_SOURCE_FLAGS,
            dbC.toFixed(1),
            dpC.toFixed(1),
            rhPct,
            pressPa,
            etrHoriz,
            etrDirect,
            horizIr,
            ghi,
            dni,
            dhi,
            globIllum,
            dirIllum,
            diffIllum,
            zenithLum,
            windDir,
            windSpeed.toFixed(1),
            skyCoverTenths,
            opaqueSkyCover,
            "16.1", // visibility km
            "77777", // ceiling height m (unlimited)
            9, // present weather observation
            "999999999", // present weather codes
            precipWaterMm.toFixed(1),
            "0.120", // aerosol optical depth
            0, // snow depth cm
            88, // days since last snowfall
            "0.200", // albedo
            "0.0", // liquid precip depth mm
            "0.0", // liquid precip quantity hr
          ].join(","),
        );
      }
    }
  }

  const epwText = `${lines.join("\n")}\n`;
  const digest = sha256Digest(epwText);

  return {
    ref: station.ref,
    epwText,
    digest,
    stationMeta: {
      city: station.city,
      region: station.region,
      country: station.country,
      wmoStation: station.wmoStation,
      climateZone: station.climateZone,
      latitudeDeg: station.latitudeDeg,
      longitudeDeg: station.longitudeDeg,
      elevationM: station.elevationM,
      timeZoneOffsetHours: station.timeZoneOffsetHours,
    },
  };
}

function normalizeOverrideEntry(ref: string, raw: WeatherAssetData | string): WeatherAssetData {
  if (typeof raw !== "string") {
    return raw.digest
      ? raw
      : {
          ...raw,
          digest: sha256Digest(raw.epwText),
        };
  }
  const parsed = parseEpwHeader(raw);
  return {
    ref,
    epwText: raw,
    digest: sha256Digest(raw),
    stationMeta: {
      ...(parsed.city ? { city: parsed.city } : {}),
      ...(parsed.region ? { region: parsed.region } : {}),
      ...(parsed.country ? { country: parsed.country } : {}),
      ...(parsed.wmoStation ? { wmoStation: parsed.wmoStation } : {}),
      ...(parsed.valid
        ? {
            latitudeDeg: round2(parsed.latitudeDeg),
            longitudeDeg: round2(parsed.longitudeDeg),
            elevationM: round1(parsed.elevationM),
            timeZoneOffsetHours: round1(parsed.timeZoneOffsetHours),
          }
        : {}),
    },
  };
}

/**
 * Creates an offline-first `WeatherAssetResolver` backed by optional caller
 * overrides plus the 8 built-in ASHRAE climate-zone starter EPW stations.
 */
export function createDefaultWeatherAssetResolver(
  overrides?: WeatherAssetOverrides,
): WeatherAssetResolver {
  const overrideMap = new Map<string, WeatherAssetData>();
  if (overrides) {
    const entries: Array<[string, WeatherAssetData | string]> =
      overrides instanceof Map ? [...overrides.entries()] : Object.entries(overrides);
    for (const [key, val] of entries) {
      overrideMap.set(key, normalizeOverrideEntry(key, val));
    }
  }

  const cache = new Map<string, WeatherAssetData>();

  return {
    async resolve(ref: string): Promise<WeatherAssetData | null> {
      const trimmed = ref.trim();
      if (!trimmed) return null;

      const directOverride = overrideMap.get(trimmed);
      if (directOverride) return directOverride;

      const norm = normalizeLookupKey(trimmed);
      for (const [k, v] of overrideMap.entries()) {
        if (normalizeLookupKey(k) === norm) return v;
      }

      const station = findBuiltInWeatherStation(trimmed);
      if (!station) return null;

      const cached = cache.get(station.ref);
      if (cached) return cached;

      const synthesized = synthesizeClimateZoneEpw(station);
      cache.set(station.ref, synthesized);
      return synthesized;
    },

    async listAvailable(): Promise<readonly WeatherAssetRef[]> {
      const list: WeatherAssetRef[] = [];
      const seen = new Set<string>();

      for (const [key, data] of overrideMap.entries()) {
        seen.add(normalizeLookupKey(key));
        list.push({
          ref: data.ref,
          ...(data.stationMeta?.wmoStation ? { stationId: data.stationMeta.wmoStation } : {}),
          ...(data.stationMeta?.climateZone ? { climateZone: data.stationMeta.climateZone } : {}),
          ...(data.stationMeta?.city
            ? { label: `${data.stationMeta.city}${data.stationMeta.region ? `, ${data.stationMeta.region}` : ""}` }
            : { label: key }),
          digest: data.digest,
          source: "override",
        });
      }

      for (const s of BUILT_IN_WEATHER_STATIONS) {
        if (seen.has(normalizeLookupKey(s.ref))) continue;
        list.push({
          ref: s.ref,
          stationId: s.wmoStation,
          climateZone: s.climateZone,
          label: s.label,
          source: "MutinyBIM_Starter_TMY",
        });
      }

      return list;
    },
  };
}
