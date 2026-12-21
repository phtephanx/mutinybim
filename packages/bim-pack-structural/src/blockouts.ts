// SPDX-License-Identifier: Apache-2.0
import { lengthText, triangulateSimplePolygon, type ConvexLoft, type UnitSystem, type Vec2 } from "@permitzip/bim-kernel";
import { to } from "@permitzip/bim-units";
import { profileProperties, type PrecastSection, type ProfilePoint } from "./sections-precast";

/**
 * Blockouts in a precast beam (`struct.blockouts`): rectangular cuts down
 * through the whole section from one side face, over part of the member's
 * length. In a precast parking deck a column that rises between girder lines
 * passes through the joint between two double tees, and each tee's flange is
 * blocked out round it; a ledge, a spandrel or a stem can be notched the same
 * way, short of cutting a stem or web away.
 *
 * Stored on the beam itself (never its type: a blockout is where it is) as
 * compact JSON in millimetres, the way `architecture.glazing_dividers` keeps a
 * door's bars: `[{"along":9144,"side":"right","length":508,"depth":254}]`.
 *
 * - `along`: from the member's start to the blockout's centre, in plan;
 * - `side`: the face it cuts in from, `left` or `right` looking from the
 *   member's start to its end (`left` is the profile's +x);
 * - `length`: along the member;
 * - `depth`: across it, in from that side's outermost face (a double tee's
 *   flange edge, an inverted tee's ledge).
 *
 * The kit refuses a list that would fall outside the member, cut a stem (or a
 * single-web section's web) away entirely or cut the member through, and
 * every reader rechecks the stored list against the member as it is now: a
 * list that no longer fits (the beam was shortened) is drawn as no blockouts
 * at all, never as a broken solid.
 *
 * The cut member is still swept straight, so one body serves every reader:
 * the 3D view and sections draw the closed mesh, clash and clearance checks
 * test its convex pieces (the blocked-out part is no longer there), the
 * takeoff measures what is left, and IFC export writes the same mesh.
 */

export const BLOCKOUTS_KEY = "struct.blockouts";
export const BLOCKOUT_SIDES = ["left", "right"] as const;
export type BlockoutSide = (typeof BLOCKOUT_SIDES)[number];
/** At most this many per member, so the stored list stays short text. */
export const MAX_BLOCKOUTS = 6;
/** The longest stored list read back. */
export const BLOCKOUTS_MAX_LENGTH = 400;

export interface Blockout {
  /** From the member's start to the blockout's centre, plan mm. */
  readonly alongMm: number;
  readonly side: BlockoutSide;
  /** Along the member, mm. */
  readonly lengthMm: number;
  /** Across the member from that side's outermost face, mm. */
  readonly depthMm: number;
}

/** One stretch of the member with one cross-section: the profile kept between `lo` and `hi` across it, from station `s0` to `s1`. */
export interface BlockoutSegment {
  readonly s0: number;
  readonly s1: number;
  readonly lo: number;
  readonly hi: number;
  /** The left (`hi`) and right (`lo`) blockouts cutting this stretch, by index, or -1. */
  readonly left: number;
  readonly right: number;
}

// BIMScript stores lengths to 0.001 mm: accept rounding at a limit.
const ROUNDING = 0.0005;
const EPS = 1e-9;

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function xRange(profile: readonly ProfilePoint[]): { readonly min: number; readonly max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const p of profile) {
    if (p.x < min) min = p.x;
    if (p.x > max) max = p.x;
  }
  return { min, max };
}

/** The parts of a section that must keep some concrete everywhere: a double tee's two stems, else its web (the whole section of a rectangle). */
function stemsOf(sec: PrecastSection): readonly { readonly name: string; readonly lo: number; readonly hi: number }[] {
  if (sec.family === "double_tee" && sec.stemSpacing && sec.stemWidthBottom && sec.stemWidthTop) {
    const c = to(sec.stemSpacing, "mm") / 2;
    const half = Math.max(to(sec.stemWidthBottom, "mm"), to(sec.stemWidthTop, "mm")) / 2;
    return [
      { name: "left stem", lo: c - half, hi: c + half },
      { name: "right stem", lo: -c - half, hi: -c + half },
    ];
  }
  const half = to(sec.webWidth ?? sec.width, "mm") / 2;
  return [{ name: sec.family === "rectangular_beam" || sec.family === "spandrel" ? "section" : "web", lo: -half, hi: half }];
}

