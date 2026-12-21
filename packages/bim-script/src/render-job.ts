import { z } from "zod";
import { cameraPathDurationSec, cameraPathSchema, viewAtmosphereSchema, type CameraPath, type ViewAtmosphere } from "@permitzip/bim-kernel";

/**
 * A presentation render a script asks the host to make: a still or a
 * flythrough, path traced on the server from the saved revision, saved as an
 * export file (`ctx.export` with `render`). The kit (`rendering.renderStill`,
 * `rendering.renderFlythrough`) builds one; the host checks it again before it
 * renders, because nothing a script writes is trusted as written.
 *
 * The limits keep one job to a few minutes of CPU on a shared server. A job
 * over a limit is refused in words before anything is traced.
 */

/** The export targets of the two render kinds. */
export const RENDER_STILL_TARGET = "still";
export const RENDER_FLYTHROUGH_TARGET = "flythrough";

/** Pixel samples one 1920 × 1080 still at 32 samples traces: the work a still may ask for. */
const STILL_WORK = 1920 * 1080 * 32;

export const PRESENTATION_RENDER_LIMITS = {
  /** Render jobs in one script run. */
  maxJobsPerRun: 2,
  /** Indirect light bounces. */
  maxBounces: 6,
  /** Triangles in the saved model's mesh (the host checks this one). */
  maxTriangles: 3_000_000,
  /** Wall-clock seconds the host lets one job run before it stops it. */
  maxRuntimeSec: 180,
  still: { maxSide: 2560, maxPixels: 2560 * 1440, maxSamples: 256, maxWork: STILL_WORK },
  flythrough: { maxSide: 1280, maxPixels: 1280 * 720, maxSamples: 32, maxFps: 30, maxFrames: 360, maxDurationSec: 30, maxWork: 2 * STILL_WORK },
} as const;

/** The quality tier every server render is made at, and what it means. */
export const RENDER_QUALITY_TIER = "cpu_path_traced";
export const RENDER_QUALITY_NOTE =
  "Path traced on the server's CPU from the saved revision: sun and sky light, soft sun shadows, glowing (emissive) materials that draw bright and light what they face, diffuse and metallic surfaces, indirect light. A light fixture lights the scene only through an emissive material (its photometry is not traced), and there are no textures or refraction; glass lets light through untinted by refraction.";

const point3Schema = z.object({ x: z.number().finite(), y: z.number().finite(), z: z.number().finite() }).strict();
const sizeFields = {
  width: z.number().int().min(16).max(8192),
  height: z.number().int().min(16).max(8192),
  samples: z.number().int().min(1).max(4096),
  bounces: z.number().int().min(0).max(64),
};

export const renderStillJobSchema = z
  .object({
    kind: z.literal("still"),
    ...sizeFields,
    /** A camera of its own; else the view's camera (scope `view`), else a view of the whole model from the south-west. */
    camera: z
      .object({
        eyeMm: point3Schema,
        targetMm: point3Schema,
        fovDeg: z.number().finite().min(15).max(110),
        projection: z.enum(["perspective", "orthographic"]).optional(),
        orthoHeightMm: z.number().finite().positive().optional(),
      })
      .strict()
      .optional(),
    /** Light, merged over the view's own (time of day, preset, exposure). */
    atmosphere: viewAtmosphereSchema.optional(),
  })
  .strict();

export const renderFlythroughJobSchema = z
  .object({
    kind: z.literal("flythrough"),
    ...sizeFields,
    /** Frames per second of the image sequence. */
    fps: z.number().int().min(1).max(120),
    path: cameraPathSchema,
    atmosphere: viewAtmosphereSchema.optional(),
  })
  .strict();

export const presentationRenderSchema = z.discriminatedUnion("kind", [renderStillJobSchema, renderFlythroughJobSchema]);

export type RenderStillJob = z.infer<typeof renderStillJobSchema>;
export type RenderFlythroughJob = z.infer<typeof renderFlythroughJobSchema>;
/** One render job, as `ScriptExportRequest.render` carries it. */
export type PresentationRenderJob = RenderStillJob | RenderFlythroughJob;

export function renderTargetFor(job: Pick<PresentationRenderJob, "kind">): string {
  return job.kind === "still" ? RENDER_STILL_TARGET : RENDER_FLYTHROUGH_TARGET;
}

/** Frames a flythrough renders: one at the start and one every 1/fps seconds to the end of the path. */
export function flythroughFrameCount(path: CameraPath, fps: number): number {
  return Math.floor(cameraPathDurationSec(path) * fps + 1e-6) + 1;
}

/** Pixel samples a job traces (width × height × samples × frames). */
export function renderWork(job: PresentationRenderJob): number {
  const frames = job.kind === "flythrough" ? flythroughFrameCount(job.path, job.fps) : 1;
  return job.width * job.height * job.samples * frames;
}

const n = (v: number) => Math.round(v).toLocaleString("en-US");
const millions = (v: number) => `${(v / 1e6).toFixed(1)} million`;

