import type { Command } from "../commands";
import type { BimElement } from "../types";
import type { MaterialDef } from "./contract";
import {
  PROJECT_ASSET_ID_MAX_LENGTH,
  PROJECT_ASSET_SOURCE_SCOPES,
  PROJECT_MATERIAL_ENTRY_TYPE,
  isProjectAssetRef,
  projectAssetProvenanceSchema,
  projectMaterialEntrySchema,
  projectMaterialOf,
  type ProjectAssetProvenance,
  type ProjectAssetSourceScope,
} from "./project";
import { registeredMaterialById } from "./registry";

/**
 * Moving materials between a model and a material library (the person's,
 * the firm's, the open community library) without losing who made them.
 *
 * - A library material a person applies in a model is copied into the model
 *   first, as a project material (`project.<slug>`) whose provenance names
 *   the library item. Every client, the renderer, `building.assemblyThermal`
 *   and the EnergyPlus compiler then read the same definition, and the model
 *   keeps its copy when the library changes (the demand-profile pattern).
 * - A project material promoted to a library goes as the library's own save
 *   body (`libraryMaterialBody`): credit and licence ride along, the project
 *   it was made in never does.
 *
 * Who may write which library scope is the host's decision, not this
 * module's: a host that has no firm or community publishing refuses those
 * scopes, and a community submission is a proposal a maintainer reviews.
 */

type Elements = Readonly<Record<string, BimElement>>;
type Raw = Readonly<Record<string, unknown>>;

const isRecord = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const SCOPES: ReadonlySet<string> = new Set(PROJECT_ASSET_SOURCE_SCOPES);

/** The project material id a library item is copied to: `project.` and the item id in lower case words. The same item always lands on the same id. */
export function projectMaterialIdForLibraryItem(itemId: string): string {
  const slug = itemId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const body = (slug || "material").slice(0, PROJECT_ASSET_ID_MAX_LENGTH - "project.".length);
  return `project.${body.replace(/_+$/g, "") || "material"}`;
}

/** Fields a project material record takes, in the order the record lists them. */
const COPIED_FIELDS = [
  "category",
  "roughness",
  "metalness",
  "opacity",
  "pattern",
  "ripples",
  "supportsPlacement",
  "ior",
  "transmission",
  "planCutFill",
  "planCutHatch",
  "surfaceHatch",
  "thermalConductivityWPerMK",
  "densityKgPerM3",
  "specificHeatJPerKgK",
  "reflectance",
  "displayColorOnly",
  "solarReflectance",
  "thermalEmittance",
  "clearcoat",
  "clearcoatRoughness",
] as const;

const TEXTURE_FIELDS = ["tileWidthMm", "tileHeightMm", "rotationDeg", "normalScale"] as const;

/** A field a library row keeps on itself (a `MaterialDef`) or in its `metadata` (the hosted store's rows). */
function fieldOf(raw: Raw, key: string): unknown {
  if (raw[key] !== undefined) return raw[key];
  return isRecord(raw.metadata) ? raw.metadata[key] : undefined;
}

/**
 * The project material record a library material is copied to, or null when
 * the row has no id, name or `#rrggbb` colour. Reads a `MaterialDef` or a
 * hosted library row (`baseColor`, `metadata`, `scope`, `author`, `license`).
 * A field the project record can't hold (an image texture address, a value
 * out of range) is left out: the copy renders with the kernel's procedural
 * pattern at the library's tile size.
 */
