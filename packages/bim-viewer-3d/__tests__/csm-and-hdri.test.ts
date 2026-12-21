/**
 * @jest-environment node
 */
import * as THREE from "three";
import type { CSM, CSMParameters } from "three/examples/jsm/csm/CSM.js";
import {
  DEFAULT_CSM_CASCADES,
  DEFAULT_CSM_MAX_FAR_M,
  MIN_CSM_TEXTURES,
  SunCsmController,
  resolveCsmConfig,
} from "../src/csm-shadows";
import {
  BUILT_IN_HDRI_PRESETS,
  HdriEnvironmentLoader,
  buildProceduralHdriTexture,
  isSafeHdriUri,
  type PmremGeneratorLike,
} from "../src/hdri-environment";
import { SCENE_LIGHTING_PRESETS, SceneLightingController } from "../src/scene-lighting";

describe("resolveCsmConfig", () => {
  it("gates CSM activation by WebGL texture unit budget, quality tier, projection, and enabled flag", () => {
    expect(MIN_CSM_TEXTURES).toBe(14);
    expect(DEFAULT_CSM_CASCADES).toBe(3);
    expect(DEFAULT_CSM_MAX_FAR_M).toBe(120);

    const lowTex = resolveCsmConfig({
      quality: "high",
      isPerspective: true,
      maxTextures: 8,
    });
    expect(lowTex.active).toBe(false);

    const thirteenTex = resolveCsmConfig({
      quality: "standard",
      isPerspective: true,
      maxTextures: 13,
    });
    expect(thirteenTex.active).toBe(false);

    // 14 or 15 texture units: active, but capped at 2 cascades to leave sampler headroom
    const fourteenTex = resolveCsmConfig({
      quality: "standard",
      isPerspective: true,
      maxTextures: 14,
      cascades: 4,
    });
    expect(fourteenTex.active).toBe(true);
    expect(fourteenTex.cascades).toBe(2);
    expect(fourteenTex.shadowMapSize).toBe(1024);
    expect(fourteenTex.maxFarM).toBe(DEFAULT_CSM_MAX_FAR_M);

    const fifteenTex = resolveCsmConfig({
      quality: "high",
      isPerspective: true,
      maxTextures: 15,
      cascades: 3,
    });
    expect(fifteenTex.active).toBe(true);
    expect(fifteenTex.cascades).toBe(2);
    expect(fifteenTex.shadowMapSize).toBe(2048);

    // 16+ texture units: full cascade range [2, 4]
    const sixteenStandard = resolveCsmConfig({
      quality: "standard",
      isPerspective: true,
      maxTextures: 16,
    });
    expect(sixteenStandard.active).toBe(true);
    expect(sixteenStandard.cascades).toBe(3);
    expect(sixteenStandard.shadowMapSize).toBe(1024);

    const sixteenHigh = resolveCsmConfig({
      quality: "high",
      isPerspective: true,
      maxTextures: 16,
      cascades: 4,
      maxFarM: 250,
    });
    expect(sixteenHigh.active).toBe(true);
    expect(sixteenHigh.cascades).toBe(4);
    expect(sixteenHigh.shadowMapSize).toBe(2048);
    expect(sixteenHigh.maxFarM).toBe(250);

    // Disabled in draft quality, orthographic projection, or explicit enabled=false
    expect(
      resolveCsmConfig({ quality: "draft", isPerspective: true, maxTextures: 16 }).active,
    ).toBe(false);
    expect(
      resolveCsmConfig({ quality: "high", isPerspective: false, maxTextures: 16 }).active,
    ).toBe(false);
    expect(
      resolveCsmConfig({ enabled: false, quality: "high", isPerspective: true, maxTextures: 16 }).active,
    ).toBe(false);
  });

  it("clamps cascades to [2, 4] and maxFarM to [25, 400]", () => {
    const low = resolveCsmConfig({
      quality: "standard",
      isPerspective: true,
      maxTextures: 16,
      cascades: 1,
      maxFarM: 5,
    });
    expect(low.cascades).toBe(2);
    expect(low.maxFarM).toBe(25);

    const high = resolveCsmConfig({
      quality: "high",
      isPerspective: true,
      maxTextures: 16,
      cascades: 9,
      maxFarM: 9999,
    });
    expect(high.cascades).toBe(4);
    expect(high.maxFarM).toBe(400);
  });
});

