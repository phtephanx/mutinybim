import { z } from "zod";
import {
  MATERIAL_CUT_HATCHES,
  MATERIAL_PATTERNS,
  MATERIAL_RIPPLES,
  MATERIAL_SURFACE_HATCHES,
  REGISTRY_ID_MAX_LENGTH,
  REGISTRY_ID_PATTERN,
  type MaterialDef,
  type MaterialTextureMaps,
} from "@permitzip/bim-kernel";
import { itemBase, text } from "../item-base";

/**
 * The `material` library item: a reusable PBR + thermal + 2D-poché material
 * definition (`kernel.material` v1) stored in a firm, project, or add-on
 * library bundle. Its `key` is the material's registry id, so a firm or
 * project entry with the same key overrides a lower layer's material.
 */

export const MATERIAL_KEY_PATTERN = REGISTRY_ID_PATTERN;

const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const SAFE_TEXTURE_URI_PATTERN =
  /^(?:https:\/\/[^\s]+|\/(?!\/)[^\s]+|data:image\/(?:png|jpeg|jpg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+)$/;

const hexColor = z.string().regex(HEX_COLOR_PATTERN, "a color as #rrggbb");
const safeTextureUri = z
  .string()
  .regex(
    SAFE_TEXTURE_URI_PATTERN,
    "a safe texture URI (https://, /..., or base64 data:image/...)",
  );

export const materialTextureMapsSchema = z
  .object({
    albedo: safeTextureUri.optional(),
    normal: safeTextureUri.optional(),
    roughness: safeTextureUri.optional(),
    ao: safeTextureUri.optional(),
    metalness: safeTextureUri.optional(),
    emissive: safeTextureUri.optional(),
    bump: safeTextureUri.optional(),
    tileWidthMm: z.number().finite().positive().optional(),
    tileHeightMm: z.number().finite().positive().optional(),
    rotationDeg: z.number().finite().optional(),
    normalScale: z.number().finite().min(0).max(4).optional(),
  })
  .strict();

export const materialItemSchema = z
  .object({
    ...itemBase,
    /** Registry id of the material (e.g. `firm:custom_brick` or `architecture.brick_red`). */
    key: z
      .string()
      .max(REGISTRY_ID_MAX_LENGTH)
      .regex(
        MATERIAL_KEY_PATTERN,
        "a material id such as firm:custom_brick or architecture.brick_red",
      ),
    name: text(200),
    category: text(120).optional(),
    /** Surface color as `#rrggbb` hex string. */
    color: hexColor,
    /** Physically based roughness in [0, 1] (default 0.8). */
    roughness: z.number().finite().min(0).max(1).optional(),
    /** Physically based metalness in [0, 1] (default 0). */
    metalness: z.number().finite().min(0).max(1).optional(),
    /** Opacity in (0, 1] (default 1). */
    opacity: z.number().finite().gt(0).max(1).optional(),
    /** Procedural surface texture pattern for 3D rendering. */
    pattern: z.enum(MATERIAL_PATTERNS).optional(),
    ripples: z.enum(MATERIAL_RIPPLES).optional(),
    supportsPlacement: z.boolean().optional(),
    /** 2D plan/section cut poché fill: `#rrggbb` hex or greyscale shade in [0, 1]. */
    planCutFill: z.union([hexColor, z.number().finite().min(0).max(1)]).optional(),
    /** 2D cut hatch style (default `"solid"`). */
    planCutHatch: z.enum(MATERIAL_CUT_HATCHES).optional(),
    /** 2D surface hatch pattern for floors, ceilings, or elevations. */
    surfaceHatch: z.enum(MATERIAL_SURFACE_HATCHES).optional(),
    /** Building-envelope thermal conductivity λ in W/(m·K). */
    thermalConductivityWPerMK: z.number().finite().positive().optional(),
    /** Material bulk density in kg/m³. */
    densityKgPerM3: z.number().finite().positive().optional(),
    /** Specific heat capacity in J/(kg·K). */
    specificHeatJPerKgK: z.number().finite().positive().optional(),
    /** Solar heat gain coefficient in (0, 1] for glazing materials. */
    shgc: z.number().finite().gt(0).max(1).optional(),
    /** Diffuse visible Light Reflectance Value (LRV) in [0, 1]. */
    reflectance: z.number().finite().min(0).max(1).optional(),
    /** `true`: the colour is only how it looks, not a measured surface (`MaterialDef.displayColorOnly`). */
    displayColorOnly: z.literal(true).optional(),
    /** Visible light transmittance (T_vis) in [0, 1]. */
    visibleTransmittance: z.number().finite().min(0).max(1).optional(),
    /** Optional physical PBR clearcoat layer strength in [0, 1]. */
    clearcoat: z.number().finite().min(0).max(1).optional(),
    /** Optional physical PBR clearcoat roughness in [0, 1]. */
    clearcoatRoughness: z.number().finite().min(0).max(1).optional(),
    /** Index of refraction in [1, 2.5]. */
    ior: z.number().finite().min(1).max(2.5).optional(),
    /** Physical optical transmission in [0, 1]. */
    transmission: z.number().finite().min(0).max(1).optional(),
    /** Soft microfiber sheen strength in [0, 1]. */
    sheen: z.number().finite().min(0).max(1).optional(),
    /** Soft sheen tint as `#rrggbb` hex string. */
    sheenColor: hexColor.optional(),
    /** Emissive self-illumination color as `#rrggbb` hex string. */
    emissive: hexColor.optional(),
    /** Emissive intensity multiplier (>= 0). */
    emissiveIntensity: z.number().finite().min(0).optional(),
    /** Optional PBR texture map set and tiling transform. */
    textures: materialTextureMapsSchema.optional(),
    /** Optional catalog search tags. */
    tags: z.array(text(60)).max(30).optional(),
    /** True when curated as a featured starter material in browsers. */
    featured: z.boolean().optional(),
  })
  .strict();

export type MaterialItem = z.infer<typeof materialItemSchema>;
export type MaterialItemInput = z.input<typeof materialItemSchema>;

function copyTextureMaps(t: NonNullable<MaterialItem["textures"]>): MaterialTextureMaps {
  return {
    ...(t.albedo !== undefined ? { albedo: t.albedo } : {}),
    ...(t.normal !== undefined ? { normal: t.normal } : {}),
    ...(t.roughness !== undefined ? { roughness: t.roughness } : {}),
    ...(t.ao !== undefined ? { ao: t.ao } : {}),
    ...(t.metalness !== undefined ? { metalness: t.metalness } : {}),
    ...(t.emissive !== undefined ? { emissive: t.emissive } : {}),
    ...(t.bump !== undefined ? { bump: t.bump } : {}),
    ...(t.tileWidthMm !== undefined ? { tileWidthMm: t.tileWidthMm } : {}),
    ...(t.tileHeightMm !== undefined ? { tileHeightMm: t.tileHeightMm } : {}),
    ...(t.rotationDeg !== undefined ? { rotationDeg: t.rotationDeg } : {}),
    ...(t.normalScale !== undefined ? { normalScale: t.normalScale } : {}),
  };
}

/** Projects a stored `MaterialItem` into the kernel `MaterialDef` contract (`id: item.key`). */
export function materialDefFromItem(item: MaterialItem): MaterialDef {
  return {
    id: item.key,
    name: item.name,
    color: item.color,
    ...(item.category !== undefined ? { category: item.category } : {}),
    ...(item.roughness !== undefined ? { roughness: item.roughness } : {}),
    ...(item.metalness !== undefined ? { metalness: item.metalness } : {}),
    ...(item.opacity !== undefined ? { opacity: item.opacity } : {}),
    ...(item.pattern !== undefined ? { pattern: item.pattern } : {}),
    ...(item.ripples !== undefined ? { ripples: item.ripples } : {}),
    ...(item.supportsPlacement !== undefined ? { supportsPlacement: item.supportsPlacement } : {}),
    ...(item.planCutFill !== undefined ? { planCutFill: item.planCutFill } : {}),
    ...(item.planCutHatch !== undefined ? { planCutHatch: item.planCutHatch } : {}),
    ...(item.surfaceHatch !== undefined ? { surfaceHatch: item.surfaceHatch } : {}),
    ...(item.thermalConductivityWPerMK !== undefined
      ? { thermalConductivityWPerMK: item.thermalConductivityWPerMK }
      : {}),
    ...(item.densityKgPerM3 !== undefined ? { densityKgPerM3: item.densityKgPerM3 } : {}),
    ...(item.specificHeatJPerKgK !== undefined
      ? { specificHeatJPerKgK: item.specificHeatJPerKgK }
      : {}),
    ...(item.shgc !== undefined ? { shgc: item.shgc } : {}),
    ...(item.reflectance !== undefined ? { reflectance: item.reflectance } : {}),
    ...(item.displayColorOnly === true ? { displayColorOnly: true as const } : {}),
    ...(item.visibleTransmittance !== undefined
      ? { visibleTransmittance: item.visibleTransmittance }
      : {}),
    ...(item.clearcoat !== undefined ? { clearcoat: item.clearcoat } : {}),
    ...(item.clearcoatRoughness !== undefined
      ? { clearcoatRoughness: item.clearcoatRoughness }
      : {}),
    ...(item.ior !== undefined ? { ior: item.ior } : {}),
    ...(item.transmission !== undefined ? { transmission: item.transmission } : {}),
    ...(item.sheen !== undefined ? { sheen: item.sheen } : {}),
    ...(item.sheenColor !== undefined ? { sheenColor: item.sheenColor } : {}),
    ...(item.emissive !== undefined ? { emissive: item.emissive } : {}),
    ...(item.emissiveIntensity !== undefined
      ? { emissiveIntensity: item.emissiveIntensity }
      : {}),
    ...(item.textures !== undefined ? { textures: copyTextureMaps(item.textures) } : {}),
  };
}
