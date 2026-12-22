import * as THREE from "three";
import { isInstancedMesh, isLine, isMaterial, isMesh, isPoints } from "./scene-objects";
import {
  materialOf,
  parseHexColor,
  querySurfaceElevation,
  siteImageryCorners,
  siteOf,
  visualAssetOf,
  type ModelState,
  type SiteContextMassing,
  type SiteImageryDrape,
  type SiteScatterGroup,
  type SiteVisualContext,
  type Vec2,
  type VisualAssetDef,
} from "@permitzip/bim-kernel";
import {
  DEFAULT_SITE_CONTEXT_VISIBILITY,
  type SiteContextVisibility,
} from "./atmosphere-controller";
import { kernelToScene, MM } from "./coords";
import type { VisualAssetManager } from "./visual-assets";

export type { SiteContextVisibility } from "./atmosphere-controller";

/**
 * Georeferenced 3D site-context renderer (`imageryDrape`, `surroundingMassing`,
 * and GPU-instanced `scatterGroups`) anchored to `SiteElement.visualContext`.
 *
 * All model reads stay strictly O(1) or indexed (`siteOf(model)`,
 * `querySurfaceElevation`, `materialOf`, `visualAssetOf`) — never scanning
 * `model.elements`. Every generated Three.js object is stamped with
 * `userData.isSiteContext = true` so raycasters, selection, and bounds queries
 * can filter context geometry cleanly.
 */

export const SITE_CONTEXT_GROUP_NAME = "mutinybim-site-context";

const DEG_TO_RAD = Math.PI / 180;
/** Vertical lift (mm) applied to terrain-draped imagery to prevent Z-fighting with ground triangles. */
const IMAGERY_LIFT_MM = 25;
const MIN_IMAGERY_SEGMENTS = 8;
const MAX_IMAGERY_SEGMENTS = 64;
const IMAGERY_TARGET_STEP_M = 4;

const DEFAULT_MASSING_COLOR_HEX = 0xd8dce2;
const MASSING_EDGE_COLOR_HEX = 0x8d97a5;
const MASSING_EDGE_THRESHOLD_DEG = 28;

const DEFAULT_VEGETATION_CANOPY_HEX = 0x5d8258;
const DEFAULT_VEGETATION_TRUNK_HEX = 0x6b5344;
const DEFAULT_SCATTER_FALLBACK_HEX = 0x8c96a4;

const SAFE_SITE_IMAGERY_URI_RE =
  /^(?:https:\/\/[^\s/][^\s]*|\/(?!\/)[^\s]+|data:image\/(?:png|jpeg|jpg|webp|avif|gif);base64,[A-Za-z0-9+/=]+)$/;

/** Validate whether a site imagery drape URI is safe (`https://`, root-relative `/...`, or base64 raster `data:image/...`). */
export function isSafeSiteImageryUri(uri: string): boolean {
  if (typeof uri !== "string" || uri.length === 0) return false;
  return SAFE_SITE_IMAGERY_URI_RE.test(uri);
}

export interface SiteContextRendererOptions {
  /** Optional shared `VisualAssetManager` for asynchronous `.glb`/`.gltf` scatter prototype loading. */
  readonly assetManager?: VisualAssetManager | null;
  /** Optional callback invoked when an async imagery texture or scatter GLB finishes upgrading. */
  readonly onNeedsRender?: () => void;
  /** Optional texture loader override (primarily for headless testing). */
  readonly textureLoader?: (
    uri: string,
    onLoad: (texture: THREE.Texture) => void,
    onError?: () => void,
  ) => void;
  /** Optional async scatter prototype loader override (primarily for headless testing). */
  readonly scatterPrototypeLoader?: (uri: string, asset: VisualAssetDef) => Promise<THREE.Group | null>;
  /** Initial per-layer visibility (defaults to all visible). */
  readonly visibility?: Partial<SiteContextVisibility>;
}

export interface SiteContextSyncOptions {
  /** Bypass `site.visualContext` fingerprint memoization (e.g. after terrain edits). */
  readonly force?: boolean;
}