describe("SunCsmController", () => {
  it("falls back gracefully without throwing when CSM is unavailable", () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 500);
    const controller = new SunCsmController({
      csmFactory: () => {
        throw new Error("CSM shader unavailable");
      },
    });

    const active = controller.sync({
      scene,
      camera,
      sunDirection: new THREE.Vector3(1, 2, 1),
      sunColorHex: 0xfff6ea,
      sunIntensity: 2.2,
      cascades: 3,
      maxFarM: 120,
      shadowMapSize: 1024,
      enabled: true,
    });

    expect(active).toBe(false);
    expect(controller.isActive()).toBe(false);
    expect(controller.cascadeCount()).toBe(0);

    const mat = new THREE.MeshStandardMaterial({ color: 0xcccccc });
    expect(() => controller.setupMaterial(mat)).not.toThrow();
    expect(() => controller.update()).not.toThrow();
    expect(() => controller.dispose()).not.toThrow();
    mat.dispose();
  });

  it("negates sunDirection for CSM, patches each material at most once in O(1), and updates frustums only on camera changes", () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.2, 400);

    let capturedParams: CSMParameters | null = null;
    let setupCalls = 0;
    let updateCalls = 0;
    let updateFrustumsCalls = 0;
    let removeCalls = 0;
    let disposeCalls = 0;
    let mapDisposeCalls = 0;

    const fakeLights = [0, 1, 2].map(() => {
      const light = new THREE.DirectionalLight(0xffffff, 1);
      (light.shadow as unknown as { map: { dispose: () => void } }).map = {
        dispose: () => {
          mapDisposeCalls += 1;
        },
      };
      return light;
    });

    const fakeCsm = {
      camera,
      parent: scene,
      cascades: 3,
      maxFar: 120,
      fade: false,
      lightDirection: new THREE.Vector3(),
      lightIntensity: 1,
      lights: fakeLights,
      setupMaterial: (material: THREE.Material) => {
        setupCalls += 1;
        material.defines = { ...(material.defines ?? {}), USE_CSM: 1 };
      },
      update: () => {
        updateCalls += 1;
      },
      updateFrustums: () => {
        updateFrustumsCalls += 1;
      },
      remove: () => {
        removeCalls += 1;
      },
      dispose: () => {
        disposeCalls += 1;
      },
    } as unknown as CSM;

    const controller = new SunCsmController({
      csmFactory: (params) => {
        capturedParams = params;
        if (params.lightDirection) {
          fakeCsm.lightDirection.copy(params.lightDirection);
        }
        return fakeCsm;
      },
    });

    const sunFromOrigin = new THREE.Vector3(10, 20, 10);
    const active = controller.sync({
      scene,
      camera,
      sunDirection: sunFromOrigin,
      sunColorHex: 0xffe4c4,
      sunIntensity: 2.1,
      cascades: 3,
      maxFarM: 120,
      shadowMapSize: 2048,
      enabled: true,
    });

    expect(active).toBe(true);
    expect(controller.isActive()).toBe(true);
    expect(controller.cascadeCount()).toBe(3);

    // CSM.lightDirection must point FROM light TOWARD origin (opposite of sunFromOrigin)
    expect(capturedParams).not.toBeNull();
    const expectedDir = sunFromOrigin.clone().normalize().negate();
    expect(fakeCsm.lightDirection.x).toBeCloseTo(expectedDir.x, 5);
    expect(fakeCsm.lightDirection.y).toBeCloseTo(expectedDir.y, 5);
    expect(fakeCsm.lightDirection.z).toBeCloseTo(expectedDir.z, 5);
    expect(fakeCsm.lightDirection.y).toBeLessThan(0);

    // Lights receive sun color and intensity
    for (const light of fakeLights) {
      expect(light.color.getHex()).toBe(0xffe4c4);
      expect(light.intensity).toBeCloseTo(2.1, 5);
    }

    // O(1) WeakSet idempotency: repeated setupMaterial on same material patches only once
    const matA = new THREE.MeshStandardMaterial({ color: 0xdddddd });
    const matB = new THREE.MeshPhysicalMaterial({ color: 0xffffff });
    controller.setupMaterial(matA);
    controller.setupMaterial(matA);
    controller.setupMaterial(matA);
    expect(setupCalls).toBe(1);

    controller.setupMaterial(matB);
    controller.setupMaterial(matB);
    expect(setupCalls).toBe(2);

    // update() skips updateFrustums() while camera projection parameters are unchanged
    const frustumsBefore = updateFrustumsCalls;
    const updatesBefore = updateCalls;
    controller.update();
    controller.update();
    expect(updateCalls).toBe(updatesBefore + 2);
    expect(updateFrustumsCalls).toBe(frustumsBefore);

    // Changing camera fov triggers exactly one updateFrustums()
    camera.fov = 50;
    controller.update();
    controller.update();
    expect(updateFrustumsCalls).toBe(frustumsBefore + 1);

    // dispose() removes lights, disposes shadow maps, and cleans up CSM
    controller.dispose();
    expect(controller.isActive()).toBe(false);
    expect(controller.cascadeCount()).toBe(0);
    expect(removeCalls).toBe(1);
    expect(disposeCalls).toBe(1);
    expect(mapDisposeCalls).toBe(3);

    // Subsequent calls after dispose are safe no-ops
    controller.setupMaterial(new THREE.MeshStandardMaterial());
    expect(setupCalls).toBe(2);

    matA.dispose();
    matB.dispose();
  });

  it("integrates with real Three.js CSM in headless Node and removes lights cleanly on dispose", () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 300);
    const controller = new SunCsmController();

    const active = controller.sync({
      scene,
      camera,
      sunDirection: new THREE.Vector3(0.5, 0.8, 0.3),
      sunColorHex: 0xfff6ea,
      sunIntensity: 2.0,
      cascades: 3,
      maxFarM: 120,
      shadowMapSize: 1024,
      enabled: true,
    });

    expect(active).toBe(true);
    expect(controller.isActive()).toBe(true);
    expect(controller.cascadeCount()).toBe(3);
    const dirLights = scene.children.filter((c) => c instanceof THREE.DirectionalLight);
    expect(dirLights.length).toBe(3);

    const mat = new THREE.MeshStandardMaterial({ color: 0xe0e0e0 });
    controller.setupMaterial(mat);
    expect(mat.defines?.USE_CSM).toBe(1);
    expect(mat.defines?.CSM_CASCADES).toBe(3);

    controller.update();
    controller.dispose();

    expect(controller.isActive()).toBe(false);
    expect(scene.children.filter((c) => c instanceof THREE.DirectionalLight).length).toBe(0);
    mat.dispose();
  });
});

