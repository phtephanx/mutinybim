import * as THREE from "three";
import { isInstancedMesh, isMesh } from "./scene-objects";
import { walkKeyOf, type WalkKey } from "./walk-keys";
import type { CameraModeClaim } from "./viewer";

/**
 * First-person architectural walkthrough controller with pointer-lock look
 * (plus drag-to-look fallback), floor/stair height snapping, and wall-sliding
 * horizontal collision detection.
 *
 * Pure collision helpers (`resolveGroundHeight`, `resolveHorizontalSlide`) are
 * exported separately for deterministic Node unit testing without a DOM.
 */

/** Return the allowed XZ displacement in metres. Treat the live camera and scratch delta as read-only. */
export type HorizontalResolver = ((
  origin: THREE.Vector3,
  desiredDelta: THREE.Vector3,
  colliders: readonly THREE.Object3D[],
  radiusM: number,
  spatialIndex: ColliderSpatialIndex | undefined,
  footY: number,
) => THREE.Vector3) & {
  /** Preferred travel between ground samples. Omit for one sweep per frame. */
  readonly supportIntervalM?: number;
};

export interface GameWalkConfig {
  /** Standing eye height above finished floor in metres (default 1.65 m). */
  readonly eyeHeightM: number;
  /** Crouched eye height above finished floor in metres (default 1.15 m). */
  readonly crouchEyeHeightM: number;
  /** Normal walking speed in metres per second (default 3.2 m/s). */
  readonly walkSpeedMps: number;
  /** Sprinting speed (Shift held) in metres per second (default 6.5 m/s). */
  readonly sprintSpeedMps: number;
  /** Horizontal body collision clearance radius in metres (default 0.32 m). */
  readonly collisionRadiusM: number;
  /** Maximum climbable stair riser / threshold step height in metres (default 0.45 m). */
  readonly maxStepUpM: number;
  /** Overrides the default eye-level wall slide. Ground snapping still uses maxStepUpM. */
  readonly resolveHorizontal?: HorizontalResolver;
  /** Mouse look angular sensitivity in radians per CSS pixel (default 0.0022). */
  readonly lookSensitivity: number;
}

export const DEFAULT_GAME_WALK_CONFIG: GameWalkConfig = {
  eyeHeightM: 1.65,
  crouchEyeHeightM: 1.15,
  walkSpeedMps: 3.2,
  sprintSpeedMps: 6.5,
  collisionRadiusM: 0.32,
  maxStepUpM: 0.45,
  lookSensitivity: 0.0022,
};

const MAX_PITCH_RAD = THREE.MathUtils.degToRad(82);
const MAX_STEP_DELTA_SEC = 0.1;
const MAX_SUPPORT_STEPS = 8;
const MAX_GROUND_DROP_M = 24;
const RAY_EPS = 1e-3;
const GROUND_SMOOTH_RATE = 18;
const EYE_SMOOTH_RATE = 14;
const MOVE_SMOOTH_RATE = 18;

const DOWN_DIR = new THREE.Vector3(0, -1, 0);
const SPATIAL_CELL_M = 4.0;

interface IndexedCollider {
  readonly mesh: THREE.Object3D;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  stamp: number;
}

/**
 * 2D XZ uniform spatial hash for static architectural colliders (walls, slabs,
 * stairs, site). Built once when entering walk mode or when model geometry
 * rebuilds so 60fps ground & horizontal slide queries inspect only local meshes
 * in O(1) time regardless of total building size.
 */
export class ColliderSpatialIndex {
  private readonly cells = new Map<string, IndexedCollider[]>();
  private readonly scratchBox = new THREE.Box3();
  private readonly scratchInstMatrix = new THREE.Matrix4();
  private stamp = 0;
  private meshCount = 0;

  clear(): void {
    this.cells.clear();
    this.meshCount = 0;
  }

  size(): number {
    return this.meshCount;
  }

