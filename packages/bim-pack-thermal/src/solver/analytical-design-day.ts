// SPDX-License-Identifier: Apache-2.0

import { designHumidity } from "../design-air";
import {
  extractModelAnalyticalBoundaries,
  planAzimuthToTrueAzimuthDeg,
  saturationVaporPressurePa as saturationPressure,
  siteBarometricPressurePa,
  siteOf,
  type AnalyticalSubSurface,
  type AnalyticalSurface,
  type ElementId,
  type ModelAnalyticalBoundaries,
  type ModelState,
  type SiteDesignCondition,
  type SpaceAnalyticalBoundaries,
} from "@permitzip/bim-kernel";
import { DEFAULT_DESIGN_CONDITIONS, compileModelToEpJson, resolveSpaceInternalLoads } from "../epjson/compiler";
import { plenumGeometry } from "../epjson/return-plenum";
import { coolingDayGainHours, roomGainSchedules, type RoomGainSchedule } from "../gain-schedules";
import { resolveSpaceDesignOutdoorAir } from "../internal-loads";
import { validateEpJsonDocument } from "../epjson/schema-check";
import {
  computeThermalInputFingerprint,
  solveCompileOptions,
  sumThermalSpaceLoads,
  type ThermalAirflowBasis,
  type ThermalAnalysisDiagnostic,
  type ThermalSolveRequest,
  type ThermalSolveResult,
  type SolvedThermalSpaceLoadResult,
  type ThermalSolver,
  type ThermalSpaceLoadComponents,
} from "./types";
import type { RoomCoolingHour } from "./unit-peak";
import { DEFAULT_COOLING_SUPPLY_DELTA_T_C, DEFAULT_HEATING_SUPPLY_DELTA_T_C, roomSupplyAirflow } from "./room-airflow";

/**
 * Deterministic pure-TypeScript ASHRAE steady-state / RTS design-day
 * heat-balance reference solver (`engine: "ashrae_design_day_reference"`).
 *
 * Uses MutinyBIM's exact #304 3D analytical space boundaries, site elevation
 * ISA barometric pressure, moist-air psychrometrics, ASHRAE Clear-Sky solar
 * irradiance by latitude/azimuth/tilt, and evaluates ALL stored site design
 * days per space so peak cooling (e.g. RTU sensible DB vs. DOAS peak enthalpy)
 * and worst-case winter heating are captured immediately in-browser with zero
 * external server.
 */

const DEG_TO_RAD = Math.PI / 180;
const CP_AIR_J_PER_KG_K = 1006;
const H_FG_J_PER_KG = 2_501_000;
/** Invert the latent load convention used by the analytical room balance. */
export const roomMoistureKgPerS = (latentW: number): number => latentW / H_FG_J_PER_KG;
const H_EXTERIOR_W_PER_M2K = 22.7; // ASHRAE summer exterior film coefficient
const SOLAR_ABSORPTANCE_OPAQUE = 0.7;
const PEOPLE_SENSIBLE_W_EACH = 73; // ~250 Btu/h seated/light office work
const PEOPLE_LATENT_W_EACH = 59; // ~200 Btu/h seated/light office work

// Default U-values [W/(m²·K)] when an assembly carries no explicit U/R/layer set.
const DEFAULT_U_SI: Readonly<Record<AnalyticalSurface["category"], number>> = {
  exterior_wall: 0.36, // ~R-15 IP
  interior_wall: 1.6,
  air_wall: 0,
  floor_ground: 0.45,
  floor_interior: 1.2,
  floor_exterior: 0.35,
  roof: 0.19, // ~R-30 IP
  ceiling: 1.4,
  shading: 0,
};
const DEFAULT_WINDOW_U_SI = 2.27;
const DEFAULT_WINDOW_SHGC = 0.38;
const DEFAULT_DOOR_U_SI = 2.2;

// ASHRAE Fundamentals clear-sky constants (A: W/m², B: optical depth, C: diffuse ratio) by month 1..12
const ASHRAE_SOLAR_MONTH: ReadonlyArray<readonly [number, number, number, number]> = [
  // [declinationDeg, A, B, C]
  [0, 1200, 0.142, 0.058], // index 0 unused
  [-20.0, 1230, 0.142, 0.058], // Jan 21
  [-10.8, 1214, 0.144, 0.06], // Feb 21
  [0.0, 1185, 0.156, 0.071], // Mar 21
  [11.6, 1135, 0.18, 0.097], // Apr 21
  [20.0, 1104, 0.196, 0.121], // May 21
  [23.45, 1088, 0.205, 0.134], // Jun 21
  [20.6, 1085, 0.207, 0.136], // Jul 21
  [12.3, 1107, 0.201, 0.122], // Aug 21
  [0.0, 1151, 0.177, 0.092], // Sep 21
  [-10.5, 1192, 0.16, 0.073], // Oct 21
  [-19.8, 1220, 0.149, 0.063], // Nov 21
  [-23.45, 1233, 0.142, 0.057], // Dec 21
];

