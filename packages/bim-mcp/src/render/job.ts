// SPDX-License-Identifier: Apache-2.0
import { availableParallelism } from "node:os";
import {
  mergeViewAtmosphere,
  resolveViewElement,
  sampleCameraPath,
  siteOf,
  solarPositionForSite,
  viewCamera3d,
  viewCropBox3d,
  type ModelState,
  type ViewAtmosphere,
  type ViewElement,
  VIEW_LIGHT_ENVIRONMENTS as RENDER_LIGHT_PRESETS,
  resolveViewLighting,
  solarClockLabel,
} from "@permitzip/bim-kernel";
import { extractExportScene } from "@permitzip/bim-kernel/formats";
import {
  PRESENTATION_RENDER_LIMITS,
  RENDER_QUALITY_NOTE,
  RENDER_QUALITY_TIER,
  flythroughFrameCount,
  renderExportIssue,
  presentationRenderSchema,
  type PresentationRenderJob,
  type ScriptExportRequest,
} from "@permitzip/bim-script";
import type { TraceCamera, TraceCropBox, TraceLighting, TraceMesh } from "./path-tracer";
import { solidEngineFor } from "./solid-engine";
import { startRenderThread } from "./thread";
import type { RenderFrameSpec, RenderJobAnswer, RenderJobData, RenderJobProgress } from "./worker";
import { RenderJobError, ranPastWords } from "./words";

export { RenderJobError } from "./words";

/**
 * A presentation render job (`rendering.renderStill` / `renderFlythrough`):
 * the host resolves the camera and light from the saved revision, takes the
 * same triangle mesh the GLB export writes, and path traces it in a worker
 * thread with its own heap limit and a wall-clock limit. The model never
 * enters the thread: only triangles, cameras and light do. A job over a
 * limit is refused in words before anything is traced, and a job that runs
 * past its time is stopped with nothing saved.
 */

export interface PresentationRenderOptions {
  /** Threads one job uses (default: up to 4, leaving one core free). */
  readonly threads?: number;
  /** Wall-clock limit, ms (default and most `PRESENTATION_RENDER_LIMITS.maxRuntimeSec`): the time a refusal names. */
  readonly timeoutMs?: number;
  /**
   * When the job must be over (epoch ms), if sooner than `timeoutMs` from the
   * trace's start: a render machine passes the time its client still has left.
   */
  readonly deadlineAt?: number;
  /** Triangles a job traces at most; a host may lower `PRESENTATION_RENDER_LIMITS.maxTriangles`, never raise it. */
  readonly maxTriangles?: number;
  /** How far the trace is, 0 to 1: once as it starts, then as it goes (a few times a second) and at the end. */
  readonly onProgress?: (fraction: number) => void;
  /** Stops the trace (its threads end, nothing is returned): the abort reason's words, if it is a `RenderJobError`. */
  readonly signal?: AbortSignal;
  /** Loads the solid geometry engine before the scene is taken (default: the open engine, once per process). */
  readonly solidEngine?: () => Promise<void>;
}

/**
 * Something that makes a render from a saved revision: `renderPresentation`
 * on this machine, or a client of a render machine (`service.ts`) that
 * returns the same artifact. Hosts pick one; scripts never see which.
 */
export type PresentationRenderer = (model: ModelState, request: ScriptExportRequest, options?: PresentationRenderOptions) => Promise<PresentationRenderArtifact>;

export interface PresentationRenderArtifact {
  readonly bytes: Uint8Array;
  readonly mime: "image/png" | "application/zip";
  readonly extension: ".png" | ".zip";
  readonly summary: string;
  readonly warnings: readonly string[];
  readonly counts: Readonly<Record<string, number>>;
  readonly metadata: Readonly<Record<string, unknown>>;
}

type Rgb = readonly [number, number, number];

type LightPresetId = keyof typeof RENDER_LIGHT_PRESETS;
type LightPreset = (typeof RENDER_LIGHT_PRESETS)[LightPresetId];

/** Daylight blue the sky's zenith leans to; the viewer's sky shader does the same. */
const ZENITH_BLUE: Rgb = [0.18, 0.32, 0.72];
/** The sun's angular radius (0.265°): soft shadow edges of the real width. */
const SUN_ANGULAR_RADIUS = 0.00463;

