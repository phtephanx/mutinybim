/**
 * Where a steel beam end's analytical centerline reaches, as pure geometry.
 *
 * Steel is modeled two ways: analytically, member centerlines meet at a node;
 * physically, the beam stops at the support's face with room for its shear
 * tab, end plate or angles. So a connection is never read from solids
 * overlapping. It is read by running the beam's line past its end to the
 * support's centerline, and allowing the end to stop short by the support's
 * own half-width plus a tolerance. Height is always checked: two lines that
 * cross in plan at different elevations are not connected.
 *
 * A node says nothing about restraint, capacity or the connection's type.
 */

export interface Point3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** A beam end: its point at the top of the beam, mm. */
export interface AnalyticalEnd {
  readonly point: Point3;
  /** Unit vector in plan, from the beam's other end to this one. */
  readonly ux: number;
  readonly uy: number;
  readonly depthMm: number;
}

export interface AnalyticalSupport {
  readonly id: string;
  readonly kind: "column" | "beam" | "wall";
  /** Every corner of its solids, mm. */
  readonly points: readonly Point3[];
  /** A beam's or wall's line in plan; `z` is a beam's top at each end. Absent on a column. */
  readonly axis?: { readonly start: Point3; readonly end: Point3 };
  readonly depthMm: number;
  /** A column's centre in plan. */
  readonly centre?: { readonly x: number; readonly y: number };
}

export interface Reach {
  readonly id: string;
  readonly kind: AnalyticalSupport["kind"];
  /** Where the two centerlines meet. */
  readonly node: Point3;
  /** How far the end stops short of (or past) the support's face, along the beam. Zero or less is inside it. */
  readonly faceGapMm: number;
  /** How far the beam's line passes beside the support. */
  readonly besideMm: number;
  /** Clear height between the two members; zero when their depths meet. */
  readonly riseMm: number;
  /** Which end of a support beam the node is at, when it is at one. */
  readonly atSupportEnd: "start" | "end" | null;
  /** A support beam's direction in plan, to tell a continuation from a corner. */
  readonly direction: { readonly x: number; readonly y: number } | null;
}

/** Lines closer to parallel than this (sine of 10 degrees) meet at no useful station. */
const PARALLEL_SIN = 0.17;

const clear = (lo: number, hi: number, otherLo: number, otherHi: number) => Math.max(0, lo - otherHi, otherLo - hi);

/** The reach from one beam end to one support; null when the two can't meet (side-by-side beams). */
export function reachTo(end: AnalyticalEnd, s: AnalyticalSupport, toleranceMm: number): Reach | null {
  const { point: p, ux, uy } = end;
  const bottom = p.z - end.depthMm;
  let lowest = Infinity, highest = -Infinity;
  for (const q of s.points) {
    lowest = Math.min(lowest, q.z);
    highest = Math.max(highest, q.z);
  }
  const axis = s.axis;
  const gx = axis ? axis.end.x - axis.start.x : 0;
  const gy = axis ? axis.end.y - axis.start.y : 0;
  const length = Math.hypot(gx, gy);
  const sin = length > 0 ? (ux * gy - uy * gx) / length : 0;
  if (axis && Math.abs(sin) >= PARALLEL_SIN) {
    const tx = gx / length, ty = gy / length;
    const rx = axis.start.x - p.x, ry = axis.start.y - p.y;
    const along = (rx * ty - ry * tx) / sin; // from the end to the support's line, along the beam
    const station = (rx * uy - ry * ux) / sin; // along the support from its start
    let half = 0;
    for (const q of s.points) half = Math.max(half, Math.abs((q.x - axis.start.x) * ty - (q.y - axis.start.y) * tx));
    const f = Math.min(1, Math.max(0, station / length));
    const top = s.kind === "beam" ? axis.start.z + (axis.end.z - axis.start.z) * f : highest;
    const low = s.kind === "beam" ? top - s.depthMm : lowest;
    return {
      id: s.id, kind: s.kind,
      node: { x: p.x + along * ux, y: p.y + along * uy, z: top },
      faceGapMm: Math.abs(along) - half / Math.abs(sin),
      besideMm: Math.max(0, -station, station - length),
      riseMm: clear(bottom, p.z, low, top),
      atSupportEnd: station <= toleranceMm ? "start" : station >= length - toleranceMm ? "end" : null,
      direction: s.kind === "beam" ? { x: tx, y: ty } : null,
    };
  }
  // A beam running with the line carries this end only where the two are one line spliced or split here.
  if (s.kind === "beam") return axis && length > 0 ? continuation(end, s, axis, gx / length, gy / length, toleranceMm) : null;
  const c = s.centre ?? (axis ? { x: (axis.start.x + axis.end.x) / 2, y: (axis.start.y + axis.end.y) / 2 } : null);
  if (!c) return null;
  let halfAlong = 0, halfAcross = 0;
  for (const q of s.points) {
    halfAlong = Math.max(halfAlong, Math.abs((q.x - c.x) * ux + (q.y - c.y) * uy));
    halfAcross = Math.max(halfAcross, Math.abs((q.x - c.x) * uy - (q.y - c.y) * ux));
  }
  const along = (c.x - p.x) * ux + (c.y - p.y) * uy;
  const across = Math.abs((c.x - p.x) * uy - (c.y - p.y) * ux);
  return {
    id: s.id, kind: s.kind,
    node: { x: c.x, y: c.y, z: p.z },
    faceGapMm: Math.abs(along) - halfAlong,
    besideMm: Math.max(0, across - halfAcross),
    riseMm: clear(bottom, p.z, lowest, highest),
    atSupportEnd: null,
    direction: null,
  };
}

