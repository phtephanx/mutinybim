import { signedPolygonArea } from "../drawing/polygon-clip";
import { planRings } from "../placement/plan-rings";
import { areaConvexPieces } from "../placement/area-pieces";
import { lineJoinsOf, type LineJoins } from "../joins/solve";
import { wallBaseAtMm, wallBodyProfile } from "../placement/surface-bind";
import { hostedIds } from "../qto/hosted";
import type { Tilt } from "../geometry";
import type { BimElement, Opening, Vec2, Wall, WallBodyPoint } from "../types";
import { openingSillMm } from "./rows";
import { hostVoidRow, type HostVoid } from "./contract";

/**
 * Host voids read from the hosted index (`qto/hosted.ts`, carried per
 * revision): the voids the elements hosted on one host cut, and what a
 * line-placed host's body and plan look like with them cut out and its ends
 * joined.
 */

type Elements = Readonly<Record<string, BimElement>>;

/** Bottom of the opening itself above the host level, excluding any extra reach of the rough cut. */
export function openingBottomOffsetMm(opening: Opening, elements: Elements): number {
  const host = elements[opening.hostId];
  return (host ? wallBaseAtMm(host, opening.offset) : 0) + openingSillMm(opening, elements);
}

/** Plans cut through hosts at this height above their base: a void that spans it is a gap in plan. */
export const PLAN_CUT_HEIGHT_MM = 1219;

/** Plan cuts through an area host, including both drawn rings and hosted
 * elements. Pass all profiles to areaConvexPieces so overlaps cut only once. */
export function planHostHoles(elements: Elements, host: BimElement): readonly (readonly Vec2[])[] {
  const native = planRings(host)?.holes ?? [];
  const hosted = hostVoidsOf(elements, host.id);
  return hosted.length ? [...native, ...hosted.map(v => v.profile)] : native;
}

/** The voids cut in `hostId` by the elements hosted on it, in id order. */
export function hostVoidsOf(elements: Elements, hostId: string): HostVoid[] {
  const host = elements[hostId];
  if (!host) return [];
  const out: HostVoid[] = [];
  for (const id of [...hostedIds(elements, hostId)].sort()) {
    const el = elements[id];
    const row = el ? hostVoidRow(el.kind) : null;
    const v = el && row ? row.voidOf(el, host, elements) : null;
    if (v) out.push(v);
  }
  return out;
}

/** A void's area in its host's face, m². */
export function voidAreaM2(v: HostVoid): number {
  let s = 0;
  for (let i = 0; i < v.profile.length; i++) {
    const a = v.profile[i] as Vec2;
    const b = v.profile[(i + 1) % v.profile.length] as Vec2;
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s / 2) / 1e6;
}

interface Span {
  /** Along the host from its start, mm. */
  readonly a: number;
  readonly b: number;
  /** Up from the host's base, mm. */
  readonly lo: number;
  readonly hi: number;
}

/** A stretch of the host, from `a` to `b` along it, and the voids that cut all of it. */
interface Cut {
  readonly a: number;
  readonly b: number;
  readonly holes: readonly Span[];
}

/**
 * The stretches of the host that voids cut, start to end, each with every void over it, so openings over the same
 * stretch (a door with a window over it, a stack of windows) are cut together. A void that shares its stretch with
 * no other is one stretch of its own, as it always was; voids that overlap along the host are split where any of
 * them starts or ends. `spans` sorted by `a`. Sorting is the only cost for voids that don't overlap; overlapping
 * ones add one entry per void over each piece, which is what the blocks around them need anyway.
 */
function cutsOf(spans: readonly Span[]): Cut[] {
  const out: Cut[] = [];
  for (let i = 0; i < spans.length; ) {
    const first = spans[i] as Span;
    let end = first.b;
    let k = i + 1;
    while (k < spans.length && (spans[k] as Span).a < end) end = Math.max(end, (spans[k++] as Span).b);
    if (k === i + 1) out.push({ a: first.a, b: first.b, holes: [first] });
    else {
      const group = spans.slice(i, k);
      const cuts = [...new Set(group.flatMap((s) => [s.a, s.b]))].sort((x, y) => x - y);
      const ends = [...group].sort((x, y) => x.b - y.b);
      const active = new Set<Span>();
      let next = 0;
      let gone = 0;
      for (let c = 0; c + 1 < cuts.length; c++) {
        const a = cuts[c] as number;
        const b = cuts[c + 1] as number;
        while (next < group.length && (group[next] as Span).a <= a) active.add(group[next++] as Span);
        while (gone < ends.length && (ends[gone] as Span).b <= a) active.delete(ends[gone++] as Span);
        out.push({ a, b, holes: [...active] });
      }
    }
    i = k;
  }
  return out;
}