export function projectMaterialEntryFromLibrary(
  row: unknown,
  opts?: { readonly scope?: ProjectAssetSourceScope; readonly revision?: number },
): { readonly id: string; readonly entry: Readonly<Record<string, unknown>> } | null {
  if (!isRecord(row)) return null;
  const itemId = typeof row.id === "string" ? row.id.trim() : "";
  const name = typeof row.name === "string" ? row.name.trim() : "";
  const color = typeof row.color === "string" ? row.color : typeof row.baseColor === "string" ? row.baseColor : "";
  if (!itemId || !name || !/^#[0-9a-fA-F]{6}$/.test(color)) return null;
  const id = isProjectAssetRef(itemId) ? itemId.toLowerCase() : projectMaterialIdForLibraryItem(itemId);
  const shape = projectMaterialEntrySchema.shape;
  const entry: Record<string, unknown> = { type: PROJECT_MATERIAL_ENTRY_TYPE, id, name: name.slice(0, 120), color };
  for (const key of COPIED_FIELDS) {
    const value = fieldOf(row, key);
    if (value !== undefined && shape[key].safeParse(value).success) entry[key] = value;
  }
  const textures = fieldOf(row, "textures");
  if (isRecord(textures)) {
    const kept: Record<string, unknown> = {};
    for (const key of TEXTURE_FIELDS) if (textures[key] !== undefined) kept[key] = textures[key];
    if (Object.keys(kept).length > 0 && shape.textures.safeParse(kept).success) entry.textures = kept;
  }
  const scope = typeof row.scope === "string" && SCOPES.has(row.scope) ? (row.scope as ProjectAssetSourceScope) : (opts?.scope ?? "personal");
  const revision = opts?.revision ?? (typeof row.revision === "number" ? row.revision : undefined);
  const provenance = {
    ...(typeof row.author === "string" && row.author.trim() ? { author: row.author.trim().slice(0, 120) } : {}),
    ...(typeof row.license === "string" && row.license.trim() ? { license: row.license.trim() } : {}),
    ...(isProjectAssetRef(itemId) ? {} : { source: { scope, itemId: itemId.slice(0, 200), ...(revision !== undefined && Number.isInteger(revision) && revision > 0 ? { revision } : {}) } }),
  };
  const checked = projectAssetProvenanceSchema.safeParse(provenance);
  if (checked.success && Object.keys(checked.data).length > 0) entry.provenance = checked.data;
  else if (!checked.success && provenance.source) entry.provenance = { source: provenance.source };
  return projectMaterialEntrySchema.safeParse(entry).success ? { id, entry } : null;
}

/** Whether `ref` is an add-on's material by its exact id (any case): not a name match. */
function isRegisteredId(ref: string): boolean {
  return registeredMaterialById(ref) !== null;
}

/**
 * The one edit that applies a material picked from a library to elements.
 * An add-on's material (exact id) or one already in the model is assigned as
 * it is. Any other library material is saved into the model first, as a
 * project material copy with the library item as its provenance, and then
 * assigned, in one undo step. The model's copy wins over a newer library row
 * (re-apply after deleting the copy to take the newer one). Null when the row
 * can't be read as a material.
 */
export function applyLibraryMaterialCommand(
  elements: Elements,
  material: MaterialDef | Raw,
  elementIds: readonly string[],
  opts?: { readonly scope?: ProjectAssetSourceScope; readonly label?: string },
): { readonly command: Command; readonly materialId: string; readonly copied: boolean } | null {
  const raw = material as Raw;
  const ref = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!ref || elementIds.length === 0) return null;
  const assign = (materialId: string): Command => ({ type: "set_element_values", elementIds: [...elementIds], values: { "material.id": materialId } }) as Command;
  if (isRegisteredId(ref)) return { command: assign(ref), materialId: ref, copied: false };
  if (isProjectAssetRef(ref) && projectMaterialOf(elements, ref)) return { command: assign(ref.toLowerCase()), materialId: ref.toLowerCase(), copied: false };
  const copy = projectMaterialEntryFromLibrary(material, opts?.scope ? { scope: opts.scope } : undefined);
  if (!copy) return null;
  if (projectMaterialOf(elements, copy.id)) return { command: assign(copy.id), materialId: copy.id, copied: false };
  const command = {
    type: "batch_edits",
    label: opts?.label ?? `Apply material ${typeof raw.name === "string" ? raw.name : copy.id}`,
    commands: [{ type: "save_catalog_entry", entry: copy.entry }, assign(copy.id)],
  } as unknown as Command;
  return { command, materialId: copy.id, copied: true };
}

/** Library scopes a body can name. `community` is a proposal for the open library: the host decides whether it is accepted. */
export type LibraryMaterialScope = "personal" | "firm" | "community";

/** The licence the open community library takes. */
export const COMMUNITY_MATERIAL_LICENSE = "Apache-2.0";

/**
 * The save body for a material library (`POST /api/library/materials`, the
 * hosted store's and the dev server's) from a material definition and its
 * provenance. Carries the definition, credit and licence; never a model or
 * project id. A `community` body is a proposal: it needs an author, is
 * Apache-2.0, and leaves out where the material was copied from.
 * Throws an Error with plain words when a community proposal lacks either.
 */
export function libraryMaterialBody(
  def: MaterialDef,
  opts: { readonly scope: LibraryMaterialScope; readonly provenance?: ProjectAssetProvenance | null; readonly author?: string; readonly license?: string; readonly tags?: readonly string[] },
): Readonly<Record<string, unknown>> {
  const author = (opts.author ?? opts.provenance?.author ?? "").trim();
  const license = (opts.license ?? opts.provenance?.license ?? "").trim();
  if (opts.scope === "community") {
    if (!author) throw new Error(`${def.name}: a community library proposal names its author (the credit line)`);
    if (license !== COMMUNITY_MATERIAL_LICENSE) throw new Error(`${def.name}: the community library takes ${COMMUNITY_MATERIAL_LICENSE} definitions; give license "${COMMUNITY_MATERIAL_LICENSE}" to propose it`);
  }
  const metadata: Record<string, unknown> = {};
  for (const key of COPIED_FIELDS) {
    if (key === "category" || key === "roughness" || key === "metalness" || key === "pattern") continue;
    const value = (def as unknown as Raw)[key];
    if (value !== undefined) metadata[key] = value;
  }
  if (def.textures) {
    const kept: Record<string, unknown> = {};
    for (const key of TEXTURE_FIELDS) if (def.textures[key] !== undefined) kept[key] = def.textures[key];
    if (Object.keys(kept).length > 0) metadata.textures = kept;
  }
  const source = opts.scope !== "community" ? opts.provenance?.source : undefined;
  if (source) metadata.copiedFrom = { ...source };
  const material = {
    id: def.id,
    name: def.name,
    color: def.color,
    ...(def.category !== undefined ? { category: def.category } : {}),
    ...(def.pattern !== undefined ? { pattern: def.pattern } : {}),
    ...(def.roughness !== undefined ? { roughness: def.roughness } : {}),
    ...(def.metalness !== undefined ? { metalness: def.metalness } : {}),
    ...metadata,
  };
  return {
    scope: opts.scope,
    name: def.name,
    color: def.color,
    baseColor: def.color,
    ...(def.category !== undefined ? { category: def.category } : {}),
    ...(def.pattern !== undefined ? { pattern: def.pattern } : {}),
    ...(def.roughness !== undefined ? { roughness: def.roughness } : {}),
    ...(def.metalness !== undefined ? { metalness: def.metalness } : {}),
    ...(opts.tags && opts.tags.length > 0 ? { tags: [...opts.tags] } : {}),
    ...(license ? { license } : {}),
    ...(author ? { author } : {}),
    metadata,
    // The dev server's library reads the definition from here; the hosted store reads the fields above.
    material,
  };
}
