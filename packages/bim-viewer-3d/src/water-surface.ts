import * as THREE from "three";
import type { MaterialDef } from "@permitzip/bim-kernel";
import { getDeviceBudgets } from "./device-profile";

/**
 * Water surfaces (`pattern: "water"`): a refractive, slightly rippled surface
 * in realistic views and a flat colour in every other style.
 *
 * Realistic water reuses what three.js already renders for clear glazing
 * (`MeshPhysicalMaterial` transmission, IOR and volume attenuation) plus one
 * small, cached, tileable ripple normal map. No simulation, no animation and
 * no extra render pass beyond the transmission pass glazing already uses: a
 * basin floor shows through, tinted and dimmed with depth, and the sky
 * reflects off it by Fresnel. A flat-style view (shaded, shaded with edges,
 * hidden line) draws the material's own colour.
 */

export type WaterSurfaceVariant = NonNullable<MaterialDef["ripples"]>;

interface Wave {
  readonly kx: number;
  readonly ky: number;
  readonly amp: number;
  readonly phase: number;
}

/** Integer wave numbers keep every component periodic over one texture tile, so the map tiles without a seam. */
const WAVES: Readonly<Record<WaterSurfaceVariant, readonly Wave[]>> = {
  gentle: [
    { kx: 6, ky: 2, amp: 0.34, phase: 0.4 },
    { kx: -4, ky: 7, amp: 0.28, phase: 1.9 },
    { kx: 9, ky: -5, amp: 0.18, phase: 3.1 },
    { kx: 2, ky: 13, amp: 0.12, phase: 5.2 },
    { kx: -15, ky: 9, amp: 0.08, phase: 2.6 },
  ],
  still: [
    { kx: 2, ky: 1, amp: 0.42, phase: 0.9 },
    { kx: -1, ky: 3, amp: 0.32, phase: 2.4 },
    { kx: 4, ky: 2, amp: 0.16, phase: 4.4 },
    { kx: -5, ky: 6, amp: 0.1, phase: 1.3 },
  ],
  agitated: [
    { kx: 5, ky: 2, amp: 0.24, phase: 0.2 },
    { kx: -4, ky: 7, amp: 0.2, phase: 1.1 },
    { kx: 9, ky: -5, amp: 0.16, phase: 2.7 },
    { kx: 3, ky: 11, amp: 0.13, phase: 4.0 },
    { kx: -13, ky: 6, amp: 0.1, phase: 5.5 },
    { kx: 16, ky: 9, amp: 0.09, phase: 0.8 },
    { kx: -7, ky: -17, amp: 0.08, phase: 3.6 },
  ],
};

/** Normal-map strength per variant: a pool shimmers, a pond is close to a mirror, a fountain basin is choppy. */
const NORMAL_SCALE: Readonly<Record<WaterSurfaceVariant, number>> = { gentle: 0.2, still: 0.12, agitated: 0.7 };

/** Volume attenuation distance (metres) by transmission: clear water stays bright to the floor, murky water darkens fast. */
function attenuationDistanceM(transmission: number): number {
  return 0.3 + 5 * Math.max(0, Math.min(1, transmission)) ** 2;
}

/**
 * The ripple height at `(u, v)` in one texture tile (`[0, 1)` each), in
 * `[-1, 1]`. Periodic with period 1 in both directions. Pure: no DOM.
 */
export function waterRippleHeight(u: number, v: number, variant: WaterSurfaceVariant): number {
  const waves = WAVES[variant];
  let h = 0;
  let total = 0;
  for (const w of waves) {
    h += w.amp * Math.sin(2 * Math.PI * (w.kx * u + w.ky * v) + w.phase);
    total += w.amp;
  }
  return total > 0 ? h / total : 0;
}

/** A tileable 8-bit ripple heightfield (`size * size`) for `heightFieldToNormalRgba`. Pure: no DOM. */
export function waterRippleHeightField(size: number, variant: WaterSurfaceVariant): Uint8Array {
  const out = new Uint8Array(Math.max(0, size) * Math.max(0, size));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const h = waterRippleHeight(x / size, y / size, variant);
      out[y * size + x] = Math.max(0, Math.min(255, Math.round(127.5 + 127.5 * h)));
    }
  }
  return out;
}