/** Why a job is over a limit, in words, or null when it is within all of them. */
export function presentationRenderIssue(job: PresentationRenderJob): string | null {
  const L = PRESENTATION_RENDER_LIMITS;
  const lim = job.kind === "still" ? L.still : L.flythrough;
  const what = job.kind === "still" ? "A still" : "A flythrough frame";
  if (job.width > lim.maxSide || job.height > lim.maxSide || job.width * job.height > lim.maxPixels) {
    return `${what} is at most ${n(lim.maxSide)} pixels on a side and ${n(lim.maxPixels)} pixels in all; ${job.width} × ${job.height} is ${n(job.width * job.height)}. Lower width or height. Nothing was rendered.`;
  }
  if (job.samples > lim.maxSamples) {
    return `${what} takes at most ${lim.maxSamples} samples per pixel; ${job.samples} were asked. Lower samples. Nothing was rendered.`;
  }
  if (job.bounces > L.maxBounces) {
    return `A render follows light for at most ${L.maxBounces} bounces; ${job.bounces} were asked. Lower bounces. Nothing was rendered.`;
  }
  if (job.kind === "flythrough") {
    const duration = cameraPathDurationSec(job.path);
    if (duration > L.flythrough.maxDurationSec) {
      return `A flythrough renders at most ${L.flythrough.maxDurationSec} s of its camera path; this path is ${duration.toFixed(1)} s. Shorten the path. Nothing was rendered.`;
    }
    if (job.fps > L.flythrough.maxFps) {
      return `A flythrough renders at most ${L.flythrough.maxFps} frames per second; ${job.fps} were asked. Lower fps. Nothing was rendered.`;
    }
    const frames = flythroughFrameCount(job.path, job.fps);
    if (frames > L.flythrough.maxFrames) {
      return `A flythrough renders at most ${L.flythrough.maxFrames} frames; ${duration.toFixed(1)} s at ${job.fps} fps is ${frames}. Lower fps or shorten the path. Nothing was rendered.`;
    }
  }
  const work = renderWork(job);
  if (work > lim.maxWork) {
    const shape = job.kind === "still"
      ? `${job.width} × ${job.height} at ${job.samples} samples`
      : `${flythroughFrameCount(job.path, job.fps)} frames of ${job.width} × ${job.height} at ${job.samples} samples`;
    return `This render is ${shape}: ${millions(work)} pixel samples, over the ${millions(lim.maxWork)} one job may trace. Lower samples, size${job.kind === "flythrough" ? " or fps" : ""}. Nothing was rendered.`;
  }
  return null;
}

/** The light a render asks for, as a view atmosphere patch (time of day, day of year, preset, exposure). */
export interface RenderLightInput {
  readonly lighting?: ViewAtmosphere["lightingPreset"];
  /** Local clock time in hours, `[0, 24)`: sun from the site's location (`useSolarTime`). */
  readonly timeOfDay?: number;
  /** Day of year `[1, 366]` for `timeOfDay` (default the view's, else 172, June 21). */
  readonly dayOfYear?: number;
  /** Exposure in stops, `[-4, 4]` (`exposureOffset`). */
  readonly exposure?: number;
}

/** The atmosphere patch for `light`, merged over `atmosphere` (which wins nothing: explicit light fields come last). */
export function renderAtmosphere(atmosphere: ViewAtmosphere | undefined, light: RenderLightInput): ViewAtmosphere | undefined {
  const patch: Record<string, unknown> = { ...(atmosphere ?? {}) };
  if (light.lighting !== undefined) {
    patch.lightingPreset = light.lighting;
    if (light.timeOfDay === undefined) patch.useSolarTime = false;
  }
  if (light.timeOfDay !== undefined) {
    patch.useSolarTime = true;
    patch.localTimeHours = light.timeOfDay;
  }
  if (light.dayOfYear !== undefined) patch.dayOfYear = light.dayOfYear;
  if (light.exposure !== undefined) patch.exposureOffset = light.exposure;
  return Object.keys(patch).length > 0 ? (patch as ViewAtmosphere) : undefined;
}

/** The same contract at declaration, runner output and host preflight.
 * Count only render requests so an IFC or GLB in the batch costs no slot. */
export function renderExportIssue(
  request: { readonly target: string; readonly scope: { readonly kind: string }; readonly render?: PresentationRenderJob },
  previousRenders: number,
): string | null {
  const { target, scope, render } = request;
  if (!render) {
    return target === RENDER_STILL_TARGET || target === RENDER_FLYTHROUGH_TARGET
      ? `ctx.export target "${target}" is a render: make it with rendering.renderStill(ctx, ...) or rendering.renderFlythrough(ctx, ...).`
      : null;
  }
  if (target !== renderTargetFor(render)) return `ctx.export: a ${render.kind} render exports as target "${renderTargetFor(render)}", not "${target}".`;
  if (scope.kind !== "model" && scope.kind !== "view") return `ctx.export: a render's scope is { kind: "model" } or a saved 3D view ({ kind: "view", viewId }).`;
  if (previousRenders >= PRESENTATION_RENDER_LIMITS.maxJobsPerRun) {
    return `A script can ask for at most ${PRESENTATION_RENDER_LIMITS.maxJobsPerRun} renders per run. Run the script again for more.`;
  }
  return presentationRenderIssue(render);
}
