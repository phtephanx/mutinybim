import type { Vec2 } from "../types";
import type { PlanAxis } from "./shape";
import type { ImportExtrusion, ImportGeometry, ImportTopCut } from "./types";

/**
 * A wall's top as the file cuts it (`ImportTopCut`): its height at stations along the wall's line, for the wall's
 * body profile, the same shape a wall bound to a sloped roof is given. A wall record keeps one top per station, so
 * the top must be the same all across the wall's thickness there; a top sloped across it, or a cut over part of it,
 * is refused in words. Between stations the top is straight (each cut is a plane); where it jumps (a cut bounded
 * part of the way along), two stations stand at the same place.
 */

/** Heights this close are the same, mm. */
const SAME_MM = 1;
/** Breakpoints this close are one, mm. */
const SAME_AT_MM = 0.05;
/**
 * A stretch this short between two breaks isn't read: the top steps across it. A cut's edge a fraction of a degree
 * off square to the wall leaves such a sliver, where the top is one height at one face and another at the other.
 */
const SLIVER_MM = 2;
/**
 * Where across the wall the top is probed, as fractions of its thickness from its line: near each face and off the
 * middle, at odd fractions, so a probe doesn't fall on the line between two layers or on a cut's edge.
 */
const ACROSS = [-0.4937, -0.1713, 0.1291, 0.4871];

export const TOP_NOT_SAME_ACROSS = "its top isn't the same across its thickness (sloped across it, or cut over part of it)";
export const TOP_NOT_PLANES = "its top isn't made of flat faces";
export const TOP_AT_FOOT = "a cut takes it down to its foot";
export const FOOT_NOT_SAME_ACROSS = "its foot isn't the same across its thickness (sloped across it, or cut under part of it)";
export const FOOT_NOT_PLANES = "its foot isn't made of flat faces";
export const FOOT_AT_TOP = "a cut takes it up to its top";

export interface CutTop {
  /** Its highest point, mm. */
  readonly top: number;
  /** The top at stations from the line's start (absolute heights, mm); null when it is flat at `top`. */
  readonly stations: readonly { readonly atMm: number; readonly z: number }[] | null;
}

function inside(p: Vec2, poly: readonly Vec2[]): boolean {
  let odd = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i] as Vec2;
    const b = poly[j] as Vec2;
    if (a.y > p.y !== b.y > p.y && p.x < a.x + ((p.y - a.y) * (b.x - a.x)) / (b.y - a.y)) odd = !odd;
  }
  return odd;
}

/** The plane's height over a plan point. */
const planeAt = (c: ImportTopCut, x: number, y: number): number => c.point.z - (c.normal.x * (x - c.point.x) + c.normal.y * (y - c.point.y)) / c.normal.z;