const visualContextFingerprintCache = new WeakMap<SiteVisualContext, string>();

function fingerprintVisualContext(vc: SiteVisualContext | undefined): string {
  if (!vc) return "empty";
  const cached = visualContextFingerprintCache.get(vc);
  if (cached !== undefined) return cached;

  const parts: string[] = [];

  if (vc.imageryDrape) {
    const d = vc.imageryDrape;
    const b = d.boundsMm;
    parts.push(
      `img:${d.uri}|${b.minX},${b.minY},${b.maxX},${b.maxY}|${d.opacity ?? 1}|${d.rotationDeg ?? 0}`,
    );
  } else {
    parts.push("img:none");
  }

  if (vc.surroundingMassing && vc.surroundingMassing.length > 0) {
    const massingParts: string[] = [];
    for (const m of vc.surroundingMassing) {
      const outlineKey = m.outline.map((p) => `${p.x},${p.y}`).join(";");
      massingParts.push(
        `${m.id}|${m.baseElevationMm ?? "auto"}|${m.heightMm}|${m.materialId ?? ""}|${outlineKey}`,
      );
    }
    parts.push(`mass:${massingParts.join("#")}`);
  } else {
    parts.push("mass:none");
  }

  if (vc.scatterGroups && vc.scatterGroups.length > 0) {
    const scatterParts: string[] = [];
    for (const g of vc.scatterGroups) {
      const instKey = g.instances
        .map((i) => `${i.x},${i.y},${i.z ?? "auto"},${i.scale ?? 1},${i.rotationDeg ?? 0}`)
        .join(";");
      scatterParts.push(`${g.id}|${g.assetId}|${instKey}`);
    }
    parts.push(`scat:${scatterParts.join("#")}`);
  } else {
    parts.push("scat:none");
  }

  const fp = parts.join("||");
  visualContextFingerprintCache.set(vc, fp);
  return fp;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function positiveOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback;
}

function stampSiteContext(obj: THREE.Object3D): void {
  obj.userData.isSiteContext = true;
}

function disposeObjectSubtree(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const instancedMeshes: THREE.InstancedMesh[] = [];

  root.traverse((obj) => {
    if (isInstancedMesh(obj)) {
      instancedMeshes.push(obj);
    }
    if (isMesh(obj) || isLine(obj) || isPoints(obj)) {
      if (obj.geometry instanceof THREE.BufferGeometry) {
        geometries.add(obj.geometry);
      }
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (isMaterial(m)) {
          materials.add(m);
        }
      }
    }
  });

  for (const im of instancedMeshes) im.dispose();
  for (const g of geometries) g.dispose();
  for (const m of materials) m.dispose();
  root.clear();
}

function sanitizeOutline(outline: readonly Vec2[]): Vec2[] {
  const pts: Vec2[] = [];
  for (const p of outline) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const prev = pts[pts.length - 1];
    if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) < 1e-3) continue;
    pts.push(p);
  }
  if (pts.length >= 2) {
    const first = pts[0]!;
    const last = pts[pts.length - 1]!;
    if (Math.hypot(first.x - last.x, first.y - last.y) < 1e-3) {
      pts.pop();
    }
  }
  return pts;
}

function outlineCentroid(outline: readonly Vec2[]): Vec2 {
  let sx = 0;
  let sy = 0;
  for (const p of outline) {
    sx += p.x;
    sy += p.y;
  }
  const n = Math.max(1, outline.length);
  return { x: sx / n, y: sy / n };
}

function cloneMaterialPreservingTextures(mat: THREE.Material | THREE.Material[]): THREE.Material | THREE.Material[] {
  if (Array.isArray(mat)) {
    return mat.map((m) => m.clone());
  }
  return mat.clone();
}