  private insertBox(mesh: THREE.Object3D, box: THREE.Box3): void {
    if (
      !Number.isFinite(box.min.x) ||
      !Number.isFinite(box.max.x) ||
      !Number.isFinite(box.min.z) ||
      !Number.isFinite(box.max.z)
    ) {
      return;
    }
    if (box.max.x - box.min.x < 1e-4 && box.max.z - box.min.z < 1e-4) return;
    const entry: IndexedCollider = {
      mesh,
      minX: box.min.x,
      maxX: box.max.x,
      minZ: box.min.z,
      maxZ: box.max.z,
      stamp: 0,
    };
    const cx0 = Math.floor(entry.minX / SPATIAL_CELL_M);
    const cx1 = Math.floor(entry.maxX / SPATIAL_CELL_M);
    const cz0 = Math.floor(entry.minZ / SPATIAL_CELL_M);
    const cz1 = Math.floor(entry.maxZ / SPATIAL_CELL_M);
    // Cap giant sky/terrain meshes from exploding the map if degenerate
    if ((cx1 - cx0 + 1) * (cz1 - cz0 + 1) > 4096) return;
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const key = `${cx},${cz}`;
        let bucket = this.cells.get(key);
        if (!bucket) {
          bucket = [];
          this.cells.set(key, bucket);
        }
        bucket.push(entry);
      }
    }
    this.meshCount++;
  }

  rebuild(roots: readonly THREE.Object3D[]): void {
    this.cells.clear();
    this.meshCount = 0;
    const visit = (obj: THREE.Object3D) => {
      if (!obj.visible) return;
      if (obj.userData && obj.userData.nonPickable === true) return;
      if (isInstancedMesh(obj)) {
        const geom = obj.geometry;
        if (geom && obj.count > 0) {
          if (!geom.boundingBox) geom.computeBoundingBox();
          if (geom.boundingBox) {
            // Ensure Three.js's own InstancedMesh.raycast tests against up-to-date bounds
            obj.computeBoundingBox();
            obj.computeBoundingSphere();
            for (let idx = 0; idx < obj.count; idx++) {
              obj.getMatrixAt(idx, this.scratchInstMatrix);
              this.scratchInstMatrix.premultiply(obj.matrixWorld);
              this.scratchBox.copy(geom.boundingBox).applyMatrix4(this.scratchInstMatrix);
              this.insertBox(obj, this.scratchBox);
            }
          }
        }
      } else if (isMesh(obj)) {
        const geom = obj.geometry;
        if (geom) {
          if (!geom.boundingBox) geom.computeBoundingBox();
          if (geom.boundingBox) {
            this.scratchBox.copy(geom.boundingBox).applyMatrix4(obj.matrixWorld);
            this.insertBox(obj, this.scratchBox);
          }
        }
      }
      for (let i = 0; i < obj.children.length; i++) {
        visit(obj.children[i]!);
      }
    };
    for (let i = 0; i < roots.length; i++) {
      const r = roots[i];
      if (r) {
        r.updateMatrixWorld(true);
        visit(r);
      }
    }
  }

  query(x: number, z: number, radius: number, out: THREE.Object3D[] = []): THREE.Object3D[] {
    out.length = 0;
    if (this.meshCount === 0) return out;
    const minX = x - radius;
    const maxX = x + radius;
    const minZ = z - radius;
    const maxZ = z + radius;
    const cx0 = Math.floor(minX / SPATIAL_CELL_M);
    const cx1 = Math.floor(maxX / SPATIAL_CELL_M);
    const cz0 = Math.floor(minZ / SPATIAL_CELL_M);
    const cz1 = Math.floor(maxZ / SPATIAL_CELL_M);
    const mark = ++this.stamp;
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const bucket = this.cells.get(`${cx},${cz}`);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const item = bucket[i]!;
          if (item.stamp === mark) continue;
          item.stamp = mark;
          if (item.maxX < minX || item.minX > maxX || item.maxZ < minZ || item.minZ > maxZ) continue;
          out.push(item.mesh);
        }
      }
    }
    return out;
  }
}

const SHARED_GROUND_RAYCASTER = new THREE.Raycaster();
const SHARED_GROUND_ORIGIN = new THREE.Vector3();
const SHARED_HORIZ_RAYCASTER = new THREE.Raycaster();
const SHARED_HORIZ_ORIGIN = new THREE.Vector3();
const SHARED_NORMAL_MATRIX = new THREE.Matrix3();
const SHARED_INSTANCE_WORLD = new THREE.Matrix4();

function isPickableCollider(obj: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (!cur.visible) return false;
    if (cur.userData && cur.userData.nonPickable === true) return false;
    cur = cur.parent;
  }
  return true;
}

function prepareColliders(colliders: readonly THREE.Object3D[]): THREE.Object3D[] {
  const active: THREE.Object3D[] = [];
  for (let i = 0; i < colliders.length; i++) {
    const obj = colliders[i];
    if (!obj || !obj.visible) continue;
    if (obj.userData && obj.userData.nonPickable === true) continue;
    obj.updateMatrixWorld(false);
    active.push(obj);
  }
  return active;
}

/**
 * Raycast downward from `currentFootY + maxStepUpM` (or `origin.y + maxStepUpM`
 * when `origin.y` is at foot level) against `colliders` (floors, slabs, stairs,
 * site terrain) to snap eye/foot elevation across rooms and up/down stairs while
 * ignoring ceilings above `maxStepUpM`.
 */