describe("isSafeHdriUri", () => {
  it("rejects unsafe protocols, protocol-relative paths, and unknown presets", () => {
    expect(isSafeHdriUri("javascript:alert(1)")).toBe(false);
    expect(isSafeHdriUri("http://example.com/sky.hdr")).toBe(false);
    expect(isSafeHdriUri("file:///etc/passwd")).toBe(false);
    expect(isSafeHdriUri("//evil.example/sky.hdr")).toBe(false);
    expect(isSafeHdriUri("preset:unknown_sky")).toBe(false);
    expect(isSafeHdriUri("data:text/html;base64,PHNjcmlwdD4=")).toBe(false);
    expect(isSafeHdriUri("")).toBe(false);
    expect(isSafeHdriUri("https://example.com/has space.hdr")).toBe(false);
  });

  it("accepts https://, root-relative /..., built-in preset:*, and base64 octet-stream data URIs", () => {
    expect(isSafeHdriUri("https://cdn.example.com/env/sky_2k.hdr")).toBe(true);
    expect(isSafeHdriUri("https://cdn.example.com/env/studio.exr?v=1")).toBe(true);
    expect(isSafeHdriUri("/assets/sky.hdr")).toBe(true);
    expect(isSafeHdriUri("preset:overcast")).toBe(true);
    expect(isSafeHdriUri("preset:golden_hour")).toBe(true);
    expect(isSafeHdriUri("preset:studio")).toBe(true);
    expect(isSafeHdriUri("data:application/octet-stream;base64,AAECAwQF")).toBe(true);
  });
});

