import { canonicalJson } from "../canonical";
import { MATERIAL_BOTTOM_ID_KEY, MATERIAL_EXTERIOR_ID_KEY, MATERIAL_ID_KEY, MATERIAL_INTERIOR_ID_KEY, MATERIAL_LAYER_SET_KEY, MATERIAL_TOP_ID_KEY } from "../materials/contract";
import { PROJECT_LAYER_SET_ENTRY_TYPE, PROJECT_LAYER_SET_ID_PREFIX, PROJECT_MATERIAL_ENTRY_TYPE, PROJECT_MATERIAL_ID_PREFIX, projectLayerSetEntrySchema, projectMaterialEntrySchema } from "../materials/project";
import type { PartTypeDefinition } from "../parts";
import { elementValues } from "../store";
import type { BimElement } from "../types";
import type { CatalogEntryTypeRow, CatalogEntryUse } from "./entry-point";
import { catalogKey } from "./key";

/**
 * Catalog rows for a model's own materials and layer sets
 * (`materials/project.ts`). What names one: an element's or a type's
 * material values, a part type's body materials, and (for a material) the
 * layers of a project layer set. Deleting one that is named is refused with
 * what names it; saving one under a new id (`replaces`) renames every use in
 * the same edit, so no reference is left pointing at nothing.
 */

/** Value keys naming a material (`material.id`, the per-face keys and the older `material_id`). */
const MATERIAL_VALUE_KEYS: readonly string[] = [MATERIAL_ID_KEY, "material_id", MATERIAL_EXTERIOR_ID_KEY, MATERIAL_INTERIOR_ID_KEY, MATERIAL_TOP_ID_KEY, MATERIAL_BOTTOM_ID_KEY];
const LAYER_SET_VALUE_KEYS: readonly string[] = [MATERIAL_LAYER_SET_KEY];

type Values = Readonly<Record<string, unknown>>;
type Rename = { readonly element: BimElement; readonly authored?: { readonly field: string; readonly value: string } } | null;

const isRecord = (v: unknown): v is Values => typeof v === "object" && v !== null && !Array.isArray(v);
const names = (ref: unknown, key: string): ref is string => typeof ref === "string" && catalogKey(ref) === key;

function valuesOf(el: BimElement): Values | undefined {
  const v = (el as { readonly values?: unknown }).values;
  return isRecord(v) ? v : undefined;
}

function useName(el: BimElement): string {
  if (el.kind === "part_type") return `${el.definition.familyName} ${el.definition.typeName}`.trim() || el.id;
  if (el.kind === "element_type") return el.name || el.id;
  if (el.kind === "service_catalog") {
    const entry: object = el.entry;
    const id = "id" in entry && typeof entry.id === "string" ? entry.id : el.id;
    return `layer set ${id}`;
  }
  const mark = (el as { readonly mark?: unknown }).mark;
  return typeof mark === "string" && mark.length > 0 ? mark : el.id;
}

/** The keys of `values` among `keys` that name `key`. */
function namedKeys(values: Values | undefined, keys: readonly string[], key: string): string[] {
  if (!values) return [];
  return keys.filter((k) => names(values[k], key));
}

function bodyNames(def: PartTypeDefinition, key: string): boolean {
  if (def.geometry.some((g) => names(g.material, key))) return true;
  const features = def.model && "features" in def.model && Array.isArray(def.model.features) ? (def.model.features as readonly unknown[]) : [];
  return features.some((f) => isRecord(f) && names(f.material, key));
}

function partTypeNames(def: PartTypeDefinition, keys: readonly string[], key: string, body: boolean): boolean {
  return namedKeys(def.typeValues, keys, key).length > 0 || (body && bodyNames(def, key));
}

function layerSetEntryNames(el: BimElement, key: string): boolean {
  if (el.kind !== "service_catalog") return false;
  const entry: object = el.entry;
  if (!("type" in entry) || entry.type !== PROJECT_LAYER_SET_ENTRY_TYPE || !("layers" in entry) || !Array.isArray(entry.layers)) return false;
  return (entry.layers as readonly unknown[]).some((l) => isRecord(l) && names(l.materialId, key));
}

