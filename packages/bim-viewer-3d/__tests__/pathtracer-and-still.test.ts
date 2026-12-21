/**
 * @jest-environment node
 */
import * as THREE from "three";
import {
  cameraPathDurationSec,
  sampleCameraPath,
  type CameraPath,
  type SampledCameraPose,
  type ViewAtmosphere,
} from "@permitzip/bim-kernel";
import {
  StudioPathTracerBackend,
  haltonSequence,
  registerExternalPathTracerFactory,
  type ExternalPathTracerFactory,
} from "../src/pathtracer-backend";
import {
  captureViewerStill,
  clampStillDimensions,
  type StillCameraPose,
  type StillCaptureHost,
  type StillCaptureProgress,
} from "../src/still-capture";
import {
  buildCameraPathFromViews,
  recordCameraFlythrough,
  type FlythroughHost,
  type FlythroughProgress,
} from "../src/camera-path";
import {
  renderBackendFactory,
  type RenderBackend,
  type RenderBackendFrame,
  type RenderBackendProgress,
} from "../src/render-backend";
import { DEFAULT_REALISTIC_RENDER_STYLE } from "../src/render-style-point";

interface SceneRenderObservation {
  readonly target: THREE.WebGLRenderTarget | null;
  readonly sunPos: THREE.Vector3 | null;
  readonly envRot: THREE.Euler;
  readonly viewOffsetEnabled: boolean;
}

function createMockRenderer(opts?: {
  readonly isWebGL2?: boolean;
  readonly maxTextureSize?: number;
  readonly trackedScene?: THREE.Scene;
  readonly trackedSun?: THREE.DirectionalLight;
  readonly canvas?: {
    readonly toBlob?: (
      cb: (blob: Blob | null) => void,
      type?: string,
      quality?: number,
    ) => void;
    readonly toDataURL?: (type?: string, quality?: number) => string;
  };
}): {
  readonly renderer: THREE.WebGLRenderer;
  readonly observations: SceneRenderObservation[];
} {
  let currentTarget: THREE.WebGLRenderTarget | null = null;
  const observations: SceneRenderObservation[] = [];

  const mock = {
    capabilities: {
      isWebGL2: opts?.isWebGL2 ?? true,
      maxTextureSize: opts?.maxTextureSize ?? 4096,
    },
    domElement: opts?.canvas ?? null,
    getRenderTarget: (): THREE.WebGLRenderTarget | null => currentTarget,
    setRenderTarget: (target: THREE.WebGLRenderTarget | null): void => {
      currentTarget = target;
    },
    render: (scene: THREE.Scene, camera: THREE.Camera): void => {
      if (!opts?.trackedScene || scene === opts.trackedScene) {
        const persp = camera instanceof THREE.PerspectiveCamera ? camera : null;
        observations.push({
          target: currentTarget,
          sunPos: opts?.trackedSun ? opts.trackedSun.position.clone() : null,
          envRot: scene.environmentRotation.clone(),
          viewOffsetEnabled: Boolean(persp?.view?.enabled),
        });
      }
    },
  };

  return {
    renderer: mock as unknown as THREE.WebGLRenderer,
    observations,
  };
}

function makeFrame(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  dirty = false,
): RenderBackendFrame {
  return {
    renderer,
    scene,
    camera,
    width: 640,
    height: 360,
    pixelRatio: 1,
    style: DEFAULT_REALISTIC_RENDER_STYLE,
    quality: "high",
    dirty,
  };
}

describe("haltonSequence", () => {
  it("stays strictly inside (0, 1) for positive indices and returns 0 for invalid inputs", () => {
    expect(haltonSequence(0, 2)).toBe(0);
    expect(haltonSequence(-5, 3)).toBe(0);
    expect(haltonSequence(3, 1)).toBe(0);
    expect(haltonSequence(Number.NaN, 2)).toBe(0);

    expect(haltonSequence(1, 2)).toBeCloseTo(0.5, 12);
    expect(haltonSequence(2, 2)).toBeCloseTo(0.25, 12);
    expect(haltonSequence(3, 2)).toBeCloseTo(0.75, 12);
    expect(haltonSequence(4, 2)).toBeCloseTo(0.125, 12);

    expect(haltonSequence(1, 3)).toBeCloseTo(1 / 3, 12);
    expect(haltonSequence(2, 3)).toBeCloseTo(2 / 3, 12);
    expect(haltonSequence(3, 3)).toBeCloseTo(1 / 9, 12);

    expect(haltonSequence(1, 5)).toBeCloseTo(1 / 5, 12);
    expect(haltonSequence(1, 7)).toBeCloseTo(1 / 7, 12);
  });

  it("produces low-discrepancy 2D pairs uniformly distributed across the unit square", () => {
    const count = 64;
    const seen = new Set<string>();
    let lowHalf = 0;
    let highHalf = 0;
    let sumX = 0;
    let sumY = 0;

    for (let i = 1; i <= count; i += 1) {
      const hx = haltonSequence(i, 2);
      const hy = haltonSequence(i, 3);
      expect(hx).toBeGreaterThan(0);
      expect(hx).toBeLessThan(1);
      expect(hy).toBeGreaterThan(0);
      expect(hy).toBeLessThan(1);
      seen.add(`${hx.toFixed(9)},${hy.toFixed(9)}`);
      if (hx < 0.5) lowHalf += 1;
      else highHalf += 1;
      sumX += hx;
      sumY += hy;
    }

    expect(seen.size).toBe(count);
    expect(lowHalf).toBe(32);
    expect(highHalf).toBe(32);
    expect(Math.abs(sumX / count - 0.5)).toBeLessThan(0.05);
    expect(Math.abs(sumY / count - 0.5)).toBeLessThan(0.05);
  });
});

