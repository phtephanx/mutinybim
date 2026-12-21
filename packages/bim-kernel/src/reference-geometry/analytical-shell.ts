import { round, segmentSpansInOutline } from "../geometry";
import { areaRingsProblem } from "../placement/area-holes";
import { polygonOverlapAreaMm2 } from "../spaces/analytical-boundaries";
import { pointInside, regionsOf } from "../spaces/boundaries/face-walk";
import { boxOf, containsPoint, outlineAreaMm2, MM2_PER_M2, type Box } from "../spaces/space-geometry";
import type { ElementId, Vec2 } from "../types";

/**
 * An analytical shell from a linked model's walls: the wall lines to draw as
 * stand-ins so that rooms close. A linked model draws walls as built (finish
 * layers beside the core, pieces end to end, ends that stop at the face of
 * the wall they meet); a room is traced from walls that meet on their centre
 * lines. This plans the second from the first, and says what it did to each
 * source wall:
 *
 * 1. Leave out walls that are too thin, too low or on another floor.
 * 2. Square up walls that are nearly east-west or north-south.
 * 3. Merge side-by-side layers and end-to-end pieces into one wall.
 * 4. Move each wall end onto the centre line of the wall it meets.
 * 5. Say which stretches face outside, and trace the outline of the floor.
 * 6. Seat doors and windows on the wall each one is in.
 *
 * Pure and deterministic: the same input in any order gives the same plan,
 * keyed `w1…`, `o1…`. Nothing is stored and nothing is read but the input.
 * `matchShellSpaces` then pairs the linked model's rooms with the rooms the
 * drawn walls close.
 */

/** A linked model's wall, as the linked reads give it (model mm). */
export interface ShellWallSource {
  readonly globalId: string;
  readonly start: Vec2;
  readonly end: Vec2;
  readonly thicknessMm: number;
  readonly baseMm: number;
  readonly topMm: number;
}

/** A linked model's door, window or plain hole, as the linked reads give it (model mm). */
export interface ShellOpeningSource {
  readonly globalId: string;
  readonly openingKind: "door" | "window" | "opening";
  readonly center: Vec2;
  readonly widthMm: number;
  readonly baseMm: number;
  readonly topMm: number;
}

/** A linked model's room: its footprint (`polygon`, else `box`: minX, minY, minZ, maxX, maxY, maxZ) or a point in it. */
export interface ShellSpaceSource {
  readonly globalId: string;
  readonly polygon?: readonly Vec2[];
  /** Interior voids in the linked room footprint, excluded from overlap and area. */
  readonly holes?: readonly (readonly Vec2[])[];
  readonly box?: readonly number[];
  readonly at?: Vec2;
}

export interface AnalyticalShellOptions {
  /** Height of the floor the shell stands on, in the frame of the walls' `baseMm` and `topMm`. */
  readonly floorMm: number;
  /** Height of the stand-in walls above that floor. */
  readonly heightMm: number;
  /** Walls thinner than this are left out (finishes, furring, screens). Default 75. */
  readonly minWallThicknessMm?: number;
  /** A wall must rise this far within the storey to bound a room. Default 2000. */
  readonly minWallHeightMm?: number;
  /** A merged wall shorter than this is left out. Default 100. */
  readonly minWallLengthMm?: number;
  /** How far a wall end may move to meet another wall, beyond half that wall's thickness. Default 450. */
  readonly endSnapMm?: number;
  /** Side-by-side walls with at most this much clear space between them are layers of one wall. Default 75. */
  readonly layerGapMm?: number;
  /** A wall within this angle of east-west or north-south is squared up. Default 2. */
  readonly axisSnapDeg?: number;
  /** Which doors and windows to seat: those in stretches that face outside (default), all, or none. */
  readonly openings?: "exterior" | "all" | "none";
  /** Points in enclosed open-air courts: the region round each is outside, not a room. */
  readonly outdoors?: readonly Vec2[];
}

export const ANALYTICAL_SHELL_DEFAULTS = {
  minWallThicknessMm: 75,
  minWallHeightMm: 2000,
  minWallLengthMm: 100,
  endSnapMm: 450,
  layerGapMm: 75,
  axisSnapDeg: 2,
} as const;

export type ShellWallExposure = "exterior" | "interior" | "mixed" | "free";

export interface ShellSpan {
  readonly fromMm: number;
  readonly toMm: number;
  /** The side that faces outside, looking from the wall's start. */
  readonly outside: "left" | "right";
}

export interface PlannedShellWall {
  readonly key: string;
  readonly start: Vec2;
  readonly end: Vec2;
  readonly thicknessMm: number;
  readonly lengthMm: number;
  /** `exterior`: outside along its whole length. `mixed`: along part. `free`: bounds no closed region. */
  readonly exposure: ShellWallExposure;
  /** The stretches that face outside, by distance from `start`. */
  readonly exteriorSpans: readonly ShellSpan[];
  /** GlobalIds of the source walls it stands in for, sorted. */
  readonly sources: readonly string[];
}

