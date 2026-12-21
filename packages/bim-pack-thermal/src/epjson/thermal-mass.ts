// SPDX-License-Identifier: Apache-2.0

import {
  MATERIAL_ID_KEY,
  assemblyMissingLayerWords,
  lengthText,
  materialIn,
  layerSetIn,
  unitSystemOf,
  type AnalyticalSurface,
  type AssemblyMissingLayer,
  type BimElement,
  type MaterialDef,
  type MaterialLayerSet,
  type ModelState,
} from "@permitzip/bim-kernel";

/**
 * Shared thermal-mass material & construction resolution primitives for opaque
 * building-envelope surfaces (permitzip/mutinybim#853).
 *
 * Pure TypeScript, zero Node-only imports. Converts authored kernel materials
 * (`MaterialDef` thermal conductivity, density, and specific heat) plus element
 * geometry thickness into physical mass-bearing EnergyPlus `Material` layers
 * (or 2-layer composite `Material` + residual `Material:NoMass` constructions
 * when an explicit target R/U-value exceeds the bare structural layer's R).
 *
 * Consumers (EnergyPlus epJSON compiler, envelope schedules, design-day solvers,
 * and future passive thermal-mass / environmental engines) share this single
 * resolution path so transient heat capacity and steady-state U-factor stay
 * aligned.
 */

export const R_AIR_FILMS_SI = 0.17; // 0.13 interior + 0.04 exterior
export const DEFAULT_EXTERIOR_WALL_R_SI = 2.6; // ~R-15 IP + air films
export const DEFAULT_INTERIOR_WALL_R_SI = 0.45;
export const DEFAULT_ROOF_R_SI = 5.1; // ~R-30 IP + air films
export const DEFAULT_CEILING_R_SI = 0.5;
export const DEFAULT_GROUND_FLOOR_R_SI = 1.5;
export const DEFAULT_INTERIOR_FLOOR_R_SI = 0.65;

/** EnergyPlus IDD minimum valid specific heat for `Material`, J/(kg·K). */
const MIN_SPECIFIC_HEAT_J_PER_KG_K = 100;
/** Above this conductivity a single `material.id` is treated as metal cladding/framing, not a full-thickness mass layer. */
const MAX_FULL_THICKNESS_CONDUCTIVITY_W_PER_MK = 10;
/**
 * EnergyPlus 26.1.0 IDD, Material N5 (Thermal Absorptance) allows (0, 0.99999].
 * https://github.com/NatLabRockies/EnergyPlus/blob/v26.1.0/idd/Energy%2B.idd.in#L4949-L4953
 */
const MAX_THERMAL_ABSORPTANCE = 0.99999;
/** Minimum residual thermal resistance to emit a separate `Material:NoMass` insulation layer, m²·K/W. */
const MIN_RESIDUAL_INSULATION_R_SI = 0.02;

const THICKNESS_VALUE_KEYS = [
  "thicknessMm",
  "thickness_mm",
  "architecture.thickness_mm",
  "wall.thickness",
  "slab.thickness",
  "roof.thickness",
] as const;

export type ThermalMassMode =
  | "layered_mass"
  | "material_mass"
  | "composite_mass"
  | "no_mass"
  | "default";

export type EnergyPlusRoughness =
  | "VeryRough"
  | "Rough"
  | "MediumRough"
  | "MediumSmooth"
  | "Smooth"
  | "VerySmooth";

export interface MassBearingMaterialProps {
  readonly material: MaterialDef;
  readonly conductivityWPerMK: number;
  readonly densityKgPerM3: number;
  readonly specificHeatJPerKgK: number;
  readonly solarAbsorptance: number;
  readonly visibleAbsorptance: number;
  readonly thermalAbsorptance: number;
  readonly roughness: EnergyPlusRoughness;
}

export interface ResolvedThermalMassLayer {
  readonly kind: "material" | "no_mass";
  readonly epMaterialName: string;
  /** Kernel material catalog id when backed by a `MaterialDef`. */
  readonly materialId?: string;
  /** Layer thickness in metres (present for mass-bearing `Material` layers). */
  readonly thicknessM?: number;
  /** Layer thermal resistance excluding surface air films, m²·K/W. */
  readonly rSiM2KPerW: number;
  /** Layer areal heat capacity (thickness × density × specific heat), J/(m²·K). Zero for `no_mass`. */
  readonly heatCapacityJPerM2K: number;
  /** Exact epJSON object body for `Material` or `Material:NoMass`. */
  readonly epObject: Record<string, unknown>;
  readonly resistanceLimited?: true;
}