describe("StudioPathTracerBackend", () => {
  afterEach(() => {
    registerExternalPathTracerFactory(null);
  });

  it("registers viewer.pathtracer in the global render backend registry at module load", () => {
    const factory = renderBackendFactory("viewer.pathtracer");
    expect(factory).not.toBeNull();
    const scene = new THREE.Scene();
    const { renderer } = createMockRenderer({ trackedScene: scene });
    const backend = factory!(renderer, scene);
    expect(backend.id).toBe("viewer.pathtracer");
    expect(backend.label).toBe("Studio Path Tracer");
    expect(backend.progressive).toBe(true);
    backend.dispose();
  });

  it("accumulates progressively to targetSamples, restores jittered scene state, and resets cleanly", () => {
    const scene = new THREE.Scene();
    scene.environmentRotation.set(0.1, 0.4, 0.0);
    const initialEnvRot = scene.environmentRotation.clone();

    const sun = new THREE.DirectionalLight(0xffffff, 2.5);
    sun.castShadow = true;
    sun.position.set(18, 24, 12);
    const initialSunPos = sun.position.clone();
    scene.add(sun);

    const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 500);
    const { renderer, observations } = createMockRenderer({
      trackedScene: scene,
      trackedSun: sun,
    });

    const backend = new StudioPathTracerBackend(renderer, scene);
    expect(backend.progress()).toEqual({
      samples: 0,
      targetSamples: 64,
      converged: false,
    });

    // Clamp bounds check
    backend.setTargetSamples(999);
    expect(backend.progress().targetSamples).toBe(256);
    backend.setTargetSamples(0);
    expect(backend.progress().targetSamples).toBe(1);
    backend.setTargetSamples(4);
    expect(backend.progress().targetSamples).toBe(4);

    // Step through 4 progressive samples
    for (let i = 1; i <= 4; i += 1) {
      const rendered = backend.render(makeFrame(renderer, scene, camera, false));
      expect(rendered).toBe(true);
      expect(backend.progress()).toEqual({
        samples: i,
        targetSamples: 4,
        converged: i === 4,
      });

      // Camera view offset, sun position, and environment rotation must be restored after every frame!
      expect(camera.view?.enabled ?? false).toBe(false);
      expect(sun.position.distanceTo(initialSunPos)).toBeCloseTo(0, 10);
      expect(scene.environmentRotation.x).toBeCloseTo(initialEnvRot.x, 10);
      expect(scene.environmentRotation.y).toBeCloseTo(initialEnvRot.y, 10);
      expect(scene.environmentRotation.z).toBeCloseTo(initialEnvRot.z, 10);
    }

    // Confirm jitter was actually active during scene renders
    expect(observations).toHaveLength(4);
    expect(observations.every((obs) => obs.viewOffsetEnabled)).toBe(true);
    expect(
      observations.some(
        (obs) => obs.sunPos !== null && obs.sunPos.distanceTo(initialSunPos) > 1e-4,
      ),
    ).toBe(true);
    expect(
      observations.some((obs) => Math.abs(obs.envRot.y - initialEnvRot.y) > 1e-4),
    ).toBe(true);

    // Extra render after convergence re-blits cached buffer without re-rendering the scene
    expect(backend.render(makeFrame(renderer, scene, camera, false))).toBe(true);
    expect(observations).toHaveLength(4);
    expect(backend.progress().samples).toBe(4);

    // resetAccumulation() restarts sample counter
    backend.resetAccumulation();
    expect(backend.progress()).toEqual({
      samples: 0,
      targetSamples: 4,
      converged: false,
    });

    // dirty frame resets and records sample 1
    backend.render(makeFrame(renderer, scene, camera, false));
    backend.render(makeFrame(renderer, scene, camera, false));
    expect(backend.progress().samples).toBe(2);
    backend.render(makeFrame(renderer, scene, camera, true));
    expect(backend.progress().samples).toBe(1);

    backend.dispose();
    expect(backend.render(makeFrame(renderer, scene, camera, false))).toBe(false);
  });

  it("delegates transparently to a factory registered via registerExternalPathTracerFactory", () => {
    const events: string[] = [];
    let extSamples = 0;
    let extTarget = 16;

    const externalBackend: RenderBackend & { setTargetSamples: (n: number) => void } = {
      id: "addon.bvh-pathtracer",
      label: "External GPU BVH Path Tracer",
      progressive: true,
      setTargetSamples(n: number) {
        extTarget = n;
        events.push(`setTargetSamples:${n}`);
      },
      resize(w: number, h: number, pr: number) {
        events.push(`resize:${w}x${h}@${pr}`);
      },
      resetAccumulation() {
        extSamples = 0;
        events.push("reset");
      },
      render() {
        extSamples += 1;
        events.push(`render:${extSamples}`);
        return true;
      },
      progress(): RenderBackendProgress {
        return {
          samples: extSamples,
          targetSamples: extTarget,
          converged: extSamples >= extTarget,
        };
      },
      dispose() {
        events.push("dispose");
      },
    };

    const factory: ExternalPathTracerFactory = jest.fn(() => externalBackend);
    registerExternalPathTracerFactory(factory);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 500);
    const { renderer } = createMockRenderer({ trackedScene: scene });

    const backend = new StudioPathTracerBackend(renderer, scene, { targetSamples: 12 });
    expect(factory).toHaveBeenCalledTimes(1);

    backend.resize(1280, 720, 2);
    backend.setTargetSamples(8);
    expect(backend.render(makeFrame(renderer, scene, camera, false))).toBe(true);
    expect(backend.progress()).toEqual({ samples: 1, targetSamples: 8, converged: false });
    backend.resetAccumulation();
    expect(backend.progress().samples).toBe(0);
    backend.dispose();

    expect(events).toEqual([
      "setTargetSamples:12",
      "resize:1280x720@2",
      "setTargetSamples:8",
      "render:1",
      "reset",
      "dispose",
    ]);
  });
});

