import { isReadonlyArray } from "../is-readonly-array";
import type { Vec2 } from "../types";
import type { RunPoint } from "../routing/types";
import type { ConvexLoft } from "../registry/kind-row-faces";
import { triangulateSimplePolygon } from "../drawing/polygon-clip";
import { areaConvexPieces, signedPolygonArea } from "../placement/area-pieces";
import { areaRingsProblem } from "../placement/area-holes";
import { DEFAULT_UNIT_SYSTEM, lengthText, type UnitSystem } from "../display-units";

/**
 * One closed cross-section swept along a path, as a closed triangle mesh: a
 * cornice, a band course or a ridge cap run along a wall or a roof, a handrail
 * along its run. Any kind whose body is "this outline, carried along that
 * line" builds it here, so 3D, sections, clash checks and export read one body.
 *
 * The section's `x` is plan distance to the left of travel, `y` is height above
 * the path, both in mm. Every station keeps the section upright: it turns in
 * plan only, so each corner is a plumb mitre on the line bisecting the two
 * legs, and a path that climbs (a rake) carries the section at each point's
 * own `z`. A closed path (`closed`, or its last point on its first) has no
 * ends; an open one is capped at both.
 */

/** Most corners a section may have: enough for a moulded cornice with coves drawn as arcs. */
export const SWEEP_SECTION_MAX_CORNERS = 128;
/** Most points a path may have. */
export const SWEEP_PATH_MAX_POINTS = 512;
/** Sharpest turn a path may make at a corner, degrees off straight on. A sharper turn mitres to a spike. */
export const SWEEP_MAX_TURN_DEG = 150;
/** Section turns gentler than this are drawn smooth (a cove, a half round); sharper ones keep a crisp edge. */
const SMOOTH_TURN_DEG = 35;
/** How far one texture tile reaches, mm: the same as a body the viewer maps by box. */
const UV_TILE_MM = 1500;
const EPS = 1e-6;

export interface SweptSection {
  /** Flat `[x0, y0, z0, …]`, world mm. */
  readonly positionsMm: number[];
  /** Triangle triples, counter-clockwise seen from outside. */
  readonly indices: number[];
  /** `[u0, v0, …]`: along the path and round the section, one unit per 1.5 m. */
  readonly uvs: number[];
  /** The body as convex pieces that fill it once: each convex part of the section, carried along each leg. */
  readonly convex: ConvexLoft[];
}

const same = (a: Vec2, b: Vec2) => Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;

/** The path without a repeated closing point, and whether it closes. */
function pathOf(path: readonly RunPoint[], closed: boolean | undefined): { readonly points: readonly RunPoint[]; readonly closed: boolean } {
  const last = path[path.length - 1];
  const repeats = path.length > 2 && last !== undefined && same(path[0]!, last);
  return { points: repeats ? path.slice(0, -1) : path, closed: closed === true || repeats };
}

/** The section counter-clockwise, without a repeated closing point. */
function sectionOf(section: readonly Vec2[]): readonly Vec2[] {
  const ring = section.length > 3 && same(section[0]!, section[section.length - 1]!) ? section.slice(0, -1) : section;
  return signedPolygonArea(ring) < 0 ? [...ring].reverse() : ring;
}

interface Leg {
  readonly dir: Vec2;
  readonly left: Vec2;
  readonly length: number;
}

function legsOf(points: readonly RunPoint[], closed: boolean): Leg[] {
  const out: Leg[] = [];
  const count = closed ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    const dir = length > EPS ? { x: dx / length, y: dy / length } : { x: 0, y: 0 };
    out.push({ dir, left: { x: -dir.y, y: dir.x }, length });
  }
  return out;
}

/**
 * The mitre at each station: the plan direction a section's `x` runs along there (`across`), how far one mm of `x`
 * reaches along it (`stretch`, 1 on a straight run, 1/cos of half the turn at a corner) and how far one mm of `x`
 * shifts the station along each leg (`slide`, positive ahead of the corner on the leg before it).
 */
