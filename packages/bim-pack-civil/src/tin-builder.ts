import { qty, to, type UnitFor } from "@permitzip/bim-units";
import { z } from "zod";
import {
  asElementId,
  draftElements,
  finish,
  guard,
  isLiveElement,
  refuse,
  TrackedReader,
  type BimElement,
  type ExecuteResult,
  type ModelState,
  type PackCommand,
  type SurfaceBoundsMm,
  type Vec2,
} from "@permitzip/bim-kernel";
import type { PackCommandDef } from "@permitzip/bim-pack/runtime";
import { readSpotElevation, SPOT_ELEVATION_KIND, type SpotElevation } from "./spot-elevations";
import { decodeFeatureLineRecord, NON_GRADING_FEATURE_LINE_ROLES, readFeatureLines, resolveFeatureLinePoints, type FeatureLine } from "./feature-lines";
import {
  GRADING_SURFACE_KIND,
  gradingSurfaceRecord,
  decodeGradingRecord,
  type GradingSurface,
  type SurfaceRole,
  type TinFace,
  type TinVertex,
} from "./surfaces";

/**
 * Pure-TypeScript Constrained Delaunay Triangulation (Bowyer-Watson + Sloan
 * edge-flip breakline enforcement), surface compositing, incremental dirty-region
 * rebuild, and the `civil.build_grading_surface` authoring command.
 */

export const BUILD_GRADING_SURFACE = "civil.build_grading_surface";

export interface TinInputPoint {
  readonly id?: string;
  readonly xMm: number;
  readonly yMm: number;
  readonly elevationMm: number;
  readonly priority?: number;
}

export interface TinBreaklinePolyline {
  readonly points: readonly TinInputPoint[];
  readonly closed?: boolean;
  readonly priority?: number;
}

export type TinBreaklineInput = FeatureLine | TinBreaklinePolyline;

export type PadExclusionInput =
  | readonly Vec2[]
  | {
      readonly outline: readonly Vec2[];
      readonly elevationMm?: number;
      readonly mode?: "hole" | "flat_pad";
    };

export interface BuildConstrainedTinOptions {
  readonly id?: string;
  readonly name: string;
  readonly role: SurfaceRole;
  readonly linearUnit?: UnitFor<"length">;
  readonly points?: readonly TinInputPoint[];
  readonly breaklines?: readonly TinBreaklineInput[];
  readonly padExclusions?: readonly PadExclusionInput[];
  readonly outerBoundary?: readonly Vec2[];
  readonly hideBoundaries?: readonly (readonly Vec2[])[];
  /** Optional model elements used to resolve surface-relative feature line vertices. */
  readonly elements?: Readonly<Record<string, BimElement>>;
}

export interface CompositeSurfacesOptions {
  readonly id?: string;
  readonly name?: string;
  readonly role?: SurfaceRole;
  readonly linearUnit?: UnitFor<"length">;
}

export interface DirtyRegionRebuildResult {
  readonly surface: GradingSurface;
  readonly dirtyBoundsMm: SurfaceBoundsMm;
  readonly untouchedFaceCount: number;
  readonly rebuiltFaceCount: number;
  readonly totalFaceCount: number;
}

interface Pt3 {
  readonly id: string;
  readonly x: number; // local metres
  readonly y: number; // local metres
  readonly z: number; // metres
  readonly priority: number;
}

interface SegConstraint {
  readonly a: number;
  readonly b: number;
  readonly priority: number;
}

interface TriRec {
  a: number;
  b: number;
  c: number;
  /** Neighbor opposite a (across edge b-c), or -1. */
  na: number;
  /** Neighbor opposite b (across edge c-a), or -1. */
  nb: number;
  /** Neighbor opposite c (across edge a-b), or -1. */
  nc: number;
  cx: number;
  cy: number;
  r2: number;
  alive: boolean;
}

const MM_PER_M = 1000;
const DEDUP_TOL_M = 1e-3;
const ORIENT_EPS = 1e-11;

function orient2d(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function edgeKey(u: number, v: number): string {
  return u < v ? `${u}:${v}` : `${v}:${u}`;
}

function segmentsProperlyIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  const o1 = orient2d(ax, ay, bx, by, cx, cy);
  const o2 = orient2d(ax, ay, bx, by, dx, dy);
  const o3 = orient2d(cx, cy, dx, dy, ax, ay);
  const o4 = orient2d(cx, cy, dx, dy, bx, by);
  return ((o1 > ORIENT_EPS && o2 < -ORIENT_EPS) || (o1 < -ORIENT_EPS && o2 > ORIENT_EPS)) &&
    ((o3 > ORIENT_EPS && o4 < -ORIENT_EPS) || (o3 < -ORIENT_EPS && o4 > ORIENT_EPS));
}

function segmentIntersectionT(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): { readonly t: number; readonly u: number } | null {
  const rx = bx - ax;
  const ry = by - ay;
  const sx = dx - cx;
  const sy = dy - cy;
  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < 1e-14) return null;
  const qpx = cx - ax;
  const qpy = cy - ay;
  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * ry - qpy * rx) / denom;
  if (t > 1e-7 && t < 1 - 1e-7 && u > 1e-7 && u < 1 - 1e-7) return { t, u };
  return null;
}

/** Ray-casting point-in-polygon test in 2D. */
export function pointInPolygon2d(x: number, y: number, polygon: readonly Vec2[]): boolean {
  const n = polygon.length;
  if (n < 3) return false;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const pi = polygon[i]!;
    const pj = polygon[j]!;
    if ((pi.y > y) !== (pj.y > y)) {
      const xHit = ((pj.x - pi.x) * (y - pi.y)) / (pj.y - pi.y) + pi.x;
      if (x < xHit) inside = !inside;
    }
  }
  return inside;
}

function pointOnPolygonEdge2d(x: number, y: number, polygon: readonly Vec2[], tol: number): boolean {
  const n = polygon.length;
  if (n < 2) return false;
  for (let i = 0; i < n; i++) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % n]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    if (len2 < 1e-12) {
      if (Math.hypot(x - a.x, y - a.y) <= tol) return true;
      continue;
    }
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2));
    const px = a.x + t * dx;
    const py = a.y + t * dy;
    if (Math.hypot(x - px, y - py) <= tol) return true;
  }
  return false;
}

function pointInOrOnPolygon2d(x: number, y: number, polygon: readonly Vec2[], tol: number): boolean {
  return pointInPolygon2d(x, y, polygon) || pointOnPolygonEdge2d(x, y, polygon, tol);
}

function computeCircumcircle(
  xs: readonly number[],
  ys: readonly number[],
  a: number,
  b: number,
  c: number,
): { readonly cx: number; readonly cy: number; readonly r2: number } {
  const ax = xs[a]!;
  const ay = ys[a]!;
  const bx = xs[b]!;
  const by = ys[b]!;
  const cx = xs[c]!;
  const cy = ys[c]!;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-18) {
    return { cx: (ax + bx + cx) / 3, cy: (ay + by + cy) / 3, r2: Infinity };
  }
  const a2 = ax * ax + ay * ay;
  const b2 = bx * bx + by * by;
  const c2 = cx * cx + cy * cy;
  const ux = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d;
  const uy = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
  const dx = ux - ax;
  const dy = uy - ay;
  return { cx: ux, cy: uy, r2: dx * dx + dy * dy };
}

function makeTriRec(
  xs: readonly number[],
  ys: readonly number[],
  a: number,
  b: number,
  c: number,
): TriRec {
  // Enforce CCW winding.
  const o = orient2d(xs[a]!, ys[a]!, xs[b]!, ys[b]!, xs[c]!, ys[c]!);
  const v1 = o < 0 ? c : b;
  const v2 = o < 0 ? b : c;
  const cc = computeCircumcircle(xs, ys, a, v1, v2);
  return { a, b: v1, c: v2, na: -1, nb: -1, nc: -1, cx: cc.cx, cy: cc.cy, r2: cc.r2, alive: true };
}