export interface PlannedShellOpening {
  readonly key: string;
  /** Key of the planned wall it sits in. */
  readonly wall: string;
  readonly openingKind: "door" | "window";
  /** Distance along the wall from its start to the opening's centre. */
  readonly alongMm: number;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly sillMm: number;
  readonly exterior: boolean;
  /** The face that looks outside (1 left, -1 right, looking from the wall's start); 1 when it is not exterior. */
  readonly side: 1 | -1;
  readonly source: string;
}

export type ShellWallDropReason = "not_a_number" | "duplicate" | "thin" | "other_level" | "above_floor" | "low" | "short";
export type ShellOpeningDropReason = "not_a_number" | "duplicate" | "plain_hole" | "other_level" | "no_wall" | "interior" | "does_not_fit" | "overlaps";

export interface ShellDrop<R extends string> {
  readonly globalId: string;
  readonly reason: R;
}

export interface ShellMerge {
  readonly wall: string;
  readonly sources: readonly string[];
  /** `layers`: side by side. `pieces`: end to end or one over another. */
  readonly how: "layers" | "pieces" | "layers and pieces";
}

export interface ShellSnap {
  readonly wall: string;
  readonly end: "start" | "end";
  /** Key of the wall the end now meets. */
  readonly to: string;
  /** How far the end moved along its wall: longer is positive, shorter negative. */
  readonly moveMm: number;
  /** `corner`: the two walls end at one point. `tee`: this end stops on the other wall. */
  readonly join: "corner" | "tee";
}

export interface ShellOpenEnd {
  readonly wall: string;
  readonly end: "start" | "end";
  readonly at: Vec2;
  /** Distance to the nearest other wall, or null when it is the only wall. */
  readonly nearestMm: number | null;
}

export interface ShellRegion {
  /** Counter-clockwise, along wall centre lines. */
  readonly outline: readonly Vec2[];
  readonly areaM2: number;
  readonly inside: Vec2;
}

export interface AnalyticalShellPlan {
  readonly walls: readonly PlannedShellWall[];
  readonly openings: readonly PlannedShellOpening[];
  /** The floor's outer outlines, counter-clockwise along wall centre lines: one per separate block. */
  readonly footprints: readonly (readonly Vec2[])[];
  /** Outlines of the open-air courts named in `outdoors`. */
  readonly courts: readonly (readonly Vec2[])[];
  /** The regions the planned centre lines close, courts left out. */
  readonly regions: readonly ShellRegion[];
  readonly droppedWalls: readonly ShellDrop<ShellWallDropReason>[];
  readonly droppedOpenings: readonly ShellDrop<ShellOpeningDropReason>[];
  readonly merged: readonly ShellMerge[];
  readonly snapped: readonly ShellSnap[];
  readonly openEnds: readonly ShellOpenEnd[];
}

/** Each drop reason in words, for a report. */
export const SHELL_DROP_WORDS: Readonly<Record<ShellWallDropReason | ShellOpeningDropReason, string>> = {
  not_a_number: "a coordinate or size is not a number",
  duplicate: "the same GlobalId was given twice",
  thin: "thinner than the smallest wall kept",
  other_level: "outside this storey's height",
  above_floor: "starts above the floor",
  low: "too low to bound a room",
  short: "too short to bound a room",
  plain_hole: "a plain hole, neither a door nor a window",
  no_wall: "no kept wall at its place",
  interior: "in a wall between two rooms",
  does_not_fit: "does not fit in its wall",
  overlaps: "overlaps another opening in its wall",
};

const DEG = Math.PI / 180;
/** Walls within this angle of each other are parallel. */
const PARALLEL_SIN = Math.sin(1 * DEG);
/** Walls meet at an end only when at least this far from parallel. */
const MEET_SIN = Math.sin(10 * DEG);
/** A wall may start this far above the floor and still stand on it. */
const BASE_SLACK_MM = 300;
/** Layers of one wall overlap at least this far along it (or half the shorter one). */
const LAYER_OVERLAP_MM = 300;
/** How far to the side of a centre line the outside test looks. */
const PROBE_MM = 20;
/** Points closer than this are one point. */
const SAME_MM = 1;
/** A door or window stays this far clear of its wall's ends. */
const END_CLEAR_MM = 50;
/** An opening this far beyond a wall face is still in that wall. */
const IN_WALL_MM = 150;
/** The narrowest and lowest opening seated. */
const MIN_OPENING_MM = 100;
const SNAP_PASSES = 4;

const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;
const along = (a: Vec2, u: Vec2, s: number): Vec2 => ({ x: a.x + u.x * s, y: a.y + u.y * s });
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const finite = (...v: readonly number[]): boolean => v.every((n) => typeof n === "number" && Number.isFinite(n));

interface Line {
  a: Vec2;
  b: Vec2;
  t: number;
  sources: string[];
  layers: boolean;
  pieces: boolean;
}

interface Frame {
  readonly u: Vec2;
  readonly n: Vec2;
  readonly len: number;
}

function frameOf(l: { readonly a: Vec2; readonly b: Vec2 }): Frame {
  const d = sub(l.b, l.a);
  const len = Math.hypot(d.x, d.y);
  const u = len > 0 ? { x: d.x / len, y: d.y / len } : { x: 1, y: 0 };
  return { u, n: { x: -u.y, y: u.x }, len };
}