/** The top over `axis` of an extrusion from `bottom` to `top` that `cuts` cut, or why it can't be a wall's. */
export function cutTop(axis: PlanAxis, bottom: number, top: number, cuts: readonly ImportTopCut[]): CutTop | string {
  const length = Math.hypot(axis.end.x - axis.start.x, axis.end.y - axis.start.y);
  if (!(length > 0) || cuts.some((c) => !(c.normal.z > 0))) return TOP_NOT_PLANES;
  const u = { x: (axis.end.x - axis.start.x) / length, y: (axis.end.y - axis.start.y) / length };
  const v = { x: -u.y, y: u.x };
  const offsets = ACROSS.map((k) => k * axis.thickness);
  const at = (s: number, d: number): Vec2 => ({ x: axis.start.x + u.x * s + v.x * d, y: axis.start.y + u.y * s + v.y * d });
  const along = (p: Vec2): number => (p.x - axis.start.x) * u.x + (p.y - axis.start.y) * u.y;
  const across = (p: Vec2): number => (p.x - axis.start.x) * v.x + (p.y - axis.start.y) * v.y;
  const heightAt = (p: Vec2): number => cuts.reduce((z, c) => (c.within && !inside(p, c.within) ? z : Math.min(z, planeAt(c, p.x, p.y))), top);

  // Where the top may bend or jump: a cut's corner or edge crossing a probe line, two planes (or a plane and the
  // uncut top) meeting over one.
  const breaks = [0, length];
  for (const c of cuts) {
    for (const [i, p] of (c.within ?? []).entries()) {
      const q = (c.within as readonly Vec2[])[(i + 1) % (c.within as readonly Vec2[]).length] as Vec2;
      breaks.push(along(p));
      for (const d of offsets) {
        const dp = across(p) - d;
        const dq = across(q) - d;
        if (dp * dq < 0) breaks.push(along(p) + ((along(q) - along(p)) * dp) / (dp - dq));
      }
    }
  }
  const lines = offsets.map((d) => {
    const o = at(0, d);
    const e = at(1, d);
    return [...cuts.map((c) => ({ a: planeAt(c, o.x, o.y), b: planeAt(c, e.x, e.y) - planeAt(c, o.x, o.y) })), { a: top, b: 0 }];
  });
  for (const line of lines) {
    for (let i = 0; i < line.length; i++) {
      for (let j = i + 1; j < line.length; j++) {
        const p = line[i] as { a: number; b: number };
        const q = line[j] as { a: number; b: number };
        if (Math.abs(p.b - q.b) > 1e-9) breaks.push((q.a - p.a) / (p.b - q.b));
      }
    }
  }
  const stops = breaks.filter((s) => s >= 0 && s <= length).sort((a, b) => a - b).filter((s, i, all) => i === 0 || s - (all[i - 1] as number) > SAME_AT_MM);
  if ((stops[stops.length - 1] as number) < length) stops.push(length);

  // Split the whole width at every cut boundary. Between two probe lines a thin strip can be the
  // only part cut, or the only part left uncut by neighbouring cuts. Check the combined height in
  // each such strip, including strips beside either face of the wall.
  const half = axis.thickness / 2;
  const unseen = (s: number, low: number, high: number): boolean => {
    const ds = [-half, half];
    for (const { within } of cuts) {
      if (!within) continue;
      for (const [i, p] of within.entries()) {
        const q = within[(i + 1) % within.length] as Vec2;
        const sp = along(p) - s;
        const sq = along(q) - s;
        if (sp * sq < 0) ds.push(across(p) + ((across(q) - across(p)) * sp) / (sp - sq));
      }
    }
    const boundaries = ds.filter((d) => d >= -half && d <= half).sort((a, b) => a - b);
    for (let i = 0; i + 1 < boundaries.length; i++) {
      const [d0, d1] = [boundaries[i] as number, boundaries[i + 1] as number];
      if (d1 - d0 <= SAME_MM || offsets.some((d) => d > d0 && d < d1)) continue;
      const z = heightAt(at(s, (d0 + d1) / 2));
      low = Math.min(low, z);
      high = Math.max(high, z);
      if (high - low > SAME_MM) return true;
    }
    return false;
  };

  // Between two breaks the top is one straight line, the same all across.
  const probe = (s: number): number | string => {
    const zs = offsets.map((d) => heightAt(at(s, d)));
    const low = Math.min(...zs);
    const high = Math.max(...zs);
    if (high - low > SAME_MM || unseen(s, low, high)) return TOP_NOT_SAME_ACROSS;
    return zs.reduce((sum, z) => sum + z, 0) / zs.length;
  };
  const stations: { atMm: number; z: number }[] = [];
  for (let i = 0; i + 1 < stops.length; i++) {
    const a = stops[i] as number;
    const b = stops[i + 1] as number;
    if (b - a <= SLIVER_MM && stops.length > 2) continue;
    const eps = Math.min(1, (b - a) / 4);
    const [za, zm, zb] = [probe(a + eps), probe((a + b) / 2), probe(b - eps)];
    if (typeof za === "string") return za;
    if (typeof zm === "string") return zm;
    if (typeof zb === "string") return zb;
    if (Math.abs(zm - (za + zb) / 2) > SAME_MM) return TOP_NOT_PLANES;
    const slope = (zb - za) / (b - a - 2 * eps);
    // The stretch starts where the last one ended (past a sliver left out, the stretch is carried back over it), and
    // steps there when it doesn't meet it.
    const last = stations[stations.length - 1];
    const from = last?.atMm ?? 0;
    const z = za - slope * (eps + a - from);
    if (!last || Math.abs(last.z - z) > SAME_MM) stations.push({ atMm: from, z });
    stations.push({ atMm: b, z: zb + slope * eps });
  }
  if (stations.length === 0) return TOP_NOT_PLANES;
  const end = stations[stations.length - 1];
  if (end && end.atMm < length - SAME_AT_MM) stations.push({ atMm: length, z: end.z });
  if (stations.some((s) => s.z - bottom < 1)) return TOP_AT_FOOT;
  // Drop the stations a straight run passes through.
  const kept = straightRunsJoined(stations, (s) => [s.z]);
  const highest = kept.reduce((m, s) => Math.max(m, s.z), -Infinity);
  if (kept.every((s) => highest - s.z <= SAME_MM)) return { top: highest, stations: null };
  return { top: highest, stations: kept };
}

/** A wall's foot as the file cuts it: its lowest point, and its foot at stations where that isn't level. */
export interface CutFoot {
  /** Its lowest point, mm. */
  readonly bottom: number;
  /** The foot at stations from the line's start (absolute heights, mm); null when it is flat at `bottom`. */
  readonly stations: readonly { readonly atMm: number; readonly z: number }[] | null;
}

