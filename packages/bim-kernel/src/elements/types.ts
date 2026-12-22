import { canonicalJson } from "../canonical";
import { readonlyElementValues, elementsOfKind, recordSlots } from "../store";
import type { BimElement, ElementTypeElement, ParamValue, PartInstance } from "../types";
import { isCoreElement, isValuedElement } from "./feature";

/**
 * Type values under instance values (KERNEL-FOUNDATION §3.1 TypeDef): an
 * element reads a value from itself first, then from the type it names —
 * an `element_type` (a section, a wall type) for the building and structure
 * kinds, a `part_type`'s type values for parts.
 */
type Elements = Readonly<Record<string, BimElement>>;

/** The `element_type` an element names, or null (no type, a part type, a deleted one). */
export function elementTypeOf(elements: Elements, el: BimElement): ElementTypeElement | null {
  if (!isCoreElement(el) || el.typeId === undefined) return null;
  const type = elements[el.typeId];
  return type?.kind === "element_type" ? type : null;
}

/** A value by parameter key: the element's own, else its type's. */
export function elementTypeValue(elements: Elements, el: BimElement, key: string): ParamValue | undefined {
  if (el.kind === "part") {
    const own = el.values[key];
    if (own !== undefined) return own;
    const type = elements[el.typeId];
    return type?.kind === "part_type" ? type.definition.typeValues[key] : undefined;
  }
  if (isValuedElement(el)) return el.values?.[key];
  if (!isCoreElement(el)) return undefined;
  const own = el.values?.[key];
  if (own !== undefined) return own;
  if (el.typeId === undefined) return undefined;
  const type = elements[el.typeId];
  if (type?.kind === "element_type") return type.values?.[key];
  return type?.kind === "part_type" ? type.definition.typeValues[key] : undefined;
}

/** Where one parameter's value comes from: the element's own (an override of its type), its type, or nowhere. */
export interface ElementValueSource {
  /** The value in force (`elementTypeValue`). */
  readonly value: ParamValue | undefined;
  readonly from: "instance" | "type" | null;
  /** The type's value under it, whether or not the element overrides it. */
  readonly typeValue: ParamValue | undefined;
  /** The element's own value is set and is not the type's: it differs from its type. */
  readonly overridesType: boolean;
}

/** The type's own value for a key (an `element_type`'s values, a part type's type values). */
function typeValueOf(elements: Elements, el: BimElement): (key: string) => ParamValue | undefined {
  const typeId = el.kind === "part" ? el.typeId : isCoreElement(el) ? el.typeId : undefined;
  const type = typeId === undefined ? undefined : elements[typeId];
  if (type?.kind === "element_type") return (key) => type.values?.[key];
  if (type?.kind === "part_type") return (key) => type.definition.typeValues[key];
  return () => undefined;
}

/** Any parameter, any kind: the element's own value overrides its type's; clearing the own value puts the type's back. */
export function elementValueSource(elements: Elements, el: BimElement, key: string): ElementValueSource {
  const own = el.kind === "part" ? el.values[key] : isValuedElement(el) || isCoreElement(el) ? el.values?.[key] : undefined;
  // A zone, space or system has no type: its own value is all there is.
  const typeValue = isValuedElement(el) ? undefined : typeValueOf(elements, el)(key);
  if (own !== undefined) return { value: own, from: "instance", typeValue, overridesType: typeValue === undefined || JSON.stringify(own) !== JSON.stringify(typeValue) };
  return { value: typeValue, from: typeValue === undefined ? null : "type", typeValue, overridesType: false };
}

// A schedule or takeoff can ask for every type in one revision. Share the
// reverse lookup across those reads, but never retain a mutable draft.
const byType = new WeakMap<Elements, Map<string, BimElement[]>>();

/** The elements that name a type (what editing it reaches), in model order. */
export function instancesOfType(elements: Elements, typeId: string): BimElement[] {
  let index = byType.get(elements);
  if (!index) {
    if (!recordSlots(elements)) return readonlyElementValues(elements).filter((el) => isCoreElement(el) && el.typeId === typeId);
    index = new Map();
    for (const el of readonlyElementValues(elements)) {
      if (!isCoreElement(el) || el.typeId === undefined) continue;
      const rows = index.get(el.typeId);
      if (rows) rows.push(el);
      else index.set(el.typeId, [el]);
    }
    byType.set(elements, index);
  }
  return index.get(typeId)?.slice() ?? [];
}

/** Existing parts reached through an edited or removed shared type. Scan the
 * part index once per batch, and only if an existing definition changed. */
export function instancesOfChangedPartTypes(before: Elements, after: Elements, ids: readonly string[]): PartInstance[] {
  const changed = new Set<string>();
  for (const id of ids) {
    const was = before[id];
    if (was?.kind !== "part_type") continue;
    const now = after[id];
    if (now?.kind === "part_type" && (now.definition === was.definition || canonicalJson(now.definition) === canonicalJson(was.definition))) continue;
    changed.add(id);
  }
  return changed.size === 0 ? [] : elementsOfKind(before, "part").filter((part) => changed.has(part.typeId));
}

/** At most this many placed elements count as reached by the types in one set of ids (`withTypeInstances`). */
export const TYPE_INSTANCE_REACH_LIMIT = 5_000;

/** What `withTypeInstances` gives: the ids with the instances added, and how many it added and left out. */
export interface TypeInstanceReach {
  /** The ids given, then the instances added (sorted by id). */
  readonly ids: readonly string[];
  /** Instances added: live elements that name a type among the ids and are not among them. */
  readonly added: number;
  /** Instances past the limit, left out (0 when every one fits). */
  readonly omitted: number;
}

/**
 * `ids` plus every live element that names a `part_type` or `element_type`
 * among them. A type has no body of its own: an edit to it reshapes its
 * placed parts (or its walls, beams, columns...), so a check scoped to what
 * changed reads those. One pass over the model, only when a type is among
 * `ids`. Bounded: at most `limit` instances are added, lowest ids first; the
 * rest are counted in `omitted` so a caller can say the scope was cut short.
 */
export function withTypeInstances(elements: Elements, ids: readonly string[], limit = TYPE_INSTANCE_REACH_LIMIT): TypeInstanceReach {
  const types = new Set<string>();
  for (const id of ids) {
    const kind = elements[id]?.kind;
    if (kind === "part_type" || kind === "element_type") types.add(id);
  }
  if (types.size === 0) return { ids, added: 0, omitted: 0 };
  const given = new Set(ids);
  const found: string[] = [];
  for (const el of Object.values(elements)) {
    const typeId = el.kind === "part" ? el.typeId : isCoreElement(el) ? el.typeId : undefined;
    if (typeId === undefined || !types.has(typeId) || given.has(el.id)) continue;
    if ("deleted" in el && el.deleted === true) continue;
    found.push(el.id);
  }
  if (found.length === 0) return { ids, added: 0, omitted: 0 };
  found.sort();
  const kept = found.slice(0, Math.max(0, limit));
  return { ids: [...ids, ...kept], added: kept.length, omitted: found.length - kept.length };
}