/** Square up a nearly east-west or north-south wall, and point every wall the same way (west to east, then south to north). */
function straighten(a: Vec2, b: Vec2, snapDeg: number): { a: Vec2; b: Vec2 } {
  const ang = ((Math.atan2(b.y - a.y, b.x - a.x) / DEG) % 180 + 180) % 180;
  if (ang <= snapDeg || ang >= 180 - snapDeg) {
    const y = round((a.y + b.y) / 2, 0);
    return { a: { x: Math.min(a.x, b.x), y }, b: { x: Math.max(a.x, b.x), y } };
  }
  if (Math.abs(ang - 90) <= snapDeg) {
    const x = round((a.x + b.x) / 2, 0);
    return { a: { x, y: Math.min(a.y, b.y) }, b: { x, y: Math.max(a.y, b.y) } };
  }
  return a.x < b.x || (a.x === b.x && a.y <= b.y) ? { a, b } : { a: b, b: a };
}

/** Where the lines of two walls cross; null when they are parallel. The same point whichever wall is named first. */
function crossing(p: { readonly a: Vec2 }, fp: Frame, q: { readonly a: Vec2 }, fq: Frame): Vec2 | null {
  const denom = cross(fp.u, fq.u);
  if (Math.abs(denom) < 1e-9) return null;
  const s = cross(sub(q.a, p.a), fq.u) / denom;
  return along(p.a, fp.u, s);
}

function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const d = sub(b, a);
  const len2 = dot(d, d);
  const t = len2 > 0 ? Math.min(1, Math.max(0, dot(sub(p, a), d) / len2)) : 0;
  return Math.hypot(p.x - (a.x + d.x * t), p.y - (a.y + d.y * t));
}

function signedArea(points: readonly Vec2[]): number {
  let s = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i] as Vec2;
    const b = points[(i + 1) % points.length] as Vec2;
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

function keepWalls(sources: readonly ShellWallSource[], o: Required<Omit<AnalyticalShellOptions, "openings" | "outdoors">>, dropped: ShellDrop<ShellWallDropReason>[]): Line[] {
  const seen = new Set<string>();
  const out: Line[] = [];
  const sorted = [...sources].sort((a, b) => byText(a.globalId, b.globalId));
  for (const w of sorted) {
    const drop = (reason: ShellWallDropReason): void => void dropped.push({ globalId: w.globalId, reason });
    if (seen.has(w.globalId)) {
      drop("duplicate");
      continue;
    }
    seen.add(w.globalId);
    if (!finite(w.start?.x, w.start?.y, w.end?.x, w.end?.y, w.thicknessMm, w.baseMm, w.topMm)) drop("not_a_number");
    else if (w.thicknessMm < o.minWallThicknessMm) drop("thin");
    else if (w.topMm <= o.floorMm + 1 || w.baseMm >= o.floorMm + o.heightMm - 1) drop("other_level");
    else if (w.baseMm > o.floorMm + BASE_SLACK_MM) drop("above_floor");
    else if (Math.min(w.topMm, o.floorMm + o.heightMm) - Math.max(w.baseMm, o.floorMm) < Math.min(o.minWallHeightMm, o.heightMm)) drop("low");
    else if (Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y) < SAME_MM) drop("short");
    else out.push({ ...straighten(w.start, w.end, o.axisSnapDeg), t: w.thicknessMm, sources: [w.globalId], layers: false, pieces: false });
  }
  return out;
}

