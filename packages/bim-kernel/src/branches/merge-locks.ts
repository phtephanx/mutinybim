/**
 * Locks on the receiving side of a merge. A merge lands its records through
 * the same commit path as every command (`landMergePart` → `finish`), which
 * refuses to change an element that is locked there: the element's own lock
 * (pinned as existing conditions, issued work) and the organization's locks
 * (a locked element, group or category). A preview that left them out would
 * read clean and then be refused at apply.
 *
 * `mergeTargetLocks` reads the same two rules over the same records the
 * landing writes, so the preview names every element the apply would refuse,
 * with who locked it and why, before anyone approves. It reads only the
 * written ids (and their organization): never a model scan.
 */
import { coreElementName, isCoreElement } from "../elements/feature";
import { lockStateWords, refusingElementLock } from "../elements/lock";
import { organizationLocksOn, organizationLockWords, stampNewElements } from "../organization/rules";
import type { BimElement, ElementId, ModelState } from "../types";
import type { MergeTargetLock, MergeWrite } from "./merge-types";

/** One element a merge would change that the receiving side holds locked, with the words a person acts on. */
export interface MergeLockHit {
  readonly elementId: ElementId;
  readonly lock: MergeTargetLock;
  /** Why the landing would be refused, and how to proceed. */
  readonly words: string;
}

function keepOurs(id: ElementId): string {
  return `or keep the target's copy (resolve ${id} with "ours")`;
}

/**
 * The elements `writes` would change on `target` that a lock there refuses,
 * in `writes` order, one entry per element (its own lock first, as `finish`
 * checks it). `writes` are what the landing writes: a record replaces the
 * target's, `null` removes it. New records are stamped with the target's
 * active group first, as the landing stamps them.
 */
export function mergeTargetLocks(target: ModelState, writes: readonly MergeWrite[]): MergeLockHit[] {
  if (writes.length === 0) return [];
  // The target after the landing, for the written ids only: reads fall through to the target's records.
  // Defined, not assigned: a frozen record map would refuse an assignment that shadows one of its ids.
  const working = Object.create(target.elements) as Record<string, BimElement>;
  const put = (id: ElementId, record: BimElement | undefined) => Object.defineProperty(working, id, { value: record, writable: true, enumerable: true, configurable: true });
  const touched: ElementId[] = [];
  for (const w of writes) {
    if (w.record === null) {
      if (!target.elements[w.elementId]) continue;
      // Removed: the landing deletes it from its working copy.
      put(w.elementId, undefined);
    } else put(w.elementId, w.record);
    touched.push(w.elementId);
  }
  stampNewElements(target, working, touched);
  const hits = new Map<ElementId, MergeLockHit>();
  for (const id of touched) {
    const before = target.elements[id];
    const lock = refusingElementLock(before, working[id]);
    if (!lock || !isCoreElement(before)) continue;
    const reason = lock.reason.trim();
    const name = coreElementName(before);
    hits.set(id, {
      elementId: id,
      lock: { kind: lock.state, ...(reason ? { reason } : {}), ...(lock.by ? { by: lock.by } : {}), ...(lock.at ? { at: lock.at } : {}) },
      words: `${name} is locked on the target as ${lockStateWords(lock.state)}${reason ? ` (${reason})` : ""}${lock.by ? `, by ${lock.by}` : ""}, so this merge can't change it. Unlock it on the target first (building.unlock on that branch, or Unpin in the editor), ${keepOurs(id)}.`,
    });
  }
  for (const org of organizationLocksOn(target, working, touched)) {
    if (hits.has(org.elementId)) continue;
    hits.set(org.elementId, {
      elementId: org.elementId,
      lock: { kind: org.reason, ...(org.reason === "element" ? {} : { name: org.label }) },
      words: `On the target: ${organizationLockWords(org)} Then merge again, ${keepOurs(org.elementId)}.`,
    });
  }
  return touched.flatMap((id) => hits.get(id) ?? []);
}
