import { z } from "zod";
import { viewAtmosphereSchema, type ViewAtmosphere } from "./view-atmosphere";

/** Supported still image export formats. */
export const STILL_RENDER_FORMATS = ["png", "jpeg", "webp", "exr"] as const;
export type StillRenderFormat = (typeof STILL_RENDER_FORMATS)[number];

/** Named resolution presets for high-resolution still and flythrough rendering. */
export const STILL_RESOLUTION_PRESETS = {
  hd_1080p: { width: 1920, height: 1080, label: "Full HD (1920×1080)" },
  qhd_1440p: { width: 2560, height: 1440, label: "QHD (2560×1440)" },
  uhd_4k: { width: 3840, height: 2160, label: "4K UHD (3840×2160)" },
  square_2k: { width: 2048, height: 2048, label: "Square 2K (2048×2048)" },
} as const;

export type StillResolutionPreset = keyof typeof STILL_RESOLUTION_PRESETS;

/** Supported rendering backend ids for still capture. */
export const STILL_RENDER_BACKENDS = ["viewer.realistic", "viewer.studio", "viewer.pathtracer"] as const;
export type StillRenderBackendId = (typeof STILL_RENDER_BACKENDS)[number];

/** Camera interpolation easing curve between adjacent keyframes. */
export const CAMERA_PATH_EASINGS = ["linear", "smoothstep", "ease_in_out"] as const;
export type CameraPathEasing = (typeof CAMERA_PATH_EASINGS)[number];

const point3MmSchema = z
  .object({
    x: z.number().finite(),
    y: z.number().finite(),
    z: z.number().finite(),
  })
  .strict();

export type Point3MmTuple = {
  readonly x: number;
  readonly y: number;
  readonly z: number;
};

/** Single timestamped camera keyframe in model millimetres (Z-up). */
export const cameraKeyframeSchema = z
  .object({
    /** Timestamp in seconds from start of path (`>= 0`). */
    timeSec: z.number().finite().min(0),
    /** Camera eye position in millimetres (model Z-up). */
    eyeMm: point3MmSchema,
    /** Camera look-at target position in millimetres (model Z-up). */
    targetMm: point3MmSchema,
    /** Vertical perspective field-of-view in degrees (15–110). */
    fovDeg: z.number().finite().min(15).max(110).default(45),
    /** Optional easing applied across the segment starting at this keyframe. */
    easing: z.enum(CAMERA_PATH_EASINGS).optional(),
    /** Optional label shown in the flythrough editor timeline. */
    label: z.string().trim().max(120).optional(),
    /** Optional atmosphere snapshot (e.g. solar time sweep across a flythrough). */
    atmosphere: viewAtmosphereSchema.optional(),
  })
  .strict();

export type CameraKeyframe = z.infer<typeof cameraKeyframeSchema>;

/** Deterministic multi-keyframe camera flythrough specification. */
export const cameraPathSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    name: z.string().trim().min(1).max(160),
    /** Frame rate for playback and video/frame export (10–60 fps). */
    fps: z.number().int().min(10).max(60).default(30),
    /** Loop seamlessly from final keyframe back to initial keyframe. */
    loop: z.boolean().default(false),
    /** Ordered list of at least 2 keyframes with non-decreasing `timeSec`. */
    keyframes: z.array(cameraKeyframeSchema).min(2).max(120),
  })
  .strict()
  .superRefine((path, ctx) => {
    for (let i = 1; i < path.keyframes.length; i += 1) {
      if (path.keyframes[i]!.timeSec < path.keyframes[i - 1]!.timeSec) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["keyframes", i, "timeSec"],
          message: "Keyframe timestamps must be non-decreasing.",
        });
      }
    }
    const last = path.keyframes[path.keyframes.length - 1]!;
    const first = path.keyframes[0]!;
    if (last.timeSec <= first.timeSec) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["keyframes"],
        message: "CameraPath total duration must be greater than 0 seconds.",
      });
    }
  });

export type CameraPath = z.infer<typeof cameraPathSchema>;