/** Layers side by side and pieces end to end become one wall each. */
function mergeWalls(lines: readonly Line[], endSnapMm: number, layerGapMm: number): Line[] {
  const frames = lines.map(frameOf);
  const parent = lines.map((_, i) => i);
  const find = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r] as number;
    while (parent[i] !== r) {
      const next = parent[i] as number;
      parent[i] = r;
      i = next;
    }
    return r;
  };
  const pairs: Array<{ i: number; layers: boolean }> = [];
  for (let i = 0; i < lines.length; i++) {
    const A = lines[i] as Line;
    const fa = frames[i] as Frame;
    for (let j = i + 1; j < lines.length; j++) {
      const B = lines[j] as Line;
      const fb = frames[j] as Frame;
      if (Math.abs(cross(fa.u, fb.u)) > PARALLEL_SIN) continue;
      const mid = { x: (B.a.x + B.b.x) / 2, y: (B.a.y + B.b.y) / 2 };
      const d = Math.abs(dot(sub(mid, A.a), fa.n));
      if (d > (A.t + B.t) / 2 + layerGapMm) continue;
      const s0 = dot(sub(B.a, A.a), fa.u);
      const s1 = dot(sub(B.b, A.a), fa.u);
      const overlap = Math.min(fa.len, Math.max(s0, s1)) - Math.max(0, Math.min(s0, s1));
      const pieces = d <= Math.max(A.t, B.t) / 2 && overlap >= -endSnapMm;
      const layers = !pieces && overlap >= Math.min(LAYER_OVERLAP_MM, Math.min(fa.len, fb.len) / 2);
      if (!pieces && !layers) continue;
      pairs.push({ i, layers });
      const ra = find(i);
      const rb = find(j);
      if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
    }
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < lines.length; i++) {
    const r = find(i);
    const g = groups.get(r);
    if (g) g.push(i);
    else groups.set(r, [i]);
  }
  const how = new Map<number, { layers: boolean; pieces: boolean }>();
  for (const p of pairs) {
    const r = find(p.i);
    const h = how.get(r) ?? { layers: false, pieces: false };
    if (p.layers) h.layers = true;
    else h.pieces = true;
    how.set(r, h);
  }
  const out: Line[] = [];
  for (const [root, members] of groups) {
    if (members.length === 1) {
      out.push(lines[root] as Line);
      continue;
    }
    // The longest member gives the direction; members at least half as long give the thickness.
    let ref = members[0] as number;
    for (const m of members) if ((frames[m] as Frame).len > (frames[ref] as Frame).len + 1e-6) ref = m;
    const R = lines[ref] as Line;
    const fr = frames[ref] as Frame;
    let lo = Infinity;
    let hi = -Infinity;
    let vLo = Infinity;
    let vHi = -Infinity;
    for (const m of members) {
      const M = lines[m] as Line;
      for (const p of [M.a, M.b]) {
        const s = dot(sub(p, R.a), fr.u);
        lo = Math.min(lo, s);
        hi = Math.max(hi, s);
      }
      if ((frames[m] as Frame).len < fr.len / 2) continue;
      const v = dot(sub({ x: (M.a.x + M.b.x) / 2, y: (M.a.y + M.b.y) / 2 }, R.a), fr.n);
      vLo = Math.min(vLo, v - M.t / 2);
      vHi = Math.max(vHi, v + M.t / 2);
    }
    const v = (vLo + vHi) / 2;
    const at = (s: number): Vec2 => ({ x: R.a.x + fr.u.x * s + fr.n.x * v, y: R.a.y + fr.u.y * s + fr.n.y * v });
    const h = how.get(root) ?? { layers: false, pieces: true };
    out.push({ a: at(lo), b: at(hi), t: vHi - vLo, sources: members.flatMap((m) => (lines[m] as Line).sources).sort(byText), layers: h.layers, pieces: h.pieces });
  }
  return out;
}

interface EndMove {
  readonly i: number;
  readonly end: 0 | 1;
  readonly to: Vec2;
}

/** Move each wall end onto the centre line of the wall it meets, all ends at once, a few times over. */
function snapEnds(lines: Line[], endSnapMm: number, minLenMm: number): void {
  for (let pass = 0; pass < SNAP_PASSES; pass++) {
    const frames = lines.map(frameOf);
    const moves: EndMove[] = [];
    for (let i = 0; i < lines.length; i++) {
      const W = lines[i] as Line;
      const fw = frames[i] as Frame;
      for (const end of [0, 1] as const) {
        const E = end === 1 ? W.b : W.a;
        const out = end === 1 ? fw.u : { x: -fw.u.x, y: -fw.u.y };
        let best: { natural: boolean; cost: number; p: Vec2 } | null = null;
        for (let j = 0; j < lines.length; j++) {
          if (j === i) continue;
          const T = lines[j] as Line;
          const ft = frames[j] as Frame;
          if (Math.abs(cross(fw.u, ft.u)) < MEET_SIN) continue;
          const p = i < j ? crossing(W, fw, T, ft) : crossing(T, ft, W, fw);
          if (!p) continue;
          const s = dot(sub(p, E), out);
          const reach = endSnapMm + T.t / 2;
          if (s > reach || s < -reach) continue;
          if (fw.len + s < Math.max(minLenMm, SAME_MM)) continue;
          const q = dot(sub(p, T.a), ft.u);
          const over = q < 0 ? -q : q > ft.len ? q - ft.len : 0;
          if (over > endSnapMm + W.t / 2) continue;
          // An end inside the other wall, or short of it, is that wall's. One well past it crossed it and went on.
          const natural = s >= -(T.t / 2 + 10);
          const cost = Math.abs(s) + over;
          if (!best || (natural && !best.natural) || (natural === best.natural && cost < best.cost - 1e-6)) best = { natural, cost, p };
        }
        if (best && Math.hypot(best.p.x - E.x, best.p.y - E.y) > 1e-4) moves.push({ i, end, to: best.p });
      }
    }
    if (moves.length === 0) return;
    for (const m of moves) {
      const W = lines[m.i] as Line;
      if (m.end === 1) W.b = m.to;
      else W.a = m.to;
    }
  }
}

interface Piece {
  readonly from: number;
  readonly to: number;
  /** Indoors on the left, on the right. */
  readonly left: boolean;
  readonly right: boolean;
}