export interface ResolvedSurfaceThermalAssembly {
  readonly constructionName: string;
  readonly thermalMassMode: ThermalMassMode;
  /** Ordered layers from exterior (`outside_layer`) to interior (`layer_N`). */
  readonly layers: readonly ResolvedThermalMassLayer[];
  /** Total assembly material resistance excluding surface air films, m²·K/W. */
  readonly materialRSiM2KPerW: number;
  /** Total assembly resistance including interior + exterior air films, m²·K/W. */
  readonly totalRSiM2KPerW: number;
  /** Effective overall thermal transmittance U-value including air films, W/(m²·K). */
  readonly uValueWPerM2K: number;
  /** Total areal heat capacity across all mass-bearing layers, J/(m²·K). */
  readonly heatCapacityJPerM2K: number;
  /** Total thickness of mass-bearing layers, mm (0 for massless / default constructions). */
  readonly massThicknessMm: number;
  /** Primary mass-bearing kernel material id, when present. */
  readonly primaryMaterialId?: string;
  /** Non-fatal diagnostics generated while resolving this surface assembly. */
  readonly warnings: readonly string[];
  /** The `material.layer_set` the element declares, when it declares one. */
  readonly layerSetId?: string;
  /** Layers of that set that lack a material or conductivity (the set was not used). */
  readonly layerSetMissing?: readonly AssemblyMissingLayer[];
  /** Why the declared layer set could not be used, in words. */
  readonly layerSetIssue?: string;
  /** Conductivity-only material below the EnergyPlus resistance minimum. */
  readonly resistanceLimited?: true;
  /** Inclusive, one-based range replaced by an equivalent resistance in a reduced construction. */
  readonly reducedLayers?: { readonly first: number; readonly last: number };
  /** An authored R/U value determined the result instead of the declared layer set. */
  readonly authoredTarget?: true;
}

function roundN(v: number, digits: number): number {
  const f = 10 ** digits;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

function sanitizeEpName(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_.: -]+/g, "_").replace(/\s+/g, " ").trim();
  return cleaned.length > 0 ? cleaned.slice(0, 96) : "Unnamed";
}

function positiveFinite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function readValuesRecord(el: BimElement | undefined): Readonly<Record<string, unknown>> | undefined {
  if (!el || typeof el !== "object" || !("values" in el)) return undefined;
  const raw = (el as { readonly values?: unknown }).values;
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Readonly<Record<string, unknown>>) : undefined;
}

function resolveTypeElement(model: Pick<ModelState, "elements">, el: BimElement | undefined): BimElement | undefined {
  if (!el || typeof el !== "object" || !("typeId" in el)) return undefined;
  const typeId = (el as { readonly typeId?: unknown }).typeId;
  return typeof typeId === "string" ? model.elements[typeId] : undefined;
}

function readMaterialIdFromRecord(rec: Readonly<Record<string, unknown>> | undefined): string | null {
  if (!rec) return null;
  const candidate = rec[MATERIAL_ID_KEY] ?? rec.material_id;
  if (typeof candidate === "string" && candidate.trim().length > 0) {
    return candidate.trim();
  }
  return null;
}

function readThicknessFromRecord(rec: Readonly<Record<string, unknown>> | undefined): number | null {
  if (!rec) return null;
  for (const key of THICKNESS_VALUE_KEYS) {
    const n = positiveFinite(rec[key]);
    if (n !== null) return n;
  }
  return null;
}

/** Map PBR surface roughness in [0, 1] to an EnergyPlus `Material` roughness enum. */
export function energyPlusRoughnessOf(roughness?: number): EnergyPlusRoughness {
  return (roughness ?? 0.8) > 0.7 ? "MediumRough" : "MediumSmooth";
}

const absorptance = (reflectance: number | undefined, fallback: number): number =>
  reflectance !== undefined ? roundN(Math.max(0.05, Math.min(0.98, 1 - reflectance)), 3) : fallback;

/**
 * EnergyPlus surface absorptances of a material: solar from its solar
 * reflectance (a cool roof's rated figure) when it has one, else from its
 * visible reflectance; visible from its visible reflectance; thermal from
 * its rated thermal emittance, else 0.9. A material with none of these keeps
 * the earlier defaults (0.7 / 0.7 / 0.9).
 */
function surfaceAbsorptances(mat: MaterialDef): { readonly solarAbs: number; readonly visibleAbs: number; readonly thermalAbs: number } {
  const visibleAbs = absorptance(mat.reflectance, 0.7);
  const solarAbs = mat.solarReflectance !== undefined ? absorptance(mat.solarReflectance, 0.7) : visibleAbs;
  // Keep the rated precision. Rounding can turn a valid emittance into 0 or 1.
  const emittance = mat.thermalEmittance ?? 0.9;
  const thermalAbs = emittance > 0 ? Math.min(emittance, MAX_THERMAL_ABSORPTANCE) : 0.05;
  return { solarAbs, visibleAbs, thermalAbs };
}

