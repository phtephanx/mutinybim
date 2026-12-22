import { isReadonlyArray } from "../is-readonly-array";
import { parseLinkedElementKey } from "../reference-geometry/index-geometry";
import { roundVec } from "../geometry";
import type { BimElement, ElementId, Vec2 } from "../types";

/**
 * Placement anchors (associative placement) and supports (semantic relationship).
 *
 * Two different facts about a component (a footing today; any class tomorrow), kept apart on purpose:
 *
 * - `anchor` is *placement*: the component's plan position is derived from it and follows it. A footing anchored
 *   to a column, to a grid intersection or to a grid line stays where that anchor says (plus an eccentric offset)
 *   when the anchor moves. Resolved inside every edit (`anchor-follow.ts`), so one undo restores both.
 * - `supports` is *meaning*: the ids of the elements it is built to carry. Geometry and bookkeeping only. It moves
 *   nothing, derives no load, and says nothing about analytical support, load transfer or an engineer's check.
 *   The structural pack derives "a column bears on a footing" from plan geometry alone; neither is read from the other.
 *
 * A combined footing under several columns therefore lists every column in `supports` and is anchored `free`, to
 * one explicit element, or to the `centroid` of the columns the person chose; it never follows a column just because
 * it supports it.
 *
 * Plain data in millimetres, ids only, no class names: any element with a plan point can be an anchor (a native or
 * imported column, a pedestal, a part), whatever its class. Offsets are in the model's x/y frame.
 */

/** Eccentric offset from the anchor point, mm, model frame. */
export interface AnchorOffset {
  readonly dx?: number;
  readonly dy?: number;
}

export type AnchorBody =
  /** Deliberately attached to nothing: the stored position is the truth (a combined footing the person places by hand). */
  | { readonly kind: "free" }
  /** The plan point of one element (a column, a pedestal, an imported member), whatever its class. */
  | { readonly kind: "element"; readonly id: ElementId }
  /** The mean of the plan points of two or more elements, chosen explicitly by the person (a combined footing under two columns). */
  | { readonly kind: "centroid"; readonly ids: readonly ElementId[] }
  /** Where two grid lines cross, taken as infinite lines. Parallel lines are refused. */
  | { readonly kind: "grid_intersection"; readonly gridIds: readonly [ElementId, ElementId] }
  /** On one grid line: `alongMm` from its start toward its end, `offsetMm` to its left (negative: right). */
  | { readonly kind: "grid_offset"; readonly gridId: ElementId; readonly alongMm: number; readonly offsetMm: number };

/** An anchor and the state the kernel keeps on it. */
export type PlacementAnchor = AnchorBody &
  AnchorOffset & {
    /** Set by the kernel when what it followed was deleted: the component keeps its last position and no longer follows anything. Setting a new anchor clears it. */
    readonly detached?: true;
    /** With `detached`: the ids that were gone. */
    readonly lost?: readonly ElementId[];
  };

export const ANCHOR_KINDS = ["free", "element", "centroid", "grid_intersection", "grid_offset"] as const;
export type AnchorKind = (typeof ANCHOR_KINDS)[number];

/** Most elements one `centroid` anchor or `supports` list names. */
export const MAX_ANCHOR_IDS = 64;
/** Grid lines closer to parallel than this (|sin of the angle|) have no intersection. */
const PARALLEL_SIN = 1e-6;

type Elements = Readonly<Record<string, BimElement>>;

export type AnchorResolution =
  | { readonly ok: true; readonly point: Vec2 }
  /** `gone`: a referenced element no longer exists (detach); otherwise the anchor cannot be resolved as stated (refuse). */
  | { readonly ok: false; readonly gone: boolean; readonly reason: string; readonly missing: readonly ElementId[] };

const alive = (el: BimElement | undefined): el is BimElement => el !== undefined && !("deleted" in el && el.deleted === true);

/** Kinds drawn on a line: they have no single plan point to anchor to, so they are refused as an `element` anchor. */
const LINE_KINDS: ReadonlySet<string> = new Set(["wall", "grid", "beam", "run_segment", "reference_plane", "slab", "room", "space", "zone", "ceiling"]);