/** The loops the outside-facing stretches make, each walked with indoors on its left. */
function loopsOf(edges: ReadonlyArray<{ readonly a: Vec2; readonly b: Vec2 }>): Vec2[][] {
  const points: Vec2[] = [];
  const idOf = (p: Vec2): number => {
    for (let i = 0; i < points.length; i++) {
      const q = points[i] as Vec2;
      if (Math.abs(q.x - p.x) <= SAME_MM && Math.abs(q.y - p.y) <= SAME_MM) return i;
    }
    points.push(p);
    return points.length - 1;
  };
  const es = edges.map((e) => ({ from: idOf(e.a), to: idOf(e.b), used: false })).filter((e) => e.from !== e.to);
  const leaving = new Map<number, number[]>();
  es.forEach((e, k) => {
    const list = leaving.get(e.from);
    if (list) list.push(k);
    else leaving.set(e.from, [k]);
  });
  const angle = (from: number, to: number): number => Math.atan2((points[to] as Vec2).y - (points[from] as Vec2).y, (points[to] as Vec2).x - (points[from] as Vec2).x);
  const loops: Vec2[][] = [];
  for (let k = 0; k < es.length; k++) {
    const first = es[k] as (typeof es)[number];
    if (first.used) continue;
    const ids: number[] = [];
    let e = first;
    let closed = false;
    for (let guard = 0; guard <= es.length; guard++) {
      e.used = true;
      ids.push(e.from);
      if (e.to === first.from) {
        closed = true;
        break;
      }
      // Where several stretches leave a corner, the sharpest left turn keeps to the same block.
      const back = angle(e.to, e.from);
      let next: (typeof es)[number] | null = null;
      let turn = Infinity;
      for (const c of leaving.get(e.to) ?? []) {
        const cand = es[c] as (typeof es)[number];
        if (cand.used) continue;
        let cw = back - angle(cand.from, cand.to);
        while (cw <= 1e-9) cw += 2 * Math.PI;
        if (cw < turn) {
          turn = cw;
          next = cand;
        }
      }
      if (!next) break;
      e = next;
    }
    if (!closed || ids.length < 3) continue;
    const ring = ids.map((i) => points[i] as Vec2);
    const tidy = ring.filter((p, i) => {
      const a = ring[(i - 1 + ring.length) % ring.length] as Vec2;
      const b = ring[(i + 1) % ring.length] as Vec2;
      return Math.abs(cross(sub(p, a), sub(b, p))) > SAME_MM * Math.hypot(b.x - a.x, b.y - a.y);
    });
    if (tidy.length >= 3) loops.push(tidy.map((p) => ({ x: round(p.x), y: round(p.y) })));
  }
  return loops;
}