describe("sampleCameraPath (kernel contract)", () => {
  const curvedPath: CameraPath = {
    id: "lobby-sweep",
    name: "Lobby Sweep",
    fps: 30,
    loop: false,
    keyframes: [
      {
        timeSec: 0,
        eyeMm: { x: 0, y: 0, z: 1600 },
        targetMm: { x: 5000, y: 0, z: 1500 },
        fovDeg: 45,
        easing: "linear",
        atmosphere: {
          useSolarTime: true,
          localTimeHours: 8,
          exposureOffset: -0.4,
          emitterDimmer: 0.2,
        },
      },
      {
        timeSec: 2,
        eyeMm: { x: 4000, y: 4000, z: 2000 },
        targetMm: { x: 5000, y: 2000, z: 1500 },
        fovDeg: 55,
        easing: "smoothstep",
        atmosphere: {
          useSolarTime: true,
          localTimeHours: 14,
          exposureOffset: 0.2,
          emitterDimmer: 0.6,
        },
      },
      {
        timeSec: 4,
        eyeMm: { x: 8000, y: 2000, z: 2400 },
        targetMm: { x: 5000, y: 4000, z: 1500 },
        fovDeg: 65,
        easing: "ease_in_out",
        atmosphere: {
          useSolarTime: true,
          localTimeHours: 20,
          exposureOffset: 0.8,
          emitterDimmer: 1.0,
        },
      },
      {
        timeSec: 6,
        eyeMm: { x: 10000, y: 6000, z: 1800 },
        targetMm: { x: 6000, y: 6000, z: 1500 },
        fovDeg: 45,
      },
    ],
  };

  it("interpolates Catmull-Rom trajectories and clamps non-looping boundaries", () => {
    expect(cameraPathDurationSec(curvedPath)).toBe(6);

    const start = sampleCameraPath(curvedPath, -2);
    expect(start.timeSec).toBe(0);
    expect(start.eyeMm).toEqual({ x: 0, y: 0, z: 1600 });
    expect(start.fovDeg).toBe(45);

    const end = sampleCameraPath(curvedPath, 99);
    expect(end.timeSec).toBe(6);
    expect(end.eyeMm).toEqual({ x: 10000, y: 6000, z: 1800 });

    // Exact keyframe hit at t = 2
    const kf1 = sampleCameraPath(curvedPath, 2);
    expect(kf1.eyeMm.x).toBeCloseTo(4000, 6);
    expect(kf1.eyeMm.y).toBeCloseTo(4000, 6);
    expect(kf1.fovDeg).toBeCloseTo(55, 6);

    // Midpoint at t = 3 lies on a smooth curved spline (not strictly colinear)
    const mid = sampleCameraPath(curvedPath, 3);
    expect(mid.eyeMm.x).toBeGreaterThan(4000);
    expect(mid.eyeMm.x).toBeLessThan(8000);
    expect(mid.fovDeg).toBeCloseTo(60, 6);
  });

  it("applies linear, smoothstep, and ease_in_out easing curves distinctly", () => {
    const makeSingleSeg = (easing: "linear" | "smoothstep" | "ease_in_out"): CameraPath => ({
      id: `ease-${easing}`,
      name: `Ease ${easing}`,
      fps: 30,
      loop: false,
      keyframes: [
        {
          timeSec: 0,
          eyeMm: { x: 0, y: 0, z: 0 },
          targetMm: { x: 1000, y: 0, z: 0 },
          fovDeg: 40,
          easing,
        },
        {
          timeSec: 4,
          eyeMm: { x: 4000, y: 0, z: 0 },
          targetMm: { x: 1000, y: 0, z: 0 },
          fovDeg: 80,
        },
      ],
    });

    // At u = 0.25 (t = 1s): linear=0.25, smoothstep=0.15625, ease_in_out=0.125
    const lin = sampleCameraPath(makeSingleSeg("linear"), 1);
    const smooth = sampleCameraPath(makeSingleSeg("smoothstep"), 1);
    const ease = sampleCameraPath(makeSingleSeg("ease_in_out"), 1);

    expect(lin.fovDeg).toBeCloseTo(40 + 40 * 0.25, 6);
    expect(smooth.fovDeg).toBeCloseTo(40 + 40 * 0.15625, 6);
    expect(ease.fovDeg).toBeCloseTo(40 + 40 * 0.125, 6);
    expect(ease.fovDeg).toBeLessThan(smooth.fovDeg);
    expect(smooth.fovDeg).toBeLessThan(lin.fovDeg);
  });

  it("wraps loop paths seamlessly and interpolates solar localTimeHours and exposureOffset continuously", () => {
    const loopingPath: CameraPath = {
      ...curvedPath,
      loop: true,
    };

    const at1 = sampleCameraPath(loopingPath, 1);
    const at7 = sampleCameraPath(loopingPath, 7); // 1 + 6s loop wrap
    const atNeg5 = sampleCameraPath(loopingPath, -5); // -5 + 6s loop wrap

    expect(at7.timeSec).toBeCloseTo(1, 6);
    expect(at7.eyeMm.x).toBeCloseTo(at1.eyeMm.x, 6);
    expect(at7.eyeMm.y).toBeCloseTo(at1.eyeMm.y, 6);
    expect(atNeg5.timeSec).toBeCloseTo(1, 6);
    expect(atNeg5.eyeMm.x).toBeCloseTo(at1.eyeMm.x, 6);

    // Continuous solar time & exposure interpolation at t = 1s (midpoint of 8h/-0.4 -> 14h/+0.2)
    expect(at1.atmosphere?.localTimeHours).toBeCloseTo(11, 6);
    expect(at1.atmosphere?.exposureOffset).toBeCloseTo(-0.1, 6);
    expect(at1.atmosphere?.emitterDimmer).toBeCloseTo(0.4, 6);
  });

  it("lerps every numeric atmosphere field and switches flags and presets only at a key", () => {
    const startAtmosphere: ViewAtmosphere = {
      lightingPreset: "morning",
      useSolarTime: false,
      localTimeHours: 8,
      dayOfYear: 100,
      hdriMode: "golden_hour",
      hdriUri: null,
      hdriIntensity: 0.4,
      hdriRotationDeg: -30,
      hdriAsBackground: false,
      exposureOffset: -1.0,
      emitterDimmer: 0.2,
      emitterColorTempK: 2700,
      interiorSpotShadows: false,
      siteContext: { terrain: true, imagery: false, massing: true, scatter: false },
    };
    const endAtmosphere: ViewAtmosphere = {
      lightingPreset: "evening",
      useSolarTime: true,
      localTimeHours: 20,
      dayOfYear: 200,
      hdriMode: "custom",
      hdriUri: "preset:dusk_city",
      hdriIntensity: 2.0,
      hdriRotationDeg: 90,
      hdriAsBackground: true,
      exposureOffset: 1.0,
      emitterDimmer: 1.8,
      emitterColorTempK: 5700,
      interiorSpotShadows: true,
      siteContext: { terrain: false, imagery: true, massing: false, scatter: true },
    };
    const path: CameraPath = {
      id: "atmosphere-blend",
      name: "Atmosphere Blend",
      fps: 30,
      loop: false,
      keyframes: [
        {
          timeSec: 0,
          eyeMm: { x: 0, y: 0, z: 1600 },
          targetMm: { x: 5000, y: 0, z: 1500 },
          fovDeg: 45,
          easing: "linear",
          atmosphere: startAtmosphere,
        },
        {
          timeSec: 4,
          eyeMm: { x: 4000, y: 0, z: 1600 },
          targetMm: { x: 5000, y: 0, z: 1500 },
          fovDeg: 45,
          easing: "linear",
          atmosphere: endAtmosphere,
        },
      ],
    };

    // Exact start keyframe
    expect(sampleCameraPath(path, 0).atmosphere).toEqual(startAtmosphere);

    // At timeSec = 1 (u = 0.25), 1.015 (u = 0.25375, rounds down), 1.025 (u = 0.25625, rounds up),
    // 2 (u = 0.5), and 3.96 (u = 0.99): every numeric field interpolates smoothly while flags,
    // presets, and URIs hold key 0.
    for (const [timeSec, u, expectedDay, expectedTempK] of [
      [1, 0.25, 125, 3450],
      [1.015, 0.25375, 125, 3461],
      [1.025, 0.25625, 126, 3469],
      [2, 0.5, 150, 4200],
      [3.96, 0.99, 199, 5670],
    ] as const) {
      const atm = sampleCameraPath(path, timeSec).atmosphere!;
      expect(atm.localTimeHours).toBeCloseTo(8 + 12 * u, 6);
      expect(atm.dayOfYear).toBe(expectedDay);
      expect(Number.isInteger(atm.dayOfYear)).toBe(true);
      expect(atm.hdriIntensity).toBeCloseTo(0.4 + 1.6 * u, 6);
      expect(atm.hdriRotationDeg).toBeCloseTo(-30 + 120 * u, 6);
      expect(atm.exposureOffset).toBeCloseTo(-1.0 + 2.0 * u, 6);
      expect(atm.emitterDimmer).toBeCloseTo(0.2 + 1.6 * u, 6);
      expect(atm.emitterColorTempK).toBe(expectedTempK);
      expect(Number.isInteger(atm.emitterColorTempK)).toBe(true);

      expect(atm.lightingPreset).toBe("morning");
      expect(atm.useSolarTime).toBe(false);
      expect(atm.hdriMode).toBe("golden_hour");
      expect(atm.hdriUri).toBeNull();
      expect(atm.hdriAsBackground).toBe(false);
      expect(atm.interiorSpotShadows).toBe(false);
      expect(atm.siteContext).toEqual(startAtmosphere.siteContext);
    }

    // Exact end keyframe switches flags, presets, and URIs to key 1
    expect(sampleCameraPath(path, 4).atmosphere).toEqual(endAtmosphere);
  });

  it("holds key values when optional atmosphere fields are present on only one key", () => {
    const path: CameraPath = {
      id: "atmosphere-partial",
      name: "Atmosphere Partial",
      fps: 30,
      loop: false,
      keyframes: [
        {
          timeSec: 0,
          eyeMm: { x: 0, y: 0, z: 1600 },
          targetMm: { x: 5000, y: 0, z: 1500 },
          fovDeg: 45,
          easing: "linear",
          atmosphere: { hdriIntensity: 0.5, emitterColorTempK: 3000 },
        },
        {
          timeSec: 2,
          eyeMm: { x: 2000, y: 0, z: 1600 },
          targetMm: { x: 5000, y: 0, z: 1500 },
          fovDeg: 45,
          easing: "linear",
          atmosphere: { dayOfYear: 250, hdriRotationDeg: 45, emitterColorTempK: null },
        },
        {
          timeSec: 4,
          eyeMm: { x: 4000, y: 0, z: 1600 },
          targetMm: { x: 5000, y: 0, z: 1500 },
          fovDeg: 45,
          easing: "linear",
          atmosphere: { emitterColorTempK: 4200 },
        },
      ],
    };

    const nearEnd = sampleCameraPath(path, 1.9).atmosphere!;
    expect(nearEnd.hdriIntensity).toBe(0.5);
    expect(nearEnd.dayOfYear).toBeUndefined();
    expect(nearEnd.hdriRotationDeg).toBeUndefined();
    expect(nearEnd.emitterColorTempK).toBe(3000);

    const atEnd = sampleCameraPath(path, 2).atmosphere!;
    expect(atEnd.hdriIntensity).toBeUndefined();
    expect(atEnd.dayOfYear).toBe(250);
    expect(atEnd.hdriRotationDeg).toBe(45);
    expect(atEnd.emitterColorTempK).toBeNull();

    // null -> number holds null until arriving at key 2
    expect(sampleCameraPath(path, 3.9).atmosphere?.emitterColorTempK).toBeNull();
    expect(sampleCameraPath(path, 4).atmosphere?.emitterColorTempK).toBe(4200);
  });

  it("preserves single-snapshot atmosphere fallback and wraps looping paths back to key 0", () => {
    const firstAtm: ViewAtmosphere = { lightingPreset: "morning", hdriIntensity: 0.4 };
    const lastAtm: ViewAtmosphere = { lightingPreset: "night", hdriIntensity: 1.6 };
    const oneSidedPath: CameraPath = {
      id: "atmosphere-one-sided",
      name: "Atmosphere One Sided",
      fps: 30,
      loop: false,
      keyframes: [
        { timeSec: 0, eyeMm: { x: 0, y: 0, z: 1600 }, targetMm: { x: 1000, y: 0, z: 1500 }, fovDeg: 45 },
        { timeSec: 2, eyeMm: { x: 2000, y: 0, z: 1600 }, targetMm: { x: 1000, y: 0, z: 1500 }, fovDeg: 45, atmosphere: firstAtm },
        { timeSec: 4, eyeMm: { x: 4000, y: 0, z: 1600 }, targetMm: { x: 1000, y: 0, z: 1500 }, fovDeg: 45 },
      ],
    };
    // Only key 1 carries atmosphere: both adjacent segments fall back to key 1's snapshot.
    expect(sampleCameraPath(oneSidedPath, 0).atmosphere).toEqual(firstAtm);
    expect(sampleCameraPath(oneSidedPath, 1).atmosphere).toEqual(firstAtm);
    expect(sampleCameraPath(oneSidedPath, 3).atmosphere).toEqual(firstAtm);
    expect(sampleCameraPath(oneSidedPath, 4).atmosphere).toEqual(firstAtm);

    const loopingPath: CameraPath = {
      id: "atmosphere-loop",
      name: "Atmosphere Loop",
      fps: 30,
      loop: true,
      keyframes: [
        { timeSec: 0, eyeMm: { x: 0, y: 0, z: 1600 }, targetMm: { x: 1000, y: 0, z: 1500 }, fovDeg: 45, easing: "linear", atmosphere: firstAtm },
        { timeSec: 4, eyeMm: { x: 4000, y: 0, z: 1600 }, targetMm: { x: 1000, y: 0, z: 1500 }, fovDeg: 45, easing: "linear", atmosphere: lastAtm },
      ],
    };
    // Just before wrap holds key 0's discrete preset; exact wrap returns key 0.
    const beforeWrap = sampleCameraPath(loopingPath, 3.96).atmosphere!;
    expect(beforeWrap.lightingPreset).toBe("morning");
    expect(beforeWrap.hdriIntensity).toBeCloseTo(0.4 + 1.2 * 0.99, 6);
    expect(sampleCameraPath(loopingPath, 4).atmosphere).toEqual(firstAtm);
  });
});

