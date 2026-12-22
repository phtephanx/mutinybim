// SPDX-License-Identifier: Apache-2.0
import { elementEntries, elementKeys, elementReader } from "./store";
import type { BimElement, ModelState } from "./types";

/** One model said as what differs from another, for a reader that already has the other one. */
export interface ModelChange {
  /** Everything about the model except its elements. */
  readonly state: Omit<ModelState, "elements">;
  /** Elements that are new or differ. */
  readonly elements: Readonly<Record<string, BimElement>>;
  readonly removed: readonly string[];
}

/**
 * What turns `before` into `after`. Elements are compared by identity, which
 * branches of one model share, so the cost is one look per element; an equal
 * copy counts as changed and is only said again. Null when the elements stand
 * in an order `applyModelChange` would not give back: then say `after` whole.
 */
export function modelChange(before: ModelState, after: ModelState): ModelChange | null {
  const elements: Record<string, BimElement> = Object.create(null) as Record<string, BimElement>;
  const removed: string[] = [];
  const { elements: _whole, ...state } = after;
  if (before.elements === after.elements) return { state, elements, removed };
  const order: string[] = [];
  const prior = elementReader(before.elements);
  for (const id of elementKeys(before.elements)) (Object.hasOwn(after.elements, id) ? order : removed).push(id);
  let at = 0;
  for (const [id, element] of elementEntries(after.elements)) {
    const known = Object.hasOwn(before.elements, id);
    if (known ? order[at++] !== id : at < order.length) return null;
    if (!known || prior(id) !== element) elements[id] = element;
  }
  return { state, elements, removed };
}

/** `after` again, sharing every unchanged element with `before`. */
export function applyModelChange(before: ModelState, change: ModelChange): ModelState {
  const gone = new Set(change.removed);
  const elements: Record<string, BimElement> = Object.create(null) as Record<string, BimElement>;
  for (const [id, element] of elementEntries(before.elements)) if (!gone.has(id)) elements[id] = element;
  Object.assign(elements, change.elements);
  return { ...change.state, elements };
}
