import { isReadonlyArray } from "../is-readonly-array";
import { defineExtensionPoint } from "../packs/contract";
import { isMaterialLayerFunction, KNOWN_MATERIAL_LAYER_FUNCTIONS, type MaterialLayerSet } from "../types";

/**
 * Element/type value key pointing to a registered material id (`kernel.material`).
 * Any element or element type may store this scalar string in `values`.
 */
export const MATERIAL_ID_KEY = "material.id";

/** Per-face material value keys for multi-finish walls, slabs, ceilings, and roofs. */
export const MATERIAL_EXTERIOR_ID_KEY = "material.exterior_id";
export const MATERIAL_INTERIOR_ID_KEY = "material.interior_id";
export const MATERIAL_TOP_ID_KEY = "material.top_id";
export const MATERIAL_BOTTOM_ID_KEY = "material.bottom_id";

/** Per-element/type UV texture mapping override keys (dimensionless repeat/offset, degrees rotation). */
export const MATERIAL_UV_SCALE_U_KEY = "material.uv_scale_u";
export const MATERIAL_UV_SCALE_V_KEY = "material.uv_scale_v";
export const MATERIAL_UV_OFFSET_U_KEY = "material.uv_offset_u";
export const MATERIAL_UV_OFFSET_V_KEY = "material.uv_offset_v";
export const MATERIAL_UV_ROTATION_DEG_KEY = "material.uv_rotation_deg";

/** Per-element/type planar reflection override keys (mirrors, polished floors, water basins). */
export const MATERIAL_PLANAR_REFLECTION_KEY = "material.planar_reflection";
export const MATERIAL_PLANAR_REFLECTION_OPACITY_KEY = "material.planar_reflection_opacity";

/** Layered assembly reference key and vertical-host exterior-face orientation key. */
export const MATERIAL_LAYER_SET_KEY = "material.layer_set";
export const MATERIAL_EXTERIOR_SIDE_KEY = "material.exterior_side";

const KERNEL_MATERIAL_STRING_KEYS: ReadonlySet<string> = new Set([
  MATERIAL_ID_KEY,
  MATERIAL_LAYER_SET_KEY,
  MATERIAL_EXTERIOR_ID_KEY,
  MATERIAL_INTERIOR_ID_KEY,
  MATERIAL_TOP_ID_KEY,
  MATERIAL_BOTTOM_ID_KEY,
  MATERIAL_EXTERIOR_SIDE_KEY,
]);

const KERNEL_MATERIAL_NUMBER_KEYS: ReadonlySet<string> = new Set([
  MATERIAL_UV_SCALE_U_KEY,
  MATERIAL_UV_SCALE_V_KEY,
  MATERIAL_UV_OFFSET_U_KEY,
  MATERIAL_UV_OFFSET_V_KEY,
  MATERIAL_UV_ROTATION_DEG_KEY,
  MATERIAL_PLANAR_REFLECTION_OPACITY_KEY,
]);

/** True when `key` is a universal kernel surface/material key valid on any physical element (including placed parts). */
export function isKernelMaterialValueKey(key: string): boolean {
  return (
    KERNEL_MATERIAL_STRING_KEYS.has(key) ||
    KERNEL_MATERIAL_NUMBER_KEYS.has(key) ||
    key === MATERIAL_PLANAR_REFLECTION_KEY
  );
}

/** Validate a universal kernel `material.*` value write; returns null when valid or a plain refusal message. */
export function validateKernelMaterialValue(key: string, value: unknown): string | null {
  if (value === null) return null;
  if (KERNEL_MATERIAL_STRING_KEYS.has(key)) {
    if (typeof value !== "string") return `${key} must be text`;
    return value.length <= 160 ? null : `${key} must be at most 160 characters`;
  }
  if (KERNEL_MATERIAL_NUMBER_KEYS.has(key)) {
    if (typeof value !== "number" || !Number.isFinite(value)) return `${key} must be a finite number`;
    if (key === MATERIAL_PLANAR_REFLECTION_OPACITY_KEY && (value < 0 || value > 1)) {
      return `${key} must be between 0 and 1`;
    }
    return null;
  }
  if (key === MATERIAL_PLANAR_REFLECTION_KEY) {
    return typeof value === "boolean" ? null : `${key} must be yes or no`;
  }
  return null;
}

