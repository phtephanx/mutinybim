import { lengthLabelText, type LengthLabel } from "./length-label";
import { layoutResolved, resolveNote } from "./annotation/text-note";
import type { Command } from "./commands";
import { lengthText, type UnitSystem } from "./display-units";
import { elementSolid, type Piece } from "./drawing/solids";
import { levelOf } from "./fields/providers/level-room";
import { segmentSpansInOutline } from "./geometry";
import { kindRowOf } from "./kinds/rows";
import { viewFloorMm } from "./levels";
import { resolveElementMaterial } from "./materials";
import { displayResolver, organizationOf } from "./organization/model";
import { slabTop } from "./placement/slab-top";
import type { RunPoint } from "./routing/types";
import { materialVisibleTransmittance, rayIntersectsAabb, spatialOcclusionOf } from "./spatial-occlusion";
import { readonlyElementValues } from "./store";
import type { DrawingItem } from "./documents";
import type { BimElement, ModelState, Vec2 } from "./types";
import { boxFromAabb, elementsAabb, type Aabb3, type Point3 } from "./view3d";
import { derivedId } from "./derived-id";

/**
 * Line of sight from an eye point to elements: is each target hidden behind
 * what stands between, partly visible, or visible? The geometry is the
 * drawing kernel's own (`elementSolid`, and the slab top every section reads),
 * so the answer agrees with the sections and 3D views drawn from the same
 * model. World millimetres: plan x east, y north, z above project zero.
 *
 * A target is sampled on the faces of its bounding box turned toward the eye
 * (never its underside): a grid of points per face, points along each side
 * face's top edge and the critical point (below). A segment from the eye to
 * each point is tested against every occluder's solid. The bounding box is
 * an envelope. A clear sample may miss the actual body and small gaps can
 * fall between samples. This is a study, not proof of continuous coverage.
 * See-through elements never occlude: openings, glazed walls (the same
 * transmittance the shared occlusion index reads) and anything whose material
 * transmits light.
 *
 * The critical sightline runs from the eye to the target's top at its near
 * edge (the point most likely to be seen over a screen). The lowest clear
 * line from the eye to the vertical through that point grazes the top of
 * what screens it (stacked elements, one standing on another, act as one); where
 * it crosses that vertical says how much margin the screen leaves:
 * `clearanceMm` above the target's top (positive, hidden with margin) or
 * below it (negative, exposed).
 */

/** Eye height above the ground it stands on: 5'-6" (1676.4 mm). */
export const SIGHTLINE_EYE_HEIGHT_MM = 1676.4;
/** Sample grid per face side: default and limits. */
export const SIGHTLINE_SAMPLES_DEFAULT = 4;
export const SIGHTLINE_SAMPLES_MAX = 8;

export type SightlineVerdict = "hidden" | "partly_visible" | "visible";

export interface SightlineQuery {
  /** The eye, world mm. */
  readonly eye: Point3;
  /** The ground the eye stands on, mm above project zero (drawn in the sightline section). Default: the eye less 5'-6". */
  readonly groundMm?: number;
  /** Element ids to test. */
  readonly targets: readonly string[];
  /** Only these may block the view. Default: every element with a body between the eye and the targets. */
  readonly occluders?: readonly string[];
  /** Never block the view (besides the targets themselves and see-through elements). */
  readonly ignore?: readonly string[];
  /** Sample grid per face side, 1 to 8 (default 4). */
  readonly samplesPerSide?: number;
}

export interface SightlineBlocker {
  readonly id: string;
  /** Samples this element is the first to block, seen from the eye. */
  readonly samples: number;
}

export interface SightlineCritical {
  /** Top of the target at its near edge: the point the sightline runs to. */
  readonly target: Point3;
  /** Plan distance from the eye to `target`, mm. */
  readonly distanceMm: number;
  /** The occluder whose top the line from the eye grazes; null when nothing stands between. */
  readonly occluderId: string | null;
  /** The occluder in words for a drawing or table: its mark or name, else its kind ("Wall", "Slab"); null with no occluder. */
  readonly occluderLabel: string | null;
  /** Where the lowest clear line from the eye grazes it (at its top); null with no occluder. */
  readonly grazing: Point3 | null;
  /** Plan distance from the eye to `grazing`, mm; null with no occluder. */
  readonly grazingDistanceMm: number | null;
  /** Height of the lowest clear line from the eye (over the occluder's top) at the target's critical point, mm above project zero; null with no occluder. */
  readonly lineAtTargetMm: number | null;
  /** `lineAtTargetMm` less the target's top: positive, the target top is that far under the line (screened); negative, exposed by that much. Null with no occluder. */
  readonly clearanceMm: number | null;
}

export interface SightlineTargetResult {
  readonly id: string;
  readonly verdict: SightlineVerdict;
  /** Visible samples over all samples, 0 to 1. */
  readonly visibleFraction: number;
  readonly samples: number;
  readonly visibleSamples: number;
  /** What blocks it, most samples first. */
  readonly blockers: readonly SightlineBlocker[];
  /** World bounds of the target's body, mm. */
  readonly box: Aabb3;
  readonly critical: SightlineCritical;
}

export interface SightlineReport {
  /** The phase used for both the completed model and its saved views. */
  readonly phaseId: string;
  readonly eye: Point3;
  readonly groundMm: number;
  /** One per target that has a body, in the order asked. */
  readonly targets: readonly SightlineTargetResult[];
  /** Targets with no body to sample (not found, deleted, or annotation only). */
  readonly unmeasured: readonly string[];
  /** A missing target prevents a positive screening claim. */
  readonly verdict: SightlineVerdict | "unmeasured";
  /** Elements tested as occluders between the eye and the targets. */
  readonly occludersTested: number;
  /** Segments tested (samples over all targets). */
  readonly rays: number;
}

// ── Occluders ────────────────────────────────────────────────────────────────

/** z = c + ax * x + ay * y. */
interface Plane {
  readonly c: number;
  readonly ax: number;
  readonly ay: number;
}

