/**
 * @jest-environment node
 *
 * A saved flythrough eases solar time between shots, so the sun moves every
 * frame. The realistic sky baked a fresh PMREM reflection environment for
 * every 0.1° of sun and kept every one of them: about 4 MB of GPU memory and
 * a few dozen framebuffers per frame, until a long flythrough on a large
 * model lost its WebGL context and crashed the tab. These tests drive the
 * sky the way playback and recording do and hold its GPU footprint to a
 * small, fixed number of environments.
 *
 * PNG frame export kept every frame's data URL until the end (megabytes
 * each); a caller that takes frames as they render keeps none of them.
 */
import * as THREE from "three";
import { createFlythroughSampler, DEFAULT_SITE, flythroughSchema } from "@permitzip/bim-kernel";
import { synthesizeSolarSceneConfig } from "../src/atmosphere-controller";
import { recordFlythroughTimeline, type FlythroughFrame, type FlythroughHost } from "../src/camera-path";
import {
  DEFAULT_SKY_ENVIRONMENT_CACHE_MAX,
  PhysicalSkyController,
  SKY_ENVIRONMENT_SUN_STEP_DEG,
  type SkyPmremGeneratorLike,
} from "../src/realistic-pipeline";
import { DEFAULT_REALISTIC_RENDER_STYLE } from "../src/render-style-point";

/** A PMREM generator that bakes nothing and counts the render targets it hands out and that get disposed. */
function countingPmrem() {
  const live = new Set<THREE.WebGLRenderTarget>();
  const stats = { bakes: 0, disposed: 0, peakLive: 0, live, disposedTextures: new Set<THREE.Texture>() };
  const factory = (): SkyPmremGeneratorLike => ({
    fromScene() {
      const rt = new THREE.WebGLRenderTarget(1, 1);
      stats.bakes += 1;
      live.add(rt);
      stats.peakLive = Math.max(stats.peakLive, live.size);
      rt.addEventListener("dispose", () => {
        live.delete(rt);
        stats.disposed += 1;
        stats.disposedTextures.add(rt.texture);
      });
      return rt;
    },
    dispose() {},
  });
  return { stats, factory };
}

const renderer = {} as THREE.WebGLRenderer;

/** The two-shot storyboard a presentation uses: morning aerial to evening aerial, eased over 20 s. */
function sunSweepFlythrough() {
  return flythroughSchema.parse({
    fps: 30,
    shots: [
      {
        timeSec: 0,
        eyeMm: { x: -120_000, y: -140_000, z: 120_000 },
        targetMm: { x: 110_000, y: 60_000, z: 10_000 },
        fovDeg: 45,
        easing: "ease_in_out",
        atmosphere: { lightingPreset: "noon", useSolarTime: true, localTimeHours: 8, dayOfYear: 172 },
      },
      {
        timeSec: 20,
        eyeMm: { x: 300_000, y: 220_000, z: 90_000 },
        targetMm: { x: 110_000, y: 60_000, z: 10_000 },
        fovDeg: 45,
        easing: "ease_in_out",
        atmosphere: { lightingPreset: "noon", useSolarTime: true, localTimeHours: 18, dayOfYear: 172 },
      },
    ],
  });
}

