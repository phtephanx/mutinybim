import { z } from "zod";

/**
 * Pure, trade-neutral 3D view atmosphere and lighting state stored on
 * `ViewProps.atmosphere` (and optionally enforced by `view_template` locks).
 *
 * Captures everything needed to reproduce a saved 3D view or still deterministically
 * from the model alone: lighting preset, solar date/time, environment map (HDRI),
 * exposure offset, emitter brightness/color-temperature overrides, and site context
 * layer visibility.
 */

export const VIEW_LIGHTING_PRESETS = [
  "morning",
  "noon",
  "afternoon",
  "evening",
  "dusk",
  "night",
  "night_blackout",
  "overcast",
] as const;
export type ViewLightingPreset = (typeof VIEW_LIGHTING_PRESETS)[number];

export const VIEW_HDRI_MODES = ["auto", "overcast", "golden_hour", "studio", "custom"] as const;
export type ViewHdriMode = (typeof VIEW_HDRI_MODES)[number];

export interface ViewSiteContextVisibility {
  readonly terrain?: boolean;
  readonly imagery?: boolean;
  readonly massing?: boolean;
  readonly scatter?: boolean;
}

export interface ViewAtmosphere {
  /** Named lighting preset used when `useSolarTime` is false or absent. */
  readonly lightingPreset?: ViewLightingPreset;
  /** When true, synthesize sky and sun position from site location + `localTimeHours` / `dayOfYear`. */
  readonly useSolarTime?: boolean;
  /** Local standard clock time in decimal hours, `[0, 24)`. */
  readonly localTimeHours?: number;
  /** Calendar day of year in `[1, 366]` (Jan 1 = 1, Jun 21 = 172, Dec 21 = 355). */
  readonly dayOfYear?: number;
  /** Environment image lighting source selector. */
  readonly hdriMode?: ViewHdriMode;
  /** Safe URI for a custom `.hdr` / `.exr` / `preset:*` environment when `hdriMode === "custom"`. */
  readonly hdriUri?: string | null;
  /** Environment image intensity multiplier in `[0, 3]`. */
  readonly hdriIntensity?: number;
  /** Horizontal rotation of the environment map in degrees (`[-360, 360]`). */
  readonly hdriRotationDeg?: number;
  /** Render the active environment map directly as the viewport backdrop. */
  readonly hdriAsBackground?: boolean;
  /** Additive tone-mapping exposure offset in `[-4, 4]`. */
  readonly exposureOffset?: number;
  /** Master emitter brightness multiplier in `[0, 2]`. */
  readonly emitterDimmer?: number;
  /** Optional Kelvin color temperature override for emitters (`[1800, 12000]`), or `null` for native tint. */
  readonly emitterColorTempK?: number | null;
  /** Enable primary interior spot shadows within GPU sampler budgets. */
  readonly interiorSpotShadows?: boolean;
  /** Per-layer visibility overrides for 3D site context. */
  readonly siteContext?: ViewSiteContextVisibility;
}

/** Peers that store and apply `ViewProps.atmosphere`. */
export const VIEW_ATMOSPHERE_FEATURE = "views:atmosphere";

const SAFE_HDRI_URI_PATTERN = /^(?:https:\/\/|\/|preset:[a-z0-9_-]+$)/i;

export const viewSiteContextVisibilitySchema = z
  .object({
    terrain: z.boolean().optional(),
    imagery: z.boolean().optional(),
    massing: z.boolean().optional(),
    scatter: z.boolean().optional(),
  })
  .strict();

export const viewAtmosphereSchema: z.ZodType<ViewAtmosphere> = z
  .object({
    lightingPreset: z.enum(VIEW_LIGHTING_PRESETS).optional(),
    useSolarTime: z.boolean().optional(),
    localTimeHours: z.number().finite().min(0).lt(24).optional(),
    dayOfYear: z.number().int().min(1).max(366).optional(),
    hdriMode: z.enum(VIEW_HDRI_MODES).optional(),
    hdriUri: z
      .string()
      .trim()
      .min(1)
      .max(2048)
      .refine((u) => SAFE_HDRI_URI_PATTERN.test(u), "hdriUri must use https://, a site-relative / path, or preset:<id>")
      .nullable()
      .optional(),
    hdriIntensity: z.number().finite().min(0).max(3).optional(),
    hdriRotationDeg: z.number().finite().min(-360).max(360).optional(),
    hdriAsBackground: z.boolean().optional(),
    exposureOffset: z.number().finite().min(-4).max(4).optional(),
    emitterDimmer: z.number().finite().min(0).max(2).optional(),
    emitterColorTempK: z.number().finite().min(1800).max(12000).nullable().optional(),
    interiorSpotShadows: z.boolean().optional(),
    siteContext: viewSiteContextVisibilitySchema.optional(),
  })
  .strict();