describe("clampStillDimensions", () => {
  it("preserves exact dimensions when within maxTextureSize", () => {
    expect(clampStillDimensions(1920, 1080, 4096)).toEqual({ width: 1920, height: 1080 });
    expect(clampStillDimensions(4096, 2048, 4096)).toEqual({ width: 4096, height: 2048 });
  });

  it("clamps oversized landscape and portrait dimensions while preserving aspect ratio", () => {
    const landscape = clampStillDimensions(8000, 4000, 4096);
    expect(landscape).toEqual({ width: 4096, height: 2048 });
    expect(landscape.width / landscape.height).toBeCloseTo(2, 6);

    const portrait = clampStillDimensions(3000, 6000, 2048);
    expect(portrait).toEqual({ width: 1024, height: 2048 });
    expect(portrait.width / portrait.height).toBeCloseTo(0.5, 6);

    const uhdOn2k = clampStillDimensions(3840, 2160, 2048);
    expect(uhdOn2k).toEqual({ width: 2048, height: 1152 });
    expect(uhdOn2k.width / uhdOn2k.height).toBeCloseTo(16 / 9, 4);
  });
});

describe("captureViewerStill", () => {
  // Valid 1x1 transparent PNG data URL
  const TINY_PNG_DATA_URL =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

  function createStillHost(opts?: {
    readonly maxTextureSize?: number;
    readonly onRenderFrame?: (sampleCall: number, dirty: boolean) => void;
  }): {
    readonly host: StillCaptureHost;
    readonly state: {
      width: number;
      height: number;
      pixelRatio: number;
      backendId: string | null;
      cameraPose: StillCameraPose;
      atmosphere: ViewAtmosphere | undefined;
      targetSamples: number;
      renderCalls: number;
      resetCalls: number;
    };
    readonly camera: THREE.PerspectiveCamera;
  } {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 800 / 600, 0.1, 500);
    const state = {
      width: 800,
      height: 600,
      pixelRatio: 2,
      backendId: "viewer.realistic" as string | null,
      cameraPose: {
        eyeMm: { x: 1000, y: 2000, z: 1600 },
        targetMm: { x: 5000, y: 2000, z: 1500 },
        fovDeg: 45,
      } as StillCameraPose,
      atmosphere: { lightingPreset: "noon", exposureOffset: 0 } as ViewAtmosphere | undefined,
      targetSamples: 32,
      renderCalls: 0,
      resetCalls: 0,
    };

    const { renderer } = createMockRenderer({
      maxTextureSize: opts?.maxTextureSize ?? 2048,
      canvas: {
        toDataURL: (type?: string) =>
          type === "image/jpeg"
            ? "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/"
            : TINY_PNG_DATA_URL,
      },
    });

    const host: StillCaptureHost = {
      renderer,
      scene,
      camera,
      getSize: () => ({
        width: state.width,
        height: state.height,
        pixelRatio: state.pixelRatio,
      }),
      setSize: (w: number, h: number, pr?: number) => {
        state.width = w;
        state.height = h;
        if (pr !== undefined) state.pixelRatio = pr;
      },
      getBackendId: () => state.backendId,
      applyBackend: (id: string | null) => {
        state.backendId = id;
      },
      setBackendTargetSamples: (n: number) => {
        state.targetSamples = n;
      },
      resetAccumulation: () => {
        state.resetCalls += 1;
      },
      getCameraPose: () => ({ ...state.cameraPose }),
      applyCameraPose: (pose: StillCameraPose) => {
        state.cameraPose = { ...pose };
      },
      getAtmosphere: () => state.atmosphere,
      applyAtmosphere: (atmo: ViewAtmosphere | undefined) => {
        state.atmosphere = atmo;
      },
      renderSingleFrame: (frameOpts) => {
        state.renderCalls += 1;
        opts?.onRenderFrame?.(state.renderCalls, Boolean(frameOpts?.dirty));
      },
    };

    return { host, state, camera };
  }

  it("accumulates multi-sample progress, clamps dimensions, encodes blob, and restores host state", async () => {
    const dirtyFlags: boolean[] = [];
    const { host, state, camera } = createStillHost({
      maxTextureSize: 2048,
      onRenderFrame: (_call, dirty) => {
        dirtyFlags.push(dirty);
      },
    });

    const progressEvents: StillCaptureProgress[] = [];
    const result = await captureViewerStill(
      host,
      {
        width: 3840,
        height: 2160,
        format: "png",
        samples: 5,
        backendId: "viewer.pathtracer",
        eyeMm: { x: 9000, y: 9000, z: 3000 },
        targetMm: { x: 0, y: 0, z: 1200 },
        fovDeg: 60,
        atmosphere: { lightingPreset: "evening", exposureOffset: 0.35 },
        filename: "lobby-hero",
      },
      { onProgress: (p) => progressEvents.push(p) },
    );

    // Output clamped to maxTextureSize 2048 preserving 16:9 aspect
    expect(result.width).toBe(2048);
    expect(result.height).toBe(1152);
    expect(result.format).toBe("png");
    expect(result.samples).toBe(5);
    expect(result.filename).toBe("lobby-hero.png");
    expect(result.blob).toBeInstanceOf(Blob);
    expect(result.blob.size).toBeGreaterThan(0);
    expect(result.dataUrl).toBe(TINY_PNG_DATA_URL);
    expect(result.durationMs).toBeGreaterThanOrEqual(0);

    // Sample dirty flags: only first sample is dirty
    expect(dirtyFlags).toEqual([true, false, false, false, false]);
    expect(state.renderCalls).toBe(5);
    expect(state.resetCalls).toBe(1);

    // Progress phases & monotonically increasing fractions
    expect(progressEvents.map((e) => e.phase)).toEqual([
      "preparing",
      "rendering",
      "rendering",
      "rendering",
      "rendering",
      "rendering",
      "encoding",
      "complete",
    ]);
    expect(progressEvents[1]?.fraction).toBeCloseTo(0.2, 6);
    expect(progressEvents[5]?.fraction).toBeCloseTo(1.0, 6);

    // Original host state fully restored
    expect(state.width).toBe(800);
    expect(state.height).toBe(600);
    expect(state.pixelRatio).toBe(2);
    expect(state.backendId).toBe("viewer.realistic");
    expect(state.cameraPose.eyeMm).toEqual({ x: 1000, y: 2000, z: 1600 });
    expect(state.atmosphere).toEqual({ lightingPreset: "noon", exposureOffset: 0 });
    expect(camera.aspect).toBeCloseTo(800 / 600, 6);
    expect(camera.fov).toBe(45);
  });

  it("aborts cleanly via AbortSignal mid-accumulation and still restores original host state", async () => {
    const controller = new AbortController();
    const { host, state, camera } = createStillHost({
      maxTextureSize: 4096,
      onRenderFrame: (call) => {
        if (call === 2) {
          controller.abort();
        }
      },
    });

    await expect(
      captureViewerStill(
        host,
        {
          width: 1920,
          height: 1080,
          format: "jpeg",
          samples: 8,
          backendId: "viewer.pathtracer",
          eyeMm: { x: 5000, y: 5000, z: 2500 },
          targetMm: { x: 1000, y: 1000, z: 1000 },
          atmosphere: { lightingPreset: "dusk" },
        },
        { signal: controller.signal },
      ),
    ).rejects.toMatchObject({ name: "AbortError" });

    // Stopped after sample 2 (never ran all 8 samples)
    expect(state.renderCalls).toBe(2);

    // Every mutated host property was restored in finally {}
    expect(state.width).toBe(800);
    expect(state.height).toBe(600);
    expect(state.pixelRatio).toBe(2);
    expect(state.backendId).toBe("viewer.realistic");
    expect(state.cameraPose.eyeMm).toEqual({ x: 1000, y: 2000, z: 1600 });
    expect(state.atmosphere).toEqual({ lightingPreset: "noon", exposureOffset: 0 });
    expect(camera.aspect).toBeCloseTo(800 / 600, 6);
  });
});