/** The heights a set of voids leaves open, lowest first, as merged `[lo, hi]` ranges (an overlap is one range). */
function mergedHeights(ranges: ReadonlyArray<readonly [number, number]>): Array<[number, number]> {
  const [only] = ranges;
  if (ranges.length === 1 && only) return [[only[0], only[1]]];
  const out: Array<[number, number]> = [];
  for (const [lo, hi] of [...ranges].sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1];
    if (last && lo <= last[1]) last[1] = Math.max(last[1], hi);
    else out.push([lo, hi]);
  }
  return out;
}

function spanOf(v: HostVoid): Span {
  let a = Infinity;
  let b = -Infinity;
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of v.profile) {
    a = Math.min(a, p.x);
    b = Math.max(b, p.x);
    lo = Math.min(lo, p.y);
    hi = Math.max(hi, p.y);
  }
  return { a, b, lo, hi };
}

/** The host's outline between `s0` and `s1` along it (open ends keep the joined faces). */
function outlineBetween(j: LineJoins, s0: number, s1: number): Vec2[] | null {
  const l0 = Math.max(j.faces.startLeft, s0);
  const l1 = Math.min(j.faces.endLeft, s1);
  const r0 = Math.max(j.faces.startRight, s0);
  const r1 = Math.min(j.faces.endRight, s1);
  if (l1 - l0 < 1e-6 && r1 - r0 < 1e-6) return null;
  const at = (d: number, side: 1 | -1): Vec2 => ({ x: j.start.x + j.u.x * d + j.n.x * side * (j.widthMm / 2), y: j.start.y + j.u.y * d + j.n.y * side * (j.widthMm / 2) });
  return [at(l0, 1), at(l1, 1), at(r1, -1), at(r0, -1)];
}

/**
 * One upright block of a host's body: a plan outline from `z0` to `z1` above
 * its base (above its level, when built from a body profile). A tilted end is
 * a sloped plane through that height (`Tilt`).
 */
export interface HostBlock {
  readonly outline: readonly Vec2[];
  readonly z0: number;
  readonly z1: number;
  readonly tilt0?: Tilt;
  readonly tilt1?: Tilt;
}

/** Decompose the elevation along station, keeping both edges of every chord.
 * The section coordinates here are (height, station), so each convex piece
 * is a pair of vertical ends joined by two planes along the host axis. */
function elevationPieces(host: BimElement, voids: readonly HostVoid[], height: number, min: number, max: number, profile?: readonly WallBodyPoint[] | null): Vec2[][] {
  const holes = voids.map((v) => {
    const span = spanOf(v);
    const base = profile ? wallBaseAtMm(host, (span.a + span.b) / 2) : 0;
    return v.profile.map((p) => ({ x: base + p.y, y: p.x }));
  });
  const stretches = profile && profile.length >= 2 ? stretchesOf(profile) :
    [{ a: min, b: max, ref: min, base: 0, top: height, baseRise: 0, topRise: 0 }];
  const low: Vec2[] = [], high: Vec2[] = [];
  for (const st of stretches) {
    const a = Math.max(min, st.a), b = Math.min(max, st.b);
    if (a >= b) continue;
    for (const y of [a, b]) {
      low.push({ x: st.base + (y - st.ref) * st.baseRise, y });
      high.push({ x: st.top + (y - st.ref) * st.topRise, y });
    }
  }
  return areaConvexPieces([...low, ...high.reverse()], holes);
}

/** Net centreline face, without the solid's extensions into joined corners.
 * Only material inside the wall is removed, and overlapping cuts count once. */
