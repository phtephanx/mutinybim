import { detailAssemblyDefProblems, detailDrawingDigest, type DetailAssemblyDef, type DetailLocalState, type DetailSource } from "@permitzip/bim-kernel";
import { contentHashOf } from "./hash";
import { makeItem } from "./schema";
import type { DetailAssemblyItem } from "./items/sheet-items";
import type { DetailLibraryLayer } from "./detail-assembly-library";
import type { LibraryScope } from "./provider";

/**
 * Revisions of reusable details, and where a placed copy stands against them.
 *
 * The library's own revision and content hash are the only version facts
 * used; a library item carries no author, approval or review status, so none
 * is shown or implied. A newer revision is offered, never applied: placed
 * copies change only when a person chooses to update one.
 */

/** The content hash of a detail item, from the stored one or computed from its content. */
export function detailItemHash(item: DetailAssemblyItem): string {
  return item.contentHash ?? contentHashOf(makeItem("detail_assembly", item));
}

/** The record a placed copy keeps of the item it was made from. */
export function detailSourceOf(item: DetailAssemblyItem, scope: Pick<LibraryScope, "id" | "name">, drawing: DetailAssemblyDef): DetailSource {
  return {
    itemId: item.id,
    scope: scope.id,
    scopeName: scope.name,
    revision: item.revision,
    contentHash: detailItemHash(item),
    placedDigest: detailDrawingDigest(drawing),
  };
}

/**
 * The body to publish as the next revision of `existing`: the same id and
 * name unless changed, a new drawing. The library assigns the revision number
 * and hash; publishing from `existing.revision` fails with a conflict when
 * anyone published since.
 */
export function reviseDetailItem(existing: DetailAssemblyItem, definition: DetailAssemblyDef, changes: { readonly description?: string } = {}): DetailAssemblyItem {
  const drawing: DetailAssemblyDef = { ...definition, id: existing.id, name: existing.name, discipline: existing.discipline ?? definition.discipline, category: existing.category ?? definition.category };
  const problems = detailAssemblyDefProblems(drawing);
  if (problems.length > 0) throw new Error(`The detail drawing is not valid: ${problems[0]}`);
  // The next revision owns its edited drawing. Retaining a pack reference
  // would cause readers to place the old registered assembly instead.
  const { contentHash: _stale, assemblyId: _registered, ...rest } = existing;
  return { ...rest, ...(changes.description !== undefined ? { description: changes.description } : {}), definition: { ...drawing } };
}

/** What the library says about the item a placed copy came from. */
export type DetailSourceLookup =
  | { readonly found: true; readonly item: DetailAssemblyItem; readonly scope: LibraryScope }
  /** Every scope that could be read was read, and none holds the item. */
  | { readonly found: false; readonly reason: "missing" }
  /** The library could not be read (no connection, or the scope it lives in is not reachable now). */
  | { readonly found: false; readonly reason: "unreadable" };

/**
 * An item id can recur in another project. Only its original scope identifies the source.
 * `readable` says whether the library could be read in full; when it could not,
 * an item that is not found is "unreadable" (unknown), not "missing" (gone).
 */
export function lookupDetailSource(layers: readonly DetailLibraryLayer[], source: Pick<DetailSource, "itemId" | "scope">, readable: boolean): DetailSourceLookup {
  const layer = layers.find((l) => l.scope.id === source.scope);
  const item = layer?.items.find((i) => i.id === source.itemId);
  if (layer && item) return { found: true, item, scope: layer.scope };
  return { found: false, reason: readable && layer ? "missing" : "unreadable" };
}

export type DetailUpdateState =
  /** The placed copy was made from the library's current revision. */
  | { readonly kind: "current" }
  /** The library has a newer revision. `locallyModified`: the placed copy was changed after it was placed. */
  | { readonly kind: "newer"; readonly latest: { readonly revision: number; readonly contentHash: string }; readonly locallyModified: boolean }
  /** The library's revision is older than the one placed (the library was restored) or the same number holds other content. It is shown, not offered. */
  | { readonly kind: "differs"; readonly latest: { readonly revision: number; readonly contentHash: string } }
  /** The item is no longer in the library. The placed copy is untouched and keeps its drawing. */
  | { readonly kind: "source_missing" }
  /** The library could not be read right now. Nothing is known. */
  | { readonly kind: "unavailable" };

/** Where one placed detail stands against the library. Pure: it reads, never changes, either side. */
export function detailUpdateState(source: DetailSource, lookup: DetailSourceLookup, local: DetailLocalState): DetailUpdateState {
  if (!lookup.found) return lookup.reason === "missing" ? { kind: "source_missing" } : { kind: "unavailable" };
  const latest = { revision: lookup.item.revision, contentHash: detailItemHash(lookup.item) };
  // The same drawing under a higher revision number (republished unchanged) is not an update.
  if (latest.revision >= source.revision && latest.contentHash === source.contentHash) return { kind: "current" };
  if (latest.revision > source.revision) return { kind: "newer", latest, locallyModified: local.state === "modified" };
  return { kind: "differs", latest };
}