/** An upright prism (plan outline and holes; planar bottom and top). */
interface Prism {
  readonly outline: readonly Vec2[];
  readonly holes: readonly (readonly Vec2[])[];
  readonly bottom: Plane;
  readonly top: Plane;
}

interface Occluder {
  readonly id: string;
  readonly prisms: readonly Prism[];
  /** Triangles, nine numbers each (three corners). */
  readonly tris: Float64Array;
  readonly min: Point3;
  readonly max: Point3;
}

interface PlanBox {
  readonly id: string;
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

type Elements = ModelState["elements"];

const OCCLUDER_CACHE = new WeakMap<Elements, Map<string, Occluder | null>>();
const PLAN_CACHE = new WeakMap<Elements, readonly PlanBox[]>();
/** Grazing contact closer than this is not a block (a sample on a face is never hidden by the face it touches). */
const TOL_MM = 1;
const EPS_T = 1e-6;
/** Kinds that never block a view: openings are holes or glazing; the rest have no body. */
const NEVER_OCCLUDE: ReadonlySet<string> = new Set(["opening", "load_point", "view", "view_template", "sheet", "viewport", "drawing_item", "level", "tag", "dimension", "grid"]);

const plane = (c: number, ax = 0, ay = 0): Plane => ({ c, ax, ay });
const zOn = (pl: Plane, x: number, y: number) => pl.c + pl.ax * x + pl.ay * y;

function floorOf(model: ModelState, el: BimElement): number {
  return levelOf(model.elements, el)?.elevationMm ?? viewFloorMm(model, el.partition?.level) ?? 0;
}

/** The plane through a ring of points (null when they don't span one, seen from above). */
function planeThrough(ring: readonly RunPoint[]): Plane | null {
  const a = ring[0];
  if (!a || ring.length < 3) return null;
  let best: { b: RunPoint; c: RunPoint; area: number } | null = null;
  for (let i = 1; i + 1 < ring.length; i++) {
    const b = ring[i] as RunPoint;
    const c = ring[i + 1] as RunPoint;
    const area = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
    if (!best || area > best.area) best = { b, c, area };
  }
  if (!best || best.area < 1) return null;
  const { b, c } = best;
  const det = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const ax = ((b.z - a.z) * (c.y - a.y) - (b.y - a.y) * (c.z - a.z)) / det;
  const ay = ((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)) / det;
  return plane(a.z - ax * a.x - ay * a.y, ax, ay);
}

/** A piece standing straight up (each top corner over its bottom corner) as a prism; null for any other loft. */
function pieceAsPrism(piece: Piece): Prism | null {
  const { r0, r1 } = piece;
  if (r0.length < 3 || r0.length !== r1.length) return null;
  for (let i = 0; i < r0.length; i++) {
    const a = r0[i] as RunPoint;
    const b = r1[i] as RunPoint;
    if (Math.abs(a.x - b.x) > 0.5 || Math.abs(a.y - b.y) > 0.5) return null;
  }
  const p0 = planeThrough(r0);
  const p1 = planeThrough(r1);
  if (!p0 || !p1) return null;
  const zr0 = r0.reduce((s, q) => s + q.z, 0);
  const zr1 = r1.reduce((s, q) => s + q.z, 0);
  return { outline: r0.map((q) => ({ x: q.x, y: q.y })), holes: [], bottom: zr0 <= zr1 ? p0 : p1, top: zr0 <= zr1 ? p1 : p0 };
}

/** Any loft as triangles: its sides and both (convex) ends. */
function pieceTris(piece: Piece, out: number[]): void {
  const { r0, r1 } = piece;
  const n = Math.min(r0.length, r1.length);
  const push = (a: RunPoint, b: RunPoint, c: RunPoint) => out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  for (let i = 0; i < n; i++) {
    const a = r0[i] as RunPoint;
    const b = r0[(i + 1) % n] as RunPoint;
    const c = r1[(i + 1) % n] as RunPoint;
    const d = r1[i] as RunPoint;
    push(a, b, c);
    push(a, c, d);
  }
  for (let i = 1; i + 1 < n; i++) {
    push(r0[0] as RunPoint, r0[i] as RunPoint, r0[i + 1] as RunPoint);
    push(r1[0] as RunPoint, r1[i] as RunPoint, r1[i + 1] as RunPoint);
  }
}

function boundsOf(prisms: readonly Prism[], tris: ArrayLike<number>): { min: Point3; max: Point3 } | null {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  const take = (x: number, y: number, z: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  };
  for (const pr of prisms) for (const q of pr.outline) {
    take(q.x, q.y, zOn(pr.bottom, q.x, q.y));
    take(q.x, q.y, zOn(pr.top, q.x, q.y));
  }
  for (let i = 0; i + 2 < tris.length; i += 3) take(tris[i] as number, tris[i + 1] as number, tris[i + 2] as number);
  return Number.isFinite(minX) ? { min: { x: minX, y: minY, z: minZ }, max: { x: maxX, y: maxY, z: maxZ } } : null;
}

/** A slab as the sections draw it: its outline and holes, its top plane (flat or sloped), its underside plumb below. */
function slabOccluder(model: ModelState, el: Extract<BimElement, { kind: "slab" }>): Prism | null {
  if (el.outline.length < 3) return null;
  const t = slabTop(el);
  const floor = floorOf(model, el);
  const rise = t.tilt?.rise ?? { x: 0, y: 0 };
  const top = plane(floor + t.topMm - rise.x * t.at.x - rise.y * t.at.y, rise.x, rise.y);
  const holes = el.placement?.kind === "area" ? el.placement.holes ?? [] : [];
  return { outline: el.outline, holes, bottom: plane(top.c - Math.max(1, el.thickness), top.ax, top.ay), top };
}

function buildOccluder(model: ModelState, el: BimElement): Occluder | null {
  const prisms: Prism[] = [];
  const tris: number[] = [];
  if (el.kind === "slab") {
    const pr = slabOccluder(model, el);
    if (pr) prisms.push(pr);
  } else {
    const solid = elementSolid(model, el, floorOf(model, el));
    if (!solid) return null;
    for (const piece of solid.pieces) {
      const pr = pieceAsPrism(piece);
      if (pr) prisms.push(pr);
      else pieceTris(piece, tris);
    }
    if (solid.mesh) {
      const { positions, indices } = solid.mesh;
      for (let i = 0; i + 2 < indices.length; i += 3) {
        for (let k = 0; k < 3; k++) {
          const v = (indices[i + k] as number) * 3;
          tris.push(positions[v] as number, positions[v + 1] as number, positions[v + 2] as number);
        }
      }
    }
  }
  const flat = Float64Array.from(tris);
  const b = boundsOf(prisms, flat);
  return b ? { id: el.id, prisms, tris: flat, min: b.min, max: b.max } : null;
}

function occluderOf(model: ModelState, id: string): Occluder | null {
  let cache = OCCLUDER_CACHE.get(model.elements);
  if (!cache) {
    cache = new Map();
    OCCLUDER_CACHE.set(model.elements, cache);
  }
  if (cache.has(id)) return cache.get(id) ?? null;
  const el = model.elements[id];
  const built = el && !isDeleted(el) ? buildOccluder(model, el) : null;
  cache.set(id, built);
  return built;
}

function isDeleted(el: BimElement): boolean {
  return "deleted" in el && el.deleted === true;
}

/** Plan bounds of every element that may have a body, once per model revision. */
function planBoxes(model: ModelState): readonly PlanBox[] {
  const cached = PLAN_CACHE.get(model.elements);
  if (cached) return cached;
  const out: PlanBox[] = [];
  for (const el of readonlyElementValues(model.elements)) {
    if (NEVER_OCCLUDE.has(el.kind) || isDeleted(el)) continue;
    // Insertion points and path endpoints cannot bound wide parts or curved
    // routes. Keep just the extents here and build ray geometry on demand.
    const box = el.kind === "slab" ? occluderOf(model, el.id) : elementsAabb(model, [el.id], { solidOnly: true });
    if (box) out.push({ id: el.id, minX: box.min.x, minY: box.min.y, maxX: box.max.x, maxY: box.max.y });
  }
  PLAN_CACHE.set(model.elements, out);
  return out;
}

/** True when light passes through the element: glazed walls (as the shared occlusion index reads them) and transmitting materials. */
function seeThroughIds(model: ModelState): ReadonlySet<string> {
  const out = new Set<string>();
  for (const w of spatialOcclusionOf(model).walls) if (w.transmittance > 0.01) out.add(w.id);
  return out;
}

function transmits(model: ModelState, el: BimElement): boolean {
  if (el.kind === "slab" || el.kind === "wall") return false;
  return materialVisibleTransmittance(resolveElementMaterial(model, el)) > 0.01;
}

// ── Segment tests ────────────────────────────────────────────────────────────

/** Where on [lo, hi] the line h0 + h1 t is above zero. */
function positiveOn(h0: number, h1: number, lo: number, hi: number): [number, number] | null {
  if (Math.abs(h1) < 1e-12) return h0 > 0 ? [lo, hi] : null;
  const r = -h0 / h1;
  const span: [number, number] = h1 > 0 ? [Math.max(lo, r), hi] : [lo, Math.min(hi, r)];
  return span[1] - span[0] > 1e-9 ? span : null;
}

/** First parameter on (0, 1) where segment a→b is inside the prism (with the grazing tolerance), or null. */
function prismHit(pr: Prism, a: Point3, b: Point3): number | null {
  const a2 = { x: a.x, y: a.y };
  const b2 = { x: b.x, y: b.y };
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  let spans: Array<[number, number]>;
  if (len < 1) {
    const inside = segmentSpansInOutline(pr.outline, { x: a.x - 0.5, y: a.y }, { x: a.x + 0.5, y: a.y }, pr.holes).length > 0;
    spans = inside ? [[0, 1]] : [];
  } else {
    spans = segmentSpansInOutline(pr.outline, a2, b2, pr.holes).map(([s0, s1]) => [s0 / len, s1 / len]);
  }
  const rz = b.z - a.z;
  let best: number | null = null;
  for (const [t0, t1] of spans) {
    const lo = Math.max(t0, EPS_T);
    const hi = Math.min(t1, 1 - EPS_T);
    if (hi <= lo) continue;
    // Above the bottom: z(t) - bottom(t) - tol > 0; below the top: top(t) - z(t) - tol > 0.
    const bot0 = zOn(pr.bottom, a.x, a.y);
    const bot1 = pr.bottom.ax * (b.x - a.x) + pr.bottom.ay * (b.y - a.y);
    const top0 = zOn(pr.top, a.x, a.y);
    const top1 = pr.top.ax * (b.x - a.x) + pr.top.ay * (b.y - a.y);
    const above = positiveOn(a.z - bot0 - TOL_MM, rz - bot1, lo, hi);
    if (!above) continue;
    const below = positiveOn(top0 - a.z - TOL_MM, top1 - rz, above[0], above[1]);
    if (!below) continue;
    if (best === null || below[0] < best) best = below[0];
  }
  return best;
}

/** Segment a→b against one triangle (Möller–Trumbore): the parameter on (0, 1), or null. */
function triHit(t: Float64Array, i: number, a: Point3, b: Point3): number | null {
  const v0x = t[i] as number;
  const v0y = t[i + 1] as number;
  const v0z = t[i + 2] as number;
  const e1x = (t[i + 3] as number) - v0x;
  const e1y = (t[i + 4] as number) - v0y;
  const e1z = (t[i + 5] as number) - v0z;
  const e2x = (t[i + 6] as number) - v0x;
  const e2y = (t[i + 7] as number) - v0y;
  const e2z = (t[i + 8] as number) - v0z;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const px = dy * e2z - dz * e2y;
  const py = dz * e2x - dx * e2z;
  const pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-9) return null;
  const inv = 1 / det;
  const sx = a.x - v0x;
  const sy = a.y - v0y;
  const sz = a.z - v0z;
  const u = (sx * px + sy * py + sz * pz) * inv;
  if (u < 0 || u > 1) return null;
  const qx = sy * e1z - sz * e1y;
  const qy = sz * e1x - sx * e1z;
  const qz = sx * e1y - sy * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * inv;
  if (v < 0 || u + v > 1) return null;
  const tt = (e2x * qx + e2y * qy + e2z * qz) * inv;
  return tt > EPS_T && tt < 1 - EPS_T ? tt : null;
}