/** The plan point of an element a footing can be anchored to, or null when it has none. */
export function anchorPointOf(el: BimElement): Vec2 | null {
  if (LINE_KINDS.has(el.kind)) return null;
  const at = (el as { readonly position?: unknown }).position;
  if (at && typeof at === "object") {
    const p = at as { readonly x?: unknown; readonly y?: unknown };
    if (typeof p.x === "number" && typeof p.y === "number" && Number.isFinite(p.x) && Number.isFinite(p.y)) return { x: p.x, y: p.y };
  }
  return null;
}

function gridLine(el: BimElement | undefined, id: ElementId): { readonly a: Vec2; readonly b: Vec2 } | string {
  if (!alive(el)) return `${id} doesn't exist`;
  if (el.kind !== "grid") return `${id} is a ${el.kind.replace(/_/g, " ")}, not a grid line`;
  if (Math.hypot(el.end.x - el.start.x, el.end.y - el.start.y) < 1e-6) return `Grid line ${el.label} has no length`;
  return { a: el.start, b: el.end };
}

/** Where two grid lines cross (as infinite lines), or why not. */
export function gridIntersection(elements: Elements, idA: ElementId, idB: ElementId): AnchorResolution {
  if (idA === idB) return { ok: false, gone: false, reason: `A grid intersection needs two different grid lines; ${idA} was given twice`, missing: [] };
  const la = gridLine(elements[idA], idA);
  const lb = gridLine(elements[idB], idB);
  const missing = [idA, idB].filter((id) => !alive(elements[id]));
  if (typeof la === "string" || typeof lb === "string") {
    return { ok: false, gone: missing.length > 0, reason: [la, lb].filter((x): x is string => typeof x === "string").join("; "), missing };
  }
  const da = { x: la.b.x - la.a.x, y: la.b.y - la.a.y };
  const db = { x: lb.b.x - lb.a.x, y: lb.b.y - lb.a.y };
  const cross = da.x * db.y - da.y * db.x;
  const sin = Math.abs(cross) / (Math.hypot(da.x, da.y) * Math.hypot(db.x, db.y));
  if (sin < PARALLEL_SIN) {
    const label = (id: ElementId): string => (elements[id] as { readonly label?: string } | undefined)?.label ?? id;
    return { ok: false, gone: false, reason: `Grid lines ${label(idA)} and ${label(idB)} are parallel, so they have no intersection`, missing: [] };
  }
  const t = ((lb.a.x - la.a.x) * db.y - (lb.a.y - la.a.y) * db.x) / cross;
  return { ok: true, point: { x: la.a.x + da.x * t, y: la.a.y + da.y * t } };
}

/** The ids an anchor's position depends on. */
export function anchorSources(anchor: PlacementAnchor): readonly ElementId[] {
  switch (anchor.kind) {
    case "element":
      return [anchor.id];
    case "centroid":
      return anchor.ids;
    case "grid_intersection":
      return anchor.gridIds;
    case "grid_offset":
      return [anchor.gridId];
    default:
      return [];
  }
}

/** Whether an anchor still ties its component to something (not `free`, not detached). */
export function isAttached(anchor: PlacementAnchor | undefined): anchor is PlacementAnchor {
  return anchor !== undefined && anchor.kind !== "free" && anchor.detached !== true;
}

/** The anchor's own point before its eccentric offset, or why it can't be resolved. */
function basePoint(elements: Elements, anchor: AnchorBody): AnchorResolution {
  switch (anchor.kind) {
    case "free":
      return { ok: false, gone: false, reason: "A free anchor follows nothing", missing: [] };
    case "element": {
      const el = elements[anchor.id];
      if (!alive(el)) return { ok: false, gone: true, reason: `${anchor.id} doesn't exist`, missing: [anchor.id] };
      const p = anchorPointOf(el);
      if (!p) return { ok: false, gone: false, reason: `${anchor.id} is a ${el.kind.replace(/_/g, " ")} with no single plan point to follow; anchor to a grid intersection or to a point-placed element`, missing: [] };
      return { ok: true, point: p };
    }
    case "centroid": {
      const pts: Vec2[] = [];
      const missing: ElementId[] = [];
      for (const id of anchor.ids) {
        const el = elements[id];
        if (!alive(el)) {
          missing.push(id);
          continue;
        }
        const p = anchorPointOf(el);
        if (!p) return { ok: false, gone: false, reason: `${id} is a ${el.kind.replace(/_/g, " ")} with no single plan point`, missing: [] };
        pts.push(p);
      }
      if (missing.length > 0) return { ok: false, gone: true, reason: `${missing.join(", ")} ${missing.length === 1 ? "doesn't" : "don't"} exist`, missing };
      return { ok: true, point: { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length } };
    }
    case "grid_intersection": {
      const [a, b] = anchor.gridIds;
      return gridIntersection(elements, a, b);
    }
    case "grid_offset": {
      const el = elements[anchor.gridId];
      const line = gridLine(el, anchor.gridId);
      if (typeof line === "string") return { ok: false, gone: !alive(el), reason: line, missing: !alive(el) ? [anchor.gridId] : [] };
      const len = Math.hypot(line.b.x - line.a.x, line.b.y - line.a.y);
      const u = { x: (line.b.x - line.a.x) / len, y: (line.b.y - line.a.y) / len };
      return { ok: true, point: { x: line.a.x + u.x * anchor.alongMm - u.y * anchor.offsetMm, y: line.a.y + u.y * anchor.alongMm + u.x * anchor.offsetMm } };
    }
  }
}