/**
 * Extract validated mass-bearing thermal properties from a kernel `MaterialDef`.
 * Returns null unless the material specifies all three physical properties needed
 * for transient conduction (`thermalConductivityWPerMK`, `densityKgPerM3`, and
 * `specificHeatJPerKgK >= 100`).
 */
export function extractMassBearingMaterialProps(mat: MaterialDef | null | undefined): MassBearingMaterialProps | null {
  if (!mat) return null;
  const k = positiveFinite(mat.thermalConductivityWPerMK);
  const rho = positiveFinite(mat.densityKgPerM3);
  const cp = positiveFinite(mat.specificHeatJPerKgK);
  if (k === null || rho === null || cp === null || cp < MIN_SPECIFIC_HEAT_J_PER_KG_K) {
    return null;
  }
  const { solarAbs, visibleAbs, thermalAbs } = surfaceAbsorptances(mat);
  return {
    material: mat,
    conductivityWPerMK: roundN(k, 4),
    densityKgPerM3: roundN(rho, 1),
    specificHeatJPerKgK: roundN(cp, 1),
    solarAbsorptance: solarAbs,
    visibleAbsorptance: visibleAbs,
    thermalAbsorptance: thermalAbs,
    roughness: energyPlusRoughnessOf(mat.roughness),
  };
}

/**
 * Resolve an explicitly authored `material.id` for an analytical surface from:
 * 1. `surface.materialId` (when attached directly on the analytical surface)
 * 2. `sourceElement.values["material.id"]`
 * 3. `sourceElement`'s `element_type` (`values["material.id"]`) or `part_type` (`definition.typeValues["material.id"]`)
 *
 * Returns null when no material id is explicitly authored (never synthesizes visual fallbacks).
 */
export function resolveSurfaceAuthoredMaterialId(
  model: Pick<ModelState, "elements">,
  surface: AnalyticalSurface,
): string | null {
  const directSurfaceMat = (surface as { readonly materialId?: unknown }).materialId;
  if (typeof directSurfaceMat === "string" && directSurfaceMat.trim().length > 0) {
    return directSurfaceMat.trim();
  }
  const el = surface.sourceElementId ? model.elements[surface.sourceElementId] : undefined;
  if (!el) return null;

  const ownId = readMaterialIdFromRecord(readValuesRecord(el));
  if (ownId) return ownId;

  const typeEl = resolveTypeElement(model, el);
  if (!typeEl) return null;
  if (typeEl.kind === "part_type") {
    return readMaterialIdFromRecord(typeEl.definition.typeValues);
  }
  return readMaterialIdFromRecord(readValuesRecord(typeEl));
}

/**
 * The caller's catalogue first, else the model's own project layer set
 * (`project.…`). An add-on's registered set still needs the catalogue, as
 * before, so authored R/U values on those types keep deciding the default compile.
 */
function layerSetOfSurface(model: Pick<ModelState, "elements">, id: string, layerSets?: ReadonlyMap<string, MaterialLayerSet>): MaterialLayerSet | undefined {
  return layerSetIn(model.elements, id, undefined, layerSets) ?? undefined;
}

/**
 * Resolve structural thickness (mm) for an analytical surface from:
 * 1. Its `MaterialLayerSet` total layer thickness (when provided)
 * 2. Direct `surface.thicknessMm` (if present)
 * 3. `wall.thickness` / `slab.thickness`
 * 4. Add-on/element `size.thicknessMm` (e.g. `architecture.roof`)
 * 5. Element or type `values` thickness keys or `element_type.size.thicknessMm`
 */