/** Plan the stand-in walls and openings for one storey of a linked model. */
export function planAnalyticalShell(walls: readonly ShellWallSource[], openings: readonly ShellOpeningSource[], options: AnalyticalShellOptions): AnalyticalShellPlan {
  const o = { ...ANALYTICAL_SHELL_DEFAULTS, ...Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined)) } as Required<Omit<AnalyticalShellOptions, "openings" | "outdoors">> & AnalyticalShellOptions;
  const mode = options.openings ?? "exterior";
  const droppedWalls: Array<ShellDrop<ShellWallDropReason>> = [];
  const droppedOpenings: Array<ShellDrop<ShellOpeningDropReason>> = [];

  let lines = mergeWalls(keepWalls(walls, o, droppedWalls), o.endSnapMm, o.layerGapMm);
  lines = lines.filter((l) => {
    if (frameOf(l).len >= o.minWallLengthMm) return true;
    for (const id of l.sources) droppedWalls.push({ globalId: id, reason: "short" });
    return false;
  });
  lines.sort((p, q) => p.a.x - q.a.x || p.a.y - q.a.y || p.b.x - q.b.x || p.b.y - q.b.y || byText(p.sources[0] ?? "", q.sources[0] ?? ""));
  const before = lines.map((l) => ({ a: l.a, b: l.b }));
  snapEnds(lines, o.endSnapMm, o.minWallLengthMm);
  for (const l of lines) {
    l.a = { x: round(l.a.x), y: round(l.a.y) };
    l.b = { x: round(l.b.x), y: round(l.b.y) };
  }
  const frames = lines.map(frameOf);
  const keyOf = (i: number): string => `w${i + 1}`;

  // What each end meets now, and how far it moved to get there.
  const snapped: ShellSnap[] = [];
  const openEnds: ShellOpenEnd[] = [];
  lines.forEach((W, i) => {
    const fw = frames[i] as Frame;
    for (const end of [0, 1] as const) {
      const E = end === 1 ? W.b : W.a;
      let met = -1;
      let nearest: number | null = null;
      lines.forEach((T, j) => {
        if (j === i) return;
        const d = distanceToSegment(E, T.a, T.b);
        if (nearest === null || d < nearest) nearest = d;
        if (d <= SAME_MM && met < 0 && Math.abs(cross(fw.u, (frames[j] as Frame).u)) >= MEET_SIN) met = j;
      });
      const name = end === 1 ? "end" : "start";
      if (met < 0) {
        openEnds.push({ wall: keyOf(i), end: name, at: E, nearestMm: nearest === null ? null : round(nearest, 1) });
        continue;
      }
      const was = end === 1 ? (before[i] as { b: Vec2 }).b : (before[i] as { a: Vec2 }).a;
      const move = dot(sub(E, was), end === 1 ? fw.u : { x: -fw.u.x, y: -fw.u.y });
      if (Math.abs(move) < 0.5) continue;
      const T = lines[met] as Line;
      const corner = Math.hypot(E.x - T.a.x, E.y - T.a.y) <= SAME_MM || Math.hypot(E.x - T.b.x, E.y - T.b.y) <= SAME_MM;
      snapped.push({ wall: keyOf(i), end: name, to: keyOf(met), moveMm: round(move, 1), join: corner ? "corner" : "tee" });
    }
  });

  // The regions the centre lines close; the smallest one round a point is the room (or court) it is in.
  const found = regionsOf(lines.map((l, i) => ({ elementId: keyOf(i) as ElementId, start: l.a, end: l.b }))).map((r) => ({ outline: r.outline, inside: r.inside, box: boxOf(r.outline), area: outlineAreaMm2(r.outline), court: false }));
  const regionAt = (p: Vec2): (typeof found)[number] | null => {
    let best: (typeof found)[number] | null = null;
    for (const r of found) {
      if (p.x < r.box.minX || p.x > r.box.maxX || p.y < r.box.minY || p.y > r.box.maxY) continue;
      if ((!best || r.area < best.area) && containsPoint(r.outline, p)) best = r;
    }
    return best;
  };
  for (const p of options.outdoors ?? []) {
    const r = finite(p?.x, p?.y) ? regionAt(p) : null;
    if (r) r.court = true;
  }
  const indoors = (p: Vec2): boolean => {
    const r = regionAt(p);
    return r !== null && !r.court;
  };

  // Each wall, cut where others meet it: which side of each piece is indoors.
  const stations: number[][] = lines.map((_, i) => [0, (frames[i] as Frame).len]);
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const A = lines[i] as Line;
      const B = lines[j] as Line;
      const fa = frames[i] as Frame;
      const fb = frames[j] as Frame;
      const p = crossing(A, fa, B, fb);
      if (!p) continue;
      const sa = dot(sub(p, A.a), fa.u);
      const sb = dot(sub(p, B.a), fb.u);
      if (sa < -SAME_MM || sa > fa.len + SAME_MM || sb < -SAME_MM || sb > fb.len + SAME_MM) continue;
      (stations[i] as number[]).push(Math.min(fa.len, Math.max(0, sa)));
      (stations[j] as number[]).push(Math.min(fb.len, Math.max(0, sb)));
    }
  }
  const outerEdges: Array<{ a: Vec2; b: Vec2 }> = [];
  const plannedWalls: PlannedShellWall[] = lines.map((W, i) => {
    const fw = frames[i] as Frame;
    const cuts = [...(stations[i] as number[])].sort((p, q) => p - q);
    const pieces: Piece[] = [];
    for (let k = 0; k + 1 < cuts.length; k++) {
      const from = cuts[k] as number;
      const to = cuts[k + 1] as number;
      if (to - from <= SAME_MM) continue;
      const mid = along(W.a, fw.u, (from + to) / 2);
      pieces.push({ from, to, left: indoors(along(mid, fw.n, PROBE_MM)), right: indoors(along(mid, fw.n, -PROBE_MM)) });
    }
    const spans: ShellSpan[] = [];
    let outside = 0;
    let bounding = 0;
    for (const p of pieces) {
      if (p.left || p.right) bounding += p.to - p.from;
      if (p.left === p.right) continue;
      outside += p.to - p.from;
      const side = p.left ? "right" : "left";
      const a = along(W.a, fw.u, p.from);
      const b = along(W.a, fw.u, p.to);
      outerEdges.push(p.left ? { a, b } : { a: b, b: a });
      const last = spans[spans.length - 1];
      if (last && last.outside === side && Math.abs(last.toMm - p.from) <= SAME_MM) spans[spans.length - 1] = { ...last, toMm: round(p.to) };
      else spans.push({ fromMm: round(p.from), toMm: round(p.to), outside: side });
    }
    const exposure: ShellWallExposure = bounding <= SAME_MM ? "free" : outside <= SAME_MM ? "interior" : outside >= fw.len - SAME_MM ? "exterior" : "mixed";
    return { key: keyOf(i), start: W.a, end: W.b, thicknessMm: round(W.t), lengthMm: round(fw.len), exposure, exteriorSpans: spans, sources: W.sources };
  });
  const loops = loopsOf(outerEdges);

  const merged: ShellMerge[] = [];
  lines.forEach((l, i) => {
    if (l.sources.length > 1) merged.push({ wall: keyOf(i), sources: l.sources, how: l.layers && l.pieces ? "layers and pieces" : l.layers ? "layers" : "pieces" });
  });

  const plannedOpenings = mode === "none" ? [] : seatOpenings(openings, lines, frames, plannedWalls, o, mode, droppedOpenings);

  return {
    walls: plannedWalls,
    openings: plannedOpenings,
    footprints: loops.filter((l) => signedArea(l) > 0),
    courts: loops.filter((l) => signedArea(l) < 0).map((l) => [...l].reverse()),
    regions: found.filter((r) => !r.court).map((r) => ({ outline: r.outline, areaM2: round(r.area / MM2_PER_M2, 3), inside: { x: round(r.inside.x), y: round(r.inside.y) } })),
    droppedWalls: droppedWalls.sort((a, b) => byText(a.globalId, b.globalId)),
    droppedOpenings: droppedOpenings.sort((a, b) => byText(a.globalId, b.globalId)),
    merged,
    snapped,
    openEnds,
  };
}

