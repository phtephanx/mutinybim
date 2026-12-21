/**
 * @jest-environment node
 *
 * rendering.renderStill and rendering.renderFlythrough only ask: each queues
 * one `ctx.export` render request for the host to path trace from the saved
 * revision. A request over a limit is refused in words inside the script,
 * and ctx.export refuses a hand-written one the same way.
 */
import { DEFAULT_SETTINGS, asRevision, type ModelState } from "@permitzip/bim-kernel";
import {
  PRESENTATION_RENDER_LIMITS,
  RENDER_QUALITY_TIER,
  defineScript,
  rendering,
  runScript,
  scriptOutputSchema,
  sliceModel,
  units,
  type ScriptContext,
  type ScriptOutput,
} from "../src";

const model: ModelState = { modelId: "render-jobs", revision: asRevision(4), elements: {}, connections: [], settings: DEFAULT_SETTINGS };

async function run(body: (ctx: ScriptContext) => void): Promise<ScriptOutput> {
  const script = defineScript({ kind: "layout", reads: { kinds: ["view"] }, parameters: {}, run: body });
  return runScript(script, { slice: sliceModel(model, script.manifest.reads), values: {}, scriptHash: "sha256:render-jobs" });
}

const PATH = {
  name: "Approach",
  keyframes: [
    { timeSec: 0, eye: [units.m(-20), units.m(-20), units.m(6)] as const, target: [units.m(0), units.m(0), units.m(2)] as const },
    { timeSec: 2, eye: [units.m(-8), units.m(-10), units.m(2)] as const, target: [units.m(0), units.m(0), units.m(2)] as const },
  ],
};