// ASHRAE daily-range temperature fraction f(hour): T(h) = T_max - f(h) * dailyRange
const DAILY_RANGE_FRACTION: Readonly<Record<number, number>> = {
  // Complete the legacy solar window with EnergyPlus 26.1 WeatherManager
  // DefaultTempRangeMult (ASHRAE 2009 HOF ch. 14 table 6). Midnight is hour ending 24.
  0: 0.82, 1: 0.88, 2: 0.92, 3: 0.95, 4: 0.98, 5: 1, 6: 0.98, 7: 0.91,
  18: 0.24, 19: 0.39, 20: 0.50, 21: 0.59, 22: 0.68, 23: 0.75,
  8: 0.71,
  9: 0.55,
  10: 0.38,
  11: 0.23,
  12: 0.13,
  13: 0.05,
  14: 0.01,
  15: 0.0,
  16: 0.03,
  17: 0.1,
};

/** The solar hours worked on each cooling design day. A load still rising at `last` can peak later than shown. */
export const COOLING_SOLAR_HOURS = { first: 8, last: 17 } as const;

function round2(v: number): number {
  const r = Math.round(v * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

function round6(v: number): number {
  const r = Math.round(v * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
}

/** Saturation water-vapor pressure over liquid water / ice (Pa) via Buck's equation. */
function saturationVaporPressurePa(tempC: number): number {
  if (tempC >= 0) {
    return 611.21 * Math.exp((18.678 - tempC / 234.5) * (tempC / (257.14 + tempC)));
  }
  return 611.15 * Math.exp((23.036 - tempC / 333.7) * (tempC / (279.82 + tempC)));
}

/** Humidity ratio W [kg_w / kg_da] from partial vapor pressure and barometric pressure (Pa). */
function humidityRatioFromPw(pwPa: number, barometricPa: number): number {
  const safePw = Math.max(0, Math.min(pwPa, barometricPa * 0.95));
  return (0.621945 * safePw) / Math.max(100, barometricPa - safePw);
}

/** Moist air dry-air density [kg_da / m³] at (tempC, W, barometricPa). */
function moistAirDensityKgPerM3(tempC: number, humidityRatio: number, barometricPa: number): number {
  return barometricPa / (287.055 * (tempC + 273.15) * (1 + 1.6078 * humidityRatio));
}

/** Resolve design-day humidity ratio W [kg_w / kg_da] from any SiteDesignCondition basis. */
export function resolveDesignHumidityRatio(cond: SiteDesignCondition, barometricPa: number, requireExplicit = false): number {
  // A comparison of delivery states requires measured or declared moisture.
  // Do not let the existing allowance calculation's fallback become evidence.
  if (requireExplicit && (
    (cond.wetBulbC !== undefined && cond.wetBulbC > cond.dryBulbC) ||
    (cond.dewPointC !== undefined && cond.dewPointC > cond.dryBulbC) ||
    (cond.relativeHumidity !== undefined && (cond.relativeHumidity < 0 || cond.relativeHumidity > 1))
  )) throw new RangeError("Verify the outdoor moisture at the stated dry-bulb temperature.");
  const ratio = (w: number): number => {
    if (!requireExplicit) return Math.max(0.0005, Math.min(0.04, w));
    if (!Number.isFinite(w) || w < 0) throw new RangeError("Verify the design day's humidity ratio.");
    return w;
  };
  const db = cond.dryBulbC;
  const humidity = designHumidity(cond);
  if (humidity?.kind === "enthalpy") {
    const w = (humidity.kJPerKg - 1.006 * db) / (2501.0 + 1.86 * db);
    if (requireExplicit && w > coolingHumidityRatioAtTemperature(w, db, barometricPa) + 1e-8) {
      throw new RangeError("Outdoor air exceeds saturation at the stated dry-bulb temperature. Verify the design day.");
    }
    return ratio(w);
  }
  if (humidity?.kind === "dew_point") {
    return humidityRatioFromPw(saturationVaporPressurePa(humidity.tempC), barometricPa);
  }
  if (humidity?.kind === "wet_bulb") {
    const wb = Math.min(humidity.tempC, db);
    const wsWb = humidityRatioFromPw(saturationVaporPressurePa(wb), barometricPa);
    const w = ((2501.0 - 2.326 * wb) * wsWb - 1.006 * (db - wb)) / (2501.0 + 1.86 * db - 4.186 * wb);
    return ratio(w);
  }
  if (humidity?.kind === "relative_humidity") {
    const rh = requireExplicit ? humidity.fraction : Math.max(0.05, Math.min(1, humidity.fraction));
    return humidityRatioFromPw(rh * saturationVaporPressurePa(db), barometricPa);
  }
  if (requireExplicit) throw new RangeError("Provide the design day humidity.");
  const winter = isWinter(cond);
  if (winter) {
    return humidityRatioFromPw(0.7 * saturationVaporPressurePa(db), barometricPa);
  }
  // Summer fallback: 50% RH
  return humidityRatioFromPw(0.5 * saturationVaporPressurePa(db), barometricPa);
}

function isWinter(cond: SiteDesignCondition): boolean {
  return cond.season.toLowerCase() === "winter" || cond.basis === "heating_dry_bulb";
}

/**
 * ASHRAE Clear-Sky incident total solar irradiance [W/m²] on a tilted surface
 * of compass azimuth `surfaceAzimuthDeg` (0 = N, 90 = E, 180 = S, 270 = W) and
 * `tiltDeg` (0 = horizontal roof, 90 = vertical wall) at `solarHour` (0..24).
 */
function incidentSolarIrradianceWPerM2(
  latDeg: number,
  month: number,
  solarHour: number,
  surfaceAzimuthDeg: number,
  tiltDeg: number,
  skyClearness: number,
  overhangShadingFactor = 1.0,
): number {
  if (skyClearness <= 0) return 0;
  const m = Math.max(1, Math.min(12, Math.round(month)));
  const [declDeg, A, B, C] = ASHRAE_SOLAR_MONTH[m]!;
  const lat = latDeg * DEG_TO_RAD;
  const decl = declDeg * DEG_TO_RAD;
  const hourAngle = (solarHour - 12) * 15 * DEG_TO_RAD;

  const sinAlt = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(hourAngle);
  if (sinAlt <= 0.02) return 0;

  const alt = Math.asin(Math.min(1, sinAlt));
  const cosAlt = Math.max(1e-4, Math.cos(alt));

  // Solar azimuth clockwise from North [0, 360)
  const cosAzN = Math.max(-1, Math.min(1, (Math.sin(decl) - Math.sin(lat) * sinAlt) / (Math.cos(lat) * cosAlt)));
  let solarAzDeg = Math.acos(cosAzN) / DEG_TO_RAD;
  if (solarHour > 12) solarAzDeg = 360 - solarAzDeg;

  const idn = A * skyClearness * Math.exp(-B / sinAlt);
  const tilt = tiltDeg * DEG_TO_RAD;
  const azDiff = (solarAzDeg - surfaceAzimuthDeg) * DEG_TO_RAD;
  const cosTheta = Math.max(0, sinAlt * Math.cos(tilt) + cosAlt * Math.sin(tilt) * Math.cos(azDiff));

  const beam = idn * cosTheta * overhangShadingFactor;
  const skyView = (1 + Math.cos(tilt)) / 2;
  const groundView = (1 - Math.cos(tilt)) / 2;
  const diffuse = C * idn * skyView;
  const groundReflected = 0.2 * idn * (sinAlt + C) * groundView;
  return Math.max(0, beam + diffuse + groundReflected);
}

function surfaceUValueSi(surface: AnalyticalSurface): number {
  if (surface.uValue?.parsedNumericSi !== undefined && surface.uValue.parsedNumericSi > 0) {
    return surface.uValue.parsedNumericSi;
  }
  if (surface.rValue?.parsedNumericSi !== undefined && surface.rValue.parsedNumericSi > 0) {
    return 1 / (surface.rValue.parsedNumericSi + 0.17);
  }
  // A glass wall with no authored value conducts like the default window, not a default opaque wall.
  if (surface.glazedWall) return DEFAULT_WINDOW_U_SI;
  const layered = surface.assemblyThermal?.uValueWPerM2K;
  if (layered !== null && layered !== undefined && layered > 0) {
    return layered;
  }
  return DEFAULT_U_SI[surface.category] ?? 0.4;
}

function subSurfaceUValueSi(sub: AnalyticalSubSurface): number {
  if (sub.uValue.parsedNumericSi !== undefined && sub.uValue.parsedNumericSi > 0) {
    return sub.uValue.parsedNumericSi;
  }
  return sub.openingType === "door" ? DEFAULT_DOOR_U_SI : DEFAULT_WINDOW_U_SI;
}

function subSurfaceShgc(sub: AnalyticalSubSurface): number {
  if (sub.openingType === "door") return 0;
  if (sub.shgc.parsedNumericSi !== undefined && sub.shgc.parsedNumericSi > 0 && sub.shgc.parsedNumericSi <= 1) {
    return sub.shgc.parsedNumericSi;
  }
  return DEFAULT_WINDOW_SHGC;
}

/** Check if any exterior shading overhang sits directly above a fenestration polygon. */
function overhangBeamFactor(sub: AnalyticalSubSurface, shadingSurfaces: readonly AnalyticalSurface[]): number {
  if (shadingSurfaces.length === 0 || sub.verticesMm.length === 0) return 1.0;
  let subMaxZ = -Infinity;
  let subCx = 0;
  let subCy = 0;
  for (const v of sub.verticesMm) {
    if (v[2] > subMaxZ) subMaxZ = v[2];
    subCx += v[0];
    subCy += v[1];
  }
  subCx /= sub.verticesMm.length;
  subCy /= sub.verticesMm.length;

  for (const sh of shadingSurfaces) {
    let shMinX = Infinity;
    let shMaxX = -Infinity;
    let shMinY = Infinity;
    let shMaxY = -Infinity;
    let shAvgZ = 0;
    for (const v of sh.verticesMm) {
      if (v[0] < shMinX) shMinX = v[0];
      if (v[0] > shMaxX) shMaxX = v[0];
      if (v[1] < shMinY) shMinY = v[1];
      if (v[1] > shMaxY) shMaxY = v[1];
      shAvgZ += v[2];
    }
    shAvgZ /= sh.verticesMm.length;
    // Shading plane above window top and within 1.5 m horizontally of window centroid
    if (shAvgZ >= subMaxZ - 50 && shAvgZ <= subMaxZ + 2500) {
      if (subCx >= shMinX - 1000 && subCx <= shMaxX + 1000 && subCy >= shMinY - 1000 && subCy <= shMaxY + 1000) {
        return 0.55; // Overhang intercepts ~45% of high-angle summer beam radiation
      }
    }
  }
  return 1.0;
}

interface CoolingEval {
  readonly conditionId: string;
  readonly sensibleW: number;
  readonly latentW: number;
  readonly totalW: number;
  readonly components: ThermalSpaceLoadComponents;
}

/** Hourly air temperature shared by the room heat balance and outdoor-air studies. */
export function coolingDryBulbAtHour(cond: SiteDesignCondition, hour: number): number {
  return cond.dryBulbC - (DAILY_RANGE_FRACTION[hour] ?? 0) * (cond.dailyRangeC ?? 10.5);
}

/** A design-day humidity ratio is constant until cooler air reaches saturation.
 * EnergyPlus 26.1 WeatherManager, ConstantHumidityRatio. The specified design
 * point must itself be valid before deriving cooler hours. */
export function coolingHumidityRatioAtTemperature(designW: number, dryBulbC: number, pressurePa: number): number {
  return Math.min(designW, humidityRatioFromPw(saturationPressure(dryBulbC), pressurePa));
}

function evaluateSpaceCooling(
  sp: SpaceAnalyticalBoundaries,
  loads: ReturnType<typeof resolveSpaceInternalLoads>,
  cond: SiteDesignCondition,
  latDeg: number,
  trueNorthDeg: number,
  barometricPa: number,
  indoorTempC: number,
  indoorW: number,
  infiltrationAch: number,
  shadingSurfaces: readonly AnalyticalSurface[],
  gains: RoomGainSchedule | undefined,
  fullDay: boolean,
  signedMoistureBalance = false,
): { readonly coil: CoolingEval; readonly roomSensibleW: number; readonly hours: readonly RoomCoolingHour[] } {
  const month = cond.month ?? 7;
  const clearness = cond.skyClearness ?? 1.0;
  const designW = resolveDesignHumidityRatio(cond, barometricPa, signedMoistureBalance);
  const hasExteriorEnvelope = sp.surfaces.some((s) => s.adjacency.kind === "outside");
  const infilM3PerS = hasExteriorEnvelope ? (sp.volumeM3 * infiltrationAch) / 3600 : 0;

  // A night shift can peak outside the solar window. Keep all rooms on the same clock for unit loads.
  const gainHours = coolingDayGainHours(gains, { month, day: cond.day ?? 21 });
  const hoursToCheck = fullDay ? { first: 0, last: 23 } : COOLING_SOLAR_HOURS;
  let best: CoolingEval | null = null;
  // The room's own sensible peak, which sizes its airflow. It can fall at another hour than the coil's.
  let roomPeakSensibleW = 0;
  const hours: RoomCoolingHour[] = [];
  for (let hour = hoursToCheck.first; hour <= hoursToCheck.last; hour++) {
    const outdoorT = coolingDryBulbAtHour(cond, hour);
    const outdoorW = coolingHumidityRatioAtTemperature(designW, outdoorT, barometricPa);
    const rho = moistAirDensityKgPerM3(outdoorT, outdoorW, barometricPa);

    let envelopeW = 0;
    let glazingSolarW = 0;
    let glazingConductionW = 0;

    for (const s of sp.surfaces) {
      if (s.adjacency.kind === "outside") {
        const u = surfaceUValueSi(s);
        const trueAz = planAzimuthToTrueAzimuthDeg(s.azimuthDeg, trueNorthDeg);
        const irr = incidentSolarIrradianceWPerM2(latDeg, month, hour, trueAz, s.tiltDeg, clearness, 1.0);
        const solAirDelta = (SOLAR_ABSORPTANCE_OPAQUE * irr) / H_EXTERIOR_W_PER_M2K - (s.tiltDeg < 45 ? 3.5 : 0);
        const tSolAir = outdoorT + solAirDelta;
        envelopeW += u * s.netAreaM2 * (tSolAir - indoorTempC);

        for (const sub of s.subSurfaces) {
          const uSub = subSurfaceUValueSi(sub);
          const shgc = subSurfaceShgc(sub);
          const shadeFactor = overhangBeamFactor(sub, shadingSurfaces);
          const subIrr = incidentSolarIrradianceWPerM2(latDeg, month, hour, trueAz, s.tiltDeg, clearness, shadeFactor);
          glazingConductionW += uSub * sub.grossAreaM2 * (outdoorT - indoorTempC);
          glazingSolarW += shgc * sub.grossAreaM2 * subIrr;
        }
      } else if (s.adjacency.kind === "ground") {
        // Ground slab slight summer conductive sink (capped)
        const tGround = Math.min(indoorTempC, 18.0 + 0.15 * (cond.dryBulbC - 20));
        const u = surfaceUValueSi(s);
        envelopeW += u * s.netAreaM2 * (tGround - indoorTempC) * 0.25;
      }
    }

    const share = gainHours[hour] ?? 1;
    const peopleSensibleW = share * loads.occupants * PEOPLE_SENSIBLE_W_EACH;
    const peopleLatentW = share * loads.occupants * PEOPLE_LATENT_W_EACH;
    const lightingW = share * loads.lightingW;
    const equipmentW = share * loads.equipmentW;

    const outdoorAirSensibleJPerM3 = rho * CP_AIR_J_PER_KG_K * (outdoorT - indoorTempC);
    // A signed stream study includes drying on a dry day. Preserve the
    // nonnegative ventilation and infiltration allowances for sizing.
    const moistureGain = signedMoistureBalance ? outdoorW - indoorW : Math.max(0, outdoorW - indoorW);
    const outdoorAirLatentJPerM3 = rho * H_FG_J_PER_KG * moistureGain;
    const ventilationSensibleW = outdoorAirSensibleJPerM3 * loads.totalOutdoorAirM3PerS;
    const ventilationLatentW = outdoorAirLatentJPerM3 * loads.totalOutdoorAirM3PerS;

    const infilSensibleW = rho * CP_AIR_J_PER_KG_K * infilM3PerS * (outdoorT - indoorTempC);
    const infilLatentW = rho * H_FG_J_PER_KG * infilM3PerS * moistureGain;

    const roomSensibleW = envelopeW + glazingSolarW + glazingConductionW + peopleSensibleW + lightingW + equipmentW + infilSensibleW;
    roomPeakSensibleW = Math.max(roomPeakSensibleW, roomSensibleW);
    hours.push({ conditionId: cond.id, hour, roomSensibleW, roomLatentW: peopleLatentW + infilLatentW, outdoorAirSensibleJPerM3, outdoorAirLatentJPerM3 });
    const sensibleW = Math.max(0, roomSensibleW + ventilationSensibleW);
    const latentW = Math.max(0, peopleLatentW + ventilationLatentW + infilLatentW);
    const totalW = sensibleW + latentW;

    if (!best || totalW > best.totalW) {
      best = {
        conditionId: cond.id,
        sensibleW,
        latentW,
        totalW,
        components: {
          envelopeW: round2(envelopeW),
          glazingSolarW: round2(glazingSolarW),
          glazingConductionW: round2(glazingConductionW),
          peopleSensibleW: round2(peopleSensibleW),
          peopleLatentW: round2(peopleLatentW),
          lightingW: round2(lightingW),
          equipmentW: round2(equipmentW),
          ventilationSensibleW: round2(ventilationSensibleW),
          ventilationLatentW: round2(ventilationLatentW),
          infiltrationW: round2(infilSensibleW + infilLatentW),
        },
      };
    }
  }

  return { coil: best!, roomSensibleW: roomPeakSensibleW, hours };
}

function evaluateSpaceHeating(
  sp: SpaceAnalyticalBoundaries,
  loads: ReturnType<typeof resolveSpaceInternalLoads>,
  cond: SiteDesignCondition,
  barometricPa: number,
  indoorTempC: number,
  infiltrationAch: number,
): { readonly conditionId: string; readonly heatingW: number; readonly roomLossW: number; readonly components: ThermalHeatingComponents } {
  const outdoorT = cond.dryBulbC;
  const outdoorW = resolveDesignHumidityRatio(cond, barometricPa);
  const rho = moistAirDensityKgPerM3(outdoorT, outdoorW, barometricPa);
  const deltaT = Math.max(0, indoorTempC - outdoorT);
  const hasExteriorEnvelope = sp.surfaces.some((s) => s.adjacency.kind === "outside");
  const infilM3PerS = hasExteriorEnvelope ? (sp.volumeM3 * infiltrationAch) / 3600 : 0;

  let envelopeW = 0;
  let glazingW = 0;
  let groundW = 0;
  for (const s of sp.surfaces) {
    if (s.adjacency.kind === "outside") {
      envelopeW += surfaceUValueSi(s) * s.netAreaM2 * deltaT;
      for (const sub of s.subSurfaces) {
        glazingW += subSurfaceUValueSi(sub) * sub.grossAreaM2 * deltaT;
      }
    } else if (s.adjacency.kind === "ground") {
      // Ground slab edge/floor winter loss (soil temperature damped relative to winter air)
      const tGround = Math.min(12.0, Math.max(-5.0, 10.0 + 0.35 * outdoorT));
      const gDelta = Math.max(0, indoorTempC - tGround);
      groundW += surfaceUValueSi(s) * s.netAreaM2 * gDelta * 0.55;
    }
  }

  // Infiltration enters the room; the design outdoor air is heated at the coil (zero solar/internal credit per ASHRAE)
  const infiltrationW = rho * CP_AIR_J_PER_KG_K * infilM3PerS * deltaT;
  const lossW = envelopeW + glazingW + groundW + infiltrationW;
  const ventilationW = rho * CP_AIR_J_PER_KG_K * loads.totalOutdoorAirM3PerS * deltaT;

  return {
    conditionId: cond.id,
    heatingW: Math.max(0, lossW + ventilationW),
    roomLossW: Math.max(0, lossW),
    components: {
      envelopeW: round2(envelopeW),
      glazingW: round2(glazingW),
      groundW: round2(groundW),
      infiltrationW: round2(infiltrationW),
      ventilationW: round2(ventilationW),
    },
  };
}

export interface EvaluateAnalyticalDesignDayOptions {
  readonly model: ModelState;
  readonly boundaries?: ModelAnalyticalBoundaries;
  /** Use signed moisture gains including drying, requiring explicit cooling humidity. */
  readonly signedMoistureBalance?: boolean;
  readonly designConditions?: readonly SiteDesignCondition[];
  readonly spaceToZoneName?: ReadonlyMap<ElementId, string>;
  readonly allowedSpaceIds?: ReadonlySet<string> | null;
  readonly indoorCoolingTempC?: number;
  readonly indoorHeatingTempC?: number;
  readonly indoorRelativeHumidity?: number;
  /** Room air less supply air in cooling, K (default 11.1 K / 20 °F). */
  readonly supplyAirDeltaTC?: number;
  /** Supply air less room air in heating, K (default 18.9 K / 34 °F). */
  readonly supplyAirHeatingDeltaTC?: number;
  /** Infiltration for every exposed room, ACH. Omit to keep each room's own rate. */
  readonly infiltrationAch?: number;
  /**
   * Optional override of a space's design outdoor air, m³/s. Without it the
   * governing ventilation result (Voz) from the registered outdoor-air reader
   * is used, else the space-use rates: the same figure the EnergyPlus export
   * writes (`resolveSpaceDesignOutdoorAir`).
   */
  readonly outdoorAirM3PerSForSpace?: (spaceId: ElementId) => number | undefined;
}

/** What makes up a room's heating load, W. The parts add up to `heatingTotalW`. */
export interface ThermalHeatingComponents {
  /** Walls, roofs and exposed floors, without their windows and doors. */
  readonly envelopeW: number;
  /** Windows, skylights and doors. */
  readonly glazingW: number;
  readonly groundW: number;
  readonly infiltrationW: number;
  /** Outdoor air heated at the coil. */
  readonly ventilationW: number;
}

/** A solved space that also says how its supply airflow was sized. */
export interface AnalyticalSpaceLoadResult extends SolvedThermalSpaceLoadResult {
  readonly airflowBasis: ThermalAirflowBasis;
  /** Every cooling design day and hour solved, so the rooms on one unit can be added at the same hour (`unitCoolingPeak`). */
  readonly coolingHours: readonly RoomCoolingHour[];
  readonly heatingComponents: ThermalHeatingComponents;
}

export interface EvaluatedAnalyticalDesignDay {
  readonly barometricPa: number;
  readonly boundaries: ModelAnalyticalBoundaries;
  readonly activeCooling: readonly SiteDesignCondition[];
  readonly activeHeating: readonly SiteDesignCondition[];
  /** Every value solved: coil-side loads with the design outdoor air in them. */
  readonly spaces: readonly AnalyticalSpaceLoadResult[];
}

/**
 * Single-source synchronous ASHRAE steady-state / RTS design-day heat-balance evaluator.
 * Shared by `AnalyticalDesignDaySolver` and `mech.thermal_design_day_loads` so the
 * devserver/editor solver, calc engine, and script helpers produce identical numbers.
 */
export function evaluateAnalyticalDesignDaySpaces(options: EvaluateAnalyticalDesignDayOptions): EvaluatedAnalyticalDesignDay {
  const site = siteOf(options.model);
  const barometricPa = siteBarometricPressurePa(site);
  const latDeg = site.location?.latitudeDeg ?? 39.7392;
  const indoorCoolC = options.indoorCoolingTempC ?? 23.9;
  const indoorHeatC = options.indoorHeatingTempC ?? 21.1;
  const indoorRh = options.indoorRelativeHumidity ?? 0.5;
  const infiltrationOverride = options.infiltrationAch !== undefined ? Math.max(0, options.infiltrationAch) : undefined;

  const boundaries = options.boundaries ?? plenumGeometry(options.model, extractModelAnalyticalBoundaries(options.model)).boundaries;
  const allConds = options.designConditions ?? (site.designConditions && site.designConditions.length > 0 ? site.designConditions : DEFAULT_DESIGN_CONDITIONS);
  const coolingConditions = allConds.filter((c) => !isWinter(c));
  const heatingConditions = allConds.filter((c) => isWinter(c));
  const activeCooling = coolingConditions.length > 0 ? coolingConditions : allConds;
  const activeHeating = heatingConditions.length > 0 ? heatingConditions : allConds;

  const indoorW = humidityRatioFromPw(indoorRh * saturationVaporPressurePa(indoorCoolC), barometricPa);
  const rhoIndoor = moistAirDensityKgPerM3(indoorCoolC, indoorW, barometricPa);

  const roomGains = roomGainSchedules(options.model).bySpace;
  const spacesOut: AnalyticalSpaceLoadResult[] = [];

  for (const sp of boundaries.spaces) {
    if (options.allowedSpaceIds && !options.allowedSpaceIds.has(sp.spaceId)) continue;
    // A return plenum is no room: its heat reaches the unit in the return air, not as a room load.
    if (sp.spaceRole === "plenum") continue;
    const zoneName = options.spaceToZoneName?.get(sp.spaceId) ?? `Zone_${sp.spaceId}`;
    if (options.spaceToZoneName && !options.spaceToZoneName.has(sp.spaceId)) continue;
    const spaceEl = options.model.elements[sp.spaceId];
    if (spaceEl?.kind !== "space") continue;

    const hasExteriorExposure = sp.surfaces.some((s) => s.adjacency.kind === "outside");
    const baseLoads = resolveSpaceInternalLoads(options.model, spaceEl, sp.floorAreaM2, { hasExteriorExposure });
    const oaOverride = options.outdoorAirM3PerSForSpace?.(sp.spaceId);
    const loads = {
      ...baseLoads,
      totalOutdoorAirM3PerS:
        oaOverride !== undefined && Number.isFinite(oaOverride) && oaOverride >= 0
          ? oaOverride
          : resolveSpaceDesignOutdoorAir(options.model, sp.spaceId, baseLoads).m3PerS,
    };

    const spaceInfiltrationAch = infiltrationOverride !== undefined ? infiltrationOverride : loads.infiltrationAch;
    const spaceCoolC = options.indoorCoolingTempC !== undefined ? indoorCoolC : (loads.coolingSetpointC ?? indoorCoolC);
    const spaceHeatC = options.indoorHeatingTempC !== undefined ? indoorHeatC : (loads.heatingSetpointC ?? indoorHeatC);
    const spaceIndoorW =
      spaceCoolC === indoorCoolC
        ? indoorW
        : humidityRatioFromPw(indoorRh * saturationVaporPressurePa(spaceCoolC), barometricPa);

    let peakCool: CoolingEval | null = null;
    let roomCoolingSensibleW = 0;
    const coolingHours: RoomCoolingHour[] = [];
    for (const cond of activeCooling) {
      const evaluated = evaluateSpaceCooling(
        sp,
        loads,
        cond,
        latDeg,
        site.trueNorthDeg,
        barometricPa,
        spaceCoolC,
        spaceIndoorW,
        spaceInfiltrationAch,
        boundaries.shadingSurfaces,
        roomGains.get(sp.spaceId),
        roomGains.size > 0,
        options.signedMoistureBalance,
      );
      roomCoolingSensibleW = Math.max(roomCoolingSensibleW, evaluated.roomSensibleW);
      coolingHours.push(...evaluated.hours);
      if (!peakCool || evaluated.coil.totalW > peakCool.totalW) {
        peakCool = evaluated.coil;
      }
    }

    let peakHeat: { readonly conditionId: string; readonly heatingW: number; readonly components: ThermalHeatingComponents } | null = null;
    let roomHeatingW = 0;
    for (const cond of activeHeating) {
      const evaluated = evaluateSpaceHeating(sp, loads, cond, barometricPa, spaceHeatC, spaceInfiltrationAch);
      roomHeatingW = Math.max(roomHeatingW, evaluated.roomLossW);
      if (!peakHeat || evaluated.heatingW > peakHeat.heatingW) {
        peakHeat = evaluated;
      }
    }

    const coolingSensibleW = round2(peakCool?.sensibleW ?? 0);
    const coolingLatentW = round2(peakCool?.latentW ?? 0);
    const coolingTotalW = round2(coolingSensibleW + coolingLatentW);
    const heatingTotalW = round2(peakHeat?.heatingW ?? 0);

    const airflow = roomSupplyAirflow({
      roomCoolingSensibleW: round2(roomCoolingSensibleW),
      roomHeatingW: round2(roomHeatingW),
      outdoorAirM3PerS: loads.totalOutdoorAirM3PerS,
      airDensityKgPerM3: rhoIndoor,
      roomCoolingTempC: spaceCoolC,
      roomHeatingTempC: spaceHeatC,
      ...(options.supplyAirDeltaTC !== undefined ? { coolingSupplyDeltaTC: options.supplyAirDeltaTC } : {}),
      ...(options.supplyAirHeatingDeltaTC !== undefined ? { heatingSupplyDeltaTC: options.supplyAirHeatingDeltaTC } : {}),
    });

    spacesOut.push({
      spaceId: sp.spaceId,
      zoneName,
      coolingSensibleW,
      coolingLatentW,
      coolingTotalW,
      heatingTotalW,
      supplyAirflowM3PerS: round6(airflow.m3PerS),
      airflowBasis: airflow.basis,
      coolingHours,
      heatingComponents: peakHeat?.components ?? { envelopeW: 0, glazingW: 0, groundW: 0, infiltrationW: 0, ventilationW: 0 },
      outdoorAirM3PerS: round6(loads.totalOutdoorAirM3PerS),
      loadBasis: "coil_with_ventilation",
      peakCoolingConditionId: peakCool?.conditionId ?? activeCooling[0]?.id ?? "summer-design",
      peakHeatingConditionId: peakHeat?.conditionId ?? activeHeating[0]?.id ?? "winter-design",
      components: peakCool?.components ?? {
        envelopeW: 0,
        glazingSolarW: 0,
        glazingConductionW: 0,
        peopleSensibleW: 0,
        peopleLatentW: 0,
        lightingW: 0,
        equipmentW: 0,
        ventilationSensibleW: 0,
        ventilationLatentW: 0,
        infiltrationW: 0,
      },
    });
  }

  return {
    barometricPa,
    boundaries,
    activeCooling,
    activeHeating,
    spaces: spacesOut,
  };
}

/**
 * Pure-TS ASHRAE steady-state / RTS design-day reference thermal solver.
 */
export class AnalyticalDesignDaySolver implements ThermalSolver {
  readonly id = "thermal.ashrae_design_day_reference";
  readonly engine = "ashrae_design_day_reference";
  readonly engineVersion = "1.1.0";

  async solve(request: ThermalSolveRequest): Promise<ThermalSolveResult> {
    const startMs = Date.now();
    const compiled = compileModelToEpJson(request.model, solveCompileOptions(request));
    const inputFingerprint = computeThermalInputFingerprint(request.model, compiled.watchedElementIds, {
      engine: this.engine,
      engineVersion: this.engineVersion,
      epJsonDigest: compiled.digest,
      indoorCoolingTempC: request.indoorCoolingTempC ?? 23.9,
      indoorHeatingTempC: request.indoorHeatingTempC ?? 21.1,
      indoorRelativeHumidity: request.indoorRelativeHumidity ?? 0.5,
      supplyAirDeltaTC: request.supplyAirDeltaTC ?? DEFAULT_COOLING_SUPPLY_DELTA_T_C,
      supplyAirHeatingDeltaTC: request.supplyAirHeatingDeltaTC ?? DEFAULT_HEATING_SUPPLY_DELTA_T_C,
      infiltrationAch: compiled.infiltrationAch ?? "per_space",
    });
    const floorAreaBySpace = new Map<ElementId, number>(compiled.boundaries.spaces.map((s) => [s.spaceId, s.floorAreaM2]));

    const validation = validateEpJsonDocument(compiled.epJson);
    if (!validation.ok) {
      const diagnostics: ThermalAnalysisDiagnostic[] = validation.errors.map((e) => ({
        code: e.code,
        severity: "error",
        message: `${e.path}: ${e.message}`,
      }));
      return {
        engine: this.engine,
        engineVersion: this.engineVersion,
        status: "failed",
        inputFingerprint,
        watchedElementIds: compiled.watchedElementIds,
        spaces: [],
        totals: sumThermalSpaceLoads([], floorAreaBySpace),
        warnings: compiled.warnings,
        diagnostics,
        durationMs: Math.max(0, Date.now() - startMs),
        error: `Compiled epJSON failed structural validation (${validation.errors.length} error(s)).`,
      };
    }

    const evaluated = evaluateAnalyticalDesignDaySpaces({
      model: request.model,
      boundaries: compiled.boundaries,
      designConditions: compiled.designConditions,
      spaceToZoneName: compiled.spaceToZoneName,
      ...(request.indoorCoolingTempC !== undefined ? { indoorCoolingTempC: request.indoorCoolingTempC } : {}),
      ...(request.indoorHeatingTempC !== undefined ? { indoorHeatingTempC: request.indoorHeatingTempC } : {}),
      ...(request.indoorRelativeHumidity !== undefined ? { indoorRelativeHumidity: request.indoorRelativeHumidity } : {}),
      ...(request.supplyAirDeltaTC !== undefined ? { supplyAirDeltaTC: request.supplyAirDeltaTC } : {}),
      ...(request.supplyAirHeatingDeltaTC !== undefined ? { supplyAirHeatingDeltaTC: request.supplyAirHeatingDeltaTC } : {}),
      ...(compiled.infiltrationAch !== undefined ? { infiltrationAch: compiled.infiltrationAch } : {}),
    });

    const diagnostics: ThermalAnalysisDiagnostic[] = [
      {
        code: "design_day_summary",
        severity: "info",
        message: `Evaluated ${evaluated.spaces.length} space(s) across ${evaluated.activeCooling.length} cooling and ${evaluated.activeHeating.length} heating design condition(s) at ${Math.round(evaluated.barometricPa)} Pa.`,
      },
    ];

    return {
      engine: this.engine,
      engineVersion: this.engineVersion,
      status: "succeeded",
      inputFingerprint,
      watchedElementIds: compiled.watchedElementIds,
      // The hour-by-hour figures stay with the evaluator: a saved run keeps each room's peak.
      spaces: evaluated.spaces.map(({ coolingHours: _hours, ...space }) => space),
      totals: sumThermalSpaceLoads(evaluated.spaces, floorAreaBySpace),
      warnings: compiled.warnings,
      diagnostics,
      durationMs: Math.max(0, Date.now() - startMs),
    };
  }
}