export function resolveGroundHeight(
  origin: THREE.Vector3,
  currentFootY: number,
  colliders: readonly THREE.Object3D[],
  maxStepUpM: number = DEFAULT_GAME_WALK_CONFIG.maxStepUpM,
  spatialIndex?: ColliderSpatialIndex,
): number | null {
  const useIndex = spatialIndex !== undefined && spatialIndex.size() > 0;
  const active = useIndex ? spatialIndex.query(origin.x, origin.z, 0.35) : prepareColliders(colliders);
  if (active.length === 0) return null;

  const stepUp = Number.isFinite(maxStepUpM) && maxStepUpM > 0 ? maxStepUpM : DEFAULT_GAME_WALK_CONFIG.maxStepUpM;
  const baseFootY = Number.isFinite(currentFootY) ? currentFootY : origin.y;
  const maxReachY = baseFootY + stepUp;
  const startY = maxReachY + RAY_EPS;

  SHARED_GROUND_ORIGIN.set(origin.x, startY, origin.z);
  SHARED_GROUND_RAYCASTER.set(SHARED_GROUND_ORIGIN, DOWN_DIR);
  SHARED_GROUND_RAYCASTER.near = 0;
  SHARED_GROUND_RAYCASTER.far = stepUp + MAX_GROUND_DROP_M + RAY_EPS;
  const hits = SHARED_GROUND_RAYCASTER.intersectObjects(active, !useIndex);

  for (let i = 0; i < hits.length; i++) {
    const hit = hits[i];
    if (!hit) continue;
    if (!useIndex && !isPickableCollider(hit.object)) continue;
    if (hit.point.y <= maxReachY + RAY_EPS) {
      return hit.point.y;
    }
  }
  return null;
}

interface HorizontalSweepHit {
  readonly distance: number;
  readonly normal: THREE.Vector3;
}

function sweepHorizontalRays(
  originX: number,
  probeHeights: readonly number[],
  originZ: number,
  dir: THREE.Vector3,
  moveLen: number,
  radius: number,
  colliders: readonly THREE.Object3D[],
  recursive: boolean,
  maxStepY?: number,
): HorizontalSweepHit | null {
  const maxDistance = moveLen + radius + RAY_EPS;
  const perpX = -dir.z;
  const perpZ = dir.x;
  const shoulderOffset = radius * 0.72;
  const lateralOffsets = [0, -shoulderOffset, shoulderOffset];

  let bestDist = Infinity;
  let bestNormal: THREE.Vector3 | null = null;

  for (let hIdx = 0; hIdx < probeHeights.length; hIdx++) {
    const py = probeHeights[hIdx]!;
    for (let lIdx = 0; lIdx < lateralOffsets.length; lIdx++) {
      const lat = lateralOffsets[lIdx]!;
      SHARED_HORIZ_ORIGIN.set(originX + perpX * lat, py, originZ + perpZ * lat);
      const reach = lat === 0 ? maxDistance : Math.max(radius, maxDistance - radius * 0.15);
      SHARED_HORIZ_RAYCASTER.set(SHARED_HORIZ_ORIGIN, dir);
      SHARED_HORIZ_RAYCASTER.near = 0;
      SHARED_HORIZ_RAYCASTER.far = reach;

      const hits = SHARED_HORIZ_RAYCASTER.intersectObjects(colliders as THREE.Object3D[], recursive);
      for (let i = 0; i < hits.length; i++) {
        const hit = hits[i];
        if (!hit) continue;
        if (recursive && !isPickableCollider(hit.object)) continue;
        if (hit.distance >= bestDist) break;

        const worldNormal = new THREE.Vector3();
        if (hit.face) {
          let world = hit.object.matrixWorld;
          if (maxStepY !== undefined && hit.instanceId !== undefined && isInstancedMesh(hit.object)) {
            hit.object.getMatrixAt(hit.instanceId, SHARED_INSTANCE_WORLD);
            world = SHARED_INSTANCE_WORLD.premultiply(world);
          }
          SHARED_NORMAL_MATRIX.getNormalMatrix(world);
          worldNormal.copy(hit.face.normal).applyMatrix3(SHARED_NORMAL_MATRIX);
          // A band can meet a ramp inside the body's clearance radius. Let the
          // ground probe handle floor-like faces within reach at the end of
          // this move. Keep looking for a blocking face behind the ramp.
          if (maxStepY !== undefined && worldNormal.y > Math.hypot(worldNormal.x, worldNormal.z)) {
            const risePerMetre = -worldNormal.dot(dir) / worldNormal.y;
            if (py + (moveLen - hit.distance) * risePerMetre <= maxStepY) continue;
          }
          worldNormal.y = 0;
        }
        if (worldNormal.lengthSq() < 1e-6) {
          // Fallback: opposite of travel direction when hitting a vertical edge/degenerate face
          worldNormal.set(-dir.x, 0, -dir.z);
        }
        worldNormal.normalize();
        // Ensure normal opposes travel direction (handles DoubleSide walls cleanly)
        if (worldNormal.dot(dir) > 0) {
          worldNormal.negate();
        }

        bestDist = hit.distance;
        bestNormal = worldNormal;
        break;
      }
    }
  }

  if (!bestNormal || !Number.isFinite(bestDist)) return null;
  return { distance: bestDist, normal: bestNormal };
}

