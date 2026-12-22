import { parseHexColor } from "./luminance";
import { activePackSet } from "../packs/scope";
import type { PackSet } from "../packs/set";
import type { BimElement, MaterialLayerSet, ModelState } from "../types";
import { isCoreElement } from "../elements/feature";
import { elementTypeValue } from "../elements/types";
import {
  DEFAULT_MATERIAL_UV_TRANSFORM,
  MATERIAL_BOTTOM_ID_KEY,
  MATERIAL_EXTERIOR_ID_KEY,
  MATERIAL_ID_KEY,
  MATERIAL_INTERIOR_ID_KEY,
  MATERIAL_LAYER_SET_KEY,
  MATERIAL_LAYER_SET_POINT,
  MATERIAL_PLANAR_REFLECTION_KEY,
  MATERIAL_PLANAR_REFLECTION_OPACITY_KEY,
  MATERIAL_POINT,
  MATERIAL_TOP_ID_KEY,
  MATERIAL_UV_OFFSET_U_KEY,
  MATERIAL_UV_OFFSET_V_KEY,
  MATERIAL_UV_ROTATION_DEG_KEY,
  MATERIAL_UV_SCALE_U_KEY,
  MATERIAL_UV_SCALE_V_KEY,
  type MaterialDef,
  type MaterialUvTransform,
} from "./contract";
import { projectLayerSetOf, projectMaterialOf } from "./project";

type Elements = Readonly<Record<string, BimElement>>;

interface MaterialLookupIndex {
  readonly byId: ReadonlyMap<string, MaterialDef>;
  readonly byLowerId: ReadonlyMap<string, MaterialDef>;
  readonly byLowerName: ReadonlyMap<string, MaterialDef>;
  readonly bySuffix: ReadonlyMap<string, MaterialDef>;
  readonly defaultGypsum: MaterialDef | null;
  readonly defaultAcousticGrid: MaterialDef | null;
}

function getMaterialIndex(packSet: PackSet): MaterialLookupIndex {
  return packSet.memo("kernel.material.index", () => {
    const items = packSet.items(MATERIAL_POINT);
    const byId = new Map<string, MaterialDef>();
    const byLowerId = new Map<string, MaterialDef>();
    const byLowerName = new Map<string, MaterialDef>();
    const bySuffix = new Map<string, MaterialDef>();
    let defaultGypsum: MaterialDef | null = null;
    let defaultAcousticGrid: MaterialDef | null = null;
    for (const m of items) {
      if (!byId.has(m.id)) byId.set(m.id, m);
      const lowId = m.id.toLowerCase();
      if (!byLowerId.has(lowId)) byLowerId.set(lowId, m);
      const lowName = m.name.toLowerCase();
      if (!byLowerName.has(lowName)) byLowerName.set(lowName, m);
      const dot = lowId.lastIndexOf(".");
      if (dot >= 0) {
        const suffix = lowId.slice(dot + 1);
        if (suffix && !bySuffix.has(suffix)) bySuffix.set(suffix, m);
      }
      if (!defaultGypsum && m.category === "gypsum") defaultGypsum = m;
      if (!defaultAcousticGrid && (m.surfaceHatch === "grid_600x1200" || m.surfaceHatch === "grid_600")) {
        defaultAcousticGrid = m;
      }
    }
    return { byId, byLowerId, byLowerName, bySuffix, defaultGypsum, defaultAcousticGrid };
  });
}

/** Every registered material in the active pack set. */
export function allMaterials(packSet: PackSet = activePackSet()): readonly MaterialDef[] {
  return packSet.items(MATERIAL_POINT);
}

/** Every registered material layer set in the active pack set (`kernel.material_layer_set`). */
export function allMaterialLayerSets(packSet: PackSet = activePackSet()): readonly MaterialLayerSet[] {
  return packSet.items(MATERIAL_LAYER_SET_POINT);
}

/** O(1) cached catalogue of registered material layer sets for a pack set. */
export function materialLayerSetCatalogue(packSet: PackSet = activePackSet()): ReadonlyMap<string, MaterialLayerSet> {
  return packSet.memo("kernel.material_layer_set.map", () => {
    const map = new Map<string, MaterialLayerSet>();
    for (const set of packSet.items(MATERIAL_LAYER_SET_POINT)) {
      if (!map.has(set.id)) map.set(set.id, set);
    }
    return map;
  });
}

/** O(1) lookup of a registered material layer set by id. */
export function materialLayerSetOf(id: string | undefined | null, packSet: PackSet = activePackSet()): MaterialLayerSet | null {
  if (!id || typeof id !== "string") return null;
  const trimmed = id.trim();
  if (!trimmed) return null;
  return materialLayerSetCatalogue(packSet).get(trimmed) ?? null;
}