/** First parameter on (0, 1) where segment a→b meets the occluder, or null. */
function occluderHit(occ: Occluder, a: Point3, b: Point3): number | null {
  const m = TOL_MM;
  if (!rayIntersectsAabb(occ.min.x - m, occ.max.x + m, occ.min.y - m, occ.max.y + m, occ.min.z - m, occ.max.z + m, a.x, a.y, a.z, b.x - a.x, b.y - a.y, b.z - a.z)) return null;
  let best: number | null = null;
  for (const pr of occ.prisms) {
    const t = prismHit(pr, a, b);
    if (t !== null && (best === null || t < best)) best = t;
  }
  for (let i = 0; i + 8 < occ.tris.length; i += 9) {
    const t = triHit(occ.tris, i, a, b);
    if (t !== null && (best === null || t < best)) best = t;
  }
  return best;
}

// ── Sampling ─────────────────────────────────────────────────────────────────

/**
 * Points on the faces of the box turned toward the eye (never the underside):
 * `n` by `n` per face, `n` more along each side face's top edge (the
 * silhouette a screen must hide), and the critical point itself.
 */
function facePoints(box: Aabb3, eye: Point3, n: number): Point3[] {
  const { min, max } = box;
  const lerp = (lo: number, hi: number, k: number) => lo + ((hi - lo) * (k + 0.5)) / n;
  const out: Point3[] = [];
  const side = (at: (along: number, z: number) => Point3, lo: number, hi: number) => {
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) out.push(at(lerp(lo, hi, i), lerp(min.z, max.z, j)));
      out.push(at(lerp(lo, hi, i), max.z));
    }
  };
  if (eye.x > max.x) side((y, z) => ({ x: max.x, y, z }), min.y, max.y);
  if (eye.x < min.x) side((y, z) => ({ x: min.x, y, z }), min.y, max.y);
  if (eye.y > max.y) side((x, z) => ({ x, y: max.y, z }), min.x, max.x);
  if (eye.y < min.y) side((x, z) => ({ x, y: min.y, z }), min.x, max.x);
  if (eye.z > max.z || out.length === 0) {
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) out.push({ x: lerp(min.x, max.x, i), y: lerp(min.y, max.y, j), z: max.z });
  }
  out.push(criticalPoint(box, eye));
  return out;
}