/** The foot over `axis` of an extrusion from `bottom` to `top` that `cuts` (`ImportExtrusion.footCuts`) cut: `cutTop` upside down. */
export function cutFoot(axis: PlanAxis, bottom: number, top: number, cuts: readonly ImportTopCut[]): CutFoot | string {
  const flipped = cuts.map((c) => ({ ...c, point: { ...c.point, z: -c.point.z }, normal: { ...c.normal, z: -c.normal.z } }));
  const read = cutTop(axis, -top, -bottom, flipped);
  if (typeof read === "string") return read === TOP_NOT_SAME_ACROSS ? FOOT_NOT_SAME_ACROSS : read === TOP_AT_FOOT ? FOOT_AT_TOP : FOOT_NOT_PLANES;
  return { bottom: -read.top, stations: read.stations?.map((s) => ({ atMm: s.atMm, z: -s.z })) ?? null };
}

/** A wall's body: its lowest foot, its highest top and, where either isn't level, both at stations (absolute heights, mm). */
export interface CutBody {
  readonly bottom: number;
  readonly top: number;
  readonly stations: readonly { readonly atMm: number; readonly base: number; readonly top: number }[] | null;
}

/** Foot extrema over a closed span, including both sides of any step. A sloping stretch
 * reaches its extrema at its clipped ends, independent of wall direction. */
export function footSpan(body: CutBody, from: number, to: number): { lowest: number; highest: number; stepped: boolean } {
  const { stations, bottom } = body;
  if (!stations) return { lowest: bottom, highest: bottom, stepped: false };
  let lowest = Infinity, highest = bottom, stepped = false;
  for (const [i, a] of stations.entries()) {
    if (a.atMm > to) break;
    const b = stations[i + 1];
    if (!b || b.atMm < from) continue;
    if (a.atMm === b.atMm) {
      if (Math.abs(a.base - b.base) > SAME_MM) stepped = true;
      lowest = Math.min(lowest, a.base, b.base);
      highest = Math.max(highest, a.base, b.base);
      continue;
    }
    const slope = (b.base - a.base) / (b.atMm - a.atMm);
    const left = a.base + slope * (Math.max(from, a.atMm) - a.atMm);
    const right = a.base + slope * (Math.min(to, b.atMm) - a.atMm);
    lowest = Math.min(lowest, left, right);
    highest = Math.max(highest, left, right);
  }
  return { lowest, highest, stepped };
}

type Stations = readonly { readonly atMm: number; readonly z: number }[];

/**
 * A height along stations at `s`, coming from before it (`fromAfter` false) or from after it: where the height steps
 * (two stations at one place) the two differ.
 */
function stationAt(stations: Stations, s: number, fromAfter: boolean): number {
  const near = (a: number, b: number) => Math.abs(a - b) <= SAME_AT_MM;
  const lerp = (p: Stations[number], q: Stations[number]) => p.z + ((q.z - p.z) * (s - p.atMm)) / (q.atMm - p.atMm);
  if (fromAfter) {
    for (let i = stations.length - 1; i >= 0; i--) {
      const p = stations[i] as Stations[number];
      if (p.atMm > s + SAME_AT_MM) continue;
      const q = stations[i + 1];
      return q && !near(q.atMm, p.atMm) && !near(s, p.atMm) ? lerp(p, q) : p.z;
    }
    return (stations[0] as Stations[number]).z;
  }
  for (let i = 0; i < stations.length; i++) {
    const q = stations[i] as Stations[number];
    if (q.atMm < s - SAME_AT_MM) continue;
    const p = stations[i - 1];
    return p && !near(q.atMm, p.atMm) && !near(s, q.atMm) ? lerp(p, q) : q.z;
  }
  return (stations[stations.length - 1] as Stations[number]).z;
}

/**
 * A wall's body from its top and foot as the file cuts them (either null: uncut, flat at the solid's `top` or
 * `bottom`), over a line `length` long: both heights at every station either has, stepping where either steps.
 */
export function cutBody(length: number, bottom: number, top: number, cutT: CutTop | null, cutF: CutFoot | null): CutBody | string {
  // Where the top meets the foot, the cut that does it: the foot's when only the foot is cut, else the top's.
  const meets = cutF && !cutT ? FOOT_AT_TOP : TOP_AT_FOOT;
  const highest = cutT?.top ?? top;
  const lowest = cutF?.bottom ?? bottom;
  if (highest - lowest < 1) return meets;
  if (!cutT?.stations && !cutF?.stations) return { bottom: lowest, top: highest, stations: null };
  const tops: Stations = cutT?.stations ?? [{ atMm: 0, z: highest }];
  const feet: Stations = cutF?.stations ?? [{ atMm: 0, z: lowest }];
  const at = [0, length, ...tops.map((s) => s.atMm), ...feet.map((s) => s.atMm)].sort((a, b) => a - b).filter((s, i, all) => i === 0 || s - (all[i - 1] as number) > SAME_AT_MM);
  const stations: { atMm: number; base: number; top: number }[] = [];
  for (const s of at) {
    const before = { atMm: s, base: stationAt(feet, s, false), top: stationAt(tops, s, false) };
    const after = { atMm: s, base: stationAt(feet, s, true), top: stationAt(tops, s, true) };
    if (s > 0) stations.push(before);
    if (s === 0 || (s < length && (Math.abs(after.base - before.base) > SAME_MM || Math.abs(after.top - before.top) > SAME_MM))) stations.push(after);
  }
  if (stations.some((s) => s.top - s.base < 1)) return meets;
  // Drop the stations a straight run of both passes through.
  return { bottom: lowest, top: highest, stations: straightRunsJoined(stations, (s) => [s.base, s.top]) };
}