/** Look up a material by exact id (e.g. "pack.gypsum_partition"), or case-insensitive name/alias, in O(1). */
export function materialOf(ref: string | undefined | null, packSet: PackSet = activePackSet()): MaterialDef | null {
  if (!ref || typeof ref !== "string") return null;
  const trimmed = ref.trim();
  if (!trimmed) return null;
  const idx = getMaterialIndex(packSet);
  const exact = idx.byId.get(trimmed);
  if (exact) return exact;
  const lower = trimmed.toLowerCase();
  return (
    idx.byLowerName.get(lower) ??
    idx.byLowerId.get(lower) ??
    idx.bySuffix.get(lower.replace(/[^a-z0-9]+/g, "_")) ??
    null
  );
}

/**
 * A material as a model sees it: an add-on's row by exact id first, then the
 * model's own project material (`project.<word>`, a catalog record), then
 * the add-ons' rows by name or alias (`materialOf`). Pass the model's
 * elements; without them this is `materialOf`.
 */
export function materialIn(elements: Elements | undefined | null, ref: string | undefined | null, packSet: PackSet = activePackSet()): MaterialDef | null {
  if (!ref || typeof ref !== "string") return null;
  const trimmed = ref.trim();
  if (!trimmed) return null;
  const exact = getMaterialIndex(packSet).byId.get(trimmed);
  if (exact) return exact;
  if (elements) {
    const own = projectMaterialOf(elements, trimmed);
    if (own) return own;
  }
  return materialOf(trimmed, packSet);
}

/** An add-on's material by its exact registered id (no name or suffix match), or null. */
export function registeredMaterialById(id: string, packSet: PackSet = activePackSet()): MaterialDef | null {
  return getMaterialIndex(packSet).byId.get(id.trim()) ?? null;
}

/** A layer set as a model sees it: an add-on's registered set by id, else the model's own project layer set. */
export function layerSetIn(elements: Elements | undefined | null, ref: unknown, packSet: PackSet = activePackSet(), catalogue: ReadonlyMap<string, MaterialLayerSet> = materialLayerSetCatalogue(packSet)): MaterialLayerSet | null {
  if (typeof ref !== "string") return null;
  const trimmed = ref.trim();
  if (!trimmed) return null;
  return catalogue.get(trimmed) ?? (elements ? projectLayerSetOf(elements, trimmed) : null);
}

export { parseHexColor };

/** Convert a material's `planCutFill` to a monochrome greyscale value in [0, 1] (0 = black, 1 = white). */
export function materialCutGrey(mat: MaterialDef | null | undefined, fallback = 0.82): number {
  if (!mat || mat.planCutFill === undefined) return fallback;
  if (typeof mat.planCutFill === "number") return Math.max(0, Math.min(1, mat.planCutFill));
  const rgb = parseHexColor(mat.planCutFill);
  if (rgb === null) return fallback;
  const r = (rgb >> 16) & 0xff;
  const g = (rgb >> 8) & 0xff;
  const b = rgb & 0xff;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return Math.max(0, Math.min(1, lum));
}

/** Explicit material reference before catalogue lookup or inheritance, including legacy models. */
export function instanceMaterialId(el: BimElement): string | null {
  const values = (el as { readonly values?: Readonly<Record<string, unknown>> }).values;
  const id = values?.[MATERIAL_ID_KEY] ?? values?.material_id;
  return typeof id === "string" ? id : null;
}

/**
 * A stated material reference, including a type assignment. Preserve an
 * unresolved instance ID, even on a legacy model, so a diagnostic or quantity
 * cannot silently substitute the type's material or a display default.
 */
export function assignedMaterialId(elements: Elements, el: BimElement): string | null {
  const id = instanceMaterialId(el) ?? elementTypeValue(elements, el, MATERIAL_ID_KEY);
  return typeof id === "string" ? id : null;
}

/** An explicit material on this instance overrides its part's individual finishes. */
export function instanceMaterial(
  model: Pick<ModelState, "elements">,
  el: BimElement,
  packSet: PackSet = activePackSet(),
): MaterialDef | null {
  const id = instanceMaterialId(el);
  return id === null ? null : materialIn(model.elements, id, packSet);
}

/**
 * Resolve the active MaterialDef for an element:
 * 1. `el.values["material.id"]` or its element type's `values["material.id"]`
 * 2. `column.material` (e.g. "concrete", "steel")
 * 3. null when unassigned
 */