export function netWallFaceM2(wall: Wall, voids: readonly HostVoid[], grossM2: number): number {
  if (!voids.length) return grossM2;
  const profile = wallBodyProfile(wall);
  const length = profile && wall.bodyProfile === profile ? profile[profile.length - 1]!.atMm : Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
  // A single contained void on a flat wall needs no decomposition.
  const [only] = voids;
  if (!profile && voids.length === 1 && only && only.profile.every((p) => p.x >= 0 && p.x <= length && p.y >= 0 && p.y <= wall.height)) {
    return Math.max(0, grossM2 - voidAreaM2(only));
  }
  const pieces = elevationPieces(wall, voids, wall.height, 0, length, profile);
  return pieces.reduce((area, piece) => area + Math.abs(signedPolygonArea(piece)), 0) / 1e6;
}

function polygonBlocks(j: LineJoins, host: BimElement, voids: HostVoid[], height: number, profile?: readonly WallBodyPoint[] | null): HostBlock[] {
  const min = Math.min(j.faces.startLeft, j.faces.startRight);
  const max = Math.max(j.faces.endLeft, j.faces.endRight);
  const blocks: HostBlock[] = [];
  for (const piece of elevationPieces(host, voids, height, min, max, profile)) {
    const a = Math.min(...piece.map(p => p.y)), b = Math.max(...piece.map(p => p.y));
    const outline = outlineBetween(j, a, b);
    if (!outline) continue;
    const end = (s: number) => piece.filter(p => p.y === s).map(p => p.x);
    const left = end(a), right = end(b);
    const lo = [Math.min(...left), Math.min(...right)] as const;
    const hi = [Math.max(...left), Math.max(...right)] as const;
    const mid = (a + b) / 2;
    const at = { x: j.start.x + j.u.x * mid, y: j.start.y + j.u.y * mid };
    const plane = (dz: number): Tilt => ({ at, rise: { x: j.u.x * dz / (b-a), y: j.u.y * dz / (b-a) } });
    blocks.push({ outline, z0: (lo[0]+lo[1])/2, z1: (hi[0]+hi[1])/2,
      ...(lo[0] !== lo[1] ? { tilt0: plane(lo[1]-lo[0]) } : {}),
      ...(hi[0] !== hi[1] ? { tilt1: plane(hi[1]-hi[0]) } : {}) });
  }
  return blocks;
}

/**
 * A line-placed host's body with its ends joined and its voids cut out, as
 * blocks: full height between voids, under each sill and over each head.
 * Null when nothing joins it and nothing cuts it (draw it as it always was).
 *
 * With `profile` (a wall whose top or base follows a surface that isn't
 * level along it, `Wall.bodyProfile`) the blocks are measured from the host's
 * level and always returned: one run of blocks per stretch of the profile,
 * each with its base and top tilted along the host. A void's sill and head
 * stay measured from the base where the void is.
 */
export function hostSolidBlocks(elements: Elements, host: BimElement, heightMm: number, profile?: readonly WallBodyPoint[] | null): HostBlock[] | null {
  const j = lineJoinsOf(elements, host.id);
  if (!j) return null;
  const voids = hostVoidsOf(elements, host.id);
  if ((profile && profile.length >= 2) || voids.some(v => v.profile.length !== 4 || v.profile.some((p, i) => {
    const q = v.profile[(i+1) % v.profile.length]!;
    return p.x !== q.x && p.y !== q.y;
  }))) return polygonBlocks(j, host, voids, heightMm, profile);
  if (voids.length === 0 && j.cleanups.every((c) => c.style === "free")) return null;
  const spans = voids.map(spanOf).filter((s) => s.b > s.a && s.hi > s.lo).sort((x, y) => x.a - y.a);
  const out: HostBlock[] = [];
  const block = (s0: number, s1: number, z0: number, z1: number): void => {
    if (z1 - z0 < 1e-6) return;
    const outline = outlineBetween(j, s0, s1);
    if (outline) out.push({ outline, z0, z1 });
  };
  let from = -Infinity;
  for (const c of cutsOf(spans)) {
    block(from, c.a, 0, heightMm);
    // Under the lowest void, between the voids over this stretch, and over the highest.
    const open = mergedHeights(c.holes.map((s) => [Math.min(heightMm, Math.max(0, s.lo)), Math.max(0, Math.min(heightMm, s.hi))]));
    let z = 0;
    for (const [lo, hi] of open) {
      block(c.a, c.b, z, lo);
      z = hi;
    }
    block(c.a, c.b, z, heightMm);
    from = Math.max(from, c.b);
  }
  block(from, Infinity, 0, heightMm);
  return out;
}