function mitresOf(legs: readonly Leg[], stations: number, closed: boolean): { readonly across: Vec2; readonly slide: number; readonly turnDeg: number }[] {
  const out: { across: Vec2; slide: number; turnDeg: number }[] = [];
  for (let i = 0; i < stations; i++) {
    const before = closed ? legs[(i - 1 + legs.length) % legs.length] : legs[i - 1];
    const after = closed ? legs[i % legs.length] : legs[i];
    if (!before || !after) {
      const leg = (before ?? after)!;
      out.push({ across: leg.left, slide: 0, turnDeg: 0 });
      continue;
    }
    const cos = Math.max(-1, Math.min(1, before.dir.x * after.dir.x + before.dir.y * after.dir.y));
    const turnDeg = (Math.acos(cos) * 180) / Math.PI;
    const bis = { x: before.left.x + after.left.x, y: before.left.y + after.left.y };
    const len = Math.hypot(bis.x, bis.y);
    if (len < EPS) {
      out.push({ across: before.left, slide: 0, turnDeg: 180 });
      continue;
    }
    const unit = { x: bis.x / len, y: bis.y / len };
    const k = 1 / (unit.x * before.left.x + unit.y * before.left.y);
    const across = { x: unit.x * k, y: unit.y * k };
    // A point x to the left sits x·tan(half turn) past the corner on a right turn, short of it on a left.
    out.push({ across, slide: across.x * before.dir.x + across.y * before.dir.y, turnDeg });
  }
  return out;
}

/** Why `section` can't be swept along `path`, in words (lengths in `units`), or null when it can. */
export function sectionSweepProblem(section: readonly Vec2[], path: readonly RunPoint[], closed?: boolean, units: UnitSystem = DEFAULT_UNIT_SYSTEM): string | null {
  if (!isReadonlyArray(section) || !isReadonlyArray(path)) return "Give a section outline and a path";
  if (section.length > SWEEP_SECTION_MAX_CORNERS + 1) return `The section has ${section.length} corners; give at most ${SWEEP_SECTION_MAX_CORNERS}`;
  const ring = areaRingsProblem(section);
  if (ring) return `The section ${ring.replace(/^outline /, "")}`;
  if (section.some((p) => Math.abs(p.x) > 20_000 || Math.abs(p.y) > 20_000)) return "Keep every section corner within 20 m of the path";
  if (path.length > SWEEP_PATH_MAX_POINTS) return `The path has ${path.length} points; give at most ${SWEEP_PATH_MAX_POINTS}`;
  if (path.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z))) return "Every path point needs a finite x, y and z";
  const run = pathOf(path, closed);
  if (run.points.length < 2 || (run.closed && run.points.length < 3)) return run.closed ? "A closed path needs at least three corners" : "A path needs at least two points";
  const legs = legsOf(run.points, run.closed);
  const short = legs.findIndex((l) => l.length < 1);
  if (short >= 0) return `Path leg ${short + 1} is shorter than 1 mm; remove the repeated point`;
  const sec = sectionOf(section);
  const xs = sec.map((p) => p.x);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const stations = run.points.length;
  const mitres = mitresOf(legs, stations, run.closed);
  const sharp = mitres.findIndex((m) => m.turnDeg > SWEEP_MAX_TURN_DEG);
  if (sharp >= 0) return `The path turns more than ${SWEEP_MAX_TURN_DEG}° at point ${sharp + 1}; add a point to round the corner`;
  for (let i = 0; i < legs.length; i++) {
    const from = mitres[i]!;
    const to = mitres[(i + 1) % stations]!;
    // Where the section's widest x reaches along this leg at each end; the leg must stay longer than both mitres take.
    for (const x of [xMin, xMax]) {
      const start = -x * from.slide;
      const end = run.closed || i + 1 < stations ? x * to.slide : 0;
      if (legs[i]!.length + end - start < 1) return `Path leg ${i + 1} is too short for a section ${lengthText(Math.max(Math.abs(xMin), Math.abs(xMax)), units)} wide to turn its corners; lengthen it or use a narrower section`;
    }
  }
  return null;
}

/**
 * `section` (x left of travel, y up, mm) swept along `path` (world mm), or null when `sectionSweepProblem` refuses
 * the pair. Sharp section corners keep their own vertices so 3D draws a crisp edge; gentle ones (a cove, a half
 * round) share one so it shades smooth.
 */
