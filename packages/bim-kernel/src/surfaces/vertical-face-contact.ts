// SPDX-License-Identifier: Apache-2.0
import { qty, type Quantity } from "@permitzip/bim-units";
import { clipPolygonToConvex, pointInPolygon, signedPolygonArea } from "../drawing/polygon-clip";
import { planeOf } from "../drawing/projection";
import { elementSolid } from "../drawing/solids";
import { levelCandidates } from "../fields/providers/level-room";
import { areaRingsProblem } from "../placement/area-holes";
import { areaConvexPieces, isConvexRing } from "../placement/area-pieces";
import type { RunPoint } from "../routing/types";
import type { BimElement, ModelState, Vec2 } from "../types";
import { elementLevel, surfaceFaceRow } from "./faces";
import { slabMaterialProblem } from "./floor-junction-clearance";

export interface FaceContactWitness {
  readonly point: Vec2;
  readonly elevation: Quantity<"length">;
  /** Underside minus head elevation. Positive is an air gap. */
  readonly distance: Quantity<"length">;
}

export interface VerticalFaceContact {
  readonly coverage: "full" | "partial" | "none";
  readonly uncoveredPoint: Pick<FaceContactWitness, "point" | "elevation"> | null;
  readonly low: FaceContactWitness | null;
  readonly high: FaceContactWitness | null;
}

type Polygon = readonly Vec2[];
interface Patch {
  readonly outline: Polygon;
  elevation(p: Vec2): number | undefined;
}

const AREA_EPS = 1e-5; // mm², numerical noise only. The vertical tolerance never grows a footprint.
const COORD_EPS = 1e-3; // mm, the precision model coordinates are stored at (`round` in ../geometry).
// The two members are stored separately. Rounding moves each up to COORD_EPS/√2
// off a shared line, so edges drawn on that line can lie √2 × COORD_EPS apart.
const ROUNDING_EPS = 2 * COORD_EPS;
function signedArea(poly: Polygon): number {
  const origin = poly[0];
  return origin ? signedPolygonArea(poly.map(p => ({ x: p.x - origin.x, y: p.y - origin.y }))) : 0;
}
const area = (poly: Polygon) => Math.abs(signedArea(poly));

/** Keep short edges and concavities. A display tolerance could erase a narrow gap. */
function pieces(poly: Polygon, holes: readonly Polygon[] = []): Polygon[] | null {
  const signed = signedArea(poly);
  if (!holes.length && Math.abs(signed) > AREA_EPS && isConvexRing(poly)) {
    return [signed < 0 ? [...poly].reverse() : poly];
  }
  const parts = areaConvexPieces(poly, holes);
  const a = Math.abs(signed) - holes.reduce((sum, hole) => sum + area(hole), 0);
  return a > AREA_EPS && Math.abs(parts.reduce((sum, p) => sum + area(p), 0) - a) <= AREA_EPS ? parts : null;
}

function plane(ring: readonly RunPoint[]): Patch | null {
  const eq = planeOf(ring.map(p => ({ u: p.x, v: p.y, near: p.z })));
  if (!eq) return null;
  const elevation = ({ x, y }: Vec2) => eq.a * x + eq.b * y + eq.c;
  if (ring.some(p => !(Math.abs(elevation(p) - p.z) <= 1e-6))) return null;
  return { outline: ring, elevation };
}

/**
 * True when `cover` lies over all of `face` and is nowhere behind it, seen from
 * below for undersides (`r0`) and from above for heads (`r1`). Of two faces at
 * the same height the earlier one stays.
 */
function hides(cover: Patch, face: Patch, side: "r0" | "r1", coverFirst: boolean): boolean {
  const common = clipPolygonToConvex(face.outline, cover.outline);
  if (area(common) < area(face.outline) - AREA_EPS) return false;
  let beyond = false;
  for (const p of common) {
    const a = cover.elevation(p), b = face.elevation(p);
    if (a === undefined || b === undefined) return false;
    const out = side === "r0" ? b - a : a - b;
    if (out < -1e-6) return false;
    if (out > 1e-6) beyond = true;
  }
  return beyond || coverFirst;
}

