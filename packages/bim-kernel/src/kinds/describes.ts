import { elementKindTable } from "../registry/element-kind-point";
import { recordsOfKinds } from "../store";
import type { BimElement } from "../types";

/**
 * Records about other elements (`ElementKindItem.describes`), found before one
 * of those elements goes. Hosted items (`hostId`) go with their host; these
 * may also stay and be given to something else, so every delete says which
 * they are.
 */

type Elements = Readonly<Record<string, BimElement>>;

/** Reverse the registered relationships once for a delete, including cascades through other records. */
export function descriptionIndex(elements: Elements): ReadonlyMap<string, readonly BimElement[]> {
  const table = elementKindTable();
  const kinds = table.kinds.filter((kind) => table.row(kind)?.describes !== undefined);
  const index = new Map<string, BimElement[]>();
  for (const el of recordsOfKinds(elements, kinds)) {
    for (const id of table.row(el.kind)?.describes?.(el) ?? []) {
      const rows = index.get(id);
      if (rows) rows.push(el);
      else index.set(id, [el]);
    }
  }
  return index;
}

/** Include each record just once even if several of its subjects go together. */
export function descriptionsOf(index: ReturnType<typeof descriptionIndex>, ids: ReadonlySet<string>, exclude: ReadonlySet<string>): readonly BimElement[] {
  const result = new Set<BimElement>();
  for (const id of ids) {
    for (const el of index.get(id) ?? []) if (!exclude.has(el.id)) result.add(el);
  }
  return [...result].sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** Records about the affected elements, excluding records already named in the request. */
export function recordsDescribing(elements: Elements, ids: ReadonlySet<string>, exclude = ids): readonly BimElement[] {
  return ids.size === 0 ? [] : descriptionsOf(descriptionIndex(elements), ids, exclude);
}

/** One record in words: what its kind is called and what its tag prints. */
export function describedRecordWords(el: BimElement): string {
  const row = elementKindTable().row(el.kind);
  return `${row ? row.label.toLowerCase() : el.kind.replace(/_/g, " ")} ${row?.tagText?.(el, {}) ?? el.id}`;
}

/** The first five by name, and that there are more. */
export function describedRecordList(records: readonly BimElement[]): string {
  return `${records.slice(0, 5).map(describedRecordWords).join(", ")}${records.length > 5 ? ", …" : ""}`;
}