function replaceNeighbor(tri: TriRec | undefined, oldNb: number, newNb: number): void {
  if (!tri) return;
  if (tri.na === oldNb) tri.na = newNb;
  else if (tri.nb === oldNb) tri.nb = newNb;
  else if (tri.nc === oldNb) tri.nc = newNb;
}

function setNeighborAcross(tris: readonly TriRec[], triIdx: number, u: number, v: number, nbIdx: number): void {
  const t = tris[triIdx];
  if (!t) return;
  if ((t.b === u && t.c === v) || (t.c === u && t.b === v)) t.na = nbIdx;
  else if ((t.c === u && t.a === v) || (t.a === u && t.c === v)) t.nb = nbIdx;
  else if ((t.a === u && t.b === v) || (t.b === u && t.a === v)) t.nc = nbIdx;
}

function neighborAcross(t: TriRec, u: number, v: number): number {
  if ((t.b === u && t.c === v) || (t.c === u && t.b === v)) return t.na;
  if ((t.c === u && t.a === v) || (t.a === u && t.c === v)) return t.nb;
  if ((t.a === u && t.b === v) || (t.b === u && t.a === v)) return t.nc;
  return -1;
}

function thirdVertex(t: TriRec, u: number, v: number): number {
  if (t.a !== u && t.a !== v) return t.a;
  if (t.b !== u && t.b !== v) return t.b;
  return t.c;
}

function triHasVertex(t: TriRec, v: number): boolean {
  return t.a === v || t.b === v || t.c === v;
}

function inCircumcircle(t: TriRec, px: number, py: number, epsR2: number): boolean {
  const dx = px - t.cx;
  const dy = py - t.cy;
  return dx * dx + dy * dy <= t.r2 + epsR2;
}

/**
 * Pure-TS Constrained Delaunay Triangulation:
 * 1. Spatial snake-sorted Bowyer-Watson Delaunay insertion with O(1) walking location.
 * 2. Sloan edge-flip constraint recovery for every breakline segment.
 * 3. Local Delaunay restoration on newly flipped non-constrained edges.
 */