/** Canonical specification for a deterministic high-resolution still render. */
export const stillRenderSpecSchema = z
  .object({
    /** Optional saved 3D view id to load camera and atmosphere from. */
    viewId: z.string().trim().min(1).max(120).optional(),
    /** Output width in pixels (64–8192). */
    width: z.number().int().min(64).max(8192).default(1920),
    /** Output height in pixels (64–8192). */
    height: z.number().int().min(64).max(8192).default(1080),
    /** Encoded image format (`exr` exports linear 16-bit HDR). */
    format: z.enum(STILL_RENDER_FORMATS).default("png"),
    /** Progressive sample count (1 = realtime single frame; 16–256 = progressive studio/path-traced). */
    samples: z.number().int().min(1).max(256).default(32),
    /** Rendering backend id to use for the capture. */
    backendId: z.enum(STILL_RENDER_BACKENDS).default("viewer.pathtracer"),
    /** JPEG/WebP compression quality (0.1–1.0). */
    quality: z.number().finite().min(0.1).max(1.0).default(0.92),
    /** Optional explicit camera override in millimetres. */
    eyeMm: point3MmSchema.optional(),
    targetMm: point3MmSchema.optional(),
    fovDeg: z.number().finite().min(15).max(110).optional(),
    /** Optional atmosphere override merged on top of the active/saved view atmosphere. */
    atmosphere: viewAtmosphereSchema.optional(),
    /** Suggested output filename without directory path. */
    filename: z.string().trim().min(1).max(180).optional(),
  })
  .strict();

export type StillRenderSpec = z.infer<typeof stillRenderSpecSchema>;

/** Evaluated camera + atmosphere sample at timestamp `timeSec` along a `CameraPath`. */
export interface SampledCameraPose {
  readonly timeSec: number;
  readonly eyeMm: Point3MmTuple;
  readonly targetMm: Point3MmTuple;
  readonly fovDeg: number;
  readonly atmosphere?: ViewAtmosphere;
}

/** Match the perspective view's vertical span at the target plane, in millimetres. */
export function cameraPoseHeightMm(pose: Pick<SampledCameraPose, "eyeMm" | "targetMm" | "fovDeg">): number {
  const { eyeMm: eye, targetMm: target, fovDeg } = pose;
  const distance = Math.hypot(target.x - eye.x, target.y - eye.y, target.z - eye.z);
  return 2 * distance * Math.tan(fovDeg * Math.PI / 360);
}

/** Total duration of a `CameraPath` in seconds. */
export function cameraPathDurationSec(path: CameraPath): number {
  if (path.keyframes.length < 2) return 0;
  return Math.max(0, path.keyframes[path.keyframes.length - 1]!.timeSec - path.keyframes[0]!.timeSec);
}

function applyEasing(u: number, easing: CameraPathEasing | undefined): number {
  const t = Math.max(0, Math.min(1, u));
  if (easing === "smoothstep") return t * t * (3 - 2 * t);
  if (easing === "ease_in_out") return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  return t;
}