/** The top of the box at the plan point nearest the eye: where a screen is tested hardest. */
function criticalPoint(box: Aabb3, eye: Point3): Point3 {
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  return { x: clamp(eye.x, box.min.x, box.max.x), y: clamp(eye.y, box.min.y, box.max.y), z: box.max.z };
}

// ── The critical sightline ───────────────────────────────────────────────────

/** Steps of the search along the target's vertical: fine near the top, then doubling. */
const STEP_MM = 100;
const FINE_STEPS = 200;
/** No clear line this far above the target's top: it is enclosed, not screened. */
const SEARCH_LIMIT_MM = 1_000_000;

function firstHit(occluders: readonly Occluder[], a: Point3, b: Point3): { id: string; t: number } | null {
  let first: { id: string; t: number } | null = null;
  for (const occ of occluders) {
    const t = occluderHit(occ, a, b);
    if (t !== null && (!first || t < first.t)) first = { id: occ.id, t };
  }
  return first;
}

/**
 * The lowest clear line from the eye to the vertical through the target's
 * critical point, found with the same segment tests as the samples (so the
 * two always agree): stepped up from the top while blocked, or down from it
 * while clear, then halved to half a millimetre. The occluder that blocks
 * just under that line is the grazing one; where the line meets it is its top.
 */
function critical(model: ModelState, occluders: readonly Occluder[], eye: Point3, box: Aabb3, groundMm: number): SightlineCritical {
  const target = criticalPoint(box, eye);
  const reach = Math.hypot(target.x - eye.x, target.y - eye.y);
  const none: SightlineCritical = { target: round3(target), distanceMm: round1(reach), occluderId: null, occluderLabel: null, grazing: null, grazingDistanceMm: null, lineAtTargetMm: null, clearanceMm: null };
  if (reach < 1) return none;
  const at = (h: number): Point3 => ({ x: target.x, y: target.y, z: h });
  const hitAt = (h: number) => firstHit(occluders, eye, at(h));
  const offset = (k: number) => (k <= FINE_STEPS ? k * STEP_MM : FINE_STEPS * STEP_MM * 2 ** (k - FINE_STEPS));
  let clear: number | null = null;
  let blocked: { h: number; hit: { id: string; t: number } } | null = null;
  const onTop = hitAt(target.z);
  if (onTop) {
    blocked = { h: target.z, hit: onTop };
    for (let k = 1; offset(k) <= SEARCH_LIMIT_MM; k++) {
      const h = target.z + offset(k);
      const hit = hitAt(h);
      if (!hit) {
        clear = h;
        break;
      }
      blocked = { h, hit };
    }
    if (clear === null) {
      const g = { x: eye.x + (target.x - eye.x) * onTop.t, y: eye.y + (target.y - eye.y) * onTop.t, z: eye.z + (target.z - eye.z) * onTop.t };
      return { ...none, occluderId: onTop.id, occluderLabel: occluderLabel(model, onTop.id), grazing: round3(g), grazingDistanceMm: round1(reach * onTop.t) };
    }
  } else {
    clear = target.z;
    const lowest = Math.min(groundMm, eye.z) - 1000;
    for (let k = 1; target.z - offset(k - 1) > lowest; k++) {
      const h = Math.max(lowest, target.z - offset(k));
      const hit = hitAt(h);
      if (hit) {
        blocked = { h, hit };
        break;
      }
      clear = h;
    }
    if (!blocked) return none;
  }
  if (clear === null || blocked === null) return none;
  let lo: { h: number; hit: { id: string; t: number } } = blocked;
  let hi: number = clear;
  while (hi - lo.h > 0.5) {
    const mid: number = (hi + lo.h) / 2;
    const hit = hitAt(mid);
    if (hit) lo = { h: mid, hit };
    else hi = mid;
  }
  const { t, id } = lo.hit;
  const touch = { x: eye.x + (target.x - eye.x) * t, y: eye.y + (target.y - eye.y) * t, z: eye.z + (lo.h - eye.z) * t };
  const grazing = { ...touch, z: topAt(occluders.find((o) => o.id === id), touch) ?? touch.z };
  return {
    target: round3(target),
    distanceMm: round1(reach),
    occluderId: id,
    occluderLabel: occluderLabel(model, id),
    grazing: round3(grazing),
    grazingDistanceMm: round1(reach * t),
    lineAtTargetMm: round1(hi),
    clearanceMm: round1(hi - target.z),
  };
}

