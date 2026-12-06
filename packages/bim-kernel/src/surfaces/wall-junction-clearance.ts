// SPDX-License-Identifier: Apache-2.0
import { polygonBounds, signedPolygonArea } from "../drawing/polygon-clip";
import { wallBodyProfile } from "../placement/surface-bind";
import { selfIntersects } from "../spaces/space-geometry";
import type { BimElement, Vec2, Wall, WallBodyPoint } from "../types";
import { elementLevel } from "./faces";

export interface WallJunctionWitness {
  readonly stationMm: number;
  /** The point on the wall section used for the measurement. */
  readonly point: Vec2;
  readonly offAxis: boolean;
  /** Face elevation plus the saved binding offset, minus the stored wall elevation. */
  readonly deltaMm: number;
}

export interface JunctionClearance<W extends WallJunctionWitness> {
  readonly low: W | null;
  readonly high: W | null;
}

type Elements = Readonly<Record<string, BimElement>>;
const EPS_MM = 1e-6;
export const NO_JUNCTION = { low: null, high: null } as const;

interface BoundSurface {
  readonly outline: readonly Vec2[];
  readonly holes?: readonly (readonly Vec2[])[];
  /** Piecewise-affine domains, requested only after the outline reaches the wall. */
  facets(): readonly (readonly Vec2[])[] | null | undefined;
  faceAt(p: Vec2): number | undefined;
  readonly offsetMm: number;
}

// Element outlines and the facet polygons supplied by a pack are immutable model geometry.
const ringValidity = new WeakMap<readonly Vec2[], boolean>();

/** An affine lateral coordinate in the wall's local station/lateral frame. */
interface Boundary {
  readonly anchor: Vec2;
  readonly slope: number;
}
interface Edge extends Boundary {
  readonly until: number;
}
interface Ring {
  readonly points: readonly Vec2[];
  readonly edges: readonly Edge[];
  readonly verticalCuts: readonly number[];
  readonly bounds: { readonly min: Vec2; readonly max: Vec2 };
}
type Section = readonly [Boundary, Boundary];

const sideAt = ({ anchor, slope }: Boundary, station: number) => anchor.y + (station - anchor.x) * slope;
const parallel = (lateral: number): Boundary => ({ anchor: { x: 0, y: lateral }, slope: 0 });
const AXIS = parallel(0);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const finitePoint = ({ x, y }: Vec2) => Number.isFinite(x) && Number.isFinite(y);

function validRing(points: readonly Vec2[]): boolean {
  const cached = ringValidity.get(points);
  if (cached !== undefined) return cached;
  let valid = false;
  if (points.length >= 3 && points.every(finitePoint)) {
    const origin = points[0]!;
    const area = signedPolygonArea(points.map(({ x, y }) => ({ x: x - origin.x, y: y - origin.y })));
    valid = Number.isFinite(area) && area !== 0 && !selfIntersects(points);
  }
  ringValidity.set(points, valid);
  return valid;
}

function ringOf(outline: readonly Vec2[], toLocal: (p: Vec2) => Vec2, length: number, halfWidth: number): Ring | null {
  const points = outline.map(toLocal);
  const bounds = polygonBounds(points);
  if (!bounds || !finitePoint(bounds.min) || !finitePoint(bounds.max) ||
      bounds.max.x <= 0 || bounds.min.x >= length || bounds.max.y < -halfWidth || bounds.min.y > halfWidth) return null;
  const edges: Edge[] = [];
  const verticalCuts: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!, b = points[(i + 1) % points.length]!;
    const [anchor, end] = a.x <= b.x ? [a, b] : [b, a];
    const run = end.x - anchor.x;
    if (run <= EPS_MM) {
      // These edges cannot participate in parity, but a ridge or end can cross the whole wall strip at one station.
      if (Math.min(anchor.y, end.y) <= halfWidth && Math.max(anchor.y, end.y) >= -halfWidth) verticalCuts.push(anchor.x);
      continue;
    }
    const slope = (end.y - anchor.y) / run;
    if (!Number.isFinite(slope)) return null;
    edges.push({ anchor, until: end.x, slope });
  }
  return { points, edges, verticalCuts, bounds };
}

/** Pair the lateral crossings by parity. Half-open edges also handle a sample at a vertex outside the wall strip. */
function sectionAt(ring: Ring, station: number): Section[] {
  if (station < ring.bounds.min.x || station >= ring.bounds.max.x) return [];
  const edges = ring.edges.filter(edge => edge.anchor.x <= station && station < edge.until);
  edges.sort((a, b) => sideAt(a, station) - sideAt(b, station));
  const sections: Section[] = [];
  for (let i = 1; i < edges.length; i += 2) sections.push([edges[i - 1]!, edges[i]!]);
  return sections;
}

