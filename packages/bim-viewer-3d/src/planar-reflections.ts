import * as THREE from "three";
import { isMesh } from "./scene-objects";

/**
 * Trade-agnostic planar reflection extraction, mirrored virtual-camera math,
 * and multi-plane render-target overlay controller.
 *
 * Works purely on Three.js scene meshes marked with `planarReflection === true`
 * (on either `mesh.userData` or the mesh's material / `material.userData`) and
 * stays independent of domain or discipline concepts.
 */

export const MAX_ACTIVE_PLANAR_REFLECTIONS = 4;

const DEFAULT_RESOLUTION_PX = 512;
const MIN_RESOLUTION_PX = 128;
const MAX_RESOLUTION_PX = 1024;
const COPLANAR_DISTANCE_TOLERANCE_M = 0.05;
const COPLANAR_NORMAL_DOT_THRESHOLD = 0.995;
const OVERLAY_NORMAL_OFFSET_M = 0.002;
const MIN_SURFACE_EXTENT_M = 0.01;
const VERTEX_EXACT_SCAN_LIMIT = 4096;

export interface PlanarReflectionSurfaceSpec {
  readonly id: string;
  readonly center: THREE.Vector3;
  readonly normal: THREE.Vector3;
  readonly widthM: number;
  readonly heightM: number;
  readonly opacity: number;
  readonly roughness?: number;
}

export interface MirroredCameraResult {
  readonly position: THREE.Vector3;
  readonly lookAt: THREE.Vector3;
  readonly up: THREE.Vector3;
  readonly reflectionMatrix: THREE.Matrix4;
}

interface TangentBasis {
  readonly uAxis: THREE.Vector3;
  readonly vAxis: THREE.Vector3;
  readonly normal: THREE.Vector3;
}

interface SurfaceCandidate {
  readonly id: string;
  readonly center: THREE.Vector3;
  readonly normal: THREE.Vector3;
  readonly widthM: number;
  readonly heightM: number;
  readonly opacity: number;
  readonly roughness: number;
  readonly corners: readonly THREE.Vector3[];
}