/** True when every vertical line meets the outline in one interval (each catalogue profile does): a cut down through it leaves one piece. */
function xMonotone(profile: readonly ProfilePoint[]): boolean {
  const n = profile.length;
  if (n < 3) return false;
  let iMin = 0;
  for (let i = 1; i < n; i++) if (profile[i]!.x < profile[iMin]!.x) iMin = i;
  // From the leftmost corner the outline runs right to its rightmost, then back left, never turning back on the way.
  let phase = 0;
  for (let k = 0; k < n; k++) {
    const a = profile[(iMin + k) % n]!;
    const b = profile[(iMin + k + 1) % n]!;
    const dx = b.x - a.x;
    if (phase === 0 && dx < -EPS) phase = 1;
    else if (phase === 1 && dx > EPS) return false;
  }
  return true;
}

/**
 * The member's stretches between blockout ends, each with the section kept
 * there. One stretch, the whole section, when there are none.
 */
export function blockoutSegments(profile: readonly ProfilePoint[], blockouts: readonly Blockout[], lengthMm: number): readonly BlockoutSegment[] {
  const { min, max } = xRange(profile);
  const stations = new Set<number>([0, lengthMm]);
  const spans = blockouts.map((b) => {
    const s0 = Math.max(0, b.alongMm - b.lengthMm / 2);
    const s1 = Math.min(lengthMm, b.alongMm + b.lengthMm / 2);
    stations.add(s0);
    stations.add(s1);
    return { s0, s1, cut: b.side === "left" ? max - b.depthMm : min + b.depthMm, side: b.side };
  });
  const sorted = [...stations].sort((a, b) => a - b);
  const out: BlockoutSegment[] = [];
  for (let k = 0; k + 1 < sorted.length; k++) {
    const s0 = sorted[k]!;
    const s1 = sorted[k + 1]!;
    if (s1 - s0 <= EPS) continue;
    let lo = min;
    let hi = max;
    let left = -1;
    let right = -1;
    spans.forEach((sp, i) => {
      if (sp.s0 > s0 + EPS || sp.s1 < s1 - EPS) return;
      if (sp.side === "left" && sp.cut < hi) [hi, left] = [sp.cut, i];
      if (sp.side === "right" && sp.cut > lo) [lo, right] = [sp.cut, i];
    });
    out.push({ s0, s1, lo, hi, left, right });
  }
  return out;
}

/**
 * Why a member can't take these blockouts, in words, or null. `lengthMm` is
 * the member's plan length; `name` names it in the words ("DT-A").
 */
