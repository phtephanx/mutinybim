import { to } from "@permitzip/bim-units";
import type { PlanGraphic, Vec2 } from "@permitzip/bim-kernel";
import type { GradingSurface, TinFace } from "./surfaces";

/**
 * Production major/minor contour extraction for `GradingSurface` TINs
 * (no elevation-line cap, chained & Chaikin-smoothed polylines, tangent-aligned
 * inline labels). Kept as a leaf module with type-only surface imports so
 * `surfaces.ts` can render contours without introducing a runtime cycle.
 */

const FT_MM = 304.8;
const M_MM = 1000;

export interface GradingContourOptions {
  /**
   * The model's units: they decide the label units and default intervals
   * (1 ft / 5 ft imperial, 0.25 m / 1 m metric). Absent: the surface's own
   * linear unit, as an imported LandXML file declares it.
   */
  readonly units?: "imperial" | "metric";
  /** Minor contour elevation step in mm (default 1 ft = 304.8 mm imperial, 0.25 m = 250 mm metric). */
  readonly minorIntervalMm?: number;
  /** Number of minor intervals per major index contour (default 5 imperial -> 5 ft, 4 metric -> 1.0 m). */
  readonly majorEvery?: number;
  /** Emit tangent-aligned inline elevation labels along contours (default true). */
  readonly includeLabels?: boolean;
  /** Emit outer TIN boundary outline (default true). */
  readonly includeBoundary?: boolean;
  /** Chaikin smoothing passes on chained contour polylines (default 1, 0 disables smoothing). */
  readonly smoothPasses?: number;
  /** Target spacing between repeated labels on long contour chains in model mm (default 25,000 mm). */
  readonly labelSpacingMm?: number;
  /** Minimum contour chain length in model mm required before placing a label (default 1,500 mm). */
  readonly minLabelChainLengthMm?: number;
  /** Label only major contours when true; default false (labels majors and sufficiently long minors). */
  readonly labelMajorsOnly?: boolean;
  /**
   * Added to the surface's model elevations before contours are chosen and
   * labelled (mm): project zero's reading in the site's vertical datum
   * (`civilElevationFrame`). Contours then fall on whole datum feet or metres
   * and labels print datum elevations. Default 0: project elevations.
   */
  readonly elevationOffsetMm?: number;
}

export interface GradingContourChain {
  /** The contour's model elevation (mm above project zero). */
  readonly elevationMm: number;
  /** The elevation its label prints (mm): `elevationMm` plus `elevationOffsetMm`. */
  readonly labelElevationMm: number;
  readonly isMajor: boolean;
  readonly label: string;
  readonly points: readonly Vec2[];
  readonly closed: boolean;
  readonly lengthMm: number;
}