/**
 * The occluder's top where the line touches it: the top plane of the prism
 * under the touch point within a few mm of it (the hit test keeps 1 mm off
 * faces, so the touch lands just under the top). Null for meshes.
 */
function topAt(occ: Occluder | undefined, p: Point3): number | null {
  if (!occ) return null;
  const near = 3;
  let best: number | null = null;
  for (const pr of occ.prisms) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const q of pr.outline) {
      minX = Math.min(minX, q.x);
      minY = Math.min(minY, q.y);
      maxX = Math.max(maxX, q.x);
      maxY = Math.max(maxY, q.y);
    }
    if (p.x < minX - near || p.x > maxX + near || p.y < minY - near || p.y > maxY + near) continue;
    const z = zOn(pr.top, p.x, p.y);
    if (Math.abs(z - p.z) <= near && (best === null || Math.abs(z - p.z) < Math.abs(best - p.z))) best = z;
  }
  return best;
}

/** An element in words: its mark, else its name, else its kind ("Wall", "Slab", "Part"). */
function occluderLabel(model: ModelState, id: string): string {
  const el = model.elements[id] as (BimElement & { readonly mark?: unknown; readonly name?: unknown }) | undefined;
  if (!el) return id;
  // Let the add-on name its own kind, falling back to the local part of its key.
  const word = kindRowOf(el.kind)?.label ?? (el.kind.split(".").pop() ?? el.kind).replace(/_/g, " ");
  const kind = word.charAt(0).toUpperCase() + word.slice(1);
  if (typeof el.mark === "string" && el.mark.trim()) return `${kind} ${el.mark.trim()}`;
  if (typeof el.name === "string" && el.name.trim()) return el.name.trim();
  return kind;
}

const round1 = (v: number) => Math.round(v * 10) / 10;
const round3 = (q: Point3): Point3 => ({ x: round1(q.x), y: round1(q.y), z: round1(q.z) });

const COMPLETE = "pf-complete";

function worst(verdicts: readonly SightlineVerdict[], incomplete: boolean): SightlineReport["verdict"] {
  if (verdicts.includes("visible")) return "visible";
  if (verdicts.includes("partly_visible")) return "partly_visible";
  return incomplete || !verdicts.length ? "unmeasured" : "hidden";
}

/**
 * Line of sight from `query.eye` to each target. Reads the model only.
 * Occluders come from the completed active phase, using the same visibility
 * as the saved study views. Their plan bounds must meet the plan
 * bounds of the eye and the targets (or exactly `query.occluders`), less the
 * targets, `query.ignore` and see-through elements.
 */
export function sightlineVisibility(model: ModelState, query: SightlineQuery): SightlineReport {
  const eye = query.eye;
  const phaseId = organizationOf(model).activePhaseId;
  const display = displayResolver(model, { phaseId, phaseFilterId: COMPLETE });
  const groundMm = query.groundMm ?? eye.z - SIGHTLINE_EYE_HEIGHT_MM;
  const n = Math.max(1, Math.min(SIGHTLINE_SAMPLES_MAX, Math.round(query.samplesPerSide ?? SIGHTLINE_SAMPLES_DEFAULT)));
  const boxes: Array<{ id: string; box: Aabb3 }> = [];
  const unmeasured: string[] = [];
  for (const id of query.targets) {
    const el = model.elements[id];
    const box = el && display(el).visible ? elementsAabb(model, [id], { solidOnly: true }) : null;
    if (box) boxes.push({ id, box });
    else unmeasured.push(id);
  }
  const skip = new Set<string>([...query.targets, ...(query.ignore ?? [])]);
  const clear = seeThroughIds(model);
  let minX = eye.x;
  let minY = eye.y;
  let maxX = eye.x;
  let maxY = eye.y;
  for (const { box } of boxes) {
    minX = Math.min(minX, box.min.x);
    minY = Math.min(minY, box.min.y);
    maxX = Math.max(maxX, box.max.x);
    maxY = Math.max(maxY, box.max.y);
  }
  const candidates = query.occluders ?? planBoxes(model).filter((b) => b.maxX >= minX && b.minX <= maxX && b.maxY >= minY && b.minY <= maxY).map((b) => b.id);
  const occluders: Occluder[] = [];
  for (const id of candidates) {
    if (skip.has(id) || clear.has(id)) continue;
    const el = model.elements[id];
    if (!el || isDeleted(el) || NEVER_OCCLUDE.has(el.kind) || !display(el).visible || transmits(model, el)) continue;
    const occ = occluderOf(model, id);
    if (!occ || occ.max.x < minX || occ.min.x > maxX || occ.max.y < minY || occ.min.y > maxY) continue;
    occluders.push(occ);
  }
  let rays = 0;
  const targets: SightlineTargetResult[] = [];
  for (const { id, box } of boxes) {
    const points = facePoints(box, eye, n);
    const blockedBy = new Map<string, number>();
    let visible = 0;
    for (const q of points) {
      rays++;
      const first = firstHit(occluders, eye, q);
      if (first) blockedBy.set(first.id, (blockedBy.get(first.id) ?? 0) + 1);
      else visible++;
    }
    const verdict: SightlineVerdict = visible === 0 ? "hidden" : visible === points.length ? "visible" : "partly_visible";
    targets.push({
      id,
      verdict,
      visibleFraction: Math.round((visible / points.length) * 1000) / 1000,
      samples: points.length,
      visibleSamples: visible,
      blockers: [...blockedBy.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([bid, samples]) => ({ id: bid, samples })),
      box: { min: round3(box.min), max: round3(box.max) },
      critical: critical(model, occluders, eye, box, groundMm),
    });
  }
  return {
    phaseId,
    eye: round3(eye),
    groundMm: round1(groundMm),
    targets,
    unmeasured,
    verdict: worst(targets.map((t) => t.verdict), unmeasured.length > 0),
    occludersTested: occluders.length,
    rays,
  };
}