/**
 * Resolve horizontal movement `(desiredDelta.x, 0, desiredDelta.z)` against
 * architectural wall/partition colliders using multi-height, shoulder-width
 * horizontal raycasts and tangent wall-sliding so walking diagonally into a
 * wall glides along its face while straight collisions stop cleanly at
 * `radiusM` and open doorways pass unimpeded.
 */
export function resolveHorizontalSlide(
  origin: THREE.Vector3,
  desiredDelta: THREE.Vector3,
  colliders: readonly THREE.Object3D[],
  radiusM: number = DEFAULT_GAME_WALK_CONFIG.collisionRadiusM,
  spatialIndex?: ColliderSpatialIndex,
): THREE.Vector3 {
  const y = origin.y;
  return slideAtHeights(origin, desiredDelta, colliders, radiusM, spatialIndex, y >= 1.0 ? [y, y - 0.45] : [y, y + 0.35]);
}

export interface BandedHorizontalOptions {
  /** Discrete ray heights above the foot in mm. Thin objects between samples can be missed. */
  readonly bands: readonly number[];
  /** Inclusive step-over limit in mm. Set maxStepUpM separately for vertical snapping. */
  readonly maxStepMm: number;
}

/** Replace eye-level probes with a foot-relative profile, keeping shoulder and corner sweeps. */
export function bandedHorizontalResolver({ bands, maxStepMm }: BandedHorizontalOptions): HorizontalResolver {
  if (!Number.isFinite(maxStepMm) || maxStepMm < 0 || bands.some(h => !Number.isFinite(h) || h < 0)) {
    throw new RangeError("Walk probe heights and step limit must be finite non-negative millimetres");
  }
  // Sample just above the climbable edge even when the first body ray is much higher.
  // One micrometre clears float32 box edges without using the full 1 mm wall backoff.
  const offsets = [maxStepMm / 1000 + 1e-6, ...bands.filter(h => h > maxStepMm).map(h => h / 1000)];
  const resolve: HorizontalResolver = (origin, delta, colliders, radiusM, spatialIndex, footY) =>
    slideAtHeights(origin, delta, colliders, radiusM, spatialIndex, offsets.map(h => footY + h), footY + maxStepMm / 1000);
  // Aim for one step of rise on a 1:10 slope, leaving headroom on a 1:12 ramp.
  // This controls sampling only. Each sweep still enforces the full curb check.
  return Object.assign(resolve, { supportIntervalM: 10 * maxStepMm / 1000 });
}

