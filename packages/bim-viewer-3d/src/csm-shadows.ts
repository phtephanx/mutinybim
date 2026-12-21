import * as THREE from "three";
import { CSM, type CSMParameters } from "three/examples/jsm/csm/CSM.js";

/**
 * Cascaded Shadow Maps (CSM) controller for directional sunlight in realistic
 * 3D views. Gates cascade activation against WebGL fragment texture budgets,
 * tracks patched materials in a `WeakSet` for O(1) idempotency with zero
 * repeated shader recompilations, and caches camera frustum parameters so
 * per-frame updates perform zero heap allocations.
 */

export const DEFAULT_CSM_CASCADES = 3;
export const DEFAULT_CSM_MAX_FAR_M = 120;
export const MIN_CSM_TEXTURES = 14;

export interface CsmConfigOptions {
  readonly enabled?: boolean;
  readonly cascades?: number;
  readonly maxFarM?: number;
  readonly quality: "draft" | "standard" | "high";
  readonly isPerspective: boolean;
  readonly maxTextures?: number;
}

export interface ResolvedCsmConfig {
  readonly active: boolean;
  readonly cascades: number;
  readonly maxFarM: number;
  readonly shadowMapSize: number;
}

export interface SunCsmSyncOptions {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly sunDirection: THREE.Vector3;
  readonly sunColorHex: number;
  readonly sunIntensity: number;
  readonly cascades: number;
  readonly maxFarM: number;
  readonly shadowMapSize: number;
  readonly enabled: boolean;
  /**
   * Directional lights the cascades stand in for (the scene's single sun).
   * Three's CSM shader reads `CSM_cascades[i]` for every shadow-casting
   * directional light, and that array holds exactly `CSM_CASCADES` entries,
   * so while CSM is on only its own cascade lights may cast directional
   * shadows. The controller keeps these lights shadowless and dark on every
   * sync and before every frame; whoever owns them restores them once CSM is
   * off.
   */
  readonly replacesLights?: readonly THREE.DirectionalLight[];
}

export type CsmFactory = (params: CSMParameters) => CSM;

export interface SunCsmControllerOptions {
  readonly csmFactory?: CsmFactory;
}

const MIN_CASCADES = 2;
const MAX_CASCADES = 4;
const MIN_MAX_FAR_M = 25;
const MAX_MAX_FAR_M = 400;
const DEFAULT_SHADOW_BIAS = -0.00015;
const DEFAULT_SHADOW_NORMAL_BIAS = 0.025;

function clampCascades(value: number | undefined, maxTextures: number): number {
  const raw = value !== undefined && Number.isFinite(value) ? Math.round(value) : DEFAULT_CSM_CASCADES;
  const clamped = Math.max(MIN_CASCADES, Math.min(MAX_CASCADES, raw));
  if (maxTextures === 14 || maxTextures === 15) {
    return Math.min(clamped, 2);
  }
  return clamped;
}

function clampMaxFarM(value: number | undefined): number {
  const raw = value !== undefined && Number.isFinite(value) ? value : DEFAULT_CSM_MAX_FAR_M;
  return Math.max(MIN_MAX_FAR_M, Math.min(MAX_MAX_FAR_M, raw));
}

/**
 * Resolve effective Cascaded Shadow Maps settings from quality tier, camera
 * projection, and WebGL fragment texture unit budget (`MAX_TEXTURE_IMAGE_UNITS`).
 */
export function resolveCsmConfig(opts: CsmConfigOptions): ResolvedCsmConfig {
  const maxTextures =
    opts.maxTextures !== undefined && Number.isFinite(opts.maxTextures)
      ? Math.floor(opts.maxTextures)
      : 16;

  const active =
    opts.enabled !== false &&
    opts.quality !== "draft" &&
    opts.isPerspective &&
    maxTextures >= MIN_CSM_TEXTURES;

  const cascades = clampCascades(opts.cascades, maxTextures);
  const maxFarM = clampMaxFarM(opts.maxFarM);
  const shadowMapSize = opts.quality === "high" ? 2048 : 1024;

  return {
    active,
    cascades,
    maxFarM,
    shadowMapSize,
  };
}

/**
 * Manages a Three.js `CSM` directional shadow rig for sunlight.
 *
 * `sunDirection` follows the standard Three.js sun-position convention
 * (vector pointing from origin toward the sun). Three.js `CSM.lightDirection`
 * points from the light toward the scene (`light.target.position =
 * light.position + lightDirection`), so `SunCsmController` negates and
 * normalizes `sunDirection` before passing it to `CSM`.
 */