export function resolveElementMaterial(
  model: Pick<ModelState, "elements">,
  el: BimElement,
  packSet?: PackSet,
): MaterialDef | null {
  const direct = instanceMaterial(model, el, packSet);
  if (direct) return direct;
  if (el.kind === "part") {
    const pt = model.elements[el.typeId];
    const ptRef = pt?.kind === "part_type" ? (pt.definition.typeValues[MATERIAL_ID_KEY] ?? pt.definition.typeValues.material_id) : undefined;
    if (typeof ptRef === "string") {
      const found = materialIn(model.elements, ptRef, packSet ?? activePackSet());
      if (found) return found;
    }
  }
  if (isCoreElement(el) && el.typeId !== undefined) {
    let ref = elementTypeValue(model.elements, el, MATERIAL_ID_KEY);
    if (ref === undefined) {
      const type = model.elements[el.typeId];
      if (isCoreElement(type)) ref = type.values?.[MATERIAL_ID_KEY];
    }
    if (typeof ref === "string") {
      const found = materialIn(model.elements, ref, packSet ?? activePackSet());
      if (found) return found;
    }
  }
  if (el.kind === "ceiling") {
    const form = (el as { readonly form?: string }).form;
    const wantGypsum = form === "soffit" || form === "cloud";
    const idx = getMaterialIndex(packSet ?? activePackSet());
    const found = wantGypsum ? idx.defaultGypsum : idx.defaultAcousticGrid;
    if (found) return found;
  }
  if (el.kind === "column" && typeof el.material === "string") {
    const found = materialIn(model.elements, el.material, packSet ?? activePackSet());
    if (found) return found;
  }
  return null;
}

/**
 * The one material a single-material body shows: its primary material
 * (`resolveElementMaterial`), else the outer (exterior or top) solid layer of
 * the layer set it or its type names. What a roof, a stair or another
 * add-on's body draws in when it carries an assembly and no `material.id`.
 */
export function resolveElementSurfaceMaterial(
  model: Pick<ModelState, "elements">,
  el: BimElement,
  packSet: PackSet = activePackSet(),
): MaterialDef | null {
  const primary = resolveElementMaterial(model, el, packSet);
  if (primary) return primary;
  const directValues = (el as { readonly values?: Readonly<Record<string, unknown>> }).values;
  let ref: unknown = directValues?.[MATERIAL_LAYER_SET_KEY];
  if (ref === undefined && isCoreElement(el) && el.typeId !== undefined) {
    ref = elementTypeValue(model.elements, el, MATERIAL_LAYER_SET_KEY);
    if (ref === undefined) {
      const type = model.elements[el.typeId];
      if (isCoreElement(type)) ref = type.values?.[MATERIAL_LAYER_SET_KEY];
    }
  }
  if (typeof ref !== "string") return null;
  return layerSetFaces(model.elements, ref, materialLayerSetCatalogue(packSet), packSet)?.first ?? null;
}

/** Placement is a property of the body. Painting the top face does not change what can sit on it. */
export function supportsPlacement(model: Pick<ModelState, "elements">, el: BimElement): boolean {
  return resolveElementMaterial(model, el)?.supportsPlacement !== false;
}

/** Resolved per-face PBR materials for layered or multi-finish elements (walls, slabs, roofs, ceilings). */
export interface ElementFaceMaterials {
  /** Fallback / core body material. */
  readonly primary: MaterialDef | null;
  /** Exterior / +normal face material (vertical hosts). */
  readonly exterior: MaterialDef | null;
  /** Interior / -normal face material (vertical hosts). */
  readonly interior: MaterialDef | null;
  /** Top finish face material (horizontal hosts). */
  readonly top: MaterialDef | null;
  /** Bottom / soffit finish face material (horizontal hosts). */
  readonly bottom: MaterialDef | null;
}

function resolveDirectKeyedMaterial(
  elements: Elements,
  el: BimElement,
  key: string,
  packSet: PackSet,
): MaterialDef | null {
  const directValues = (el as { readonly values?: Readonly<Record<string, unknown>> }).values;
  const direct = directValues?.[key];
  if (typeof direct === "string") {
    const found = materialIn(elements, direct, packSet);
    if (found) return found;
  }
  return null;
}

function resolveTypeKeyedMaterial(
  model: Pick<ModelState, "elements">,
  el: BimElement,
  key: string,
  packSet: PackSet,
): MaterialDef | null {
  if (isCoreElement(el) && el.typeId !== undefined) {
    let ref = elementTypeValue(model.elements, el, key);
    if (ref === undefined) {
      const type = model.elements[el.typeId];
      if (isCoreElement(type)) ref = type.values?.[key];
    }
    if (typeof ref === "string") {
      const found = materialIn(model.elements, ref, packSet);
      if (found) return found;
    }
  }
  return null;
}

