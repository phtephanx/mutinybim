import { Layered, ListDelta } from "../layered-map";
import { registerRevisionCarry } from "../revision-carry";
import { elementsOfKind } from "../store";
import type { BimElement, ElementId } from "../types";
import { anchorOfElement, anchorSources, isAttached, supportsOfElement } from "./anchor";

type Elements = Readonly<Record<string, BimElement>>;
interface PlacementIndex {
  readonly anchors: Layered<readonly ElementId[]>;
  readonly supports: Layered<readonly ElementId[]>;
}

const cache = new WeakMap<Elements, PlacementIndex>();
function sources(el: BimElement | undefined): readonly ElementId[] {
  const anchor = anchorOfElement(el);
  return isAttached(anchor) ? anchorSources(anchor) : [];
}

/** One reverse index serves both the command hook and read-only placement queries. */
export function placementIndex(elements: Elements): PlacementIndex {
  const cached = cache.get(elements);
  if (cached) return cached;
  const anchors = new Map<string, ElementId[]>();
  const supports = new Map<string, ElementId[]>();
  const add = (index: Map<string, ElementId[]>, key: ElementId, id: ElementId) => {
    const row = index.get(key);
    if (row) row.push(id);
    else index.set(key, [id]);
  };
  for (const el of elementsOfKind(elements, "component")) {
    for (const source of sources(el)) add(anchors, source, el.id);
    for (const support of supportsOfElement(el)) add(supports, support, el.id);
  }
  const index = { anchors: Layered.of(anchors), supports: Layered.of(supports) };
  cache.set(elements, index);
  return index;
}

function change(delta: ListDelta, id: ElementId, before: readonly ElementId[], after: readonly ElementId[]): void {
  if (before === after) return;
  for (const old of before) if (!after.includes(old)) delta.remove(old, id);
  for (const next of after) if (!before.includes(next)) delta.add(next, id);
}

/** Preview on the draft, or carry after commit, including removals, reattachment and undo. */
export function placementsAfterEdit(from: Elements, to: Elements, changed: readonly string[]): PlacementIndex {
  const index = placementIndex(from);
  const anchors = new ListDelta(index.anchors);
  const supports = new ListDelta(index.supports);
  for (const id of changed) {
    const a = from[id];
    const b = to[id];
    const component = b?.kind === "component" ? b : a?.kind === "component" ? a : undefined;
    if (!component) continue;
    change(anchors, component.id, sources(a), sources(b));
    change(supports, component.id, supportsOfElement(a), supportsOfElement(b));
  }
  if (!anchors.changes.size && !supports.changes.size) return index;
  return { anchors: index.anchors.with(anchors.changes), supports: index.supports.with(supports.changes) };
}

registerRevisionCarry("placement.links", (from, to, changed) => {
  if (cache.has(from) && !cache.has(to)) cache.set(to, placementsAfterEdit(from, to, changed));
});