/** Use the same prisms as section drawings, including rotated and built-up heads. */
function caps(model: ModelState, el: BimElement, side: "r0" | "r1"): Patch[] | null {
  const level = elementLevel(model.elements, el);
  if (!level) return null;
  // The drawing prisms centre a straight beam on its chord and a vertical
  // column on its base. Those approximations cannot prove face contact.
  if (el.kind === "beam" || el.kind === "column") {
    const p = el.placement;
    if (p?.kind === "line") {
      if (p.lateral !== "center" || (p.rollDeg ?? 0) % 360 !== 0) return null;
      if (el.kind === "column" && (p.start.x !== p.end.x || p.start.y !== p.end.y)) return null;
    } else if (p && (el.kind === "beam" || p.kind !== "point")) return null;
  }
  const solid = elementSolid(model, el, level.elevationMm, "check");
  if (!solid?.pieces.length || solid.mesh || solid.centerline) return null;
  const faces: Patch[] = [];
  for (const piece of solid.pieces) {
    const face = plane(piece[side]);
    if (!face || piece.smooth || piece.r0.some((p, i) => {
      const q = piece.r1[i];
      return !q || p.x !== q.x || p.y !== q.y || !(q.z > p.z);
    })) return null;
    const polygons = pieces(face.outline);
    if (!polygons) return null;
    for (const outline of polygons) faces.push({ outline, elevation: face.elevation });
  }
  // A stacked section shows one face per plan point: its lowest from below, its highest from above.
  const result = faces.filter((face, i) => !faces.some((cover, j) => j !== i && hides(cover, face, side, j < i)));
  // Parts that overlap without one covering the other do not define a single exposed face by projection.
  if (result.some((face, i) => result.some((other, j) => j < i && area(clipPolygonToConvex(face.outline, other.outline)) > AREA_EPS))) return null;
  return result;
}

/** A legacy partition can name a storey or carry its ID. The display lookup
 * returns one match. A measurement needs every competing level, including
 * for dependency tracking when a second matching level is added. */
export function legacyFaceLevels(elements: ModelState["elements"], el: BimElement) {
  if ((el.kind !== "beam" && el.kind !== "slab") || el.placement) return undefined;
  return levelCandidates(elements, el.partition?.level ?? "");
}

function underside(model: ModelState, el: BimElement): Patch[] | null {
  const levels = legacyFaceLevels(model.elements, el);
  if (levels && (levels.length !== 1 || elementLevel(model.elements, el)?.id !== levels[0]?.id)) return null;
  const row = surfaceFaceRow(el.kind);
  if (!row) return caps(model, el, "r0");
  const footprint = row.footprint(el, model.elements);
  if (!footprint) return null;
  const elevation = (p: Vec2) => row.faceAt(el, model.elements, p)?.underside;
  if (el.kind === "slab") {
    if (!Number.isFinite(el.thickness) || el.thickness <= 0) return null;
    const p = el.placement;
    if (p && (p.kind !== "area" || p.slope || (p.offsetMm ?? 0) !== 0 || (p.vertical ?? "top") !== "top")) return null;
    if (slabMaterialProblem(model.elements, el)) return null;
    return pieces(footprint, p?.holes)?.map(outline => ({ outline, elevation })) ?? null;
  }
  if (areaRingsProblem(footprint)) return null;
  const domain = pieces(footprint);
  if (!domain) return null;
  const facets = row.planarFacets?.(el, model.elements);
  if (!facets?.length) return null;
  if (facets.length === 1 && facets[0] === footprint) return domain.map(outline => ({ outline, elevation }));
  // Facets may extend past the actual material. Clip to the authored footprint first.
  const result: Patch[] = [];
  for (const facet of facets) {
    const polygons = pieces(facet);
    if (!polygons) return null;
    for (const part of domain) for (const polygon of polygons) {
      const outline = clipPolygonToConvex(part, polygon);
      if (area(outline) > AREA_EPS) result.push({ outline, elevation });
    }
  }
  const total = result.reduce((sum, patch) => sum + area(patch.outline), 0);
  return Math.abs(total - area(footprint)) <= AREA_EPS ? result : null;
}