function slideAtHeights(
  origin: THREE.Vector3,
  desiredDelta: THREE.Vector3,
  colliders: readonly THREE.Object3D[],
  radiusM: number,
  spatialIndex: ColliderSpatialIndex | undefined,
  probeHeights: readonly number[],
  maxStepY?: number,
): THREE.Vector3 {
  const horiz = new THREE.Vector3(desiredDelta.x, 0, desiredDelta.z);
  const moveLen = horiz.length();
  if (!Number.isFinite(moveLen) || moveLen < 1e-6) {
    return new THREE.Vector3(0, 0, 0);
  }
  const radius = Number.isFinite(radiusM) && radiusM > 0 ? radiusM : DEFAULT_GAME_WALK_CONFIG.collisionRadiusM;
  const useIndex = spatialIndex !== undefined && spatialIndex.size() > 0;
  const active = useIndex
    ? spatialIndex.query(origin.x, origin.z, moveLen + radius + 0.6)
    : prepareColliders(colliders);
  if (active.length === 0) return horiz;

  const moveDir = horiz.clone().divideScalar(moveLen);

  const primaryHit = sweepHorizontalRays(
    origin.x,
    probeHeights,
    origin.z,
    moveDir,
    moveLen,
    radius,
    active,
    !useIndex,
    maxStepY,
  );
  if (!primaryHit) {
    return horiz;
  }

  // Keep perpendicular clearance >= radius along angled wall contact
  const cosIncidence = Math.max(0.18, Math.abs(moveDir.dot(primaryHit.normal)));
  const backoff = Math.min(primaryHit.distance, radius / cosIncidence + RAY_EPS);
  const safeAdvanceDist = Math.max(0, Math.min(moveLen, primaryHit.distance - backoff));
  const advance = moveDir.clone().multiplyScalar(safeAdvanceDist);

  // Project remaining displacement onto the wall tangent plane for smooth sliding
  const remaining = horiz.clone().sub(advance);
  const intoWall = remaining.dot(primaryHit.normal);
  const slide =
    intoWall < 0
      ? remaining.clone().addScaledVector(primaryHit.normal, -intoWall)
      : remaining.clone();
  slide.y = 0;

  const slideLen = slide.length();
  if (slideLen < 1e-5) {
    return advance;
  }

  // Secondary sweep along the wall tangent prevents sliding through an intersecting corner wall
  const slideDir = slide.clone().divideScalar(slideLen);
  const slideHit = sweepHorizontalRays(
    origin.x + advance.x,
    probeHeights,
    origin.z + advance.z,
    slideDir,
    slideLen,
    radius,
    active,
    !useIndex,
    maxStepY,
  );

  if (!slideHit) {
    return advance.add(slide);
  }

  const slideCos = Math.max(0.18, Math.abs(slideDir.dot(slideHit.normal)));
  const slideBackoff = Math.min(slideHit.distance, radius / slideCos + RAY_EPS);
  const safeSlideDist = Math.max(0, Math.min(slideLen, slideHit.distance - slideBackoff));
  return advance.addScaledVector(slideDir, safeSlideDist);
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as { tagName?: string; isContentEditable?: boolean };
  if (el.isContentEditable) return true;
  const tag = el.tagName?.toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

function movementKeyFromCode(code: string): WalkKey | null {
  const wk = walkKeyOf(code);
  if (wk === "forward" || wk === "back" || wk === "left" || wk === "right") return wk;
  switch (code) {
    case "ArrowUp":
      return "forward";
    case "ArrowDown":
      return "back";
    case "ArrowLeft":
      return "left";
    case "ArrowRight":
      return "right";
    default:
      return null;
  }
}

/**
 * First-person game-style architectural walkthrough controller.
 *
 * Supports pointer-lock mouse look (clicking the canvas engages pointer lock
 * when supported, with drag-to-look fallback when unavailable), WASD/Arrow
 * movement, Shift sprint, C crouch toggle, Escape exit, floor/stair snapping,
 * and smooth wall-sliding collision.
 */
export class GameWalkController {
  private readonly config: GameWalkConfig;
  private active = false;
  private pointerLocked = false;
  private crouched = false;
  private sprinting = false;
  private draggingLook = false;
  private lastDragX = 0;
  private lastDragY = 0;

  private camera: THREE.PerspectiveCamera | null = null;
  private domElement: HTMLElement | null = null;
  private getColliders: (() => readonly THREE.Object3D[]) | null = null;
  private onExit: (() => void) | null = null;
  private onSpeedStep: ((direction: 1 | -1) => void) | null = null;
  private speedScale = 1;

  private yaw = 0;
  private pitch = 0;
  private lookDirty = false;
  private footY = 0;
  private supportY = 0;
  private currentEyeHeight: number;
  private readonly velocity = new THREE.Vector3();
  private readonly heldKeys = new Set<WalkKey>();

  private readonly scratchEuler = new THREE.Euler(0, 0, 0, "YXZ");
  private readonly scratchForward = new THREE.Vector3();
  private readonly scratchRight = new THREE.Vector3();
  private readonly scratchDesiredVel = new THREE.Vector3();
  private readonly scratchStepDelta = new THREE.Vector3();
  private readonly spatialIndex = new ColliderSpatialIndex();
  private collidersDirty = true;
  private groundSettled = false;

  private cleanupListeners: Array<() => void> = [];

  constructor(config?: Partial<GameWalkConfig>) {
    this.config = {
      ...DEFAULT_GAME_WALK_CONFIG,
      ...config,
    };
    this.currentEyeHeight = this.config.eyeHeightM;
  }

  /** Mark static collider geometry stale so the 2D spatial hash rebuilds lazily on the next step. */
  invalidateColliders(): void {
    this.collidersDirty = true;
    this.groundSettled = false;
  }

  /** Return a `CameraModeClaim` compatible descriptor for exclusive viewer camera coordination. */
  asCameraModeClaim(): CameraModeClaim {
    return {
      id: "game-walk",
      stop: () => this.stop(),
    };
  }

  /**
   * Enter first-person walkthrough mode on `camera`, binding keyboard and
   * pointer-lock / drag-look listeners to `domElement` and `window`/`document`.
   */
  /** Multiply both base walk and sprint speeds by the host's pace multiplier (0.1× – 10×). */
  setSpeedScale(scale: number): void {
    if (!Number.isFinite(scale)) return;
    this.speedScale = THREE.MathUtils.clamp(scale, 0.1, 10);
  }

  /** Current pace multiplier applied to walk and sprint speeds. */
  getSpeedScale(): number {
    return this.speedScale;
  }

  start(
    camera: THREE.PerspectiveCamera,
    domElement: HTMLElement | null,
    getColliders: () => readonly THREE.Object3D[],
    onExit?: () => void,
    onSpeedStep?: (direction: 1 | -1) => void,
  ): void {
    if (this.active) {
      this.stop();
    }

    this.camera = camera;
    this.domElement = domElement;
    this.getColliders = getColliders;
    this.onExit = onExit ?? null;
    this.onSpeedStep = onSpeedStep ?? null;
    this.active = true;
    this.resetFromCamera();
    this.pointerLocked =
      typeof document !== "undefined" && domElement !== null && document.pointerLockElement === domElement;

    this.bindEvents();
  }

  /** Adopt a new pose without releasing pointer lock or restarting the walk session. */
  resetFromCamera(): void {
    const { camera, getColliders } = this;
    if (!this.active || !camera || !getColliders) return;
    this.crouched = false;
    this.sprinting = false;
    this.draggingLook = false;
    this.heldKeys.clear();
    this.velocity.set(0, 0, 0);
    this.currentEyeHeight = this.config.eyeHeightM;

    // Preserve current camera look orientation without jarring snaps
    this.scratchEuler.setFromQuaternion(camera.quaternion, "YXZ");
    this.yaw = Number.isFinite(this.scratchEuler.y) ? this.scratchEuler.y : 0;
    this.pitch = THREE.MathUtils.clamp(
      Number.isFinite(this.scratchEuler.x) ? this.scratchEuler.x : 0,
      -MAX_PITCH_RAD,
      MAX_PITCH_RAD,
    );
    this.lookDirty = true;

    this.footY = camera.position.y - this.currentEyeHeight;
    const initialColliders = getColliders();
    if (this.collidersDirty) {
      this.spatialIndex.rebuild(initialColliders);
      this.collidersDirty = false;
    }
    const snappedGround = resolveGroundHeight(
      camera.position,
      this.footY,
      initialColliders,
      this.config.maxStepUpM,
      this.spatialIndex,
    );
    if (snappedGround !== null) {
      this.footY = snappedGround;
      camera.position.y = this.footY + this.currentEyeHeight;
    }
    this.supportY = this.footY;
    this.groundSettled = true;
  }

  /** Exit walkthrough mode, release pointer lock, and unbind all listeners. */
  stop(): void {
    if (!this.active) return;
    this.active = false;
    this.heldKeys.clear();
    this.sprinting = false;
    this.draggingLook = false;
    this.velocity.set(0, 0, 0);

    const el = this.domElement;
    if (
      typeof document !== "undefined" &&
      el !== null &&
      document.pointerLockElement === el &&
      typeof document.exitPointerLock === "function"
    ) {
      try {
        document.exitPointerLock();
      } catch {
        // Ignore in headless/restricted environments
      }
    }
    this.pointerLocked = false;

    for (const off of this.cleanupListeners) off();
    this.cleanupListeners = [];

    const exitCb = this.onExit;
    this.camera = null;
    this.domElement = null;
    this.getColliders = null;
    this.onExit = null;
    this.onSpeedStep = null;
    this.spatialIndex.clear();
    this.collidersDirty = true;
    this.groundSettled = false;

    exitCb?.();
  }

  isActive(): boolean {
    return this.active;
  }

  isPointerLocked(): boolean {
    return this.pointerLocked;
  }

  setCrouch(crouched: boolean): void {
    this.crouched = Boolean(crouched);
  }

  isCrouched(): boolean {
    return this.crouched;
  }

  /**
   * Advance walkthrough simulation by `deltaSec` seconds: applies yaw/pitch look,
   * WASD/arrow velocity with wall-sliding collision, floor/stair snapping, and
   * smooth crouch height interpolation. Returns `true` if the camera changed.
   */
  step(deltaSec: number): boolean {
    if (!this.active || !this.camera) return false;
    if (!Number.isFinite(deltaSec) || deltaSec <= 0) return false;

    const dt = Math.min(deltaSec, MAX_STEP_DELTA_SEC);
    const camera = this.camera;
    const prevX = camera.position.x;
    const prevY = camera.position.y;
    const prevZ = camera.position.z;

    let moved = false;

    if (this.lookDirty) {
      this.scratchEuler.set(this.pitch, this.yaw, 0, "YXZ");
      camera.quaternion.setFromEuler(this.scratchEuler);
      this.lookDirty = false;
      moved = true;
    }

    // Horizontal camera basis derived from yaw
    this.scratchForward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.scratchRight.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    this.scratchDesiredVel.set(0, 0, 0);
    if (this.heldKeys.has("forward")) this.scratchDesiredVel.add(this.scratchForward);
    if (this.heldKeys.has("back")) this.scratchDesiredVel.sub(this.scratchForward);
    if (this.heldKeys.has("right")) this.scratchDesiredVel.add(this.scratchRight);
    if (this.heldKeys.has("left")) this.scratchDesiredVel.sub(this.scratchRight);

    const baseSpeed = this.sprinting && !this.crouched ? this.config.sprintSpeedMps : this.config.walkSpeedMps;
    const speed = baseSpeed * this.speedScale;
    if (this.scratchDesiredVel.lengthSq() > 0) {
      this.scratchDesiredVel.normalize().multiplyScalar(speed);
    }

    const moveAlpha = 1 - Math.exp(-dt * MOVE_SMOOTH_RATE);
    this.velocity.lerp(this.scratchDesiredVel, moveAlpha);
    if (this.heldKeys.size === 0 && this.velocity.lengthSq() < 1e-5) {
      this.velocity.set(0, 0, 0);
    }

    const colliders = this.getColliders ? this.getColliders() : [];
    if (this.collidersDirty) {
      this.spatialIndex.rebuild(colliders);
      this.collidersDirty = false;
    }

    // Foot-relative probes need the actual surface. Camera smoothing can lag
    // farther behind a rising ramp than the entire step allowance.
    let probeFootY = this.config.resolveHorizontal ? this.supportY : this.footY;
    let movedHoriz = false;
    if (this.velocity.lengthSq() > 0) {
      this.scratchStepDelta.copy(this.velocity).multiplyScalar(dt);
      const resolveHorizontal = this.config.resolveHorizontal ?? resolveHorizontalSlide;
      const interval = this.config.resolveHorizontal?.supportIntervalM;
      const steps = interval !== undefined && interval > 0
        ? Math.min(MAX_SUPPORT_STEPS, Math.max(1, Math.ceil(this.scratchStepDelta.length() / interval)))
        : 1;
      if (steps > 1) this.scratchStepDelta.divideScalar(steps);
      for (let i = 0; i < steps; i++) {
        const safeDelta = resolveHorizontal(
          camera.position,
          this.scratchStepDelta,
          colliders,
          this.config.collisionRadiusM,
          this.spatialIndex,
          probeFootY,
        );
        if (Math.abs(safeDelta.x) <= 1e-6 && Math.abs(safeDelta.z) <= 1e-6) break;
        camera.position.x += safeDelta.x;
        camera.position.z += safeDelta.z;
        movedHoriz = true;
        this.groundSettled = false;
        // Only the probes follow intermediate support. Ease the camera once per frame below.
        if (i + 1 < steps) {
          const support = resolveGroundHeight(camera.position, probeFootY, colliders, this.config.maxStepUpM, this.spatialIndex);
          if (support !== null) {
            probeFootY = support;
            this.supportY = support;
          }
        }
      }
    }

    // Snap foot elevation to floors, slabs, and stairs only when moving or still settling onto a step
    if (movedHoriz || !this.groundSettled) {
      const groundY = resolveGroundHeight(
        camera.position,
        probeFootY,
        colliders,
        this.config.maxStepUpM,
        this.spatialIndex,
      );
      if (groundY !== null) {
        this.supportY = groundY;
        const groundAlpha = 1 - Math.exp(-dt * GROUND_SMOOTH_RATE);
        if (Math.abs(groundY - this.footY) < 1e-3) {
          this.footY = groundY;
          this.groundSettled = true;
        } else {
          this.footY += (groundY - this.footY) * groundAlpha;
        }
      } else {
        this.groundSettled = true;
      }
    }

    // Smooth standing <-> crouched eye height transition
    const targetEyeHeight = this.crouched ? Math.min(this.config.crouchEyeHeightM, this.config.eyeHeightM) : this.config.eyeHeightM;
    if (Math.abs(targetEyeHeight - this.currentEyeHeight) < 1e-3) {
      this.currentEyeHeight = targetEyeHeight;
    } else {
      const eyeAlpha = 1 - Math.exp(-dt * EYE_SMOOTH_RATE);
      this.currentEyeHeight += (targetEyeHeight - this.currentEyeHeight) * eyeAlpha;
    }

    camera.position.y = this.footY + this.currentEyeHeight;

    if (
      Math.abs(camera.position.x - prevX) > 1e-6 ||
      Math.abs(camera.position.y - prevY) > 1e-6 ||
      Math.abs(camera.position.z - prevZ) > 1e-6
    ) {
      moved = true;
    }

    if (moved) {
      camera.updateMatrixWorld();
    }

    return moved;
  }

  dispose(): void {
    this.stop();
  }

  private applyLookDelta(deltaX: number, deltaY: number): void {
    if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) return;
    if (deltaX === 0 && deltaY === 0) return;
    this.yaw -= deltaX * this.config.lookSensitivity;
    this.pitch = THREE.MathUtils.clamp(
      this.pitch - deltaY * this.config.lookSensitivity,
      -MAX_PITCH_RAD,
      MAX_PITCH_RAD,
    );
    this.lookDirty = true;
  }

  private bindEvents(): void {
    const dom = this.domElement;

    if (typeof window !== "undefined") {
      const onKeyDown = (e: KeyboardEvent) => {
        if (!this.active) return;
        if (isEditableTarget(e.target)) return;

        if (e.code === "Escape") {
          if (e.defaultPrevented) return;
          e.preventDefault();
          this.stop();
          return;
        }
        if (e.code === "ShiftLeft" || e.code === "ShiftRight") {
          this.sprinting = true;
          return;
        }
        if (e.code === "KeyC" && !e.repeat) {
          e.preventDefault();
          this.crouched = !this.crouched;
          return;
        }
        const dir = movementKeyFromCode(e.code);
        if (dir) {
          e.preventDefault();
          this.heldKeys.add(dir);
        }
      };

      const onKeyUp = (e: KeyboardEvent) => {
        if (!this.active) return;
        if (e.code === "ShiftLeft" || e.code === "ShiftRight") {
          this.sprinting = false;
          return;
        }
        const dir = movementKeyFromCode(e.code);
        if (dir) {
          this.heldKeys.delete(dir);
        }
      };

      const onBlur = () => {
        this.heldKeys.clear();
        this.sprinting = false;
        this.draggingLook = false;
      };

      window.addEventListener("keydown", onKeyDown);
      window.addEventListener("keyup", onKeyUp);
      window.addEventListener("blur", onBlur);
      this.cleanupListeners.push(() => {
        window.removeEventListener("keydown", onKeyDown);
        window.removeEventListener("keyup", onKeyUp);
        window.removeEventListener("blur", onBlur);
      });
    }

    if (typeof document !== "undefined") {
      const onPointerLockChange = () => {
        this.pointerLocked = this.domElement !== null && document.pointerLockElement === this.domElement;
        if (this.pointerLocked) {
          this.draggingLook = false;
        }
      };

      const onMouseMove = (e: MouseEvent) => {
        if (!this.active) return;
        if (this.pointerLocked) {
          this.applyLookDelta(e.movementX, e.movementY);
        } else if (this.draggingLook) {
          const dx = e.clientX - this.lastDragX;
          const dy = e.clientY - this.lastDragY;
          this.lastDragX = e.clientX;
          this.lastDragY = e.clientY;
          this.applyLookDelta(dx, dy);
        }
      };

      const onMouseUp = () => {
        this.draggingLook = false;
      };

      document.addEventListener("pointerlockchange", onPointerLockChange);
      document.addEventListener("mousemove", onMouseMove);
      document.addEventListener("mouseup", onMouseUp);
      this.cleanupListeners.push(() => {
        document.removeEventListener("pointerlockchange", onPointerLockChange);
        document.removeEventListener("mousemove", onMouseMove);
        document.removeEventListener("mouseup", onMouseUp);
      });
    }

    if (dom) {
      const onClick = () => {
        if (!this.active || this.pointerLocked) return;
        const lockFn = (dom as HTMLElement & { requestPointerLock?: () => Promise<void> | void }).requestPointerLock;
        if (typeof lockFn === "function") {
          try {
            const maybePromise = lockFn.call(dom);
            if (maybePromise && typeof (maybePromise as Promise<void>).catch === "function") {
              (maybePromise as Promise<void>).catch(() => {
                // Pointer lock declined or unavailable; drag-to-look fallback remains active
              });
            }
          } catch {
            // Pointer lock unavailable; drag-to-look fallback remains active
          }
        }
      };

      const onMouseDown = (e: MouseEvent) => {
        if (!this.active || this.pointerLocked) return;
        if (e.button !== 0) return;
        this.draggingLook = true;
        this.lastDragX = e.clientX;
        this.lastDragY = e.clientY;
      };

      const onWheel = (e: WheelEvent) => {
        if (!this.active || !this.onSpeedStep || e.deltaY === 0) return;
        e.preventDefault();
        this.onSpeedStep(e.deltaY < 0 ? 1 : -1);
      };

      dom.addEventListener("click", onClick);
      dom.addEventListener("mousedown", onMouseDown);
      dom.addEventListener("wheel", onWheel, { passive: false });
      this.cleanupListeners.push(() => {
        dom.removeEventListener("click", onClick);
        dom.removeEventListener("mousedown", onMouseDown);
        dom.removeEventListener("wheel", onWheel);
      });
    }
  }
}