function triangulateConstrained(
  pts: readonly Pt3[],
  constraints: readonly SegConstraint[],
): TinFace[] {
  const n = pts.length;
  if (n < 3) return [];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const dx = maxX - minX;
  const dy = maxY - minY;
  const span = Math.max(dx, dy, 1);
  const midX = (minX + maxX) * 0.5;
  const midY = (minY + maxY) * 0.5;

  const xs = new Array<number>(n + 3);
  const ys = new Array<number>(n + 3);
  for (let i = 0; i < n; i++) {
    xs[i] = pts[i]!.x;
    ys[i] = pts[i]!.y;
  }
  // Super-triangle vertices at indices n, n+1, n+2 (CCW).
  const margin = span * 25;
  xs[n] = midX - margin;
  ys[n] = midY - margin;
  xs[n + 1] = midX + margin;
  ys[n + 1] = midY - margin;
  xs[n + 2] = midX;
  ys[n + 2] = midY + margin * 1.5;

  const tris: TriRec[] = [makeTriRec(xs, ys, n, n + 1, n + 2)];
  const epsR2 = span * span * 1e-12;

  // Spatial snake sort so consecutive insertions are neighbors in the mesh.
  const bands = Math.max(1, Math.round(Math.sqrt(n)));
  const bandH = Math.max(dy / bands, 1e-9);
  const order = Array.from({ length: n }, (_, i) => i);
  order.sort((i, j) => {
    const bi = Math.floor((ys[i]! - minY) / bandH);
    const bj = Math.floor((ys[j]! - minY) / bandH);
    if (bi !== bj) return bi - bj;
    return bi % 2 === 0 ? xs[i]! - xs[j]! : xs[j]! - xs[i]!;
  });

  let walkHint = 0;
  const badStamp = new Int32Array(Math.max(64, n * 4));
  let curStamp = 0;
  let badArray = badStamp;

  const ensureStampCapacity = (needed: number): void => {
    if (needed <= badArray.length) return;
    const next = new Int32Array(Math.max(needed * 2, badArray.length * 2));
    next.set(badArray);
    badArray = next;
  };

  const locateTriangle = (px: number, py: number): number => {
    let cur = walkHint;
    if (cur < 0 || cur >= tris.length || !tris[cur]?.alive) {
      cur = -1;
      for (let i = tris.length - 1; i >= 0; i--) {
        if (tris[i]?.alive) {
          cur = i;
          break;
        }
      }
    }
    if (cur < 0) return -1;

    const maxWalk = Math.min(tris.length, 4000);
    for (let step = 0; step < maxWalk; step++) {
      const t = tris[cur]!;
      const oAB = orient2d(xs[t.a]!, ys[t.a]!, xs[t.b]!, ys[t.b]!, px, py);
      if (oAB < -ORIENT_EPS && t.nc >= 0 && tris[t.nc]?.alive) {
        cur = t.nc;
        continue;
      }
      const oBC = orient2d(xs[t.b]!, ys[t.b]!, xs[t.c]!, ys[t.c]!, px, py);
      if (oBC < -ORIENT_EPS && t.na >= 0 && tris[t.na]?.alive) {
        cur = t.na;
        continue;
      }
      const oCA = orient2d(xs[t.c]!, ys[t.c]!, xs[t.a]!, ys[t.a]!, px, py);
      if (oCA < -ORIENT_EPS && t.nb >= 0 && tris[t.nb]?.alive) {
        cur = t.nb;
        continue;
      }
      if (oAB >= -ORIENT_EPS && oBC >= -ORIENT_EPS && oCA >= -ORIENT_EPS) {
        return cur;
      }
      break;
    }

    // Fallback scan if walking encountered a numerical boundary.
    for (let i = tris.length - 1; i >= 0; i--) {
      const t = tris[i];
      if (!t || !t.alive) continue;
      if (
        orient2d(xs[t.a]!, ys[t.a]!, xs[t.b]!, ys[t.b]!, px, py) >= -ORIENT_EPS &&
        orient2d(xs[t.b]!, ys[t.b]!, xs[t.c]!, ys[t.c]!, px, py) >= -ORIENT_EPS &&
        orient2d(xs[t.c]!, ys[t.c]!, xs[t.a]!, ys[t.a]!, px, py) >= -ORIENT_EPS
      ) {
        return i;
      }
    }
    return cur;
  };

  for (const pIdx of order) {
    const px = xs[pIdx]!;
    const py = ys[pIdx]!;
    const startTri = locateTriangle(px, py);
    if (startTri < 0) continue;

    curStamp += 1;
    ensureStampCapacity(tris.length + 16);
    const queue: number[] = [startTri];
    badArray[startTri] = curStamp;
    const badList: number[] = [startTri];

    for (let qi = 0; qi < queue.length; qi++) {
      const tIdx = queue[qi]!;
      const t = tris[tIdx]!;
      const nbs = [t.na, t.nb, t.nc];
      for (let k = 0; k < 3; k++) {
        const nb = nbs[k]!;
        if (nb < 0 || badArray[nb] === curStamp) continue;
        const nbTri = tris[nb];
        if (!nbTri || !nbTri.alive) continue;
        if (inCircumcircle(nbTri, px, py, epsR2)) {
          badArray[nb] = curStamp;
          queue.push(nb);
          badList.push(nb);
        }
      }
    }

    // Collect directed CCW boundary edges of the cavity.
    const boundary: { readonly u: number; readonly v: number; readonly extNb: number; readonly oldBad: number }[] = [];
    for (const tIdx of badList) {
      const t = tris[tIdx]!;
      if (t.na < 0 || badArray[t.na] !== curStamp) boundary.push({ u: t.b, v: t.c, extNb: t.na, oldBad: tIdx });
      if (t.nb < 0 || badArray[t.nb] !== curStamp) boundary.push({ u: t.c, v: t.a, extNb: t.nb, oldBad: tIdx });
      if (t.nc < 0 || badArray[t.nc] !== curStamp) boundary.push({ u: t.a, v: t.b, extNb: t.nc, oldBad: tIdx });
      t.alive = false;
    }

    const byStart = new Map<number, number>();
    const byEnd = new Map<number, number>();
    const created: { readonly triIdx: number; readonly u: number; readonly v: number }[] = [];

    for (const edge of boundary) {
      const nt = makeTriRec(xs, ys, pIdx, edge.u, edge.v);
      const ntIdx = tris.length;
      nt.na = edge.extNb;
      tris.push(nt);
      if (edge.extNb >= 0) {
        replaceNeighbor(tris[edge.extNb], edge.oldBad, ntIdx);
      }
      byStart.set(edge.u, ntIdx);
      byEnd.set(edge.v, ntIdx);
      created.push({ triIdx: ntIdx, u: edge.u, v: edge.v });
    }

    // Wire internal radial neighbors between newly created cavity triangles.
    for (const c of created) {
      const nt = tris[c.triIdx]!;
      // nt has vertices (pIdx, u, v):
      // edge 0 (u, v) opposite a=pIdx -> na (already wired to extNb)
      // edge 1 (v, pIdx) opposite b=u -> nb (matches triangle with boundary edge starting at v)
      // edge 2 (pIdx, u) opposite c=v -> nc (matches triangle with boundary edge ending at u)
      const nb1 = byStart.get(c.v);
      const nb2 = byEnd.get(c.u);
      if (nb1 !== undefined) nt.nb = nb1;
      if (nb2 !== undefined) nt.nc = nb2;
    }

    if (created.length > 0) {
      walkHint = created[0]!.triIdx;
    }
  }

  // Enforce constrained breakline edges via Sloan edge-flipping.
  if (constraints.length > 0) {
    const constrained = new Set<string>();
    const edgeToTris = new Map<string, [number, number]>();

    const registerTriEdges = (tIdx: number): void => {
      const t = tris[tIdx];
      if (!t || !t.alive) return;
      const pairs: readonly (readonly [number, number])[] = [
        [t.a, t.b],
        [t.b, t.c],
        [t.c, t.a],
      ];
      for (const [u, v] of pairs) {
        const k = edgeKey(u, v);
        const pair = edgeToTris.get(k);
        if (!pair) edgeToTris.set(k, [tIdx, -1]);
        else if (pair[0] === -1) pair[0] = tIdx;
        else if (pair[1] === -1 && pair[0] !== tIdx) pair[1] = tIdx;
      }
    };

    const unregisterTriEdges = (tIdx: number): void => {
      const t = tris[tIdx];
      if (!t) return;
      const pairs: readonly (readonly [number, number])[] = [
        [t.a, t.b],
        [t.b, t.c],
        [t.c, t.a],
      ];
      for (const [u, v] of pairs) {
        const k = edgeKey(u, v);
        const pair = edgeToTris.get(k);
        if (!pair) continue;
        if (pair[0] === tIdx) pair[0] = pair[1];
        if (pair[1] === tIdx || pair[0] === pair[1]) pair[1] = -1;
        if (pair[0] === -1 && pair[1] === -1) edgeToTris.delete(k);
      }
    };

    const vertexTri = new Int32Array(n + 3).fill(-1);
    for (let i = 0; i < tris.length; i++) {
      const t = tris[i];
      if (!t || !t.alive) continue;
      registerTriEdges(i);
      vertexTri[t.a] = i;
      vertexTri[t.b] = i;
      vertexTri[t.c] = i;
    }

    const flipEdge = (p: number, q: number): readonly [number, number] | null => {
      const k = edgeKey(p, q);
      const pair = edgeToTris.get(k);
      if (!pair || pair[0] < 0 || pair[1] < 0) return null;
      const t1Idx = pair[0];
      const t2Idx = pair[1];
      const t1 = tris[t1Idx];
      const t2 = tris[t2Idx];
      if (!t1 || !t2 || !t1.alive || !t2.alive) return null;

      const r = thirdVertex(t1, p, q);
      const s = thirdVertex(t2, p, q);
      if (r === s) return null;

      // Verify strict convexity: diagonals (p, q) and (r, s) must strictly intersect.
      if (!segmentsProperlyIntersect(xs[p]!, ys[p]!, xs[q]!, ys[q]!, xs[r]!, ys[r]!, xs[s]!, ys[s]!)) {
        return null;
      }

      // External neighbors around quad (p, r, q, s).
      const nbPR = neighborAcross(t1, p, r);
      const nbRQ = neighborAcross(t1, r, q);
      const nbQS = neighborAcross(t2, q, s);
      const nbSP = neighborAcross(t2, s, p);

      unregisterTriEdges(t1Idx);
      unregisterTriEdges(t2Idx);

      const newT1 = makeTriRec(xs, ys, r, s, p);
      const newT2 = makeTriRec(xs, ys, s, r, q);
      tris[t1Idx] = newT1;
      tris[t2Idx] = newT2;

      // Wire neighbors for newT1 (r, s, p) and newT2 (s, r, q).
      setNeighborAcross(tris, t1Idx, r, s, t2Idx);
      setNeighborAcross(tris, t2Idx, r, s, t1Idx);

      setNeighborAcross(tris, t1Idx, p, r, nbPR);
      if (nbPR >= 0) replaceNeighbor(tris[nbPR], t1Idx, t1Idx);

      setNeighborAcross(tris, t1Idx, s, p, nbSP);
      if (nbSP >= 0) replaceNeighbor(tris[nbSP], t2Idx, t1Idx);

      setNeighborAcross(tris, t2Idx, r, q, nbRQ);
      if (nbRQ >= 0) replaceNeighbor(tris[nbRQ], t1Idx, t2Idx);

      setNeighborAcross(tris, t2Idx, q, s, nbQS);
      if (nbQS >= 0) replaceNeighbor(tris[nbQS], t2Idx, t2Idx);

      registerTriEdges(t1Idx);
      registerTriEdges(t2Idx);
      vertexTri[p] = t1Idx;
      vertexTri[r] = t1Idx;
      vertexTri[s] = t1Idx;
      vertexTri[q] = t2Idx;
      return [r, s];
    };

    const findCrossingEdges = (u: number, v: number): [number, number][] => {
      const ux = xs[u]!;
      const uy = ys[u]!;
      const vx = xs[v]!;
      const vy = ys[v]!;
      // Find a triangle incident to u whose opposite edge crosses u -> v.
      let startTri = -1;
      let crossP = -1;
      let crossQ = -1;

      const checkTri = (tIdx: number): boolean => {
        const t = tris[tIdx];
        if (!t || !t.alive || !triHasVertex(t, u)) return false;
        const [p, q] = t.a === u ? [t.b, t.c] : t.b === u ? [t.c, t.a] : [t.a, t.b];
        if (segmentsProperlyIntersect(ux, uy, vx, vy, xs[p]!, ys[p]!, xs[q]!, ys[q]!)) {
          startTri = tIdx;
          crossP = p;
          crossQ = q;
          return true;
        }
        return false;
      };

      // Fan around u using BFS over incident triangles.
      const seed = vertexTri[u] ?? -1;
      const visited = new Set<number>();
      if (seed >= 0 && tris[seed]?.alive && triHasVertex(tris[seed]!, u)) {
        const fan: number[] = [seed];
        visited.add(seed);
        for (let fi = 0; fi < fan.length; fi++) {
          const ti = fan[fi]!;
          if (checkTri(ti)) break;
          const t = tris[ti]!;
          for (const nb of [t.na, t.nb, t.nc]) {
            if (nb >= 0 && !visited.has(nb) && tris[nb]?.alive && triHasVertex(tris[nb]!, u)) {
              visited.add(nb);
              fan.push(nb);
            }
          }
        }
      }
      if (startTri < 0) {
        for (let i = 0; i < tris.length; i++) {
          if (checkTri(i)) break;
        }
      }
      if (startTri < 0) return [];

      const crossed: [number, number][] = [[crossP, crossQ]];
      let curTri = startTri;
      let p = crossP;
      let q = crossQ;
      const guardLimit = tris.length + 10;
      for (let steps = 0; steps < guardLimit; steps++) {
        const nextTri = neighborAcross(tris[curTri]!, p, q);
        if (nextTri < 0 || !tris[nextTri]?.alive) break;
        const w = thirdVertex(tris[nextTri]!, p, q);
        if (w === v) break;
        if (segmentsProperlyIntersect(ux, uy, vx, vy, xs[p]!, ys[p]!, xs[w]!, ys[w]!)) {
          q = w;
          crossed.push([p, q]);
        } else if (segmentsProperlyIntersect(ux, uy, vx, vy, xs[w]!, ys[w]!, xs[q]!, ys[q]!)) {
          p = w;
          crossed.push([p, q]);
        } else {
          break;
        }
        curTri = nextTri;
      }
      return crossed;
    };

    for (const seg of constraints) {
      const u = seg.a;
      const v = seg.b;
      if (u === v) continue;
      const targetKey = edgeKey(u, v);
      if (edgeToTris.has(targetKey)) {
        constrained.add(targetKey);
        continue;
      }

      const crossing = findCrossingEdges(u, v);
      const newEdges: [number, number][] = [];
      let safety = crossing.length * crossing.length + 32;

      while (crossing.length > 0 && safety > 0) {
        safety -= 1;
        const edge = crossing.shift()!;
        const k = edgeKey(edge[0], edge[1]);
        if (constrained.has(k) || !edgeToTris.has(k)) continue;
        const flipped = flipEdge(edge[0], edge[1]);
        if (!flipped) {
          crossing.push(edge);
          continue;
        }
        const [r, s] = flipped;
        if (edgeKey(r, s) === targetKey) {
          newEdges.push([r, s]);
        } else if (
          r !== u &&
          r !== v &&
          s !== u &&
          s !== v &&
          segmentsProperlyIntersect(xs[u]!, ys[u]!, xs[v]!, ys[v]!, xs[r]!, ys[r]!, xs[s]!, ys[s]!)
        ) {
          crossing.push([r, s]);
        } else {
          newEdges.push([r, s]);
        }
      }

      constrained.add(targetKey);

      // Restore Delaunay criterion on newly created non-constrained edges.
      for (let pass = 0; pass < 8; pass++) {
        let changed = false;
        for (let i = 0; i < newEdges.length; i++) {
          const [ep, eq] = newEdges[i]!;
          const ek = edgeKey(ep, eq);
          if (constrained.has(ek)) continue;
          const pair = edgeToTris.get(ek);
          if (!pair || pair[0] < 0 || pair[1] < 0) continue;
          const t1 = tris[pair[0]];
          const t2 = tris[pair[1]];
          if (!t1 || !t2 || !t1.alive || !t2.alive) continue;
          const s = thirdVertex(t2, ep, eq);
          if (inCircumcircle(t1, xs[s]!, ys[s]!, -epsR2)) {
            const flipped = flipEdge(ep, eq);
            if (flipped) {
              newEdges[i] = [flipped[0], flipped[1]];
              changed = true;
            }
          }
        }
        if (!changed) break;
      }
    }
  }

  // Emit all alive triangles not touching super-triangle vertices.
  const faces: TinFace[] = [];
  for (const t of tris) {
    if (!t.alive) continue;
    if (t.a >= n || t.b >= n || t.c >= n) continue;
    const area2 = orient2d(xs[t.a]!, ys[t.a]!, xs[t.b]!, ys[t.b]!, xs[t.c]!, ys[t.c]!);
    if (area2 <= 1e-10) continue;
    faces.push({ a: t.a, b: t.b, c: t.c });
  }
  return faces;
}