interface PointMm {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export function surfacePointsMm(surface: GradingSurface): PointMm[] {
  return surface.points.map((p) => ({
    x: to(p.easting, "mm"),
    y: to(p.northing, "mm"),
    z: to(p.elevation, "mm"),
  }));
}

function isImperialSurface(surface: GradingSurface): boolean {
  return surface.linearUnit === "ft" || surface.linearUnit === "in";
}

function formatContourLabel(zMm: number, imperial: boolean, isExisting: boolean): string {
  const prefix = isExisting ? "EG" : "FG";
  if (imperial) {
    const feet = zMm / FT_MM;
    const rounded = Math.abs(feet - Math.round(feet)) < 0.01 ? String(Math.round(feet)) : feet.toFixed(1);
    return `${prefix} ${rounded}'`;
  }
  const metres = zMm / M_MM;
  const rounded = Math.abs(metres - Math.round(metres)) < 0.005 ? metres.toFixed(1) : metres.toFixed(2);
  return `${prefix} ${rounded}m`;
}

export function uprightRotationDeg(dx: number, dy: number): number {
  let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  deg = ((((deg + 180) % 360) + 360) % 360) - 180;
  if (deg > 90) deg -= 180;
  if (deg <= -90) deg += 180;
  return deg;
}

function contourLevelSegments(pts: readonly PointMm[], faces: readonly TinFace[], zLevel: number): [Vec2, Vec2][] {
  const out: [Vec2, Vec2][] = [];
  // Snap unit-conversion noise in elevation without changing XY chaining.
  const levelOffset = (p: PointMm): number => {
    const dz = p.z - zLevel;
    return Math.abs(dz) < 1e-6 ? 0 : dz;
  };
  const edgesOnLevel = new Set<string>();
  const xy = (p: PointMm): Vec2 => ({ x: p.x, y: p.y });
  const emitLevelEdge = (i: number, j: number, p: PointMm, q: PointMm): void => {
    if (Math.hypot(p.x - q.x, p.y - q.y) < 1e-2) return;
    // An index pair is the TIN edge, not an approximate geometric match.
    const [lo, hi] = i < j ? [i, j] : [j, i];
    const key = `${lo}:${hi}`;
    if (edgesOnLevel.has(key)) return;
    edgesOnLevel.add(key);
    out.push(i < j ? [xy(p), xy(q)] : [xy(q), xy(p)]);
  };
  const interp = (p: PointMm, q: PointMm, dp: number, dq: number): Vec2 | null => {
    if (dp === 0) return xy(p);
    if (dq === 0) return xy(q);
    if ((dp > 0 && dq > 0) || (dp < 0 && dq < 0)) return null;
    const t = -dp / (q.z - p.z);
    if (t < 0 || t > 1) return null;
    return { x: p.x + t * (q.x - p.x), y: p.y + t * (q.y - p.y) };
  };
  for (const f of faces) {
    const a = pts[f.a];
    const b = pts[f.b];
    const c = pts[f.c];
    if (!a || !b || !c) continue;
    const da = levelOffset(a), db = levelOffset(b), dc = levelOffset(c);
    if (da === 0 && db === 0) {
      // Flat triangle interiors do not define a contour.
      if (dc !== 0) emitLevelEdge(f.a, f.b, a, b);
      continue;
    }
    if (db === 0 && dc === 0) {
      emitLevelEdge(f.b, f.c, b, c);
      continue;
    }
    if (dc === 0 && da === 0) {
      emitLevelEdge(f.c, f.a, c, a);
      continue;
    }
    const hits: Vec2[] = [];
    for (const [p, q, dp, dq] of [
      [a, b, da, db],
      [b, c, db, dc],
      [c, a, dc, da],
    ] as const) {
      const h = interp(p, q, dp, dq);
      if (h && !hits.some((prev) => Math.hypot(prev.x - h.x, prev.y - h.y) < 1e-2)) hits.push(h);
    }
    if (hits.length === 2 && hits[0] && hits[1]) {
      out.push([hits[0], hits[1]]);
    }
  }
  return out;
}

function ptKey(p: Vec2): string {
  // 1 mm quantization for segment chaining.
  return `${Math.round(p.x)}:${Math.round(p.y)}`;
}

function chainContourSegments(segments: readonly [Vec2, Vec2][]): { readonly points: Vec2[]; readonly closed: boolean }[] {
  if (segments.length === 0) return [];
  const adj = new Map<string, number[]>();
  const addAdj = (k: string, idx: number): void => {
    const list = adj.get(k);
    if (list) list.push(idx);
    else adj.set(k, [idx]);
  };

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    addAdj(ptKey(seg[0]), i);
    addAdj(ptKey(seg[1]), i);
  }

  const used = new Uint8Array(segments.length);
  const chains: { readonly points: Vec2[]; readonly closed: boolean }[] = [];

  const nextFrom = (endPt: Vec2): { readonly segIdx: number; readonly nextPt: Vec2 } | null => {
    const candidates = adj.get(ptKey(endPt));
    if (!candidates) return null;
    for (const idx of candidates) {
      if (used[idx]) continue;
      const seg = segments[idx]!;
      const d0 = Math.hypot(seg[0].x - endPt.x, seg[0].y - endPt.y);
      const d1 = Math.hypot(seg[1].x - endPt.x, seg[1].y - endPt.y);
      if (d0 <= 2) return { segIdx: idx, nextPt: seg[1] };
      if (d1 <= 2) return { segIdx: idx, nextPt: seg[0] };
    }
    return null;
  };