function srgbChannel(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function hexLinear(hex: number): Rgb {
  return [srgbChannel(((hex >> 16) & 255) / 255), srgbChannel(((hex >> 8) & 255) / 255), srgbChannel((hex & 255) / 255)];
}
const scale = (c: Rgb, k: number): Rgb => [c[0] * k, c[1] * k, c[2] * k];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Scene azimuth (0° east, 90° south) and elevation to a model direction (+X east, +Y north, +Z up). */
function sceneSunDirection(azimuthDeg: number, elevationDeg: number): Rgb {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  return [Math.cos(az) * Math.cos(el), -Math.sin(az) * Math.cos(el), Math.sin(el)];
}

function skyFrom(p: LightPreset, day: boolean): Pick<TraceLighting, "skyZenith" | "skyHorizon" | "ground"> {
  const k = p.hemiIntensity / Math.PI + p.envIntensity;
  const sky = hexLinear(p.hemiSkyHex);
  return {
    skyZenith: scale(day ? mix(sky, ZENITH_BLUE, 0.55) : sky, k),
    skyHorizon: scale(hexLinear(p.backgroundHex), k),
    ground: scale(hexLinear(p.hemiGroundHex), k * 0.6),
  };
}

function presetLighting(id: LightPresetId, exposureStops: number, overcast = false): TraceLighting {
  const p = RENDER_LIGHT_PRESETS[id];
  const day = id === "morning" || id === "noon" || id === "afternoon";
  const sky = skyFrom(p, day && !overcast);
  return {
    sunDirection: sceneSunDirection(p.sunAzimuthDeg, p.sunElevationDeg),
    sunIrradiance: scale(hexLinear(p.sunColorHex), p.sunIntensity * (overcast ? 0.12 : 1)),
    sunAngularRadius: SUN_ANGULAR_RADIUS,
    ...(overcast
      ? { skyZenith: scale([0.8, 0.82, 0.85], 1.25), skyHorizon: scale([0.85, 0.86, 0.88], 1.25), ground: sky.ground }
      : sky),
    exposure: p.exposure * Math.pow(2, exposureStops),
  };
}

/** The light an atmosphere asks for: the site's sun at a clock time, else a named preset (default noon). */
export function renderLighting(model: ModelState, atmosphere: ViewAtmosphere | undefined): { readonly lighting: TraceLighting; readonly words: string } {
  const stops = atmosphere?.exposureOffset ?? 0;
  const exposureWords = stops ? `, exposure ${stops > 0 ? "+" : ""}${stops} stops` : "";
  const { preset: id, overcastHdri: overcast, useSolarTime, localTimeHours: hours, dayOfYear } = resolveViewLighting(atmosphere);
  if (useSolarTime) {
    const sun = solarPositionForSite(siteOf(model), { localTimeHours: hours, dayOfYear });
    const alt = sun.altitudeDeg;
    const clock = solarClockLabel(hours);
    const words = `sun at ${clock} on day ${dayOfYear} from the site's location (altitude ${alt.toFixed(1)}°)${exposureWords}`;
    if (alt <= 0) {
      // Night: the night sky, with the viewer's moonlight key raised above the horizon.
      const night = presetLighting("night", stops);
      const az = (sun.azimuthModelDeg * Math.PI) / 180;
      const el = (Math.max(18, Math.min(55, 18 - alt)) * Math.PI) / 180;
      return { lighting: { ...night, sunDirection: [Math.sin(az) * Math.cos(el), Math.cos(az) * Math.cos(el), Math.sin(el)] }, words };
    }
    const noon = RENDER_LIGHT_PRESETS.noon;
    const late = RENDER_LIGHT_PRESETS.afternoon;
    const evening = RENDER_LIGHT_PRESETS.evening;
    const high = smoothstep(10, 45, alt);
    const low = smoothstep(0, 10, alt);
    const sunColor = mix(hexLinear(evening.sunColorHex), mix(hexLinear(late.sunColorHex), hexLinear(noon.sunColorHex), high), low);
    const intensity = (evening.sunIntensity + (noon.sunIntensity - evening.sunIntensity) * low) * (0.85 + 0.15 * high);
    const daySky = skyFrom(noon, true);
    const duskSky = skyFrom(evening, false);
    const lateSky = skyFrom(late, true);
    const blendSky = (k: "skyZenith" | "skyHorizon" | "ground") => mix(duskSky[k], mix(lateSky[k], daySky[k], high), low);
    return {
      lighting: {
        sunDirection: [sun.directionModel[0], sun.directionModel[1], sun.directionModel[2]],
        sunIrradiance: scale(sunColor, intensity),
        sunAngularRadius: SUN_ANGULAR_RADIUS,
        skyZenith: blendSky("skyZenith"),
        skyHorizon: blendSky("skyHorizon"),
        ground: blendSky("ground"),
        exposure: noon.exposure * Math.pow(2, stops),
      },
      words,
    };
  }
  const named = overcast ? "overcast" : atmosphere?.lightingPreset === "dusk" ? "dusk" : id.replace(/_/g, " ");
  return { lighting: presetLighting(id, stops, overcast), words: `${named} light preset${exposureWords}` };
}

/** The saved 3D view a render frames, or a refusal in words. */
function renderViewOf(model: ModelState, request: ScriptExportRequest): ViewElement | null {
  if (request.scope.kind !== "view") return null;
  const view = model.elements[request.scope.viewId];
  if (!view || view.kind !== "view" || view.deleted || view.viewType !== "three_d") {
    throw new RenderJobError(`"${request.scope.viewId}" isn't a saved 3D view in revision ${model.revision}. Save the view, then render again. Nothing was rendered.`);
  }
  return resolveViewElement(model.elements, view);
}

function cropOf(model: ModelState, view: ViewElement | null): TraceCropBox | undefined {
  const box = view ? viewCropBox3d(model, view) : null;
  return box ? { center: [box.center.x, box.center.y, box.center.z], halfSize: [box.halfSize.x, box.halfSize.y, box.halfSize.z], rotationDeg: box.rotationDeg } : undefined;
}

/** A camera for the whole model from the south-west, 30° up, framing its bounding sphere. */
function overviewCamera(bounds: { readonly min: readonly number[]; readonly max: readonly number[] }, aspect: number): TraceCamera {
  const c = [0, 1, 2].map((i) => (bounds.min[i]! + bounds.max[i]!) / 2) as [number, number, number];
  const r = Math.max(1000, Math.hypot(bounds.max[0]! - bounds.min[0]!, bounds.max[1]! - bounds.min[1]!, bounds.max[2]! - bounds.min[2]!) / 2);
  const fovDeg = 45;
  const half = (fovDeg * Math.PI) / 360;
  const fit = Math.min(half, Math.atan(Math.tan(half) * aspect));
  const d = (r / Math.sin(fit)) * 1.02;
  const el = (30 * Math.PI) / 180;
  const dir = [-Math.cos(el) * Math.SQRT1_2, -Math.cos(el) * Math.SQRT1_2, Math.sin(el)];
  return { eye: [c[0] + dir[0]! * d, c[1] + dir[1]! * d, c[2] + dir[2]! * d], target: c, fovDeg, projection: "perspective", orthoHeightMm: 2 * r };
}

function stillCamera(model: ModelState, job: Extract<PresentationRenderJob, { kind: "still" }>, view: ViewElement | null, bounds: { readonly min: readonly number[]; readonly max: readonly number[] }): TraceCamera {
  const crop = cropOf(model, view);
  const viewCam = view ? viewCamera3d(model, view) : null;
  const viewProjection = view?.props?.projection === "orthographic" ? "orthographic" : "perspective";
  if (job.camera) {
    const e = job.camera.eyeMm, t = job.camera.targetMm;
    const projection = job.camera.projection ?? (view ? viewProjection : "perspective");
    const orthoHeightMm = job.camera.orthoHeightMm ?? viewCam?.orthoHeightMm ?? 2 * Math.hypot(t.x - e.x, t.y - e.y, t.z - e.z) * Math.tan((job.camera.fovDeg * Math.PI) / 360);
    return { eye: [e.x, e.y, e.z], target: [t.x, t.y, t.z], fovDeg: job.camera.fovDeg, projection, orthoHeightMm, ...(crop ? { cropBox: crop } : {}) };
  }
  if (view) {
    if (!viewCam) throw new RenderJobError(`3D view "${view.name}" has no camera or 3D box yet. Open it once in 3D, or give the render an eye and target. Nothing was rendered.`);
    return { eye: [viewCam.eye.x, viewCam.eye.y, viewCam.eye.z], target: [viewCam.target.x, viewCam.target.y, viewCam.target.z], fovDeg: viewCam.fovDeg, projection: viewProjection, orthoHeightMm: viewCam.orthoHeightMm, ...(crop ? { cropBox: crop } : {}) };
  }
  return overviewCamera(bounds, job.width / job.height);
}

/** The saved model's triangles as the trace mesh, on shared memory when threads share it. */
function traceMeshOf(model: ModelState, view: ViewElement | null, shared: boolean, maxTriangles: number): { readonly mesh: TraceMesh; readonly bounds: { readonly min: readonly number[]; readonly max: readonly number[] } | null; readonly warnings: readonly string[]; readonly skippedNoGeometry: number; readonly glowingTriangles: number } {
  // Each part's own surface materials (a light's glowing lens apart from its housing), as the GLB export and the 3D viewer read them.
  const scene = extractExportScene(model, view ? { kind: "view", viewId: view.id } : { kind: "model" }, { detail: "fine", separatePartMaterials: true });
  if (scene.triangleCount > maxTriangles) {
    throw new RenderJobError(`The saved model is ${scene.triangleCount.toLocaleString("en-US")} triangles; a render job traces at most ${maxTriangles.toLocaleString("en-US")}. Cropping the picture does not lower the triangle count. Nothing was rendered.`);
  }
  const f32 = (n: number) => (shared ? new Float32Array(new SharedArrayBuffer(n * 4)) : new Float32Array(n));
  const vertexCount = scene.nodes.reduce((n, node) => n + node.positions.length / 3, 0);
  const positions = f32(vertexCount * 3);
  const normals = f32(vertexCount * 3);
  const indices = shared ? new Uint32Array(new SharedArrayBuffer(scene.triangleCount * 12)) : new Uint32Array(scene.triangleCount * 3);
  const triMaterials = shared ? new Uint16Array(new SharedArrayBuffer(Math.max(2, scene.triangleCount * 2))) : new Uint16Array(scene.triangleCount);
  let v = 0;
  let t = 0;
  for (const node of scene.nodes) {
    positions.set(node.positions, v * 3);
    normals.set(node.normals, v * 3);
    for (let i = 0; i < node.indices.length; i += 1) indices[t * 3 + i] = node.indices[i]! + v;
    const tris = node.indices.length / 3;
    triMaterials.fill(node.materialIndex, t, t + tris);
    // Surfaces of one element with their own finishes (a light's lens and its housing).
    for (const group of node.materialGroups ?? []) triMaterials.fill(group.materialIndex, t + group.indexStart / 3, t + (group.indexStart + group.indexCount) / 3);
    v += node.positions.length / 3;
    t += tris;
  }
  const materials = f32(Math.max(1, scene.materials.length) * 6);
  scene.materials.forEach((m, i) => {
    materials.set([m.baseColorFactor[0], m.baseColorFactor[1], m.baseColorFactor[2], m.alphaMode === "BLEND" ? m.baseColorFactor[3] : 1, m.metallicFactor, m.roughnessFactor], i * 6);
  });
  // A glowing material's radiance: the emissive colour times its intensity, as the 3D viewer draws it (and the GLB export carries it).
  const glowing = scene.materials.map((m) => (m.emissiveFactor ? scale(m.emissiveFactor, m.emissiveStrength ?? 1) : null));
  let emission: Float32Array | undefined;
  let glowingTriangles = 0;
  if (glowing.some((g) => g !== null)) {
    emission = f32(Math.max(1, scene.materials.length) * 3);
    glowing.forEach((g, i) => {
      if (g) emission!.set(g, i * 3);
    });
    for (let i = 0; i < triMaterials.length && i < scene.triangleCount; i += 1) if (glowing[triMaterials[i]!]) glowingTriangles += 1;
  }
  return {
    mesh: { positions, normals, indices, triMaterials, materials, ...(emission && glowingTriangles > 0 ? { emission } : {}) },
    bounds: scene.boundsMm,
    warnings: scene.warnings,
    skippedNoGeometry: scene.skipped.noGeometry + scene.skipped.noProvider,
    glowingTriangles,
  };
}

const round = (v: number) => Math.round(v * 10) / 10;

/** Below this mean luma (of 255) a picture reads as black. */
const DARK_LUMA = 12;
const DARK_WORDS = "The picture is nearly black. At evening or night, or in a view with no sky, only glowing (emissive) materials light the scene, and too few are in view. Render it in daylight (lighting: \"noon\" or a daytime timeOfDay), give the lights an emissive material (rendering.materials(ctx, { emissive: true }) lists them), or raise exposure.";

/** Under this share of the processor time its threads asked, a render says the server was busy or throttled. */
const CPU_STARVED_SHARE = 0.5;
/** Only a render that traced at least this long (ms) says so: a short one's share is mostly start-up. */
const CPU_STARVED_MIN_MS = 5_000;

/** Words for a render that got `share` (0 to 1) of the processor time its threads asked, or "" when it got enough. */
export function cpuStarvedWords(share: number, threads: number): string {
  if (!(share >= 0) || share >= CPU_STARVED_SHARE) return "";
  const percent = Math.max(1, Math.round(share * 100));
  return `The server gave this render ${percent}% of the processor time its ${threads} thread${threads === 1 ? "" : "s"} asked: the machine was busy with other work or its CPU is throttled, so the render ran about ${Math.max(2, Math.round(1 / Math.max(share, 0.01)))} times slower than this server can trace. The picture and its settings are not the cause. Render again when the server is less busy, or render smaller.`;
}

function defaultThreads(): number {
  return Math.max(1, Math.min(4, availableParallelism() - 1));
}

/** Words for a trace stopped by its caller's signal. */
function stoppedError(signal: AbortSignal): RenderJobError {
  return signal.reason instanceof RenderJobError ? signal.reason : new RenderJobError("The render was stopped before it finished. Nothing was saved.");
}

/** Run the job's thread, stopping it at its limit (`timeoutMs`, or sooner at `deadlineAt`) or when `signal` aborts. */
function runThread(data: RenderJobData, limit: { readonly timeoutMs: number; readonly deadlineAt?: number }, onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<Extract<RenderJobAnswer, { ok: true }>> {
  const { timeoutMs } = limit;
  const ranPast = (starved: string) => new RenderJobError(`${ranPastWords(timeoutMs, data.frames.length > 1)}${starved ? ` ${starved}` : ""}`);
  if (signal?.aborted) return Promise.reject(stoppedError(signal));
  // A caller that already spent part of the limit (waiting for a render machine) passes when it ends.
  const waitMs = Math.min(timeoutMs, limit.deadlineAt === undefined ? Infinity : limit.deadlineAt - Date.now());
  if (!(waitMs > 0)) return Promise.reject(ranPast(""));
  return new Promise((resolve, reject) => {
    const worker = startRenderThread(data, { resourceLimits: { maxOldGenerationSizeMb: 512 } });
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      fn();
      void worker.terminate();
    };
    // The job thread's own processor time against the wall clock, as its last progress said.
    let lastCpu: { readonly cpuMs: number; readonly wallMs: number } | undefined;
    const timer = setTimeout(() => finish(() => {
      const starved = lastCpu && lastCpu.wallMs >= CPU_STARVED_MIN_MS ? cpuStarvedWords(lastCpu.cpuMs / lastCpu.wallMs, data.threads) : "";
      reject(ranPast(starved));
    }), waitMs);
    const onAbort = () => finish(() => reject(stoppedError(signal!)));
    signal?.addEventListener("abort", onAbort, { once: true });
    worker.on("message", (answer: RenderJobAnswer | RenderJobProgress) => {
      if ("progress" in answer) {
        if (answer.cpuMs !== undefined && answer.wallMs !== undefined) lastCpu = { cpuMs: answer.cpuMs, wallMs: answer.wallMs };
        if (!settled) onProgress?.(answer.progress);
        return;
      }
      finish(() => (answer.ok ? resolve(answer) : reject(new RenderJobError(`The render failed: ${answer.message} Nothing was saved.`))));
    });
    worker.on("error", (err) => finish(() => reject(new RenderJobError(/memory/i.test(err.message) ? "The render ran out of memory and was stopped. Nothing was saved. Render a smaller view or a smaller size." : `The render failed: ${err.message} Nothing was saved.`))));
    worker.on("exit", (code) => finish(() => reject(new RenderJobError(`The render stopped early (exit ${code}). Nothing was saved.`))));
  });
}

function checkedRender(request: ScriptExportRequest, previousRenders: number): PresentationRenderJob | undefined {
  const parsed = request.render === undefined ? undefined : presentationRenderSchema.safeParse(request.render);
  if (parsed && !parsed.success) throw new RenderJobError(`The render request isn't one this host reads: ${parsed.error.issues.map((i) => (i.path.length ? i.path.join(".") + ": " : "") + i.message).join("; ")}. Nothing was rendered.`);
  const issue = renderExportIssue(request, previousRenders);
  if (issue) throw new RenderJobError(issue);
  return parsed?.data;
}

/** Check the whole batch before loading a scene or starting any worker. */
export function preflightRenders(requests: readonly ScriptExportRequest[]): void {
  let count = 0;
  for (const request of requests) {
    if (checkedRender(request, count)) count++;
  }
}

/**
 * Render one `ctx.export` request that carries `render`, from `model` (the
 * saved revision the export was confirmed against). Throws `RenderJobError`
 * with words when the job is refused, fails or runs past its time.
 */
export async function renderPresentation(model: ModelState, request: ScriptExportRequest, options: PresentationRenderOptions = {}): Promise<PresentationRenderArtifact> {
  const job = checkedRender(request, 0);
  if (!job) throw new RenderJobError("Give a still or flythrough request. Nothing was rendered.");
  const view = renderViewOf(model, request);
  const threads = Math.max(1, Math.min(16, Math.floor(options.threads ?? defaultThreads())));
  const timeoutMs = Math.min(options.timeoutMs ?? PRESENTATION_RENDER_LIMITS.maxRuntimeSec * 1000, PRESENTATION_RENDER_LIMITS.maxRuntimeSec * 1000);
  const maxTriangles = Math.min(options.maxTriangles ?? PRESENTATION_RENDER_LIMITS.maxTriangles, PRESENTATION_RENDER_LIMITS.maxTriangles);
  // Modeled parts are traced from their solids: every host (this machine, the hosted app, a render machine) loads the engine here first.
  const engineWords = await solidEngineFor(model, options.solidEngine);
  const { mesh, bounds, warnings, skippedNoGeometry, glowingTriangles } = traceMeshOf(model, view, threads > 1, maxTriangles);
  if (!bounds || mesh.indices.length === 0) {
    if (view) throw new RenderJobError(`3D view "${view.name}" has no visible geometry. Check its visibility settings. Nothing was rendered.`);
    throw new RenderJobError("The saved model has nothing to render: no element has 3D geometry. Nothing was rendered.");
  }
  const base = mergeViewAtmosphere(view?.props?.atmosphere, undefined);
  const frames: RenderFrameSpec[] = [];
  let lightWords: string;
  let camera: TraceCamera | undefined;
  if (job.kind === "still") {
    camera = stillCamera(model, job, view, bounds);
    const light = renderLighting(model, mergeViewAtmosphere(base, job.atmosphere));
    lightWords = light.words;
    frames.push({ camera, lighting: light.lighting });
  } else {
    const crop = cropOf(model, view);
    const count = flythroughFrameCount(job.path, job.fps);
    const t0 = job.path.keyframes[0]!.timeSec;
    const words = new Set<string>();
    for (let i = 0; i < count; i += 1) {
      const pose = sampleCameraPath(job.path, t0 + i / job.fps);
      const light = renderLighting(model, mergeViewAtmosphere(mergeViewAtmosphere(base, pose.atmosphere), job.atmosphere));
      words.add(light.words);
      frames.push({
        camera: { eye: [pose.eyeMm.x, pose.eyeMm.y, pose.eyeMm.z], target: [pose.targetMm.x, pose.targetMm.y, pose.targetMm.z], fovDeg: pose.fovDeg, projection: "perspective", orthoHeightMm: 1, ...(crop ? { cropBox: crop } : {}) },
        lighting: light.lighting,
      });
    }
    lightWords = words.size === 1 ? [...words][0]! : `${[...words][0]} to ${[...words][words.size - 1]}`;
  }
  if (glowingTriangles > 0) lightWords += `, with ${glowingTriangles.toLocaleString("en-US")} glowing triangle${glowingTriangles === 1 ? "" : "s"} lighting the scene`;
  const triangles = Math.floor(mesh.indices.length / 3);
  const description = `${RENDER_QUALITY_TIER}: ${job.samples} samples, ${job.bounces} bounces, ${lightWords}`;
  const manifest = job.kind === "flythrough"
    ? {
        name: job.path.name,
        fps: job.fps,
        frames: frames.length,
        width: job.width,
        height: job.height,
        samples: job.samples,
        bounces: job.bounces,
        quality_tier: RENDER_QUALITY_TIER,
        quality_note: RENDER_QUALITY_NOTE,
        light: lightWords,
        model_revision: model.revision,
        cameras: frames.map((f, i) => ({ frame: i + 1, time_sec: round(i / job.fps * 1000) / 1000, eye_mm: f.camera.eye.map(round), target_mm: f.camera.target.map(round), fov_deg: round(f.camera.fovDeg) })),
      }
    : null;
  const encodeHint = `Frames are PNG images, ${job.kind === "flythrough" ? job.fps : 0} per second. To make a video: ffmpeg -framerate ${job.kind === "flythrough" ? job.fps : 0} -i frame-%04d.png -pix_fmt yuv420p flythrough.mp4\n`;
  options.onProgress?.(0);
  const answer = await runThread({
    role: "job",
    mesh,
    frames,
    width: job.width,
    height: job.height,
    samples: job.samples,
    bounces: job.bounces,
    threads,
    output: job.kind === "still" ? "png" : "zip",
    pngText: { Software: "MutinyBIM CPU path tracer", Description: description, Source: `revision ${model.revision}` },
    ...(manifest ? { extras: [{ name: "flythrough.json", text: `${JSON.stringify(manifest, null, 2)}\n` }, { name: "README.txt", text: `${manifest.name}\n${RENDER_QUALITY_NOTE}\n${encodeHint}` }] } : {}),
  }, { timeoutMs, ...(options.deadlineAt !== undefined ? { deadlineAt: options.deadlineAt } : {}) }, options.onProgress, options.signal);
  const kindWords = job.kind === "still" ? `${job.width} × ${job.height} still` : `${frames.length}-frame flythrough at ${job.width} × ${job.height}, ${job.fps} fps`;
  // How much of the processor time the threads asked the server gave them while they traced.
  const cpuShare = answer.traceCpuMs !== undefined && answer.traceMs > 0 ? answer.traceCpuMs / (answer.traceMs * answer.threads) : undefined;
  const starved = cpuShare !== undefined && answer.traceMs >= CPU_STARVED_MIN_MS ? cpuStarvedWords(cpuShare, answer.threads) : "";
  const renderWarnings = [
    ...(engineWords ? [engineWords] : []),
    ...warnings,
    ...(starved ? [starved] : []),
    ...(answer.meanLuma < DARK_LUMA ? [DARK_WORDS] : []),
    ...(skippedNoGeometry > 0 ? [`${skippedNoGeometry} element(s) have no 3D mesh this renderer can draw and are left out.`] : []),
  ];
  return {
    bytes: answer.bytes,
    mime: job.kind === "still" ? "image/png" : "application/zip",
    extension: job.kind === "still" ? ".png" : ".zip",
    summary: `Path-traced ${kindWords} of revision ${model.revision} (${job.samples} samples, ${job.bounces} bounces; ${lightWords}).`,
    warnings: renderWarnings,
    counts: { width: job.width, height: job.height, frames: frames.length, samples: job.samples, triangles },
    metadata: {
      render: {
        kind: job.kind,
        quality_tier: RENDER_QUALITY_TIER,
        quality_note: RENDER_QUALITY_NOTE,
        width: job.width,
        height: job.height,
        samples: job.samples,
        bounces: job.bounces,
        frames: frames.length,
        ...(job.kind === "flythrough" ? { fps: job.fps, duration_sec: round((frames.length - 1) / job.fps), contents: "frame-NNNN.png images, flythrough.json and README.txt" } : {}),
        view_id: view?.id ?? null,
        ...(camera ? { camera: { eye_mm: camera.eye.map(round), target_mm: camera.target.map(round), fov_deg: round(camera.fovDeg), projection: camera.projection, crop_box: Boolean(camera.cropBox) } } : {}),
        light: lightWords,
        triangles,
        glowing_triangles: glowingTriangles,
        threads: answer.threads,
        build_ms: answer.buildMs,
        trace_ms: answer.traceMs,
        ...(answer.traceCpuMs !== undefined ? { trace_cpu_ms: answer.traceCpuMs } : {}),
        mean_luma: Math.round(answer.meanLuma),
      },
    },
  };
}