function isFeatureLineInput(input: TinBreaklineInput): input is FeatureLine {
  return "vertices" in input;
}

function isPadExclusionConfig(
  pad: PadExclusionInput,
): pad is { readonly outline: readonly Vec2[]; readonly elevationMm?: number; readonly mode?: "hole" | "flat_pad" } {
  return !Array.isArray(pad) && typeof pad === "object" && pad !== null && "outline" in pad;
}

function slugId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `gs-${slug || "surface"}`;
}

/**
 * Build a constrained Delaunay `GradingSurface` from feature lines, spot points,
 * building-pad exclusions, and outer/hide boundaries.
 */
export function buildConstrainedTin(options: BuildConstrainedTinOptions): GradingSurface {
  const linearUnit: UnitFor<"length"> = options.linearUnit ?? "ft";
  const rawPts: { readonly id?: string; readonly xMm: number; readonly yMm: number; readonly zMm: number; readonly priority: number }[] = [];
  const rawPolylines: { readonly pts: readonly { readonly xMm: number; readonly yMm: number; readonly zMm: number }[]; readonly closed: boolean; readonly priority: number }[] = [];

  for (const p of options.points ?? []) {
    if (!Number.isFinite(p.xMm) || !Number.isFinite(p.yMm) || !Number.isFinite(p.elevationMm)) continue;
    rawPts.push({
      ...(p.id !== undefined ? { id: p.id } : {}),
      xMm: p.xMm,
      yMm: p.yMm,
      zMm: p.elevationMm,
      priority: p.priority ?? 0,
    });
  }

  for (const bl of options.breaklines ?? []) {
    if (isFeatureLineInput(bl)) {
      const resolved = resolveFeatureLinePoints(bl, options.elements);
      if (resolved.length < 2) continue;
      rawPolylines.push({
        pts: resolved.map((p) => ({ xMm: p.xMm, yMm: p.yMm, zMm: p.elevationMm })),
        closed: bl.closed,
        priority: bl.priority ?? 10,
      });
    } else {
      if (bl.points.length < 2) continue;
      rawPolylines.push({
        pts: bl.points.map((p) => ({ xMm: p.xMm, yMm: p.yMm, zMm: p.elevationMm })),
        closed: bl.closed === true,
        priority: bl.priority ?? 10,
      });
    }
  }

  // Handle pad exclusions (both hole outlines and flat-pad cutouts).
  const holePolygonsMm: Vec2[][] = [];
  for (const hide of options.hideBoundaries ?? []) {
    if (hide.length >= 3) holePolygonsMm.push([...hide]);
  }
  for (const pad of options.padExclusions ?? []) {
    const isCfg = isPadExclusionConfig(pad);
    const outline = isCfg ? pad.outline : pad;
    if (outline.length < 3) continue;
    const mode = isCfg ? (pad.mode ?? "hole") : "hole";
    const padElev = isCfg ? pad.elevationMm : undefined;
    if (mode === "hole") {
      holePolygonsMm.push([...outline]);
      if (padElev !== undefined && Number.isFinite(padElev)) {
        rawPolylines.push({
          pts: outline.map((p) => ({ xMm: p.x, yMm: p.y, zMm: padElev })),
          closed: true,
          priority: 20,
        });
      }
    } else if (padElev !== undefined && Number.isFinite(padElev)) {
      rawPolylines.push({
        pts: outline.map((p) => ({ xMm: p.x, yMm: p.y, zMm: padElev })),
        closed: true,
        priority: 25,
      });
    }
  }

  // Compute local shift origin in metres to maximize precision.
  let sumX = 0;
  let sumY = 0;
  let totalCount = 0;
  for (const p of rawPts) {
    sumX += p.xMm / MM_PER_M;
    sumY += p.yMm / MM_PER_M;
    totalCount += 1;
  }
  for (const pl of rawPolylines) {
    for (const p of pl.pts) {
      sumX += p.xMm / MM_PER_M;
      sumY += p.yMm / MM_PER_M;
      totalCount += 1;
    }
  }
  if (totalCount < 3) {
    return {
      id: options.id ?? slugId(options.name),
      name: options.name,
      role: options.role,
      linearUnit,
      sourceLinearUnit: linearUnit,
      points: [],
      faces: [],
    };
  }
  const originX = sumX / totalCount;
  const originY = sumY / totalCount;

  // Deduplicate vertices with priority precedence.
  const pts: Pt3[] = [];
  const cellSize = DEDUP_TOL_M * 4;
  const grid = new Map<string, number[]>();
  const addPoint = (xM: number, yM: number, zM: number, priority: number, preferredId?: string): number => {
    const lx = xM - originX;
    const ly = yM - originY;
    const cx = Math.floor(lx / cellSize);
    const cy = Math.floor(ly / cellSize);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = grid.get(`${cx + dx}:${cy + dy}`);
        if (!bucket) continue;
        for (const idx of bucket) {
          const existing = pts[idx]!;
          if (Math.hypot(existing.x - lx, existing.y - ly) <= DEDUP_TOL_M) {
            if (priority > existing.priority) {
              pts[idx] = { id: preferredId ?? existing.id, x: existing.x, y: existing.y, z: zM, priority };
            }
            return idx;
          }
        }
      }
    }
    const idx = pts.length;
    pts.push({ id: preferredId ?? `p${idx + 1}`, x: lx, y: ly, z: zM, priority });
    const key = `${cx}:${cy}`;
    const bucket = grid.get(key);
    if (bucket) bucket.push(idx);
    else grid.set(key, [idx]);
    return idx;
  };

  for (const p of rawPts) {
    addPoint(p.xMm / MM_PER_M, p.yMm / MM_PER_M, p.zMm / MM_PER_M, p.priority, p.id);
  }

  const rawSegs: SegConstraint[] = [];
  for (const pl of rawPolylines) {
    const indices: number[] = [];
    for (const p of pl.pts) {
      indices.push(addPoint(p.xMm / MM_PER_M, p.yMm / MM_PER_M, p.zMm / MM_PER_M, pl.priority));
    }
    const segCount = pl.closed ? indices.length : indices.length - 1;
    for (let i = 0; i < segCount; i++) {
      const a = indices[i]!;
      const b = indices[(i + 1) % indices.length]!;
      if (a !== b) rawSegs.push({ a, b, priority: pl.priority });
    }
  }

  // Split crossing breaklines at their intersection (higher priority sets z) and split at collinear interior vertices.
  const splitSegs: SegConstraint[] = [];
  const segSplits: Map<number, { readonly t: number; readonly idx: number }[]> = new Map();
  for (let i = 0; i < rawSegs.length; i++) {
    const s1 = rawSegs[i]!;
    const a = pts[s1.a]!;
    const b = pts[s1.b]!;
    for (let j = i + 1; j < rawSegs.length; j++) {
      const s2 = rawSegs[j]!;
      if (s1.a === s2.a || s1.a === s2.b || s1.b === s2.a || s1.b === s2.b) continue;
      const c = pts[s2.a]!;
      const d = pts[s2.b]!;
      const hit = segmentIntersectionT(a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y);
      if (!hit) continue;
      const ix = a.x + hit.t * (b.x - a.x);
      const iy = a.y + hit.t * (b.y - a.y);
      const iz = s1.priority >= s2.priority ? a.z + hit.t * (b.z - a.z) : c.z + hit.u * (d.z - c.z);
      const prio = Math.max(s1.priority, s2.priority);
      const idx = addPoint(ix + originX, iy + originY, iz, prio);
      const l1 = segSplits.get(i) ?? [];
      l1.push({ t: hit.t, idx });
      segSplits.set(i, l1);
      const l2 = segSplits.get(j) ?? [];
      l2.push({ t: hit.u, idx });
      segSplits.set(j, l2);
    }
  }

  for (let i = 0; i < rawSegs.length; i++) {
    const s = rawSegs[i]!;
    const a = pts[s.a]!;
    const b = pts[s.b]!;
    const splits = [...(segSplits.get(i) ?? [])];
    // Also check if any existing vertex sits strictly collinearly along segment (a, b).
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const abLen2 = abx * abx + aby * aby;
    if (abLen2 > 1e-12) {
      const abLen = Math.sqrt(abLen2);
      for (let k = 0; k < pts.length; k++) {
        if (k === s.a || k === s.b) continue;
        const p = pts[k]!;
        const t = ((p.x - a.x) * abx + (p.y - a.y) * aby) / abLen2;
        if (t <= 1e-5 || t >= 1 - 1e-5) continue;
        const perp = Math.abs(orient2d(a.x, a.y, b.x, b.y, p.x, p.y)) / abLen;
        if (perp <= DEDUP_TOL_M) {
          splits.push({ t, idx: k });
        }
      }
    }
    if (splits.length === 0) {
      splitSegs.push(s);
    } else {
      splits.sort((x, y) => x.t - y.t);
      let prev = s.a;
      for (const sp of splits) {
        if (sp.idx !== prev) {
          splitSegs.push({ a: prev, b: sp.idx, priority: s.priority });
          prev = sp.idx;
        }
      }
      if (prev !== s.b) splitSegs.push({ a: prev, b: s.b, priority: s.priority });
    }
  }

  // Deduplicate constraint edges.
  const seenSeg = new Set<string>();
  const uniqueConstraints: SegConstraint[] = [];
  for (const s of splitSegs) {
    if (s.a === s.b) continue;
    const k = edgeKey(s.a, s.b);
    if (seenSeg.has(k)) continue;
    seenSeg.add(k);
    uniqueConstraints.push(s);
  }

  let faces = triangulateConstrained(pts, uniqueConstraints);

  // Filter faces by outerBoundary and hide/hole boundaries using triangle centroid in model mm.
  const outerPoly = options.outerBoundary && options.outerBoundary.length >= 3 ? options.outerBoundary : null;
  if (outerPoly || holePolygonsMm.length > 0) {
    faces = faces.filter((f) => {
      const a = pts[f.a]!;
      const b = pts[f.b]!;
      const c = pts[f.c]!;
      const cxMm = ((a.x + b.x + c.x) / 3 + originX) * MM_PER_M;
      const cyMm = ((a.y + b.y + c.y) / 3 + originY) * MM_PER_M;
      if (outerPoly && !pointInOrOnPolygon2d(cxMm, cyMm, outerPoly, 1)) return false;
      for (const hole of holePolygonsMm) {
        if (pointInPolygon2d(cxMm, cyMm, hole)) return false;
      }
      return true;
    });
  }

  // Compact unused vertices and convert coordinates into `linearUnit`.
  const remap = new Int32Array(pts.length).fill(-1);
  const outPoints: TinVertex[] = [];
  const outFaces: TinFace[] = [];
  const mapVert = (oldIdx: number): number => {
    const hit = remap[oldIdx]!;
    if (hit >= 0) return hit;
    const p = pts[oldIdx]!;
    const newIdx = outPoints.length;
    remap[oldIdx] = newIdx;
    outPoints.push({
      id: p.id,
      easting: qty("length", to(qty("length", p.x + originX, "m"), linearUnit), linearUnit),
      northing: qty("length", to(qty("length", p.y + originY, "m"), linearUnit), linearUnit),
      elevation: qty("length", to(qty("length", p.z, "m"), linearUnit), linearUnit),
    });
    return newIdx;
  };
  for (const f of faces) {
    outFaces.push({ a: mapVert(f.a), b: mapVert(f.b), c: mapVert(f.c) });
  }

  return {
    id: options.id ?? slugId(options.name),
    name: options.name,
    role: options.role,
    linearUnit,
    sourceLinearUnit: linearUnit,
    points: outPoints,
    faces: outFaces,
  };
}