export function blockoutsProblem(sec: PrecastSection, lengthMm: number, blockouts: readonly Blockout[], units?: UnitSystem, name = "the member"): string | null {
  const len = (mm: number, round?: "up" | "down") => lengthText(mm, units, round ? { round } : undefined);
  if (sec.member !== "beam") return `${sec.id} is a column: only a precast beam takes blockouts.`;
  if (!xMonotone(sec.profile)) return `${sec.id}'s outline can't be blocked out.`;
  if (blockouts.length > MAX_BLOCKOUTS) return `A member takes at most ${MAX_BLOCKOUTS} blockouts; ${name} would have ${blockouts.length}.`;
  const { min, max } = xRange(sec.profile);
  const width = max - min;
  for (const [i, b] of blockouts.entries()) {
    const n = i + 1;
    if (!b || typeof b !== "object" || !finite(b.alongMm) || !finite(b.lengthMm) || !finite(b.depthMm) || !(BLOCKOUT_SIDES as readonly string[]).includes(b.side)) {
      return `Blockout ${n} needs along, length and depth as lengths and side "left" or "right" (looking from the member's start to its end).`;
    }
    if (b.lengthMm <= 0 || b.depthMm <= 0) return `Blockout ${n}'s length and depth must be more than zero.`;
    const s0 = b.alongMm - b.lengthMm / 2;
    const s1 = b.alongMm + b.lengthMm / 2;
    if (s0 < -ROUNDING || s1 > lengthMm + ROUNDING) {
      return `Blockout ${n} falls outside ${name}: it runs from ${len(s0)} to ${len(s1)} along it, and ${name} is ${len(lengthMm)} long.`;
    }
    if (b.depthMm >= width - ROUNDING) return `Blockout ${n} is ${len(b.depthMm)} deep, as deep as ${name} is wide (${len(width)}): it would cut it through.`;
  }
  for (let i = 0; i < blockouts.length; i++) {
    for (let j = i + 1; j < blockouts.length; j++) {
      const a = blockouts[i]!;
      const b = blockouts[j]!;
      if (a.side !== b.side) continue;
      if (a.alongMm - a.lengthMm / 2 < b.alongMm + b.lengthMm / 2 - ROUNDING && b.alongMm - b.lengthMm / 2 < a.alongMm + a.lengthMm / 2 - ROUNDING) {
        return `Blockouts ${i + 1} and ${j + 1} overlap on the ${a.side} side of ${name}: make them one blockout.`;
      }
    }
  }
  const segments = blockoutSegments(sec.profile, blockouts, lengthMm);
  const stems = stemsOf(sec);
  for (const seg of segments) {
    if (seg.hi - seg.lo <= ROUNDING) return `Blockouts ${seg.right + 1} and ${seg.left + 1} together cut ${name} through ${len(seg.s0)} from its start.`;
    for (const stem of stems) {
      if (seg.hi <= stem.lo + ROUNDING) return `Blockout ${seg.left + 1} would cut ${sec.id}'s ${stem.name} away entirely: make it less than ${len(max - stem.lo, "down")} deep.`;
      if (seg.lo >= stem.hi - ROUNDING) return `Blockout ${seg.right + 1} would cut ${sec.id}'s ${stem.name} away entirely: make it less than ${len(stem.hi - min, "down")} deep.`;
    }
  }
  for (let k = 0; k + 1 < segments.length; k++) {
    const a = segments[k]!;
    const b = segments[k + 1]!;
    if (Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo) <= ROUNDING) {
      const left = a.left >= 0 ? a.left : b.left;
      const right = a.right >= 0 ? a.right : b.right;
      return `Blockouts ${right + 1} and ${left + 1} together cut ${name} through ${len(a.s1)} from its start: overlap them along the member or make one shallower.`;
    }
  }
  if (encodeBlockouts(blockouts).length > BLOCKOUTS_MAX_LENGTH) {
    return `The blockouts on ${name} exceed ${BLOCKOUTS_MAX_LENGTH} characters. Give fewer cuts or use shorter decimal lengths.`;
  }
  return null;
}

/** The stored text: compact JSON in mm, ordered along the member. */
export function encodeBlockouts(blockouts: readonly Blockout[]): string {
  // Preserve the checked coordinates. Rounding a centre and length independently
  // can put an end cut outside the beam, making every reader ignore the cuts.
  const rows = [...blockouts]
    .sort((a, b) => a.alongMm - b.alongMm || a.side.localeCompare(b.side))
    .map((b) => ({ along: b.alongMm, side: b.side, length: b.lengthMm, depth: b.depthMm }));
  return JSON.stringify(rows);
}

/** The stored text as blockouts, or null when it isn't a list of them. The list may still not fit its member: see `readBlockouts`. */
export function parseBlockouts(value: unknown): readonly Blockout[] | null {
  if (typeof value !== "string" || value.length > BLOCKOUTS_MAX_LENGTH) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(value);
  } catch {
    return null;
  }
  if (!Array.isArray(raw)) return null;
  const out: Blockout[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") return null;
    const { along, side, length, depth } = row as Record<string, unknown>;
    if (!finite(along) || !finite(length) || !finite(depth) || (side !== "left" && side !== "right")) return null;
    out.push({ alongMm: along, side, lengthMm: length, depthMm: depth });
  }
  return out;
}

/**
 * The blockouts stored on a member, rechecked against it as it is now: the
 * list when it fits, else null (nothing stored, not a list, or one that no
 * longer fits: the member is then drawn and measured whole).
 */