function finder(keys: readonly string[], body: boolean) {
  return (elements: Readonly<Record<string, BimElement>>, key: string): CatalogEntryUse[] => {
    const out: CatalogEntryUse[] = [];
    for (const el of elementValues(elements)) {
      const used =
        namedKeys(valuesOf(el), keys, key).length > 0 ||
        (el.kind === "part_type" && partTypeNames(el.definition, keys, key, body)) ||
        (body && layerSetEntryNames(el, key));
      if (used) out.push({ id: el.id, name: useName(el) });
    }
    return out;
  };
}

function renamedValues<V extends Values>(values: V, keys: readonly string[], key: string, name: string): V {
  const out: Record<string, unknown> = { ...values };
  for (const k of namedKeys(values, keys, key)) out[k] = name;
  return out as V;
}

function renamedDefinition(def: PartTypeDefinition, keys: readonly string[], key: string, name: string, body: boolean): PartTypeDefinition {
  let next: PartTypeDefinition = namedKeys(def.typeValues, keys, key).length > 0 ? { ...def, typeValues: renamedValues(def.typeValues, keys, key, name) } : def;
  if (!body) return next;
  if (next.geometry.some((g) => names(g.material, key))) next = { ...next, geometry: next.geometry.map((g) => (names(g.material, key) ? { ...g, material: name } : g)) };
  const model = next.model;
  if (model && "features" in model && Array.isArray(model.features) && (model.features as readonly unknown[]).some((f) => isRecord(f) && names(f.material, key))) {
    const features = (model.features as readonly unknown[]).map((f) => (isRecord(f) && names(f.material, key) ? { ...f, material: name } : f));
    next = { ...next, model: { ...model, features } as typeof model };
  }
  return next;
}

/** `key` is the old name's catalog key; `name` the new id. */
function renamer(keys: readonly string[], body: boolean) {
  return (el: BimElement, name: string, key: string): Rename => {
    if (el.kind === "part_type") {
      const definition = renamedDefinition(el.definition, keys, key, name, body);
      return definition === el.definition ? null : { element: { ...el, definition } };
    }
    if (body && el.kind === "service_catalog" && layerSetEntryNames(el, key)) {
      const entry = el.entry as unknown as Values & { readonly layers: readonly unknown[] };
      const next = { ...entry, layers: entry.layers.map((l) => (isRecord(l) && names(l.materialId, key) ? { ...l, materialId: name } : l)) };
      return { element: { ...el, entry: next as unknown as typeof el.entry }, authored: { field: "catalog", value: canonicalJson(next) } };
    }
    const values = valuesOf(el);
    const hit = namedKeys(values, keys, key);
    if (!values || hit.length === 0) return null;
    const element = { ...el, values: renamedValues(values, keys, key, name) } as BimElement;
    // A part's values are authored one by one (as `set_part_values` does), so a concurrent edit of another value merges.
    return el.kind === "part" && hit[0] !== undefined ? { element, authored: { field: `values.${hit[0]}`, value: name } } : { element };
  };
}

const idOf = (entry: object): string => ("id" in entry && typeof entry.id === "string" ? entry.id : "");
const nameAndId = (entry: object): string => {
  const name = "name" in entry && typeof entry.name === "string" ? entry.name : "";
  const id = idOf(entry);
  return name && name !== id ? `${id} — ${name}` : id;
};

function references(plural: string, keys: readonly string[], body: boolean): NonNullable<CatalogEntryTypeRow["references"]> {
  const rename = renamer(keys, body);
  return {
    plural,
    find: finder(keys, body),
    // The old name's key comes from the save that renames (`replaces`); without it nothing is renamed.
    rename: (el, name, fromKey) => (fromKey ? rename(el, name, fromKey) : null),
  };
}

export const MATERIAL_CATALOG_ROWS: readonly CatalogEntryTypeRow[] = [
  {
    type: PROJECT_MATERIAL_ENTRY_TYPE,
    idPrefix: PROJECT_MATERIAL_ID_PREFIX,
    label: "Project material",
    schema: projectMaterialEntrySchema,
    nameOf: idOf,
    summary: nameAndId,
    references: references("elements, types, part bodies and layer sets", MATERIAL_VALUE_KEYS, true),
  },
  {
    type: PROJECT_LAYER_SET_ENTRY_TYPE,
    idPrefix: PROJECT_LAYER_SET_ID_PREFIX,
    label: "Project layer set",
    schema: projectLayerSetEntrySchema,
    nameOf: idOf,
    summary: nameAndId,
    references: references("elements and types", LAYER_SET_VALUE_KEYS, false),
  },
];