function surfaceToPointsMm(surface: GradingSurface): { readonly id: string; readonly xMm: number; readonly yMm: number; readonly elevationMm: number }[] {
  return surface.points.map((p) => ({
    id: p.id,
    xMm: to(p.easting, "mm"),
    yMm: to(p.northing, "mm"),
    elevationMm: to(p.elevation, "mm"),
  }));
}

/** Chain single-sided boundary edges of a TIN into closed boundary loops (in vertex index space). */
function extractBoundaryLoops(faces: readonly TinFace[]): readonly (readonly number[])[] {
  const edgeCounts = new Map<string, { readonly u: number; readonly v: number; count: number }>();
  const addDirected = (u: number, v: number): void => {
    const k = edgeKey(u, v);
    const hit = edgeCounts.get(k);
    if (hit) hit.count += 1;
    else edgeCounts.set(k, { u, v, count: 1 });
  };
  for (const f of faces) {
    addDirected(f.a, f.b);
    addDirected(f.b, f.c);
    addDirected(f.c, f.a);
  }
  const adj = new Map<number, number[]>();
  const remaining = new Set<string>();
  for (const e of edgeCounts.values()) {
    if (e.count !== 1) continue;
    remaining.add(edgeKey(e.u, e.v));
    const lu = adj.get(e.u);
    if (lu) lu.push(e.v);
    else adj.set(e.u, [e.v]);
    const lv = adj.get(e.v);
    if (lv) lv.push(e.u);
    else adj.set(e.v, [e.u]);
  }

  const loops: number[][] = [];
  for (const startKey of [...remaining]) {
    if (!remaining.has(startKey)) continue;
    const [aStr, bStr] = startKey.split(":");
    const start = Number(aStr);
    const next = Number(bStr);
    if (!Number.isInteger(start) || !Number.isInteger(next)) continue;
    remaining.delete(startKey);
    const loop: number[] = [start, next];
    let curr = next;
    let prev = start;
    while (curr !== start) {
      const neighbors = adj.get(curr) ?? [];
      let picked = -1;
      for (const cand of neighbors) {
        if (cand === prev) continue;
        const ck = edgeKey(curr, cand);
        if (remaining.has(ck)) {
          picked = cand;
          remaining.delete(ck);
          break;
        }
      }
      if (picked < 0) break;
      if (picked === start) break;
      loop.push(picked);
      prev = curr;
      curr = picked;
    }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

/**
 * Paste `overlaySurface` (e.g. proposed pad/grading) onto `baseSurface` (e.g. existing ground TIN).
 * Preserves the exact overlay triangles inside the overlay footprint and stitches a constrained
 * Delaunay mesh cleanly between the overlay perimeter and the surrounding base vertices.
 */
export function compositeSurfaces(
  baseSurface: GradingSurface,
  overlaySurface: GradingSurface,
  options?: CompositeSurfacesOptions,
): GradingSurface {
  const linearUnit: UnitFor<"length"> = options?.linearUnit ?? overlaySurface.linearUnit;
  const name = options?.name ?? `${baseSurface.name} + ${overlaySurface.name}`;
  const role: SurfaceRole = options?.role ?? overlaySurface.role;
  const id = options?.id ?? slugId(name);

  const basePts = surfaceToPointsMm(baseSurface);
  const ovPts = surfaceToPointsMm(overlaySurface);
  if (ovPts.length < 3 || overlaySurface.faces.length === 0) {
    return { ...baseSurface, id, name, role };
  }
  if (basePts.length < 3 || baseSurface.faces.length === 0) {
    return { ...overlaySurface, id, name, role };
  }

  const ovLoops = extractBoundaryLoops(overlaySurface.faces);
  const ovPolys: Vec2[][] = ovLoops.map((loop) =>
    loop.map((idx) => {
      const p = ovPts[idx]!;
      return { x: p.xMm, y: p.yMm };
    }),
  );

  // Exterior base points strictly outside the overlay boundary polygons.
  const exteriorBasePts: TinInputPoint[] = [];
  for (const p of basePts) {
    const insideAny = ovPolys.some((poly) => pointInOrOnPolygon2d(p.xMm, p.yMm, poly, 5));
    if (!insideAny) {
      exteriorBasePts.push({ id: `base-${p.id}`, xMm: p.xMm, yMm: p.yMm, elevationMm: p.elevationMm, priority: 1 });
    }
  }

  // Overlay boundary polylines serve as constrained stitching breaklines and hide boundaries for the exterior mesh.
  const overlayBoundaryBreaklines: TinBreaklinePolyline[] = ovLoops.map((loop) => ({
    points: loop.map((idx) => {
      const p = ovPts[idx]!;
      return { id: `ov-${p.id}`, xMm: p.xMm, yMm: p.yMm, elevationMm: p.elevationMm, priority: 20 };
    }),
    closed: true,
    priority: 20,
  }));

  const exteriorSurface = buildConstrainedTin({
    id: `${id}-ext`,
    name: `${name} exterior`,
    role,
    linearUnit,
    points: exteriorBasePts,
    breaklines: overlayBoundaryBreaklines,
    hideBoundaries: ovPolys,
  });

  // Merge exterior triangles + exact original overlay triangles, deduplicating shared boundary vertices.
  const combinedPts: TinVertex[] = [];
  const combinedFaces: TinFace[] = [];
  const ptGrid = new Map<string, number[]>();
  const cellMm = 20;

  const addVertexMm = (vid: string, xMm: number, yMm: number, zMm: number): number => {
    const cx = Math.floor(xMm / cellMm);
    const cy = Math.floor(yMm / cellMm);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = ptGrid.get(`${cx + dx}:${cy + dy}`);
        if (!bucket) continue;
        for (const idx of bucket) {
          const existing = combinedPts[idx]!;
          const ex = to(existing.easting, "mm");
          const ey = to(existing.northing, "mm");
          if (Math.hypot(ex - xMm, ey - yMm) <= 2) return idx;
        }
      }
    }
    const idx = combinedPts.length;
    combinedPts.push({
      id: vid,
      easting: qty("length", to(qty("length", xMm, "mm"), linearUnit), linearUnit),
      northing: qty("length", to(qty("length", yMm, "mm"), linearUnit), linearUnit),
      elevation: qty("length", to(qty("length", zMm, "mm"), linearUnit), linearUnit),
    });
    const key = `${cx}:${cy}`;
    const bucket = ptGrid.get(key);
    if (bucket) bucket.push(idx);
    else ptGrid.set(key, [idx]);
    return idx;
  };

  // Insert overlay faces first so overlay vertices win at every seam edge.
  const ovMap = ovPts.map((p) => addVertexMm(`ov-${p.id}`, p.xMm, p.yMm, p.elevationMm));
  for (const f of overlaySurface.faces) {
    const a = ovMap[f.a];
    const b = ovMap[f.b];
    const c = ovMap[f.c];
    if (a !== undefined && b !== undefined && c !== undefined) {
      combinedFaces.push({ a, b, c });
    }
  }

  const extPts = surfaceToPointsMm(exteriorSurface);
  const extMap = extPts.map((p) => addVertexMm(p.id, p.xMm, p.yMm, p.elevationMm));
  for (const f of exteriorSurface.faces) {
    const a = extMap[f.a];
    const b = extMap[f.b];
    const c = extMap[f.c];
    if (a !== undefined && b !== undefined && c !== undefined && a !== b && b !== c && c !== a) {
      combinedFaces.push({ a, b, c });
    }
  }

  const sourceNotice = [...new Set([baseSurface.sourceNotice, overlaySurface.sourceNotice].filter(Boolean))].join("\n");
  return {
    id,
    name,
    role,
    linearUnit,
    sourceLinearUnit: linearUnit,
    ...(sourceNotice ? { sourceNotice } : {}),
    points: combinedPts,
    faces: combinedFaces,
  };
}

