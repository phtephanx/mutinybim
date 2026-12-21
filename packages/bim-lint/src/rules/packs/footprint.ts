import type { BimElement } from "@permitzip/bim-kernel";
import { growAabb, measurePair, type PairMeasure } from "../../geometry/convex";
import type { BodyRecord, Surface } from "../../index-state";
import type { RuleContext } from "../registry";

/**
 * Whether a part stands in the building's footprint, and when it does not,
 * whether a wall holds it up. The placement rules (outside-building,
 * floating-equipment) and the clash rules read the same answer, so a facade
 * part bolted to a wall is never "outside the building" by one rule and
 * "touching the wall" by another.
 */

const MM_PER_IN = 25.4;

/**
 * Linked slabs that are the site, not the building: an architect models the
 * grass, parking and sidewalk around a building as floor slabs, and those
 * reach far past its walls. The index has only the element name to tell them
 * by (IFC exports them as IfcSlab with no site predefined type).
 */
const SITE_SLAB_NAME = /\b(sidewalks?|parking|paving|pavement|grass|lawn|landscap\w*|hardscape|topo\w*|driveway|asphalt|gravel)\b/i;

export function isSiteSlabName(name: string): boolean {
  return SITE_SLAB_NAME.test(name);
}

export function isSiteSurface(s: Surface): boolean {
  return s.linked !== null && s.kind === "slab" && isSiteSlabName(s.name);
}

/** Surfaces this far below a part's base still count as "its level" (a diffuser hung 9 ft above its floor). */
const BAND_BELOW_MM = 6000;
const BAND_ABOVE_MM = 300;

/** The height a part on this surface stands at: a slab's or roof's top, a room's or space's floor. */
export function standsOn(s: Surface): number {
  return s.kind === "space" || s.kind === "room" ? s.bottom : s.top;
}

function inBand(s: Surface, bottom: number): boolean {
  return s.bottom <= bottom + BAND_ABOVE_MM && standsOn(s) >= bottom - BAND_BELOW_MM;
}

/**
 * The building's surfaces near a part's level within 200 ft in plan: what
 * its footprint is compared with. None: nothing to compare with, and the
 * placement rules stay quiet rather than guess.
 */
export function surfacesInBand(ctx: RuleContext, cx: number, cy: number, bottom: number): Surface[] {
  const reach = 60_960;
  const box = { min: { x: cx - reach, y: cy - reach, z: bottom - BAND_BELOW_MM }, max: { x: cx + reach, y: cy + reach, z: bottom + BAND_ABOVE_MM } };
  return ctx.surfacesNear(box).filter((s) => inBand(s, bottom) && !isSiteSurface(s));
}

/** Over (or under) no slab, roof, space or room of the building at this plan point, on any level; the site's slabs are not the building. */
export function outsideFootprint(ctx: RuleContext, x: number, y: number): boolean {
  return !ctx.surfacesAt(x, y).some((s) => !isSiteSurface(s));
}

/** A wall body: one of our walls, or a linked model's (when linked models are read). */
function isWallBody(ctx: RuleContext, b: BodyRecord): boolean {
  if (b.elementId !== null) return ctx.model.elements[b.elementId]?.kind === "wall";
  return b.linkedKind === "wall" && ctx.config.include_linked;
}

/** Touching or overlapping within `tolerance_in`: the solids meet. */
function meets(m: PairMeasure, tolMm: number): boolean {
  return m.kind === "overlap" || m.gapMm <= tolMm;
}

/**
 * A part placed free (no host) whose centre is outside the footprint, with
 * the building's floors near its level to tell (as outside-building reads it). Only
 * such a part can bear on the outside face of a wall: a hosted part is its
 * host's (`onWallFace`, `hostFinding`), and one inside the footprint stands
 * on the building's floors.
 */
function freeOutside(ctx: RuleContext, part: BimElement, body: BodyRecord): boolean {
  if (part.kind !== "part" || part.host) return false;
  const cx = (body.box.min.x + body.box.max.x) / 2;
  const cy = (body.box.min.y + body.box.max.y) / 2;
  return surfacesInBand(ctx, cx, cy, body.box.min.z).length > 0 && outsideFootprint(ctx, cx, cy);
}

/**
 * The wall that bears a free part outside the footprint: one of our walls,
 * or a linked model's, whose solid the part's solid touches or overlaps
 * within `tolerance_in` (default 1/2 in.). Our wall is its prism along its
 * centreline, its thickness across and its base to its top, turned as the
 * wall is (a facade a fraction of a degree off the grid is measured on its
 * face, not on its axis-aligned box); a linked wall is its plan hull (or
 * mesh) from its bottom to its top. The part's centre is outside the
 * footprint, so the face it bears on is the wall's outside face. A part
 * only near a wall, farther off than the tolerance, is borne by none.
 */
export function bearsOnWall(ctx: RuleContext, part: BimElement): BodyRecord | null {
  const body = ctx.body(part.id);
  if (!body) return null;
  const tol = ctx.config.tolerance_in * MM_PER_IN;
  let pieces: ReturnType<BodyRecord["pieces"]> | null = null;
  for (const other of ctx.bodiesNear(growAabb(body.box, tol))) {
    if (other.key === body.key || !isWallBody(ctx, other)) continue;
    // Two heights both assumed from different level names can't be compared.
    if (body.layer !== null && other.layer !== null && body.layer !== other.layer) continue;
    if (other.elementId !== null && !ctx.coexists(part.id, other.elementId)) continue;
    pieces ??= body.pieces();
    if (meets(measurePair(pieces, other.pieces(), tol + 1), tol)) return other;
  }
  return null;
}

/**
 * For the clash rules: a free part outside the footprint that touches this
 * wall's outside face (or stands into it no deeper than `tolerance_in`)
 * bears on it, as a part mounted on the face does: no clash. Deeper into
 * the wall, it is still a hard clash.
 */
export function bearsOnThisWall(ctx: RuleContext, part: BimElement, wall: BodyRecord, m: PairMeasure): boolean {
  const tol = ctx.config.tolerance_in * MM_PER_IN;
  if (!isWallBody(ctx, wall) || !(m.kind === "gap" ? m.gapMm <= tol : m.depthMm <= tol)) return false;
  const body = ctx.body(part.id);
  return body !== undefined && freeOutside(ctx, part, body);
}
