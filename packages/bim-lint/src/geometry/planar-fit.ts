// SPDX-License-Identifier: Apache-2.0
import { add, areaRingsProblem, uncoveredPolygonPieces, clipPolygonToConvex, dot, pointInPolygon, scale, signedPolygonArea, sub, tiltedZ, type Tilt, type Vec2 } from "@permitzip/bim-kernel";
import { convexHull2 } from "../shapes";
import { loftConvex, type Convex } from "./convex";

/** A solid between two parallel planes, with plumb sides. World millimetres. */
export interface PlanarPlate {
  readonly outline: readonly Vec2[];
  readonly z0: number;
  readonly z1: number;
  readonly tilt?: Tilt;
}

/** Plumb openings remove material through both faces. */
export interface CutPlate extends PlanarPlate {
  readonly holes?: readonly (readonly Vec2[])[];
}

function regions(plate: CutPlate): readonly (readonly Vec2[])[] | null {
  if (!plate.holes?.length) return [plate.outline];
  if (areaRingsProblem(plate.outline, plate.holes)) return null;
  return uncoveredPolygonPieces(plate.outline, plate.holes);
}

/** Keep the uncut convex fast path. Never bridge an opening with a hull. */
export function plateSolids(plate: CutPlate): Convex[] | null {
  const pieces = regions(plate);
  return pieces?.length ? pieces.map(outline => plateSolid({ ...plate, outline })) : null;
}

const EPS_MM = 1e-6;

/** Accept only a convex boundary in cyclic order. Never fill a notch or a crossed ring. */
export function convexBoundary(points: readonly Vec2[]): Vec2[] | null {
  if (points.length < 3 || points.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return null;
  const hull = convexHull2(points);
  const n = hull.length;
  if (n !== points.length || n < 3) return null;
  const start = hull.findIndex(p => p.x === points[0]!.x && p.y === points[0]!.y);
  const follows = (step: number) => points.every((p, i) => {
    const q = hull[(start + step * i + n) % n]!;
    return q.x === p.x && q.y === p.y;
  });
  if (!follows(1) && !follows(-1)) return null;
  const area = signedPolygonArea(hull.map(p => sub(p, hull[0]!)));
  return Number.isFinite(area) && area > 1e-6 ? hull : null;
}

export function plateSolid(plate: PlanarPlate): Convex {
  const ring = (z: number) => plate.outline.map(p => ({ ...p, z: tiltedZ(z, plate.tilt, p) }));
  const loft = loftConvex(ring(plate.z0), ring(plate.z1), { preserveDirections: true });
  // Plumb sides have horizontal normals. Both caps share a known plane
  // direction even when the first three corners are nearly collinear.
  const rise = plate.tilt?.rise ?? { x: 0, y: 0 };
  const norm = Math.hypot(rise.x, rise.y, 1);
  const cap = { x: -rise.x / norm, y: -rise.y / norm, z: 1 / norm };
  return { ...loft, normals: [cap, ...loft.normals.filter(n => n.z === 0)] };
}

export interface PlanarGap {
  /** Fraction of the requested area covered by both opposing faces. */
  readonly coverage: number;
  readonly fullCoverage: boolean;
  readonly interfaceAreaM2: number;
  readonly coveredAreaM2: number;
  readonly minGapMm?: number;
  readonly maxGapMm?: number;
}

/**
 * Signed separation along A's outward normal, positive in air. The patch is
 * given in plan on A. Project B onto that same plane before checking coverage.
 * Convex containment reduces to all vertices. The gap between planes is affine,
 * so its extrema on the common polygon also occur at vertices, without sampling.
 */
export function planarGap(a: CutPlate, b: CutPlate, face: "top" | "underside", patch: readonly Vec2[]): PlanarGap | null {
  const up = face === "top";
  const az = (p: Vec2) => tiltedZ(up ? a.z1 : a.z0, a.tilt, p);
  const bz = (p: Vec2) => tiltedZ(up ? b.z0 : b.z1, b.tilt, p);
  const rise = a.tilt?.rise ?? { x: 0, y: 0 };
  const norm = Math.hypot(1, rise.x, rise.y);
  const denom = 1 + dot(rise, b.tilt?.rise ?? { x: 0, y: 0 });
  if (!(denom > 1e-9) || !Number.isFinite(denom)) return null; // No opposing face.
  const project = (p: Vec2) => add(p, scale(rise, (bz(p) - az(p)) / (norm * norm)));
  const projected = b.outline.map(project);
  const clip = convexBoundary(patch);
  const source = convexBoundary(a.outline);
  const target = convexBoundary(projected);
  if (!clip || !source || !target) return null;
  const area = (poly: readonly Vec2[]) => Math.abs(signedPolygonArea(poly.map(p => sub(p, patch[0]!))));
  const patchArea = area(patch);
  const interfaceAreaM2 = patchArea * norm / 1e6;
  const left = regions(a), right = regions(b);
  if (!left?.length || !right?.length) return null;
  // The opposing face and its openings must undergo the same projection.
  // Check holes independently of rounded coverage, including holes wholly inside the patch.
  const fullCoverage = patch.every(p => pointInPolygon(p, source, EPS_MM) && pointInPolygon(p, target, EPS_MM))
    && !a.holes?.some(h => area(clipPolygonToConvex(h, clip)) > 0)
    && !b.holes?.some(h => area(clipPolygonToConvex(h.map(project), clip)) > 0);
  const common: Vec2[][] = [];
  if (fullCoverage) common.push([...patch]);
  else {
    // Intersect disjoint material cells. An opening through both faces is only subtracted once.
    const targets = right.map(r => convexBoundary(r.map(project)));
    for (const ring of left) {
      const outline = convexBoundary(ring);
      if (!outline) return null;
      const onSource = clipPolygonToConvex(patch, outline);
      if (area(onSource) === 0) continue;
      for (const other of targets) {
        if (!other) return null;
        const piece = clipPolygonToConvex(onSource, other);
        if (area(piece) > 0) common.push(piece);
      }
    }
  }
  const coverage = fullCoverage ? 1 : Math.min(1, common.reduce((sum, poly) => sum + area(poly), 0) / patchArea);
  if (!Number.isFinite(coverage) || !Number.isFinite(interfaceAreaM2) || interfaceAreaM2 <= 0) return null;
  const areas = { fullCoverage, coverage, interfaceAreaM2, coveredAreaM2: coverage * interfaceAreaM2 };
  if (!coverage) return areas;
  let minGapMm = Infinity, maxGapMm = -Infinity;
  for (const piece of common) for (const p of piece) {
    const gap = (up ? 1 : -1) * (bz(p) - az(p)) * norm / denom;
    if (!Number.isFinite(gap)) return null;
    minGapMm = Math.min(minGapMm, gap);
    maxGapMm = Math.max(maxGapMm, gap);
  }
  return { ...areas, minGapMm, maxGapMm };
}
