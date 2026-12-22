import { placementIndex } from "./anchor-index";
import type { BimElement, ElementId, Vec2 } from "../types";
import { anchorOfElement, resolvePlacementAnchor, supportsOfElement, unresolvedSupports, type PlacementAnchor } from "./anchor";

/**
 * Reads of the two relationships, both ways. Neither read derives a load or says anything about analytical support:
 * `supports` is what a person recorded; `anchor` is what a position follows.
 */

type Elements = Readonly<Record<string, BimElement>>;

/** What a component is recorded as supporting: the ids that name an element (or a linked model's key), and the ones that no longer do. */
export function supportedBy(elements: Elements, componentId: ElementId): { readonly supports: readonly ElementId[]; readonly unresolved: readonly ElementId[] } {
  const all = supportsOfElement(elements[componentId]);
  const unresolved = unresolvedSupports(elements, all);
  return { supports: all.filter((id) => !unresolved.includes(id)), unresolved };
}

/** The components that record `elementId` among what they support (footings under a column, pedestals under a plate), by id. */
export function foundationsOf(elements: Elements, elementId: ElementId): readonly ElementId[] {
  return [...(placementIndex(elements).supports.get(elementId) ?? [])].sort();
}

/** The components whose position follows `elementId` (attached anchors only), by id. */
export function anchoredTo(elements: Elements, elementId: ElementId): readonly ElementId[] {
  return [...(placementIndex(elements).anchors.get(elementId) ?? [])].sort();
}

export interface AnchorStatus {
  /** none: no anchor stated; free: deliberately unanchored; attached: follows its anchor; detached: what it followed was deleted. */
  readonly state: "none" | "free" | "attached" | "detached";
  readonly anchor?: PlacementAnchor;
  /** Where the anchor puts it now (attached only), and the stored position. */
  readonly resolved?: Vec2;
  readonly position?: Vec2;
  /** Why an attached anchor can't be resolved (old or merged data; the kernel refuses edits that cause it). */
  readonly problem?: string;
  /** Detached: the ids that were lost. */
  readonly lost?: readonly ElementId[];
}

export function anchorStatus(elements: Elements, componentId: ElementId): AnchorStatus {
  const el = elements[componentId];
  const anchor = anchorOfElement(el);
  if (el?.kind !== "component" || anchor === undefined) return { state: "none" };
  if (anchor.detached) return { state: "detached", anchor, position: el.position, ...(anchor.lost ? { lost: anchor.lost } : {}) };
  if (anchor.kind === "free") return { state: "free", anchor, position: el.position };
  const resolved = resolvePlacementAnchor(elements, anchor);
  return resolved.ok ? { state: "attached", anchor, resolved: resolved.point, position: el.position } : { state: "attached", anchor, position: el.position, problem: resolved.reason };
}