/** Per-element/type UV texture transform override for aligning brick courses, tile joints, and wood grain. */
export interface MaterialUvTransform {
  readonly scaleU: number;
  readonly scaleV: number;
  readonly offsetU: number;
  readonly offsetV: number;
  readonly rotationDeg: number;
}

export const DEFAULT_MATERIAL_UV_TRANSFORM: MaterialUvTransform = {
  scaleU: 1,
  scaleV: 1,
  offsetU: 0,
  offsetV: 0,
  rotationDeg: 0,
};

export function isIdentityMaterialUvTransform(uv: MaterialUvTransform): boolean {
  return (
    Math.abs(uv.scaleU - 1) < 1e-6 &&
    Math.abs(uv.scaleV - 1) < 1e-6 &&
    Math.abs(uv.offsetU) < 1e-6 &&
    Math.abs(uv.offsetV) < 1e-6 &&
    Math.abs(uv.rotationDeg) < 1e-6
  );
}

export const MATERIAL_PATTERNS = [
  "solid",
  "concrete",
  "brick",
  "gypsum",
  "wood",
  "metal",
  "tile",
  "glass",
  "insulation",
  "earth",
  "stone",
  "fabric",
  "foliage",
  /** Open water: clear and refractive in realistic views (set `ior` ~1.33 and `transmission`), a flat colour in shaded ones. */
  "water",
] as const;

export type MaterialPattern = (typeof MATERIAL_PATTERNS)[number];
export const MATERIAL_RIPPLES = ["still", "gentle", "agitated"] as const;

/** Optional PBR texture map URIs and real-world tiling transform for a material. */
export interface MaterialTextureMaps {
  /** Base color / albedo map (`https://`, `/...`, or `data:image/...`). */
  readonly albedo?: string;
  /** Tangent-space normal map URI. */
  readonly normal?: string;
  /** Linear roughness map URI (green channel). */
  readonly roughness?: string;
  /** Ambient occlusion map URI (red channel). */
  readonly ao?: string;
  /** Linear metalness map URI (blue channel). */
  readonly metalness?: string;
  /** Emissive color map URI. */
  readonly emissive?: string;
  /** Bump / height map URI (fallback when `normal` is absent). */
  readonly bump?: string;
  /** Real-world width of one repeating texture tile, millimetres (> 0). */
  readonly tileWidthMm?: number;
  /** Real-world height of one repeating texture tile, millimetres (> 0). */
  readonly tileHeightMm?: number;
  /** Texture UV rotation in degrees. */
  readonly rotationDeg?: number;
  /** Normal-map strength multiplier in [0, 4] (default 1). */
  readonly normalScale?: number;
}

export const MATERIAL_CUT_HATCHES = ["solid", "diagonal", "cross", "none"] as const;
export type MaterialCutHatch = (typeof MATERIAL_CUT_HATCHES)[number];

export const MATERIAL_SURFACE_HATCHES = [
  "none",
  "grid_600",
  "grid_600x1200",
  "diagonal",
  "brick",
  /** Staggered short dashes: the drafting symbol for a water surface, drawn inside a slab's outline in plan. */
  "water",
] as const;
export type MaterialSurfaceHatch = (typeof MATERIAL_SURFACE_HATCHES)[number];

/**
 * Shared material definition contributed by add-ons (`kernel.material` v1).
 * Drives both 2D plan/section poché and 3D surface appearance.
 */
