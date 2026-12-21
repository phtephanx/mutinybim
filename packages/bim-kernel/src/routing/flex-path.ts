import type { BimElement, Vec2 } from "../types";
import { drawnWidth } from "./pipe/geometry";
import { widthAxisFor, type Ring } from "./fittings/geometry";
import { add3, len3, p3, round3, scale3, sub3, unit3 } from "./geometry";
import type { RunPoint, RunSegment } from "./types";

/**
 * The curve of a flex run: the points it passes through and the shapes drawn
 * from them. No command code is imported here, so drawing geometry can read a
 * flex run without loading the command layer (`flex.ts` holds the command).
 */

export interface FlexPath {
  /** Points between the segment's start and end along its curve, mm (heights from the segment's level). */
  readonly path: readonly RunPoint[];
}

/** A point on the cubic from `a` (leaving along `da`) to `b` (arriving against `db`). */
function bezier(a: RunPoint, c1: RunPoint, c2: RunPoint, b: RunPoint, t: number): RunPoint {
  const s = 1 - t;
  const k0 = s * s * s;
  const k1 = 3 * s * s * t;
  const k2 = 3 * s * t * t;
  const k3 = t * t * t;
  return p3(a.x * k0 + c1.x * k1 + c2.x * k2 + b.x * k3, a.y * k0 + c1.y * k1 + c2.y * k2 + b.y * k3, a.z * k0 + c1.z * k1 + c2.z * k2 + b.z * k3);
}

/**
 * The curve flex takes from an end facing `outA` to a neck facing `outB`
 * (both pointing out of what they belong to): straight out of each, bending
 * between. Interior points only, enough that each chord is under ~6".
 */
export function flexCurve(a: RunPoint, outA: RunPoint, b: RunPoint, outB: RunPoint, diameterMm: number): RunPoint[] {
  const span = len3(sub3(b, a));
  const reach = Math.min(span * 0.5, Math.max(diameterMm * 1.5, span * 0.35));
  const c1 = add3(a, scale3(unit3(outA), reach));
  const c2 = add3(b, scale3(unit3(outB), reach));
  const n = Math.min(48, Math.max(8, Math.ceil(span / 150)));
  const out: RunPoint[] = [];
  for (let i = 1; i < n; i++) out.push(round3(bezier(a, c1, c2, b, i / n)));
  return out;
}

/**
 * A flex segment with one end moved by `d` (what it connects to moved): it
 * bends to the new place, still leaving and arriving the way it did.
 */
export function bentFlex(seg: RunSegment & { readonly flex: FlexPath }, end: "start" | "end", d: RunPoint): RunSegment {
  const first = seg.flex.path[0] ?? seg.end;
  const last = seg.flex.path[seg.flex.path.length - 1] ?? seg.start;
  const outStart = unit3(sub3(first, seg.start));
  const outEnd = unit3(sub3(last, seg.end));
  const start = end === "start" ? round3(add3(seg.start, d)) : seg.start;
  const finish = end === "end" ? round3(add3(seg.end, d)) : seg.end;
  const dia = seg.size.shape === "round" ? seg.size.diameter : 200;
  return { ...seg, start, end: finish, flex: { path: flexCurve(start, outStart, finish, outEnd, dia) } };
}

/** Every point of a flex segment, end to end. */
export function flexPoints(seg: Pick<RunSegment, "start" | "end" | "flex">): RunPoint[] {
  return [seg.start, ...(seg.flex?.path ?? []), seg.end];
}

/** Length along the curve, mm. */
export function flexLengthMm(seg: Pick<RunSegment, "start" | "end" | "flex">): number {
  const pts = flexPoints(seg);
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (a && b) total += len3(sub3(b, a));
  }
  return total;
}

/** Cross-section rings along a flex segment (for the 3D mesh and the printed solid). */
export function flexRings(seg: Pick<RunSegment, "start" | "end" | "flex" | "size">): Ring[] {
  const pts = flexPoints(seg);
  const r = (seg.size.shape === "pipe" ? seg.size.nominalMm : drawnWidth(seg.size)) / 2;
  let prevA = p3(0, 1, 0);
  return pts.map((c, i) => {
    const before = pts[Math.max(0, i - 1)] ?? c;
    const after = pts[Math.min(pts.length - 1, i + 1)] ?? c;
    const t = unit3(sub3(after, before));
    // Carry the ring's frame along so it doesn't twist where the curve turns vertical.
    const a = widthAxisFor(t, prevA);
    prevA = a;
    const b = unit3(p3(t.y * a.z - t.z * a.y, t.z * a.x - t.x * a.z, t.x * a.y - t.y * a.x));
    return { center: c, a: scale3(a, r), b: scale3(b, r), shape: "round" };
  });
}

/** Full plan centreline, including the connected ends and omitting coincident drops. */
export function flexPlanPoints(seg: Pick<RunSegment, "start" | "end" | "flex">): Vec2[] {
  // Collapse coincident XY points where the flex turns straight down into a vertical neck so edges never pinch to a point.
  const raw = flexPoints(seg).map((q) => ({ x: q.x, y: q.y }));
  const pts: Vec2[] = [];
  for (const q of raw) {
    const prev = pts[pts.length - 1];
    if (!prev || Math.hypot(q.x - prev.x, q.y - prev.y) >= 2) pts.push(q);
  }
  return pts;
}

/** Plan linework of a flex segment: both edges of the curve, with ticks across it every few inches (how flex is drawn). */
export function flexPlanLines(seg: Pick<RunSegment, "start" | "end" | "flex" | "size">): Array<[Vec2, Vec2, "edge" | "tick"]> {
  const pts = flexPlanPoints(seg);
  const first = pts[0];
  if (!first || pts.length < 2) return [];
  const half = (seg.size.shape === "round" ? seg.size.diameter : 200) / 2;
  const out: Array<[Vec2, Vec2, "edge" | "tick"]> = [];
  let lastN: Vec2 = { x: 0, y: 1 };
  const side = (i: number): Vec2 => {
    const a = pts[Math.max(0, i - 1)] ?? first;
    const b = pts[Math.min(pts.length - 1, i + 1)] ?? a;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l = Math.hypot(dx, dy);
    if (l >= 1e-3) {
      lastN = { x: -dy / l, y: dx / l };
      return lastN;
    }
    return lastN;
  };
  const TICK_MM = 75;
  let sinceTick = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (!a || !b) continue;
    const na = side(i);
    const nb = side(i + 1);
    out.push([{ x: a.x + na.x * half, y: a.y + na.y * half }, { x: b.x + nb.x * half, y: b.y + nb.y * half }, "edge"]);
    out.push([{ x: a.x - na.x * half, y: a.y - na.y * half }, { x: b.x - nb.x * half, y: b.y - nb.y * half }, "edge"]);
    sinceTick += Math.hypot(b.x - a.x, b.y - a.y);
    if (sinceTick >= TICK_MM) {
      sinceTick = 0;
      out.push([{ x: b.x + nb.x * half, y: b.y + nb.y * half }, { x: b.x - nb.x * half, y: b.y - nb.y * half }, "tick"]);
    }
  }
  return out;
}

/** Is this segment a flex run? */
export function isFlex(el: BimElement | undefined): el is RunSegment & { readonly flex: FlexPath } {
  return el?.kind === "run_segment" && el.flex !== undefined;
}