function intersect(a: Section, b: Section, station: number): Section | null {
  const lower = sideAt(a[0], station) >= sideAt(b[0], station) ? a[0] : b[0];
  const upper = sideAt(a[1], station) <= sideAt(b[1], station) ? a[1] : b[1];
  return sideAt(lower, station) <= sideAt(upper, station) ? [lower, upper] : null;
}

/** The nearest covered point on each side. An available centerline always wins. */
function nearestSides(outer: Ring, facets: readonly Ring[], width: Section, station: number): readonly Boundary[] {
  const withinWall = sectionAt(outer, station).flatMap(section => {
    const overlap = intersect(section, width, station);
    return overlap ? [overlap] : [];
  });
  let left: Boundary | undefined;
  let right: Boundary | undefined;
  for (const facet of facets) {
    for (const section of facet === outer ? withinWall : sectionAt(facet, station)) {
      const covered = facet === outer ? [section] : withinWall.flatMap(outerSection => {
        const overlap = intersect(section, outerSection, station);
        return overlap ? [overlap] : [];
      });
      for (const [lower, upper] of covered) {
        const lo = sideAt(lower, station), hi = sideAt(upper, station);
        if (lo <= 0 && hi >= 0) return [AXIS];
        if (lo > 0 && (!left || lo < sideAt(left, station))) left = lower;
        if (hi < 0 && (!right || hi > sideAt(right, station))) right = upper;
      }
    }
  }
  return left && right ? [left, right] : left ? [left] : right ? [right] : [];
}

/** The interior point where an affine difference changes sign, if any. */
function crossing(a: number, b: number): number | undefined {
  return (a < 0 && b > 0) || (a > 0 && b < 0) ? a / (a - b) : undefined;
}

function stationsOf(rings: readonly Ring[], length: number, halfWidth: number, profile: readonly WallBodyPoint[]): number[] {
  const stations = profile.map(knot => knot.atMm);
  const relevantEdges = rings.map(ring => {
    for (const cut of ring.verticalCuts) stations.push(cut);
    for (const point of ring.points) if (Math.abs(point.y) <= halfWidth + EPS_MM) stations.push(point.x);
    return ring.edges.filter(edge => {
      const from = Math.max(0, edge.anchor.x), to = Math.min(length, edge.until);
      if (to - from <= EPS_MM) return false;
      const a = sideAt(edge, from), b = sideAt(edge, to);
      if (Math.min(a, b) > halfWidth + EPS_MM || Math.max(a, b) < -halfWidth - EPS_MM) return false;
      for (const lateral of [-halfWidth, 0, halfWidth]) {
        const t = crossing(a - lateral, b - lateral);
        if (t !== undefined) stations.push(mix(from, to, t));
      }
      return true;
    });
  });
  // Edges of a simple ring meet only at vertices. Only edges of distinct rings can add intersection stations.
  for (let i = 0; i < relevantEdges.length; i++) {
    for (let j = i + 1; j < relevantEdges.length; j++) {
      for (const a of relevantEdges[i]!) for (const b of relevantEdges[j]!) {
        const from = Math.max(0, a.anchor.x, b.anchor.x), to = Math.min(length, a.until, b.until);
        if (to - from <= EPS_MM) continue;
        const t = crossing(sideAt(a, from) - sideAt(b, from), sideAt(a, to) - sideAt(b, to));
        if (t === undefined) continue;
        const station = mix(from, to, t);
        if (Math.abs(sideAt(a, station)) <= halfWidth + EPS_MM) stations.push(station);
      }
    }
  }
  const cuts = [0];
  for (const station of stations.sort((a, b) => a - b)) {
    if (station - cuts[cuts.length - 1]! > EPS_MM && length - station > EPS_MM) cuts.push(station);
  }
  cuts.push(length);
  return cuts;
}

function closestIntervals(sides: readonly Boundary[], start: number, end: number): readonly (readonly [Boundary, number, number])[] {
  const [a, b] = sides;
  if (!a) return [];
  if (!b) return [[a, start, end]];
  const difference = (s: number) => Math.abs(sideAt(a, s)) - Math.abs(sideAt(b, s));
  const winner = (s: number) => difference(s) <= EPS_MM ? a : b;
  const t = crossing(difference(start), difference(end));
  if (t === undefined) return [[winner((start + end) / 2), start, end]];
  const mid = mix(start, end, t);
  return [[winner((start + mid) / 2), start, mid], [winner((mid + end) / 2), mid, end]];
}