function pointInTri2d(px: number, py: number, ax: number, ay: number, bx: number, by: number, cx: number, cy: number): boolean {
  const o1 = orient2d(ax, ay, bx, by, px, py);
  const o2 = orient2d(bx, by, cx, cy, px, py);
  const o3 = orient2d(cx, cy, ax, ay, px, py);
  const hasNeg = o1 < -1e-6 || o2 < -1e-6 || o3 < -1e-6;
  const hasPos = o1 > 1e-6 || o2 > 1e-6 || o3 > 1e-6;
  return !(hasNeg && hasPos);
}

/**
 * Incrementally rebuild only the dirty bounding box around an edited `FeatureLine`,
 * leaving all triangles outside the dirty region untouched and stitching cleanly at the seam.
 */
export function rebuildDirtyRegion(
  existingTin: GradingSurface,
  updatedFeatureLine: FeatureLine,
  padMarginMm = 5000,
  elements?: Readonly<Record<string, BimElement>>,
): DirtyRegionRebuildResult {
  const resolved = resolveFeatureLinePoints(updatedFeatureLine, elements);
  const ptsMm = surfaceToPointsMm(existingTin);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of resolved) {
    if (p.xMm < minX) minX = p.xMm;
    if (p.yMm < minY) minY = p.yMm;
    if (p.xMm > maxX) maxX = p.xMm;
    if (p.yMm > maxY) maxY = p.yMm;
  }
  const margin = Math.max(0, padMarginMm);
  const dirtyBoundsMm: SurfaceBoundsMm = Number.isFinite(minX)
    ? { minX: minX - margin, minY: minY - margin, maxX: maxX + margin, maxY: maxY + margin }
    : { minX: 0, minY: 0, maxX: 0, maxY: 0 };

  if (!Number.isFinite(minX) || existingTin.faces.length === 0) {
    const rebuilt = buildConstrainedTin({
      id: existingTin.id,
      name: existingTin.name,
      role: existingTin.role,
      linearUnit: existingTin.linearUnit,
      points: ptsMm.map((p) => ({ id: p.id, xMm: p.xMm, yMm: p.yMm, elevationMm: p.elevationMm, priority: 1 })),
      breaklines: [updatedFeatureLine],
      elements,
    });
    return {
      surface: rebuilt,
      dirtyBoundsMm,
      untouchedFaceCount: 0,
      rebuiltFaceCount: rebuilt.faces.length,
      totalFaceCount: rebuilt.faces.length,
    };
  }

  const untouchedFaces: TinFace[] = [];
  const dirtyFaces: TinFace[] = [];

  for (const f of existingTin.faces) {
    const a = ptsMm[f.a];
    const b = ptsMm[f.b];
    const c = ptsMm[f.c];
    if (!a || !b || !c) continue;
    const fMinX = Math.min(a.xMm, b.xMm, c.xMm);
    const fMaxX = Math.max(a.xMm, b.xMm, c.xMm);
    const fMinY = Math.min(a.yMm, b.yMm, c.yMm);
    const fMaxY = Math.max(a.yMm, b.yMm, c.yMm);
    const overlaps =
      fMaxX >= dirtyBoundsMm.minX &&
      fMinX <= dirtyBoundsMm.maxX &&
      fMaxY >= dirtyBoundsMm.minY &&
      fMinY <= dirtyBoundsMm.maxY;
    if (overlaps) dirtyFaces.push(f);
    else untouchedFaces.push(f);
  }

  // Extract seam edges shared between untouchedFaces and dirtyFaces.
  const untouchedEdgeSet = new Set<string>();
  for (const f of untouchedFaces) {
    untouchedEdgeSet.add(edgeKey(f.a, f.b));
    untouchedEdgeSet.add(edgeKey(f.b, f.c));
    untouchedEdgeSet.add(edgeKey(f.c, f.a));
  }

  const seamBreaklines: TinBreaklinePolyline[] = [];
  const dirtyVertIds = new Set<number>();
  for (const f of dirtyFaces) {
    dirtyVertIds.add(f.a);
    dirtyVertIds.add(f.b);
    dirtyVertIds.add(f.c);
    for (const [u, v] of [
      [f.a, f.b],
      [f.b, f.c],
      [f.c, f.a],
    ] as const) {
      if (untouchedEdgeSet.has(edgeKey(u, v))) {
        const pu = ptsMm[u]!;
        const pv = ptsMm[v]!;
        seamBreaklines.push({
          points: [
            { id: pu.id, xMm: pu.xMm, yMm: pu.yMm, elevationMm: pu.elevationMm, priority: 15 },
            { id: pv.id, xMm: pv.xMm, yMm: pv.yMm, elevationMm: pv.elevationMm, priority: 15 },
          ],
          closed: false,
          priority: 15,
        });
      }
    }
  }

  const dirtyPoints: TinInputPoint[] = [];
  for (const idx of dirtyVertIds) {
    const p = ptsMm[idx]!;
    dirtyPoints.push({ id: p.id, xMm: p.xMm, yMm: p.yMm, elevationMm: p.elevationMm, priority: 1 });
  }

  const rebuiltDirty = buildConstrainedTin({
    id: `${existingTin.id}-dirty`,
    name: `${existingTin.name} dirty`,
    role: existingTin.role,
    linearUnit: existingTin.linearUnit,
    points: dirtyPoints,
    breaklines: [...seamBreaklines, { ...updatedFeatureLine, priority: 25 }],
    elements,
  });

  // Merge untouched faces + non-overlapping rebuilt dirty faces.
  const dirtyOutPts = surfaceToPointsMm(rebuiltDirty);
  const candidateDirtyFaces = rebuiltDirty.faces.filter((f) => {
    const a = dirtyOutPts[f.a];
    const b = dirtyOutPts[f.b];
    const c = dirtyOutPts[f.c];
    if (!a || !b || !c) return false;
    const cx = (a.xMm + b.xMm + c.xMm) / 3;
    const cy = (a.yMm + b.yMm + c.yMm) / 3;
    for (const uf of untouchedFaces) {
      const ua = ptsMm[uf.a]!;
      const ub = ptsMm[uf.b]!;
      const uc = ptsMm[uf.c]!;
      if (pointInTri2d(cx, cy, ua.xMm, ua.yMm, ub.xMm, ub.yMm, uc.xMm, uc.yMm)) return false;
    }
    return true;
  });

  const outPts: TinVertex[] = [];
  const outFaces: TinFace[] = [];
  const linearUnit = existingTin.linearUnit;
  const ptGrid = new Map<string, number[]>();
  const cellMm = 20;

  const addOutVert = (vid: string, xMm: number, yMm: number, zMm: number): number => {
    const cx = Math.floor(xMm / cellMm);
    const cy = Math.floor(yMm / cellMm);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = ptGrid.get(`${cx + dx}:${cy + dy}`);
        if (!bucket) continue;
        for (const idx of bucket) {
          const ex = to(outPts[idx]!.easting, "mm");
          const ey = to(outPts[idx]!.northing, "mm");
          if (Math.hypot(ex - xMm, ey - yMm) <= 2) return idx;
        }
      }
    }
    const idx = outPts.length;
    outPts.push({
      id: vid,
      easting: qty("length", to(qty("length", xMm, "mm"), linearUnit), linearUnit),
      northing: qty("length", to(qty("length", yMm, "mm"), linearUnit), linearUnit),
      elevation: qty("length", to(qty("length", zMm, "mm"), linearUnit), linearUnit),
    });
    const key = `${cx}:${cy}`;
    const bucket = ptGrid.get(key);
    if (bucket) bucket.push(idx);
    else ptGrid.set(key, [idx]);
    return idx;
  };

  for (const uf of untouchedFaces) {
    const ua = ptsMm[uf.a]!;
    const ub = ptsMm[uf.b]!;
    const uc = ptsMm[uf.c]!;
    outFaces.push({
      a: addOutVert(ua.id, ua.xMm, ua.yMm, ua.elevationMm),
      b: addOutVert(ub.id, ub.xMm, ub.yMm, ub.elevationMm),
      c: addOutVert(uc.id, uc.xMm, uc.yMm, uc.elevationMm),
    });
  }

  let rebuiltFaceCount = 0;
  for (const df of candidateDirtyFaces) {
    const da = dirtyOutPts[df.a]!;
    const db = dirtyOutPts[df.b]!;
    const dc = dirtyOutPts[df.c]!;
    const a = addOutVert(da.id, da.xMm, da.yMm, da.elevationMm);
    const b = addOutVert(db.id, db.xMm, db.yMm, db.elevationMm);
    const c = addOutVert(dc.id, dc.xMm, dc.yMm, dc.elevationMm);
    if (a !== b && b !== c && c !== a) {
      outFaces.push({ a, b, c });
      rebuiltFaceCount += 1;
    }
  }

  return {
    surface: {
      ...existingTin,
      linearUnit,
      points: outPts,
      faces: outFaces,
    },
    dirtyBoundsMm,
    untouchedFaceCount: untouchedFaces.length,
    rebuiltFaceCount,
    totalFaceCount: outFaces.length,
  };
}