export interface MaterialDef {
  readonly id: string;
  readonly name: string;
  readonly category?: string;
  /** Surface color as #rrggbb hex string. */
  readonly color: string;
  /** Physically based roughness in [0, 1] (default 0.8). */
  readonly roughness?: number;
  /** Physically based metalness in [0, 1] (default 0). */
  readonly metalness?: number;
  /** Opacity in (0, 1] (default 1). */
  readonly opacity?: number;
  /** Procedural surface texture pattern for 3D rendering. */
  readonly pattern?: MaterialPattern;
  /** Variation of the procedural water texture. Independent of the material's ID and name. */
  readonly ripples?: (typeof MATERIAL_RIPPLES)[number];
  /** False for volumes such as liquids. Only the body material can exclude a slab as a placement surface. */
  readonly supportsPlacement?: boolean;
  /**
   * 2D plan/section cut poché fill: #rrggbb hex or greyscale shade in [0, 1]
   * (where 0 = black, 1 = white). Omit to use a light neutral cut fill.
   */
  readonly planCutFill?: string | number;
  /** 2D cut hatch style (default "solid"). */
  readonly planCutHatch?: MaterialCutHatch;
  /** 2D surface hatch pattern for floors, ceilings, or elevations. */
  readonly surfaceHatch?: MaterialSurfaceHatch;
  /** Building-envelope thermal conductivity λ in W/(m·K) (ISO 6946 / ASHRAE). */
  readonly thermalConductivityWPerMK?: number;
  /** Material bulk density in kg/m³ (for thermal mass and dead-load takeoffs). */
  readonly densityKgPerM3?: number;
  /** Specific heat capacity in J/(kg·K). */
  readonly specificHeatJPerKgK?: number;
  /** Solar heat gain coefficient in (0, 1] for glazing materials. */
  readonly shgc?: number;
  /** Diffuse visible Light Reflectance Value (LRV) in [0, 1] (CIE Y linear reflectance). */
  readonly reflectance?: number;
  /**
   * `true`: `color` and `opacity` are only how it looks on screen, not a measured surface (an IFC import's material
   * made from its file's colour). Light and sightline reads then take no reflectance from the colour and judge glass
   * by opacity alone, never by name. A stated `reflectance` or `visibleTransmittance` still counts. Absent: as before.
   */
  readonly displayColorOnly?: true;
  /** Visible light transmittance (T_vis) in [0, 1] for glazing or translucent materials (0 = opaque). */
  readonly visibleTransmittance?: number;
  /** Initial solar reflectance in [0, 1] (whole solar spectrum, as a roofing product is rated; 1 - solar absorptance). */
  readonly solarReflectance?: number;
  /** Thermal (infrared) emittance in [0, 1], as a roofing product is rated. */
  readonly thermalEmittance?: number;
  /** Optional physical PBR clearcoat layer strength in [0, 1] (lacquered wood, polished stone, enamel). */
  readonly clearcoat?: number;
  /** Optional physical PBR clearcoat roughness in [0, 1]. */
  readonly clearcoatRoughness?: number;
  /** Index of refraction in [1, 2.5] (glass ~1.52, water ~1.33). */
  readonly ior?: number;
  /** Physical optical transmission in [0, 1] for clear/frosted refractive glazing. */
  readonly transmission?: number;
  /** Soft microfiber sheen strength in [0, 1] for fabrics and textiles. */
  readonly sheen?: number;
  /** Soft sheen tint as #rrggbb hex string. */
  readonly sheenColor?: string;
  /** Emissive self-illumination color as #rrggbb hex string. */
  readonly emissive?: string;
  /** Emissive intensity multiplier (>= 0). */
  readonly emissiveIntensity?: number;
  /** Enable real-time mirrored planar reflection pass on flat surfaces using this material (mirrors, water, polished stone). */
  readonly planarReflection?: boolean;
  /** Blend opacity of the planar reflection overlay in [0, 1] (default 0.45). */
  readonly planarReflectionOpacity?: number;
  /** Optional PBR texture map set (albedo, normal, roughness, AO, metalness, emissive, tiling). */
  readonly textures?: MaterialTextureMaps;
}