export function resolveSurfaceThicknessMm(
  model: Pick<ModelState, "elements">,
  surface: AnalyticalSurface,
  layerSets?: ReadonlyMap<string, MaterialLayerSet>,
): number | null {
  if (surface.materialLayerSetId) {
    const set = layerSetOfSurface(model, surface.materialLayerSetId, layerSets);
    if (set && set.layers.length > 0) {
      let sum = 0;
      for (const l of set.layers) {
        if (Number.isFinite(l.thicknessMm) && l.thicknessMm > 0) sum += l.thicknessMm;
      }
      if (sum > 0) return sum;
    }
  }

  const directSurfaceThick = positiveFinite((surface as { readonly thicknessMm?: unknown }).thicknessMm);
  if (directSurfaceThick !== null) return directSurfaceThick;

  const el = surface.sourceElementId ? model.elements[surface.sourceElementId] : undefined;
  if (!el) return null;

  if (el.kind === "wall" || el.kind === "slab") {
    const t = positiveFinite(el.thickness);
    if (t !== null) return t;
  }

  if ("size" in el && el.size && typeof el.size === "object") {
    const t = positiveFinite((el.size as { readonly thicknessMm?: unknown }).thicknessMm);
    if (t !== null) return t;
  }

  const valThick = readThicknessFromRecord(readValuesRecord(el));
  if (valThick !== null) return valThick;

  const typeEl = resolveTypeElement(model, el);
  if (typeEl) {
    if (typeEl.kind === "element_type") {
      const typeSizeThick = positiveFinite(typeEl.size?.thicknessMm);
      if (typeSizeThick !== null) return typeSizeThick;
    }
    const typeValThick = readThicknessFromRecord(readValuesRecord(typeEl));
    if (typeValThick !== null) return typeValThick;
  }

  return null;
}

export function defaultConstructionForCategory(category: AnalyticalSurface["category"]): string {
  switch (category) {
    case "exterior_wall":
      return "Const_ExteriorWall_Default";
    case "interior_wall":
    case "air_wall":
      return "Const_InteriorWall_Default";
    case "floor_ground":
      return "Const_FloorGround_Default";
    case "floor_interior":
    case "floor_exterior":
      return "Const_FloorInterior_Default";
    case "roof":
      return "Const_Roof_Default";
    case "ceiling":
      return "Const_Ceiling_Default";
    case "shading":
      return "Const_ExteriorWall_Default";
  }
}

export function defaultMaterialRSiForCategory(category: AnalyticalSurface["category"]): number {
  switch (category) {
    case "exterior_wall":
    case "shading":
      return DEFAULT_EXTERIOR_WALL_R_SI;
    case "interior_wall":
    case "air_wall":
      return DEFAULT_INTERIOR_WALL_R_SI;
    case "floor_ground":
      return DEFAULT_GROUND_FLOOR_R_SI;
    case "floor_interior":
    case "floor_exterior":
      return DEFAULT_INTERIOR_FLOOR_R_SI;
    case "roof":
      return DEFAULT_ROOF_R_SI;
    case "ceiling":
      return DEFAULT_CEILING_R_SI;
  }
}

function formatThicknessTag(thicknessMm: number): string {
  // An epJSON name is a lookup key. Adjacent foil gauges must not share it.
  return String(thicknessMm).replace(".", "_");
}

function buildEpMaterialLayer(
  matId: string,
  thicknessMm: number,
  props: {
    readonly conductivityWPerMK: number;
    readonly densityKgPerM3: number;
    readonly specificHeatJPerKgK: number;
    readonly solarAbsorptance: number;
    readonly visibleAbsorptance: number;
    readonly thermalAbsorptance: number;
    readonly roughness: EnergyPlusRoughness;
  },
): ResolvedThermalMassLayer {
  const thicknessM = thicknessMm / 1000;
  const epMaterialName = sanitizeEpName(`${matId}_t${formatThicknessTag(thicknessMm)}`);
  const rSi = thicknessM / props.conductivityWPerMK;
  const heatCapacity = thicknessM * props.densityKgPerM3 * props.specificHeatJPerKgK;
  return {
    kind: "material",
    epMaterialName,
    materialId: matId,
    thicknessM,
    // Keep t/k at wire precision until all layers are summed.
    rSiM2KPerW: rSi,
    heatCapacityJPerM2K: roundN(heatCapacity, 1),
    epObject: {
      roughness: props.roughness,
      thickness: thicknessM,
      conductivity: props.conductivityWPerMK,
      density: props.densityKgPerM3,
      specific_heat: props.specificHeatJPerKgK,
      thermal_absorptance: props.thermalAbsorptance,
      solar_absorptance: props.solarAbsorptance,
      visible_absorptance: props.visibleAbsorptance,
    },
  };
}

// EnergyPlus 26.1 IDD: Material.Thickness > 0 m. The 0.001 minimum
// is a resistance in m²·K/W for Material:NoMass, never a layer thickness.
const MIN_NO_MASS_R_SI = 0.001;

function buildEpNoMassLayer(epMaterialName: string, thermalResistanceSi: number): ResolvedThermalMassLayer {
  const rClamped = Math.max(MIN_NO_MASS_R_SI, thermalResistanceSi);
  return {
    kind: "no_mass",
    epMaterialName,
    rSiM2KPerW: rClamped,
    ...(thermalResistanceSi < MIN_NO_MASS_R_SI ? { resistanceLimited: true as const } : {}),
    heatCapacityJPerM2K: 0,
    epObject: {
      roughness: "MediumRough",
      thermal_resistance: rClamped,
      thermal_absorptance: 0.9,
      solar_absorptance: 0.7,
      visible_absorptance: 0.7,
    },
  };
}