export function readBlockouts(value: unknown, sec: PrecastSection, lengthMm: number): readonly Blockout[] | null {
  const list = parseBlockouts(value);
  if (!list || list.length === 0) return null;
  return blockoutsProblem(sec, lengthMm, list) === null ? list : null;
}

/** Area of a stretch's section, mm². */
function slabArea(profile: readonly ProfilePoint[], lo: number, hi: number): number {
  const ring = slabRing(refine(profile, [lo, hi]), lo, hi);
  return ring.length >= 3 ? profileProperties(ring.map((i) => i.p)).areaMm2 : 0;
}

/** The section's volume left by the blockouts over a plan length, mm³ (its area × length less what they take). */
export function blockedOutVolumeMm3(profile: readonly ProfilePoint[], blockouts: readonly Blockout[], lengthMm: number): number {
  let v = 0;
  for (const seg of blockoutSegments(profile, blockouts, lengthMm)) v += slabArea(profile, seg.lo, seg.hi) * (seg.s1 - seg.s0);
  return v;
}

interface RefinedPoint {
  readonly p: ProfilePoint;
  /** The profile edge it lies on (from its start corner). */
  readonly edge: number;
  /** Its index in the refined outline. */
  readonly i: number;
}

/** The outline with a corner added wherever an edge crosses one of the vertical lines `cuts`, counterclockwise as given. */
function refine(profile: readonly ProfilePoint[], cuts: readonly number[]): readonly RefinedPoint[] {
  const out: RefinedPoint[] = [];
  const n = profile.length;
  for (let e = 0; e < n; e++) {
    const a = profile[e]!;
    const b = profile[(e + 1) % n]!;
    out.push({ p: a, edge: e, i: out.length });
    const hits: { t: number; p: ProfilePoint }[] = [];
    for (const c of cuts) {
      if ((a.x - c) * (b.x - c) >= 0) continue;
      const t = (c - a.x) / (b.x - a.x);
      hits.push({ t, p: { x: c, y: a.y + t * (b.y - a.y) } });
    }
    hits.sort((u, v) => u.t - v.t);
    for (const h of hits) out.push({ p: h.p, edge: e, i: out.length });
  }
  return out;
}

/** The refined outline's corners from `lo` to `hi` across, in order: the section kept between two vertical cuts (the outline is x-monotone, so it is one ring). */
function slabRing(refined: readonly RefinedPoint[], lo: number, hi: number): readonly RefinedPoint[] {
  return refined.filter((q) => q.p.x >= lo - EPS && q.p.x <= hi + EPS);
}

/** A convex ring clipped to `lo <= x <= hi` (still convex). */
function clipConvex(ring: readonly ProfilePoint[], lo: number, hi: number): ProfilePoint[] {
  let pts: ProfilePoint[] = [...ring];
  for (const [bound, keep] of [[lo, (x: number) => x >= lo] as const, [hi, (x: number) => x <= hi] as const]) {
    const next: ProfilePoint[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      const ka = keep(a.x);
      const kb = keep(b.x);
      if (ka) next.push(a);
      if (ka !== kb) {
        const t = (bound - a.x) / (b.x - a.x);
        next.push({ x: bound, y: a.y + t * (b.y - a.y) });
      }
    }
    pts = next;
    if (pts.length < 3) return [];
  }
  return pts.filter((q, i) => {
    const prev = pts[(i + pts.length - 1) % pts.length]!;
    return Math.hypot(q.x - prev.x, q.y - prev.y) > 1e-6;
  });
}

/** Triangles of a simple ring by its own corners (collinear ones kept), or null when ear clipping can't cover it exactly. */
function capTriangles(ring: readonly ProfilePoint[]): readonly (readonly [number, number, number])[] | null {
  const key = (q: { readonly x: number; readonly y: number }) => `${q.x},${q.y}`;
  const slot = new Map(ring.map((q, i) => [key(q), i] as const));
  const tris = triangulateSimplePolygon(ring.map((q) => ({ x: q.x, y: q.y })), true);
  const out: [number, number, number][] = [];
  let area = 0;
  for (const [a, b, c] of tris) {
    const ia = slot.get(key(a));
    const ib = slot.get(key(b));
    const ic = slot.get(key(c));
    if (ia === undefined || ib === undefined || ic === undefined) return null;
    area += Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
    out.push([ia, ib, ic]);
  }
  const want = profileProperties(ring).areaMm2;
  return Math.abs(area - want) <= 1e-6 * Math.max(1, want) ? out : null;
}