const RIPPLE_CACHE = new Map<string, THREE.CanvasTexture>();

/** One cached ripple normal map per variant (256 px, 128 px on constrained devices); `null` without a DOM. */
function rippleNormalMap(
  variant: WaterSurfaceVariant,
  toNormalCanvas: (height: Uint8Array, size: number, strength: number) => HTMLCanvasElement | null,
): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const size = getDeviceBudgets().tier === "constrained" ? 128 : 256;
  const key = `${variant}:${size}`;
  const cached = RIPPLE_CACHE.get(key);
  if (cached) return cached;
  // Sobel on an 8-bit field: strength scales with resolution so the slope reads the same at 128 and 256 px.
  const canvas = toNormalCanvas(waterRippleHeightField(size, variant), size, (size / 256) * 3.2);
  if (!canvas) return null;
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  RIPPLE_CACHE.set(key, tex);
  return tex;
}

/** Dispose the cached ripple normal maps (viewer teardown). */
export function clearWaterTextureCache(): void {
  for (const tex of RIPPLE_CACHE.values()) tex.dispose();
  RIPPLE_CACHE.clear();
}

export interface BuildWaterMaterialOptions {
  readonly color: number;
  readonly roughness: number;
  readonly opacity?: number;
  readonly matDef?: MaterialDef | null;
  readonly depthM?: number;
  readonly physical: boolean;
  readonly polygonOffset?: { readonly factor: number; readonly units: number };
  readonly toNormalCanvas: (height: Uint8Array, size: number, strength: number) => HTMLCanvasElement | null;
}

/**
 * Realistic (`physical`): a transmissive `MeshPhysicalMaterial` (IOR from the
 * material, 1.33 by default), its colour carried as depth attenuation, with a
 * ripple normal map. Any other style: an opaque `MeshStandardMaterial` in the
 * material's own colour, no maps and no transmission pass.
 */
export function buildWaterMaterial(options: BuildWaterMaterialOptions): THREE.MeshStandardMaterial {
  const matDef = options.matDef ?? null;
  const transparent = options.opacity !== undefined && options.opacity < 1;
  let mat: THREE.MeshStandardMaterial;
  if (!options.physical) {
    mat = new THREE.MeshStandardMaterial({ color: options.color, roughness: Math.max(0.3, options.roughness), metalness: 0 });
  } else {
    const transmission = matDef?.transmission ?? 0.85;
    const physical = new THREE.MeshPhysicalMaterial({ color: options.color, roughness: options.roughness, metalness: 0 });
    physical.ior = matDef?.ior ?? 1.33;
    physical.transmission = transmission;
    // The surface itself barely tints what's seen through it; the colour builds with depth.
    const tint = new THREE.Color(options.color);
    physical.attenuationColor.copy(tint);
    physical.attenuationDistance = attenuationDistanceM(transmission);
    physical.thickness = options.depthM ?? 0;
    physical.color.copy(tint).lerp(new THREE.Color(0xffffff), 0.3 * transmission);
    physical.specularIntensity = 1;
    // Below 1 so a bright sky reflection does not wash out what is seen through clear water.
    physical.envMapIntensity = 0.7;
    const variant = matDef?.ripples ?? "gentle";
    physical.userData.ripples = variant;
    const normalMap = rippleNormalMap(variant, options.toNormalCanvas);
    if (normalMap) {
      physical.normalMap = normalMap;
      const scale = matDef?.textures?.normalScale ?? NORMAL_SCALE[variant];
      physical.normalScale.set(scale, scale);
    }
    mat = physical;
  }
  if (transparent && options.opacity !== undefined) {
    mat.transparent = true;
    mat.opacity = options.opacity;
    mat.depthWrite = false;
  }
  if (options.polygonOffset) {
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = options.polygonOffset.factor;
    mat.polygonOffsetUnits = options.polygonOffset.units;
  }
  mat.userData.waterSurface = true;
  // The viewer restyles material colours by tint; water keeps its own surface colour (lighter than the depth tint).
  mat.userData.surfaceColor = mat.color.getHex();
  mat.needsUpdate = true;
  return mat;
}