interface ActivePlanarReflector {
  readonly spec: PlanarReflectionSurfaceSpec;
  readonly renderTarget: THREE.WebGLRenderTarget;
  readonly geometry: THREE.PlaneGeometry;
  readonly material: THREE.ShaderMaterial;
  readonly mesh: THREE.Mesh;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function safeUnitNormal(normal: THREE.Vector3): THREE.Vector3 {
  const n = normal.clone();
  if (!Number.isFinite(n.x) || !Number.isFinite(n.y) || !Number.isFinite(n.z)) {
    return new THREE.Vector3(0, 1, 0);
  }
  const lenSq = n.lengthSq();
  if (lenSq <= 1e-12) {
    return new THREE.Vector3(0, 1, 0);
  }
  return n.divideScalar(Math.sqrt(lenSq));
}

function buildPlaneBasis(normalInput: THREE.Vector3): TangentBasis {
  const normal = safeUnitNormal(normalInput);
  const refUp = Math.abs(normal.y) > 0.99 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
  const uAxis = new THREE.Vector3().crossVectors(refUp, normal).normalize();
  const vAxis = new THREE.Vector3().crossVectors(normal, uAxis).normalize();
  return { uAxis, vAxis, normal };
}

/**
 * Compute the Householder reflection matrix and mirrored virtual-camera pose
 * (`position`, `lookAt`, `up`) for a camera viewing a planar reflector defined
 * by `planePoint` and outward unit `planeNormal`.
 */
export function computeMirroredCamera(
  cameraPos: THREE.Vector3,
  cameraTarget: THREE.Vector3,
  cameraUp: THREE.Vector3,
  planePoint: THREE.Vector3,
  planeNormal: THREE.Vector3,
): MirroredCameraResult {
  const n = safeUnitNormal(planeNormal);
  const d = -n.dot(planePoint);

  const nx = n.x;
  const ny = n.y;
  const nz = n.z;

  const reflectionMatrix = new THREE.Matrix4().set(
    1 - 2 * nx * nx,
    -2 * nx * ny,
    -2 * nx * nz,
    -2 * nx * d,
    -2 * ny * nx,
    1 - 2 * ny * ny,
    -2 * ny * nz,
    -2 * ny * d,
    -2 * nz * nx,
    -2 * nz * ny,
    1 - 2 * nz * nz,
    -2 * nz * d,
    0,
    0,
    0,
    1,
  );

  const position = cameraPos.clone().applyMatrix4(reflectionMatrix);
  const lookAt = cameraTarget.clone().applyMatrix4(reflectionMatrix);

  const upSource =
    cameraUp.lengthSq() > 1e-12 &&
    Number.isFinite(cameraUp.x) &&
    Number.isFinite(cameraUp.y) &&
    Number.isFinite(cameraUp.z)
      ? cameraUp
      : new THREE.Vector3(0, 1, 0);
  const up = upSource.clone().transformDirection(reflectionMatrix);

  return { position, lookAt, up, reflectionMatrix };
}

function readOptionalNumber(obj: unknown, key: string): number | undefined {
  if (!obj || typeof obj !== "object") return undefined;
  const value = (obj as Record<string, unknown>)[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function hasPlanarReflectionFlag(obj: unknown): boolean {
  if (!obj || typeof obj !== "object") return false;
  const rec = obj as Record<string, unknown>;
  if (rec.planarReflection === true) return true;
  const userData = rec.userData;
  if (userData && typeof userData === "object" && (userData as Record<string, unknown>).planarReflection === true) {
    return true;
  }
  return false;
}

function findReflectiveMaterial(mesh: THREE.Mesh): THREE.Material | null {
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  for (const mat of mats) {
    if (mat && hasPlanarReflectionFlag(mat)) return mat;
  }
  if (hasPlanarReflectionFlag(mesh)) {
    const first = mats[0];
    return first ?? null;
  }
  return null;
}

function extractSurfaceNormal(mesh: THREE.Mesh, geometry: THREE.BufferGeometry): THREE.Vector3 {
  const explicitNormal = mesh.userData?.planarReflectionNormal as
    | { readonly x?: number; readonly y?: number; readonly z?: number }
    | undefined;
  if (
    explicitNormal &&
    typeof explicitNormal.x === "number" &&
    typeof explicitNormal.y === "number" &&
    typeof explicitNormal.z === "number"
  ) {
    const v = new THREE.Vector3(explicitNormal.x, explicitNormal.y, explicitNormal.z);
    if (v.lengthSq() > 1e-10) {
      return v.normalize();
    }
  }

  const normalMatrix = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
  const normalAttr = geometry.getAttribute("normal");
  if (normalAttr && normalAttr.count > 0) {
    const sum = new THREE.Vector3();
    const tmp = new THREE.Vector3();
    const step = normalAttr.count > VERTEX_EXACT_SCAN_LIMIT ? Math.ceil(normalAttr.count / VERTEX_EXACT_SCAN_LIMIT) : 1;
    let sampled = 0;
    for (let i = 0; i < normalAttr.count; i += step) {
      tmp.fromBufferAttribute(normalAttr, i).applyMatrix3(normalMatrix);
      const lenSq = tmp.lengthSq();
      if (lenSq > 1e-12) {
        tmp.divideScalar(Math.sqrt(lenSq));
        sum.add(tmp);
        sampled++;
      }
    }
    if (sampled > 0 && sum.length() > sampled * 0.25) {
      return sum.normalize();
    }
  }

  if (!geometry.boundingBox) {
    geometry.computeBoundingBox();
  }
  const bbox = geometry.boundingBox;
  if (bbox) {
    const size = new THREE.Vector3();
    bbox.getSize(size);
    const localThinAxis =
      size.y <= size.x && size.y <= size.z
        ? new THREE.Vector3(0, 1, 0)
        : size.z <= size.x && size.z <= size.y
          ? new THREE.Vector3(0, 0, 1)
          : new THREE.Vector3(1, 0, 0);
    return safeUnitNormal(localThinAxis.applyMatrix3(normalMatrix));
  }

  return new THREE.Vector3(0, 1, 0);
}

function collectWorldSamplePoints(mesh: THREE.Mesh, geometry: THREE.BufferGeometry): THREE.Vector3[] {
  const posAttr = geometry.getAttribute("position");
  const pts: THREE.Vector3[] = [];
  if (posAttr && posAttr.count > 0 && posAttr.count <= VERTEX_EXACT_SCAN_LIMIT) {
    for (let i = 0; i < posAttr.count; i++) {
      pts.push(new THREE.Vector3().fromBufferAttribute(posAttr, i).applyMatrix4(mesh.matrixWorld));
    }
    return pts;
  }

  if (!geometry.boundingBox) {
    geometry.computeBoundingBox();
  }
  const bbox = geometry.boundingBox;
  if (!bbox) return pts;

  const xs = [bbox.min.x, bbox.max.x];
  const ys = [bbox.min.y, bbox.max.y];
  const zs = [bbox.min.z, bbox.max.z];
  for (const x of xs) {
    for (const y of ys) {
      for (const z of zs) {
        pts.push(new THREE.Vector3(x, y, z).applyMatrix4(mesh.matrixWorld));
      }
    }
  }
  return pts;
}

function buildSurfaceCandidate(mesh: THREE.Mesh, material: THREE.Material | null, index: number): SurfaceCandidate | null {
  const geometry = mesh.geometry;
  if (!(geometry instanceof THREE.BufferGeometry)) return null;
  const posAttr = geometry.getAttribute("position");
  if (!posAttr || posAttr.count < 3) return null;

  const worldPoints = collectWorldSamplePoints(mesh, geometry);
  if (worldPoints.length < 3) return null;

  const normal = extractSurfaceNormal(mesh, geometry);
  const basis = buildPlaneBasis(normal);

  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  let maxW = -Infinity;

  for (const p of worldPoints) {
    const u = p.dot(basis.uAxis);
    const v = p.dot(basis.vAxis);
    const w = p.dot(basis.normal);
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
    if (w > maxW) maxW = w;
  }

  const widthM = maxU - minU;
  const heightM = maxV - minV;
  if (!Number.isFinite(widthM) || !Number.isFinite(heightM) || widthM < MIN_SURFACE_EXTENT_M || heightM < MIN_SURFACE_EXTENT_M) {
    return null;
  }

  const midU = 0.5 * (minU + maxU);
  const midV = 0.5 * (minV + maxV);
  const center = new THREE.Vector3()
    .addScaledVector(basis.uAxis, midU)
    .addScaledVector(basis.vAxis, midV)
    .addScaledVector(basis.normal, maxW);

  const corners: THREE.Vector3[] = [
    new THREE.Vector3().addScaledVector(basis.uAxis, minU).addScaledVector(basis.vAxis, minV).addScaledVector(basis.normal, maxW),
    new THREE.Vector3().addScaledVector(basis.uAxis, maxU).addScaledVector(basis.vAxis, minV).addScaledVector(basis.normal, maxW),
    new THREE.Vector3().addScaledVector(basis.uAxis, maxU).addScaledVector(basis.vAxis, maxV).addScaledVector(basis.normal, maxW),
    new THREE.Vector3().addScaledVector(basis.uAxis, minU).addScaledVector(basis.vAxis, maxV).addScaledVector(basis.normal, maxW),
  ];

  const roughness = clamp(
    readOptionalNumber(mesh.userData, "planarReflectionRoughness") ??
      readOptionalNumber(material?.userData, "planarReflectionRoughness") ??
      readOptionalNumber(material, "roughness") ??
      0.15,
    0,
    1,
  );
  const defaultOpacity = clamp(1 - roughness * 0.85, 0.15, 0.95);
  const opacity = clamp(
    readOptionalNumber(mesh.userData, "planarReflectionOpacity") ??
      readOptionalNumber(material?.userData, "planarReflectionOpacity") ??
      defaultOpacity,
    0.05,
    1,
  );

  const rawId =
    (typeof mesh.userData?.planarReflectionId === "string" && mesh.userData.planarReflectionId.trim().length > 0
      ? mesh.userData.planarReflectionId.trim()
      : null) ??
    (mesh.name.trim().length > 0 ? mesh.name.trim() : null) ??
    `reflector-${index}`;

  return {
    id: rawId,
    center,
    normal: basis.normal,
    widthM,
    heightM,
    opacity,
    roughness,
    corners,
  };
}

function mergeCoplanarCandidates(candidates: readonly SurfaceCandidate[]): PlanarReflectionSurfaceSpec[] {
  const clusters: SurfaceCandidate[][] = [];

  for (const candidate of candidates) {
    let matchedCluster: SurfaceCandidate[] | null = null;
    for (const cluster of clusters) {
      const rep = cluster[0];
      if (!rep) continue;
      if (rep.normal.dot(candidate.normal) < COPLANAR_NORMAL_DOT_THRESHOLD) continue;
      const planeDelta = Math.abs(rep.normal.dot(candidate.center) - rep.normal.dot(rep.center));
      if (planeDelta <= COPLANAR_DISTANCE_TOLERANCE_M) {
        matchedCluster = cluster;
        break;
      }
    }
    if (matchedCluster) {
      matchedCluster.push(candidate);
    } else {
      clusters.push([candidate]);
    }
  }

  const specs: PlanarReflectionSurfaceSpec[] = [];
  for (const cluster of clusters) {
    let primary = cluster[0];
    if (!primary) continue;
    let primaryArea = primary.widthM * primary.heightM;
    let totalArea = 0;
    let weightedOpacity = 0;
    let weightedRoughness = 0;
    let weightedW = 0;

    for (const item of cluster) {
      const area = item.widthM * item.heightM;
      totalArea += area;
      weightedOpacity += item.opacity * area;
      weightedRoughness += item.roughness * area;
      if (area > primaryArea) {
        primary = item;
        primaryArea = area;
      }
    }

    const basis = buildPlaneBasis(primary.normal);
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;

    for (const item of cluster) {
      const area = item.widthM * item.heightM;
      weightedW += item.center.dot(basis.normal) * area;
      for (const corner of item.corners) {
        const u = corner.dot(basis.uAxis);
        const v = corner.dot(basis.vAxis);
        if (u < minU) minU = u;
        if (u > maxU) maxU = u;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
    }

    const widthM = maxU - minU;
    const heightM = maxV - minV;
    if (!Number.isFinite(widthM) || !Number.isFinite(heightM) || widthM < MIN_SURFACE_EXTENT_M || heightM < MIN_SURFACE_EXTENT_M) {
      continue;
    }

    const planeW = totalArea > 0 ? weightedW / totalArea : primary.center.dot(basis.normal);
    const center = new THREE.Vector3()
      .addScaledVector(basis.uAxis, 0.5 * (minU + maxU))
      .addScaledVector(basis.vAxis, 0.5 * (minV + maxV))
      .addScaledVector(basis.normal, planeW);

    specs.push({
      id: primary.id,
      center,
      normal: basis.normal.clone(),
      widthM,
      heightM,
      opacity: clamp(totalArea > 0 ? weightedOpacity / totalArea : primary.opacity, 0.05, 1),
      roughness: clamp(totalArea > 0 ? weightedRoughness / totalArea : primary.roughness, 0, 1),
    });
  }

  return specs;
}

/**
 * Traverse `root` for meshes marked with `planarReflection === true` (on mesh
 * `userData`, material, or `material.userData`), merge coplanar duplicates
 * within `0.05 m`, sort largest area first, and cap at `maxCount`.
 */
export function extractReflectiveSurfacesFromScene(
  root: THREE.Object3D,
  maxCount = MAX_ACTIVE_PLANAR_REFLECTIONS,
): PlanarReflectionSurfaceSpec[] {
  const limit = Math.max(0, Math.floor(Number.isFinite(maxCount) ? maxCount : MAX_ACTIVE_PLANAR_REFLECTIONS));
  if (limit === 0) return [];

  root.updateWorldMatrix(true, true);

  const candidates: SurfaceCandidate[] = [];
  let index = 0;
  root.traverse((obj) => {
    if (!obj.visible) return;
    if (obj.userData?.isPlanarReflectorOverlay === true) return;
    if (!isMesh(obj)) return;

    const flagged = hasPlanarReflectionFlag(obj);
    const material = findReflectiveMaterial(obj);
    if (!flagged && !material) return;

    const candidate = buildSurfaceCandidate(obj, material, index++);
    if (candidate) {
      candidates.push(candidate);
    }
  });

  if (candidates.length === 0) return [];

  const merged = mergeCoplanarCandidates(candidates);
  merged.sort((a, b) => {
    const areaDiff = b.widthM * b.heightM - a.widthM * a.heightM;
    if (Math.abs(areaDiff) > 1e-6) return areaDiff;
    return a.id.localeCompare(b.id);
  });

  return merged.slice(0, limit);
}

const PLANAR_REFLECTION_VERTEX_SHADER = /* glsl */ `
uniform mat4 uTextureMatrix;
varying vec4 vReflectUv;
varying vec3 vWorldPos;

void main() {
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  vReflectUv = uTextureMatrix * worldPosition;
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const PLANAR_REFLECTION_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D tReflection;
uniform float uOpacity;
uniform float uRoughness;
uniform vec3 uPlaneNormal;

varying vec4 vReflectUv;
varying vec3 vWorldPos;

void main() {
  if (vReflectUv.w <= 0.0001) {
    discard;
  }
  vec2 uv = clamp(vReflectUv.xy / vReflectUv.w, vec2(0.0), vec2(1.0));
  vec4 reflected = texture2D(tReflection, uv);

  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  float ndotv = clamp(dot(normalize(uPlaneNormal), viewDir), 0.0, 1.0);
  float fresnel = 0.25 + 0.75 * pow(1.0 - ndotv, 3.0);
  float smoothness = 1.0 - clamp(uRoughness, 0.0, 1.0) * 0.65;
  float alpha = clamp(uOpacity * fresnel * smoothness, 0.0, 1.0);

  gl_FragColor = vec4(reflected.rgb, alpha);
}
`;

const CLIP_TO_UV_BIAS_MATRIX = new THREE.Matrix4().set(
  0.5, 0.0, 0.0, 0.5,
  0.0, 0.5, 0.0, 0.5,
  0.0, 0.0, 0.5, 0.5,
  0.0, 0.0, 0.0, 1.0,
);

/**
 * Manages offscreen mirrored render targets and screen-projected reflector
 * overlay quads for up to `MAX_ACTIVE_PLANAR_REFLECTIONS` planar surfaces.
 */
export class PlanarReflectionController {
  readonly group = new THREE.Group();

  private readonly virtualCamera = new THREE.PerspectiveCamera();
  private readonly tmpCamPos = new THREE.Vector3();
  private readonly tmpCamDir = new THREE.Vector3();
  private readonly tmpCamTarget = new THREE.Vector3();
  private readonly tmpCamUp = new THREE.Vector3();
  private readonly tmpToCam = new THREE.Vector3();

  private enabled = true;
  private resolutionPx = DEFAULT_RESOLUTION_PX;
  private planes: ActivePlanarReflector[] = [];
  private disposed = false;

  constructor() {
    this.group.name = "planar-reflections";
    this.group.userData.nonPickable = true;
    this.group.userData.isPlanarReflectorOverlay = true;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = Boolean(enabled);
    this.group.visible = this.enabled && this.planes.length > 0;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setResolution(px: number): void {
    const clamped = Math.round(clamp(px, MIN_RESOLUTION_PX, MAX_RESOLUTION_PX));
    if (clamped === this.resolutionPx) return;
    this.resolutionPx = clamped;
    for (const entry of this.planes) {
      entry.renderTarget.setSize(this.resolutionPx, this.resolutionPx);
    }
  }

  getResolution(): number {
    return this.resolutionPx;
  }

  /**
   * Extract reflective planar surfaces from `root` and build offset overlay
   * quads paired with dedicated offscreen `WebGLRenderTarget`s.
   */
  syncFromRoot(root: THREE.Object3D): void {
    if (this.disposed) return;
    this.clearPlanes();

    const specs = extractReflectiveSurfacesFromScene(root, MAX_ACTIVE_PLANAR_REFLECTIONS);
    for (const spec of specs) {
      const renderTarget = new THREE.WebGLRenderTarget(this.resolutionPx, this.resolutionPx, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        depthBuffer: true,
      });

      const geometry = new THREE.PlaneGeometry(spec.widthM, spec.heightM);
      const material = new THREE.ShaderMaterial({
        uniforms: {
          tReflection: { value: renderTarget.texture },
          uTextureMatrix: { value: new THREE.Matrix4() },
          uOpacity: { value: spec.opacity },
          uRoughness: { value: spec.roughness ?? 0.15 },
          uPlaneNormal: { value: spec.normal.clone() },
        },
        vertexShader: PLANAR_REFLECTION_VERTEX_SHADER,
        fragmentShader: PLANAR_REFLECTION_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });

      const basis = buildPlaneBasis(spec.normal);
      const basisMatrix = new THREE.Matrix4().makeBasis(basis.uAxis, basis.vAxis, basis.normal);

      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = `planar-reflector:${spec.id}`;
      mesh.position.copy(spec.center).addScaledVector(basis.normal, OVERLAY_NORMAL_OFFSET_M);
      mesh.quaternion.setFromRotationMatrix(basisMatrix);
      mesh.renderOrder = 2;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.userData.nonPickable = true;
      mesh.userData.isPlanarReflectorOverlay = true;
      mesh.userData.planarReflectionId = spec.id;

      this.group.add(mesh);
      this.planes.push({ spec, renderTarget, geometry, material, mesh });
    }

    this.group.visible = this.enabled && this.planes.length > 0;
  }

  /**
   * Render each front-facing active reflector from its mirrored virtual camera
   * while hiding the overlay group to avoid feedback loops. Always restores the
   * renderer's previous render target in `finally`.
   */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    if (this.disposed || !this.enabled || this.planes.length === 0) return;

    camera.updateMatrixWorld();
    this.tmpCamPos.setFromMatrixPosition(camera.matrixWorld);
    camera.getWorldDirection(this.tmpCamDir);
    this.tmpCamTarget.copy(this.tmpCamPos).add(this.tmpCamDir);
    this.tmpCamUp.set(0, 1, 0).transformDirection(camera.matrixWorld);

    const prevTarget = renderer.getRenderTarget();
    const prevGroupVisible = this.group.visible;
    const hasXr = renderer.xr !== undefined && renderer.xr !== null;
    const prevXrEnabled = hasXr ? renderer.xr.enabled : false;
    const hasShadowMap = renderer.shadowMap !== undefined && renderer.shadowMap !== null;
    const prevShadowAutoUpdate = hasShadowMap ? renderer.shadowMap.autoUpdate : false;

    this.group.visible = false;
    if (hasXr) renderer.xr.enabled = false;
    if (hasShadowMap) renderer.shadowMap.autoUpdate = false;

    try {
      for (const entry of this.planes) {
        const { spec, renderTarget, material, mesh } = entry;
        this.tmpToCam.subVectors(this.tmpCamPos, spec.center);
        if (spec.normal.dot(this.tmpToCam) <= 1e-3) {
          mesh.visible = false;
          continue;
        }
        mesh.visible = true;

        const mirrored = computeMirroredCamera(
          this.tmpCamPos,
          this.tmpCamTarget,
          this.tmpCamUp,
          spec.center,
          spec.normal,
        );

        this.virtualCamera.fov = camera.fov;
        this.virtualCamera.aspect = camera.aspect;
        this.virtualCamera.near = camera.near;
        this.virtualCamera.far = camera.far;
        this.virtualCamera.zoom = camera.zoom;
        this.virtualCamera.position.copy(mirrored.position);
        this.virtualCamera.up.copy(mirrored.up);
        this.virtualCamera.lookAt(mirrored.lookAt);
        this.virtualCamera.updateMatrixWorld(true);
        this.virtualCamera.updateProjectionMatrix();

        const textureMatrix = material.uniforms.uTextureMatrix?.value as THREE.Matrix4 | undefined;
        if (textureMatrix) {
          textureMatrix
            .copy(CLIP_TO_UV_BIAS_MATRIX)
            .multiply(this.virtualCamera.projectionMatrix)
            .multiply(this.virtualCamera.matrixWorldInverse);
        }

        renderer.setRenderTarget(renderTarget);
        if (typeof renderer.clear === "function") {
          renderer.clear();
        }
        renderer.render(scene, this.virtualCamera);
      }
    } finally {
      renderer.setRenderTarget(prevTarget);
      if (hasXr) renderer.xr.enabled = prevXrEnabled;
      if (hasShadowMap) renderer.shadowMap.autoUpdate = prevShadowAutoUpdate;
      this.group.visible = prevGroupVisible;
    }
  }

  activePlaneCount(): number {
    if (this.disposed || !this.enabled) return 0;
    return this.planes.length;
  }

  private clearPlanes(): void {
    for (const entry of this.planes) {
      entry.renderTarget.dispose();
      entry.geometry.dispose();
      entry.material.dispose();
    }
    this.planes = [];
    this.group.clear();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearPlanes();
    this.group.visible = false;
  }
}