// ── Drawings ─────────────────────────────────────────────────────────────────

const FT_MM = 304.8;
/** Paper a sightline section aims to fit, mm: about 14 in wide and 5 in tall. */
const SECTION_PAPER_MM = { width: 360, height: 125 } as const;
/** How far a sightline 3D view's crop reaches past and either side of the target, mm (25 ft). */
const VIEW_MARGIN_MM = 25 * 304.8;
const SECTION_SCALES = [24, 48, 96, 192, 384, 768] as const;
/** Paper past the target for the section's level heads, mm. */
const SECTION_HEADS_MM = 32;
/** Paper over the highest line for the verdict note above the screen's label, mm. */
const SECTION_NOTES_MM = 16;

/** Words for a verdict, as a table or note prints them. */
export function sightlineVerdictText(verdict: SightlineVerdict): string {
  return verdict === "hidden" ? "HIDDEN" : verdict === "partly_visible" ? "PARTLY VISIBLE" : "VISIBLE";
}

/** The clearance in words: "screened 1'-2\" below the sightline" or "exposed 6\" above it". */
export function sightlineClearanceText(c: SightlineCritical, units: UnitSystem = "imperial"): string {
  if (c.clearanceMm === null) return c.occluderId === null ? "nothing stands between" : `no clear line over ${c.occluderLabel ?? c.occluderId}`;
  const len = lengthText(Math.abs(c.clearanceMm), units);
  return c.clearanceMm >= 0 ? `top ${len} below the sightline` : `top ${len} above the sightline`;
}

export interface SightlineViewSpec {
  readonly viewId: string;
  readonly name: string;
  /** Lens angle, degrees (default 50). */
  readonly fovDeg?: number;
}

/**
 * A saved perspective 3D view from the eye toward a target's middle. Its crop
 * box is square to the line of sight: from the eye to 25 ft past the target,
 * and 25 ft either side of it, so everything between the eye and the target
 * stays in the view while the rest of the model is cut away (a printed 3D
 * view draws from the camera's direction, as wide as the box across it).
 */
export function sightlineViewCommands(report: SightlineReport, target: SightlineTargetResult, spec: SightlineViewSpec): Command[] {
  const eye = report.eye;
  const box = target.box;
  const aim = { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2, z: (box.min.z + box.max.z) / 2 };
  const plan = Math.hypot(aim.x - eye.x, aim.y - eye.y);
  const dir = plan > 1 ? { x: (aim.x - eye.x) / plan, y: (aim.y - eye.y) / plan } : { x: 0, y: 1 };
  const corners = [box.min.x, box.max.x].flatMap((x) => [box.min.y, box.max.y].map((y) => ({ x: x - eye.x, y: y - eye.y })));
  const far = Math.max(...corners.map((q) => q.x * dir.x + q.y * dir.y)) + VIEW_MARGIN_MM;
  const side = Math.max(...corners.map((q) => Math.abs(-q.x * dir.y + q.y * dir.x))) + VIEW_MARGIN_MM;
  const zMin = Math.min(report.groundMm, box.min.z) - FT_MM;
  const zMax = Math.max(eye.z, box.max.z) + 10 * FT_MM;
  const centre = { x: eye.x + (dir.x * far) / 2, y: eye.y + (dir.y * far) / 2, z: (zMin + zMax) / 2 };
  const half = { x: far / 2, y: side, z: (zMax - zMin) / 2 };
  const rotationDeg = Math.round(((Math.atan2(dir.y, dir.x) * 180) / Math.PI) * 1000) / 1000;
  return [{
    type: "create_3d_view",
    viewId: spec.viewId,
    name: spec.name,
    camera: { eye, target: round3(aim), up: { x: 0, y: 0, z: 1 }, fovDeg: spec.fovDeg ?? 50, orthoHeightMm: round1(zMax - zMin) },
    projection: "perspective",
    cropBox: boxFromAabb({ min: { x: centre.x - half.x, y: centre.y - half.y, z: centre.z - half.z }, max: { x: centre.x + half.x, y: centre.y + half.y, z: centre.z + half.z } }, rotationDeg),
  }, { type: "set_view_properties", viewId: spec.viewId, props: { phaseId: report.phaseId, phaseFilterId: COMPLETE } }];
}

export interface SightlineSectionSpec {
  readonly viewId: string;
  readonly name: string;
  /** Drawing scale (e.g. 96 for 1/8" = 1'-0"). Default: the largest standard scale that fits about 14 in by 5 in of paper. */
  readonly scale?: number;
  /** Prefix for the drawn items' ids (default the view id). */
  readonly itemPrefix?: string;
  /** Labels in these units (default imperial). */
  readonly units?: UnitSystem;
  /** A name for the eye in the notes ("VP-1"). */
  readonly label?: string;
  /** A name for the target in the notes ("RTU-1"); default its id. */
  readonly targetLabel?: string;
  /** Level whose plan shows the section mark. */
  readonly level?: string;
  readonly discipline?: string;
}

/**
 * A section cut along the critical sightline (eye to the target's near top),
 * looking toward the target's bulk, with the sightline drawn on it: the
 * ground and the eye, the line to the target's top, the line over the
 * grazing occluder's top carried to the target, the clearance dimension
 * between them at the target, and a note with the verdict. Section frame:
 * u along the cut from its start, v elevation above project zero.
 */
