import { z } from "zod";
import { canonicalJson } from "../canonical";
import { catalogKey } from "../catalog/key";
import { elementValues } from "../store";
import { KNOWN_MATERIAL_LAYER_FUNCTIONS, asElementId, isMaterialLayerFunction, type BimElement, type ElementId, type MaterialLayer, type MaterialLayerSet } from "../types";
import { MATERIAL_CUT_HATCHES, MATERIAL_PATTERNS, MATERIAL_RIPPLES, MATERIAL_SURFACE_HATCHES, type MaterialDef, type MaterialTextureMaps } from "./contract";

/**
 * Project materials and project layer sets: a model's own `kernel.material`
 * rows and `kernel.material_layer_set` assemblies, kept as catalog records
 * (`service_catalog` elements `etype:material:<ID>` and
 * `etype:layer_set:<ID>`). They sync, branch, merge and undo like every other
 * record, and every reader that resolves a material against a model
 * (`materialIn`, `resolveElementFaceMaterials`, `layerSetOf`,
 * `assemblyThermalSummary`) finds them after the add-ons' own rows.
 *
 * Ids are `project.<word>` so they never collide with an add-on's material
 * (`<pack>.<word>`). The catalog rows (`catalog/kernel-rows.ts`) hold the
 * strict writers below; this module is a leaf the resolvers read, so it loads
 * none of the catalog's rows.
 *
 * Texture maps by address are not stored: a model record that made every
 * viewer fetch an outside image would be a privacy and size cost. A project
 * material uses the kernel's procedural patterns, scaled by its tile size.
 */

/** The stored record type of a project material (`entry.type`). Frozen. */
export const PROJECT_MATERIAL_ENTRY_TYPE = "material";
/** The stored record type of a project layer set (`entry.type`). Frozen. */
export const PROJECT_LAYER_SET_ENTRY_TYPE = "material_layer_set";
/** Element id segments (`etype:<prefix>:<ID>`). Frozen with the types. */
export const PROJECT_MATERIAL_ID_PREFIX = "material";
export const PROJECT_LAYER_SET_ID_PREFIX = "layer_set";

/** What a project material or layer set id looks like: `project.` then lower case letters, digits and underscores. */
export const PROJECT_ASSET_ID_PATTERN = /^project\.[a-z0-9][a-z0-9_]*$/;
/** At most this long, so the id fits every catalog command's name field. */
export const PROJECT_ASSET_ID_MAX_LENGTH = 80;
/** At most this many layers in one project layer set. */
export const MAX_PROJECT_LAYERS = 40;

const projectId = (what: string) =>
  z
    .string()
    .trim()
    .max(PROJECT_ASSET_ID_MAX_LENGTH, `A ${what} id is at most ${PROJECT_ASSET_ID_MAX_LENGTH} characters`)
    .regex(PROJECT_ASSET_ID_PATTERN, `A ${what} id starts with "project." followed by lower case letters, digits or underscores, such as project.white_stucco`);

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Give a colour as #rrggbb");
const unit = z.number().finite().min(0).max(1);

/** Real-world size of one repeat of the material's pattern, and its turn. No image addresses (see above). */
const projectTextureSchema = z
  .object({
    /** Width of one repeat of the pattern on the surface, mm. */
    tileWidthMm: z.number().finite().min(1).max(100_000).optional(),
    /** Height of one repeat of the pattern on the surface, mm. */
    tileHeightMm: z.number().finite().min(1).max(100_000).optional(),
    /** Turn of the pattern on the surface, degrees. */
    rotationDeg: z.number().finite().min(-360).max(360).optional(),
    /** Strength of the pattern's relief, 0 to 4 (1 as made). */
    normalScale: z.number().finite().min(0).max(4).optional(),
  })
  .strict();

/** Library scopes a project record can have been copied from (`provenance.source.scope`). */
export const PROJECT_ASSET_SOURCE_SCOPES = ["personal", "firm", "community", "builtin"] as const;
export type ProjectAssetSourceScope = (typeof PROJECT_ASSET_SOURCE_SCOPES)[number];

/** An SPDX licence expression as written (`Apache-2.0`, `CC-BY-4.0`, `LicenseRef-acme`). */
const SPDX_EXPRESSION = /^[A-Za-z0-9.+-]+(?: (?:AND|OR|WITH) [A-Za-z0-9.+-]+)*$/;