  for (let i = 0; i < segments.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const seed = segments[i]!;
    const pts: Vec2[] = [seed[0], seed[1]];

    for (;;) {
      const tail = pts[pts.length - 1]!;
      const step = nextFrom(tail);
      if (!step) break;
      used[step.segIdx] = 1;
      pts.push(step.nextPt);
    }

    const prefix: Vec2[] = [];
    let head = pts[0]!;
    for (;;) {
      const step = nextFrom(head);
      if (!step) break;
      used[step.segIdx] = 1;
      prefix.push(step.nextPt);
      head = step.nextPt;
    }

    const full = prefix.length > 0 ? [...prefix.reverse(), ...pts] : pts;
    const first = full[0]!;
    const last = full[full.length - 1]!;
    const closed = full.length >= 4 && Math.hypot(first.x - last.x, first.y - last.y) <= 2;
    if (closed) full.pop();
    chains.push({ points: full, closed });
  }

  return chains;
}

function chaikinSmooth(points: readonly Vec2[], closed: boolean, passes: number): Vec2[] {
  if (passes <= 0 || points.length < 3) return [...points];
  let curr = [...points];
  for (let pass = 0; pass < passes; pass++) {
    const next: Vec2[] = [];
    const n = curr.length;
    if (closed) {
      for (let i = 0; i < n; i++) {
        const a = curr[i]!;
        const b = curr[(i + 1) % n]!;
        next.push({ x: 0.75 * a.x + 0.25 * b.x, y: 0.75 * a.y + 0.25 * b.y });
        next.push({ x: 0.25 * a.x + 0.75 * b.x, y: 0.25 * a.y + 0.75 * b.y });
      }
    } else {
      next.push(curr[0]!);
      for (let i = 0; i < n - 1; i++) {
        const a = curr[i]!;
        const b = curr[i + 1]!;
        next.push({ x: 0.75 * a.x + 0.25 * b.x, y: 0.75 * a.y + 0.25 * b.y });
        next.push({ x: 0.25 * a.x + 0.75 * b.x, y: 0.25 * a.y + 0.75 * b.y });
      }
      next.push(curr[n - 1]!);
    }
    curr = next;
  }
  return curr;
}

function polylineLength(points: readonly Vec2[], closed: boolean): number {
  if (points.length < 2) return 0;
  let total = 0;
  const count = closed ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    total += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return total;
}

function pointAndTangentAtDistance(
  points: readonly Vec2[],
  closed: boolean,
  targetDist: number,
): { readonly at: Vec2; readonly rotationDeg: number } | null {
  if (points.length < 2) return null;
  const count = closed ? points.length : points.length - 1;
  let acc = 0;
  for (let i = 0; i < count; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    if (acc + len >= targetDist || i === count - 1) {
      const t = Math.max(0, Math.min(1, (targetDist - acc) / len));
      return {
        at: { x: a.x + t * dx, y: a.y + t * dy },
        rotationDeg: uprightRotationDeg(dx, dy),
      };
    }
    acc += len;
  }
  return null;
}

/** Edges belonging to only one triangle, including the edges of holes. */
export function tinBoundaryEdges(faces: readonly TinFace[]): { a: number; b: number; face: TinFace }[] {
  const counts = new Map<string, { a: number; b: number; face: TinFace; count: number }>();
  const addEdge = (u: number, v: number, face: TinFace): void => {
    const lo = Math.min(u, v);
    const hi = Math.max(u, v);
    const key = `${lo}:${hi}`;
    const hit = counts.get(key);
    if (hit) hit.count += 1;
    else counts.set(key, { a: lo, b: hi, face, count: 1 });
  };
  for (const f of faces) {
    addEdge(f.a, f.b, f);
    addEdge(f.b, f.c, f);
    addEdge(f.c, f.a, f);
  }
  return [...counts.values()].filter(e => e.count === 1);
}

/**
 * Extract all major and minor smoothed contour chains from a `GradingSurface`
 * with NO 24-line truncation cap.
 */