export function sightlineSectionCommands(report: SightlineReport, target: SightlineTargetResult, spec: SightlineSectionSpec): Command[] {
  const c = target.critical;
  const eye = report.eye;
  const reach = c.distanceMm;
  if (reach < 1) throw new Error("The eye is straight above or below the target: there is no sightline to cut a section along.");
  const dir = { x: (c.target.x - eye.x) / reach, y: (c.target.y - eye.y) / reach };
  const left = { x: -dir.y, y: dir.x };
  const corners = [target.box.min.x, target.box.max.x].flatMap((x) => [target.box.min.y, target.box.max.y].map((y) => ({ x, y })));
  const along = corners.map((q) => (q.x - eye.x) * dir.x + (q.y - eye.y) * dir.y);
  const across = corners.map((q) => (q.x - c.target.x) * left.x + (q.y - c.target.y) * left.y);
  const back = 6 * FT_MM;
  const far = Math.max(reach, ...along);
  const ground = report.groundMm;
  const top = Math.max(c.target.z, c.lineAtTargetMm ?? -Infinity, c.grazing?.z ?? -Infinity, eye.z);
  // Room on paper past the target for the level heads (drawn 24 mm inside the crop's right edge) and above the
  // top for the verdict note over the screen's label: so much paper, or 6 ft, whichever is more.
  const past = (s: number) => Math.max(6 * FT_MM, SECTION_HEADS_MM * s);
  const over = (s: number) => Math.max(6 * FT_MM, SECTION_NOTES_MM * s);
  const below = 3 * FT_MM;
  const scale = spec.scale ?? SECTION_SCALES.find((s) => (back + far + past(s)) / s <= SECTION_PAPER_MM.width && (top + over(s) - ground + below) / s <= SECTION_PAPER_MM.height) ?? 768;
  const beyond = far - reach + past(scale);
  const start = { x: eye.x - dir.x * back, y: eye.y - dir.y * back };
  // The crop includes paper room for labels. Keep the model cut local so
  // a smaller print scale does not pull distant geometry into that margin.
  const cutBeyond = far - reach + 6 * FT_MM;
  const end = { x: c.target.x + dir.x * cutBeyond, y: c.target.y + dir.y * cutBeyond };
  const leftReach = Math.max(0, ...across);
  const rightReach = Math.max(0, ...across.map((a) => -a));
  const direction: 1 | -1 = leftReach >= rightReach ? 1 : -1;
  const depthMm = Math.max(leftReach, rightReach) + 2 * FT_MM;
  const u = (s: number) => round1(back + s);
  const totalU = back + reach + beyond;
  const crop = { min: { x: 0, y: round1(ground - below) }, max: { x: round1(totalU), y: round1(top + over(scale)) } };
  const units = spec.units ?? "imperial";
  const id = spec.itemPrefix ?? spec.viewId;
  const owner = spec.viewId;
  const items: Command[] = [];
  const line = (key: string, a: Vec2, b: Vec2, weight: "thin" | "medium" | "wide", pattern: "solid" | "dashed" | "center") =>
    items.push({ type: "add_drawing_item", itemId: derivedId(`${id}-${key}`), ownerId: owner, shape: "line", points: [a, b], lineStyle: { weight, pattern } });
  // Notes print only when their whole box sits inside the section's crop: measure
  // each one, keep it inside, and widen the crop when a note is wider than it.
  const pad = scale;
  const text = (key: string, want: Vec2, words: string | LengthLabel, align: "left" | "right") => {
    const body = typeof words === "string" ? words.slice(0, 500) : lengthLabelText(words);
    const box = noteBoxMm(body, SECTION_TEXT_MM);
    // Size once for either display system. Switching units must not crop the note.
    const alternate = typeof words === "string" ? box : noteBoxMm(lengthLabelText(words, units === "metric" ? "imperial" : "metric"), SECTION_TEXT_MM);
    const w = Math.max(box.width, alternate.width) * scale;
    const lift = box.lift * scale;
    const h = box.height * scale;
    if (crop.max.x - crop.min.x < w + 2 * pad) crop.max.x = round1(crop.min.x + w + 2 * pad);
    const x = Math.min(Math.max(align === "right" ? want.x - w : want.x, crop.min.x + pad), crop.max.x - pad - w);
    let y = want.y;
    if (y + lift > crop.max.y - pad) y = crop.max.y - pad - lift;
    if (y + lift - h < crop.min.y + pad) y = crop.min.y + pad + h - lift;
    items.push({ type: "add_drawing_item", itemId: derivedId(`${id}-${key}`), ownerId: owner, shape: "text", points: [{ x: round1(x), y: round1(y) }], text: body, ...(typeof words === "string" ? {} : { lengthLabel: words }), textSize: SECTION_TEXT_MM });
  };
  const eyeU = u(0);
  const targetU = u(reach);
  // Ground and the eye: a stick from the ground to the eye, a small diamond at the eye.
  line("ground", { x: u(-back / 2), y: ground }, { x: eyeU + back / 2, y: ground }, "medium", "solid");
  line("eye-stick", { x: eyeU, y: ground }, { x: eyeU, y: eye.z }, "thin", "solid");
  const d = 0.75 * scale;
  items.push({ type: "add_drawing_item", itemId: derivedId(`${id}-eye`), ownerId: owner, shape: "polyline", closed: true, points: [{ x: eyeU, y: eye.z + d }, { x: eyeU + d, y: eye.z }, { x: eyeU, y: eye.z - d }, { x: eyeU - d, y: eye.z }], lineStyle: { weight: "medium", pattern: "solid" } });
  // On the side of the eye the sightline leaves free: under it when the line climbs, over it when it falls.
  text("eye-label", { x: eyeU + 1.5 * scale, y: c.target.z >= eye.z ? eye.z - 3.5 * scale : eye.z + 2 * scale }, { kind: "length", mm: eye.z - ground, prefix: `${spec.label ? `${spec.label} ` : ""}EYE `, suffix: " ABOVE GRADE", units }, "left");
  // The sightline to the target's near top.
  line("sightline", { x: eyeU, y: eye.z }, { x: targetU, y: c.target.z }, "medium", "dashed");
  if (c.grazing && c.lineAtTargetMm !== null && c.grazingDistanceMm !== null && c.clearanceMm !== null) {
    // The line over the screen's top, carried on past the target.
    const slope = (c.lineAtTargetMm - eye.z) / reach;
    const carried = reach + Math.min(beyond - FT_MM, 3 * FT_MM);
    line("grazing", { x: eyeU, y: eye.z }, { x: u(carried), y: round1(eye.z + slope * carried) }, "thin", "center");
    const screen = (c.occluderLabel ?? "screen").toUpperCase();
    // Ends just short of the screen, on the eye's side, and 45 mm of paper short of the target, clear of the dimension's words.
    text("grazing-label", { x: Math.min(u(c.grazingDistanceMm) - scale, targetU - 45 * scale), y: c.grazing.z + 1.5 * scale }, { kind: "length", mm: c.grazing.z - ground, prefix: `TOP OF ${screen} `, suffix: " ABOVE GRADE", units }, "right");
    if (Math.abs(c.clearanceMm) >= 1) {
      items.push({
        type: "add_drawing_item",
        itemId: derivedId(`${id}-clearance`),
        ownerId: owner,
        shape: "dimension",
        points: [{ x: targetU, y: c.target.z }, { x: targetU, y: c.lineAtTargetMm }],
        dim: { kind: "linear", direction: "vertical", offsetMm: 8, style: { units: "ft_in", roundTo: 1 / 16 }, prefix: c.clearanceMm >= 0 ? "SCREENED " : "EXPOSED " },
      });
    }
  }
  const verdict = sightlineVerdictText(target.verdict);
  const who = spec.targetLabel ?? target.id;
  const outcome = `${who}: ${verdict}, ${target.visibleSamples} OF ${target.samples} SAMPLES SEEN\n`;
  const caption: string | LengthLabel = c.clearanceMm === null
    ? outcome + sightlineClearanceText(c, units).toUpperCase()
    : { kind: "length", mm: Math.abs(c.clearanceMm), prefix: outcome + "TOP ", suffix: c.clearanceMm >= 0 ? " BELOW THE SIGHTLINE" : " ABOVE THE SIGHTLINE", units };
  text("verdict", { x: crop.min.x, y: crop.max.y }, caption, "left");
  return [
    {
      type: "create_view",
      viewId: spec.viewId,
      name: spec.name,
      viewType: "section",
      crop: { min: { ...crop.min }, max: { ...crop.max } },
      props: {
        scale,
        phaseId: report.phaseId,
        phaseFilterId: COMPLETE,
        ...(spec.level ? { level: spec.level } : {}),
        ...(spec.discipline ? { discipline: spec.discipline } : {}),
        section: { start: { x: round1(start.x), y: round1(start.y) }, end: { x: round1(end.x), y: round1(end.y) }, direction, depthMm: round1(depthMm) },
      },
    },
    ...items,
  ];
}

