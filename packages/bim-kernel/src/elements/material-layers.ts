import { convert } from "@permitzip/bim-units";
import { KNOWN_MATERIAL_LAYER_FUNCTIONS, type BimElement, type MaterialLayer, type MaterialLayerSet } from "../types";
import { layerSetIn, materialIn, materialLayerSetCatalogue } from "../materials";
import { isCoreElement } from "./feature";
import { elementTypeValue } from "./types";

/**
 * Material layer sets (FOUNDATION-COVERAGE §2.1): a wall, slab or roof
 * build-up as ordered layers. Sets live in a catalogue (a pack's or a firm's
 * library data); elements reference one by id through a value, on the
 * element itself or on its type, so values stay scalars and one set serves
 * every wall of that type.
 */
export const MATERIAL_LAYER_SET_KEY = "material.layer_set";

export type MaterialLayerSetRead = { readonly ok: true; readonly set: MaterialLayerSet; readonly unknownFunctions: readonly string[] } | { readonly ok: false; readonly reason: string };

function isRecord(v: unknown): v is Readonly<Record<string, unknown>> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** A stored layer set: layers checked, a layer function this release doesn't know kept and listed, other fields kept on their objects. */
export function readMaterialLayerSet(raw: unknown): MaterialLayerSetRead {
  if (!isRecord(raw) || typeof raw.id !== "string" || raw.id.length === 0) return { ok: false, reason: "a layer set needs an id" };
  if (!Array.isArray(raw.layers) || raw.layers.length === 0) return { ok: false, reason: `layer set ${raw.id} has no layers` };
  const layers: MaterialLayer[] = [];
  const unknownFunctions: string[] = [];
  for (const [i, l] of raw.layers.entries()) {
    if (!isRecord(l) || typeof l.materialId !== "string" || l.materialId.length === 0) return { ok: false, reason: `layer ${i + 1} of ${raw.id} names no material` };
    if (typeof l.thicknessMm !== "number" || !Number.isFinite(l.thicknessMm) || l.thicknessMm < 0) return { ok: false, reason: `layer ${i + 1} of ${raw.id} needs a thickness of 0 mm or more` };
    if (l.function !== undefined && typeof l.function !== "string") return { ok: false, reason: `layer ${i + 1} of ${raw.id} has a function that isn't text` };
    if (typeof l.function === "string" && !(KNOWN_MATERIAL_LAYER_FUNCTIONS as readonly string[]).includes(l.function)) unknownFunctions.push(l.function);
    layers.push({ ...l, materialId: l.materialId, thicknessMm: l.thicknessMm, ...(typeof l.function === "string" ? { function: l.function } : {}) });
  }
  return { ok: true, set: { ...raw, id: raw.id, layers }, unknownFunctions };
}

export function layerSetThicknessMm(set: MaterialLayerSet): number {
  let t = 0;
  for (const l of set.layers) t += l.thicknessMm;
  return t;
}

/**
 * The layer set an element uses: its own `material.layer_set` value, else its
 * type's (an element-core type, or a part type's type values), looked up in
 * `catalogue`, then among the model's own project layer sets
 * (`materials/project.ts`). Null when it names none or neither has it.
 */
export function layerSetOf(
  elements: Readonly<Record<string, BimElement>>,
  el: BimElement,
  catalogue: ReadonlyMap<string, MaterialLayerSet> = materialLayerSetCatalogue(),
): MaterialLayerSet | null {
  const directValues = (el as { readonly values?: Readonly<Record<string, unknown>> }).values;
  let ref: unknown = directValues?.[MATERIAL_LAYER_SET_KEY];
  if (ref === undefined && isCoreElement(el)) {
    ref = elementTypeValue(elements, el, MATERIAL_LAYER_SET_KEY);
    if (ref === undefined && el.typeId !== undefined) {
      const type = elements[el.typeId];
      if (isCoreElement(type)) ref = type.values?.[MATERIAL_LAYER_SET_KEY];
    }
  }
  return layerSetIn(elements, ref, undefined, catalogue);
}

