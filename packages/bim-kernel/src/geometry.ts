import type { Component, Profile, Vec2 } from "./types";

export const vec = (x: number, y: number): Vec2 => ({ x, y });
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
export const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;
export const length = (a: Vec2): number => Math.hypot(a.x, a.y);
export const distance = (a: Vec2, b: Vec2): number => length(sub(a, b));

function turn(o: Vec2, a: Vec2, b: Vec2): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/** Counter-clockwise convex hull (monotone chain); duplicates dropped. */
export function convexHullCcw(points: readonly Vec2[]): Vec2[] {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts;
  const lower: Vec2[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && turn(lower[lower.length - 2] as Vec2, lower[lower.length - 1] as Vec2, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Vec2[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i] as Vec2;
    while (upper.length >= 2 && turn(upper[upper.length - 2] as Vec2, upper[upper.length - 1] as Vec2, p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

export function pointInOutline(q: Vec2, outline: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[i];
    const b = outline[j];
    if (!a || !b) continue;
    if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Plan distance to the finite segment, including a segment collapsed to one point. */
export function pointSegmentDistanceMm(q: Vec2, a: Vec2, b: Vec2): number {
  const d = sub(b, a);
  const len = length(d);
  const t = len < 1e-6 ? 0 : Math.min(Math.max(dot(sub(q, a), d) / (len * len), 0), 1);
  return distance(q, { x: a.x + d.x * t, y: a.y + d.y * t });
}

/** Shortest distance from a point to a polygon's edges (0 inside is not special: the edge distance). */
export function distanceToOutline(q: Vec2, outline: readonly Vec2[]): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % outline.length];
    if (!a || !b) continue;
    best = Math.min(best, pointSegmentDistanceMm(q, a, b));
  }
  return best;
}

/** A rigid plan rotation. Preserve exact quarter turns so parallel faces
 * remain parallel even when a closed contact is tested far along a rail. */
export function rotatePlanVector(v: Vec2, degrees: number): Vec2 {
  switch (degrees % 360) {
    case 0: return { x: v.x, y: v.y };
    case 90: case -270: return { x: -v.y, y: v.x };
    case 180: case -180: return { x: -v.x, y: -v.y };
    case 270: case -90: return { x: v.y, y: -v.x };
  }
  const angle = degrees * Math.PI / 180;
  const c = Math.cos(angle), s = Math.sin(angle);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
}

/**
 * Signed rigid turn between corresponding plan points, independent of translation.
 * Positive is counter-clockwise. Reject scale, reflection and distortion by
 * checking every point in distance units rather than tolerating angle drift.
 * A collapsed set of points gives no evidence for a turn.
 */
export function rigidPlanTurnDeg(pairs: readonly { before: Vec2; after: Vec2 }[], toleranceMm: number): number | null {
  const origin = pairs[0];
  if (!origin || !(toleranceMm >= 0)) return null;
  let span = toleranceMm;
  let degrees: number | null = null;
  for (const pair of pairs) {
    const before = sub(pair.before, origin.before);
    const radius = length(before);
    if (radius <= span) continue;
    const after = sub(pair.after, origin.after);
    const angle = Math.atan2(cross(before, after), dot(before, after)) * 180 / Math.PI;
    degrees = angle === -180 ? 180 : angle;
    span = radius;
  }
  if (degrees === null) return null;
  for (const pair of pairs) {
    const turned = rotatePlanVector(sub(pair.before, origin.before), degrees);
    if (!(distance(turned, sub(pair.after, origin.after)) <= toleranceMm)) return null;
  }
  return degrees;
}

export function unit(a: Vec2): Vec2 {
  const len = length(a);
  if (len === 0) return { x: 0, y: 0 };
  return { x: a.x / len, y: a.y / len };
}

/** Left-hand perpendicular of a direction. */
export const perp = (a: Vec2): Vec2 => ({ x: -a.y, y: a.x });

/** A component's footprint in model coordinates, shared by plan readers and clearance checks. */
export function componentPlanOutline(c: Pick<Component, "position" | "size" | "rotationDeg">): Vec2[] {
  const angle = c.rotationDeg * Math.PI / 180;
  const axis = vec(Math.cos(angle), Math.sin(angle));
  const x = scale(axis, c.size.x / 2);
  const y = scale(perp(axis), c.size.y / 2);
  return [sub(sub(c.position, x), y), sub(add(c.position, x), y), add(add(c.position, x), y), add(sub(c.position, x), y)];
}

/**
 * The stretches of the segment a→b that lie inside a closed outline, as
 * distances along it from a. Read off the whole line through a and b and then
 * trimmed to the segment, so a segment that starts or ends inside the outline
 * keeps its stretch. A corner on the line counts once: an edge crosses when it
 * goes from on-or-below the line to above it. Include the crossings of
 * disjoint interior holes in the same parity sweep, regardless of winding.
 */
export function segmentSpansInOutline(outline: readonly Vec2[], a: Vec2, b: Vec2, holes: readonly (readonly Vec2[])[] = []): Array<[number, number]> {
  const len = distance(a, b);
  if (len < 1e-6 || outline.length < 3) return [];
  const along = scale(sub(b, a), 1 / len);
  const side = perp(along);
  const hits: number[] = [];
  const collect = (ring: readonly Vec2[]) => {
    if (ring.length < 3) return;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const c = ring[j];
      const d = ring[i];
      if (!c || !d) continue;
      const dc = dot(sub(c, a), side);
      const dd = dot(sub(d, a), side);
      if ((dc <= 0 && dd > 0) || (dd <= 0 && dc > 0)) hits.push(dot(sub(add(c, scale(sub(d, c), dc / (dc - dd))), a), along));
    }
  };
  collect(outline);
  for (const hole of holes) collect(hole);
  hits.sort((x, y) => x - y);
  const out: Array<[number, number]> = [];
  for (let i = 0; i + 1 < hits.length; i += 2) {
    const s0 = Math.max(0, hits[i] ?? 0);
    const s1 = Math.min(len, hits[i + 1] ?? 0);
    if (s1 - s0 > 1e-6) out.push([s0, s1]);
  }
  return out;
}

const ANGLE_EPS = 1e-6;

export function isParallel(direction: Vec2, axis: Vec2): boolean {
  if (length(direction) === 0) return true;
  return Math.abs(cross(unit(direction), unit(axis))) < ANGLE_EPS;
}

export function isPerpendicular(direction: Vec2, axis: Vec2): boolean {
  if (length(direction) === 0) return true;
  return Math.abs(dot(unit(direction), unit(axis))) < ANGLE_EPS;
}

/** Plan width of a duct profile (the dimension drawn in plan). */
export function planWidth(profile: Profile): number {
  return profile.shape === "rect" ? profile.width : profile.diameter;
}

export function round(value: number, decimals = 3): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function roundVec(a: Vec2): Vec2 {
  return { x: round(a.x), y: round(a.y) };
}

export function inchesLabel(mm: number): string {
  return `${Math.round(mm / 25.4)}"`;
}

export function profileLabel(profile: Profile): string {
  return profile.shape === "rect"
    ? `${inchesLabel(profile.width)}x${inchesLabel(profile.height)}`
    : `${inchesLabel(profile.diameter)}Ø`;
}

/** A sloped face: it passes through its block's height at `at` and rises `rise.x` mm per mm east and `rise.y` per mm north (a wall's top under a sloped roof). */
export interface Tilt {
  readonly at: Vec2;
  readonly rise: Vec2;
}

/** A face's height at a plan point: `z` at the tilt's origin, carried along its rise. No tilt: `z` everywhere. */
export function tiltedZ(z: number, tilt: Tilt | undefined, p: Vec2): number {
  return tilt ? z + tilt.rise.x * (p.x - tilt.at.x) + tilt.rise.y * (p.y - tilt.at.y) : z;
}