function seatOpenings(
  sources: readonly ShellOpeningSource[],
  lines: readonly Line[],
  frames: readonly Frame[],
  walls: readonly PlannedShellWall[],
  o: { readonly floorMm: number; readonly heightMm: number },
  mode: "exterior" | "all",
  dropped: Array<ShellDrop<ShellOpeningDropReason>>,
): PlannedShellOpening[] {
  const seen = new Set<string>();
  const seated: Array<Omit<PlannedShellOpening, "key"> & { readonly wallIndex: number }> = [];
  for (const s of [...sources].sort((a, b) => byText(a.globalId, b.globalId))) {
    const drop = (reason: ShellOpeningDropReason): void => void dropped.push({ globalId: s.globalId, reason });
    if (seen.has(s.globalId)) {
      drop("duplicate");
      continue;
    }
    seen.add(s.globalId);
    if (!finite(s.center?.x, s.center?.y, s.widthMm, s.baseMm, s.topMm)) {
      drop("not_a_number");
      continue;
    }
    if (s.openingKind !== "door" && s.openingKind !== "window") {
      drop("plain_hole");
      continue;
    }
    if (s.topMm <= o.floorMm + 1 || s.baseMm >= o.floorMm + o.heightMm - 1) {
      drop("other_level");
      continue;
    }
    let host = -1;
    let off = Infinity;
    lines.forEach((W, i) => {
      const f = frames[i] as Frame;
      const rel = sub(s.center, W.a);
      const station = dot(rel, f.u);
      const d = Math.abs(dot(rel, f.n));
      if (station < 0 || station > f.len || d > W.t / 2 + IN_WALL_MM) return;
      if (d < off - 1e-6) {
        off = d;
        host = i;
      }
    });
    if (host < 0) {
      drop("no_wall");
      continue;
    }
    const W = lines[host] as Line;
    const f = frames[host] as Frame;
    const wall = walls[host] as PlannedShellWall;
    const station = dot(sub(s.center, W.a), f.u);
    const span = wall.exteriorSpans.find((x) => station >= x.fromMm && station <= x.toMm);
    if (mode === "exterior" && !span) {
      drop("interior");
      continue;
    }
    const from = Math.max(END_CLEAR_MM, station - s.widthMm / 2);
    const to = Math.min(f.len - END_CLEAR_MM, station + s.widthMm / 2);
    const sill = Math.max(0, s.baseMm - o.floorMm);
    const head = Math.min(o.heightMm, s.topMm - o.floorMm);
    if (to - from < MIN_OPENING_MM || head - sill < MIN_OPENING_MM) {
      drop("does_not_fit");
      continue;
    }
    seated.push({
      wallIndex: host,
      wall: wall.key,
      openingKind: s.openingKind,
      alongMm: round((from + to) / 2),
      widthMm: round(to - from),
      heightMm: round(head - sill),
      sillMm: round(sill),
      exterior: span !== undefined,
      side: span?.outside === "right" ? -1 : 1,
      source: s.globalId,
    });
  }
  seated.sort((a, b) => a.wallIndex - b.wallIndex || a.alongMm - b.alongMm || byText(a.source, b.source));
  const out: PlannedShellOpening[] = [];
  let last: (typeof seated)[number] | null = null;
  for (const s of seated) {
    if (last && last.wallIndex === s.wallIndex && s.alongMm - s.widthMm / 2 < last.alongMm + last.widthMm / 2 + SAME_MM) {
      dropped.push({ globalId: s.source, reason: "overlaps" });
      continue;
    }
    last = s;
    const { wallIndex: _wallIndex, ...rest } = s;
    out.push({ key: `o${out.length + 1}`, ...rest });
  }
  return out;
}

/** A room the drawn walls close: any key, and its outline. */
export interface ShellRoomRef {
  readonly key: string;
  readonly outline: readonly Vec2[];
}

export interface ShellSpaceMatch {
  readonly space: string;
  readonly room: string;
  /** The room's area over the linked room's footprint area; null when the linked room gave only a point. */
  readonly areaRatio: number | null;
}

export interface ShellSpaceMatching {
  /** One linked room to one closed room. */
  readonly matched: readonly ShellSpaceMatch[];
  /** A linked room in a closed room another linked room already took (a wall between them was left out). */
  readonly shared: ReadonlyArray<{ readonly space: string; readonly room: string; readonly with: string }>;
  /** A linked room no closed room is at: the walls round it do not close. */
  readonly unmatched: ReadonlyArray<{ readonly space: string; readonly at: Vec2 | null }>;
  /** Closed rooms no linked room is in (a shaft, a court, a room the linked model did not name). */
  readonly unassignedRooms: readonly string[];
}

/** The least a room and a linked room's footprint must share to be the same room. */
const SAME_ROOM_SHARE = 0.2;
/** A linked room this far inside a taken room shares it. */
const SHARED_ROOM_SHARE = 0.5;