function catmullRom1D(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

function catmullRomPoint(
  p0: Point3MmTuple,
  p1: Point3MmTuple,
  p2: Point3MmTuple,
  p3: Point3MmTuple,
  t: number,
): Point3MmTuple {
  return {
    x: catmullRom1D(p0.x, p1.x, p2.x, p3.x, t),
    y: catmullRom1D(p0.y, p1.y, p2.y, p3.y, t),
    z: catmullRom1D(p0.z, p1.z, p2.z, p3.z, t),
  };
}

function lerpNumber(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpField<T extends number | null | undefined>(
  a: T,
  b: T,
  t: number,
  round = false,
): number | T {
  if (typeof a === "number" && typeof b === "number") {
    const value = lerpNumber(a, b, t);
    return round ? Math.round(value) : value;
  }
  return a;
}

function interpolateAtmosphere(
  a: ViewAtmosphere | undefined,
  b: ViewAtmosphere | undefined,
  t: number,
): ViewAtmosphere | undefined {
  if (!a && !b) return undefined;
  if (!a) return b;
  if (!b) return a;
  if (t <= 0) return a;
  if (t >= 1) return b;
  // Hold flags, presets, URIs, and siteContext on key `a` until arriving at key `b` (t === 1).
  const base = a;
  const localTimeHours = lerpField(a.localTimeHours, b.localTimeHours, t);
  const dayOfYear = lerpField(a.dayOfYear, b.dayOfYear, t, true);
  const hdriIntensity = lerpField(a.hdriIntensity, b.hdriIntensity, t);
  const hdriRotationDeg = lerpField(a.hdriRotationDeg, b.hdriRotationDeg, t);
  const exposureOffset = lerpField(a.exposureOffset, b.exposureOffset, t);
  const emitterDimmer = lerpField(a.emitterDimmer, b.emitterDimmer, t);
  const emitterColorTempK = lerpField(a.emitterColorTempK, b.emitterColorTempK, t, true);
  return {
    ...base,
    ...(localTimeHours !== undefined ? { localTimeHours } : {}),
    ...(dayOfYear !== undefined ? { dayOfYear } : {}),
    ...(hdriIntensity !== undefined ? { hdriIntensity } : {}),
    ...(hdriRotationDeg !== undefined ? { hdriRotationDeg } : {}),
    ...(exposureOffset !== undefined ? { exposureOffset } : {}),
    ...(emitterDimmer !== undefined ? { emitterDimmer } : {}),
    ...(emitterColorTempK !== undefined ? { emitterColorTempK } : {}),
  };
}

/**
 * Deterministically evaluate a smooth Catmull-Rom camera pose (eye, target, FOV,
 * and optional atmosphere with lerped numeric fields and key-switched flags/presets)
 * at `timeSec`.
 */
export function sampleCameraPath(path: CameraPath, timeSec: number): SampledCameraPose {
  const kfs = path.keyframes;
  const first = kfs[0]!;
  const last = kfs[kfs.length - 1]!;
  const startT = first.timeSec;
  const duration = Math.max(0, last.timeSec - startT);

  if (duration <= 0) {
    return {
      timeSec: startT,
      eyeMm: first.eyeMm,
      targetMm: first.targetMm,
      fovDeg: first.fovDeg,
      ...(first.atmosphere ? { atmosphere: first.atmosphere } : {}),
    };
  }

  let clamped = timeSec;
  if (path.loop) {
    const rel = (((timeSec - startT) % duration) + duration) % duration;
    clamped = startT + rel;
  } else {
    clamped = Math.max(startT, Math.min(last.timeSec, timeSec));
  }

  let seg = 0;
  for (let i = 0; i < kfs.length - 1; i += 1) {
    if (clamped >= kfs[i]!.timeSec && clamped <= kfs[i + 1]!.timeSec) {
      seg = i;
      break;
    }
  }

  const k1 = kfs[seg]!;
  const k2 = kfs[Math.min(kfs.length - 1, seg + 1)]!;
  const span = k2.timeSec - k1.timeSec;
  const rawU = span > 1e-6 ? (clamped - k1.timeSec) / span : 0;
  const u = applyEasing(rawU, k1.easing);

  const n = kfs.length;
  const idx0 = path.loop ? (seg - 1 + n) % n : Math.max(0, seg - 1);
  const idx3 = path.loop ? (seg + 2) % n : Math.min(n - 1, seg + 2);
  const k0 = kfs[idx0]!;
  const k3 = kfs[idx3]!;

  const eyeMm = catmullRomPoint(k0.eyeMm, k1.eyeMm, k2.eyeMm, k3.eyeMm, u);
  const targetMm = catmullRomPoint(k0.targetMm, k1.targetMm, k2.targetMm, k3.targetMm, u);
  const fovDeg = lerpNumber(k1.fovDeg, k2.fovDeg, u);
  const atmosphere = interpolateAtmosphere(k1.atmosphere, k2.atmosphere, u);

  return {
    timeSec: clamped,
    eyeMm,
    targetMm,
    fovDeg,
    ...(atmosphere ? { atmosphere } : {}),
  };
}

/** Minimal saved-3D-view input accepted by `cameraPathFromViews`. */
export interface CameraPathViewInput {
  readonly id: string;
  readonly name: string;
  readonly camera?: {
    readonly eye: Point3MmTuple;
    readonly target: Point3MmTuple;
    readonly fovDeg?: number;
  };
  readonly atmosphere?: ViewAtmosphere;
}

/** Build a smooth Catmull-Rom `CameraPath` directly from 2+ saved 3D views (preserving saved atmospheres). */
export function cameraPathFromViews(
  views: readonly CameraPathViewInput[],
  opts?: {
    readonly id?: string;
    readonly name?: string;
    readonly secondsPerSegment?: number;
    readonly fps?: number;
    readonly loop?: boolean;
  },
): CameraPath | null {
  const valid = views.filter((v) => v.camera !== undefined);
  if (valid.length < 2) return null;
  const stepSec = Math.max(0.25, opts?.secondsPerSegment ?? 4);
  const fps = Math.min(60, Math.max(10, Math.round(opts?.fps ?? 30)));
  const keyframes: CameraKeyframe[] = valid.map((v, idx) => ({
    timeSec: Number((idx * stepSec).toFixed(3)),
    eyeMm: v.camera!.eye,
    targetMm: v.camera!.target,
    fovDeg: Math.min(110, Math.max(15, v.camera!.fovDeg ?? 45)),
    easing: "ease_in_out",
    label: v.name,
    ...(v.atmosphere ? { atmosphere: v.atmosphere } : {}),
  }));
  return {
    id: opts?.id?.trim() || "camera-path-views",
    name: opts?.name?.trim() || "Saved 3D Views Tour",
    fps,
    loop: Boolean(opts?.loop),
    keyframes,
  };
}
