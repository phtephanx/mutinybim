import { elementEntries, importSourceOf, type BimElement, type ModelState } from "@permitzip/bim-kernel";

/**
 * Linked elements the open model already has its own element for. A
 * conversion ("Propose changes") lands each linked element as an element of
 * ours that remembers where it came from: `provenance.ifcGlobalId` with
 * `provenance.source`, the linked model version it was read from. While that
 * element is in the model and has a body to draw, the linked model's copy is
 * drawn under it, so the viewer hides the copy: nothing shows twice.
 *
 * Showing something twice is a smaller mistake than something vanishing, so
 * when in doubt the linked copy stays:
 *
 * - An element with no body (a footing with no thickness, a wall a window
 *   fills, a room) hides nothing. Whether a view, level, phase or work group
 *   shows the element doesn't count: those filters act on the element, and
 *   the linked copy staying hidden keeps them from bringing back doubles.
 * - A copy is hidden only in the link the element came from. An old import
 *   without a reference id needs a unique link listing the source version.
 *   A GlobalId alone is insufficient when another copy is unloaded.
 *
 * Only what is in the model now counts: delete the converted element and the
 * linked one shows again; undo, and it hides again.
 */

/** Per linked version (`provenance.source`), the GlobalIds converted from it. */
type ByReference = ReadonlyMap<string | null, ReadonlySet<string>>;
export type ReplacedBySource = ReadonlyMap<string, ByReference>;

export const NO_REPLACED: ReplacedBySource = new Map();

/** The converted elements of `model` that have a body (`hasBody`), by the linked version they came from. */
export function replacedGlobalIds(model: ModelState, hasBody: (el: BimElement) => boolean): ReplacedBySource {
  const out = new Map<string, Map<string | null, Set<string>>>();
  for (const [, el] of elementEntries(model.elements)) {
    const tie = importSourceOf(el);
    if (!tie || !hasBody(el)) continue;
    let refs = out.get(tie.source);
    if (!refs) out.set(tie.source, (refs = new Map<string | null, Set<string>>()));
    let ids = refs.get(tie.referenceId);
    if (!ids) refs.set(tie.referenceId, (ids = new Set()));
    ids.add(tie.globalId);
    // Only parts actually consumed by this conversion. Inferring parts from
    // the current link would hide independently modeled or newly added parts.
    for (const part of tie.partGlobalIds) ids.add(part);
  }
  return out;
}

/** The linked versions the open model has converted elements from (with or without a body), for words beside a link. */
export function convertedSources(model: ModelState): ReadonlySet<string> {
  const out = new Set<string>();
  for (const [, el] of elementEntries(model.elements)) {
    const tie = importSourceOf(el);
    if (tie) out.add(tie.source);
  }
  return out;
}

export function sameReplaced(a: ReplacedBySource, b: ReplacedBySource): boolean {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const [source, refs] of a) {
    const other = b.get(source);
    if (!other || other.size !== refs.size) return false;
    for (const [ref, ids] of refs) {
      const found = other.get(ref);
      if (!found || found.size !== ids.size) return false;
      for (const id of ids) if (!found.has(id)) return false;
    }
  }
  return true;
}

/** What one linked model offers for matching: its versions (absent: it doesn't say) and a GlobalId lookup. */
export interface ReplacedTarget<K> {
  readonly key: K;
  readonly referenceId: string;
  readonly versionIds?: readonly string[];
  lookup(globalIds: string[]): Promise<ReadonlyMap<string, number>>;
}

/** Resolve the link before looking up individual GlobalIds. Never infer its identity from the visible subset. */
export async function replacedItems<K>(wanted: ReplacedBySource, targets: readonly ReplacedTarget<K>[]): Promise<Map<K, number[]>> {
  const out = new Map<K, number[]>();
  if (wanted.size === 0) return out;
  const byVersion = new Map<string, ReplacedTarget<K> | null>();
  const byReference = new Map<string, ReplacedTarget<K>>();
  for (const t of targets) {
    byReference.set(t.referenceId, t);
    for (const v of t.versionIds ?? []) byVersion.set(v, byVersion.has(v) ? null : t);
  }
  const asked = new Map<ReplacedTarget<K>, Set<string>>();
  for (const [source, refs] of wanted) {
    for (const [ref, ids] of refs) {
      const t = ref === null ? byVersion.get(source) : byReference.get(ref);
      if (!t || (t.versionIds && !t.versionIds.includes(source))) continue;
      let set = asked.get(t);
      if (!set) asked.set(t, (set = new Set()));
      for (const id of ids) set.add(id);
    }
  }
  for (const [t, ids] of asked) {
    const found = await t.lookup([...ids]);
    if (found.size) out.set(t.key, [...new Set(found.values())]);
  }
  return out;
}