/** The next piece of the same line: one of its ends is at this end, and it runs onward. */
function continuation(end: AnalyticalEnd, s: AnalyticalSupport, axis: { readonly start: Point3; readonly end: Point3 }, tx: number, ty: number, toleranceMm: number): Reach | null {
  const { point: p, ux, uy } = end;
  const [near, far] = Math.hypot(axis.start.x - p.x, axis.start.y - p.y) <= Math.hypot(axis.end.x - p.x, axis.end.y - p.y) ? [axis.start, axis.end] : [axis.end, axis.start];
  const besideMm = Math.abs((near.x - p.x) * uy - (near.y - p.y) * ux);
  if (besideMm > toleranceMm || (far.x - near.x) * ux + (far.y - near.y) * uy <= 0) return null;
  return {
    id: s.id, kind: s.kind,
    node: { x: near.x, y: near.y, z: near.z },
    faceGapMm: Math.abs((near.x - p.x) * ux + (near.y - p.y) * uy),
    besideMm,
    riseMm: clear(p.z - end.depthMm, p.z, near.z - s.depthMm, near.z),
    atSupportEnd: null,
    direction: { x: tx, y: ty },
  };
}

export const reaches = (r: Reach, toleranceMm: number) => r.faceGapMm <= toleranceMm && r.besideMm <= toleranceMm && r.riseMm <= toleranceMm;

/** Close enough that the model probably meant a connection: worth naming when it misses. */
export const nearly = (r: Reach, alongMm: number, besideMm: number) => r.faceGapMm <= alongMm && r.besideMm <= besideMm && r.riseMm <= alongMm;

export type Inference =
  | { readonly kind: "connected"; readonly supportId: string }
  | { readonly kind: "ambiguous"; readonly supportIds: readonly string[] }
  | { readonly kind: "none" };

const sameNode = (a: Reach, b: Reach, toleranceMm: number) => Math.hypot(a.node.x - b.node.x, a.node.y - b.node.y, a.node.z - b.node.z) <= toleranceMm;

/**
 * What the end connects to, from the supports that reach it. A column wins: girders and beams framing into the same
 * column are not rival supports. Two columns, or beams and walls meeting the line at different points, are ambiguous.
 * Two beam ends meeting at a corner hold nothing up, so a beam met at its own end counts only when it continues past
 * the node in another piece, or says that end is free (the tip of a cantilever carrying this beam).
 */
export function infer(found: readonly Reach[], toleranceMm: number, freeTip: (id: string, end: "start" | "end") => boolean): Inference {
  const columns = found.filter((r) => r.kind === "column");
  if (columns.length > 0) return choose(columns);
  const holding = found.filter((r) => {
    if (r.kind !== "beam" || r.atSupportEnd === null || freeTip(r.id, r.atSupportEnd)) return true;
    const d = r.direction;
    if (!d) return false;
    return found.some((o) => {
      if (o.id === r.id || !o.direction || !sameNode(r, o, toleranceMm)) return false;
      if (Math.abs(d.x * o.direction.y - d.y * o.direction.x) >= PARALLEL_SIN) return false;
      // Two ends running away from the node on the same side do not form a splice.
      const dot = d.x * o.direction.x + d.y * o.direction.y;
      return o.atSupportEnd === null || (o.atSupportEnd === r.atSupportEnd ? dot < 0 : dot > 0);
    });
  });
  const nodes: Reach[] = [];
  for (const r of [...holding].sort((a, b) => a.faceGapMm - b.faceGapMm || a.id.localeCompare(b.id))) if (!nodes.some((n) => sameNode(n, r, toleranceMm))) nodes.push(r);
  return choose(nodes);
}

/** One support is a connection; several are rivals. */
function choose(rivals: readonly Reach[]): Inference {
  const [only] = rivals;
  if (!only) return { kind: "none" };
  return rivals.length === 1 ? { kind: "connected", supportId: only.id } : { kind: "ambiguous", supportIds: rivals.map((r) => r.id).sort() };
}
