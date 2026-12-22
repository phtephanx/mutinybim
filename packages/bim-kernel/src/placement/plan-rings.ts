import { pointInOutline, roundVec } from "../geometry";
import { areaHolesProblem, segmentsTouch } from "./area-holes";
import { polygonAreaAndCentroid } from "./geometric-math";
import type { BimElement, Vec2 } from "../types";

/** An element's plan outline and the holes cut through it, mm. */
export interface PlanRings {
  readonly outline: readonly Vec2[];
  readonly holes: readonly (readonly Vec2[])[];
}

const isPoint = (v: unknown): v is Vec2 =>
  typeof v === "object" && v !== null && Number.isFinite((v as Vec2).x) && Number.isFinite((v as Vec2).y);

/** True only when the whole segment is strictly inside material. Starting
 * inside is sufficient if no edge is crossed or touched, even for concave
 * outlines and holes of either winding. One pass over the rings, no mesh. */
export function segmentInsidePlanRings(rings: PlanRings, a: Vec2, b: Vec2): boolean {
  if (!isPoint(a) || !isPoint(b)) return false;
  const touches = (ring: readonly Vec2[]) => ring.some((p, i) => {
    const next = ring[(i + 1) % ring.length];
    return !next || segmentsTouch(a, b, p, next);
  });
  if (!pointInOutline(a, rings.outline) || touches(rings.outline)) return false;
  return !rings.holes.some((hole) => pointInOutline(a, hole) || touches(hole));
}

/** An area placement can keep more precision than its mirrored outline. Never
 * combine a stale placement's openings or height with a different outline. */
export function areaPlacementMatchesOutline(outline: readonly Vec2[], placement: { readonly outline: readonly Vec2[] }): boolean {
  return Array.isArray(outline) && Array.isArray(placement.outline) && placement.outline.length === outline.length &&
    placement.outline.every((v, i) => {
      const flat: unknown = outline[i];
      if (!isPoint(v) || !isPoint(flat)) return false;
      const point = roundVec(v);
      return point.x === flat.x && point.y === flat.y;
    });
}

const ringOf = (v: unknown): readonly Vec2[] | null => (Array.isArray(v) && v.length >= 3 && v.every(isPoint) ? (v as readonly Vec2[]) : null);

/**
 * An element's plan outline and its holes, wherever its record keeps them. A
 * slab, a floor opening cut into it and any kind drawn as an area keep holes
 * in `placement.holes`, beside the flat `outline`; a ceiling keeps them in
 * its own `holes`. A slab uses its placement even if a stale flat field is
 * present. Other records prefer their own flat field. Null when the element has no plan outline (a wall, a part).
 * Quantities and scripts net holes out of an area from here, so a gross
 * outline is never read as the net area.
 */
export function planRings(el: BimElement): PlanRings | null {
  const r = el as unknown as { readonly outline?: unknown; readonly holes?: unknown; readonly placement?: unknown };
  const p = typeof r.placement === "object" && r.placement !== null && (r.placement as { kind?: unknown }).kind === "area" ? (r.placement as { outline?: unknown; holes?: unknown }) : null;
  const outline = ringOf(r.outline) ?? (p ? ringOf(p.outline) : null);
  if (!outline) return null;
  const raw = el.kind === "slab" ? p?.holes : r.holes ?? p?.holes;
  if (raw === undefined) return { outline, holes: [] };
  // Never discard a malformed opening and silently report the gross area.
  if (!Array.isArray(raw) || !raw.every((hole) => ringOf(hole) !== null)) return null;
  return { outline, holes: raw };
}

/** The same measured rings for takeoff, schedules and script reads. */
export function measuredPlanRings(el: BimElement): (PlanRings & { readonly netAreaMm2: number }) | null {
  const rings = planRings(el);
  if (!rings || areaHolesProblem(rings.outline, rings.holes)) return null;
  const netAreaMm2 = polygonAreaAndCentroid(rings.outline, rings.holes).areaMm2;
  return Number.isFinite(netAreaMm2) && netAreaMm2 > 0 ? { ...rings, netAreaMm2 } : null;
}
