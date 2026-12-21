// SPDX-License-Identifier: Apache-2.0
import { setPriority } from "node:os";
import { parentPort, workerData, type Worker } from "node:worker_threads";
import { encodePng, storedZip, type ZipEntry } from "./encode";
import { buildTraceScene, toneMap, traceFrame, type TraceCamera, type TraceLighting, type TraceMesh, type TraceScene } from "./path-tracer";
import { startRenderThread } from "./thread";

/**
 * A render job's thread (`job.ts` starts it). The job thread builds the
 * hierarchy on shared memory, starts `threads - 1` helper threads that share
 * it, and splits every frame's rows between them and itself. It tone maps
 * and encodes each frame and answers with the file's bytes. It reads nothing
 * of the model: only the triangles, cameras and light it was given.
 *
 * Every render thread runs at the lowest scheduling priority, so a render
 * only takes the processor time nothing else on the server wants: the
 * server's own thread and other people's script runs go first. Each thread
 * also counts the processor time it got, so the job can say when the
 * server gave it far less than its threads asked (a busy or throttled
 * machine) rather than leave a slow render unexplained.
 */

export interface RenderFrameSpec {
  readonly camera: TraceCamera;
  readonly lighting: TraceLighting;
}

export interface RenderJobData {
  readonly role: "job";
  readonly mesh: TraceMesh;
  readonly frames: readonly RenderFrameSpec[];
  readonly width: number;
  readonly height: number;
  readonly samples: number;
  readonly bounces: number;
  readonly threads: number;
  /** One PNG, or a ZIP of `frame-0001.png`… plus `extras`. */
  readonly output: "png" | "zip";
  readonly pngText: Readonly<Record<string, string>>;
  readonly extras?: readonly { readonly name: string; readonly text: string }[];
}

interface HelperData {
  readonly role: "helper";
  readonly scene: TraceScene;
  readonly index: number;
  readonly step: number;
  readonly width: number;
  readonly height: number;
  readonly samples: number;
  readonly bounces: number;
}

interface HelperTask {
  readonly frame: number;
  readonly spec: RenderFrameSpec;
  readonly out: Float32Array;
}

/** How far the job is, 0 to 1, posted while it traces (at most every `PROGRESS_MS`). */
export interface RenderJobProgress {
  readonly progress: number;
  /** Processor time this (the job's) thread has had since it started, ms; absent where Node can't tell. */
  readonly cpuMs?: number;
  /** Wall time since the job's thread started, ms. */
  readonly wallMs?: number;
}

const PROGRESS_MS = 250;

export type RenderJobAnswer =
  | {
      readonly ok: true; readonly bytes: Uint8Array; readonly frames: number; readonly triangles: number; readonly buildMs: number; readonly traceMs: number; readonly threads: number; readonly meanLuma: number;
      /** Processor time every thread spent tracing, summed, ms; absent where Node can't tell. */
      readonly traceCpuMs?: number;
    }
  | { readonly ok: false; readonly message: string };

const port = parentPort;
if (!port) throw new Error("render worker: started outside a worker thread");

// The lowest priority, for this thread only: Linux keeps a priority per thread. Elsewhere it would
// lower the whole server, so it is left alone there.
if (process.platform === "linux") {
  try {
    setPriority(19);
  } catch {
    // Not allowed here: the render runs at the server's own priority.
  }
}

/** Processor time this thread has had, ms, or undefined where Node can't tell (before Node 22.19). */
function threadCpuMs(): number | undefined {
  const usage = (process as { threadCpuUsage?: () => { user: number; system: number } }).threadCpuUsage;
  if (typeof usage !== "function") return undefined;
  const { user, system } = usage.call(process);
  return (user + system) / 1000;
}

const data = workerData as RenderJobData | HelperData;
if (data.role === "helper") runHelper(data);
else void runJob(data).catch((err: unknown) => port.postMessage({ ok: false, message: err instanceof Error ? err.message : String(err) } satisfies RenderJobAnswer));

function runHelper(h: HelperData): void {
  port!.on("message", (task: HelperTask) => {
    try {
      const cpu = threadCpuMs();
      traceFrame(h.scene, task.spec.camera, task.spec.lighting, { width: h.width, height: h.height, samples: h.samples, bounces: h.bounces, seed: task.frame + 1 }, { out: task.out, start: h.index, step: h.step });
      const after = threadCpuMs();
      port!.postMessage({ done: task.frame, ...(cpu !== undefined && after !== undefined ? { cpuMs: after - cpu } : {}) });
    } catch (err) {
      port!.postMessage({ failed: err instanceof Error ? err.message : String(err) });
    }
  });
}

