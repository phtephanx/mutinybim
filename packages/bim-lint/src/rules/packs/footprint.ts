import { convexHullCcw, cross, distanceToOutline, dot, length, pointInOutline, pointSegmentDistanceMm, previewRoomFromWalls, sub, type BimElement, type Vec2 } from "@permitzip/bim-kernel";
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

function buildingSurfaceFor(ctx: RuleContext, partId: string, s: Surface): boolean {
  return !isSiteSurface(s) && (s.elementId === null || ctx.coexists(partId, s.elementId));
}

/**
 * The building's surfaces near a part's level within 200 ft in plan: what
 * its footprint is compared with. None: nothing to compare with, and the
 * placement rules stay quiet rather than guess.
 */
export function surfacesInBand(ctx: RuleContext, partId: string, cx: number, cy: number, bottom: number): Surface[] {
  const reach = 60_960;
  const box = { min: { x: cx - reach, y: cy - reach, z: bottom - BAND_BELOW_MM }, max: { x: cx + reach, y: cy + reach, z: bottom + BAND_ABOVE_MM } };
  return ctx.surfacesNear(box).filter((s) => inBand(s, bottom) && buildingSurfaceFor(ctx, partId, s));
}

/** Over (or under) no slab, roof, space or room of the building at this plan point, on any level; the site's slabs are not the building. */
export function outsideFootprint(ctx: RuleContext, partId: string, x: number, y: number): boolean {
  return !ctx.surfacesAt(x, y).some((s) => buildingSurfaceFor(ctx, partId, s));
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
  return surfacesInBand(ctx, part.id, cx, cy, body.box.min.z).length > 0 && outsideFootprint(ctx, part.id, cx, cy);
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

// ------------------------------------------------------------------ walls as the building's envelope

/**
 * Where the walls on a part's level put it, when the only surfaces near it are
 * traced rooms and spaces (no slab or roof to give the building a footprint).
 * A corridor nobody has traced as a room is not proof that a device in it is
 * outside the building, nor is a gap in the walls proof that it is inside.
 *
 *   - `inside`: closed walls enclose it, and a modeled room shares one of those
 *     walls: it is a space of that building the rooms don't cover yet.
 *   - `unconfirmed`: it stands within the extent of the modeled rooms, but the
 *     walls leave a gap near it (`gap`), or close round it away from every
 *     modeled room (`unattached`). Neither says inside or outside.
 *   - `outside`: no walls close round it and it is past the modeled rooms, or
 *     the walls that close round it are past them too (a walled yard).
 *
 * Only our own walls on the part's own level are read, through the same room
 * trace as "Room from walls". Disconnected pieces of wall enclose nothing.
 */
export type WallContainment = { readonly kind: "inside" } | { readonly kind: "outside" } | { readonly kind: "unconfirmed"; readonly why: "gap" | "unattached" };

/** Tolerance for the gap between a drawn room edge and the wall face. */
const ACROSS_WALL_SLACK_MM = 150;
type WallEl = Extract<BimElement, { readonly kind: "wall" }>;

/** A room along a wall shares a length of edge. A near corner alone cannot vouch for a detached enclosure. */
function sharesEdge(rooms: readonly Surface[], start: Vec2, end: Vec2, reach: number): boolean {
  const axis = sub(end, start);
  const span = length(axis);
  if (span === 0) return false;
  return rooms.some(({ outline }) => outline.some((a, i) => {
    const b = outline[(i + 1) % outline.length];
    if (!b) return false;
    const u = sub(a, start), v = sub(b, start);
    if (Math.max(Math.abs(cross(axis, u)), Math.abs(cross(axis, v))) > reach * span) return false;
    const x = dot(axis, u) / span, y = dot(axis, v) / span;
    return Math.min(span, Math.max(x, y)) - Math.max(0, Math.min(x, y)) > ACROSS_WALL_SLACK_MM;
  }));
}

/** Search adjacent bodies only. The total number of unrelated walls on the level cannot change the answer. */
function wallsJoinedToRoom(ctx: RuleContext, first: WallEl, accepts: (wall: WallEl) => boolean, rooms: readonly Surface[]): boolean {
  const seen = new Set<string>([first.id]);
  const queue = [first];
  for (const w of queue) {
    if (sharesEdge(rooms, w.start, w.end, w.thickness / 2 + ACROSS_WALL_SLACK_MM)) return true;
    const body = ctx.body(w.id);
    if (!body) continue;
    for (const other of ctx.bodiesNear(growAabb(body.box, ACROSS_WALL_SLACK_MM))) {
      if (other.elementId === null || seen.has(other.elementId)) continue;
      const o = ctx.model.elements[other.elementId];
      if (o?.kind !== "wall" || !accepts(o)) continue;
      const slack = (w.thickness + o.thickness) / 2 + ACROSS_WALL_SLACK_MM;
      if (![w.start, w.end].some(p => pointSegmentDistanceMm(p, o.start, o.end) <= slack)
        && ![o.start, o.end].some(p => pointSegmentDistanceMm(p, w.start, w.end) <= slack)) continue;
      seen.add(o.id);
      queue.push(o);
    }
  }
  return false;
}

export function containmentByWalls(ctx: RuleContext, part: BimElement, x: number, y: number, band: readonly Surface[]): WallContainment {
  if (part.kind !== "part") return { kind: "outside" };
  const level = ctx.model.elements[part.levelId];
  if (level?.kind !== "level") return { kind: "outside" };
  const sameLevel = (name: string | undefined) => name === level.name || name === level.id;
  const accepts = (w: WallEl) => sameLevel(w.partition?.level) && ctx.coexists(part.id, w.id);
  // surfacesInBand already excluded surfaces from incompatible phases.
  const rooms = band.filter(r => r.level === null || sameLevel(r.level));
  if (!rooms.length) return { kind: "outside" };
  const seed = { x, y };
  const traced = previewRoomFromWalls(ctx.model.elements, level.id, seed, id => {
    const w = ctx.model.elements[id];
    return w?.kind === "wall" && accepts(w);
  });
  if (traced.ok) {
    for (const edge of traced.boundary) {
      const w = ctx.model.elements[edge.elementId];
      if (w?.kind === "wall" && sharesEdge(rooms, edge.start, edge.end, w.thickness + ACROSS_WALL_SLACK_MM)) return { kind: "inside" };
    }
  } else if (!traced.gap) return { kind: "outside" };

  const hull = convexHullCcw(rooms.flatMap(r => r.outline));
  const within = hull.length >= 3 && (pointInOutline(seed, hull) || distanceToOutline(seed, hull) === 0);
  if (traced.ok) return within ? { kind: "unconfirmed", why: "unattached" } : { kind: "outside" };
  const loose = traced.gap && ctx.model.elements[traced.gap.elementId];
  return within || (loose?.kind === "wall" && wallsJoinedToRoom(ctx, loose, accepts, rooms))
    ? { kind: "unconfirmed", why: "gap" } : { kind: "outside" };
}
