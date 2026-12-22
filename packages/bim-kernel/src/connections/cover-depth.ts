import type { SurfaceProfilePiece } from "../registry/kind-row-faces";
import type { RunSegment } from "../routing/types";
import { orderedSurfaceProfile } from "../surfaces/profile";
import type { Vec2 } from "../types";
import { END_INVERT_KEY, segmentOuterDiameterMm, segmentVerticalOffsetMm, START_INVERT_KEY } from "./regimes/from-model";

/**
 * Surface cover-depth and trench-depth evaluation along a run segment.
 *
 * Given the ground's profile over the segment (`surfaceProfileAlong`), reads the cover at every
 * change of slope, so the least cover is found wherever it is. Without one, samples any
 * surface-elevation callback `surfaceElevationAt(xMm, yMm)` at even steps, which can miss a dip
 * between two steps. Either way callers can verify minimum cover above the outer crown and compute
 * excavation depths along sloped or vertically-offset segments without coupling the kernel to a
 * terrain pack. Cover is read above the segment's centreline in plan.
 */

export type SurfaceElevationFn = (xMm: number, yMm: number) => number | null;

export interface CoverDepthOptions {
  /** Horizontal sampling step along the segment, in mm (default: 1000 mm). */
  readonly sampleStepMm?: number;
  /** Explicit outer diameter (vertical envelope) in mm. Absent: reads `values["geometry.outer_diameter_mm"]` or `segment.size`. */
  readonly outerDiameterMm?: number;
  /** Minimum required cover above the outer crown, in mm. When omitted, `meetsMinCover` is `null`. */
  readonly minCoverMm?: number;
  /** The ground over the segment, as `surfaceProfileAlong(…, segment.start, segment.end)` returns it. Used instead of sampling, unless `invertAt` is given. */
  readonly surfaceProfile?: readonly SurfaceProfilePiece[];
  /** Invert elevations at the segment's two ends, in mm, straight between them. Absent: the segment's own. */
  readonly endInvertsMm?: { readonly startMm: number; readonly endMm: number };
  /** Custom invert elevation function `invertAt(t)` for `t` in [0, 1], in mm. It may bend anywhere, so the segment is sampled. */
  readonly invertAt?: (t: number) => number;
  /** Elevation of the segment's host level in mm, when `start.z`/`end.z` are relative to a non-zero level (default: 0). */
  readonly levelElevationMm?: number;
  /** Additional bedding allowance below the invert included in trench depth, in mm (default: 0). */
  readonly beddingDepthMm?: number;
}

export interface CoverDepthSample {
  /** Normalized parameter along the segment, in [0, 1]. */
  readonly t: number;
  /** Horizontal distance from `segment.start`, in mm. */
  readonly stationMm: number;
  /** Plan coordinate of the sample, in mm. */
  readonly pointMm: Vec2;
  /** Surface elevation at `pointMm` (mm), or `null` when outside surface coverage. */
  readonly surfaceElevationMm: number | null;
  /** Bottom-of-flow invert elevation at this sample, in mm. */
  readonly invertElevationMm: number;
  /** Outer crown (top of outer wall) elevation at this sample, in mm. */
  readonly crownElevationMm: number;
  /** Clear cover from surface down to outer crown (`surface - crown`), or `null` when surface is absent. */
  readonly coverMm: number | null;
  /** Trench depth from surface down to invert plus bedding (`surface - invert + bedding`), or `null` when surface is absent. */
  readonly trenchDepthMm: number | null;
}

export interface RunCoverDepthResult {
  readonly segmentId: string;
  readonly lengthMm: number;
  readonly outerDiameterMm: number;
  readonly minCoverMm: number | null;
  readonly maxCoverMm: number | null;
  readonly minCoverPointMm: Vec2 | null;
  readonly minCoverStationMm: number | null;
  readonly minTrenchDepthMm: number | null;
  readonly maxTrenchDepthMm: number | null;
  readonly minRequiredCoverMm: number | null;
  /** Length with missing or conflicting ground, in mm. An empty seam under 2 mm is taken for rounding. Sampled: every step with an end off the surface. */
  readonly uncoveredLengthMm: number;
  /** `false` if the cover is below the threshold anywhere it is known; else `null` if there is no threshold or any required height is unknown; else `true`. */
  readonly meetsMinCover: boolean | null;
  /** The even steps, or with a profile each change of slope and the middle of each stretch without a surface. */
  readonly samples: readonly CoverDepthSample[];
}

const DEFAULT_SAMPLE_STEP_MM = 1_000;
const EPS = 1e-6;
/** A cover short by less than this still meets the limit, in mm. Surfaces read a hair past their triangles' edges, which can lower a low line by a millionth of a triangle's own relief. */
const COVER_TOLERANCE_MM = 0.1;
/** Rounding can leave a segment's end or a seam this far off a surface it is meant to touch. Any longer gap still shows as 0.01 ft. */
const MIN_GAP_MM = 2;

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/**
 * Evaluate cover depth (surface to outer crown) and trench depth (surface to invert + bedding)
 * along `segment`: from `opts.surfaceProfile` when given, else by sampling `surfaceElevationAt`.
 */