describe("buildProceduralHdriTexture", () => {
  it("produces finite, calibrated HDR radiance (max <= 3.0, mean in [0.15, 1.4]) for all built-in presets", () => {
    expect(BUILT_IN_HDRI_PRESETS).toEqual(["overcast", "golden_hour", "studio"]);

    for (const preset of BUILT_IN_HDRI_PRESETS) {
      const tex = buildProceduralHdriTexture(preset, 64, 32);
      expect(tex).toBeInstanceOf(THREE.DataTexture);
      expect(tex.mapping).toBe(THREE.EquirectangularReflectionMapping);
      expect(tex.colorSpace).toBe(THREE.LinearSRGBColorSpace);
      expect(tex.type).toBe(THREE.FloatType);
      expect(tex.format).toBe(THREE.RGBAFormat);

      const img = tex.image as { width: number; height: number; data: Float32Array };
      expect(img.width).toBe(64);
      expect(img.height).toBe(32);
      expect(img.data).toBeInstanceOf(Float32Array);
      expect(img.data.length).toBe(64 * 32 * 4);

      let maxRgb = -Infinity;
      let minRgb = Infinity;
      let sumRgb = 0;
      const pixelCount = img.width * img.height;

      for (let i = 0; i < pixelCount; i++) {
        const base = i * 4;
        const r = img.data[base] ?? Number.NaN;
        const g = img.data[base + 1] ?? Number.NaN;
        const b = img.data[base + 2] ?? Number.NaN;
        const a = img.data[base + 3] ?? Number.NaN;

        expect(Number.isFinite(r)).toBe(true);
        expect(Number.isFinite(g)).toBe(true);
        expect(Number.isFinite(b)).toBe(true);
        expect(a).toBe(1.0);

        maxRgb = Math.max(maxRgb, r, g, b);
        minRgb = Math.min(minRgb, r, g, b);
        sumRgb += (r + g + b) / 3;
      }

      const meanRgb = sumRgb / pixelCount;
      expect(minRgb).toBeGreaterThanOrEqual(0.15);
      expect(maxRgb).toBeLessThanOrEqual(3.0);
      expect(maxRgb).toBeLessThanOrEqual(1.8 + 1e-5);
      expect(meanRgb).toBeGreaterThanOrEqual(0.15);
      expect(meanRgb).toBeLessThanOrEqual(1.4);

      tex.dispose();
    }
  });
});