export class SunCsmController {
  private readonly csmFactory: CsmFactory;
  private csm: CSM | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private cascades = 0;
  private maxFarM = DEFAULT_CSM_MAX_FAR_M;
  private shadowMapSize = 1024;
  private patchedMaterials = new WeakSet<THREE.Material>();
  private lastCamAspect = Number.NaN;
  private lastCamFov = Number.NaN;
  private lastCamNear = Number.NaN;
  private lastCamFar = Number.NaN;
  private readonly scratchLightDir = new THREE.Vector3(-0.5, -0.75, -0.4).normalize();
  private replacedLights: readonly THREE.DirectionalLight[] = [];
  private failed = false;
  private disposed = false;

  constructor(options?: SunCsmControllerOptions) {
    this.csmFactory = options?.csmFactory ?? ((params) => new CSM(params));
  }

  private computeLightDirection(sunDirection: THREE.Vector3): THREE.Vector3 {
    if (
      Number.isFinite(sunDirection.x) &&
      Number.isFinite(sunDirection.y) &&
      Number.isFinite(sunDirection.z) &&
      sunDirection.lengthSq() > 1e-8
    ) {
      // CSM.lightDirection points FROM the light TOWARD origin (opposite of origin -> sun).
      this.scratchLightDir.copy(sunDirection).normalize().negate();
    } else {
      this.scratchLightDir.set(-0.5, -0.75, -0.4).normalize();
    }
    return this.scratchLightDir;
  }

  private configureLights(csm: CSM, sunColorHex: number, sunIntensity: number): void {
    const intensity = Number.isFinite(sunIntensity) ? Math.max(0, sunIntensity) : 0;
    csm.lightIntensity = intensity;
    const lights = csm.lights;
    for (let i = 0; i < lights.length; i++) {
      const light = lights[i];
      if (!light) continue;
      light.color.setHex(sunColorHex);
      light.intensity = intensity;
      light.shadow.normalBias = DEFAULT_SHADOW_NORMAL_BIAS;
      light.name = "csm-sun-cascade";
      light.userData.nonPickable = true;
      light.userData.isCsmLight = true;
      if (light.target) {
        light.target.userData.nonPickable = true;
      }
    }
  }

  private snapshotCamera(camera: THREE.PerspectiveCamera): void {
    this.lastCamAspect = camera.aspect;
    this.lastCamFov = camera.fov;
    this.lastCamNear = camera.near;
    this.lastCamFar = camera.far;
  }

  private teardownCsm(): void {
    const csm = this.csm;
    this.csm = null;
    this.scene = null;
    this.camera = null;
    this.cascades = 0;
    this.lastCamAspect = Number.NaN;
    this.lastCamFov = Number.NaN;
    this.lastCamNear = Number.NaN;
    this.lastCamFar = Number.NaN;
    this.patchedMaterials = new WeakSet<THREE.Material>();
    this.replacedLights = [];

    if (!csm) return;

    try {
      const lights = csm.lights;
      for (let i = 0; i < lights.length; i++) {
        const light = lights[i];
        if (!light) continue;
        if (light.shadow?.map) {
          light.shadow.map.dispose();
          light.shadow.map = null;
        }
        light.dispose();
      }
    } catch {
      // Best-effort GPU shadow-map cleanup in headless/mock contexts.
    }

    try {
      csm.remove();
    } catch {
      // Scene/parent may already be detached during teardown.
    }

    try {
      csm.dispose();
    } catch {
      // Ignore disposal errors from partial environments.
    }
  }