describe("PhysicalSkyController reflection environments during a flythrough", () => {
  it("keeps a fixed number of baked environments however long the sun moves, and never shows a disposed one", () => {
    const { stats, factory } = countingPmrem();
    const sky = new PhysicalSkyController({ pmremFactory: factory });
    const scene = new THREE.Scene();
    const sampler = createFlythroughSampler(sunSweepFlythrough());
    const frames = Math.round(sampler.durationSec * sampler.fps);
    expect(frames).toBe(600);

    let lastAzimuth = Number.NaN;
    let sunMoves = 0;
    for (let i = 0; i <= frames; i += 1) {
      const pose = sampler.sample(i / sampler.fps).pose;
      const hours = pose.atmosphere?.localTimeHours;
      expect(hours).toBeDefined();
      const cfg = synthesizeSolarSceneConfig(DEFAULT_SITE, hours!, 172).config;
      if (cfg.sunAzimuthDeg.toFixed(1) !== lastAzimuth.toFixed(1)) sunMoves += 1;
      lastAzimuth = cfg.sunAzimuthDeg;
      sky.sync(renderer, scene, cfg, DEFAULT_REALISTIC_RENDER_STYLE);

      // The scene only ever points at a live environment.
      expect(scene.environment).not.toBeNull();
      expect(stats.disposedTextures.has(scene.environment as THREE.Texture)).toBe(false);
      expect(stats.live.size).toBeLessThanOrEqual(DEFAULT_SKY_ENVIRONMENT_CACHE_MAX);
      expect(sky.cachedEnvironmentCount()).toBe(stats.live.size);
    }

    // The old cache baked (and kept) one environment per 0.1° of sun: nearly every frame here.
    expect(sunMoves).toBeGreaterThan(frames * 0.8);
    // At most one more while a new environment is baked, before the stalest goes.
    expect(stats.peakLive).toBeLessThanOrEqual(DEFAULT_SKY_ENVIRONMENT_CACHE_MAX + 1);
    expect(stats.bakes - stats.disposed).toBe(DEFAULT_SKY_ENVIRONMENT_CACHE_MAX);
    // A 1° step bakes once per degree of sun travel, far fewer than one per frame.
    expect(stats.bakes).toBeLessThan(frames / 2);

    sky.dispose();
    expect(stats.live.size).toBe(0);
  });

  it("reuses a baked environment while the sun stays within one step, and re-bakes after eviction", () => {
    const { stats, factory } = countingPmrem();
    const sky = new PhysicalSkyController({ pmremFactory: factory, maxEnvironments: 2 });
    const scene = new THREE.Scene();
    const at = (hours: number) => synthesizeSolarSceneConfig(DEFAULT_SITE, hours, 172).config;

    sky.sync(renderer, scene, at(13.5), DEFAULT_REALISTIC_RENDER_STYLE);
    const first = scene.environment;
    expect(stats.bakes).toBe(1);
    // The same moment again: a cache hit, the same texture.
    sky.sync(renderer, scene, at(13.5), DEFAULT_REALISTIC_RENDER_STYLE);
    expect(stats.bakes).toBe(1);
    expect(scene.environment).toBe(first);

    // Three other moments with the sun well apart: the cap of two evicts the first.
    sky.sync(renderer, scene, at(9), DEFAULT_REALISTIC_RENDER_STYLE);
    sky.sync(renderer, scene, at(11), DEFAULT_REALISTIC_RENDER_STYLE);
    expect(stats.bakes).toBe(3);
    expect(stats.live.size).toBe(2);
    expect(stats.disposedTextures.has(first as THREE.Texture)).toBe(true);

    // Going back bakes it again rather than handing out the disposed texture.
    sky.sync(renderer, scene, at(13.5), DEFAULT_REALISTIC_RENDER_STYLE);
    expect(stats.bakes).toBe(4);
    expect(scene.environment).not.toBe(first);
    expect(stats.disposedTextures.has(scene.environment as THREE.Texture)).toBe(false);
    sky.dispose();
  });

  it("bakes at the rounded sun angle, finer than the bake's own blur", () => {
    expect(SKY_ENVIRONMENT_SUN_STEP_DEG).toBeLessThanOrEqual(1);
    // PMREM blur sigma 0.04 rad: the rounding (half a step at most) stays under it.
    expect((SKY_ENVIRONMENT_SUN_STEP_DEG / 2) * (Math.PI / 180)).toBeLessThan(0.04);
  });
});

describe("PNG frame export of a long flythrough", () => {
  function frameHost() {
    let rendered = 0;
    const canvas = { toDataURL: () => `data:image/png;base64,${"A".repeat(1024)}${rendered}` } as unknown as HTMLCanvasElement;
    const host: FlythroughHost = {
      applyCameraPose: () => {},
      renderFrame: () => {
        rendered += 1;
      },
      getCanvas: () => canvas,
    };
    return host;
  }
  const timeline = {
    durationSec: 60,
    fps: 30,
    sample: (t: number) => ({ pose: { timeSec: t, eyeMm: { x: t, y: 0, z: 1500 }, targetMm: { x: 0, y: 0, z: 0 }, fovDeg: 45 } }),
  };

  it("hands each frame over as it renders and keeps none when the caller takes them", async () => {
    const seen: FlythroughFrame[] = [];
    let kept = 0;
    const result = await recordFlythroughTimeline(frameHost(), timeline, {
      mode: "frames",
      onFrame: (frame) => {
        // A caller that saves the first frame and counts the rest, as Render & Export does.
        if (seen.length === 0) seen.push(frame);
        kept += 1;
      },
    });
    expect(result.mode).toBe("frames");
    expect(result.frameCount).toBe(1800);
    expect(kept).toBe(1800);
    expect(result.frames).toEqual([]);
    expect(seen[0]?.index).toBe(0);
    expect(seen[0]?.dataUrl.endsWith("1")).toBe(true);
  });

  it("still returns every frame to a caller that asks for none to be handed over", async () => {
    const result = await recordFlythroughTimeline(frameHost(), { ...timeline, durationSec: 1 }, { mode: "frames" });
    expect(result.frames).toHaveLength(30);
    expect(result.frames?.[29]?.index).toBe(29);
  });
});