export function sweepSection(section: readonly Vec2[], path: readonly RunPoint[], closed?: boolean): SweptSection | null {
  if (sectionSweepProblem(section, path, closed)) return null;
  const run = pathOf(path, closed);
  const sec = sectionOf(section);
  const n = sec.length;
  const legs = legsOf(run.points, run.closed);
  const stationCount = run.points.length;
  const mitres = mitresOf(legs, stationCount, run.closed);
  const positionsMm: number[] = [];
  const indices: number[] = [];
  const uvs: number[] = [];
  const vertex = (x: number, y: number, z: number, u: number, v: number): number => {
    positionsMm.push(x, y, z);
    uvs.push(u, v);
    return positionsMm.length / 3 - 1;
  };
  const at = (station: number, q: Vec2): readonly [number, number, number] => {
    const p = run.points[station % stationCount]!;
    const m = mitres[station % stationCount]!;
    return [p.x + m.across.x * q.x, p.y + m.across.y * q.x, p.z + q.y];
  };

  // Round the section: which corners turn gently (shared vertex) and how far round each corner is (texture v).
  const smooth = sec.map((q, i) => {
    const a = sec[(i - 1 + n) % n]!;
    const b = sec[(i + 1) % n]!;
    const u = { x: q.x - a.x, y: q.y - a.y };
    const w = { x: b.x - q.x, y: b.y - q.y };
    const cos = (u.x * w.x + u.y * w.y) / (Math.hypot(u.x, u.y) * Math.hypot(w.x, w.y));
    // The first corner is where the texture wraps round, so it keeps two vertices.
    return i > 0 && Math.acos(Math.max(-1, Math.min(1, cos))) < (SMOOTH_TURN_DEG * Math.PI) / 180;
  });
  const round: number[] = [0];
  for (let i = 1; i <= n; i++) round.push(round[i - 1]! + Math.hypot(sec[i % n]!.x - sec[i - 1]!.x, sec[i % n]!.y - sec[i - 1]!.y));

  let along = 0;
  for (let leg = 0; leg < legs.length; leg++) {
    const s0 = leg;
    const s1 = leg + 1;
    const u0 = along / UV_TILE_MM;
    const u1 = (along + legs[leg]!.length) / UV_TILE_MM;
    along += legs[leg]!.length;
    // One ring of side vertices per end of the leg: a smooth corner once, a sharp one twice (one per face).
    const ring = (station: number, u: number) => {
      const own: { before: number; after: number }[] = [];
      for (let i = 0; i < n; i++) {
        const [x, y, z] = at(station, sec[i]!);
        const v = round[i]! / UV_TILE_MM;
        const after = vertex(x, y, z, u, v);
        const before = smooth[i] ? after : vertex(x, y, z, u, i === 0 ? round[n]! / UV_TILE_MM : v);
        own.push({ before, after });
      }
      return own;
    };
    const a = ring(s0, u0);
    const b = ring(s1, u1);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      // Edge i→j of a counter-clockwise section faces out; with travel it makes an outward quad.
      const a0 = a[i]!.after;
      const a1 = a[j]!.before;
      const b0 = b[i]!.after;
      const b1 = b[j]!.before;
      indices.push(a0, a1, b1, a0, b1, b0);
    }
  }

  if (!run.closed) {
    // Caps: the section triangulated, counter-clockwise faces along travel, so the end cap as is and the start reversed.
    const key = (q: Vec2) => `${q.x},${q.y}`;
    const slot = new Map(sec.map((q, i) => [key(q), i] as const));
    const tris = triangulateSimplePolygon(sec, true);
    const cap = (station: number) => sec.map((q) => {
      const [x, y, z] = at(station, q);
      return vertex(x, y, z, q.x / UV_TILE_MM, q.y / UV_TILE_MM);
    });
    const startCap = cap(0);
    const endCap = cap(stationCount - 1);
    for (const [p, q, r] of tris) {
      const ia = slot.get(key(p));
      const ib = slot.get(key(q));
      const ic = slot.get(key(r));
      if (ia === undefined || ib === undefined || ic === undefined) continue;
      indices.push(endCap[ia]!, endCap[ib]!, endCap[ic]!, startCap[ia]!, startCap[ic]!, startCap[ib]!);
    }
  }

  const pieces = areaConvexPieces(sec)
    .map((piece) => piece.filter((q, i) => {
      const prev = piece[(i + piece.length - 1) % piece.length]!;
      return Math.hypot(q.x - prev.x, q.y - prev.y) > 1e-6;
    }))
    .filter((piece) => piece.length >= 3);
  const convex: ConvexLoft[] = [];
  for (let leg = 0; leg < legs.length; leg++) {
    for (const piece of pieces) {
      const ringAt = (station: number) => piece.map((q) => {
        const [x, y, z] = at(station, q);
        return { x, y, z };
      });
      convex.push({ r0: ringAt(leg), r1: ringAt(leg + 1) });
    }
  }
  return { positionsMm, indices, uvs, convex };
}

/**
 * The line a section corner `x` mm to the left of `path` traces in plan, mitred at the path's corners the way
 * `sweepSection` mitres the body (a plan drawing's outer lines). A closed path's line repeats its first point last.
 */
export function sweepOffsetLine(path: readonly Vec2[], x: number, closed?: boolean): Vec2[] {
  const run = pathOf(path.map((p) => ({ x: p.x, y: p.y, z: 0 })), closed);
  if (run.points.length < 2) return [];
  const legs = legsOf(run.points, run.closed);
  const mitres = mitresOf(legs, run.points.length, run.closed);
  const out = run.points.map((p, i) => ({ x: p.x + mitres[i]!.across.x * x, y: p.y + mitres[i]!.across.y * x }));
  return run.closed ? [...out, out[0]!] : out;
}
