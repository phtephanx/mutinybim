import { clipPolygonToConvex } from "../drawing/polygon-clip";
import { distanceToOutline, tiltedZ, type Tilt } from "../geometry";
import { pointInOutline } from "../propose/perimeter";
import { signedPolygonArea } from "./area-pieces";
import type { Slab, Vec2 } from "../types";

/**
 * A slab's top face. A flat slab's top is one height above its level. A
 * sloped slab (`AreaPlacement.slope`, a parking ramp) is one plane: its
 * described face (`vertical`) is `offsetMm` above the level along its low
 * edge, the outline corner furthest down the slope (as a roof's underside
 * is), and rises `rise` per unit run toward `directionDeg`. Its thickness is
 * plumb, as a beam's depth is, so the underside is the same plane lowered by
 * the thickness. Every reader (3D, sections, plan, clash shapes, exports,
 * surface faces, quantities) takes the top from here, so they agree.
 */
export interface SlabTop {
  /** Height of the top above the level at `at`, mm. */
  readonly topMm: number;
  /** Where `topMm` is measured: the low edge's corner on a sloped slab, else the first outline corner. */
  readonly at: Vec2;
  /** Rise per unit run in plan x and y (the plane's gradient); absent on a flat slab. */
  readonly tilt?: Tilt;
}

/** True when a slab's stored placement slopes (a non-zero finite rise). */
export function slabIsSloped(slab: Slab): boolean {
  return slabSlopeGradient(slab) !== null;
}

/** The plane's gradient (rise per unit run in plan x and y), or null for a flat slab or an unreadable slope. */
export function slabSlopeGradient(slab: Slab): Vec2 | null {
  const p = slab.placement;
  if (p?.kind !== "area" || !p.slope) return null;
  const { directionDeg, rise } = p.slope;
  if (!Number.isFinite(directionDeg) || !Number.isFinite(rise) || rise === 0) return null;
  const rad = (directionDeg * Math.PI) / 180;
  return { x: Math.cos(rad) * rise, y: Math.sin(rad) * rise };
}

/** Top face of a flat slab relative to its storey. Legacy slabs top out at the storey. A sloped slab answers 0: read it with `slabTop`. */
export function flatSlabTopOffsetMm(slab: Slab): number {
  const p = slab.placement;
  if (p?.kind !== "area" || (p.slope && p.slope.rise !== 0) || !Number.isFinite(p.offsetMm)) return 0;
  return describedToTop(p.offsetMm, p.vertical, slab.thickness);
}

/** The top face as a plane, relative to the slab's level: flat slabs keep `flatSlabTopOffsetMm`. */
export function slabTop(slab: Slab): SlabTop {
  const first = slab.outline[0] ?? { x: 0, y: 0 };
  const gradient = slabSlopeGradient(slab);
  const p = slab.placement;
  if (!gradient || p?.kind !== "area" || !Number.isFinite(p.offsetMm)) return { topMm: flatSlabTopOffsetMm(slab), at: first };
  let low = first;
  let lowZ = Infinity;
  for (const q of slab.outline) {
    const z = q.x * gradient.x + q.y * gradient.y;
    if (z < lowZ) {
      lowZ = z;
      low = q;
    }
  }
  return { topMm: describedToTop(p.offsetMm, p.vertical, slab.thickness), at: low, tilt: { at: low, rise: gradient } };
}

/** Material queries exclude openings. Named constraints can still follow the plane across them. */
export function inSlabOpening(slab: Slab, point: Vec2): boolean {
  const p = slab.placement;
  return p?.kind === "area" && !!p.holes?.some((hole) => pointInOutline(point, hole));
}

/**
 * Plan overlap only, not a structural bearing check. A footprint spans
 * openings wholly inside it, partly covers an edge, or is clear of slab.
 */
export type FootprintOverOpening = "spans" | "partly" | "clear";

/** Clip the slab and each opening against the part's convex plan bounds.
 * A point-only part still uses its insertion point. No overlap returns null. */
export function footprintOverOpening(slab: Slab, point: Vec2, footprint: readonly Vec2[]): FootprintOverOpening | null {
  const p = slab.placement;
  if (p?.kind !== "area" || !p.holes?.length) return null;
  const signed = signedPolygonArea(footprint);
  const area = Math.abs(signed);
  if (!area) return inSlabOpening(slab, point) ? "clear" : null;
  const clip = signed > 0 ? footprint : [...footprint].reverse();
  const overlap = (ring: readonly Vec2[]): number => Math.abs(signedPolygonArea(clipPolygonToConvex(ring, clip)));
  // Numerical noise from clipping, never a minimum area of support.
  const epsilon = Math.max(1e-6, area * 1e-9);
  let voidArea = 0;
  let partial = false;
  for (const hole of p.holes) {
    const cut = overlap(hole);
    if (cut <= epsilon) continue;
    voidArea += cut;
    // A coincident edge leaves no slab under that side. Check every hole
    // the part overlaps, including holes away from its insertion point.
    if (hole.some((v) => !pointInOutline(v, clip) || distanceToOutline(v, clip) <= 1e-6)) partial = true;
  }
  if (!voidArea) return null;
  const covered = overlap(p.outline.length >= 3 ? p.outline : slab.outline);
  if (covered - voidArea <= epsilon) return "clear";
  return partial || covered < area - epsilon ? "partly" : "spans";
}

/** The slab's top at a plan point, mm above its level. The plane carries on past the outline. */
export function slabTopAt(slab: Slab, point: Vec2): number {
  const t = slabTop(slab);
  return tiltedZ(t.topMm, t.tilt, point);
}

/** The highest and lowest top over the slab's outline, mm above its level. */
export function slabTopRange(slab: Slab): { readonly lowMm: number; readonly highMm: number } {
  const t = slabTop(slab);
  if (!t.tilt || slab.outline.length === 0) return { lowMm: t.topMm, highMm: t.topMm };
  let lowMm = Infinity;
  let highMm = -Infinity;
  for (const q of slab.outline) {
    const z = tiltedZ(t.topMm, t.tilt, q);
    if (z < lowMm) lowMm = z;
    if (z > highMm) highMm = z;
  }
  return { lowMm, highMm };
}

function describedToTop(offsetMm: number, vertical: string, thickness: number): number {
  return offsetMm + (vertical === "bottom" ? thickness : vertical === "center" ? thickness / 2 : 0);
}