function layerSetFaces(
  elements: Elements,
  setRef: unknown,
  catalogue: ReadonlyMap<string, MaterialLayerSet>,
  packSet: PackSet,
): { readonly first: MaterialDef | null; readonly last: MaterialDef | null } | null {
  const set = layerSetIn(elements, setRef, packSet, catalogue);
  if (!set || set.layers.length === 0) return null;
  const solidLayers = set.layers.filter((l) => l.thicknessMm > 0);
  const first = solidLayers[0] ?? set.layers[0];
  const last = solidLayers[solidLayers.length - 1] ?? set.layers[set.layers.length - 1];
  return {
    first: first ? materialIn(elements, first.materialId, packSet) : null,
    last: last ? materialIn(elements, last.materialId, packSet) : null,
  };
}

/**
 * Resolve per-face materials for an element using clean instance-over-type precedence:
 * 1. Instance per-face overrides (`el.values["material.exterior_id"]`, etc.)
 * 2. Instance layered assembly (`el.values["material.layer_set"]`)
 * 3. Instance primary material override (`el.values["material.id"]`) — beats all type-level defaults
 * 4. Type per-face defaults (`type.values["material.exterior_id"]`, etc.)
 * 5. Type layered assembly (`type.values["material.layer_set"]`)
 * 6. Primary fallback (`resolveElementMaterial`)
 */
export function resolveElementFaceMaterials(
  model: Pick<ModelState, "elements">,
  el: BimElement,
  packSet: PackSet = activePackSet(),
  layerCatalogue?: ReadonlyMap<string, MaterialLayerSet>,
): ElementFaceMaterials {
  const primary = resolveElementMaterial(model, el, packSet);
  const directValues = (el as { readonly values?: Readonly<Record<string, unknown>> }).values;
  const catalogue = layerCatalogue ?? materialLayerSetCatalogue(packSet);

  const elements = model.elements;
  // Tier 1: Instance per-face overrides
  let exterior = resolveDirectKeyedMaterial(elements, el, MATERIAL_EXTERIOR_ID_KEY, packSet);
  let interior = resolveDirectKeyedMaterial(elements, el, MATERIAL_INTERIOR_ID_KEY, packSet);
  let top = resolveDirectKeyedMaterial(elements, el, MATERIAL_TOP_ID_KEY, packSet);
  let bottom = resolveDirectKeyedMaterial(elements, el, MATERIAL_BOTTOM_ID_KEY, packSet);

  // Tier 2: Instance layered assembly (an add-on's registered set or the model's own project set)
  {
    const instSet = layerSetFaces(elements, directValues?.["material.layer_set"], catalogue, packSet);
    if (instSet) {
      if (!exterior && instSet.first) exterior = instSet.first;
      if (!interior && instSet.last) interior = instSet.last;
      if (!top && instSet.first) top = instSet.first;
      if (!bottom && instSet.last) bottom = instSet.last;
    }
  }

  // Tier 3: Explicit instance primary material override beats all type-level defaults
  const instancePrimary = instanceMaterial(model, el, packSet);
  if (instancePrimary) {
    return {
      primary,
      exterior: exterior ?? instancePrimary,
      interior: interior ?? instancePrimary,
      top: top ?? instancePrimary,
      bottom: bottom ?? instancePrimary,
    };
  }

  // Tier 4: Type per-face defaults
  if (!exterior) exterior = resolveTypeKeyedMaterial(model, el, MATERIAL_EXTERIOR_ID_KEY, packSet);
  if (!interior) interior = resolveTypeKeyedMaterial(model, el, MATERIAL_INTERIOR_ID_KEY, packSet);
  if (!top) top = resolveTypeKeyedMaterial(model, el, MATERIAL_TOP_ID_KEY, packSet);
  if (!bottom) bottom = resolveTypeKeyedMaterial(model, el, MATERIAL_BOTTOM_ID_KEY, packSet);

  // Tier 5: Type layered assembly default
  if (isCoreElement(el)) {
    let typeSetRef: unknown = elementTypeValue(model.elements, el, "material.layer_set");
    if (typeSetRef === undefined && el.typeId !== undefined) {
      const type = model.elements[el.typeId];
      if (isCoreElement(type)) typeSetRef = type.values?.["material.layer_set"];
    }
    const typeSet = layerSetFaces(elements, typeSetRef, catalogue, packSet);
    if (typeSet) {
      if (!exterior && typeSet.first) exterior = typeSet.first;
      if (!interior && typeSet.last) interior = typeSet.last;
      if (!top && typeSet.first) top = typeSet.first;
      if (!bottom && typeSet.last) bottom = typeSet.last;
    }
  }

  // Tier 6: Primary fallback
  return {
    primary,
    exterior: exterior ?? primary,
    interior: interior ?? primary,
    top: top ?? primary,
    bottom: bottom ?? primary,
  };
}

