import { gradingSurfaceQuery, GRADING_SURFACE_KIND } from "./surfaces";
import { footprintRise } from "./swept-footprint";
import { z } from "zod";
import { asElementId, type BimElement, type Vec2 } from "@permitzip/bim-kernel";
import { sampleSurfaceAlongPath } from "@permitzip/bim-pack/runtime";
import type { DesignVehicleSpec, SweptPathResult } from "./swept-path";

// The existing swept-path template approximates wheel spacing from body width.
export const SWEPT_PATH_TRACK_RATIO = 0.88;
const FT = 304.8;
const angle = z.number().finite().min(0).lt(90).optional();
const threshold = z.number().finite().nonnegative().optional();
export const sweptPathLimitsSchema = z.object({
  groundClearanceMm: threshold,
  approachAngleDeg: angle,
  departureAngleDeg: angle,
  maxGradePct: threshold,
  maxCrossSlopePct: threshold,
});
export type SweptPathLimits = Readonly<z.infer<typeof sweptPathLimitsSchema>>;
export const sweptPathTerrainSchema = sweptPathLimitsSchema.extend({
  surfaceId: z.string().trim().min(1).max(120),
}).strict();
export type SweptPathTerrainOptions = Readonly<z.infer<typeof sweptPathTerrainSchema>>;

type ConflictKind = "grade_exceeded" | "cross_slope_exceeded" | "high_centred"
  | "front_overhang_strike" | "rear_overhang_strike" | "off_surface" | "ambiguous_surface";

export interface SweptPathTerrainConflict {
  readonly kind: ConflictKind;
  readonly stationMm: number;
  readonly body: "tractor" | "trailer";
  readonly surfaceId: string;
  /** Negative vertical shortfall. Missing or conflicting ground has no measurable margin. */
  readonly marginMm: number | null;
}

interface BodyReport {
  /** Signed worst track, positive forward or left respectively. */
  readonly gradePct: number;
  readonly crossSlopePct: number;
  /** Minimum vertical margins at the solved pose. Null when the limit or end does not apply. */
  readonly breakOverMarginMm: number | null;
  readonly approachMarginMm: number | null;
  readonly departureMarginMm: number | null;
}

interface Station {
  readonly stationMm: number;
  readonly evaluated: boolean;
  readonly tractor: BodyReport | null;
  readonly trailer?: BodyReport | null;
}

export interface SweptPathTerrainResult {
  readonly surfaceId: string;
  readonly limits: SweptPathLimits;
  /** Absolute peak over covered stations and both spans, null without measurements. */
  readonly peakGradePct: number | null;
  readonly stations: readonly Station[];
  readonly conflicts: readonly SweptPathTerrainConflict[];
  readonly status: "PASS" | "CONFLICT" | "NOT_EVALUATED";
  readonly pass: boolean;
}

type Dimensions = Pick<DesignVehicleSpec, "widthFt" | "wheelbaseFt" | "frontOverhangFt" | "rearOverhangFt">;
type Support = (point: Vec2) => number;
const worst = (a: number, b: number) => Math.abs(a) >= Math.abs(b) ? a : b;

// Rotate the overhang line with the vehicle pitch. Beyond vertical there is no
// intersection with terrain ahead of that axle in the direction being tested.
function overhangHeight(run: number, pitch: number, degrees: number): number {
  const a = Math.atan(pitch) + degrees * Math.PI / 180;
  return a >= Math.PI / 2 ? Infinity : run * Math.tan(a);
}

/**
 * Sample one rigid span in its own heading. A trailer rests on the tractor's
 * interpolated support at the kingpin, never on a fictitious wheel there.
 * The same specified clearance applies to both spans. Angles apply only to
 * the leading and trailing ends of the combination.
 */