/** A ring with its straight-through corners dropped (a fallback for the caps). */
function withoutCollinear(ring: readonly ProfilePoint[]): ProfilePoint[] {
  return ring.filter((q, i) => {
    const a = ring[(i + ring.length - 1) % ring.length]!;
    const b = ring[(i + 1) % ring.length]!;
    return Math.abs((q.x - a.x) * (b.y - a.y) - (b.x - a.x) * (q.y - a.y)) > 1e-9 * Math.max(1, Math.hypot(b.x - a.x, b.y - a.y) ** 2);
  });
}

/**
 * A profile swept straight from `start` (top at `zStart`) to `end` (top at
 * `zEnd`) with its blockouts cut out, as one closed mesh, plus the same body
 * as convex pieces for clash and clearance checks. Each plane of the body
 * (a side face, a blockout's face, an end) shares its own corners, so only
 * its edges draw, never the seams between its triangles.
 */
export function blockedOutSweep(
  profile: readonly ProfilePoint[],
  convexSections: readonly (readonly ProfilePoint[])[],
  blockouts: readonly Blockout[],
  start: Vec2,
  end: Vec2,
  zStart: number,
  zEnd: number,
): { readonly positionsMm: number[]; readonly indices: number[]; readonly convex: readonly ConvexLoft[] } | null {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-3 || profile.length < 3) return null;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const segments = blockoutSegments(profile, blockouts, len);
  const { min, max } = xRange(profile);
  const cuts = [...new Set(segments.flatMap((s) => [s.lo, s.hi]).filter((c) => c > min + EPS && c < max - EPS))];
  const refined = refine(profile, cuts);
  const stations = [segments[0]!.s0, ...segments.map((s) => s.s1)];
  const world = (q: ProfilePoint, s: number): readonly [number, number, number] => [start.x + ux * s + nx * q.x, start.y + uy * s + ny * q.x, zStart + ((zEnd - zStart) * s) / len + q.y];

  const positionsMm: number[] = [];
  const indices: number[] = [];
  const welded = new Map<string, number>();
  /** A corner of one plane of the body, shared by that plane's triangles only. */
  const vertex = (plane: string, q: ProfilePoint, k: number): number => {
    const key = `${plane}|${q.x},${q.y}|${k}`;
    const hit = welded.get(key);
    if (hit !== undefined) return hit;
    const [x, y, z] = world(q, stations[k]!);
    positionsMm.push(x, y, z);
    const i = positionsMm.length / 3 - 1;
    welded.set(key, i);
    return i;
  };

  // The long faces: each edge of each stretch's section swept along it. An edge of the profile is
  // that profile edge's plane; an edge across a gap the cut left is the blockout's face at that cut.
  const n = refined.length;
  segments.forEach((seg, k) => {
    const ring = slabRing(refined, seg.lo, seg.hi);
    for (let j = 0; j < ring.length; j++) {
      const a = ring[j]!;
      const b = ring[(j + 1) % ring.length]!;
      const plane = (a.i + 1) % n === b.i ? `e${a.edge}` : `x${a.p.x}${b.p.y > a.p.y ? "+" : "-"}`;
      const s0 = vertex(plane, a.p, k);
      const s1 = vertex(plane, b.p, k);
      const e1 = vertex(plane, b.p, k + 1);
      const e0 = vertex(plane, a.p, k + 1);
      indices.push(s0, s1, e1, s0, e1, e0);
    }
  });

  // The faces across the member: its two ends, and at each blockout end the part of one section the next one lacks.
  const across = (lo: number, hi: number, k: number, facesEnd: boolean) => {
    if (hi - lo <= EPS) return;
    let ring = slabRing(refined, lo, hi).map((q) => q.p);
    let tris = capTriangles(ring);
    if (!tris) {
      ring = withoutCollinear(ring);
      tris = capTriangles(ring);
    }
    if (!tris) return;
    const plane = `c${k}${facesEnd ? "+" : "-"}${lo},${hi}`;
    const at = ring.map((q) => vertex(plane, q, k));
    // Counterclockwise in (across, up) faces along the member: an end-facing face as is, a start-facing one reversed.
    for (const [a, b, c] of tris) indices.push(...(facesEnd ? [at[a]!, at[b]!, at[c]!] : [at[a]!, at[c]!, at[b]!]));
  };
  const minus = (a: BlockoutSegment, b: BlockoutSegment | undefined): (readonly [number, number])[] => {
    if (!b) return [[a.lo, a.hi]];
    const out: (readonly [number, number])[] = [];
    if (b.lo > a.lo + EPS) out.push([a.lo, Math.min(a.hi, b.lo)]);
    if (b.hi < a.hi - EPS) out.push([Math.max(a.lo, b.hi), a.hi]);
    return out;
  };
  for (let k = 0; k <= segments.length; k++) {
    const before = segments[k - 1];
    const after = segments[k];
    if (before) for (const [lo, hi] of minus(before, after)) across(lo, hi, k, true);
    if (after) for (const [lo, hi] of minus(after, before)) across(lo, hi, k, false);
  }

  // The convex pieces: each convex section of the profile, clipped to each stretch's section, swept along it.
  const ring3 = (section: readonly ProfilePoint[], s: number) => section.map((q) => {
    const [x, y, z] = world(q, s);
    return { x, y, z };
  });
  const convex: ConvexLoft[] = [];
  for (const seg of segments) {
    for (const section of convexSections) {
      const piece = seg.lo <= min + EPS && seg.hi >= max - EPS ? section : clipConvex(section, seg.lo, seg.hi);
      if (piece.length < 3 || profileProperties(piece).areaMm2 < 1e-6) continue;
      convex.push({ r0: ring3(piece, seg.s0), r1: ring3(piece, seg.s1) });
    }
  }
  return { positionsMm, indices, convex };
}

