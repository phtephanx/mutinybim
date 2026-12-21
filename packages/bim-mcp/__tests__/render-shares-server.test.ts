/**
 * @jest-environment node
 *
 * A server render shares the machine. Its threads run at the lowest
 * scheduling priority, so a render that has every processor busy still
 * leaves a small script run on the same server as quick as it is alone.
 * When the server gives a render far less processor time than its threads
 * ask (a busy machine, or one whose CPU is throttled), the render says so
 * in words. And the trace scales with the scene: thousands of glowing
 * triangles cost a light pick of O(log lights) and one shadow ray each, not
 * a cost that grows with how many lights there are.
 */
import { readdirSync, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { resolve } from "node:path";
import { KIT_EXAMPLE_SOURCES, type ScriptExportRequest } from "@permitzip/bim-script";
import type { ModelState } from "@permitzip/bim-kernel";
import { runExample } from "../src/examples";
import { cpuStarvedWords, renderPresentation } from "../src/render/job";
import { buildTraceScene, traceFrame, type TraceCamera, type TraceLighting, type TraceMesh } from "../src/render/path-tracer";
import { withSuiteRunner } from "../testing/local-runner";

const REPO_ROOT = resolve(__dirname, "../../..");
const runner = withSuiteRunner(REPO_ROOT);

/** Scheduling priority (nice) of each of this process's threads, by thread id. */
function threadNices(): Map<number, number> {
  const out = new Map<number, number>();
  for (const tid of readdirSync("/proc/self/task")) {
    try {
      // Fields after the command's closing parenthesis: state is the 1st, nice the 17th.
      const fields = readFileSync(`/proc/self/task/${tid}/stat`, "utf8").split(") ")[1]!.split(" ");
      out.set(Number(tid), Number(fields[16]));
    } catch {
      // The thread ended while we read.
    }
  }
  return out;
}

/** A small script run, as a person's unrelated `bim_run_script` would be: check, run and apply. */
const SMALL = `import { building, defineScript, units } from "@permitzip/bim-script";
const { ft, in: inch } = units;
export default defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run(ctx) {
  const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
  building.walls(ctx, { level, points: [{ x: ft(0), y: ft(0) }, { x: ft(20), y: ft(0) }, { x: ft(20), y: ft(12) }, { x: ft(0), y: ft(12) }], closed: true, thickness: inch(6), height: ft(9) });
  ctx.label("A small room");
} });`;

async function timeSmallRun(): Promise<number> {
  const started = performance.now();
  await runExample(SMALL, { repoRoot: REPO_ROOT, modelId: "small-run", runner });
  return performance.now() - started;
}

const linux = process.platform === "linux" ? describe : describe.skip;

linux("a render on a shared server", () => {
  let model: ModelState;
  beforeAll(async () => {
    model = (await runExample(KIT_EXAMPLE_SOURCES["presentation-render"] ?? "", { repoRoot: REPO_ROOT, modelId: "render-shares", runner })).model;
  }, 120_000);

  // Big enough to keep every thread busy for seconds; small enough to finish well inside the limit.
  const busy = (samples: number): ScriptExportRequest => ({
    target: "still",
    scope: { kind: "model" },
    label: "Busy",
    render: { kind: "still", width: 640, height: 360, samples, bounces: 2 },
  });

  it("runs every render thread at the lowest priority and leaves the server's own thread alone", async () => {
    let seen: Map<number, number> | undefined;
    await renderPresentation(model, busy(8), {
      threads: 3,
      onProgress: (fraction) => {
        if (!seen && fraction > 0) seen = threadNices();
      },
    });
    expect(seen).toBeDefined();
    // The job thread and its two helpers trace at nice 19; the server's main thread keeps its own.
    expect([...seen!.values()].filter((nice) => nice === 19).length).toBeGreaterThanOrEqual(3);
    expect(seen!.get(process.pid)).toBe(0);
    expect(threadNices().get(process.pid)).toBe(0);
  }, 120_000);

  it("leaves a small script run as quick as it is alone while a render has every processor busy", async () => {
    await timeSmallRun(); // warm: the runner's bundle and the kit load once
    const before = Math.min(await timeSmallRun(), await timeSmallRun());
    // Four render threads for every processor: the machine has no idle processor left, as a throttled host has none.
    const threads = Math.min(16, availableParallelism() * 4);
    let rendering = true;
    const render = renderPresentation(model, busy(256), { threads, timeoutMs: 90_000 })
      .catch(() => undefined)
      .finally(() => {
        rendering = false;
      });
    // Let every render thread start tracing before the run.
    await new Promise((r) => setTimeout(r, 1_500));
    const during = await timeSmallRun();
    const stillRendering = rendering;
    await render;
    // Alone again afterwards: the quicker of the two, so other work on the machine weighs on both sides alike.
    const alone = Math.min(before, await timeSmallRun());
    expect({ stillRendering, during, alone }).toEqual({ stillRendering: true, during: expect.any(Number), alone: expect.any(Number) });
    // At the server's own priority the run gets about 1 / (1 + 4) of a processor and takes about five times as long (measured 4.8×);
    // at the lowest it takes about as long as alone (measured 1.2×).
    expect(during).toBeLessThan(alone * 2.5 + 500);
  }, 240_000);
});

describe("a render the server starves", () => {
  it("says in words how much processor time it got and why it was slow", () => {
    expect(cpuStarvedWords(0.05, 3)).toBe("The server gave this render 5% of the processor time its 3 threads asked: the machine was busy with other work or its CPU is throttled, so the render ran about 20 times slower than this server can trace. The picture and its settings are not the cause. Render again when the server is less busy, or render smaller.");
    expect(cpuStarvedWords(0.3, 1)).toMatch(/^The server gave this render 30% of the processor time its 1 thread asked: .* about 3 times slower/);
    // Enough processor time, or no measure at all: no words.
    expect(cpuStarvedWords(0.5, 3)).toBe("");
    expect(cpuStarvedWords(0.97, 3)).toBe("");
    expect(cpuStarvedWords(Number.NaN, 3)).toBe("");
  });
});

/**
 * A flat 60 × 60 m site of `cells` × `cells` squares (material 0) under
 * `rows` festoons of string lights 3 m up, a glowing bulb (8 triangles,
 * material 1) every 600 mm: 800 glowing triangles a festoon.
 */
function litSite(cells: number, rows: number): TraceMesh {
  const size = 60000;
  const cell = size / cells;
  const pos: number[] = [], nrm: number[] = [], idx: number[] = [], mat: number[] = [];
  for (let j = 0; j <= cells; j += 1) for (let i = 0; i <= cells; i += 1) { pos.push(i * cell, j * cell, 0); nrm.push(0, 0, 1); }
  for (let j = 0; j < cells; j += 1) for (let i = 0; i < cells; i += 1) {
    const a = j * (cells + 1) + i;
    idx.push(a, a + 1, a + cells + 2, a, a + cells + 2, a + cells + 1);
    mat.push(0, 0);
  }
  for (let r = 0; r < rows; r += 1) {
    const y = ((r + 0.5) * size) / rows;
    for (let x = 300; x < size; x += 600) {
      const s = 40, base = pos.length / 3;
      for (const [a, b, c] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const) { pos.push(x + a * s, y + b * s, 3000 + c * s); nrm.push(a, b, c); }
      for (const [a, b, c] of [[0, 2, 4], [2, 1, 4], [1, 3, 4], [3, 0, 4], [2, 0, 5], [1, 2, 5], [3, 1, 5], [0, 3, 5]] as const) { idx.push(base + a, base + b, base + c); mat.push(1); }
    }
  }
  return {
    positions: new Float32Array(pos),
    normals: new Float32Array(nrm),
    indices: new Uint32Array(idx),
    triMaterials: new Uint16Array(mat),
    materials: new Float32Array([0.5, 0.5, 0.45, 1, 0, 0.9, 1, 0.9, 0.8, 1, 0, 0.2]),
    emission: new Float32Array([0, 0, 0, 3, 1.2, 0.3]),
  };
}

const DUSK: TraceLighting = { sunDirection: [0.6, 0.6, 0.53], sunIrradiance: [0.4, 0.25, 0.1], sunAngularRadius: 0.0047, skyZenith: [0.02, 0.03, 0.06], skyHorizon: [0.08, 0.05, 0.04], ground: [0.01, 0.01, 0.01], exposure: 1 };
const ACROSS: TraceCamera = { eye: [30000, -2000, 1700], target: [30000, 30000, 0], fovDeg: 60, projection: "perspective", orthoHeightMm: 1 };

/** Setup and trace, ms, each the best of three, with how many lights the scene holds. */
function timed(mesh: TraceMesh): { readonly setupMs: number; readonly traceMs: number; readonly lights: number } {
  let setupMs = Infinity, traceMs = Infinity, lights = 0;
  for (let k = 0; k < 3; k += 1) {
    let t = performance.now();
    const scene = buildTraceScene(mesh);
    setupMs = Math.min(setupMs, performance.now() - t);
    lights = scene.lights?.tris.length ?? 0;
    t = performance.now();
    traceFrame(scene, ACROSS, DUSK, { width: 96, height: 54, samples: 8, bounces: 2, seed: 1 });
    traceMs = Math.min(traceMs, performance.now() - t);
  }
  return { setupMs, traceMs, lights };
}

describe("glowing triangles at scale", () => {
  it("cost a light pick and a shadow ray each, whether a site has 8,000 of them or 32,000", () => {
    const few = timed(litSite(100, 10));
    const many = timed(litSite(100, 40));
    const bigger = timed(litSite(200, 40));
    expect([few.lights, many.lights, bigger.lights]).toEqual([8_000, 32_000, 32_000]);
    // Four times the lights: the trace costs about the same (measured 1.3×); a cost per light would be 4×.
    expect(many.traceMs).toBeLessThan(few.traceMs * 2);
    // Twice the triangles on each side of the site, the same lights: about the same again.
    expect(bigger.traceMs).toBeLessThan(many.traceMs * 2);
    // Setup grows with the triangles, not as their square (2.15 times the triangles: measured 2.2×), and four times the lights add little to it.
    expect(bigger.setupMs).toBeLessThan(many.setupMs * 4);
    expect(many.setupMs).toBeLessThan(few.setupMs * 4);
  });
});