function checkBody(
  dims: Dimensions, rear: Vec2, heading: number, hitch: Support | undefined, last: boolean,
  limits: SweptPathLimits, sample: (path: Vec2[]) => number[],
  terrain: ReturnType<typeof gradingSurfaceQuery>,
  flag: (kind: ConflictKind, marginMm: number) => void,
): { report: BodyReport; support: Support } | "off_surface" | "ambiguous_surface" {
  const length = dims.wheelbaseFt * FT;
  const track = dims.widthFt * FT * SWEPT_PATH_TRACK_RATIO;
  const frontEnd = dims.frontOverhangFt * FT;
  const rearEnd = dims.rearOverhangFt * FT;
  if (![length, track, frontEnd, rearEnd].every(Number.isFinite) || length <= 0 || track <= 0 || frontEnd < 0 || rearEnd < 0) {
    throw new RangeError("Terrain checks require positive wheelbase and track width and non-negative overhangs.");
  }
  const c = Math.cos(heading), s = Math.sin(heading);
  const point = (x: number, y: number): Vec2 => ({ x: rear.x + x * c - y * s, y: rear.y + x * s + y * c });

  // Match the plan solver's 300 mm spacing or finer. Include both axles,
  // the exact midpoint, both tips and the intervening overhang profiles.
  const offsets: number[] = [];
  for (const [a, b] of [[-rearEnd, 0], [0, length / 2], [length / 2, length], [length, length + frontEnd]] as const) {
    const n = Math.ceil((b - a) / 300);
    for (let i = 0; i < n; i++) offsets.push(a + (b - a) * i / n);
  }
  offsets.push(length + frontEnd);
  const ys = [-track / 2, 0, track / 2];
  const positions = offsets.flatMap(x => ys.map(y => ({ x, y })));
  // Also cover the bumper corners beyond the wheel tracks.
  const edge = dims.widthFt * FT / 2;
  for (const y of [-edge, edge]) positions.push({ x: -rearEnd, y }, { x: length + frontEnd, y });
  const path = positions.map(({ x, y }) => point(x, y));
  const z = sample(path);
  // The kernel omits uncovered samples. Never close up a gap by reindexing.
  if (z.length !== path.length) return "off_surface";
  const axle = (x: number, support?: Support) => {
    const i = offsets.indexOf(x) * 3;
    const right = support ? support(path[i]!) : z[i]!;
    const left = support ? support(path[i + 2]!) : z[i + 2]!;
    return { mid: (left + right) / 2, slope: (left - right) / track };
  };
  const r = axle(0), f = axle(length, hitch);
  const support = (p: Vec2) => {
    const dx = p.x - rear.x, dy = p.y - rear.y;
    const t = (dx * c + dy * s) / length;
    const y = dy * c - dx * s;
    return (1 - t) * (r.mid + y * r.slope) + t * (f.mid + y * f.slope);
  };
  const cross = worst(r.slope, f.slope);
  let grade = 0, rise = 0, approach = Infinity, departure = Infinity;
  for (const [i, { x, y }] of positions.entries()) {
    const start = r.mid + y * r.slope, end = f.mid + y * f.slope;
    const pitch = (end - start) / length;
    const ground = z[i]!;
    if (x === 0 && Math.abs(y) <= track / 2) grade = worst(grade, pitch);
    if (x >= 0 && x <= length) {
      rise = Math.max(rise, ground - (start + pitch * x));
    } else if (x > length && !hitch && limits.approachAngleDeg !== undefined) {
      approach = Math.min(approach, end + overhangHeight(x - length, pitch, limits.approachAngleDeg) - ground);
    } else if (x < 0 && last && limits.departureAngleDeg !== undefined) {
      departure = Math.min(departure, start + overhangHeight(-x, -pitch, limits.departureAngleDeg) - ground);
    }
  }
  if (terrain) {
    const peak = footprintRise(terrain, rear, heading, length, edge, rearEnd, frontEnd, support);
    if (peak === null) return "off_surface";
    if (peak === "ambiguous_surface") return peak;
    rise = Math.max(rise, peak);
  }
  const clearance = limits.groundClearanceMm === undefined ? null : limits.groundClearanceMm - rise;
  if (limits.maxGradePct !== undefined) flag("grade_exceeded", (limits.maxGradePct / 100 - Math.abs(grade)) * length);
  if (limits.maxCrossSlopePct !== undefined) flag("cross_slope_exceeded", (limits.maxCrossSlopePct / 100 - Math.abs(cross)) * track);
  if (clearance !== null) flag("high_centred", clearance);
  flag("front_overhang_strike", approach);
  flag("rear_overhang_strike", departure);
  return {
    support,
    report: {
      gradePct: grade * 100, crossSlopePct: cross * 100, breakOverMarginMm: clearance,
      approachMarginMm: Number.isFinite(approach) ? approach : null,
      departureMarginMm: Number.isFinite(departure) ? departure : null,
    },
  };
}