/**
 * Stations without those a straight run passes through: a station is left out when it, and every one left out since
 * the last one kept, lies on the straight line from that one to the next (each height of `heights` within half of
 * `SAME_MM`). Measured from the last station kept, not the one before it, so a slow bend read as many short
 * stretches isn't straightened away. A step (two stations at one place) is always kept.
 */
function straightRunsJoined<T extends { readonly atMm: number }>(stations: readonly T[], heights: (s: T) => readonly number[]): T[] {
  const kept: T[] = [];
  let skipped: T[] = [];
  for (let i = 0; i < stations.length; i++) {
    const s = stations[i] as T;
    const p = kept[kept.length - 1];
    const q = stations[i + 1];
    const on = (r: T): boolean => {
      if (!p || !q) return false;
      const t = (r.atMm - p.atMm) / (q.atMm - p.atMm);
      const [hp, hq, hr] = [heights(p), heights(q), heights(r)];
      return hr.every((h, k) => Math.abs((hp[k] as number) + ((hq[k] as number) - (hp[k] as number)) * t - h) <= SAME_MM / 2);
    };
    if (p && q && s.atMm - p.atMm > SAME_AT_MM && q.atMm - s.atMm > SAME_AT_MM && [...skipped, s].every(on)) {
      skipped.push(s);
      continue;
    }
    kept.push(s);
    skipped = [];
  }
  return kept;
}

/**
 * A shape whose planes cut its top (and its foot), as the shape without them and the cuts: each upright solid made as
 * tall as the tallest, its own top kept as one more cut over its footprint, so layers cut to a roof at different
 * heights read as one stack (their tops then have to agree across the wall, as one solid's do). When any solid's
 * foot is cut, each is taken down to the lowest likewise, its own foot kept as one more foot cut.
 */
export function withoutTopCuts(geometry: ImportGeometry): { readonly geometry: ImportGeometry; readonly cuts: readonly ImportTopCut[]; readonly footCuts: readonly ImportTopCut[] } {
  const upright = (x: ImportExtrusion): boolean => Math.hypot(x.along.x, x.along.y) <= 1e-6 * Math.abs(x.along.z) && x.along.z > 0;
  const lows = geometry.extrusions.map((x) => x.base.reduce((m, p) => Math.max(m, p.z), -Infinity));
  const tops = geometry.extrusions.map((x, i) => (lows[i] as number) + x.along.z);
  const highest = tops.reduce((m, z) => Math.max(m, z), -Infinity);
  const lowest = lows.reduce((m, z) => Math.min(m, z), Infinity);
  const fromBelow = geometry.extrusions.some((x) => (x.footCuts?.length ?? 0) > 0);
  const cuts: ImportTopCut[] = [];
  const footCuts: ImportTopCut[] = [];
  const extrusions = geometry.extrusions.map(({ topCuts, footCuts: feet, ...x }, i) => {
    cuts.push(...(topCuts ?? []));
    footCuts.push(...(feet ?? []));
    if (geometry.extrusions.length < 2 || !upright(x)) return x;
    const within = x.base.map((p) => ({ x: p.x, y: p.y }));
    const own = tops[i] as number;
    let out = x;
    if (highest - own > SAME_MM / 2) {
      cuts.push({ point: { x: 0, y: 0, z: own }, normal: { x: 0, y: 0, z: 1 }, within });
      out = { ...out, along: { x: 0, y: 0, z: out.along.z + highest - own } };
    }
    const low = lows[i] as number;
    if (fromBelow && low - lowest > SAME_MM / 2) {
      footCuts.push({ point: { x: 0, y: 0, z: low }, normal: { x: 0, y: 0, z: -1 }, within });
      out = { ...out, base: out.base.map((p) => ({ ...p, z: p.z - (low - lowest) })), along: { x: 0, y: 0, z: out.along.z + low - lowest } };
    }
    return out;
  });
  return { geometry: { ...geometry, unread: null, extrusions }, cuts, footCuts };
}