/** Signed extrema on the wall axis or along the nearest covered part of each wall section. */
export function measureWallSurface<W extends WallJunctionWitness>(
  elements: Elements, wall: Wall, surface: BoundSurface, height: "topMm" | "baseMm",
  witnessAt: (at: WallJunctionWitness, wallElevationMm: number) => W,
): JunctionClearance<W> {
  const { outline, offsetMm } = surface;
  const wallLevel = elementLevel(elements, wall)?.elevationMm;
  const dx = wall.end.x - wall.start.x, dy = wall.end.y - wall.start.y;
  const length = Math.hypot(dx, dy), half = wall.thickness / 2;
  if (wallLevel === undefined || ![wallLevel, offsetMm, length, half].every(Number.isFinite) || length <= EPS_MM || half <= 0) return NO_JUNCTION;

  const ux = dx / length, uy = dy / length;
  const toLocal = ({ x, y }: Vec2): Vec2 => {
    const px = x - wall.start.x, py = y - wall.start.y;
    return { x: px * ux + py * uy, y: py * ux - px * uy };
  };
  const pointAt = (station: number, side: Boundary): Vec2 => {
    const lateral = sideAt(side, station);
    return { x: wall.start.x + station * ux - lateral * uy, y: wall.start.y + station * uy + lateral * ux };
  };
  let outer = ringOf(outline, toLocal, length, half);
  if (!outer || !validRing(outline)) return NO_JUNCTION;
  if (surface.holes?.length) {
    // Validated, disjoint inner rings share the outer ring's crossing parity:
    // sorted lateral crossings enter material, enter a hole, re-enter material, then leave the slab.
    const holes = surface.holes.flatMap(hole => {
      const ring = ringOf(hole, toLocal, length, half);
      return ring ? [ring] : [];
    });
    if (holes.length > 0) {
      const rings = [outer, ...holes];
      outer = {
        bounds: outer.bounds,
        points: rings.flatMap(ring => ring.points),
        edges: rings.flatMap(ring => ring.edges),
        verticalCuts: rings.flatMap(ring => ring.verticalCuts),
      };
    }
  }
  const facets = surface.facets();
  if (!facets?.length || facets.some(ring => !validRing(ring))) return NO_JUNCTION;
  const domains = facets.flatMap(facet => {
    const ring = facet === outline ? outer : ringOf(facet, toLocal, length, half);
    return ring ? [ring] : [];
  });
  if (!domains.length) return NO_JUNCTION;

  const profile = wallBodyProfile(wall) ?? [{ atMm: 0, topMm: wall.height, baseMm: 0 }, { atMm: length, topMm: wall.height, baseMm: 0 }];
  if (profile.some((p, i) => !Number.isFinite(p.atMm) || !Number.isFinite(p[height]) || (i > 0 && p.atMm < profile[i - 1]!.atMm))) return NO_JUNCTION;
  const profileSpans: [WallBodyPoint, WallBodyPoint][] = [];
  for (let i = 1; i < profile.length; i++) {
    const a = profile[i - 1]!, b = profile[i]!;
    if (b.atMm - a.atMm > EPS_MM) profileSpans.push([a, b]);
  }
  if (!profileSpans.length) return NO_JUNCTION;
  const stations = stationsOf([...new Set([outer, ...domains])], length, half, profile);
  const width: Section = [parallel(-half), parallel(half)];
  let profileIndex = 0;
  let low: W | null = null, high: W | null = null;
  for (let i = 1; i < stations.length; i++) {
    const start = stations[i - 1]!, end = stations[i]!, mid = (start + end) / 2;
    while (profileIndex + 1 < profileSpans.length && profileSpans[profileIndex]![1].atMm <= mid) profileIndex++;
    const [a, b] = profileSpans[profileIndex]!;
    // Both sides of a repeated profile station are measured from their own open stretch.
    const wallAt = (s: number) => wallLevel + mix(a[height], b[height], (s - a.atMm) / (b.atMm - a.atMm));
    for (const [side, from, to] of closestIntervals(nearestSides(outer, domains, width, mid), start, end)) {
      if (to - from <= EPS_MM) continue;
      // Interior samples give the one-sided limits even at a stepped face boundary.
      const p1 = pointAt(mix(from, to, 1 / 3), side), p2 = pointAt(mix(from, to, 2 / 3), side);
      if (!finitePoint(p1) || !finitePoint(p2)) continue;
      const z1 = surface.faceAt(p1), z2 = surface.faceAt(p2);
      if (z1 === undefined || z2 === undefined || !Number.isFinite(z1) || !Number.isFinite(z2)) continue;
      for (const [stationMm, z] of [[from, mix(z1, z2, -1)], [to, mix(z1, z2, 2)]] as const) {
        const wallMm = wallAt(stationMm);
        const delta = z - wallMm + offsetMm;
        const point = pointAt(stationMm, side);
        if (!finitePoint(point) || !Number.isFinite(wallMm) || !Number.isFinite(delta)) continue;
        const offAxis = Math.abs(sideAt(side, stationMm)) > EPS_MM;
        const deltaMm = Math.abs(delta) <= EPS_MM ? 0 : delta;
        const newLow = !low || deltaMm < low.deltaMm - EPS_MM;
        const newHigh = !high || deltaMm > high.deltaMm + EPS_MM;
        if (newLow || newHigh) {
          const witness = witnessAt({ stationMm, point, offAxis, deltaMm }, wallMm);
          if (newLow) low = witness;
          if (newHigh) high = witness;
        }
      }
    }
  }
  return { low, high };
}
