import {
  solarPositionForSite,
  resolveViewLighting,
  solarClockLabel,
  type SiteFrame,
  type SolarPosition,
} from "@permitzip/bim-kernel";
import type { SceneLightingPreset, ScenePresetConfig } from "./scene-lighting";

/**
 * Physically based 3D atmosphere, real-time solar ephemeris synthesis,
 * Kelvin blackbody color conversion, and site-context visibility state for
 * realistic architectural rendering.
 *
 * Pure and DOM-free: consumes only kernel `SiteFrame` coordinates via
 * `solarPositionForSite` and produces calibrated `ScenePresetConfig` values
 * compatible with `SceneLightingController` and `RealisticPipeline`.
 */

/** Environment lighting source selector for realistic rendering. */
export type HdriMode = "auto" | "overcast" | "golden_hour" | "studio" | "custom";

/** Per-layer visibility toggles for georeferenced 3D site context. */
export interface SiteContextVisibility {
  readonly terrain: boolean;
  readonly imagery: boolean;
  readonly massing: boolean;
  readonly scatter: boolean;
}

export const DEFAULT_SITE_CONTEXT_VISIBILITY: SiteContextVisibility = {
  terrain: true,
  imagery: true,
  massing: true,
  scatter: true,
};

/** Complete trade-neutral atmosphere, solar time, IBL, and site-context state. */
export interface AtmosphereState {
  /** Fallback or active discrete lighting preset when `useSolarTime` is false. */
  readonly preset: SceneLightingPreset;
  /** When true, synthesize sky, sun angle, and lighting from site latitude/longitude + clock time. */
  readonly useSolarTime: boolean;
  /** Local standard clock time in decimal hours, `[0, 24)`. */
  readonly localTimeHours: number;
  /** Calendar day of year in `[1, 366]` (Jan 1 = 1, Jun 21 = 172, Dec 21 = 355). */
  readonly dayOfYear: number;
  /** HDRI environment selection mode. */
  readonly hdriMode: HdriMode;
  /** Custom HDRI `.hdr`/`.exr`/`preset:*` URI used when `hdriMode === "custom"`. */
  readonly hdriUri: string | null;
  /** Environment IBL intensity multiplier in `[0, 3]`. */
  readonly hdriIntensity: number;
  /** Horizontal Y-axis rotation of the environment map in degrees. */
  readonly hdriRotationDeg: number;
  /** When true, render the active HDRI directly as the scene background. */
  readonly hdriAsBackground: boolean;
  /** Additive exposure adjustment applied on top of synthesized/preset exposure. */
  readonly exposureOffset: number;
  /** Master dimmer multiplier applied to scene light emitters (`0` = off, `1` = nominal, up to `2`). */
  readonly emitterDimmer: number;
  /** Optional Kelvin color temperature override for emitters (null preserves native fixture tint). */
  readonly emitterColorTempK: number | null;
  /** Enable hero interior spotlight shadows within WebGL sampler budgets. */
  readonly interiorSpotShadows?: boolean;
  /** Visibility state for georeferenced site imagery, surrounding massing, and scatter. */
  readonly siteContext: SiteContextVisibility;
}

const defaultLight = resolveViewLighting();
export const DEFAULT_ATMOSPHERE_STATE: AtmosphereState = {
  preset: defaultLight.preset,
  useSolarTime: defaultLight.useSolarTime,
  localTimeHours: defaultLight.localTimeHours,
  dayOfYear: defaultLight.dayOfYear,
  hdriMode: "auto",
  hdriUri: null,
  hdriIntensity: 1.0,
  hdriRotationDeg: 0,
  hdriAsBackground: false,
  exposureOffset: 0,
  emitterDimmer: 1.0,
  emitterColorTempK: null,
  interiorSpotShadows: true,
  siteContext: DEFAULT_SITE_CONTEXT_VISIBILITY,
};

