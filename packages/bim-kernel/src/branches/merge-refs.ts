/**
 * A merge never leaves a record pointing at one the merge removes (#1402).
 *
 * Each side of a merge is valid on its own: the kernel refuses deleting a
 * level, host or system that something still stands on. A merge writes
 * records directly, so it must check the same thing across the two sides:
 *
 * - the incoming side removes a record that the receiving side's new or
 *   changed records still use (a branch deletes "Level 6" while the target
 *   drew walls on it): the removal conflicts, keyed on the removed record;
 * - the incoming side brings a record that uses one the receiving side
 *   removed since the base: that record conflicts.
 *
 * Shared by merges into Main, rebases and branch-to-branch merges (the same
 * three-way merge). Reads only the records either side changed and what
 * they reference; never a model scan.
 */
import { linksOf } from "../routing/geometry";
import type { PortRef } from "../routing/types";
import type { BimElement, ElementId } from "../types";
import { mergeReferencedIds } from "./merge-deps";
import type { ElementAt, MergeConflict, MergeSideNames, MergeWrite } from "./merge-types";

/** Ids a conflict names in its words before "and N more". */
const NAMED_IN_WORDS = 8;

/** Every linked peer must survive a merge, even when the joint itself
 * is unchanged and the two records can be approved independently. */
export function requiredMergeIds(el: BimElement): ElementId[] {
  const refs = mergeReferencedIds(el);
  const links = linksOf(el);
  if (links.length === 0) return refs;
  const ids = new Set(refs);
  for (const [, peer] of links) if (peer?.elementId) ids.add(peer.elementId);
  return [...ids];
}

function live(el: BimElement | null | undefined): el is BimElement {
  return el !== null && el !== undefined && !("deleted" in el && el.deleted === true);
}