export function evaluateRunCoverDepth(
  segment: RunSegment,
  surfaceElevationAt: SurfaceElevationFn,
  opts: CoverDepthOptions = {},
): RunCoverDepthResult {
  const dx = segment.end.x - segment.start.x;
  const dy = segment.end.y - segment.start.y;
  const lengthMm = Math.hypot(dx, dy);
  const odMm =
    opts.outerDiameterMm !== undefined && Number.isFinite(opts.outerDiameterMm) && opts.outerDiameterMm >= 0
      ? opts.outerDiameterMm
      : segmentOuterDiameterMm(segment);
  const beddingMm = opts.beddingDepthMm ?? 0;
  const levelZ = opts.levelElevationMm ?? 0;
  const vOff = segmentVerticalOffsetMm(segment);

  const explicitStartInv = finiteNumber(segment.values?.[START_INVERT_KEY]);
  const explicitEndInv = finiteNumber(segment.values?.[END_INVERT_KEY]);
  const hasExplicitInverts = explicitStartInv !== undefined && explicitEndInv !== undefined;

  const ends = opts.endInvertsMm;
  const invertAt = (t: number): number => {
    if (opts.invertAt) return opts.invertAt(t);
    if (ends) return ends.startMm + t * (ends.endMm - ends.startMm);
    if (hasExplicitInverts) return explicitStartInv + t * (explicitEndInv - explicitStartInv);
    const centerline = levelZ + vOff + segment.start.z + t * (segment.end.z - segment.start.z);
    return centerline - odMm / 2;
  };

  const samples: CoverDepthSample[] = [];
  let missingDepth = false;
  const read = (t: number, rawSurface: number | null): void => {
    const invertElevationMm = invertAt(t);
    const crownElevationMm = invertElevationMm + odMm;
    const surfaceElevationMm = rawSurface !== null && Number.isFinite(rawSurface) ? rawSurface : null;
    const cover = surfaceElevationMm === null ? null : finiteNumber(surfaceElevationMm - crownElevationMm) ?? null;
    const trenchDepth = surfaceElevationMm === null ? null : finiteNumber(surfaceElevationMm - invertElevationMm + beddingMm) ?? null;
    if (cover === null) missingDepth = true;
    samples.push({
      t,
      stationMm: t * lengthMm,
      pointMm: { x: segment.start.x + t * dx, y: segment.start.y + t * dy },
      surfaceElevationMm,
      invertElevationMm,
      crownElevationMm,
      coverMm: cover,
      trenchDepthMm: trenchDepth,
    });
  };

  let uncoveredLengthMm = 0;
  const profile = opts.invertAt === undefined && lengthMm > EPS ? opts.surfaceProfile : undefined;
  if (profile) {
    let reachedMm = 0;
    const gapUntil = (mm: number): void => {
      if (mm - reachedMm < MIN_GAP_MM) return;
      uncoveredLengthMm += mm - reachedMm;
      read((reachedMm + mm) / 2 / lengthMm, null);
    };
    for (const piece of orderedSurfaceProfile(profile, lengthMm)) {
      gapUntil(piece.fromMm);
      if (piece.conflicting || !Number.isFinite(piece.fromElevationMm) || !Number.isFinite(piece.toElevationMm)) {
        // This is an explicit conflict, not a tiny rounding seam. Neither
        // face can establish the true height, even at the ends of the span.
        uncoveredLengthMm += piece.toMm - piece.fromMm;
        read((piece.fromMm + piece.toMm) / 2 / lengthMm, null);
      } else {
        read(piece.fromMm / lengthMm, piece.fromElevationMm);
        read(piece.toMm / lengthMm, piece.toElevationMm);
      }
      reachedMm = piece.toMm;
    }
    gapUntil(lengthMm);
  } else {
    const stepMm = opts.sampleStepMm !== undefined && opts.sampleStepMm > 0 ? opts.sampleStepMm : DEFAULT_SAMPLE_STEP_MM;
    const intervals = lengthMm <= EPS ? 0 : Math.max(1, Math.ceil(lengthMm / stepMm));
    for (let i = 0; i <= intervals; i++) {
      const t = intervals === 0 ? 0 : i / intervals;
      read(t, surfaceElevationAt(segment.start.x + t * dx, segment.start.y + t * dy));
      if (i > 0 && (samples[i]?.coverMm === null || samples[i - 1]?.coverMm === null)) uncoveredLengthMm += lengthMm / intervals;
    }
  }

  let minCoverMm: number | null = null;
  let maxCoverMm: number | null = null;
  let minCoverPointMm: Vec2 | null = null;
  let minCoverStationMm: number | null = null;
  let minTrenchDepthMm: number | null = null;
  let maxTrenchDepthMm: number | null = null;
  for (const { coverMm, trenchDepthMm, pointMm, stationMm } of samples) {
    if (coverMm === null) continue;
    if (minCoverMm === null || coverMm < minCoverMm) {
      minCoverMm = coverMm;
      minCoverPointMm = pointMm;
      minCoverStationMm = stationMm;
    }
    if (maxCoverMm === null || coverMm > maxCoverMm) maxCoverMm = coverMm;
    if (trenchDepthMm === null) continue;
    if (minTrenchDepthMm === null || trenchDepthMm < minTrenchDepthMm) minTrenchDepthMm = trenchDepthMm;
    if (maxTrenchDepthMm === null || trenchDepthMm > maxTrenchDepthMm) maxTrenchDepthMm = trenchDepthMm;
  }

  const minRequiredCoverMm = opts.minCoverMm !== undefined && Number.isFinite(opts.minCoverMm) ? opts.minCoverMm : null;
  let meetsMinCover: boolean | null = null;
  if (minRequiredCoverMm !== null && minCoverMm !== null) {
    const deepEnough = minCoverMm + COVER_TOLERANCE_MM >= minRequiredCoverMm;
    if (!deepEnough) meetsMinCover = false;
    else if (!missingDepth && uncoveredLengthMm === 0) meetsMinCover = true;
  }

  return {
    segmentId: segment.id,
    lengthMm,
    outerDiameterMm: odMm,
    minCoverMm,
    maxCoverMm,
    minCoverPointMm,
    minCoverStationMm,
    minTrenchDepthMm,
    maxTrenchDepthMm,
    minRequiredCoverMm,
    uncoveredLengthMm,
    meetsMinCover,
    samples,
  };
}