describe("HdriEnvironmentLoader", () => {
  function makeMockPmremFactory(): {
    readonly factory: (renderer: THREE.WebGLRenderer) => PmremGeneratorLike;
    readonly stats: { baked: number; disposedTargets: number; disposedGenerators: number };
  } {
    const stats = { baked: 0, disposedTargets: 0, disposedGenerators: 0 };
    const factory = (): PmremGeneratorLike => ({
      fromEquirectangular: () => {
        stats.baked += 1;
        const rt = new THREE.WebGLRenderTarget(16, 16);
        const origDispose = rt.dispose.bind(rt);
        rt.dispose = () => {
          stats.disposedTargets += 1;
          origDispose();
        };
        return rt;
      },
      dispose: () => {
        stats.disposedGenerators += 1;
      },
    });
    return { factory, stats };
  }

  it("resolves built-in presets synchronously, reuses cached textures, and disposes cleanly", async () => {
    const { factory, stats } = makeMockPmremFactory();
    const fakeRenderer = {} as unknown as THREE.WebGLRenderer;
    const loader = new HdriEnvironmentLoader({ pmremFactory: factory });

    const overcast1 = loader.loadPreset("overcast", fakeRenderer);
    const overcast2 = loader.loadPreset("overcast", fakeRenderer);
    const overcastAsync = await loader.load("preset:overcast", fakeRenderer);
    const golden = await loader.load("preset:golden_hour", fakeRenderer);
    const studio = await loader.load("preset:studio", fakeRenderer);

    expect(overcast1).not.toBeNull();
    expect(overcast2).toBe(overcast1);
    expect(overcastAsync).toBe(overcast1);
    expect(golden).not.toBeNull();
    expect(studio).not.toBeNull();
    expect(stats.baked).toBe(3);
    expect(loader.getCacheSize()).toBe(3);
    expect(loader.hasCached("preset:overcast")).toBe(true);

    // Unsafe URI is rejected cleanly without baking
    expect(await loader.load("javascript:alert(1)", fakeRenderer)).toBeNull();
    expect(stats.baked).toBe(3);

    loader.dispose();
    expect(loader.isDisposed()).toBe(true);
    expect(loader.getCacheSize()).toBe(0);
    expect(stats.disposedTargets).toBe(3);
    expect(stats.disposedGenerators).toBe(1);
    expect(await loader.load("preset:overcast", fakeRenderer)).toBeNull();
  });

  it("deduplicates concurrent loads, routes .hdr vs .exr, and evicts LRU render targets", async () => {
    const { factory, stats } = makeMockPmremFactory();
    const fakeRenderer = {} as unknown as THREE.WebGLRenderer;
    let hdrCalls = 0;
    let exrCalls = 0;

    const loader = new HdriEnvironmentLoader({
      maxEntries: 2,
      pmremFactory: factory,
      hdrLoader: async () => {
        hdrCalls += 1;
        return buildProceduralHdriTexture("overcast", 16, 8);
      },
      exrLoader: async () => {
        exrCalls += 1;
        return buildProceduralHdriTexture("studio", 16, 8);
      },
    });

    // Concurrent calls for the same .hdr URI share one in-flight load
    const [a1, a2] = await Promise.all([
      loader.load("https://cdn.example.com/a.hdr", fakeRenderer),
      loader.load("https://cdn.example.com/a.hdr", fakeRenderer),
    ]);
    expect(a1).not.toBeNull();
    expect(a2).toBe(a1);
    expect(hdrCalls).toBe(1);
    expect(exrCalls).toBe(0);

    // .exr routes to exrLoader
    const b1 = await loader.load("/assets/b.exr", fakeRenderer);
    expect(b1).not.toBeNull();
    expect(exrCalls).toBe(1);
    expect(loader.getCacheSize()).toBe(2);

    // Touch a.hdr so b.exr becomes LRU, then load c.hdr -> evicts b.exr
    await loader.load("https://cdn.example.com/a.hdr", fakeRenderer);
    await loader.load("https://cdn.example.com/c.hdr", fakeRenderer);
    expect(loader.getCacheSize()).toBe(2);
    expect(loader.hasCached("https://cdn.example.com/a.hdr")).toBe(true);
    expect(loader.hasCached("/assets/b.exr")).toBe(false);
    expect(loader.hasCached("https://cdn.example.com/c.hdr")).toBe(true);
    expect(stats.disposedTargets).toBe(1);

    loader.dispose();
    expect(stats.disposedTargets).toBe(3);
  });

  it("applies scene environment, clamps intensity to [0, 3], rotates Y-axis, and optionally sets background", async () => {
    const loader = new HdriEnvironmentLoader();
    const scene = new THREE.Scene();

    const tex = await loader.apply({
      scene,
      uri: "preset:golden_hour",
      intensity: 9.5,
      rotationDeg: 90,
      asBackground: false,
    });

    expect(tex).not.toBeNull();
    expect(scene.environment).toBe(tex);
    expect(scene.environmentIntensity).toBe(3);
    expect(scene.environmentRotation.y).toBeCloseTo(Math.PI / 2, 5);
    expect(scene.background).toBeNull();

    await loader.apply({
      scene,
      uri: "preset:studio",
      intensity: -2,
      rotationDeg: 180,
      asBackground: true,
    });

    expect(scene.environment).not.toBeNull();
    expect(scene.environmentIntensity).toBe(0);
    expect(scene.environmentRotation.y).toBeCloseTo(Math.PI, 5);
    expect(scene.background).toBe(scene.environment);
    expect(scene.backgroundRotation.y).toBeCloseTo(Math.PI, 5);

    loader.dispose();
  });
});

/**
 * Three's CSM fragment chunk walks every shadow-casting directional light
 * (`NUM_DIR_LIGHT_SHADOWS`) and reads `CSM_cascades[i]`, an array sized by
 * `CSM_CASCADES`. One extra shadow-casting directional light beside the
 * cascades makes every CSM material fail to compile ("array index out of
 * range"). These tests pin the invariant on the shared lighting code.
 */