/** A helper's frame, done: the processor time it took, ms (undefined where Node can't tell). */
function helperDone(worker: Worker, frame: number): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const onMessage = (msg: { done?: number; cpuMs?: number; failed?: string; ok?: false; message?: string }) => {
      if (msg.done === frame) {
        cleanup();
        resolve(msg.cpuMs);
      } else if (msg.failed !== undefined || msg.ok === false) {
        cleanup();
        reject(new Error(msg.failed ?? msg.message ?? "A render thread failed."));
      }
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const cleanup = () => {
      worker.off("message", onMessage);
      worker.off("error", onError);
    };
    worker.on("message", onMessage);
    worker.on("error", onError);
  });
}

/** Mean Rec. 709 luma of 8-bit sRGB pixels, 0–255. */
function meanLuma(rgb: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < rgb.length; i += 3) sum += 0.2126 * rgb[i]! + 0.7152 * rgb[i + 1]! + 0.0722 * rgb[i + 2]!;
  return rgb.length > 0 ? sum / (rgb.length / 3) : 0;
}

async function runJob(job: RenderJobData): Promise<void> {
  const started = Date.now();
  const cpuAtStart = threadCpuMs();
  const scene = buildTraceScene(job.mesh, { shared: job.threads > 1 });
  const buildMs = Date.now() - started;
  const step = Math.max(1, Math.floor(job.threads));
  const helpers: Worker[] = [];
  try {
    for (let i = 1; i < step; i += 1) {
      helpers.push(startRenderThread({ role: "helper", scene, index: i, step, width: job.width, height: job.height, samples: job.samples, bounces: job.bounces } satisfies HelperData, { resourceLimits: { maxOldGenerationSizeMb: 256 } }));
    }
    const files: ZipEntry[] = [];
    let lumaSum = 0;
    let png: Uint8Array | null = null;
    const pad = Math.max(4, String(job.frames.length).length);
    // This thread traces every `step`th row from 0, as each helper does from its own: its share is the job's progress.
    const ownRows = Math.max(1, Math.ceil(job.height / step));
    let posted = Date.now();
    const progress = (fraction: number, force = false) => {
      const at = Date.now();
      if (!force && at - posted < PROGRESS_MS) return;
      posted = at;
      const cpu = threadCpuMs();
      port!.postMessage({ progress: Math.max(0, Math.min(1, fraction)), ...(cpu !== undefined && cpuAtStart !== undefined ? { cpuMs: cpu - cpuAtStart, wallMs: at - started } : {}) } satisfies RenderJobProgress);
    };
    // Processor time spent tracing, every thread's, summed; undefined once any thread can't tell.
    let traceCpuMs: number | undefined = 0;
    for (let f = 0; f < job.frames.length; f += 1) {
      const spec = job.frames[f]!;
      const out = step > 1 ? new Float32Array(new SharedArrayBuffer(job.width * job.height * 3 * 4)) : new Float32Array(job.width * job.height * 3);
      const waits = helpers.map((w) => helperDone(w, f));
      for (const w of helpers) w.postMessage({ frame: f, spec, out } satisfies HelperTask);
      const cpu = threadCpuMs();
      traceFrame(scene, spec.camera, spec.lighting, { width: job.width, height: job.height, samples: job.samples, bounces: job.bounces, seed: f + 1 }, {
        out,
        start: 0,
        step,
        onRow: (rows) => progress((f + rows / ownRows) / job.frames.length),
      });
      const own = threadCpuMs();
      const helperCpu = await Promise.all(waits);
      for (const ms of [cpu === undefined || own === undefined ? undefined : own - cpu, ...helperCpu]) traceCpuMs = ms === undefined || traceCpuMs === undefined ? undefined : traceCpuMs + ms;
      progress((f + 1) / job.frames.length, true);
      const rgb = toneMap(out, spec.lighting.exposure);
      lumaSum += meanLuma(rgb);
      const encoded = encodePng(rgb, job.width, job.height, job.output === "png" ? job.pngText : {});
      if (job.output === "png") png = encoded;
      else files.push({ name: `frame-${String(f + 1).padStart(pad, "0")}.png`, data: encoded });
    }
    const bytes = job.output === "png"
      ? png!
      : storedZip([...files, ...(job.extras ?? []).map((e) => ({ name: e.name, data: new TextEncoder().encode(e.text) }))]);
    const answer: RenderJobAnswer = { ok: true, bytes, frames: job.frames.length, triangles: Math.floor(job.mesh.indices.length / 3), buildMs, traceMs: Date.now() - started - buildMs, threads: step, meanLuma: lumaSum / job.frames.length, ...(traceCpuMs !== undefined ? { traceCpuMs: Math.round(traceCpuMs) } : {}) };
    port!.postMessage(answer, [bytes.buffer as ArrayBuffer]);
  } finally {
    await Promise.all(helpers.map((w) => w.terminate()));
  }
}