describe("buildCameraPathFromViews and recordCameraFlythrough", () => {
  it("builds a smooth CameraPath from saved 3D views and ignores views lacking cameras", () => {
    expect(buildCameraPathFromViews([])).toBeNull();
    expect(
      buildCameraPathFromViews([
        { id: "plan-1", name: "Level 1 Plan" },
        {
          id: "v1",
          name: "Only One 3D View",
          camera: {
            eye: { x: 0, y: 0, z: 1600 },
            target: { x: 3000, y: 0, z: 1500 },
          },
        },
      ]),
    ).toBeNull();

    const path = buildCameraPathFromViews(
      [
        { id: "plan-skip", name: "Plan Without 3D Camera" },
        {
          id: "v1",
          name: "Entry Morning",
          camera: {
            eye: { x: 0, y: 0, z: 1600 },
            target: { x: 4000, y: 0, z: 1500 },
            fovDeg: 45,
          },
          atmosphere: { useSolarTime: true, localTimeHours: 9, exposureOffset: 0 },
        },
        {
          id: "v2",
          name: "Atrium Afternoon",
          camera: {
            eye: { x: 6000, y: 4000, z: 2200 },
            target: { x: 4000, y: 2000, z: 1500 },
            fovDeg: 55,
          },
          atmosphere: { useSolarTime: true, localTimeHours: 15, exposureOffset: 0.3 },
        },
        {
          id: "v3",
          name: "Roof Dusk",
          camera: {
            eye: { x: 12000, y: 8000, z: 5000 },
            target: { x: 5000, y: 3000, z: 1500 },
            fovDeg: 200, // clamped to 110
          },
          atmosphere: { useSolarTime: true, localTimeHours: 19, exposureOffset: 0.6 },
        },
      ],
      {
        id: "showcase-tour",
        name: "Showcase Tour",
        secondsPerSegment: 3,
        fps: 24,
        loop: true,
      },
    );

    expect(path).not.toBeNull();
    expect(path!.id).toBe("showcase-tour");
    expect(path!.name).toBe("Showcase Tour");
    expect(path!.fps).toBe(24);
    expect(path!.loop).toBe(true);
    expect(path!.keyframes).toHaveLength(3);
    expect(path!.keyframes.map((k) => k.timeSec)).toEqual([0, 3, 6]);
    expect(path!.keyframes[2]?.fovDeg).toBe(110);
    expect(path!.keyframes[0]?.atmosphere?.localTimeHours).toBe(9);
    expect(path!.keyframes[2]?.atmosphere?.localTimeHours).toBe(19);
  });

  it("exports an ordered PNG frame sequence in headless Node and restores original host state", async () => {
    const path = buildCameraPathFromViews(
      [
        {
          id: "v1",
          name: "Start",
          camera: {
            eye: { x: 0, y: 0, z: 1600 },
            target: { x: 5000, y: 0, z: 1500 },
            fovDeg: 45,
          },
          atmosphere: { useSolarTime: true, localTimeHours: 8, exposureOffset: -0.2 },
        },
        {
          id: "v2",
          name: "Finish",
          camera: {
            eye: { x: 10000, y: 0, z: 1600 },
            target: { x: 5000, y: 0, z: 1500 },
            fovDeg: 65,
          },
          atmosphere: { useSolarTime: true, localTimeHours: 16, exposureOffset: 0.4 },
        },
      ],
      { secondsPerSegment: 1, fps: 10, loop: false },
    )!;

    const appliedPoses: SampledCameraPose[] = [];
    const appliedAtmospheres: Array<ViewAtmosphere | undefined> = [];
    const progress: FlythroughProgress[] = [];

    let size = { width: 1024, height: 768, pixelRatio: 2 };
    let currentPose: SampledCameraPose = {
      timeSec: 0,
      eyeMm: { x: -500, y: -500, z: 1500 },
      targetMm: { x: 0, y: 0, z: 1500 },
      fovDeg: 50,
    };
    let currentAtmosphere: ViewAtmosphere | undefined = { lightingPreset: "noon" };
    let frameCounter = 0;

    const mockCanvas = {
      toDataURL: () => `data:image/png;base64,FRAME_${frameCounter}`,
    } as unknown as HTMLCanvasElement;

    const host: FlythroughHost = {
      getSize: () => ({ ...size }),
      setSize: (w, h, pr) => {
        size = { width: w, height: h, pixelRatio: pr ?? size.pixelRatio };
      },
      getCameraPose: () => ({
        eyeMm: currentPose.eyeMm,
        targetMm: currentPose.targetMm,
        fovDeg: currentPose.fovDeg,
      }),
      applyCameraPose: (pose) => {
        currentPose = pose;
        appliedPoses.push(pose);
      },
      getAtmosphere: () => currentAtmosphere,
      applyAtmosphere: (atmo) => {
        currentAtmosphere = atmo;
        appliedAtmospheres.push(atmo);
      },
      renderFrame: () => {
        frameCounter += 1;
      },
      getCanvas: () => mockCanvas,
    };

    const result = await recordCameraFlythrough(host, path, {
      mode: "auto",
      width: 1280,
      height: 720,
      onProgress: (p) => progress.push(p),
    });

    // No MediaRecorder in Node -> clean fallback to "frames"
    expect(result.mode).toBe("frames");
    expect(result.frameCount).toBe(10);
    expect(result.durationSec).toBe(1);
    expect(result.fps).toBe(10);
    expect(result.frames).toHaveLength(10);
    expect(result.frames?.[0]).toEqual({
      index: 0,
      timeSec: 0,
      dataUrl: "data:image/png;base64,FRAME_1",
    });
    expect(result.frames?.[9]?.index).toBe(9);
    expect(result.frames?.[9]?.timeSec).toBeCloseTo(1, 6);
    expect(result.frames?.[9]?.dataUrl).toBe("data:image/png;base64,FRAME_10");

    // 10 recorded frames + 1 final restore call
    expect(appliedPoses).toHaveLength(11);
    expect(appliedPoses[0]?.eyeMm.x).toBeCloseTo(0, 6);
    expect(appliedPoses[9]?.eyeMm.x).toBeCloseTo(10000, 6);
    expect(appliedAtmospheres[0]?.localTimeHours).toBeCloseTo(8, 6);
    expect(appliedAtmospheres[9]?.localTimeHours).toBeCloseTo(16, 6);

    // Progress monotonically reached 1.0
    expect(progress).toHaveLength(10);
    expect(progress[9]?.fraction).toBeCloseTo(1, 6);
    expect(progress[9]?.mode).toBe("frames");

    // Host state cleanly restored
    expect(size).toEqual({ width: 1024, height: 768, pixelRatio: 2 });
    expect(currentPose.eyeMm).toEqual({ x: -500, y: -500, z: 1500 });
    expect(currentAtmosphere).toEqual({ lightingPreset: "noon" });
  });
});