/**
 * All corners can be supported even with a hole or notch inside the head.
 * The clipped patches have disjoint interiors. Sweeping through their edges
 * and the head toggles uncovered material at each crossing. Shared edges
 * toggle twice. Sample between vertex heights so the line misses vertices.
 */
function interiorGap(head: Polygon, covered: readonly Polygon[]): Vec2 | undefined {
  const rings = [head, ...covered];
  const ys = [...new Set(rings.flatMap(ring => ring.map(p => p.y)))].sort((a, b) => a - b);
  for (let i = 1; i < ys.length; i++) {
    const y = (ys[i - 1]! + ys[i]!) / 2;
    const xs: number[] = [];
    for (const ring of rings) for (let j = 0; j < ring.length; j++) {
      const a = ring[j]!, b = ring[(j + 1) % ring.length]!;
      if ((a.y > y) !== (b.y > y)) xs.push(a.x + (b.x - a.x) * ((y - a.y) / (b.y - a.y)));
    }
    xs.sort((a, b) => a - b);
    for (let j = 1; j < xs.length; j += 2) {
      if (xs[j]! - xs[j - 1]! <= COORD_EPS) continue;
      const p = { x: (xs[j - 1]! + xs[j]!) / 2, y };
      if (!covered.some(ring => pointInPolygon(p, ring, COORD_EPS))) return p;
    }
  }
  return undefined;
}

/**
 * Compare a named top face with the underside above it. The caller resolves the
 * members and rules out unresolved cuts. No area in common means no height to
 * compare. On each clipped patch the difference is affine, so the extreme
 * values occur at vertices, including intersections with internal ridges.
 */
export function measureVerticalFaceContact(model: ModelState, lower: BimElement, upper: BimElement): VerticalFaceContact | null {
  const heads = caps(model, lower, "r1");
  const faces = underside(model, upper);
  if (!heads || !faces) return null;
  let low: FaceContactWitness | null = null, high: FaceContactWitness | null = null;
  let uncoveredPoint: VerticalFaceContact["uncoveredPoint"] = null;
  let full = true;
  for (const head of heads) {
    const witnesses: FaceContactWitness[] = [];
    const patches: Polygon[] = [];
    let covered = 0;
    for (const face of faces) {
      const common = clipPolygonToConvex(head.outline, face.outline);
      const a = area(common);
      if (a <= AREA_EPS) continue;
      patches.push(common);
      covered += a;
      for (const point of common) {
        const top = head.elevation(point), bottom = face.elevation(point);
        if (top === undefined || bottom === undefined || !Number.isFinite(bottom - top)) return null;
        witnesses.push({ point: { x: point.x, y: point.y }, elevation: qty("length", top, "mm"), distance: qty("length", bottom - top, "mm") });
      }
    }
    let missing = area(head.outline) - covered;
    if (missing < -AREA_EPS) return null;
    // Ignore rounding only along the boundary. A small triangle at a corner
    // can reach far inside the head despite having less area than a thin strip.
    // Keep the original intersection vertices for all height measurements.
    if (covered > AREA_EPS && missing > AREA_EPS) {
      const inner = clipPolygonToConvex(head.outline, head.outline, ROUNDING_EPS);
      const innerArea = area(inner);
      if (innerArea > AREA_EPS) {
        covered = faces.reduce((sum, face) => sum + area(clipPolygonToConvex(inner, face.outline)), 0);
        missing = innerArea - covered;
      }
    }
    // Edges that only touch share no face: there is no height to compare.
    if (covered > AREA_EPS) for (const w of witnesses) {
      if (!low || w.distance < low.distance) low = w;
      if (!high || w.distance > high.distance) high = w;
    }
    if (missing > AREA_EPS) {
      full = false;
      if (!uncoveredPoint) {
        const point = head.outline.find(p => !faces.some(face => pointInPolygon(p, face.outline, ROUNDING_EPS)))
          ?? interiorGap(head.outline, patches);
        if (point) {
          const top = head.elevation(point);
          if (top === undefined || !Number.isFinite(top)) return null;
          uncoveredPoint = { point: { x: point.x, y: point.y }, elevation: qty("length", top, "mm") };
        }
      }
    }
  }
  return { coverage: !low ? "none" : full ? "full" : "partial", uncoveredPoint, low, high };
}
