import * as THREE from "three";
import { isMesh, isTexture } from "./scene-objects";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

const SAFE_THUMBNAIL_ASSET_URI_RE =
  /^(?:https:\/\/[^\s]+|\/(?!\/)[^\s]+|data:model\/(?:gltf-binary|gltf\+json);base64,[A-Za-z0-9+/=]+)$/;

const DATA_GLB_PREFIX = "data:model/gltf-binary;base64,";
const DATA_GLTF_PREFIX = "data:model/gltf+json;base64,";

const DEFAULT_THUMB_WIDTH = 320;
const DEFAULT_THUMB_HEIGHT = 200;
const MAX_THUMBNAIL_CACHE_ENTRIES = 128;

export interface VisualAssetThumbnailOptions {
  /** Output image width in CSS pixels (default `320`). */
  readonly width?: number;
  /** Output image height in CSS pixels (default `200`). */
  readonly height?: number;
  /** Optional azimuth angle in degrees around the Y-up axis (default `36`). */
  readonly azimuthDeg?: number;
  /** Optional elevation angle in degrees above horizon (default `24`). */
  readonly elevationDeg?: number;
}

interface ThumbnailRig {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly loader: GLTFLoader;
  readonly envTarget: THREE.WebGLRenderTarget | null;
}

const thumbnailCache = new Map<string, string>();
const inflightRequests = new Map<string, Promise<string | null>>();
let sharedRig: ThumbnailRig | null | undefined;
let renderQueue: Promise<void> = Promise.resolve();

function cacheKeyFor(uri: string, width: number, height: number): string {
  return `${width}x${height}:${uri}`;
}

function decodeBase64ToArrayBuffer(b64: string): ArrayBuffer {
  if (typeof globalThis.atob === "function") {
    const bin = globalThis.atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes.buffer;
  }
  const buf = Buffer.from(b64, "base64");
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

function disposeObjectResources(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    if (!isMesh(obj)) return;
    if (obj.geometry) geometries.add(obj.geometry);
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!mat) continue;
      materials.add(mat);
      for (const value of Object.values(mat)) {
        if (isTexture(value)) textures.add(value);
      }
    }
  });

  for (const tex of textures) tex.dispose();
  for (const mat of materials) mat.dispose();
  for (const geo of geometries) geo.dispose();
}

function ensureRig(): ThumbnailRig | null {
  if (sharedRig !== undefined) return sharedRig;
  if (typeof document === "undefined" || typeof globalThis.WebGLRenderingContext === "undefined") {
    sharedRig = null;
    return null;
  }

  try {
    const canvas = document.createElement("canvas");
    canvas.width = DEFAULT_THUMB_WIDTH;
    canvas.height = DEFAULT_THUMB_HEIGHT;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: "low-power",
    });
    renderer.setPixelRatio(1);
    renderer.setSize(DEFAULT_THUMB_WIDTH, DEFAULT_THUMB_HEIGHT, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;

    const scene = new THREE.Scene();

    // Neutral studio PMREM environment so metallic/rough PBR assets read cleanly.
    let envTarget: THREE.WebGLRenderTarget | null = null;
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      envTarget = pmrem.fromScene(roomEnv, 0.04);
      scene.environment = envTarget.texture;
      roomEnv.dispose();
      pmrem.dispose();
    } catch {
      envTarget = null;
    }

    // Crisp 3-point studio lighting rig.
    const hemi = new THREE.HemisphereLight(0xf6f8fc, 0x9ca3af, 0.95);
    scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff9f0, 1.55);
    key.position.set(4.5, 6.5, 5.0);
    scene.add(key);

    const fill = new THREE.DirectionalLight(0xdce8ff, 0.65);
    fill.position.set(-5.0, 3.0, -3.5);
    scene.add(fill);

    const rim = new THREE.DirectionalLight(0xffffff, 0.45);
    rim.position.set(0.0, 4.0, -6.0);
    scene.add(rim);

    const camera = new THREE.PerspectiveCamera(34, DEFAULT_THUMB_WIDTH / DEFAULT_THUMB_HEIGHT, 0.01, 200);
    const loader = new GLTFLoader();

    sharedRig = { renderer, scene, camera, loader, envTarget };
    return sharedRig;
  } catch {
    sharedRig = null;
    return null;
  }
}

function parseGltfScene(loader: GLTFLoader, uri: string): Promise<THREE.Group | null> {
  return new Promise((resolve) => {
    const onLoad = (gltf: GLTF): void => resolve(gltf.scene);
    const onError = (): void => resolve(null);

    try {
      if (uri.startsWith(DATA_GLB_PREFIX)) {
        const payload = decodeBase64ToArrayBuffer(uri.slice(DATA_GLB_PREFIX.length));
        loader.parse(payload, "", onLoad, onError);
      } else if (uri.startsWith(DATA_GLTF_PREFIX)) {
        const payload = decodeBase64ToArrayBuffer(uri.slice(DATA_GLTF_PREFIX.length));
        const jsonText = new TextDecoder().decode(new Uint8Array(payload));
        loader.parse(jsonText, "", onLoad, onError);
      } else {
        loader.load(uri, onLoad, undefined, onError);
      }
    } catch {
      resolve(null);
    }
  });
}