function textField(el: BimElement | null, key: "mark" | "name" | "label"): string | null {
  if (el === null || !(key in el)) return null;
  const value: unknown = Reflect.get(el, key);
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** What people call an element in a conflict: its mark, name or label, else its kind and id. */
export function mergeElementName(el: BimElement | null, id: ElementId): string {
  const named = textField(el, "mark") ?? textField(el, "name") ?? textField(el, "label");
  if (named) return named;
  return el ? `${el.kind.replace(/_/g, " ")} ${id}` : id;
}

function listed(ids: readonly ElementId[]): string {
  const shown = ids.slice(0, NAMED_IN_WORDS).join(", ");
  return ids.length > NAMED_IN_WORDS ? `${shown}, … and ${ids.length - NAMED_IN_WORDS} more` : shown;
}

export interface ReferenceCheckInput {
  readonly base: ElementAt;
  /** The receiving side now ("ours": Main, the branch being rebased onto, or the merge target). */
  readonly ours: ElementAt;
  /** Records the receiving side changed since the base. */
  readonly changedOnOurs: Iterable<ElementId>;
  /** What the merge would write. */
  readonly writes: readonly MergeWrite[];
  /** Ids that already conflict: not reported twice. */
  readonly alreadyConflicting?: ReadonlySet<ElementId>;
  /** A branch-to-branch merge's two sides, named in the words. Absent: "the receiving side". */
  readonly sides?: MergeSideNames;
}

export interface ReferenceCheck {
  readonly conflicts: readonly MergeConflict[];
  /** Writes that must not land (the removal or the record that would dangle). */
  readonly blocked: ReadonlySet<ElementId>;
}

/** Keeping one existing endpoint can leave both records present but only one
 * pointing at the other. Check the resolved projection before promising a
 * clean preview. Check old links too, for one-sided cuts and socket moves. */
export function resolvedJointConflicts(ours: ElementAt, writes: readonly MergeWrite[]): ReferenceCheck {
  const proposed = new Map(writes.map(w => [w.elementId, w.record]));
  const links = (el: BimElement | null) => new Map(live(el) ? linksOf(el) : []);
  const cache = new Map<ElementId, Map<string, PortRef>>();
  const after = (id: ElementId) => {
    let ports = cache.get(id);
    if (!ports) {
      ports = links(proposed.has(id) ? proposed.get(id) ?? null : ours(id));
      cache.set(id, ports);
    }
    return ports;
  };
  const pointsBack = (peer: PortRef, id: ElementId, port: string) => {
    const back = after(peer.elementId).get(peer.port);
    return back?.elementId === id && back.port === port;
  };
  const conflicts: MergeConflict[] = [];
  const blocked = new Set<ElementId>();
  for (const { elementId: id } of writes) {
    const now = after(id);
    const mismatched = new Set<ElementId>();
    for (const [port, peer] of now) {
      if (!pointsBack(peer, id, port)) mismatched.add(peer.elementId);
    }
    for (const [port, peer] of links(ours(id))) {
      const next = now.get(port);
      if (next?.elementId === peer.elementId && next.port === peer.port) continue;
      if (pointsBack(peer, id, port)) mismatched.add(peer.elementId);
    }
    if (!mismatched.size) continue;
    blocked.add(id);
    conflicts.push({
      elementId: id, kind: "connection", dependentIds: [...mismatched],
      words: `The choices leave a one-sided connection between ${id} and ${listed([...mismatched])}. Keep both ends together or bring both changes along, then preview again.`,
    });
  }
  return { conflicts, blocked };
}

/** The dangling references a merge would leave, as conflicts, and the writes they block. */
export function danglingReferenceConflicts(input: ReferenceCheckInput): ReferenceCheck {
  const written = new Map<ElementId, BimElement | null>();
  for (const w of input.writes) written.set(w.elementId, w.record);
  const skip = input.alreadyConflicting ?? new Set<ElementId>();
  // Removed by this merge: live on ours, gone in the write.
  const removing = new Set<ElementId>();
  for (const [id, record] of written) if (!live(record) && live(input.ours(id))) removing.add(id);
  // Removed on ours since the base.
  const goneOnOurs = new Set<ElementId>();
  const oursChanged = [...input.changedOnOurs];
  for (const id of oursChanged) if (!live(input.ours(id)) && live(input.base(id))) goneOnOurs.add(id);
  if (removing.size === 0 && goneOnOurs.size === 0) return { conflicts: [], blocked: new Set() };

  const usersOf = new Map<ElementId, ElementId[]>();
  const use = (on: ElementId, by: ElementId) => {
    const list = usersOf.get(on);
    if (!list) usersOf.set(on, [by]);
    else list.push(by); // One visit per kept record and each reference is unique.
  };
  const strandedWrites = new Map<ElementId, ElementId[]>();
  // Records ours keeps after the merge: its own changes the merge doesn't overwrite, and live writes.
  for (const id of new Set(oursChanged)) {
    if (written.has(id)) continue;
    const kept = input.ours(id);
    if (!live(kept)) continue;
    for (const ref of requiredMergeIds(kept)) if (removing.has(ref)) use(ref, id);
  }
  for (const [id, record] of written) {
    if (!live(record)) continue;
    for (const ref of requiredMergeIds(record)) {
      if (removing.has(ref)) use(ref, id);
      else if (goneOnOurs.has(ref) && !live(written.get(ref) ?? null)) {
        const list = strandedWrites.get(id) ?? [];
        list.push(ref);
        strandedWrites.set(id, list);
      }
    }
  }
  const conflicts: MergeConflict[] = [];
  const blocked = new Set<ElementId>();
  const receiving = input.sides ? input.sides.receiving : "the receiving side";
  const since = input.sides ? "since the merge base" : "since the base";
  const again = input.sides ? "then preview the merge again" : "then merge again";
  for (const [removed, users] of usersOf) {
    if (skip.has(removed)) continue;
    const name = mergeElementName(input.ours(removed) ?? input.base(removed), removed);
    conflicts.push({
      elementId: removed,
      kind: "deleted_on_branch",
      words: `This merge removes ${name}, but ${users.length} element${users.length === 1 ? "" : "s"} kept on ${receiving} still ${users.length === 1 ? "uses" : "use"} it (${listed(users)}). Keep ${name} (resolve ${removed} with "ours"), or move or remove ${users.length === 1 ? "that element" : "those elements"} first, ${again}.`,
      dependentIds: users,
    });
    blocked.add(removed);
  }
  for (const [id, refs] of strandedWrites) {
    if (skip.has(id) || blocked.has(id)) continue;
    const record = written.get(id) ?? null;
    const name = mergeElementName(record, id);
    const gone = refs.map((r) => mergeElementName(input.base(r), r));
    conflicts.push({
      elementId: id,
      kind: "deleted_on_main",
      words: `${name} uses ${gone.join(", ")}, which ${receiving} removed ${since}. Drop ${name} (resolve ${id} with "ours"), give it a value that uses what is still there ("custom"), or put ${gone.join(", ")} back, ${again}.`,
      dependentIds: refs,
    });
    blocked.add(id);
  }
  return { conflicts, blocked };
}