function extractExplicitTargetMaterialRSi(surface: AnalyticalSurface): number | null {
  if (surface.rValue?.parsedNumericSi !== undefined && surface.rValue.parsedNumericSi > 0) {
    return surface.rValue.parsedNumericSi;
  }
  if (surface.uValue?.parsedNumericSi !== undefined && surface.uValue.parsedNumericSi > 0) {
    return Math.max(0.05, 1 / surface.uValue.parsedNumericSi - R_AIR_FILMS_SI);
  }
  return null;
}

/**
 * Resolve an opaque analytical surface into a deterministic EnergyPlus
 * construction with explicit thermal-mass classification and areal heat capacity.
 *
 * Resolution precedence:
 * 1. A `material.layer_set` on the element or its type (looked up in
 *    `opts.layerSets`, default every set the active add-ons register):
 *    - every layer has a conductivity: one EnergyPlus layer per set layer
 *      (`layered_mass`), using each material's conductivity, density and
 *      specific heat. A layer with a conductivity but no density or specific
 *      heat is a `Material:NoMass` of R = thickness / k, never an invented mass.
 *      An authored R/U that differs from the layers by more than 5 % wins:
 *      higher adds a residual `Material:NoMass` to the layers, lower becomes a
 *      no-mass construction of the authored value; both say so in a warning.
 *    - a layer lacks its material or conductivity: no resistance is made up.
 *      The authored R/U is used when there is one (`no_mass`), else the
 *      category default (`default`); either way `layerSetMissing` lists the
 *      layers and a warning names them. The single `material.id` is never used
 *      in place of a declared layer set.
 * 2. Authored `material.id` with full catalog thermal properties (`k`, `density`,
 *    `specific_heat`) + known structural thickness:
 *    - bare or matching target R -> single-layer `Material` (`material_mass`)
 *    - higher target R/U -> 2-layer composite `Material` + residual `Material:NoMass` (`composite_mass`)
 *    - lower target R/U -> thickness-scaled `Material` preserving catalog `k/rho/cp` and exact target U (`material_mass`)
 * 3. Scalar R-value or U-value without mass-bearing material + thickness -> `Const_NoMass_R*` (`no_mass`)
 * 4. Category ASHRAE baseline fallback -> `Const_*_Default` (`default`)
 */