  /**
   * Synchronize CSM state with the active scene, perspective camera, sun light,
   * and cascade parameters.
   *
   * Returns `true` when CSM is actively driving directional sun lighting and
   * shadows so the caller can suppress the legacy single directional sun light
   * to avoid double-lighting.
   */
  sync(opts: SunCsmSyncOptions): boolean {
    if (this.disposed) return false;
    if (!opts.enabled) {
      this.teardownCsm();
      return false;
    }
    if (this.failed) return false;

    const cascades = Math.max(
      MIN_CASCADES,
      Math.min(MAX_CASCADES, Math.round(Number.isFinite(opts.cascades) ? opts.cascades : DEFAULT_CSM_CASCADES)),
    );
    const maxFarM = clampMaxFarM(opts.maxFarM);
    const shadowMapSize = Math.max(
      256,
      Math.min(4096, Math.round(Number.isFinite(opts.shadowMapSize) ? opts.shadowMapSize : 1024)),
    );
    const lightDir = this.computeLightDirection(opts.sunDirection);
    const replacesLights = opts.replacesLights ?? [];

    const needsRebuild =
      this.csm === null ||
      this.scene !== opts.scene ||
      this.cascades !== cascades ||
      this.shadowMapSize !== shadowMapSize;

    if (needsRebuild) {
      this.teardownCsm();
      try {
        const csm = this.csmFactory({
          parent: opts.scene,
          camera: opts.camera,
          cascades,
          maxFar: maxFarM,
          mode: "practical",
          shadowMapSize,
          shadowBias: DEFAULT_SHADOW_BIAS,
          lightDirection: lightDir.clone(),
          lightIntensity: Number.isFinite(opts.sunIntensity) ? Math.max(0, opts.sunIntensity) : 0,
          lightNear: 1,
          lightFar: Math.max(400, maxFarM * 3),
          lightMargin: Math.max(50, Math.min(200, maxFarM)),
        });
        csm.fade = true;
        csm.updateFrustums();
        this.configureLights(csm, opts.sunColorHex, opts.sunIntensity);

        this.csm = csm;
        this.scene = opts.scene;
        this.camera = opts.camera;
        this.cascades = cascades;
        this.maxFarM = maxFarM;
        this.shadowMapSize = shadowMapSize;
        this.replacedLights = replacesLights;
        this.suppressReplacedLights();
        this.snapshotCamera(opts.camera);
        csm.update();
        return true;
      } catch {
        this.teardownCsm();
        this.failed = true;
        return false;
      }
    }

    const csm = this.csm;
    if (!csm) return false;

    try {
      let frustumsDirty = false;
      if (this.camera !== opts.camera) {
        this.camera = opts.camera;
        csm.camera = opts.camera;
        frustumsDirty = true;
      }
      if (this.maxFarM !== maxFarM) {
        this.maxFarM = maxFarM;
        csm.maxFar = maxFarM;
        frustumsDirty = true;
      }

      csm.lightDirection.copy(lightDir);
      this.configureLights(csm, opts.sunColorHex, opts.sunIntensity);
      this.replacedLights = replacesLights;

      if (frustumsDirty) {
        this.snapshotCamera(opts.camera);
        csm.updateFrustums();
      }
      this.update();
      return true;
    } catch {
      this.teardownCsm();
      this.failed = true;
      return false;
    }
  }

  /**
   * Patch `material` for CSM cascade lookup at most once in O(1) time via
   * `WeakSet` tracking so repeated frames never trigger shader recompiles.
   * A cascade-count change rebuilds CSM and clears the set (the old CSM's
   * `dispose` strips its defines), so every material is patched again with
   * the live `CSM_CASCADES` and flagged for recompile.
   */
  setupMaterial(material: THREE.Material): void {
    if (this.disposed || !this.csm) return;
    if (this.patchedMaterials.has(material)) return;
    this.patchedMaterials.add(material);
    try {
      this.csm.setupMaterial(material);
      material.needsUpdate = true;
    } catch {
      // Ignore unsupported material types in non-WebGL or mock environments.
    }
  }

  /**
   * Advance cascade light frustums for the current frame. Recomputes cascade
   * splits only when camera `aspect`, `fov`, `near`, or `far` actually changed;
   * performs zero per-frame object allocations.
   */
  update(): void {
    const csm = this.csm;
    const cam = this.camera;
    if (this.disposed || !csm || !cam) return;
    this.suppressReplacedLights();

    try {
      if (
        cam.aspect !== this.lastCamAspect ||
        cam.fov !== this.lastCamFov ||
        cam.near !== this.lastCamNear ||
        cam.far !== this.lastCamFar
      ) {
        this.snapshotCamera(cam);
        csm.updateFrustums();
      }
      csm.update();
    } catch {
      // Never throw inside animation loop.
    }
  }

  /**
   * O(k) for the k replaced lights (one sun): another caller may have turned
   * the sun's shadow back on since the last sync (a shadows toggle, a lighting
   * preset, a camera moving into a room). Without this, the next compile sees
   * `CSM_CASCADES + 1` shadow-casting directional lights.
   */
  private suppressReplacedLights(): void {
    const lights = this.replacedLights;
    for (let i = 0; i < lights.length; i++) {
      const light = lights[i]!;
      if (light.castShadow) light.castShadow = false;
      if (light.intensity !== 0) light.intensity = 0;
    }
  }

  isActive(): boolean {
    return !this.disposed && this.csm !== null;
  }

  cascadeCount(): number {
    return this.isActive() ? this.cascades : 0;
  }

  /** Remove all CSM directional lights from the scene and dispose shadow maps. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.teardownCsm();
  }
}
