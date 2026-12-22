import { refuse, registerEditHook } from "../command-core";
import { decidingUndo } from "../elements/feature";
import { placementsAfterEdit } from "./anchor-index";
import type { BimElement, Component, ElementId, ModelState, Vec2 } from "../types";
import { anchorOfElement, anchorSources, isAttached, resolvePlacementAnchor, holdingPosition, type PlacementAnchor } from "./anchor";

/**
 * Anchored components follow their anchors. After any edit, inside the same change (one undo restores both):
 *
 * - a component the edit moved by hand while it is anchored keeps its anchor and takes the move as its eccentric
 *   offset (`dx`, `dy`): dragging a footing off its column says "this far off", it doesn't break the relationship;
 * - a component whose anchor source the edit changed (a column re-placed, a grid line moved) is re-placed at the
 *   anchor's new point, and so are the components anchored to it, down the chain;
 * - a component whose source the edit deleted keeps its last position, and its anchor is marked `detached` with the
 *   ids that were lost. Nothing is refused for a deletion;
 * - an edit that leaves an anchor unresolvable for any other reason (two grid lines moved parallel, a source that is
 *   no longer a point) is refused in words naming the component, so an attached component is always resolvable.
 *
 * Cost: one cold component lookup, then changed anchor links and reachable followers. An edit that only
 * adds elements, or whose changes touch no anchored component's source, writes nothing.
 */

const SAME_MM = 0.0005;
const same = (a: Vec2, b: Vec2): boolean => Math.abs(a.x - b.x) <= SAME_MM && Math.abs(a.y - b.y) <= SAME_MM;

/** The component with its plan position set (the flat field and, when point-placed, its placement's). */
function withPosition(el: Component, position: Vec2): Component {
  return { ...el, position, ...(el.placement?.kind === "point" ? { placement: { ...el.placement, position } } : {}) };
}

function withAnchor(el: Component, anchor: PlacementAnchor): Component {
  return { ...el, anchor };
}

export function followAnchors(base: ModelState, working: Record<string, BimElement>, touchedIds: ElementId[]): void {
  if (decidingUndo()) return;
  // Which existing elements the edit changed or removed (a new element can't be anyone's source yet).
  const changed = new Set<ElementId>();
  for (const id of touchedIds) {
    const before = base.elements[id];
    if (before !== undefined && before !== working[id]) changed.add(id);
  }
  // A hand-moved anchored component is a candidate for the drag rule even when nothing it follows changed.
  const dragged: ElementId[] = [];
  for (const id of touchedIds) {
    const after = working[id];
    const anchor = anchorOfElement(after);
    if (after?.kind === "component" && isAttached(anchor) && anchorOfElement(base.elements[id]) === anchor) dragged.push(id);
  }
  if (changed.size === 0 && dragged.length === 0) return;

  const model: ModelState = { ...base, elements: working };
  const already = new Set(touchedIds);
  const write = (el: Component, next: Component): void => {
    working[el.id] = next;
    if (!already.has(el.id)) {
      already.add(el.id);
      touchedIds.push(el.id);
    }
  };

  // Drag rule: the move becomes the offset, unless something it follows changed in the same edit (then it follows).
  for (const id of dragged) {
    const el = working[id];
    const anchor = anchorOfElement(el);
    if (el?.kind !== "component" || !isAttached(anchor)) continue;
    if (anchorSources(anchor).some((s) => changed.has(s))) continue;
    const resolved = resolvePlacementAnchor(model.elements, anchor);
    if (!resolved.ok || same(resolved.point, el.position)) continue;
    const held = holdingPosition(model.elements, anchor, el.position);
    if (held.ok) write(el, withAnchor(el, held.anchor));
  }

  // Overlay this command's relationships without caching the mutable draft.
  const dependents = placementsAfterEdit(base.elements, working, touchedIds).anchors;

  // Everything that follows a changed element, directly or down a chain.
  const affected = new Set<ElementId>();
  const queue: ElementId[] = [...changed];
  while (queue.length > 0) {
    const source = queue.pop() as ElementId;
    for (const depId of dependents.get(source) ?? []) {
      if (affected.has(depId)) continue;
      affected.add(depId);
      queue.push(depId);
    }
  }
  // Passes in id order until nothing moves: a chain settles in (its depth + 1) passes, and old data that loops
  // (two components following each other) is cut off after one pass per component rather than looping.
  const order = [...affected].sort();
  for (let pass = 0; pass <= order.length; pass++) {
    let wrote = false;
    for (const depId of order) {
      const el = working[depId];
      const anchor = anchorOfElement(el);
      if (el?.kind !== "component" || !isAttached(anchor)) continue;
      const resolved = resolvePlacementAnchor(model.elements, anchor);
      if (!resolved.ok) {
        if (resolved.gone) {
          write(el, withAnchor(el, { ...anchor, detached: true, lost: resolved.missing }));
          wrote = true;
          continue;
        }
        refuse("invalid_value", `${el.id} follows ${anchorSources(anchor).join(", ")}, and after this edit it can't: ${resolved.reason}. Set its anchor to free first, or keep the edit from breaking the anchor`, [el.id]);
      }
      if (same(resolved.point, el.position)) continue;
      write(el, withPosition(el, resolved.point));
      wrote = true;
    }
    if (!wrote) break;
  }
}

registerEditHook("placement.anchor-follow", followAnchors);
