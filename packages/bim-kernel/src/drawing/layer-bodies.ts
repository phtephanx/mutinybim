import { ceilingReference, ceilingSlope, ceilingThicknessMm, isOpenToStructure } from "../ceilings/read";
import type { Ceiling } from "../ceilings/types";
import type { Tilt } from "../geometry";
import { slabTop } from "../placement/slab-top";
import { readSlabEdgeThickenings, type EdgeThickeningSegment } from "../placement/slab-edge-thickening";
import type { Slab, Vec2 } from "../types";

/**
 * Floor slabs and ceilings as bodies: a plan outline less its holes, pushed
 * from `z0` up to `z1`. A sloped one (a ramp, a sloped ceiling) is one plane
 * top and bottom, its thickness plumb. The mesh export and printed 3D views
 * both build their floors and ceilings from these, so a floor sits at the
 * same height and has the same holes in both. World millimetres.
 */
export interface LayerBody {
  readonly outline: readonly Vec2[];
  readonly holes: readonly (readonly Vec2[])[];
  /** Underside and top, mm above project zero (at the tilt's `at` point when sloped). */
  readonly z0: number;
  readonly z1: number;
  /** A sloped body: both faces rise along this plane. Absent: level. */
  readonly tilt?: Tilt;
}

/**
 * A slab's body: its top from `slabTop` above its level's floor (`floorMm`),
 * down its thickness, with its area placement's holes. Null when it has no
 * outline or no thickness.
 */
export function slabBody(el: Slab, floorMm: number): LayerBody | null {
  if (el.outline.length < 3 || !(el.thickness > 0)) return null;
  const holes = el.placement?.kind === "area" && el.placement.holes ? el.placement.holes : [];
  const t = slabTop(el);
  const top = floorMm + t.topMm;
  return { outline: el.outline, holes, z0: top - el.thickness, z1: top, ...(t.tilt ? { tilt: t.tilt } : {}) };
}

/**
 * A ceiling's body: from its underside, `heightMm` above its level's floor
 * (`levelMm`), up its thickness, along its plane when it slopes. Null when it
 * has no outline or marks an area open to structure.
 */
export function ceilingBody(c: Ceiling, levelMm: number): LayerBody | null {
  if (c.outline.length < 3 || isOpenToStructure(c)) return null;
  const z0 = levelMm + c.heightMm;
  const slope = ceilingSlope(c);
  const tilt: Tilt | undefined = slope
    ? {
        at: ceilingReference(c),
        rise: {
          x: Math.cos((slope.directionDeg * Math.PI) / 180) * slope.pitch,
          y: Math.sin((slope.directionDeg * Math.PI) / 180) * slope.pitch,
        },
      }
    : undefined;
  return { outline: c.outline, holes: c.holes ?? [], z0, z1: z0 + ceilingThicknessMm(c), ...(tilt ? { tilt } : {}) };
}

/**
 * One turned-down or thickened edge as a body: its bands (one per slab edge it
 * follows), hanging from the slab's underside. `underZ` is the
 * slab's underside and `bottomZ` the bottom, mm above project zero at the tilt's
 * `at` point when the slab slopes; the depth stays plumb below the underside.
 * Plans, sections, the mesh export and printed 3D views build from these.
 */
export interface EdgeThickeningBody {
  readonly id: string;
  readonly segments: readonly EdgeThickeningSegment[];
  readonly underZ: number;
  readonly bottomZ: number;
  readonly tilt?: Tilt;
}

/** A slab's resolved edge thickenings as bodies, hanging from its underside (`floorMm` as for `slabBody`). Empty when it has none or no body. */
export function slabEdgeBodies(el: Slab, floorMm: number): readonly EdgeThickeningBody[] {
  const read = readSlabEdgeThickenings(el);
  if (read.resolved.length === 0 || el.outline.length < 3 || !(el.thickness > 0)) return [];
  const t = slabTop(el);
  const under = floorMm + t.topMm - el.thickness;
  return read.resolved.map((r) => ({
    id: r.thickening.id,
    segments: r.segments,
    underZ: under,
    bottomZ: under - r.thickening.depthMm,
    ...(t.tilt ? { tilt: t.tilt } : {}),
  }));
}