function resolveNumericKey(
  model: Pick<ModelState, "elements">,
  el: BimElement,
  key: string,
): number | undefined {
  const directValues = (el as { readonly values?: Readonly<Record<string, unknown>> }).values;
  const direct = directValues?.[key];
  if (typeof direct === "number" && Number.isFinite(direct)) return direct;
  if (isCoreElement(el) && el.typeId !== undefined) {
    let ref = elementTypeValue(model.elements, el, key);
    if (ref === undefined) {
      const type = model.elements[el.typeId];
      if (isCoreElement(type)) ref = type.values?.[key];
    }
    if (typeof ref === "number" && Number.isFinite(ref)) return ref;
  }
  return undefined;
}

/**
 * Resolve per-element (falling back to element-type) UV texture transform overrides.
 * Scales are clamped to `[0.05, 100]` to avoid degenerate texture matrices.
 */
export function resolveElementMaterialUvTransform(
  model: Pick<ModelState, "elements">,
  el: BimElement,
): MaterialUvTransform {
  const rawScaleU = resolveNumericKey(model, el, MATERIAL_UV_SCALE_U_KEY);
  const rawScaleV = resolveNumericKey(model, el, MATERIAL_UV_SCALE_V_KEY);
  const rawOffsetU = resolveNumericKey(model, el, MATERIAL_UV_OFFSET_U_KEY);
  const rawOffsetV = resolveNumericKey(model, el, MATERIAL_UV_OFFSET_V_KEY);
  const rawRot = resolveNumericKey(model, el, MATERIAL_UV_ROTATION_DEG_KEY);
  if (
    rawScaleU === undefined &&
    rawScaleV === undefined &&
    rawOffsetU === undefined &&
    rawOffsetV === undefined &&
    rawRot === undefined
  ) {
    return DEFAULT_MATERIAL_UV_TRANSFORM;
  }
  const clampScale = (v: number | undefined): number =>
    v === undefined ? 1 : Math.min(100, Math.max(0.05, v));
  const wrapRot = (v: number | undefined): number => {
    if (v === undefined) return 0;
    const mod = ((v % 360) + 360) % 360;
    return mod > 180 ? mod - 360 : mod;
  };
  return {
    scaleU: clampScale(rawScaleU),
    scaleV: clampScale(rawScaleV),
    offsetU: rawOffsetU ?? 0,
    offsetV: rawOffsetV ?? 0,
    rotationDeg: wrapRot(rawRot),
  };
}

export interface ElementPlanarReflection {
  readonly enabled: boolean;
  readonly opacity: number;
}

/**
 * Resolve whether an element uses real-time planar reflections (from its
 * per-element/type `material.planar_reflection` override, or its resolved
 * `MaterialDef.planarReflection` hint) plus clamped blend opacity in `[0, 1]`.
 */
export function resolveElementPlanarReflection(
  model: Pick<ModelState, "elements">,
  el: BimElement,
  packSet: PackSet = activePackSet(),
): ElementPlanarReflection {
  const directValues = (el as { readonly values?: Readonly<Record<string, unknown>> }).values;
  let explicitFlag: unknown = directValues?.[MATERIAL_PLANAR_REFLECTION_KEY];
  if (explicitFlag === undefined && isCoreElement(el) && el.typeId !== undefined) {
    explicitFlag = elementTypeValue(model.elements, el, MATERIAL_PLANAR_REFLECTION_KEY);
    if (explicitFlag === undefined) {
      const type = model.elements[el.typeId];
      if (isCoreElement(type)) explicitFlag = type.values?.[MATERIAL_PLANAR_REFLECTION_KEY];
    }
  }
  const mat = resolveElementMaterial(model, el, packSet);
  const enabled = typeof explicitFlag === "boolean" ? explicitFlag : mat?.planarReflection === true;
  const rawOpacity = resolveNumericKey(model, el, MATERIAL_PLANAR_REFLECTION_OPACITY_KEY) ?? mat?.planarReflectionOpacity ?? 0.45;
  const opacity = Math.min(1, Math.max(0, Number.isFinite(rawOpacity) ? rawOpacity : 0.45));
  return { enabled, opacity };
}