function frameAndRender(
  rig: ThumbnailRig,
  assetRoot: THREE.Group,
  width: number,
  height: number,
  azimuthDeg: number,
  elevationDeg: number,
): string | null {
  const holder = new THREE.Group();
  holder.add(assetRoot);
  rig.scene.add(holder);

  try {
    assetRoot.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(assetRoot);
    if (box.isEmpty()) return null;

    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const maxDim = Math.max(size.x, size.y, size.z, 1e-4);
    const normScale = 1.6 / maxDim;
    assetRoot.position.sub(center);
    holder.scale.setScalar(normScale);
    holder.updateMatrixWorld(true);

    // Subtle soft ground disc beneath the normalized asset for visual grounding.
    const normalizedBox = new THREE.Box3().setFromObject(holder);
    const discRadius = Math.max(
      0.55,
      Math.hypot(
        normalizedBox.max.x - normalizedBox.min.x,
        normalizedBox.max.z - normalizedBox.min.z,
      ) * 0.52,
    );
    const discGeo = new THREE.CircleGeometry(discRadius, 36);
    const discMat = new THREE.MeshBasicMaterial({
      color: 0x0f172a,
      transparent: true,
      opacity: 0.08,
      depthWrite: false,
    });
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = normalizedBox.min.y - 0.01;
    rig.scene.add(disc);

    const sphere = new THREE.Sphere();
    normalizedBox.getBoundingSphere(sphere);
    const radius = Math.max(sphere.radius, 0.25);

    const aspect = width / height;
    rig.renderer.setSize(width, height, false);
    rig.camera.aspect = aspect;
    rig.camera.updateProjectionMatrix();

    const vFovRad = THREE.MathUtils.degToRad(rig.camera.fov);
    const hFovRad = 2 * Math.atan(Math.tan(vFovRad / 2) * aspect);
    const limitingFov = Math.min(vFovRad, hFovRad);
    const dist = (radius / Math.sin(limitingFov / 2)) * 1.12;

    const az = THREE.MathUtils.degToRad(azimuthDeg);
    const el = THREE.MathUtils.degToRad(elevationDeg);
    rig.camera.position.set(
      sphere.center.x + dist * Math.cos(el) * Math.sin(az),
      sphere.center.y + dist * Math.sin(el),
      sphere.center.z + dist * Math.cos(el) * Math.cos(az),
    );
    rig.camera.near = Math.max(0.01, dist - radius * 3);
    rig.camera.far = dist + radius * 4;
    rig.camera.lookAt(sphere.center);
    rig.camera.updateProjectionMatrix();

    rig.renderer.setClearColor(0x000000, 0);
    rig.renderer.clear();
    rig.renderer.render(rig.scene, rig.camera);

    const dataUrl = rig.renderer.domElement.toDataURL("image/png");

    rig.scene.remove(disc);
    discGeo.dispose();
    discMat.dispose();
    return dataUrl;
  } catch {
    return null;
  } finally {
    rig.scene.remove(holder);
    disposeObjectResources(assetRoot);
  }
}

/** Return a synchronously cached PNG thumbnail data URI if already rendered. */
export function getCachedVisualAssetThumbnail(
  uri: string,
  options?: Pick<VisualAssetThumbnailOptions, "width" | "height">,
): string | null {
  const width = options?.width ?? DEFAULT_THUMB_WIDTH;
  const height = options?.height ?? DEFAULT_THUMB_HEIGHT;
  return thumbnailCache.get(cacheKeyFor(uri, width, height)) ?? null;
}

/**
 * Render an offscreen 3D studio thumbnail PNG (`data:image/png;base64,...`) for
 * a glTF/GLB visual asset URI using a single shared `WebGLRenderer` and LRU
 * cache. Returns `null` when WebGL is unavailable (e.g. jsdom unit tests) or
 * the URI is unsupported.
 */
export function renderVisualAssetThumbnail(
  uri: string,
  options?: VisualAssetThumbnailOptions,
): Promise<string | null> {
  if (!uri || !SAFE_THUMBNAIL_ASSET_URI_RE.test(uri)) {
    return Promise.resolve(null);
  }

  const width = Math.max(64, Math.min(512, Math.round(options?.width ?? DEFAULT_THUMB_WIDTH)));
  const height = Math.max(64, Math.min(512, Math.round(options?.height ?? DEFAULT_THUMB_HEIGHT)));
  const azimuthDeg = options?.azimuthDeg ?? 36;
  const elevationDeg = options?.elevationDeg ?? 24;
  const key = cacheKeyFor(uri, width, height);

  const cached = thumbnailCache.get(key);
  if (cached) return Promise.resolve(cached);

  const inflight = inflightRequests.get(key);
  if (inflight) return inflight;

  const job = new Promise<string | null>((resolve) => {
    renderQueue = renderQueue
      .then(async () => {
        const hit = thumbnailCache.get(key);
        if (hit) {
          resolve(hit);
          return;
        }
        const rig = ensureRig();
        if (!rig) {
          resolve(null);
          return;
        }
        const assetRoot = await parseGltfScene(rig.loader, uri);
        if (!assetRoot) {
          resolve(null);
          return;
        }
        const dataUrl = frameAndRender(rig, assetRoot, width, height, azimuthDeg, elevationDeg);
        if (dataUrl) {
          if (thumbnailCache.size >= MAX_THUMBNAIL_CACHE_ENTRIES) {
            const oldestKey = thumbnailCache.keys().next().value;
            if (oldestKey !== undefined) thumbnailCache.delete(oldestKey);
          }
          thumbnailCache.set(key, dataUrl);
        }
        resolve(dataUrl);
      })
      .catch(() => {
        resolve(null);
      });
  }).finally(() => {
    inflightRequests.delete(key);
  });

  inflightRequests.set(key, job);
  return job;
}

/** Clear cached thumbnails (primarily for tests or memory reclamation). */
export function clearVisualAssetThumbnailCache(): void {
  thumbnailCache.clear();
  inflightRequests.clear();
}