describe("CSM directional shadow invariant", () => {
  /** The lights three's WebGLLights would count into NUM_DIR_LIGHT_SHADOWS. */
  function shadowCastingDirectionalLights(scene: THREE.Scene): THREE.DirectionalLight[] {
    const out: THREE.DirectionalLight[] = [];
    scene.traverseVisible((obj) => {
      if (obj instanceof THREE.DirectionalLight && obj.castShadow) out.push(obj);
    });
    return out;
  }

  function rig() {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 300);
    const sun = new THREE.DirectionalLight(0xfff6ea, 2.2);
    sun.castShadow = true;
    const fill = new THREE.DirectionalLight(0xdfe8ff, 0.5);
    scene.add(sun, fill);
    const lighting = new SceneLightingController(
      { toneMappingExposure: 1 } as unknown as THREE.WebGLRenderer,
      scene,
      new THREE.HemisphereLight(),
      sun,
      fill,
      new THREE.Group(),
      null,
      new THREE.Color(0xffffff),
    );
    const csm = new SunCsmController();
    const syncCsm = (cascades: number) =>
      csm.sync({
        scene,
        camera,
        sunDirection: new THREE.Vector3(0.5, 0.8, 0.3),
        sunColorHex: 0xfff6ea,
        sunIntensity: 2.2,
        cascades,
        maxFarM: 120,
        shadowMapSize: 1024,
        enabled: true,
        replacesLights: [sun],
      });
    return { scene, camera, sun, fill, lighting, csm, syncCsm };
  }

  it("keeps the legacy sun from casting a fourth directional shadow when lighting is re-applied while CSM is on", () => {
    const { scene, sun, lighting, csm, syncCsm } = rig();
    lighting.apply("noon", { is3d: true, shadowsEnabled: true, renderQuality: "high" });
    expect(syncCsm(3)).toBe(true);
    lighting.setSunDrivenByCsm(true);

    const mat = new THREE.MeshPhysicalMaterial({ emissive: 0xffaa66, emissiveIntensity: 2 });
    csm.setupMaterial(mat);
    const cascades = mat.defines?.CSM_CASCADES as number;
    expect(cascades).toBe(3);

    // The camera walking into a room, a time-of-day change, a dusk preset with
    // glowing fixtures and a flythrough frame all re-apply lighting in the
    // same frame, before the realistic pipeline's next async sync.
    lighting.applyCustomConfig(SCENE_LIGHTING_PRESETS.evening, { is3d: true, shadowsEnabled: true, renderQuality: "high" });
    lighting.apply("noon", { is3d: true, shadowsEnabled: true, renderQuality: "standard" });

    const casters = shadowCastingDirectionalLights(scene);
    expect(casters.length).toBeLessThanOrEqual(cascades);
    expect(casters.every((l) => l.userData.isCsmLight === true)).toBe(true);
    expect(sun.castShadow).toBe(false);
    // CSM's cascades carry the sun; the legacy sun must not double it.
    expect(sun.intensity).toBe(0);

    // Released: the sun gets back what the current preset asks for.
    lighting.setSunDrivenByCsm(false);
    csm.dispose();
    expect(sun.castShadow).toBe(true);
    expect(sun.intensity).toBe(SCENE_LIGHTING_PRESETS.noon.sunIntensity);
    expect(shadowCastingDirectionalLights(scene)).toEqual([sun]);
    mat.dispose();
  });

  it("re-suppresses a replaced light before each frame when something else turns its shadow back on", () => {
    const { scene, sun, csm, syncCsm } = rig();
    expect(syncCsm(3)).toBe(true);
    expect(sun.castShadow).toBe(false);

    // e.g. a shadows toggle or render-quality switch writing the sun directly.
    sun.castShadow = true;
    sun.intensity = 2.2;
    csm.update();

    expect(sun.castShadow).toBe(false);
    expect(sun.intensity).toBe(0);
    expect(shadowCastingDirectionalLights(scene).length).toBe(3);
    csm.dispose();
  });

  it("keeps every patched material's CSM_CASCADES equal to the live cascade count when the count changes", () => {
    const { scene, csm, syncCsm } = rig();
    expect(syncCsm(3)).toBe(true);
    const mat = new THREE.MeshPhysicalMaterial();
    csm.setupMaterial(mat);
    expect(mat.defines?.CSM_CASCADES).toBe(3);
    const versionAt3 = mat.version;

    expect(syncCsm(4)).toBe(true);
    csm.setupMaterial(mat);
    expect(mat.defines?.CSM_CASCADES).toBe(4);
    expect(mat.version).toBeGreaterThan(versionAt3);
    expect(shadowCastingDirectionalLights(scene).length).toBe(4);

    expect(syncCsm(2)).toBe(true);
    csm.setupMaterial(mat);
    expect(mat.defines?.CSM_CASCADES).toBe(2);
    expect(shadowCastingDirectionalLights(scene).length).toBe(2);
    csm.dispose();
    mat.dispose();
  });
});