const vec2Schema = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();

const spotPointSchema = z
  .object({
    id: z.string().trim().min(1).max(120).optional(),
    xMm: z.number().finite(),
    yMm: z.number().finite(),
    elevationMm: z.number().finite(),
    priority: z.number().finite().optional(),
  })
  .strict();

export const buildGradingSurfaceCommandSchema = z
  .object({
    type: z.literal(BUILD_GRADING_SURFACE),
    sourceNotice: z.string().trim().min(1).max(2048).optional(),
    id: z.string().trim().min(1).max(120).optional(),
    name: z.string().trim().min(1).max(120),
    role: z.enum(["existing", "proposed", "unassigned"]).optional(),
    linearUnit: z.enum(["ft", "m", "mm", "in"]).optional(),
    /** Feature line element ids to triangulate; defaults to all non-parcel feature lines in the model. */
    featureLineIds: z.array(z.string().trim().min(1).max(120)).optional(),
    /** Additional spot elevations in model mm. */
    spotPoints: z.array(spotPointSchema).optional(),
    /** Spot elevation element ids (`civil.spot_elevation`) whose points become TIN vertices. Absent: none. */
    spotElevationIds: z.array(z.string().trim().min(1).max(120)).optional(),
    /** Optional building-pad exclusion hole polygons (model mm). */
    padExclusions: z.array(z.array(vec2Schema).min(3)).optional(),
    /** Optional outer clipping polygon (model mm). */
    outerBoundary: z.array(vec2Schema).min(3).optional(),
    /** Optional hide-boundary polygons (model mm). */
    hideBoundaries: z.array(z.array(vec2Schema).min(3)).optional(),
    /** Optional base grading surface id onto which the built surface is composited. */
    compositeBaseSurfaceId: z.string().trim().min(1).max(120).optional(),
    levelId: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export type BuildGradingSurfaceCommand = z.output<typeof buildGradingSurfaceCommandSchema>;

function verifySpotVertices(surface: GradingSurface, named: ReadonlyMap<string, SpotElevation>, composite: boolean): void {
  const matched = new Set<string>();
  for (const point of surface.points) {
    // compositeSurfaces prefixes the overlay's point ids to distinguish them from the base.
    if (composite && !point.id.startsWith("ov-")) continue;
    const id = composite ? point.id.slice(3) : point.id;
    const spot = named.get(id);
    if (!spot) continue;
    const errorMm = Math.hypot(to(point.easting, "mm") - spot.xMm, to(point.northing, "mm") - spot.yMm, to(point.elevation, "mm") - spot.elevationMm);
    // Allow floating-point conversion noise only, never the TIN's geometric merge tolerance.
    if (matched.has(id) || !(errorMm <= 1e-6)) {
      refuse("invalid_value", `Spot elevation ${id} conflicts with another vertex. Check the id, position and height.`, [asElementId(id)]);
    }
    matched.add(id);
  }
  for (const id of named.keys()) {
    if (!matched.has(id)) {
      refuse("invalid_value", `Spot elevation ${id} did not form its own vertex. Check for coincident points or a boundary that clips the spot.`, [asElementId(id)]);
    }
  }
}

function executeBuildGradingSurface(model: ModelState, command: PackCommand): ExecuteResult {
  const parsed = buildGradingSurfaceCommandSchema.safeParse(command);
  if (!parsed.success) {
    refuse("invalid_value", `Invalid grading surface command: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  }
  const data = parsed.data;
  const targetId = data.id ?? slugId(data.name);
  const id = asElementId(targetId);
  const reader = new TrackedReader(model);
  const existing = reader.find(id);
  if (existing && String(existing.kind) !== GRADING_SURFACE_KIND) {
    refuse("already_exists", `Element ID ${id} already belongs to a ${existing.kind}. Choose a different grading surface ID.`, [id]);
  }
  // Explicit choices must track only the supplied elements, including the empty DEM-only case.
  const selectedLines: FeatureLine[] = [];
  if (data.featureLineIds !== undefined) {
    for (const fid of data.featureLineIds) {
      const el = reader.find(asElementId(fid));
      const decoded = isLiveElement(el) ? decodeFeatureLineRecord(el) : null;
      if (!decoded?.ok) refuse("element_not_found", `Feature line ${fid} does not exist in the model.`);
      selectedLines.push(decoded.featureLine);
    }
  } else {
    for (const line of readFeatureLines(model.elements).featureLines) {
      if (!NON_GRADING_FEATURE_LINE_ROLES.has(line.role)) selectedLines.push(line);
    }
  }

  const spotPoints = [...(data.spotPoints ?? [])];
  const named = new Map<string, SpotElevation>();
  for (const sid of data.spotElevationIds ?? []) {
    if (named.has(sid)) continue;
    const el = reader.find(asElementId(sid));
    const spot = isLiveElement(el) && String(el.kind) === SPOT_ELEVATION_KIND ? readSpotElevation(el) : null;
    if (!spot) refuse("element_not_found", `Spot elevation ${sid} does not exist in the model. Place it first, or leave it out of spotElevationIds.`, [asElementId(sid)]);
    named.set(sid, spot);
    spotPoints.push({ id: spot.id, xMm: spot.xMm, yMm: spot.yMm, elevationMm: spot.elevationMm });
  }

  const role: SurfaceRole = data.role ?? "proposed";
  const linearUnit: UnitFor<"length"> = data.linearUnit ?? "ft";

  let built = buildConstrainedTin({
    id: targetId,
    name: data.name,
    role,
    linearUnit,
    ...(spotPoints.length > 0 ? { points: spotPoints } : {}),
    breaklines: selectedLines,
    ...(data.padExclusions ? { padExclusions: data.padExclusions } : {}),
    ...(data.outerBoundary ? { outerBoundary: data.outerBoundary } : {}),
    ...(data.hideBoundaries ? { hideBoundaries: data.hideBoundaries } : {}),
    elements: model.elements,
  });

  if (built.faces.length === 0) {
    refuse("invalid_value", `Could not triangulate grading surface ${data.name}: at least 3 non-collinear points are required.`);
  }

  if (data.compositeBaseSurfaceId !== undefined) {
    const record = reader.find(asElementId(data.compositeBaseSurfaceId));
    const base = isLiveElement(record) ? decodeGradingRecord(record) : null;
    if (!base?.ok) {
      refuse("element_not_found", `Composite base surface ${data.compositeBaseSurfaceId} does not exist in the model.`);
    }
    built = compositeSurfaces(base.surface, built, { id: targetId, name: data.name, role, linearUnit });
  }

  // A named survey or design value must still be a unique vertex after deduplication,
  // breakline priority, boundary clipping and optional overlay stitching.
  if (named.size) verifySpotVertices(built, named, data.compositeBaseSurfaceId !== undefined);

  const working = draftElements(model.elements);
  const levelInfo = data.levelId
    ? (() => {
        const lvl = working[data.levelId];
        return { levelId: data.levelId, levelName: lvl?.kind === "level" ? lvl.name : data.levelId };
      })()
    : undefined;

  working[id] = gradingSurfaceRecord(id, data.sourceNotice ? { ...built, sourceNotice: data.sourceNotice } : built, levelInfo);

  return finish(reader, working, [id], [], () => [], {
    summary: [
      `${existing ? "Updated" : "Built"} grading surface ${built.name} (${built.role}): ${built.points.length} vertices, ${built.faces.length} triangles.`,
    ],
  });
}

/** Command definition for `civil.build_grading_surface`. */
export const BUILD_GRADING_SURFACE_COMMAND: PackCommandDef = {
  type: BUILD_GRADING_SURFACE,
  schema: buildGradingSurfaceCommandSchema,
  execute(model, command) {
    return guard(() => executeBuildGradingSurface(model, command));
  },
};