/** ISO 6946 / ASHRAE steady-state thermal summary for a layered building-envelope assembly. */
export interface AssemblyThermalSummary {
  readonly totalThicknessMm: number;
  /**
   * True when every layer thicker than 0 mm names a registered material with a
   * thermal conductivity. When false the resistances below are null: a sum
   * over the layers that do have one would understate R and is never reported.
   */
  readonly complete: boolean;
  /** Total thermal resistance including indoor (0.13) and outdoor (0.04) air films, m²·K/W. Null when `complete` is false. */
  readonly rSiM2KPerW: number | null;
  /** Imperial R-value, hr·ft²·°F/Btu. Null when `complete` is false. */
  readonly rImperial: number | null;
  /** Overall thermal transmittance U-value, W/(m²·K). Null when `complete` is false. */
  readonly uValueWPerM2K: number | null;
  /** Imperial U-factor, Btu/(hr·ft²·°F). Null when `complete` is false. */
  readonly uValueImperial: number | null;
  /** Layer material ids missing thermal conductivity data (or not registered at all). */
  readonly missingThermalMaterials: readonly string[];
  /** Each layer that stops the sum, in layer order, with what it lacks. */
  readonly missingLayers: readonly AssemblyMissingLayer[];
}

/** One layer of an assembly whose thermal data is not there. */
export interface AssemblyMissingLayer {
  /** 1-based position from the exterior face. */
  readonly layer: number;
  readonly materialId: string;
  readonly thicknessMm: number;
  /** `"material"` when the id is not a registered material, else the missing property. */
  readonly missing: "material" | "thermalConductivityWPerMK";
}

const R_SI_INTERIOR = 0.13;
const R_SE_EXTERIOR = 0.04;

/**
 * Compute steady-state R-value and U-value of a material layer set from
 * registered `kernel.material` conductivities, converting via
 * `@permitzip/bim-units` (`thermal_resistance_area`). A layer with no
 * conductivity makes the result incomplete: R and U are null and the layer is
 * listed, so no caller reports a resistance the layers do not support.
 * Pass elements to include the project materials alongside registered materials.
 */
export function assemblyThermalSummary(
  set: MaterialLayerSet,
  opts?: { readonly includeAirFilms?: boolean; readonly elements?: Readonly<Record<string, BimElement>> },
): AssemblyThermalSummary {
  const includeFilms = opts?.includeAirFilms ?? true;
  let rSi = includeFilms ? R_SI_INTERIOR + R_SE_EXTERIOR : 0;
  let totalThicknessMm = 0;
  const missingThermalMaterials: string[] = [];
  const missingLayers: AssemblyMissingLayer[] = [];
  set.layers.forEach((layer, i) => {
    totalThicknessMm += layer.thicknessMm;
    if (layer.thicknessMm <= 0) return;
    const mat = materialIn(opts?.elements, layer.materialId);
    const k = mat?.thermalConductivityWPerMK;
    if (typeof k === "number" && Number.isFinite(k) && k > 0) {
      rSi += (layer.thicknessMm / 1000) / k;
    } else {
      if (!missingThermalMaterials.includes(layer.materialId)) missingThermalMaterials.push(layer.materialId);
      missingLayers.push({ layer: i + 1, materialId: layer.materialId, thicknessMm: layer.thicknessMm, missing: mat ? "thermalConductivityWPerMK" : "material" });
    }
  });
  if (missingLayers.length > 0 || rSi <= 0) {
    return { totalThicknessMm, complete: false, rSiM2KPerW: null, rImperial: null, uValueWPerM2K: null, uValueImperial: null, missingThermalMaterials, missingLayers };
  }
  const rImp = convert(rSi, "m2.K/W", "h.ft2.degF/Btu");
  const uSi = 1 / rSi;
  const uImp = convert(uSi, "W/m2.K", "Btu/h.ft2.degF");
  return {
    totalThicknessMm,
    complete: true,
    rSiM2KPerW: Math.round(rSi * 1000) / 1000,
    rImperial: Math.round(rImp * 100) / 100,
    uValueWPerM2K: Math.round(uSi * 1000) / 1000,
    uValueImperial: Math.round(uImp * 1000) / 1000,
    missingThermalMaterials,
    missingLayers,
  };
}

/** Words for an incomplete assembly: "layer 3 <material id> has no thermal conductivity" (its thickness is in `thicknessMm`). */
export function assemblyMissingLayerWords(m: AssemblyMissingLayer): string {
  const what = m.missing === "material" ? "is not a registered material" : "has no thermal conductivity";
  return `layer ${m.layer} ${m.materialId} ${what}`;
}