/** Merge an existing `ViewAtmosphere` with a partial update, preserving nested `siteContext` keys. */
export function mergeViewAtmosphere(
  base: ViewAtmosphere | undefined,
  patch: ViewAtmosphere | undefined,
): ViewAtmosphere | undefined {
  if (!base && !patch) return undefined;
  if (!patch) return base;
  if (!base) return patch;
  const siteContext =
    base.siteContext || patch.siteContext
      ? { ...(base.siteContext ?? {}), ...(patch.siteContext ?? {}) }
      : undefined;
  return {
    ...base,
    ...patch,
    ...(siteContext ? { siteContext } : {}),
  };
}

/** Shared scene colours and light levels for a saved preset. Azimuth is
 * 0° east, 90° south. Emitters and shadow maps belong to the viewer. */
export const VIEW_LIGHT_ENVIRONMENTS = {
  morning: {
    backgroundHex: 0xe7eff8, envIntensity: 0.64, hemiSkyHex: 0xf2f6fd, hemiGroundHex: 0x86909c, hemiIntensity: 0.8,
    sunAzimuthDeg: 55, sunElevationDeg: 28, sunColorHex: 0xffebd0, sunIntensity: 2.15, exposure: 1.05,
  },
  noon: {
    backgroundHex: 0xeef1f5, envIntensity: 0.65, hemiSkyHex: 0xf6f8fc, hemiGroundHex: 0x7d8794, hemiIntensity: 0.85,
    sunAzimuthDeg: 135, sunElevationDeg: 62, sunColorHex: 0xfff6ea, sunIntensity: 2.2, exposure: 1.05,
  },
  afternoon: {
    backgroundHex: 0xf0e7dc, envIntensity: 0.58, hemiSkyHex: 0xfbe8d3, hemiGroundHex: 0x7c6d63, hemiIntensity: 0.72,
    sunAzimuthDeg: 235, sunElevationDeg: 24, sunColorHex: 0xffcfa1, sunIntensity: 2.25, exposure: 1.06,
  },
  evening: {
    backgroundHex: 0x22314a, envIntensity: 0.36, hemiSkyHex: 0x6b86b0, hemiGroundHex: 0x2b3342, hemiIntensity: 0.48,
    sunAzimuthDeg: 268, sunElevationDeg: 10, sunColorHex: 0xffa86b, sunIntensity: 0.72, exposure: 1.02,
  },
  night: {
    backgroundHex: 0x101929, envIntensity: 0.28, hemiSkyHex: 0x4c6896, hemiGroundHex: 0x2a3342, hemiIntensity: 0.42,
    sunAzimuthDeg: 210, sunElevationDeg: 48, sunColorHex: 0x9ebae8, sunIntensity: 0.48, exposure: 1.04,
  },
  night_blackout: {
    backgroundHex: 0x070c16, envIntensity: 0.08, hemiSkyHex: 0x1b2840, hemiGroundHex: 0x090d14, hemiIntensity: 0.1,
    sunAzimuthDeg: 210, sunElevationDeg: 48, sunColorHex: 0x6982ad, sunIntensity: 0.14, exposure: 1.05,
  },
} as const;

/** Apply the same saved preset aliases, clock defaults and explicit time
 * override in both the browser and a headless render of that view. */
export function resolveViewLighting(atmosphere?: ViewAtmosphere) {
  const preset = atmosphere?.lightingPreset ?? "noon";
  return {
    preset: preset === "dusk" ? "evening" : preset === "overcast" ? "noon" : preset,
    overcastHdri: preset === "overcast",
    useSolarTime: atmosphere?.useSolarTime ?? (atmosphere?.localTimeHours !== undefined || atmosphere?.dayOfYear !== undefined),
    localTimeHours: atmosphere?.localTimeHours ?? 14,
    dayOfYear: atmosphere?.dayOfYear ?? 172,
  } as const;
}

/** Round the whole clock before splitting hours and minutes, including midnight. */
export function solarClockLabel(localTimeHours: number): string {
  const wrapped = ((Number.isFinite(localTimeHours) ? localTimeHours : 12) % 24 + 24) % 24;
  const totalMinutes = Math.round(wrapped * 60) % (24 * 60);
  const hh = String(Math.floor(totalMinutes / 60)).padStart(2, "0");
  const mm = String(totalMinutes % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}
