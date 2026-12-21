// SPDX-License-Identifier: Apache-2.0

import {
  layerSetIn,
  materialIn,
  parseThermalTextValue,
  type AnalyticalSurface,
  type BimElement,
  type ModelState,
} from "@permitzip/bim-kernel";
import { R_AIR_FILMS_SI, resolveSurfaceAuthoredMaterialId } from "./thermal-mass";

/** Default fixed-glazing U-factor, W/(m²·K), shared with the compiler's default window. */
export const GLAZED_WALL_DEFAULT_U_SI = 2.27;
/** Default fixed-glazing SHGC, shared with the compiler's default window. */
export const GLAZED_WALL_DEFAULT_SHGC = 0.38;

const SHGC_KEYS = ["architecture.shgc", "shgc", "thermal.shgc"] as const;

/** The glazing properties of a wall that is glass (`AnalyticalSurface.glazedWall`). */
export interface GlazedWallFenestration {
  readonly uSi: number;
  readonly shgc: number;
  readonly visibleTransmittance: number;
  /** Values rejected by SimpleGlazingSystem. Callers disclose any substitution. */
  readonly invalidShgc?: number;
  readonly invalidVt?: number;
  /** "authored" when the wall or its type gives a U-value (or R-value), else "default". */
  readonly uSource: "authored" | "default";
  /** Where the SHGC came from: the wall or type, its glazing material, or the default. */
  readonly shgcSource: "authored" | "material" | "default";
}

function valuesOf(el: BimElement | undefined): Readonly<Record<string, unknown>> | undefined {
  if (!el || !("values" in el)) return undefined;
  const v = (el as { readonly values?: unknown }).values;
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Readonly<Record<string, unknown>>) : undefined;
}

function typeOf(model: Pick<ModelState, "elements">, el: BimElement | undefined): BimElement | undefined {
  const typeId = el && "typeId" in el ? (el as { readonly typeId?: unknown }).typeId : undefined;
  return typeof typeId === "string" ? model.elements[typeId] : undefined;
}

function glazingMaterialShgc(model: Pick<ModelState, "elements">, surface: AnalyticalSurface): { shgc?: number; vt?: number } {
  const matId = resolveSurfaceAuthoredMaterialId(model, surface);
  const mat = matId ? materialIn(model.elements, matId) : null;
  if (mat?.category === "glazing" && typeof mat.shgc === "number") return { shgc: mat.shgc, ...(mat.visibleTransmittance !== undefined ? { vt: mat.visibleTransmittance } : {}) };
  const set = surface.materialLayerSetId ? layerSetIn(model.elements, surface.materialLayerSetId) : undefined;
  for (const l of set?.layers ?? []) {
    const m = materialIn(model.elements, l.materialId);
    if (m?.category === "glazing" && typeof m.shgc === "number") return { shgc: m.shgc, ...(m.visibleTransmittance !== undefined ? { vt: m.visibleTransmittance } : {}) };
  }
  return {};
}

/**
 * U-factor, SHGC and visible transmittance for a wall that is glass. The
 * U-value is the one authored on the wall or its type (an authored R-value is
 * turned into U with air films), else the default fixed-glazing U; the SHGC is
 * the authored one, else its glazing material's, else the default.
 */
export function glazedWallFenestration(model: Pick<ModelState, "elements">, surface: AnalyticalSurface): GlazedWallFenestration {
  let uSi = GLAZED_WALL_DEFAULT_U_SI;
  let uSource: GlazedWallFenestration["uSource"] = "default";
  if (surface.uValue?.parsedNumericSi !== undefined && surface.uValue.parsedNumericSi > 0) {
    uSi = surface.uValue.parsedNumericSi;
    uSource = "authored";
  } else if (surface.rValue?.parsedNumericSi !== undefined && surface.rValue.parsedNumericSi > 0) {
    uSi = 1 / (surface.rValue.parsedNumericSi + R_AIR_FILMS_SI);
    uSource = "authored";
  }

  const el = surface.sourceElementId ? model.elements[surface.sourceElementId] : undefined;
  const records = [valuesOf(el), valuesOf(typeOf(model, el))];
  let shgc: number | undefined;
  for (const rec of records) {
    for (const key of SHGC_KEYS) {
      if (shgc !== undefined || !rec || rec[key] === undefined) continue;
      const parsed = parseThermalTextValue(rec[key], "shgc").parsedNumericSi;
      if (parsed !== undefined) shgc = parsed;
      else if (typeof rec[key] === "number") shgc = rec[key];
    }
  }
  let shgcSource: GlazedWallFenestration["shgcSource"] = shgc !== undefined ? "authored" : "default";
  const fromMaterial = glazingMaterialShgc(model, surface);
  if (shgc === undefined && fromMaterial.shgc !== undefined) {
    shgc = fromMaterial.shgc;
    shgcSource = "material";
  }
  // EnergyPlus SimpleGlazingSystem excludes both endpoints, even though
  // the model can store a material rating of zero or one.
  const invalidShgc = shgc !== undefined && !(shgc > 0 && shgc < 1) ? shgc : undefined;
  const invalidVt = fromMaterial.vt !== undefined && !(fromMaterial.vt > 0 && fromMaterial.vt < 1) ? fromMaterial.vt : undefined;
  const finalShgc = invalidShgc === undefined && shgc !== undefined ? shgc : GLAZED_WALL_DEFAULT_SHGC;
  const vt = invalidVt === undefined && fromMaterial.vt !== undefined
    ? fromMaterial.vt
    : Math.min(0.85, Math.max(0.2, finalShgc * 1.45));
  return {
    uSi, shgc: finalShgc, visibleTransmittance: vt, uSource,
    shgcSource: invalidShgc === undefined ? shgcSource : "default",
    ...(invalidShgc !== undefined ? { invalidShgc } : {}),
    ...(invalidVt !== undefined ? { invalidVt } : {}),
  };
}