export function extractGradingContourChains(
  surface: GradingSurface,
  options?: GradingContourOptions,
): readonly GradingContourChain[] {
  if (surface.points.length === 0 || surface.faces.length === 0) return [];
  const imperial = options?.units !== undefined ? options.units === "imperial" : isImperialSurface(surface);
  const minorIntervalMm = options?.minorIntervalMm ?? (imperial ? FT_MM : 250);
  if (!Number.isFinite(minorIntervalMm) || minorIntervalMm <= 1e-3) return [];
  const majorEvery = Math.max(1, Math.round(options?.majorEvery ?? (imperial ? 5 : 4)));
  const smoothPasses = Math.max(0, Math.min(3, Math.round(options?.smoothPasses ?? 1)));

  const pts = surfacePointsMm(surface);
  const offsetMm = Number.isFinite(options?.elevationOffsetMm) ? (options?.elevationOffsetMm ?? 0) : 0;
  // Contour levels are chosen on the printed (datum) elevations, then cut at the model elevation underneath.
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of pts) {
    const z = p.z + offsetMm;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minZ) || !Number.isFinite(maxZ)) return [];

  const isExisting = surface.role === "existing";
  const firstIdx = Math.ceil((minZ + 1e-3) / minorIntervalMm);
  const lastIdx = Math.floor((maxZ - 1e-3) / minorIntervalMm);
  if (lastIdx < firstIdx) return [];

  const chains: GradingContourChain[] = [];
  for (let idx = firstIdx; idx <= lastIdx; idx++) {
    const labelZMm = idx * minorIntervalMm;
    const zMm = labelZMm - offsetMm;
    const isMajor = ((idx % majorEvery) + majorEvery) % majorEvery === 0;
    const segs = contourLevelSegments(pts, surface.faces, zMm);
    if (segs.length === 0) continue;
    const rawChains = chainContourSegments(segs);
    const label = formatContourLabel(labelZMm, imperial, isExisting);
    for (const raw of rawChains) {
      const smoothed = chaikinSmooth(raw.points, raw.closed, smoothPasses);
      const len = polylineLength(smoothed, raw.closed);
      if (len < 1e-3) continue;
      chains.push({
        elevationMm: zMm,
        labelElevationMm: labelZMm,
        isMajor,
        label,
        points: smoothed,
        closed: raw.closed,
        lengthMm: len,
      });
    }
  }
  return chains;
}

/**
 * Production major/minor contour `PlanGraphic[]` renderer with NO 24-line cap,
 * distinct major (`medium`) vs minor (`thin`) pens, halftone dashed EG vs solid FG,
 * and tangent-aligned inline elevation labels along smoothed contour chains.
 */
export function extractGradingContours(
  surface: GradingSurface,
  options?: GradingContourOptions,
): readonly PlanGraphic[] {
  const pts = surfacePointsMm(surface);
  if (pts.length === 0 || surface.faces.length === 0) return [];
  const isExisting = surface.role === "existing";
  const includeBoundary = options?.includeBoundary !== false;
  const includeLabels = options?.includeLabels !== false;
  const labelMajorsOnly = options?.labelMajorsOnly === true;
  const labelSpacingMm = Math.max(2000, options?.labelSpacingMm ?? 25_000);
  const minLabelChainLengthMm = Math.max(100, options?.minLabelChainLengthMm ?? 1500);

  const graphics: PlanGraphic[] = [];

  if (includeBoundary) {
    for (const edge of tinBoundaryEdges(surface.faces)) {
      const a = pts[edge.a], b = pts[edge.b];
      if (!a || !b) continue;
      graphics.push({
        form: "line",
        a: { x: a.x, y: a.y },
        b: { x: b.x, y: b.y },
        pen: isExisting ? "thin" : "medium",
        ...(isExisting ? { dash: "dashed", tone: "halftone" as const } : {}),
      });
    }
  }

  const chains = extractGradingContourChains(surface, options);
  for (const chain of chains) {
    graphics.push({
      form: "polyline",
      points: chain.points,
      closed: chain.closed,
      pen: chain.isMajor ? "medium" : "thin",
      ...(isExisting ? { dash: "dashed", tone: "halftone" as const } : {}),
    });

    if (!includeLabels) continue;
    if (labelMajorsOnly && !chain.isMajor) continue;
    if (chain.lengthMm < minLabelChainLengthMm) continue;

    const labelCount = Math.max(1, Math.floor(chain.lengthMm / labelSpacingMm));
    const step = chain.lengthMm / labelCount;
    for (let k = 0; k < labelCount; k++) {
      const dist = (k + 0.5) * step;
      const sample = pointAndTangentAtDistance(chain.points, chain.closed, dist);
      if (!sample) continue;
      graphics.push({
        form: "text",
        at: sample.at,
        text: chain.label,
        heightMm: chain.isMajor ? 2.0 : 1.6,
        rotationDeg: sample.rotationDeg,
        anchor: "middle",
        ...(chain.isMajor ? { bold: true } : {}),
      });
    }
  }

  return graphics;
}