export function resolveSurfaceThermalAssembly(
  model: Pick<ModelState, "elements">,
  surface: AnalyticalSurface,
  opts?: { readonly layerSets?: ReadonlyMap<string, MaterialLayerSet> },
): ResolvedSurfaceThermalAssembly {
  const warnings: string[] = [];
  const targetMaterialRSi = extractExplicitTargetMaterialRSi(surface);

  // 1. Declared MaterialLayerSet
  if (surface.materialLayerSetId) {
    const setId = surface.materialLayerSetId;
    const set = layerSetOfSurface(model, setId, opts?.layerSets);
    const layered = set ? resolveLayerSetLayers(set, model.elements) : null;
    if (!set || !layered || layered.missing.length > 0 || layered.layers.length === 0) {
      const missing = layered?.missing ?? [];
      const issue = !set
        ? `layer set ${setId} is not registered by any active add-on`
        : missing.length > 0
          ? `layer set ${setId} is incomplete: ${missing.map(assemblyMissingLayerWords).join("; ")}`
          : `layer set ${setId} has no layer thicker than 0 mm`;
      const fallback = targetMaterialRSi !== null ? "the authored R/U-value is used without its layers' mass" : "the category default construction is used, no resistance is made up for it";
      warnings.push(`Thermal: ${issue}; ${fallback}.`);
      const base = targetMaterialRSi !== null ? noMassAssembly(targetMaterialRSi, warnings) : defaultAssembly(surface.category, warnings);
      return { ...base, layerSetId: setId, layerSetMissing: missing, layerSetIssue: issue, ...(targetMaterialRSi !== null ? { authoredTarget: true } : {}) };
    }

    const layersR = layered.layers.reduce((sum, l) => sum + l.rSiM2KPerW, 0);
    warnings.push(...layered.warnings);
    const agrees = targetMaterialRSi === null || Math.abs(targetMaterialRSi + R_AIR_FILMS_SI - (layersR + R_AIR_FILMS_SI)) <= 0.05 * (layersR + R_AIR_FILMS_SI);
    if (agrees) {
      return layeredAssembly(sanitizeEpName(`Const_LayerSet_${set.id}`), layered.layers, warnings, setId);
    }
    const target = targetMaterialRSi as number;
    const layersU = roundN(1 / (layersR + R_AIR_FILMS_SI), 3);
    const targetU = roundN(1 / (target + R_AIR_FILMS_SI), 3);
    if (target > layersR) {
      const residual = roundN(target - layersR, 3);
      const tag = String(residual).replace(".", "_");
      warnings.push(`Thermal: authored U ${targetU} W/m²·K is lower than layer set ${setId} (U ${layersU} W/m²·K); the authored value requires residual R ${residual} m²·K/W.`);
      const layers = [...layered.layers, buildEpNoMassLayer(`Mat_NoMass_Insul_R${tag}`, residual)];
      return { ...layeredAssembly(sanitizeEpName(`Const_LayerSet_${set.id}_R${String(roundN(target, 3)).replace(".", "_")}`), layers, warnings, setId), authoredTarget: true };
    }
    warnings.push(`Thermal: authored U ${targetU} W/m²·K is higher than layer set ${setId} (U ${layersU} W/m²·K); the authored value wins as a no-mass construction. Remove the authored value to use the layers.`);
    return { ...noMassAssembly(target, warnings), layerSetId: setId, authoredTarget: true };
  }


  // 2. Authored material.id with full physical thermal-mass properties + known thickness
  const authoredMatId = resolveSurfaceAuthoredMaterialId(model, surface);
  const catalogMat = authoredMatId ? materialIn(model.elements, authoredMatId) : null;
  // A metal (k above 10 W/(m·K)) is sheet cladding or framing, never a solid layer across the
  // whole element thickness: it does not make the element a full-thickness mass layer.
  const fullThicknessMat = catalogMat && (catalogMat.thermalConductivityWPerMK ?? 0) <= MAX_FULL_THICKNESS_CONDUCTIVITY_W_PER_MK ? catalogMat : null;
  const massProps = extractMassBearingMaterialProps(fullThicknessMat);
  const thicknessMm = massProps ? resolveSurfaceThicknessMm(model, surface, opts?.layerSets) : null;

  if (massProps && thicknessMm !== null && thicknessMm > 0) {
    const thicknessM = thicknessMm / 1000;
    const bareRSi = thicknessM / massProps.conductivityWPerMK;

    // 2A. No explicit R/U target, or target R matches bare structural mass within tolerance
    if (targetMaterialRSi === null || Math.abs(targetMaterialRSi - bareRSi) <= MIN_RESIDUAL_INSULATION_R_SI) {
      const massLayer = buildEpMaterialLayer(massProps.material.id, thicknessMm, massProps);
      const totalR = massLayer.rSiM2KPerW + R_AIR_FILMS_SI;
      return {
        constructionName: sanitizeEpName(`Const_Mass_${massProps.material.id}_t${formatThicknessTag(thicknessMm)}`),
        thermalMassMode: "material_mass",
        layers: [massLayer],
        materialRSiM2KPerW: massLayer.rSiM2KPerW,
        totalRSiM2KPerW: roundN(totalR, 4),
        uValueWPerM2K: roundN(1 / totalR, 4),
        heatCapacityJPerM2K: massLayer.heatCapacityJPerM2K,
        massThicknessMm: roundN(thicknessMm, 6),
        primaryMaterialId: massProps.material.id,
        warnings,
      };
    }

    // 2B. Target R exceeds bare mass layer -> 2-layer composite (mass Material + residual NoMass insulation)
    if (targetMaterialRSi > bareRSi + MIN_RESIDUAL_INSULATION_R_SI) {
      const massLayer = buildEpMaterialLayer(massProps.material.id, thicknessMm, massProps);
      const residualRSi = roundN(targetMaterialRSi - bareRSi, 3);
      const residualTag = String(residualRSi).replace(".", "_");
      const insulLayer = buildEpNoMassLayer(`Mat_NoMass_Insul_R${residualTag}`, residualRSi);
      const targetTag = String(roundN(targetMaterialRSi, 3)).replace(".", "_");
      const totalMaterialR = massLayer.rSiM2KPerW + insulLayer.rSiM2KPerW;
      const totalR = totalMaterialR + R_AIR_FILMS_SI;
      return {
        constructionName: sanitizeEpName(`Const_Composite_${massProps.material.id}_t${formatThicknessTag(thicknessMm)}_R${targetTag}`),
        thermalMassMode: "composite_mass",
        layers: [massLayer, insulLayer],
        materialRSiM2KPerW: roundN(totalMaterialR, 4),
        totalRSiM2KPerW: roundN(totalR, 4),
        uValueWPerM2K: roundN(1 / totalR, 4),
        heatCapacityJPerM2K: massLayer.heatCapacityJPerM2K,
        massThicknessMm: roundN(thicknessMm, 6),
        primaryMaterialId: massProps.material.id,
        warnings,
      };
    }

    // 2C. Target R is lower than bare geometric thickness R -> scale effective mass thickness to preserve exact U & catalog k/rho/cp
    const effectiveThicknessMm = targetMaterialRSi * massProps.conductivityWPerMK * 1000;
    const massLayer = buildEpMaterialLayer(massProps.material.id, effectiveThicknessMm, massProps);
    const totalR = massLayer.rSiM2KPerW + R_AIR_FILMS_SI;
    const displayUnits = unitSystemOf(model as Partial<ModelState>);
    warnings.push(
      `Surface ${surface.id} material "${massProps.material.id}" bare thickness (${lengthText(thicknessMm, displayUnits)}, R=${roundN(bareRSi, 3)} m²·K/W) exceeds explicit target R=${roundN(targetMaterialRSi, 3)} m²·K/W; scaled mass layer to ${lengthText(effectiveThicknessMm, displayUnits)} to preserve target U-factor.`,
    );
    return {
      constructionName: sanitizeEpName(`Const_Mass_${massProps.material.id}_t${formatThicknessTag(effectiveThicknessMm)}`),
      thermalMassMode: "material_mass",
      layers: [massLayer],
      materialRSiM2KPerW: massLayer.rSiM2KPerW,
      totalRSiM2KPerW: roundN(totalR, 4),
      uValueWPerM2K: roundN(1 / totalR, 4),
      heatCapacityJPerM2K: massLayer.heatCapacityJPerM2K,
      massThicknessMm: roundN(effectiveThicknessMm, 6),
      primaryMaterialId: massProps.material.id,
      warnings,
    };
  }

  // 3. Bare scalar R/U without complete mass-bearing material + thickness -> existing Material:NoMass path
  if (targetMaterialRSi !== null && Number.isFinite(targetMaterialRSi)) {
    return noMassAssembly(targetMaterialRSi, warnings);
  }

  // 4. Category ASHRAE baseline fallback
  return defaultAssembly(surface.category, warnings);
}