function buildInstancedMeshesFromPrototype(
  prototypeRoot: THREE.Group,
  matrices: readonly THREE.Matrix4[],
  groupId: string,
  assetId: string,
): THREE.InstancedMesh[] {
  prototypeRoot.updateMatrixWorld(true);
  const protoMeshes: THREE.Mesh[] = [];
  prototypeRoot.traverse((obj) => {
    if (isMesh(obj) && obj.geometry instanceof THREE.BufferGeometry) {
      protoMeshes.push(obj);
    }
  });

  if (protoMeshes.length === 0 || matrices.length === 0) return [];

  const out: THREE.InstancedMesh[] = [];
  const combined = new THREE.Matrix4();

  for (let mIdx = 0; mIdx < protoMeshes.length; mIdx++) {
    const src = protoMeshes[mIdx]!;
    const clonedGeo = src.geometry.clone();
    const clonedMat = cloneMaterialPreservingTextures(src.material);
    const instanced = new THREE.InstancedMesh(clonedGeo, clonedMat, matrices.length);
    instanced.name = `site-scatter-mesh:${groupId}:${mIdx}`;
    instanced.castShadow = true;
    instanced.receiveShadow = true;
    instanced.userData = {
      isSiteContext: true,
      scatterGroupId: groupId,
      assetId,
      isFallback: false,
    };

    for (let i = 0; i < matrices.length; i++) {
      combined.copy(matrices[i]!).multiply(src.matrixWorld);
      instanced.setMatrixAt(i, combined);
    }
    instanced.instanceMatrix.needsUpdate = true;
    instanced.computeBoundingBox();
    instanced.computeBoundingSphere();
    out.push(instanced);
  }

  return out;
}