describe("rendering.renderStill and renderFlythrough", () => {
  it("queue a still from a view and a flythrough as render exports, with what each will make", async () => {
    let still: unknown;
    let frames: unknown;
    const out = await run((ctx) => {
      const view = rendering.realisticView(ctx, { name: "Entry", eye: [units.m(-10), units.m(-12), units.m(1.7)], target: [units.m(0), units.m(0), units.m(2)] });
      still = rendering.renderStill(ctx, { view, preset: "hd_1080p", samples: 24, lighting: "noon", exposure: -0.5, fileName: "entry.png" });
      frames = rendering.renderFlythrough(ctx, { path: rendering.cameraPath(ctx, PATH), width: 320, height: 180, samples: 2, fps: 6, timeOfDay: 9 });
    });
    if (out.kind !== "edits") throw new Error(`expected edits, got ${out.kind}`);
    const [a, b] = out.exports ?? [];
    expect(a).toMatchObject({
      target: "still",
      scope: { kind: "view" },
      label: "Entry",
      fileName: "entry.png",
      render: { kind: "still", width: 1920, height: 1080, samples: 24, bounces: 2, atmosphere: { lightingPreset: "noon", useSolarTime: false, exposureOffset: -0.5 } },
    });
    expect(a?.render && "camera" in a.render ? a.render.camera : undefined).toBeUndefined();
    expect(b).toMatchObject({
      target: "flythrough",
      scope: { kind: "model" },
      label: "Approach",
      render: { kind: "flythrough", width: 320, height: 180, samples: 2, fps: 6, atmosphere: { useSolarTime: true, localTimeHours: 9 } },
    });
    expect(still).toMatchObject({ target: "still", frames: 1, fps: null, pixelSamples: 1920 * 1080 * 24, qualityTier: RENDER_QUALITY_TIER });
    expect(frames).toMatchObject({ target: "flythrough", frames: 13, fps: 6, durationSec: 2, pixelSamples: 13 * 320 * 180 * 2, qualityTier: "cpu_path_traced" });
  });

  it("render a still from its own eye and target, or the whole model with no view", async () => {
    const out = await run((ctx) => {
      rendering.renderStill(ctx, { eye: [units.m(-10), units.m(-12), units.m(1.7)], target: [units.m(0), units.m(0), units.m(2)], fovDeg: 40, width: 800, height: 600 });
      rendering.renderStill(ctx);
    });
    if (out.kind !== "edits") throw new Error(`expected edits, got ${out.kind}`);
    expect(out.exports?.[0]?.render).toMatchObject({ kind: "still", width: 800, height: 600, camera: { eyeMm: { x: -10000, y: -12000, z: 1700 }, targetMm: { x: 0, y: 0, z: 2000 }, fovDeg: 40 } });
    expect(out.exports?.[1]).toMatchObject({ target: "still", scope: { kind: "model" }, label: "Still", render: { width: 1280, height: 720, samples: 32, bounces: 2 } });
  });

  it.each([
    ["a still over the size limit", (ctx: ScriptContext) => rendering.renderStill(ctx, { width: 3000, height: 2000 }), /^rendering\.renderStill: A still is at most 2,560 pixels on a side and 3,686,400 pixels in all; 3000 × 2000 is 6,000,000\. Lower width or height\. Nothing was rendered\.$/],
    ["too many samples", (ctx: ScriptContext) => rendering.renderStill(ctx, { samples: 1024 }), /at most 256 samples per pixel; 1024 were asked\. Lower samples\./],
    ["too much work", (ctx: ScriptContext) => rendering.renderStill(ctx, { preset: "qhd_1440p", samples: 128 }), /2560 × 1440 at 128 samples: 471\.9 million pixel samples, over the 66\.4 million one job may trace\. Lower samples, size\. Nothing was rendered\./],
    ["too many bounces", (ctx: ScriptContext) => rendering.renderStill(ctx, { bounces: 9 }), /at most 6 bounces; 9 were asked/],
    ["an EXR still", (ctx: ScriptContext) => rendering.renderStill(ctx, { format: "exr" }), /the server writes PNG stills; "exr" comes from the editor's Render Export/],
    ["a view that isn't saved", (ctx: ScriptContext) => rendering.renderStill(ctx, { view: "Lobby" }), /no saved 3D view "Lobby"/],
    ["an unknown option", (ctx: ScriptContext) => rendering.renderStill(ctx, { resolution: 4 } as never), /resolution/],
    ["a long flythrough", (ctx: ScriptContext) => rendering.renderFlythrough(ctx, { path: { ...PATH, keyframes: [PATH.keyframes[0]!, { ...PATH.keyframes[1]!, timeSec: 40 }] } }), /at most 30 s of its camera path; this path is 40\.0 s\. Shorten the path\./],
    ["too many frames", (ctx: ScriptContext) => rendering.renderFlythrough(ctx, { path: { ...PATH, keyframes: [PATH.keyframes[0]!, { ...PATH.keyframes[1]!, timeSec: 25 }] }, fps: 24, width: 64, height: 36, samples: 1 }), /at most 360 frames; 25\.0 s at 24 fps is 601\. Lower fps or shorten the path\./],
    ["a flythrough frame over its size", (ctx: ScriptContext) => rendering.renderFlythrough(ctx, { path: PATH, width: 1920, height: 1080 }), /^rendering\.renderFlythrough: A flythrough frame is at most 1,280 pixels on a side/],
    ["a third render", (ctx: ScriptContext) => { rendering.renderStill(ctx, { width: 64, height: 36 }); rendering.renderStill(ctx, { width: 64, height: 36 }); rendering.renderStill(ctx, { width: 64, height: 36 }); }, /at most 2 renders per run\. Run the script again for more\./],
  ])("refuses %s in words", async (_what, body, words) => {
    await expect(run(body)).rejects.toThrow(words);
  });

  it("ctx.export checks a hand-written render the same way, and refuses a render target without one", async () => {
    const big = { kind: "still" as const, width: 5000, height: 100, samples: 1, bounces: 1 };
    await expect(run((ctx) => ctx.export({ target: "still", scope: { kind: "model" }, label: "Big", render: big }))).rejects.toThrow(/A still is at most 2,560 pixels on a side.*Nothing was rendered\./);
    await expect(run((ctx) => ctx.export({ target: "glb", scope: { kind: "model" }, label: "Mixed", render: { ...big, width: 64 } }))).rejects.toThrow('a still render exports as target "still", not "glb"');
    await expect(run((ctx) => ctx.export({ target: "still", scope: { kind: "level", levelId: "l1" }, label: "Level", render: { ...big, width: 64 } }))).rejects.toThrow(/a render's scope is \{ kind: "model" \} or a saved 3D view/);
    await expect(run((ctx) => ctx.export({ target: "flythrough", scope: { kind: "model" }, label: "Bare" }))).rejects.toThrow(/is a render: make it with rendering\.renderStill\(ctx, \.\.\.\) or rendering\.renderFlythrough\(ctx, \.\.\.\)/);
  });

  it("keeps a flythrough's frames, size and work inside the still's budget", () => {
    const { still, flythrough, maxRuntimeSec } = PRESENTATION_RENDER_LIMITS;
    expect(flythrough.maxPixels).toBeLessThanOrEqual(still.maxPixels);
    expect(flythrough.maxFrames).toBeLessThanOrEqual(flythrough.maxFps * flythrough.maxDurationSec);
    expect(maxRuntimeSec).toBeLessThanOrEqual(180);
  });
});

it("validates render limits again on runner output and counts only render jobs", () => {
  const job = { target: "still", scope: { kind: "model" }, label: "Test", render: { kind: "still", width: 32, height: 32, samples: 1, bounces: 1 } };
  const output = (...requests: unknown[]) => scriptOutputSchema.safeParse({ kind: "edits", label: "Test", steps: 0, batches: [], exports: requests });
  expect(output(job, { target: "glb", scope: job.scope, label: "Model" }, job).success).toBe(true);
  expect(output(job, job, job).success).toBe(false);
  expect(output({ ...job, render: { ...job.render, samples: 512 } }).success).toBe(false);
  expect(output({ ...job, target: "glb" }).success).toBe(false);
  expect(output({ target: "still", scope: job.scope, label: "Bare" }).success).toBe(false);
});