function noMassAssembly(targetMaterialRSi: number, warnings: string[]): ResolvedSurfaceThermalAssembly {
  const rRounded = roundN(Math.max(0.05, targetMaterialRSi), 3);
  const rTag = String(rRounded).replace(".", "_");
  const noMassLayer = buildEpNoMassLayer(`Mat_NoMass_R${rTag}`, rRounded);
  const totalR = rRounded + R_AIR_FILMS_SI;
  return {
    constructionName: `Const_NoMass_R${rTag}`,
    thermalMassMode: "no_mass",
    layers: [noMassLayer],
    materialRSiM2KPerW: rRounded,
    totalRSiM2KPerW: roundN(totalR, 4),
    uValueWPerM2K: roundN(1 / totalR, 4),
    heatCapacityJPerM2K: 0,
    massThicknessMm: 0,
    warnings,
  };
}

function defaultAssembly(category: AnalyticalSurface["category"], warnings: string[]): ResolvedSurfaceThermalAssembly {
  const defaultR = defaultMaterialRSiForCategory(category);
  const totalR = defaultR + R_AIR_FILMS_SI;
  return {
    constructionName: defaultConstructionForCategory(category),
    thermalMassMode: "default",
    layers: [],
    materialRSiM2KPerW: defaultR,
    totalRSiM2KPerW: roundN(totalR, 4),
    uValueWPerM2K: roundN(1 / totalR, 4),
    heatCapacityJPerM2K: 0,
    massThicknessMm: 0,
    warnings,
  };
}

// EnergyPlus Construction has Outside Layer followed by Layer 2 through Layer 10.
// Check the final list, including any residual needed for the authored R or U.
const MAX_CONSTRUCTION_LAYERS = 10;