/** Text height of a sightline section's notes, paper mm. */
const SECTION_TEXT_MM = 2.2;

/** A plain note's box on paper, mm: its width, its height, and how far its top sits above the anchor's baseline. */
function noteBoxMm(words: string, size: number): { width: number; height: number; lift: number } {
  const resolved = resolveNote({ id: "measure", version: 0, authoredRev: {}, kind: "drawing_item", ownerId: "measure", shape: "text", points: [{ x: 0, y: 0 }], text: words, textSize: size } as unknown as DrawingItem);
  if (!resolved) return { width: 0, height: 0, lift: 0 };
  const layout = layoutResolved(resolved);
  return { width: resolved.note.box.width, height: layout.height, lift: resolved.liftMm };
}

export interface SightlineTableRow {
  readonly viewpoint: string;
  readonly target: string;
  readonly result: SightlineTargetResult;
  /** Grade under the eye, mm above project zero: the screen's top prints above it. Default: no height printed. */
  readonly groundMm?: number;
}

function screenCell(r: SightlineTableRow, units: UnitSystem): string | LengthLabel {
  const c = r.result.critical;
  if (c.occluderLabel === null) return "none";
  return c.grazing && r.groundMm !== undefined ? { kind: "length", mm: c.grazing.z - r.groundMm, prefix: `${c.occluderLabel}, `, suffix: "", units } : c.occluderLabel;
}

/** A static table of viewpoints and their verdicts, ready to place on a sheet. */
export function sightlineTableCommand(viewId: string, name: string, rows: readonly SightlineTableRow[], units: UnitSystem = "imperial", discipline?: string): Command {
  const columns = [
    { key: "viewpoint", label: "VIEWPOINT" },
    { key: "target", label: "ELEMENT" },
    { key: "verdict", label: "RESULT" },
    { key: "seen", label: "SEEN", align: "right" as const },
    { key: "screen", label: "SCREEN, TOP ABOVE GRADE" },
    { key: "clearance", label: "AT ELEMENT TOP" },
  ];
  const tableRows = rows.map((r) => ({
    viewpoint: r.viewpoint,
    target: r.target,
    verdict: sightlineVerdictText(r.result.verdict),
    seen: `${r.result.visibleSamples}/${r.result.samples}`,
    screen: screenCell(r, units),
    clearance: r.result.critical.clearanceMm === null
      ? (r.result.critical.occluderId === null ? "nothing between" : "enclosed")
      : { kind: "length" as const, mm: Math.abs(r.result.critical.clearanceMm), prefix: r.result.critical.clearanceMm >= 0 ? "screened " : "exposed ", suffix: "", units },
  }));
  return {
    type: "create_view",
    viewId,
    name,
    viewType: "schedule",
    props: {
      ...(discipline ? { discipline } : {}),
      scheduleV2: {
        name,
        source: { kind: "static", columns: columns.map((col) => ({ ...col })), rows: tableRows },
        columns: columns.map((col) => ({ id: col.key, kind: "field" as const, path: col.key, heading: col.label })),
        filters: [],
        sort: [],
        groups: [],
        grandTotals: false,
        itemize: true,
        presentation: { kind: "list" },
        display: { textSizeMm: 2.2, emptyText: "—" },
        footerNotes: ["Seen: clear samples on the target box. Small gaps may escape sampling. Recheck after edits.", "At element top: the clear line over the screen, above (screened) or below (exposed) the top."],
      },
    },
  };
}
