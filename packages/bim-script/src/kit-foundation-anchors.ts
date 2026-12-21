import { anchorStatus, anchoredTo, foundationsOf, gridIntersection, supportedBy, type AnchorStatus, type ElementId, type PlacementAnchor } from "@permitzip/bim-kernel";
import { measure, measureIn, type Measure } from "@permitzip/bim-units";
import type { ScriptContext } from "./context";
import { onCompleteWorking, onWorking } from "./working";

/**
 * Associative placement for footings (and any other placed component): what a position follows (`anchor`), kept
 * apart from what the component is built to carry (`supports`, geometry and bookkeeping only; no load is derived
 * from it). The kernel resolves anchors inside every edit, so a footing anchored to a column or a grid
 * intersection follows it, and one undo restores both. See `placement/anchor.ts` in the kernel.
 */

const mmOf = (m: Measure, what: string): number => {
  if (m.kind !== "length") throw new Error(`${what} is a length; the value given is a ${m.kind}.`);
  return Math.round(measureIn(m, "mm") * 1000) / 1000;
};
const len = (mm: number): Measure => measure("length", mm, "mm");

/** Eccentric offset from the anchor point, in the model's x and y (east and north in plan). */
interface Eccentric {
  readonly dx?: Measure;
  readonly dy?: Measure;
}

/**
 * What a component's plan position follows.
 *
 * - `free`: deliberately followed by nothing (a combined footing placed by hand); the default of a combined footing.
 * - `element`: the plan point of one element of any class: a column, a pedestal, an imported member, by id.
 * - `centroid`: the middle of two or more elements, only when you choose it.
 * - `grid_intersection`: where two grid lines cross (infinite lines; parallel lines are refused).
 * - `grid_offset`: `along` from a grid line's start toward its end, `offset` to its left (negative: right).
 */
export type AnchorSpec =
  | { readonly kind: "free" }
  | ({ readonly kind: "element"; readonly id: string } & Eccentric)
  | ({ readonly kind: "centroid"; readonly ids: readonly string[] } & Eccentric)
  | ({ readonly kind: "grid_intersection"; readonly grids: readonly [string, string] } & Eccentric)
  | ({ readonly kind: "grid_offset"; readonly grid: string; readonly along: Measure; readonly offset: Measure } & Eccentric);

export interface AnchorRead {
  readonly state: AnchorStatus["state"];
  readonly kind?: PlacementAnchor["kind"];
  /** Where the anchor puts it, and where it stands now (attached only for the first). */
  readonly resolved?: { readonly x: Measure; readonly y: Measure };
  readonly position?: { readonly x: Measure; readonly y: Measure };
  /** Detached: the ids that were deleted. */
  readonly lost?: readonly string[];
  readonly problem?: string;
}

function toCommandAnchor(spec: AnchorSpec): Record<string, unknown> {
  const off = (s: Eccentric): Record<string, number> => ({
    ...(s.dx ? { dx: mmOf(s.dx, "Anchor dx") } : {}),
    ...(s.dy ? { dy: mmOf(s.dy, "Anchor dy") } : {}),
  });
  switch (spec.kind) {
    case "free":
      return { kind: "free" };
    case "element":
      return { kind: "element", id: spec.id, ...off(spec) };
    case "centroid":
      return { kind: "centroid", ids: [...spec.ids], ...off(spec) };
    case "grid_intersection":
      return { kind: "grid_intersection", gridIds: [spec.grids[0], spec.grids[1]], ...off(spec) };
    case "grid_offset":
      return { kind: "grid_offset", gridId: spec.grid, alongMm: mmOf(spec.along, "Anchor along"), offsetMm: mmOf(spec.offset, "Anchor offset"), ...off(spec) };
  }
}

export const foundationAnchors = {
  /**
   * Make `element`'s plan position follow `to`. It moves there at once (plus any `dx`/`dy`), unless `hold: true`: it
   * stays where it stands and the offset from the anchor is worked out, so an existing footing can be attached in
   * place. Refused, in words, for a missing or wrong-kind reference, parallel grid lines, an element that follows it
   * back (a cycle), or a peer that can't store anchors. Deleting what it follows leaves it where it was, marked
   * detached; moving a footing by hand keeps its anchor and becomes its offset.
   */
  anchor(ctx: ScriptContext, element: string, to: AnchorSpec, opts: { readonly hold?: boolean } = {}): void {
    ctx.edit({ type: "set_element_anchor", elementId: element, anchor: toCommandAnchor(to), ...(opts.hold ? { holdPosition: true } : {}) });
  },
  /** Clear the anchor; the element stays where it is. */
  unanchor(ctx: ScriptContext, element: string): void {
    ctx.edit({ type: "set_element_anchor", elementId: element, anchor: null });
  },
  /**
   * Record what `element` is built to carry, all of it (replacing the list; `[]` clears). Any element id, including
   * imported ones, by id, with no reclassification. Geometry and bookkeeping only: it moves nothing, derives no
   * load, and is not a statement of analytical support or load transfer.
   */
  supports(ctx: ScriptContext, element: string, supports: readonly string[]): void {
    ctx.edit({ type: "set_element_supports", elementId: element, supports: [...supports] });
  },
  /** What `element` is recorded as supporting: ids that name an element (or a linked model's key), and ids that no longer do. */
  supportedBy(ctx: ScriptContext, element: string): { readonly supports: readonly string[]; readonly unresolved: readonly string[] } {
    return onWorking(ctx, "building.supportedBy", (model) => supportedBy(model.elements, element as ElementId));
  },
  /** The components (footings, pedestals) that record `element` among what they support. Needs the whole model (`reads: { all: true }`). */
  foundationsOf(ctx: ScriptContext, element: string): readonly string[] {
    return onCompleteWorking(ctx, "building.foundationsOf", (model) => foundationsOf(model.elements, element as ElementId));
  },
  /** The components whose position follows `element` (attached anchors only). Needs the whole model (`reads: { all: true }`). */
  anchoredTo(ctx: ScriptContext, element: string): readonly string[] {
    return onCompleteWorking(ctx, "building.anchoredTo", (model) => anchoredTo(model.elements, element as ElementId));
  },
  /** An element's anchor state: none, free, attached (with where the anchor puts it), or detached (with what was lost). */
  anchorStatus(ctx: ScriptContext, element: string): AnchorRead {
    return onWorking(ctx, "building.anchorStatus", (model): AnchorRead => {
      const s = anchorStatus(model.elements, element as ElementId);
      const pt = (p: { readonly x: number; readonly y: number }) => ({ x: len(p.x), y: len(p.y) });
      return {
        state: s.state,
        ...(s.anchor ? { kind: s.anchor.kind } : {}),
        ...(s.resolved ? { resolved: pt(s.resolved) } : {}),
        ...(s.position ? { position: pt(s.position) } : {}),
        ...(s.lost ? { lost: s.lost } : {}),
        ...(s.problem ? { problem: s.problem } : {}),
      };
    });
  },
  /** Where two grid lines cross, as infinite lines; throws, with the reason, for a missing, non-grid or parallel pair. */
  gridIntersection(ctx: ScriptContext, a: string, b: string): { readonly x: Measure; readonly y: Measure } {
    return onWorking(ctx, "building.gridIntersection", (model) => {
      const hit = gridIntersection(model.elements, a as ElementId, b as ElementId);
      if (!hit.ok) throw new Error(`building.gridIntersection: ${hit.reason}`);
      return { x: len(hit.point.x), y: len(hit.point.y) };
    });
  },
};