function layeredAssembly(
  constructionName: string,
  layers: readonly ResolvedThermalMassLayer[],
  warnings: string[],
  layerSetId: string,
): ResolvedSurfaceThermalAssembly {
  if (layers.length > MAX_CONSTRUCTION_LAYERS) {
    // Preserve the exposed finish, layer order and as much actual heat capacity
    // as possible. Replace only the smallest required adjacent range with its
    // steady-state resistance. A tie goes to the innermost range.
    const width = layers.length - MAX_CONSTRUCTION_LAYERS + 1;
    let first = layers.length - width;
    let leastHeat = Infinity;
    for (let start = first; start >= 1; start--) {
      const heat = layers.slice(start, start + width).reduce((sum, l) => sum + l.heatCapacityJPerM2K, 0);
      if (heat < leastHeat) {
        first = start;
        leastHeat = heat;
      }
    }
    const replaced = layers.slice(first, first + width);
    const r = roundN(replaced.reduce((sum, l) => sum + l.rSiM2KPerW, 0), 4);
    const equivalent = buildEpNoMassLayer(`Mat_Equivalent_R${String(r).replace(".", "_")}`, r);
    const reduced = [...layers.slice(0, first), equivalent, ...layers.slice(first + width)];
    const issue = `layer set ${layerSetId} requires ${layers.length} layers including any residual, exceeding the EnergyPlus limit of ${MAX_CONSTRUCTION_LAYERS}`;
    const names = replaced.map((l) => l.materialId ?? l.epMaterialName).join(", ");
    warnings.push(`Thermal: ${issue}. Layers ${first + 1}–${first + width} (${names}) use equivalent resistance without thermal mass. Dynamic results are approximate. Simplify the assembly before compliance review.`);
    return {
      ...layeredAssembly(constructionName, reduced, warnings, layerSetId),
      layerSetIssue: issue,
      reducedLayers: { first: first + 1, last: first + width },
    };
  }
  let materialR = 0;
  let heatCap = 0;
  let massThicknessMm = 0;
  let primaryMaterialId: string | undefined;
  for (const l of layers) {
    materialR += l.rSiM2KPerW;
    heatCap += l.heatCapacityJPerM2K;
    if (l.kind === "material" && l.thicknessM !== undefined) {
      massThicknessMm += l.thicknessM * 1000;
      if (!primaryMaterialId && l.materialId) primaryMaterialId = l.materialId;
    }
  }
  const totalR = materialR + R_AIR_FILMS_SI;
  return {
    constructionName,
    thermalMassMode: primaryMaterialId ? "layered_mass" : "no_mass",
    layers,
    materialRSiM2KPerW: roundN(materialR, 4),
    totalRSiM2KPerW: roundN(totalR, 4),
    uValueWPerM2K: roundN(1 / totalR, 4),
    heatCapacityJPerM2K: roundN(heatCap, 1),
    massThicknessMm: roundN(massThicknessMm, 6),
    ...(layers.some((layer) => layer.resistanceLimited) ? { resistanceLimited: true as const } : {}),
    ...(primaryMaterialId ? { primaryMaterialId } : {}),
    warnings,
    layerSetId,
  };
}

/**
 * One EnergyPlus layer per layer-set layer thicker than 0 mm. A layer whose
 * material has conductivity, density and specific heat is a `Material`; one
 * with only a conductivity is a `Material:NoMass` of R = t / k (and a
 * warning); one with no conductivity or no registered material is listed in
 * `missing` and emits nothing.
 */
export function resolveLayerSetLayers(set: MaterialLayerSet, elements?: ModelState["elements"]): {
  readonly layers: readonly ResolvedThermalMassLayer[];
  readonly missing: readonly AssemblyMissingLayer[];
  readonly warnings: readonly string[];
} {
  const layers: ResolvedThermalMassLayer[] = [];
  const missing: AssemblyMissingLayer[] = [];
  const warnings: string[] = [];
  set.layers.forEach((layer, i) => {
    if (!(layer.thicknessMm > 0)) return;
    const mat = materialIn(elements, layer.materialId);
    const k = positiveFinite(mat?.thermalConductivityWPerMK);
    if (!mat || k === null) {
      missing.push({ layer: i + 1, materialId: layer.materialId, thicknessMm: layer.thicknessMm, missing: mat ? "thermalConductivityWPerMK" : "material" });
      return;
    }
    const props = extractMassBearingMaterialProps(mat);
    if (props) {
      layers.push(buildEpMaterialLayer(layer.materialId, layer.thicknessMm, props));
      return;
    }
    const thicknessM = layer.thicknessMm / 1000;
    const name = sanitizeEpName(`NoMass_${layer.materialId}_t${formatThicknessTag(layer.thicknessMm)}`);
    const noMass = buildEpNoMassLayer(name, thicknessM / k);
    layers.push({ ...noMass, materialId: layer.materialId, thicknessM });
    if (noMass.resistanceLimited) {
      warnings.push(`Thermal: layer ${i + 1} of ${set.id} lacks mass data. Its resistance is below the EnergyPlus Material:NoMass minimum of ${MIN_NO_MASS_R_SI} m²·K/W. The export uses that minimum. Provide density and specific heat before checking compliance.`);
      return;
    }
    warnings.push(`Thermal: ${layer.materialId} has a conductivity but no density or specific heat; layer ${i + 1} of layer set ${set.id} is modelled without mass (R = thickness / k).`);
  });
  return { layers, missing, warnings };
}