/** Keep a linked room's re-entrant corners. A convex hull can include an adjoining room. */
function footprintOf(s: ShellSpaceSource): readonly Vec2[] | null {
  if (s.polygon?.length) return s.polygon;
  const b = s.box;
  if (b && b.length >= 5 && finite(b[0] as number, b[1] as number, b[3] as number, b[4] as number)) {
    const [x0, y0, , x1, y1] = b as [number, number, number, number, number];
    if (x1 > x0 && y1 > y0) return [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  }
  return null;
}

/** A centroid inside a shaft cannot identify the room surrounding it. */
function footprintPoint(foot: readonly Vec2[], holes: readonly (readonly Vec2[])[], box: Box): Vec2 | null {
  const p = pointInside(foot);
  if (!p || !holes.some((h) => containsPoint(h, p))) return p;
  const spans = segmentSpansInOutline(foot, { x: box.minX, y: p.y }, { x: box.maxX, y: p.y }, holes);
  const first = spans[0];
  return first ? { x: box.minX + (first[0] + first[1]) / 2, y: p.y } : null;
}

/**
 * Pair a linked model's rooms with the rooms the drawn walls close, one to
 * one, best fit first. The fit is the net area the two share, excluding holes, over
 * the larger of the two. Deterministic for any input order.
 */
export function matchShellSpaces(rooms: readonly ShellRoomRef[], spaces: readonly ShellSpaceSource[]): ShellSpaceMatching {
  const rs = rooms.map((r) => ({ key: r.key, outline: r.outline, area: outlineAreaMm2(r.outline), box: boxOf(r.outline) as Box }));
  const seen = new Set<string>();
  const ss = [...spaces]
    .sort((a, b) => byText(a.globalId, b.globalId))
    .filter((s) => !seen.has(s.globalId) && seen.add(s.globalId))
    .map((s) => {
      const outline = footprintOf(s);
      const holes = s.holes ?? [];
      const foot = outline && !areaRingsProblem(outline, holes) ? outline : null;
      const box = foot ? boxOf(foot) : null;
      const at = s.at && finite(s.at.x, s.at.y) ? s.at : foot && box ? footprintPoint(foot, holes, box) : null;
      const area = foot ? outlineAreaMm2(foot) - holes.reduce((sum, h) => sum + outlineAreaMm2(h), 0) : 0;
      return { id: s.globalId, foot, holes, at, area, box };
    });
  const fits: Array<{ s: number; r: number; fit: number; inSpace: number }> = [];
  ss.forEach((s, si) => {
    rs.forEach((r, ri) => {
      if (r.area <= 0) return;
      if (s.foot && s.box) {
        const b = s.box;
        if (b.maxX < r.box.minX || b.minX > r.box.maxX || b.maxY < r.box.minY || b.minY > r.box.maxY) return;
        const shared = polygonOverlapAreaMm2(r.outline, s.foot) - s.holes.reduce((sum, h) => sum + polygonOverlapAreaMm2(r.outline, h), 0);
        if (shared <= 0) return;
        fits.push({ s: si, r: ri, fit: shared / Math.max(r.area, s.area), inSpace: shared / Math.min(r.area, s.area) });
      } else if (s.at && containsPoint(r.outline, s.at)) fits.push({ s: si, r: ri, fit: 1, inSpace: 1 });
    });
  });
  fits.sort((a, b) => b.fit - a.fit || a.s - b.s || a.r - b.r);
  const roomOf = new Map<number, number>();
  const spaceOf = new Map<number, number>();
  for (const f of fits) {
    if (f.fit < SAME_ROOM_SHARE || roomOf.has(f.s) || spaceOf.has(f.r)) continue;
    roomOf.set(f.s, f.r);
    spaceOf.set(f.r, f.s);
  }
  const matched: ShellSpaceMatch[] = [];
  const shared: Array<{ space: string; room: string; with: string }> = [];
  const unmatched: Array<{ space: string; at: Vec2 | null }> = [];
  ss.forEach((s, si) => {
    const ri = roomOf.get(si);
    if (ri !== undefined) {
      const r = rs[ri] as (typeof rs)[number];
      matched.push({ space: s.id, room: r.key, areaRatio: s.foot ? round(r.area / s.area, 3) : null });
      return;
    }
    const taken = fits.filter((f) => f.s === si && f.inSpace >= SHARED_ROOM_SHARE && spaceOf.has(f.r)).sort((a, b) => b.inSpace - a.inSpace || a.r - b.r)[0];
    const holder = taken ? spaceOf.get(taken.r) : undefined;
    if (taken && holder !== undefined) shared.push({ space: s.id, room: (rs[taken.r] as (typeof rs)[number]).key, with: (ss[holder] as (typeof ss)[number]).id });
    else unmatched.push({ space: s.id, at: s.at ? { x: round(s.at.x), y: round(s.at.y) } : null });
  });
  return { matched, shared, unmatched, unassignedRooms: rs.flatMap((r, ri) => (spaceOf.has(ri) ? [] : [r.key])) };
}