/** A straight stretch of a body profile, from `a` to `b` along the host: base and top at `ref`, rising linearly. */
interface Stretch {
  readonly a: number;
  readonly b: number;
  readonly ref: number;
  readonly base: number;
  readonly top: number;
  readonly baseRise: number;
  readonly topRise: number;
}

/** The profile's stretches, start to end; the first and last run on past the host's ends (a joined corner reaches beyond them). */
function stretchesOf(profile: readonly WallBodyPoint[]): Stretch[] {
  const out: Stretch[] = [];
  for (let i = 0; i + 1 < profile.length; i++) {
    const p = profile[i] as WallBodyPoint;
    const q = profile[i + 1] as WallBodyPoint;
    const run = q.atMm - p.atMm;
    if (run < 1e-6) continue;
    out.push({ a: p.atMm, b: q.atMm, ref: p.atMm, base: p.baseMm, top: p.topMm, baseRise: (q.baseMm - p.baseMm) / run, topRise: (q.topMm - p.topMm) / run });
  }
  const n = out.length;
  if (n === 0) return out;
  out[0] = { ...(out[0] as Stretch), a: -Infinity };
  out[n - 1] = { ...(out[n - 1] as Stretch), b: Infinity };
  return out;
}

/**
 * A level cut sits on the wall base at its midpoint, just as in elevationPieces.
 * Each cut edge and each stretch of wall top are straight, so checking both
 * ends of their common span catches low points even between the jambs.
 */
export function voidAboveWallTop(wall: Wall, hole: HostVoid): boolean {
  const profile = wallBodyProfile(wall);
  const span = spanOf(hole);
  if (!profile) return span.hi > wall.height + 0.5;
  const base = wallBaseAtMm(wall, (span.a + span.b) / 2);
  for (const st of stretchesOf(profile)) {
    if (st.b <= span.a || st.a >= span.b) continue;
    for (let i = 0; i < hole.profile.length; i++) {
      const p = hole.profile[i]!;
      const q = hole.profile[(i + 1) % hole.profile.length]!;
      // The two adjoining edges already test the ends of a vertical edge.
      if (p.x === q.x) continue;
      const left = Math.max(st.a, Math.min(p.x, q.x));
      const right = Math.min(st.b, Math.max(p.x, q.x));
      if (left > right) continue;
      for (const x of [left, right]) {
        const cut = base + p.y + (q.y - p.y) * (x - p.x) / (q.x - p.x);
        if (cut > st.top + (x - st.ref) * st.topRise + 0.5) return true;
      }
    }
  }
  return false;
}

/** Along-the-host ranges a plan shows as gaps: voids that span the cut height. */
export function planGapsOf(elements: Elements, hostId: string, cutMm: number = PLAN_CUT_HEIGHT_MM): Array<{ readonly a: number; readonly b: number }> {
  const host = elements[hostId];
  return hostVoidsOf(elements, hostId)
    .flatMap((v) => {
      const span = spanOf(v);
      const y = cutMm - (host ? wallBaseAtMm(host, (span.a + span.b) / 2) : 0);
      if (y < span.lo || y > span.hi) return [];
      const hits: number[] = [];
      const gaps: { a: number; b: number }[] = [];
      v.profile.forEach((p, i) => {
        const q = v.profile[(i + 1) % v.profile.length]!;
        if (p.y === q.y) return;
        // Include the top edge at an exact head cut, matching rectangular openings.
        const cross = y === span.hi ? (p.y < y) !== (q.y < y) : (p.y <= y) !== (q.y <= y);
        if (cross) hits.push(p.x + (q.x - p.x) * (y - p.y) / (q.y - p.y));
      });
      hits.sort((a, b) => a - b);
      for (let i = 1; i < hits.length; i += 2) {
        const a = hits[i-1]!, b = hits[i]!;
        if (b > a) gaps.push({ a, b });
      }
      return gaps;
    })
    .sort((x, y) => x.a - y.a);
}