/** Read-only terrain screen at solved poses. PASS covers only supplied limits
 * at these stations. It cannot establish continuous clearance or suspension response. */
export function evaluateSweptPathTerrain(
  result: SweptPathResult, elements: Readonly<Record<string, BimElement>>, opts: SweptPathTerrainOptions,
): SweptPathTerrainResult {
  const { surfaceId, ...overrides } = sweptPathTerrainSchema.parse(opts);
  const vehicle = result.vehicle;
  // An absent project value inherits the vehicle limit. A numeric zero is explicit.
  const limits = sweptPathLimitsSchema.parse(vehicle);
  for (const key of sweptPathLimitsSchema.keyof().options) {
    const value = overrides[key];
    if (value !== undefined) limits[key] = value;
  }
  const configured = Object.values(limits).some(v => v !== undefined);
  const conflicts: SweptPathTerrainConflict[] = [];
  const elementId = asElementId(surfaceId);
  const selected = elements[elementId];
  const terrain = selected && String(selected.kind) === GRADING_SURFACE_KIND ? gradingSurfaceQuery(selected) : null;
  // Batch explicit vertices in one kernel query per span, without resampling
  // the connecting zigzag or scanning other (e.g. existing) surfaces.
  const sample = (path: Vec2[]) => sampleSurfaceAlongPath(elements, path, Number.MAX_VALUE, {
    elementId, includeSlope: false,
  }).map(p => p.elevationMm);

  const stations = result.poses.map((pose): Station => {
    const { stationMm, trailerCorners } = pose;
    const flag = (body: SweptPathTerrainConflict["body"]) => (kind: ConflictKind, marginMm: number) => {
      if (marginMm < -1e-6) conflicts.push({ stationMm, body, surfaceId, kind, marginMm });
    };
    const tractorCheck = checkBody(vehicle, pose.rearAxle, pose.headingRad, undefined, !vehicle.trailer, limits, sample, terrain, flag("tractor"));
    const tractor = typeof tractorCheck === "string" ? null : tractorCheck;
    let unavailable: ConflictKind = typeof tractorCheck === "string" ? tractorCheck : "off_surface";
    let trailer: BodyReport | null = null;
    if (vehicle.trailer && tractor && trailerCorners) {
      const [fl, , rr, rl] = trailerCorners;
      const heading = Math.atan2(fl.y - rl.y, fl.x - rl.x);
      const overhang = vehicle.trailer.rearOverhangFt * FT;
      const rear = {
        x: (rl.x + rr.x) / 2 + overhang * Math.cos(heading),
        y: (rl.y + rr.y) / 2 + overhang * Math.sin(heading),
      };
      const trailerCheck = checkBody(vehicle.trailer, rear, heading, tractor.support, true, limits, sample, terrain, flag("trailer"));
      if (typeof trailerCheck === "string") unavailable = trailerCheck;
      else trailer = trailerCheck.report;
    }
    const covered = !!tractor && (!vehicle.trailer || !!trailer);
    if (!covered) conflicts.push({
      stationMm, body: tractor ? "trailer" : "tractor", surfaceId, kind: unavailable, marginMm: null,
    });
    return { stationMm, evaluated: covered && configured, tractor: tractor?.report ?? null, ...(vehicle.trailer ? { trailer } : {}) };
  });
  const incomplete = !stations.length || stations.some(p => !p.evaluated);
  const status = conflicts.some(c => c.marginMm !== null) ? "CONFLICT" : incomplete ? "NOT_EVALUATED" : "PASS";
  let peakGradePct: number | null = null;
  for (const station of stations) {
    if (station.evaluated && station.tractor) {
      peakGradePct = Math.max(peakGradePct ?? 0, Math.abs(station.tractor.gradePct), Math.abs(station.trailer?.gradePct ?? 0));
    }
  }
  return { surfaceId, limits, stations, conflicts, status, peakGradePct, pass: status === "PASS" };
}