/** Where an anchor puts its component: the anchor's point plus the eccentric offset, rounded as stored positions are. */
export function resolvePlacementAnchor(elements: Elements, anchor: PlacementAnchor): AnchorResolution {
  const base = basePoint(elements, anchor);
  if (!base.ok) return base;
  return { ok: true, point: roundVec({ x: base.point.x + (anchor.dx ?? 0), y: base.point.y + (anchor.dy ?? 0) }) };
}

/** The anchor with its eccentric offset set so it resolves to `at` (attach a component where it already stands). */
export function holdingPosition(elements: Elements, anchor: PlacementAnchor, at: Vec2): { readonly ok: true; readonly anchor: PlacementAnchor } | Extract<AnchorResolution, { ok: false }> {
  const { dx: _dx, dy: _dy, ...bare } = anchor;
  const base = basePoint(elements, bare);
  if (!base.ok) return base;
  const dx = roundVec({ x: at.x - base.point.x, y: 0 }).x;
  const dy = roundVec({ x: at.y - base.point.y, y: 0 }).x;
  return { ok: true, anchor: { ...bare, ...(dx !== 0 ? { dx } : {}), ...(dy !== 0 ? { dy } : {}) } as PlacementAnchor };
}

/** The anchor a stored record carries, when it is a component with one. */
export function anchorOfElement(el: BimElement | undefined): PlacementAnchor | undefined {
  if (el?.kind !== "component") return undefined;
  const a = (el as { readonly anchor?: PlacementAnchor }).anchor;
  return a && typeof a === "object" && typeof (a as { kind?: unknown }).kind === "string" ? a : undefined;
}

/** The supports a stored record carries. */
export function supportsOfElement(el: BimElement | undefined): readonly ElementId[] {
  if (el?.kind !== "component") return [];
  const s = (el as { readonly supports?: readonly ElementId[] }).supports;
  return isReadonlyArray(s) ? s : [];
}

/**
 * The chain of anchored components from `sources` that reaches `target`, as ids (target last), or null when none
 * does. Used to refuse an anchor that would make a component follow something that follows it.
 */
export function anchorCycle(
  elements: Elements,
  target: ElementId,
  sources: readonly ElementId[],
  read: (id: ElementId) => BimElement | undefined = id => elements[id],
): readonly ElementId[] | null {
  const seen = new Set<ElementId>();
  const walk = (id: ElementId, path: readonly ElementId[]): readonly ElementId[] | null => {
    if (id === target) return [...path, id];
    if (seen.has(id)) return null;
    seen.add(id);
    const anchor = anchorOfElement(read(id));
    if (!isAttached(anchor)) return null;
    for (const next of anchorSources(anchor)) {
      const found = walk(next, [...path, id]);
      if (found) return found;
    }
    return null;
  };
  for (const s of sources) {
    const found = walk(s, []);
    if (found) return found;
  }
  return null;
}

/** Whether an id is a reference a `supports` list may hold: a model element that exists, or a linked model's element key. */
export function isSupportReference(elements: Elements, id: string): boolean {
  return alive(elements[id]) || parseLinkedElementKey(id) !== null;
}

/** The ids in a supports list that no longer name an element (and aren't a linked model's key). */
export function unresolvedSupports(elements: Elements, supports: readonly ElementId[]): ElementId[] {
  return supports.filter((id) => !isSupportReference(elements, id));
}