export interface SolarSceneConfigOptions {
  /** Master emitter brightness multiplier in `[0, 2]` (default `1`). */
  readonly emitterDimmer?: number;
  /** Optional Kelvin color temperature override for emitters (converted via `kelvinToHex`). */
  readonly emitterColorTempK?: number | null;
}

export interface SynthesizedSolarScene {
  readonly config: ScenePresetConfig;
  readonly solar: SolarPosition;
  /** Resolved 24-bit RGB hex tint when `options.emitterColorTempK` is provided. */
  readonly emitterColorHex?: number;
}

interface AltitudeKeyframe {
  readonly altitudeDeg: number;
  readonly backgroundHex: number;
  readonly envIntensity: number;
  readonly hemiSkyHex: number;
  readonly hemiGroundHex: number;
  readonly hemiIntensity: number;
  readonly sunColorHex: number;
  readonly sunIntensity: number;
  readonly fillColorHex: number;
  readonly fillIntensity: number;
  readonly exposure: number;
  readonly emitterFactor: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function clampByte(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 255) return 255;
  return Math.round(value);
}

function norm360(deg: number): number {
  const m = ((deg % 360) + 360) % 360;
  return m === 360 ? 0 : m;
}

function smoothstep01(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpHex(hexA: number, hexB: number, t: number): number {
  const rA = (hexA >> 16) & 0xff;
  const gA = (hexA >> 8) & 0xff;
  const bA = hexA & 0xff;
  const rB = (hexB >> 16) & 0xff;
  const gB = (hexB >> 8) & 0xff;
  const bB = hexB & 0xff;
  const r = clampByte(lerp(rA, rB, t));
  const g = clampByte(lerp(gA, gB, t));
  const b = clampByte(lerp(bA, bB, t));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Convert a correlated color temperature in Kelvin (`[1000, 40000]`) to a
 * 24-bit sRGB hex integer (`0xRRGGBB`) using the Tanner Helland blackbody
 * radiation approximation.
 *
 * Non-finite inputs default cleanly to D65 daylight (`6500 K`).
 */
export function kelvinToHex(kelvin: number): number {
  const clampedK = Number.isFinite(kelvin) ? clamp(kelvin, 1000, 40000) : 6500;
  const temp = clampedK / 100;

  let r: number;
  let g: number;
  let b: number;

  if (temp <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(temp) - 161.1195681661;
    b = temp <= 19 ? 0 : 138.5177312231 * Math.log(temp - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(temp - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(temp - 60, -0.0755148492);
    b = 255;
  }

  return ((clampByte(r) << 16) | (clampByte(g) << 8) | clampByte(b)) >>> 0;
}

/**
 * Physically calibrated solar-altitude atmosphere stops spanning deep night,
 * civil twilight, horizon sunrise/sunset, golden hour, low daylight, and zenith.
 */
const ALTITUDE_KEYFRAMES: readonly AltitudeKeyframe[] = [
  {
    altitudeDeg: -12,
    backgroundHex: 0x0e1726,
    envIntensity: 0.26,
    hemiSkyHex: 0x46628f,
    hemiGroundHex: 0x242c3b,
    hemiIntensity: 0.4,
    sunColorHex: 0x9ebae8,
    sunIntensity: 0.45,
    fillColorHex: 0x32476b,
    fillIntensity: 0.22,
    exposure: 1.04,
    emitterFactor: 1.0,
  },
  {
    altitudeDeg: -6,
    backgroundHex: 0x1e2d47,
    envIntensity: 0.32,
    hemiSkyHex: 0x5d79a8,
    hemiGroundHex: 0x2a3240,
    hemiIntensity: 0.45,
    sunColorHex: 0xc28a74,
    sunIntensity: 0.52,
    fillColorHex: 0x445d85,
    fillIntensity: 0.24,
    exposure: 1.03,
    emitterFactor: 1.0,
  },
  {
    altitudeDeg: 0,
    backgroundHex: 0x555c78,
    envIntensity: 0.4,
    hemiSkyHex: 0x9b9ab5,
    hemiGroundHex: 0x443e3e,
    hemiIntensity: 0.54,
    sunColorHex: kelvinToHex(2400),
    sunIntensity: 0.95,
    fillColorHex: 0x6880a8,
    fillIntensity: 0.28,
    exposure: 1.03,
    emitterFactor: 0.96,
  },
  {
    altitudeDeg: 8,
    backgroundHex: 0xecdac6,
    envIntensity: 0.54,
    hemiSkyHex: 0xfbe0c4,
    hemiGroundHex: 0x75665c,
    hemiIntensity: 0.68,
    sunColorHex: kelvinToHex(3200),
    sunIntensity: 1.82,
    fillColorHex: 0xbfd0eb,
    fillIntensity: 0.38,
    exposure: 1.06,
    emitterFactor: 0.85,
  },
  {
    altitudeDeg: 22,
    backgroundHex: 0xe8eff7,
    envIntensity: 0.62,
    hemiSkyHex: 0xf4f4f9,
    hemiGroundHex: 0x818a96,
    hemiIntensity: 0.78,
    sunColorHex: kelvinToHex(4800),
    sunIntensity: 2.15,
    fillColorHex: 0xd8e4fb,
    fillIntensity: 0.45,
    exposure: 1.05,
    emitterFactor: 0.74,
  },
  {
    altitudeDeg: 50,
    backgroundHex: 0xeef1f5,
    envIntensity: 0.66,
    hemiSkyHex: 0xf6f8fc,
    hemiGroundHex: 0x7d8794,
    hemiIntensity: 0.86,
    sunColorHex: kelvinToHex(5800),
    sunIntensity: 2.25,
    fillColorHex: 0xdfe8ff,
    fillIntensity: 0.5,
    exposure: 1.05,
    emitterFactor: 0.7,
  },
];

function interpolateKeyframes(altitudeDeg: number): AltitudeKeyframe {
  const first = ALTITUDE_KEYFRAMES[0]!;
  const last = ALTITUDE_KEYFRAMES[ALTITUDE_KEYFRAMES.length - 1]!;
  if (altitudeDeg <= first.altitudeDeg) return first;
  if (altitudeDeg >= last.altitudeDeg) return last;

  for (let i = 0; i < ALTITUDE_KEYFRAMES.length - 1; i++) {
    const lo = ALTITUDE_KEYFRAMES[i]!;
    const hi = ALTITUDE_KEYFRAMES[i + 1]!;
    if (altitudeDeg >= lo.altitudeDeg && altitudeDeg <= hi.altitudeDeg) {
      const span = hi.altitudeDeg - lo.altitudeDeg;
      const t = span > 1e-6 ? smoothstep01((altitudeDeg - lo.altitudeDeg) / span) : 0;
      return {
        altitudeDeg,
        backgroundHex: lerpHex(lo.backgroundHex, hi.backgroundHex, t),
        envIntensity: round3(lerp(lo.envIntensity, hi.envIntensity, t)),
        hemiSkyHex: lerpHex(lo.hemiSkyHex, hi.hemiSkyHex, t),
        hemiGroundHex: lerpHex(lo.hemiGroundHex, hi.hemiGroundHex, t),
        hemiIntensity: round3(lerp(lo.hemiIntensity, hi.hemiIntensity, t)),
        sunColorHex: lerpHex(lo.sunColorHex, hi.sunColorHex, t),
        sunIntensity: round3(lerp(lo.sunIntensity, hi.sunIntensity, t)),
        fillColorHex: lerpHex(lo.fillColorHex, hi.fillColorHex, t),
        fillIntensity: round3(lerp(lo.fillIntensity, hi.fillIntensity, t)),
        exposure: round3(lerp(lo.exposure, hi.exposure, t)),
        emitterFactor: round3(lerp(lo.emitterFactor, hi.emitterFactor, t)),
      };
    }
  }

  return last;
}

/**
 * Compute real solar ephemeris for `site` at `(localTimeHours, dayOfYear)` via
 * `solarPositionForSite` and smoothly synthesize a calibrated `ScenePresetConfig`
 * spanning deep night, twilight, golden hour, and daylight.
 *
 * Coordinate alignment: `solar.azimuthModelDeg` is clockwise from kernel plan
 * north (`+Y` kernel = `-Z` scene). `SceneLightingController` places the key
 * light at `(cos(az), sin(el), sin(az))`, where `az = 0°` is `+X` (east) and
 * `az = 90°` is `+Z` (south). Therefore `sunAzimuthDeg = (azimuthModelDeg - 90) mod 360`,
 * ensuring exact geometric alignment with `site.trueNorthDeg` and `kernelToScene`.
 */
export function synthesizeSolarSceneConfig(
  site: SiteFrame,
  localTimeHours: number,
  dayOfYear: number,
  options?: SolarSceneConfigOptions,
): SynthesizedSolarScene {
  const safeHour = Number.isFinite(localTimeHours) ? ((localTimeHours % 24) + 24) % 24 : 12;
  const safeDoy = Number.isFinite(dayOfYear) ? clamp(Math.round(dayOfYear), 1, 366) : 172;
  const solar = solarPositionForSite(site, {
    localTimeHours: safeHour,
    dayOfYear: safeDoy,
  });

  const alt = solar.altitudeDeg;
  const sample = interpolateKeyframes(alt);

  const mood: "day" | "evening" | "night" =
    alt <= -3 ? "night" : alt < 10 ? "evening" : "day";

  const preset: SceneLightingPreset =
    mood === "night"
      ? "night"
      : mood === "evening"
        ? "evening"
        : safeHour < 11
          ? "morning"
          : safeHour < 15
            ? "noon"
            : "afternoon";

  // Convert model-plan-north clockwise bearing to SceneLightingController's +X=0, +Z=90 scene azimuth.
  const sunAzimuthDeg = Math.round(norm360(solar.azimuthModelDeg - 90) * 100) / 100;
  // Below the horizon, elevate the directional moonlight key gently so exterior massing stays legible.
  const sunElevationDeg =
    alt > 0
      ? Math.round(alt * 100) / 100
      : Math.round(clamp(-alt + 18, 18, 55) * 100) / 100;

  const dimmer =
    options?.emitterDimmer !== undefined && Number.isFinite(options.emitterDimmer)
      ? clamp(options.emitterDimmer, 0, 2)
      : 1;
  const emitterFactor = round3(clamp(sample.emitterFactor * dimmer, 0, 2));

  const config: ScenePresetConfig = {
    preset,
    label: `Solar ${solarClockLabel(safeHour)}`,
    mood,
    backgroundHex: sample.backgroundHex,
    envIntensity: sample.envIntensity,
    hemiSkyHex: sample.hemiSkyHex,
    hemiGroundHex: sample.hemiGroundHex,
    hemiIntensity: sample.hemiIntensity,
    sunAzimuthDeg,
    sunElevationDeg,
    sunColorHex: sample.sunColorHex,
    sunIntensity: sample.sunIntensity,
    sunShadows: true,
    fillColorHex: sample.fillColorHex,
    fillIntensity: sample.fillIntensity,
    exposure: sample.exposure,
    emitterFactor,
    beamConeOpacity: 0,
    blackoutOnly: false,
  };

  const emitterColorTempK = options?.emitterColorTempK;
  if (emitterColorTempK !== undefined && emitterColorTempK !== null && Number.isFinite(emitterColorTempK)) {
    return {
      config,
      solar,
      emitterColorHex: kelvinToHex(emitterColorTempK),
    };
  }

  return { config, solar };
}