/** The plan outline of a blocked-out member, in (along, across) mm: its widest section's edges with each blockout's notch, counterclockwise. */
export function blockedOutPlanOutline(profile: readonly ProfilePoint[], blockouts: readonly Blockout[], lengthMm: number): readonly { readonly s: number; readonly x: number }[] {
  const segments = blockoutSegments(profile, blockouts, lengthMm);
  const pts: { s: number; x: number }[] = [];
  for (const seg of segments) pts.push({ s: seg.s0, x: seg.lo }, { s: seg.s1, x: seg.lo });
  for (const seg of [...segments].reverse()) pts.push({ s: seg.s1, x: seg.hi }, { s: seg.s0, x: seg.hi });
  const dedup = pts.filter((q, i) => {
    const prev = pts[(i + pts.length - 1) % pts.length]!;
    return Math.abs(q.s - prev.s) > EPS || Math.abs(q.x - prev.x) > EPS;
  });
  // Drop corners a straight edge runs through.
  return dedup.filter((q, i) => {
    const a = dedup[(i + dedup.length - 1) % dedup.length]!;
    const b = dedup[(i + 1) % dedup.length]!;
    return Math.abs((q.s - a.s) * (b.x - a.x) - (b.s - a.s) * (q.x - a.x)) > EPS;
  });
}

/** The stretches, `[s0, s1]` along the member, where a line `x` across it is still in the member's widest section (a stem's face drawn hidden in plan). */
export function keptAlong(profile: readonly ProfilePoint[], blockouts: readonly Blockout[], lengthMm: number, x: number): readonly (readonly [number, number])[] {
  const out: [number, number][] = [];
  for (const seg of blockoutSegments(profile, blockouts, lengthMm)) {
    if (x < seg.lo - EPS || x > seg.hi + EPS) continue;
    const last = out[out.length - 1];
    if (last && Math.abs(last[1] - seg.s0) <= EPS) last[1] = seg.s1;
    else out.push([seg.s0, seg.s1]);
  }
  return out;
}