export const MATERIAL_POINT = defineExtensionPoint<MaterialDef>({
  id: "kernel.material",
  version: 1,
  label: "Materials",
  idOf: (row) => row.id,
});

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const SAFE_TEXTURE_URI_RE = /^(?:https:\/\/[^\s]+|\/[^\s]+|data:image\/(?:png|jpeg|jpg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+)$/;

export function materialRowProblems(items: readonly MaterialDef[]): string[] {
  const out: string[] = [];
  for (const item of items) {
    if (typeof item.name !== "string" || item.name.trim().length === 0) {
      out.push(`material ${item.id} has no name`);
    }
    if (typeof item.color !== "string" || !HEX_COLOR_RE.test(item.color)) {
      out.push(`material ${item.id} color "${String(item.color)}" must be #rrggbb`);
    }
    if (item.roughness !== undefined && (!Number.isFinite(item.roughness) || item.roughness < 0 || item.roughness > 1)) {
      out.push(`material ${item.id} roughness must be in [0, 1]`);
    }
    if (item.metalness !== undefined && (!Number.isFinite(item.metalness) || item.metalness < 0 || item.metalness > 1)) {
      out.push(`material ${item.id} metalness must be in [0, 1]`);
    }
    if (item.opacity !== undefined && (!Number.isFinite(item.opacity) || item.opacity <= 0 || item.opacity > 1)) {
      out.push(`material ${item.id} opacity must be in (0, 1]`);
    }
    if (item.pattern !== undefined && !(MATERIAL_PATTERNS as readonly string[]).includes(item.pattern)) {
      out.push(`material ${item.id} has unknown pattern "${item.pattern}"`);
    }
    if (item.ripples !== undefined && !(MATERIAL_RIPPLES as readonly string[]).includes(item.ripples)) {
      out.push(`material ${item.id} has unknown ripples "${item.ripples}"`);
    }
    if (item.supportsPlacement !== undefined && typeof item.supportsPlacement !== "boolean") {
      out.push(`material ${item.id} supportsPlacement must be a boolean`);
    }
    if (item.planCutFill !== undefined) {
      if (typeof item.planCutFill === "number") {
        if (!Number.isFinite(item.planCutFill) || item.planCutFill < 0 || item.planCutFill > 1) {
          out.push(`material ${item.id} numeric planCutFill must be in [0, 1]`);
        }
      } else if (typeof item.planCutFill !== "string" || !HEX_COLOR_RE.test(item.planCutFill)) {
        out.push(`material ${item.id} string planCutFill must be #rrggbb`);
      }
    }
    if (item.planCutHatch !== undefined && !(MATERIAL_CUT_HATCHES as readonly string[]).includes(item.planCutHatch)) {
      out.push(`material ${item.id} has unknown planCutHatch "${item.planCutHatch}"`);
    }
    if (item.surfaceHatch !== undefined && !(MATERIAL_SURFACE_HATCHES as readonly string[]).includes(item.surfaceHatch)) {
      out.push(`material ${item.id} has unknown surfaceHatch "${item.surfaceHatch}"`);
    }
    if (item.reflectance !== undefined && (!Number.isFinite(item.reflectance) || item.reflectance < 0 || item.reflectance > 1)) {
      out.push(`material ${item.id} reflectance must be in [0, 1]`);
    }
    if (
      item.visibleTransmittance !== undefined &&
      (!Number.isFinite(item.visibleTransmittance) || item.visibleTransmittance < 0 || item.visibleTransmittance > 1)
    ) {
      out.push(`material ${item.id} visibleTransmittance must be in [0, 1]`);
    }
    for (const [label, val] of [
      ["solarReflectance", item.solarReflectance],
      ["thermalEmittance", item.thermalEmittance],
      ["clearcoat", item.clearcoat],
      ["clearcoatRoughness", item.clearcoatRoughness],
      ["transmission", item.transmission],
      ["sheen", item.sheen],
    ] as const) {
      if (val !== undefined && (!Number.isFinite(val) || val < 0 || val > 1)) {
        out.push(`material ${item.id} ${label} must be in [0, 1]`);
      }
    }
    if (item.ior !== undefined && (!Number.isFinite(item.ior) || item.ior < 1 || item.ior > 2.5)) {
      out.push(`material ${item.id} ior must be in [1, 2.5]`);
    }
    if (item.sheenColor !== undefined && (typeof item.sheenColor !== "string" || !HEX_COLOR_RE.test(item.sheenColor))) {
      out.push(`material ${item.id} sheenColor "${String(item.sheenColor)}" must be #rrggbb`);
    }
    if (item.emissive !== undefined && (typeof item.emissive !== "string" || !HEX_COLOR_RE.test(item.emissive))) {
      out.push(`material ${item.id} emissive "${String(item.emissive)}" must be #rrggbb`);
    }
    if (item.emissiveIntensity !== undefined && (!Number.isFinite(item.emissiveIntensity) || item.emissiveIntensity < 0)) {
      out.push(`material ${item.id} emissiveIntensity must be >= 0`);
    }
    if (item.textures !== undefined) {
      for (const slot of ["albedo", "normal", "roughness", "ao", "metalness", "emissive", "bump"] as const) {
        const uri = item.textures[slot];
        if (uri !== undefined && (typeof uri !== "string" || !SAFE_TEXTURE_URI_RE.test(uri))) {
          out.push(`material ${item.id} textures.${slot} must be an https://, relative /..., or base64 data:image URI`);
        }
      }
      if (item.textures.tileWidthMm !== undefined && (!Number.isFinite(item.textures.tileWidthMm) || item.textures.tileWidthMm <= 0)) {
        out.push(`material ${item.id} textures.tileWidthMm must be > 0`);
      }
      if (item.textures.tileHeightMm !== undefined && (!Number.isFinite(item.textures.tileHeightMm) || item.textures.tileHeightMm <= 0)) {
        out.push(`material ${item.id} textures.tileHeightMm must be > 0`);
      }
      if (item.textures.rotationDeg !== undefined && !Number.isFinite(item.textures.rotationDeg)) {
        out.push(`material ${item.id} textures.rotationDeg must be finite`);
      }
      if (item.textures.normalScale !== undefined && (!Number.isFinite(item.textures.normalScale) || item.textures.normalScale < 0 || item.textures.normalScale > 4)) {
        out.push(`material ${item.id} textures.normalScale must be in [0, 4]`);
      }
    }
  }
  return out;
}

/**
 * Shared ordered material-layer assemblies contributed by add-ons
 * (`kernel.material_layer_set` v1). Any pack registers multi-layer assemblies
 * here so 3D per-face finishes, thermal calculations, 2D section cuts, and
 * quantity takeoffs all read one source of truth.
 */
export const MATERIAL_LAYER_SET_POINT = defineExtensionPoint<MaterialLayerSet>({
  id: "kernel.material_layer_set",
  version: 1,
  label: "Material layer sets",
  idOf: (row) => row.id,
});

export function materialLayerSetRowProblems(items: readonly MaterialLayerSet[]): string[] {
  const out: string[] = [];
  for (const item of items) {
    if (!item || typeof item.id !== "string" || item.id.trim().length === 0) {
      out.push("material layer set has no id");
      continue;
    }
    if (!isReadonlyArray(item.layers) || item.layers.length === 0) {
      out.push(`material layer set ${item.id} has no layers`);
      continue;
    }
    for (let i = 0; i < item.layers.length; i++) {
      const layer = item.layers[i];
      if (!layer || typeof layer !== "object" || isReadonlyArray(layer)) {
        out.push(`material layer set ${item.id} layer ${i + 1} must be a record`);
        continue;
      }
      if (typeof layer.materialId !== "string" || layer.materialId.trim().length === 0) {
        out.push(`material layer set ${item.id} layer ${i + 1} has no materialId`);
      }
      if (typeof layer.thicknessMm !== "number" || !Number.isFinite(layer.thicknessMm) || layer.thicknessMm < 0) {
        out.push(`material layer set ${item.id} layer ${i + 1} thicknessMm must be >= 0`);
      }
      if (layer.function !== undefined && typeof layer.function !== "string") {
        out.push(`material layer set ${item.id} layer ${i + 1} function must be a string`);
      } else if (typeof layer.function === "string" && !isMaterialLayerFunction(layer.function)) {
        out.push(`material layer set ${item.id} layer ${i + 1} function "${layer.function}" is not one of ${KNOWN_MATERIAL_LAYER_FUNCTIONS.join(", ")}, or an add-on's <pack>.<word>`);
      }
    }
  }
  return out;
}