function buildFallbackScatterMeshes(
  group: SiteScatterGroup,
  assetDef: VisualAssetDef | null,
  matrices: readonly THREE.Matrix4[],
): THREE.InstancedMesh[] {
  const count = matrices.length;
  if (count === 0) return [];

  const isVegetation = assetDef?.catalogKind === "vegetation";
  const widthM = positiveOr(assetDef?.boundsMm?.widthMm, isVegetation ? 2400 : 1000) * MM;
  const depthM = positiveOr(assetDef?.boundsMm?.depthMm, isVegetation ? 2400 : 1000) * MM;
  const heightM = positiveOr(assetDef?.boundsMm?.heightMm, isVegetation ? 4500 : 1500) * MM;
  const swatchHex =
    (assetDef?.previewColor ? parseHexColor(assetDef.previewColor) : null) ??
    (isVegetation ? DEFAULT_VEGETATION_CANOPY_HEX : DEFAULT_SCATTER_FALLBACK_HEX);

  if (isVegetation) {
    const trunkHeightM = Math.max(0.4, heightM * 0.34);
    const trunkRadiusM = Math.max(0.06, Math.min(widthM, depthM) * 0.08);
    const trunkGeo = new THREE.CylinderGeometry(trunkRadiusM * 0.78, trunkRadiusM, trunkHeightM, 7);
    trunkGeo.translate(0, trunkHeightM * 0.5, 0);
    const trunkMat = new THREE.MeshStandardMaterial({
      color: DEFAULT_VEGETATION_TRUNK_HEX,
      roughness: 0.94,
      metalness: 0,
    });
    const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
    trunkMesh.name = `site-scatter-fallback-trunk:${group.id}`;
    trunkMesh.castShadow = true;
    trunkMesh.receiveShadow = true;
    trunkMesh.userData = {
      isSiteContext: true,
      scatterGroupId: group.id,
      assetId: group.assetId,
      isFallback: true,
    };

    const canopyHeightM = Math.max(0.6, heightM - trunkHeightM * 0.8);
    const canopyRadiusM = Math.max(0.25, Math.min(widthM, depthM) * 0.45);
    const canopyGeo = new THREE.ConeGeometry(canopyRadiusM, canopyHeightM, 8);
    canopyGeo.translate(0, trunkHeightM * 0.8 + canopyHeightM * 0.5, 0);
    const canopyMat = new THREE.MeshStandardMaterial({
      color: swatchHex,
      roughness: 0.88,
      metalness: 0,
    });
    const canopyMesh = new THREE.InstancedMesh(canopyGeo, canopyMat, count);
    canopyMesh.name = `site-scatter-fallback-canopy:${group.id}`;
    canopyMesh.castShadow = true;
    canopyMesh.receiveShadow = true;
    canopyMesh.userData = {
      isSiteContext: true,
      scatterGroupId: group.id,
      assetId: group.assetId,
      isFallback: true,
    };

    for (let i = 0; i < count; i++) {
      const m = matrices[i]!;
      trunkMesh.setMatrixAt(i, m);
      canopyMesh.setMatrixAt(i, m);
    }
    trunkMesh.instanceMatrix.needsUpdate = true;
    canopyMesh.instanceMatrix.needsUpdate = true;
    trunkMesh.computeBoundingSphere();
    canopyMesh.computeBoundingSphere();
    return [trunkMesh, canopyMesh];
  }

  const boxGeo = new THREE.BoxGeometry(widthM, heightM, depthM);
  boxGeo.translate(0, heightM * 0.5, 0);
  const boxMat = new THREE.MeshStandardMaterial({
    color: swatchHex,
    roughness: 0.86,
    metalness: 0.04,
  });
  const mesh = new THREE.InstancedMesh(boxGeo, boxMat, count);
  mesh.name = `site-scatter-fallback:${group.id}`;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData = {
    isSiteContext: true,
    scatterGroupId: group.id,
    assetId: group.assetId,
    isFallback: true,
  };
  for (let i = 0; i < count; i++) {
    mesh.setMatrixAt(i, matrices[i]!);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  return [mesh];
}

/**
 * Manages the georeferenced 3D site-context scene subtree (`mutinybim-site-context`)
 * containing terrain-draped imagery, surrounding context massing extrusions,
 * and GPU-instanced site scatter with O(1) memoization and full GPU disposal.
 */
export class SiteContextRenderer {
  readonly group: THREE.Group;
  readonly imageryGroup: THREE.Group;
  readonly massingGroup: THREE.Group;
  readonly scatterGroup: THREE.Group;

  private assetManager: VisualAssetManager | null;
  private readonly onNeedsRender?: () => void;
  private readonly textureLoader?: SiteContextRendererOptions["textureLoader"];
  private readonly scatterPrototypeLoader?: SiteContextRendererOptions["scatterPrototypeLoader"];

  private visibility: SiteContextVisibility = { ...DEFAULT_SITE_CONTEXT_VISIBILITY };
  private lastModel: ModelState | null = null;
  private lastVisualContextRef: SiteVisualContext | undefined = undefined;
  private lastFingerprint: string | null = null;
  private hasSynced = false;
  private rebuildCount = 0;
  private buildGeneration = 0;
  private disposed = false;
  private readonly ownedTextures = new Set<THREE.Texture>();

  constructor(options?: SiteContextRendererOptions) {
    this.assetManager = options?.assetManager ?? null;
    this.onNeedsRender = options?.onNeedsRender;
    this.textureLoader = options?.textureLoader;
    this.scatterPrototypeLoader = options?.scatterPrototypeLoader;

    this.group = new THREE.Group();
    this.group.name = SITE_CONTEXT_GROUP_NAME;
    stampSiteContext(this.group);

    this.imageryGroup = new THREE.Group();
    this.imageryGroup.name = `${SITE_CONTEXT_GROUP_NAME}:imagery`;
    stampSiteContext(this.imageryGroup);

    this.massingGroup = new THREE.Group();
    this.massingGroup.name = `${SITE_CONTEXT_GROUP_NAME}:massing`;
    stampSiteContext(this.massingGroup);

    this.scatterGroup = new THREE.Group();
    this.scatterGroup.name = `${SITE_CONTEXT_GROUP_NAME}:scatter`;
    stampSiteContext(this.scatterGroup);

    this.group.add(this.imageryGroup, this.massingGroup, this.scatterGroup);

    if (options?.visibility) {
      this.setVisibility(options.visibility);
    }
  }

  /** Attach or swap the shared `VisualAssetManager` (upgrading any fallback scatter groups to real `.glb` meshes). */
  setAssetManager(manager: VisualAssetManager | null): void {
    if (this.assetManager === manager || this.disposed) return;
    this.assetManager = manager;
    if (manager && this.lastModel && this.scatterGroup.children.some((c) => c.userData.isFallback === true)) {
      this.sync(this.lastModel, { force: true });
    }
  }

  /** Toggle visibility of the terrain, imagery, massing, and scatter sub-groups without rebuilding geometry. */
  setVisibility(visibility: Partial<SiteContextVisibility>): void {
    this.visibility = {
      terrain: visibility.terrain ?? this.visibility.terrain,
      imagery: visibility.imagery ?? this.visibility.imagery,
      massing: visibility.massing ?? this.visibility.massing,
      scatter: visibility.scatter ?? this.visibility.scatter,
    };
    this.imageryGroup.visible = this.visibility.imagery;
    this.massingGroup.visible = this.visibility.massing;
    this.scatterGroup.visible = this.visibility.scatter;
  }

  getVisibility(): SiteContextVisibility {
    return this.visibility;
  }

  /** Total number of full geometry rebuilds performed by this renderer instance. */
  getRebuildCount(): number {
    return this.rebuildCount;
  }

  getLastFingerprint(): string | null {
    return this.lastFingerprint;
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  /**
   * Synchronize the site-context subtree with `model`'s `SiteElement.visualContext`.
   *
   * Returns `true` when geometry was rebuilt, or `false` on an O(1) cache hit
   * (or when the renderer has been disposed).
   */
  sync(model: ModelState, options?: SiteContextSyncOptions): boolean {
    if (this.disposed) return false;
    this.lastModel = model;

    const site = siteOf(model);
    const vc = site.visualContext;
    const force = options?.force === true;

    // O(1) reference fast path when `site.visualContext` is unchanged.
    if (!force && this.hasSynced && vc === this.lastVisualContextRef) {
      return false;
    }

    const fingerprint = fingerprintVisualContext(vc);
    if (!force && this.hasSynced && fingerprint === this.lastFingerprint) {
      this.lastVisualContextRef = vc;
      return false;
    }

    this.clearBuiltContent();
    const generation = ++this.buildGeneration;
    this.lastVisualContextRef = vc;
    this.lastFingerprint = fingerprint;
    this.hasSynced = true;
    this.rebuildCount += 1;

    if (!vc) {
      return true;
    }

    if (vc.imageryDrape) {
      this.buildImageryDrape(model, vc.imageryDrape, generation);
    }

    if (vc.surroundingMassing && vc.surroundingMassing.length > 0) {
      this.buildSurroundingMassing(model, vc.surroundingMassing);
    }

    if (vc.scatterGroups && vc.scatterGroups.length > 0) {
      this.buildScatterGroups(model, vc.scatterGroups, generation);
    }

    return true;
  }

  /** Dispose all GPU geometries, materials, and owned textures and detach from parent scene. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.buildGeneration += 1;
    this.clearBuiltContent();
    this.group.parent?.remove(this.group);
    this.lastVisualContextRef = undefined;
    this.lastFingerprint = null;
    this.hasSynced = false;
  }

  private clearBuiltContent(): void {
    disposeObjectSubtree(this.imageryGroup);
    disposeObjectSubtree(this.massingGroup);
    disposeObjectSubtree(this.scatterGroup);
    for (const tex of this.ownedTextures) {
      tex.dispose();
    }
    this.ownedTextures.clear();
  }

  private buildImageryDrape(
    model: ModelState,
    drape: SiteImageryDrape,
    generation: number,
  ): void {
    if (!isSafeSiteImageryUri(drape.uri)) return;
    const { minX, minY, maxX, maxY } = drape.boundsMm;
    if (
      !Number.isFinite(minX) ||
      !Number.isFinite(minY) ||
      !Number.isFinite(maxX) ||
      !Number.isFinite(maxY) ||
      maxX <= minX ||
      maxY <= minY
    ) {
      return;
    }

    const spanXMm = maxX - minX;
    const spanYMm = maxY - minY;
    const segX = Math.round(
      clamp(Math.ceil((spanXMm * MM) / IMAGERY_TARGET_STEP_M), MIN_IMAGERY_SEGMENTS, MAX_IMAGERY_SEGMENTS),
    );
    const segY = Math.round(
      clamp(Math.ceil((spanYMm * MM) / IMAGERY_TARGET_STEP_M), MIN_IMAGERY_SEGMENTS, MAX_IMAGERY_SEGMENTS),
    );

    const cols = segX + 1;
    const rows = segY + 1;
    const vertexCount = cols * rows;
    const positions = new Float32Array(vertexCount * 3);
    const uvs = new Float32Array(vertexCount * 2);

    // The picture's bottom-left corner and its two edge vectors (turned by `rotationDeg`).
    const corners = siteImageryCorners(drape);
    const ux = corners.br.x - corners.bl.x;
    const uy = corners.br.y - corners.bl.y;
    const vx = corners.tl.x - corners.bl.x;
    const vy = corners.tl.y - corners.bl.y;
    let vCursor = 0;
    for (let iy = 0; iy < rows; iy++) {
      const v = iy / segY;
      for (let ix = 0; ix < cols; ix++) {
        const u = ix / segX;
        const xMm = corners.bl.x + u * ux + v * vx;
        const yMm = corners.bl.y + u * uy + v * vy;
        const sample = querySurfaceElevation(model.elements, xMm, yMm, { includeSlope: false });
        const zMm = (sample ? sample.elevationMm : 0) + IMAGERY_LIFT_MM;
        const [sx, sy, sz] = kernelToScene(xMm, yMm, zMm);

        const pOff = vCursor * 3;
        positions[pOff] = sx;
        positions[pOff + 1] = sy;
        positions[pOff + 2] = sz;

        const uvOff = vCursor * 2;
        uvs[uvOff] = u;
        uvs[uvOff + 1] = v;
        vCursor += 1;
      }
    }

    const indices: number[] = [];
    for (let iy = 0; iy < segY; iy++) {
      for (let ix = 0; ix < segX; ix++) {
        const a = iy * cols + ix;
        const b = a + 1;
        const c = (iy + 1) * cols + ix;
        const d = c + 1;
        // Upward (+Y) outward winding in scene coordinates (X east, Y up, Z south)
        indices.push(a, b, d, a, d, c);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();

    const opacity =
      drape.opacity !== undefined && Number.isFinite(drape.opacity)
        ? clamp(drape.opacity, 0.01, 1)
        : 1;

    const material = new THREE.MeshStandardMaterial({
      color: 0xd8dde3,
      roughness: 0.92,
      metalness: 0,
      transparent: opacity < 0.999,
      opacity,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = "site-imagery-drape";
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.userData = {
      isSiteContext: true,
      imageryUri: drape.uri,
      ...(drape.attribution ? { attribution: drape.attribution } : {}),
      segmentsX: segX,
      segmentsY: segY,
    };
    this.imageryGroup.add(mesh);

    const handleTextureLoaded = (texture: THREE.Texture): void => {
      if (this.disposed || generation !== this.buildGeneration) {
        texture.dispose();
        return;
      }
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 4;
      this.ownedTextures.add(texture);
      material.map = texture;
      material.color.setHex(0xffffff);
      material.needsUpdate = true;
      this.onNeedsRender?.();
    };

    if (this.textureLoader) {
      try {
        this.textureLoader(drape.uri, handleTextureLoaded);
      } catch {
        // Leave neutral draped surface when texture loading fails.
      }
    } else if (typeof Image !== "undefined") {
      try {
        const loader = new THREE.TextureLoader();
        loader.setCrossOrigin("anonymous");
        loader.load(drape.uri, handleTextureLoaded, undefined, () => {
          // Non-fatal: keep neutral terrain drape when remote imagery is unreachable.
        });
      } catch {
        // Non-fatal in headless runtimes.
      }
    }
  }

  private buildSurroundingMassing(
    model: ModelState,
    massingList: readonly SiteContextMassing[],
  ): void {
    for (const block of massingList) {
      if (!Number.isFinite(block.heightMm) || block.heightMm <= 0) continue;
      const outline = sanitizeOutline(block.outline);
      if (outline.length < 3) continue;

      let baseElevMm: number;
      if (block.baseElevationMm !== undefined && Number.isFinite(block.baseElevationMm)) {
        baseElevMm = block.baseElevationMm;
      } else {
        const center = outlineCentroid(outline);
        const sample = querySurfaceElevation(model.elements, center.x, center.y, { includeSlope: false });
        baseElevMm = sample ? sample.elevationMm : 0;
      }

      const shape = new THREE.Shape();
      const first = outline[0]!;
      shape.moveTo(first.x * MM, first.y * MM);
      for (let i = 1; i < outline.length; i++) {
        const p = outline[i]!;
        shape.lineTo(p.x * MM, p.y * MM);
      }
      shape.closePath();

      const extrudeGeo = new THREE.ExtrudeGeometry(shape, {
        depth: block.heightMm * MM,
        bevelEnabled: false,
      });
      // Rotate (+X, +Y, +Z_depth) -> (+X, +Z_depth up, -Y north) matching kernelToScene.
      extrudeGeo.rotateX(-Math.PI / 2);
      extrudeGeo.translate(0, baseElevMm * MM, 0);
      extrudeGeo.computeVertexNormals();

      const matDef = block.materialId ? materialOf(block.materialId) : null;
      const colorHex =
        (matDef ? parseHexColor(matDef.color) : null) ?? DEFAULT_MASSING_COLOR_HEX;
      const opacity =
        matDef?.opacity !== undefined && Number.isFinite(matDef.opacity)
          ? clamp(matDef.opacity, 0.05, 1)
          : 1;

      const meshMat = new THREE.MeshStandardMaterial({
        color: colorHex,
        roughness: matDef?.roughness !== undefined ? clamp(matDef.roughness, 0.2, 1) : 0.9,
        metalness: matDef?.metalness !== undefined ? clamp(matDef.metalness, 0, 1) : 0,
        transparent: opacity < 0.999,
        opacity,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      });

      const mesh = new THREE.Mesh(extrudeGeo, meshMat);
      mesh.name = `site-massing:${block.id}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData = {
        isSiteContext: true,
        siteMassingId: block.id,
        ...(block.label ? { label: block.label } : {}),
      };

      const edgesGeo = new THREE.EdgesGeometry(extrudeGeo, MASSING_EDGE_THRESHOLD_DEG);
      const edgesMat = new THREE.LineBasicMaterial({
        color: MASSING_EDGE_COLOR_HEX,
        transparent: true,
        opacity: 0.38,
      });
      const edges = new THREE.LineSegments(edgesGeo, edgesMat);
      edges.name = `site-massing-edges:${block.id}`;
      edges.userData = {
        isSiteContext: true,
        siteMassingId: block.id,
      };

      this.massingGroup.add(mesh, edges);
    }
  }

  private buildScatterGroups(
    model: ModelState,
    scatterGroups: readonly SiteScatterGroup[],
    generation: number,
  ): void {
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const euler = new THREE.Euler(0, 0, 0, "YXZ");
    const scaleVec = new THREE.Vector3();
    const offsetMat = new THREE.Matrix4();

    for (const group of scatterGroups) {
      if (group.instances.length === 0) continue;

      const assetDef = visualAssetOf(group.assetId);
      const assetScale = positiveOr(assetDef?.scale, 1);
      const assetRotDeg =
        assetDef?.rotationDeg !== undefined && Number.isFinite(assetDef.rotationDeg)
          ? assetDef.rotationDeg
          : 0;
      const hasOffset =
        assetDef?.offsetMm !== undefined &&
        (assetDef.offsetMm[0] !== 0 || assetDef.offsetMm[1] !== 0 || assetDef.offsetMm[2] !== 0);
      if (hasOffset && assetDef?.offsetMm) {
        const [ox, oy, oz] = kernelToScene(
          assetDef.offsetMm[0],
          assetDef.offsetMm[1],
          assetDef.offsetMm[2],
        );
        offsetMat.makeTranslation(ox, oy, oz);
      }

      const matrices: THREE.Matrix4[] = [];
      for (const inst of group.instances) {
        if (!Number.isFinite(inst.x) || !Number.isFinite(inst.y)) continue;

        let zMm: number;
        if (inst.z !== undefined && Number.isFinite(inst.z)) {
          zMm = inst.z;
        } else {
          const sample = querySurfaceElevation(model.elements, inst.x, inst.y, { includeSlope: false });
          zMm = sample ? sample.elevationMm : 0;
        }

        const [sx, sy, sz] = kernelToScene(inst.x, inst.y, zMm);
        const yawDeg =
          (inst.rotationDeg !== undefined && Number.isFinite(inst.rotationDeg) ? inst.rotationDeg : 0) +
          assetRotDeg;
        const uniformScale = positiveOr(inst.scale, 1) * assetScale;

        pos.set(sx, sy, sz);
        euler.set(0, yawDeg * DEG_TO_RAD, 0);
        quat.setFromEuler(euler);
        scaleVec.setScalar(uniformScale);

        const matrix = new THREE.Matrix4().compose(pos, quat, scaleVec);
        if (hasOffset) {
          matrix.multiply(offsetMat);
        }
        matrices.push(matrix);
      }

      if (matrices.length === 0) continue;

      const holder = new THREE.Group();
      holder.name = `site-scatter:${group.id}`;
      holder.userData = {
        isSiteContext: true,
        scatterGroupId: group.id,
        assetId: group.assetId,
        isFallback: true,
        ...(group.label ? { label: group.label } : {}),
      };
      this.scatterGroup.add(holder);

      let upgradedSynchronously = false;

      const applyPrototypeUpgrade = (prototypeRoot: THREE.Group, isSyncCall: boolean): void => {
        if (this.disposed || generation !== this.buildGeneration || holder.parent === null) {
          return;
        }
        const upgraded = buildInstancedMeshesFromPrototype(
          prototypeRoot,
          matrices,
          group.id,
          group.assetId,
        );
        if (upgraded.length === 0) return;

        disposeObjectSubtree(holder);
        for (const instancedMesh of upgraded) {
          holder.add(instancedMesh);
        }
        holder.userData.isFallback = false;
        if (isSyncCall) {
          upgradedSynchronously = true;
        } else {
          this.onNeedsRender?.();
        }
      };

      if (assetDef && this.scatterPrototypeLoader) {
        void this.scatterPrototypeLoader(assetDef.uri, assetDef)
          .then((prototypeScene) => {
            if (!prototypeScene) return;
            applyPrototypeUpgrade(prototypeScene, false);
          })
          .catch(() => {
            // Keep fallback instanced geometry if prototype load fails.
          });
      } else if (assetDef && this.assetManager) {
        const scratchRoot = new THREE.Group();
        let insideMountCall = true;
        this.assetManager.mount(
          scratchRoot,
          `site-scatter-proto:${group.id}`,
          {
            uri: assetDef.uri,
            format: assetDef.format ?? "glb",
          },
          { position: [0, 0, 0], yawRad: 0 },
          () => {
            try {
              applyPrototypeUpgrade(scratchRoot, insideMountCall);
            } finally {
              disposeObjectSubtree(scratchRoot);
            }
          },
        );
        insideMountCall = false;
      }

      if (!upgradedSynchronously) {
        const fallbackMeshes = buildFallbackScatterMeshes(group, assetDef, matrices);
        for (const mesh of fallbackMeshes) {
          holder.add(mesh);
        }
      }
    }
  }
}
