import { canonicalJson, sha256HexOf, type LinkedReferenceModel } from "@permitzip/bim-kernel";
import type { Aabb } from "@permitzip/bim-lint";

/** Trusted host evidence only. A world-mm outer bound can exclude, never witness a contact.
 * Every known attachment must have a row, including an unloaded one with no bound. */
export interface MoveLink { id: string; emptySource?: true; revision?: string; geometryKey?: string; bound?: Aabb }
/** Use the full host-frame inventory, not the categories eligible for snapping.
 * A file generation belongs in revision even when its bytes match a previous one.
 * Only an authoritative reader may attest that no bodies were omitted.
 * A source with no elements is unloaded unless the reader marks it `verifiedEmpty`:
 * an attested inventory does not turn an unread file into an empty one. */
export function linkedMoveBounds(
  sources: readonly (Pick<LinkedReferenceModel, "modelId" | "elements" | "version"> & {
    readonly revision?: string;
    /** The reader read this source and it has no bodies. Without it, no elements means not loaded. */
    readonly verifiedEmpty?: true;
  })[],
  complete = false,
): MoveLink[] {
  const rows: MoveLink[] = [];
  for (const source of sources) for (const item of source.elements) {
    const b = item.box;
    const row = { id: source.modelId + "/" + item.globalId, revision: source.revision ?? source.version };
    rows.push(Array.isArray(b) && b.length === 6 && b.every(Number.isFinite)
      ? { ...row, bound: { min: { x: b[0], y: b[1], z: b[2] }, max: { x: b[3], y: b[4], z: b[5] } } }
      : row);
  }
  if (complete) {
    for (const s of sources) if (!s.elements.length) {
      // A verified empty source contributes provenance, but no obstacle. An
      // unloaded one is an unknown row with no bound, so it can never read Clear.
      rows.push(s.verifiedEmpty
        ? { id: s.modelId, revision: s.revision ?? s.version, emptySource: true }
        : { id: s.modelId + "/$unloaded", revision: s.revision ?? s.version });
    }
  } else {
    // Empty indexes (unloaded/unreadable) have no object row to carry their
    // generation. Do not let two different unknown states share one basis.
    const empty = sources.filter(s => s.elements.length === 0).map(s => [s.modelId, s.revision ?? s.version ?? null]);
    rows.push({ id: "$linked-inventory", ...(empty.length ? { revision: sha256HexOf(canonicalJson(empty)) } : {}) });
  }
  return rows;
}