/**
 * Who made a project material or layer set, under what licence, and the
 * library item it was copied from. Credit for a later library promotion;
 * never a project's name or id (a record copied into a library carries this
 * and nothing about the project it was made in).
 */
export const projectAssetProvenanceSchema = z
  .object({
    /** Credit line, as the author wants it printed. */
    author: z.string().trim().min(1).max(120).optional(),
    /** SPDX licence of the definition (`Apache-2.0` for the public library). */
    license: z.string().trim().max(200).regex(SPDX_EXPRESSION, "Give a licence as an SPDX id such as Apache-2.0").optional(),
    /** The library item this record is a copy of. The model keeps its copy when the library changes. */
    source: z
      .object({
        scope: z.enum(PROJECT_ASSET_SOURCE_SCOPES),
        itemId: z.string().trim().min(1).max(200),
        revision: z.number().int().positive().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type ProjectAssetProvenance = z.infer<typeof projectAssetProvenanceSchema>;

/** The strict writer for a project material (`save_catalog_entry` with `type: "material"`). Fields are `MaterialDef`'s, plus `provenance`. */
export const projectMaterialEntrySchema = z
  .object({
    type: z.literal(PROJECT_MATERIAL_ENTRY_TYPE),
    id: projectId("material"),
    name: z.string().trim().min(1, "Give the material a name").max(120),
    category: z.string().trim().min(1).max(60).optional(),
    color: hexColor,
    roughness: unit.optional(),
    metalness: unit.optional(),
    opacity: z.number().finite().gt(0).max(1).optional(),
    pattern: z.enum(MATERIAL_PATTERNS).optional(),
    ripples: z.enum(MATERIAL_RIPPLES).optional(),
    supportsPlacement: z.boolean().optional(),
    ior: z.number().finite().min(1).max(2.5).optional(),
    transmission: unit.optional(),
    textures: projectTextureSchema.optional(),
    planCutFill: z.union([hexColor, unit]).optional(),
    planCutHatch: z.enum(MATERIAL_CUT_HATCHES).optional(),
    surfaceHatch: z.enum(MATERIAL_SURFACE_HATCHES).optional(),
    thermalConductivityWPerMK: z.number().finite().positive().max(1000).optional(),
    densityKgPerM3: z.number().finite().positive().max(30_000).optional(),
    specificHeatJPerKgK: z.number().finite().positive().max(10_000).optional(),
    reflectance: unit.optional(),
    displayColorOnly: z.literal(true).optional(),
    solarReflectance: unit.optional(),
    thermalEmittance: unit.optional(),
    clearcoat: unit.optional(),
    clearcoatRoughness: unit.optional(),
    provenance: projectAssetProvenanceSchema.optional(),
  })
  .strict();
export type ProjectMaterialEntry = z.infer<typeof projectMaterialEntrySchema>;

const projectLayerSchema = z
  .object({
    /** A material in force: an add-on's (`<pack>.<material>`) or this project's (`project.white_stucco`). */
    materialId: z.string().trim().min(1, "Every layer names a material").max(PROJECT_ASSET_ID_MAX_LENGTH * 2),
    thicknessMm: z.number().finite().min(0, "A layer is 0 mm thick or more").max(5000, "A layer is at most 5,000 mm thick"),
    function: z
      .string()
      .trim()
      .refine(isMaterialLayerFunction, {
        message: `A layer's function is one of ${KNOWN_MATERIAL_LAYER_FUNCTIONS.join(", ")}, or an add-on's <pack>.<word>`,
      })
      .optional(),
  })
  .strict();

/** The strict writer for a project layer set (`save_catalog_entry` with `type: "material_layer_set"`): exterior (or top) layer first. */
export const projectLayerSetEntrySchema = z
  .object({
    type: z.literal(PROJECT_LAYER_SET_ENTRY_TYPE),
    id: projectId("layer set"),
    name: z.string().trim().min(1, "Give the layer set a name").max(120),
    layers: z.array(projectLayerSchema).min(1, "A layer set has at least one layer").max(MAX_PROJECT_LAYERS, `A layer set has at most ${MAX_PROJECT_LAYERS} layers`),
    provenance: projectAssetProvenanceSchema.optional(),
  })
  .strict()
  .refine((entry) => entry.layers.some((l) => l.thicknessMm > 0), { message: "At least one layer is thicker than 0 mm", path: ["layers"] });
export type ProjectLayerSetEntry = z.infer<typeof projectLayerSetEntrySchema>;

/** Whether a reference could name a project record (`project.` prefix, any case). */
export function isProjectAssetRef(ref: string): boolean {
  return ref.length > 8 && ref.slice(0, 8).toLowerCase() === "project.";
}

/** The element id of the project material `id` (any case). */
export function projectMaterialRecordId(id: string): ElementId {
  return asElementId(`etype:${PROJECT_MATERIAL_ID_PREFIX}:${catalogKey(id)}`);
}

/** The element id of the project layer set `id` (any case). */
export function projectLayerSetRecordId(id: string): ElementId {
  return asElementId(`etype:${PROJECT_LAYER_SET_ID_PREFIX}:${catalogKey(id)}`);
}

type Elements = Readonly<Record<string, BimElement>>;

function entryOf(el: BimElement | undefined, type: string): Readonly<Record<string, unknown>> | null {
  if (el?.kind !== "service_catalog") return null;
  const entry: object = el.entry;
  return "type" in entry && entry.type === type ? (entry as Readonly<Record<string, unknown>>) : null;
}

const materialCache = new WeakMap<object, MaterialDef | null>();
const layerSetCache = new WeakMap<object, MaterialLayerSet | null>();

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** A stored project material as a `MaterialDef`; null when it lacks an id, name or colour. Tolerant: a field this release doesn't know is left out, a field out of range is dropped. */
export function materialDefOfEntry(entry: Readonly<Record<string, unknown>>): MaterialDef | null {
  const known = materialCache.get(entry);
  if (known !== undefined) return known;
  const parsed = projectMaterialEntrySchema.loose().safeParse(entry);
  let def: MaterialDef | null = null;
  if (parsed.success) {
    const { type: _type, provenance: _provenance, ...rest } = parsed.data;
    const textures: MaterialTextureMaps | undefined = rest.textures ? { ...rest.textures } : undefined;
    def = stripUnknown({ ...rest, ...(textures ? { textures } : {}) });
  } else if (typeof entry.id === "string" && typeof entry.name === "string" && typeof entry.color === "string" && /^#[0-9a-fA-F]{6}$/.test(entry.color)) {
    // Written by a newer peer with a field this release reads differently: keep what reads, drop the rest.
    def = { id: entry.id, name: entry.name, color: entry.color, ...(typeof entry.category === "string" ? { category: entry.category } : {}) };
  }
  materialCache.set(entry, def);
  return def;
}

const MATERIAL_DEF_FIELDS: ReadonlySet<string> = new Set(Object.keys(projectMaterialEntrySchema.shape).filter((k) => k !== "type" && k !== "provenance"));

function stripUnknown(raw: Readonly<Record<string, unknown>>): MaterialDef {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) if (MATERIAL_DEF_FIELDS.has(k) && v !== undefined) out[k] = v;
  return out as unknown as MaterialDef;
}

/** A stored project layer set as a `MaterialLayerSet`; null when it has no id or no readable layer. */
export function layerSetOfEntry(entry: Readonly<Record<string, unknown>>): MaterialLayerSet | null {
  const known = layerSetCache.get(entry);
  if (known !== undefined) return known;
  let set: MaterialLayerSet | null = null;
  if (typeof entry.id === "string" && Array.isArray(entry.layers)) {
    const layers: MaterialLayer[] = [];
    for (const l of entry.layers as readonly unknown[]) {
      if (typeof l !== "object" || l === null) continue;
      const layer = l as Readonly<Record<string, unknown>>;
      if (typeof layer.materialId !== "string" || !finite(layer.thicknessMm) || layer.thicknessMm < 0) continue;
      layers.push({ materialId: layer.materialId, thicknessMm: layer.thicknessMm, ...(typeof layer.function === "string" ? { function: layer.function } : {}) });
    }
    if (layers.length > 0) set = { id: entry.id, ...(typeof entry.name === "string" ? { name: entry.name } : {}), layers };
  }
  layerSetCache.set(entry, set);
  return set;
}

/** The project material `ref` names (by id, any case), or null. One element read: no scan. */
export function projectMaterialOf(elements: Elements, ref: string): MaterialDef | null {
  const trimmed = ref.trim();
  if (!isProjectAssetRef(trimmed)) return null;
  const entry = entryOf(elements[projectMaterialRecordId(trimmed)], PROJECT_MATERIAL_ENTRY_TYPE);
  return entry ? materialDefOfEntry(entry) : null;
}

/** The project layer set `ref` names (by id, any case), or null. One element read: no scan. */
export function projectLayerSetOf(elements: Elements, ref: string): MaterialLayerSet | null {
  const trimmed = ref.trim();
  if (!isProjectAssetRef(trimmed)) return null;
  const entry = entryOf(elements[projectLayerSetRecordId(trimmed)], PROJECT_LAYER_SET_ENTRY_TYPE);
  return entry ? layerSetOfEntry(entry) : null;
}

interface ProjectAssets {
  readonly materials: readonly MaterialDef[];
  readonly layerSets: readonly MaterialLayerSet[];
}

const NO_ASSETS: ProjectAssets = { materials: [], layerSets: [] };
const assetsCache = new WeakMap<object, ProjectAssets>();

/** Every project material and layer set in a model state, by id. One scan per elements record, then cached: pass a committed state, not a draft being edited. */
function projectAssets(elements: Elements): ProjectAssets {
  const known = assetsCache.get(elements);
  if (known) return known;
  const materials: MaterialDef[] = [];
  const layerSets: MaterialLayerSet[] = [];
  for (const el of elementValues(elements)) {
    if (el.kind !== "service_catalog") continue;
    const material = entryOf(el, PROJECT_MATERIAL_ENTRY_TYPE);
    if (material) {
      const def = materialDefOfEntry(material);
      if (def) materials.push(def);
      continue;
    }
    const layerSet = entryOf(el, PROJECT_LAYER_SET_ENTRY_TYPE);
    if (layerSet) {
      const set = layerSetOfEntry(layerSet);
      if (set) layerSets.push(set);
    }
  }
  const out = materials.length === 0 && layerSets.length === 0 ? NO_ASSETS : { materials: materials.sort((a, b) => a.id.localeCompare(b.id)), layerSets: layerSets.sort((a, b) => a.id.localeCompare(b.id)) };
  assetsCache.set(elements, out);
  return out;
}

/** Every project material in a model state, by id. */
export function projectMaterials(model: { readonly elements: Elements }): readonly MaterialDef[] {
  return projectAssets(model.elements).materials;
}

/** Every project layer set in a model state, by id. */
export function projectLayerSets(model: { readonly elements: Elements }): readonly MaterialLayerSet[] {
  return projectAssets(model.elements).layerSets;
}

/** Whether a record is a project material or layer set (a script's slice always brings them). */
export function isProjectAssetRecord(el: BimElement | undefined): boolean {
  return entryOf(el, PROJECT_MATERIAL_ENTRY_TYPE) !== null || entryOf(el, PROJECT_LAYER_SET_ENTRY_TYPE) !== null;
}

const fingerprints = new WeakMap<MaterialDef, string>();

/** Stable text for a material's appearance, for a renderer's cache key: a project material edited in place draws anew. */
export function materialFingerprint(def: MaterialDef): string {
  const known = fingerprints.get(def);
  if (known !== undefined) return known;
  const text = canonicalJson(def);
  fingerprints.set(def, text);
  return text;
}

/** The provenance stored on a project material or layer set (`project.…` id), or null. Tolerant: an unreadable one reads as null. */
export function projectAssetProvenance(elements: Elements, ref: string): ProjectAssetProvenance | null {
  const trimmed = ref.trim();
  if (!isProjectAssetRef(trimmed)) return null;
  const entry = entryOf(elements[projectMaterialRecordId(trimmed)], PROJECT_MATERIAL_ENTRY_TYPE) ?? entryOf(elements[projectLayerSetRecordId(trimmed)], PROJECT_LAYER_SET_ENTRY_TYPE);
  if (!entry || entry.provenance === undefined) return null;
  const parsed = projectAssetProvenanceSchema.safeParse(entry.provenance);
  return parsed.success ? parsed.data : null;
}
